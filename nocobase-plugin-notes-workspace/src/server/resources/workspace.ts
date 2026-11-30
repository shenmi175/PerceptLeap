import type { Context, Next } from '@nocobase/actions';
import { hasAccess, noteAccess, notebookAccess, normalizeAccess, requireNoteAccess, toPlain } from '../services/access';
import { createSnapshot, pruneAutomaticSnapshots } from '../services/snapshots';
import {
  activityPayload, attachmentDetail, collaboratorPayload, commentPayload,
  noteDetail, noteSummary, notebookSummary, reminderPayload, revisionPayload, searchProjection, templateSummary, userStatePayload,
  viewSummary,
} from '../services/projection';
import { displayText, redactSensitiveText } from '../services/redaction';
import { loadWorkspaceAccess, readAll, readBatchSize, readRepository, type RecordId } from '../services/workspace-access';
import { readTemplate, templateBody, templateProperties, templateText } from '../services/templates';

const SAVE_FIELDS = new Set([
  'title', 'content', 'contentBlocks', 'status', 'tags', 'icon', 'cover',
  'startDate', 'endDate', 'layout', 'type',
]);

const NOTE_DETAIL_APPENDS = ['attachments', 'createdBy', 'updatedBy', 'relatedNotes'];
const NOTE_SUMMARY_FIELDS = [
  'id', 'title', 'content', 'status', 'tags', 'notebookId', 'parentId', 'ownerId', 'sort', 'icon', 'cover',
  'startDate', 'endDate', 'deletedAt', 'revision', 'layout', 'type', 'createdAt', 'updatedAt',
];
const VIEW_TYPES = new Set(['list', 'table', 'board', 'calendar', 'gallery', 'timeline', 'chart']);

function valueOf(record: any, key: string) {
  return record?.get ? record.get(key) : record?.[key];
}

function cleanPatch(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([key]) => SAVE_FIELDS.has(key)));
}

function currentUserId(ctx: Context) {
  const userId = ctx.auth?.user?.id;
  if (!userId) ctx.throw(401, 'AUTH_REQUIRED');
  return userId;
}

function requireAdministrator(ctx: Context) {
  currentUserId(ctx);
  const roles: string[] = ctx.state.currentRoles || [];
  if (!roles.includes('root') && !roles.includes('admin')) ctx.throw(403, 'ADMIN_REQUIRED');
}

function safeText(value: unknown, maximum = 255) {
  return String(value || '').trim().slice(0, maximum);
}

function publicUser(user: any) {
  const plain = toPlain(user) || {};
  return {
    id: plain.id,
    nickname: plain.nickname || '',
    username: plain.username || '',
    email: plain.email || '',
  };
}

async function recordActivity(
  ctx: Context,
  kind: string,
  note: any,
  details: Record<string, unknown> = {},
) {
  try {
    await ctx.db.getRepository('noteActivities').create({ values: {
      noteId: valueOf(note, 'id') || null,
      actorId: currentUserId(ctx),
      kind,
      title: displayText(valueOf(note, 'title') || details.title) || '无标题',
      details: Object.fromEntries(Object.entries(details).filter(([key]) => !['title', 'filename', 'filenames'].includes(key))),
    } });
  } catch {
    ctx.app.logger.warn('Unable to record notes workspace activity', { kind });
  }
}

async function notePayload(ctx: Context, note: any) {
  const plain = toPlain(note);
  const [access, state] = await Promise.all([
    noteAccess(ctx, note),
    ctx.db.getRepository('noteUserStates').findOne({
      filter: { noteId: valueOf(note, 'id'), userId: currentUserId(ctx) },
    }),
  ]);
  if (!access) ctx.throw(403, 'NOTE_FORBIDDEN');
  const linked: any[] = Array.isArray(plain.relatedNotes) ? plain.relatedNotes : [];
  const related = await Promise.all(linked.map(async (record) => {
    const access = await noteAccess(ctx, record);
    return access ? noteSummary(record, { access, body: '' }) : null;
  }));
  return noteDetail(plain, related.filter(Boolean), { access, state });
}

async function updateNoteState(ctx: Context, noteId: RecordId, patch: Record<string, unknown>) {
  const repository = ctx.db.getRepository('noteUserStates');
  const userId = currentUserId(ctx);
  await ctx.db.getModel('noteUserStates').upsert({ noteId, userId, ...patch }, { conflictFields: ['noteId', 'userId'] });
  return userStatePayload(await repository.findOne({ filter: { noteId, userId } }));
}

type WorkspaceAccess = Awaited<ReturnType<typeof loadWorkspaceAccess>>;

function searchCandidateFilter(q: string) {
  return [{ title: { $includes: q } }, { content: { $includes: q } }, { tags: { $match: q } }];
}

function searchTerm(value: unknown) {
  if (typeof value !== 'string') return '';
  const query = value.trim();
  return query.length <= 200 && redactSensitiveText(query) === query ? query : '';
}

async function listAccessibleNotes(ctx: Context, access: WorkspaceAccess, options: { search?: string; dashboard?: boolean } = {}) {
  const userId = currentUserId(ctx);
  const repository = ctx.db.getRepository('notes');
  const result: ReturnType<typeof noteSummary>[] = [];
  const query = options.search;
  const dashboard = options.dashboard === true;
  for (let start = 0; start < access.visibleNotes.length; start += readBatchSize) {
    const batch = access.visibleNotes.slice(start, start + readBatchSize);
    const filter = { deletedAt: null, id: { $in: batch.map((note) => note.id) }, ...(query ? { $or: searchCandidateFilter(query) } : {}) };
    const [records, states] = await Promise.all([
      repository.find({
        filter, logging: false,
        fields: dashboard ? ['id', 'title'] : NOTE_SUMMARY_FIELDS,
        appends: dashboard ? ['attachments'] : undefined,
      }),
      dashboard ? [] : ctx.db.getRepository('noteUserStates').find({
        filter: { userId, noteId: filter.id }, fields: ['noteId', 'favorite', 'expanded', 'lastVisitedAt'],
      }),
    ]);
    const recordsById = new Map(records.map((row: any) => [String(valueOf(row, 'id')), row]));
    const stateById = new Map(states.map((state: any) => [String(valueOf(state, 'noteId')), state]));
    for (const item of batch) {
      const row = recordsById.get(String(item.id));
      if (!row) continue;
      const matched = query ? searchProjection(row, query) : undefined;
      if (matched === null) continue;
      result.push(noteSummary(row, {
        access: item.access,
        includeAttachmentNames: dashboard,
        state: stateById.get(String(item.id)),
        sharing: dashboard || query ? undefined : access.sharingFor(item.id),
        ...matched,
      }));
      if (query && result.length >= 50) return result;
    }
  }
  return result;
}

async function findDefaultNotebook(ctx: Context, ownerId: string | number) {
  const repository = ctx.db.getRepository('notebooks');
  const roots = await repository.find({
    filter: { ownerId, parentId: null, deletedAt: null },
    sort: ['createdAt', 'id'],
    pageSize: 1000,
  });
  return roots.find((item: any) => valueOf(item, 'title') === '我的笔记') || roots[0] || null;
}

async function ensureNotebookForOwner(ctx: Context, ownerId: string | number) {
  const repository = ctx.db.getRepository('notebooks');
  let notebook = await findDefaultNotebook(ctx, ownerId);
  if (!notebook) {
    notebook = await repository.create({ values: {
      title: '我的笔记', icon: '📘', ownerId, parentId: null, sort: 0, deletedAt: null,
    } });
  }
  return notebook;
}

async function ensurePersonalNotebook(ctx: Context) {
  return ensureNotebookForOwner(ctx, currentUserId(ctx));
}

async function treeRecords(ctx: Context, collection: 'notes' | 'notebooks', rootId: string | number) {
  const records = await ctx.db.getRepository(collection).find({
    fields: ['id', 'parentId', 'title', 'ownerId', 'deletedAt', ...(collection === 'notes' ? ['notebookId'] : [])],
    pageSize: 10000,
  });
  const ids = new Set([String(rootId)]);
  let changed = true;
  while (changed) {
    changed = false;
    records.forEach((record: any) => {
      if (valueOf(record, 'parentId') && ids.has(String(valueOf(record, 'parentId'))) && !ids.has(String(valueOf(record, 'id')))) {
        ids.add(String(valueOf(record, 'id'))); changed = true;
      }
    });
  }
  return records.filter((record: any) => ids.has(String(valueOf(record, 'id'))));
}

function canManageDeletedRecord(ctx: Context, record: any) {
  const roles: string[] = ctx.state.currentRoles || [];
  return roles.includes('root') || roles.includes('admin') || String(valueOf(record, 'ownerId')) === String(currentUserId(ctx));
}

async function createNoteRecord(ctx: Context, values: Record<string, any>) {
  const userId = currentUserId(ctx);
  const parentId = values.parentId || null;
  let notebookId = values.notebookId || null;
  if (parentId) {
    const parent = await ctx.db.getRepository('notes').findOne({ filterByTk: parentId });
    if (!parent || valueOf(parent, 'deletedAt')) ctx.throw(404, 'NOTE_PARENT_NOT_FOUND');
    await requireNoteAccess(ctx, parent, 'Editor');
    notebookId = valueOf(parent, 'notebookId');
  } else if (notebookId) {
    const notebook = await ctx.db.getRepository('notebooks').findOne({ filterByTk: notebookId, fields: ['id', 'deletedAt'] });
    if (!notebook || valueOf(notebook, 'deletedAt')) ctx.throw(404, 'NOTEBOOK_NOT_FOUND');
    const access = await notebookAccess(ctx, notebookId);
    if (!hasAccess(access, 'Editor')) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
  } else {
    const notebook = await ensurePersonalNotebook(ctx);
    notebookId = valueOf(notebook, 'id');
  }
  const note = await ctx.db.getRepository('notes').create({ values: {
    title: safeText(values.title || '无标题') || '无标题',
    status: values.status || 'Inbox',
    type: safeText(values.type || '普通笔记', 80) || '普通笔记',
    tags: Array.isArray(values.tags) ? values.tags : [],
    content: values.content || '',
    contentBlocks: values.contentBlocks ?? (String(values.content || '').trim() ? null : [{ type: 'paragraph', content: '' }]),
    notebookId,
    parentId,
    ownerId: userId,
    sort: Number(values.sort || 0),
    icon: safeText(values.icon || '📄', 32),
    cover: values.cover || null,
    startDate: values.startDate || null,
    endDate: values.endDate || null,
    layout: values.layout || {},
    revision: 0,
  } });
  await recordActivity(ctx, 'created', note);
  return note;
}

async function ensureNoCycle(ctx: Context, noteId: string | number, parentId?: string | number | null) {
  let cursor = parentId;
  const seen = new Set([String(noteId)]);
  while (cursor) {
    if (seen.has(String(cursor))) ctx.throw(422, 'NOTE_PARENT_CYCLE');
    seen.add(String(cursor));
    const parent = await ctx.db.getRepository('notes').findOne({ filterByTk: cursor, fields: ['id', 'parentId'] });
    if (!parent) ctx.throw(422, 'NOTE_PARENT_NOT_FOUND');
    cursor = valueOf(parent, 'parentId');
  }
}

async function ensureNoNotebookCycle(ctx: Context, notebookId: string | number, parentId?: string | number | null) {
  let cursor = parentId;
  const seen = new Set([String(notebookId)]);
  while (cursor) {
    if (seen.has(String(cursor))) ctx.throw(422, 'NOTEBOOK_PARENT_CYCLE');
    seen.add(String(cursor));
    const parent = await ctx.db.getRepository('notebooks').findOne({
      filterByTk: cursor,
      fields: ['id', 'parentId', 'deletedAt'],
    });
    if (!parent || valueOf(parent, 'deletedAt')) ctx.throw(422, 'NOTEBOOK_PARENT_NOT_FOUND');
    cursor = valueOf(parent, 'parentId');
  }
}

function adminNoteFilter(params: Record<string, any>) {
  const filter: Record<string, any> = params.trash === '1'
    ? { deletedAt: { $notNull: true } }
    : { deletedAt: null };
  const query = safeText(params.q, 200);
  if (query) filter.$or = searchCandidateFilter(query);
  if (params.status && params.status !== 'all') filter.status = params.status;
  if (params.type && params.type !== 'all') filter.type = params.type;
  if (params.tag && params.tag !== 'all') filter.tags = { $match: params.tag };
  if (params.createdById) filter.createdById = params.createdById;
  if (params.updatedById) filter.updatedById = params.updatedById;
  if (params.createdFrom || params.createdTo) filter.createdAt = {
    ...(params.createdFrom ? { $gte: new Date(params.createdFrom) } : {}),
    ...(params.createdTo ? { $lte: new Date(`${params.createdTo}T23:59:59.999Z`) } : {}),
  };
  if (params.updatedFrom || params.updatedTo) filter.updatedAt = {
    ...(params.updatedFrom ? { $gte: new Date(params.updatedFrom) } : {}),
    ...(params.updatedTo ? { $lte: new Date(`${params.updatedTo}T23:59:59.999Z`) } : {}),
  };
  return filter;
}

function sqlIdentifier(value: unknown) {
  const identifier = String(value || '');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) throw new Error('INVALID_RELATION_IDENTIFIER');
  return `"${identifier}"`;
}

async function relationFieldOptions(ctx: Context, name: string) {
  const field = await ctx.db.getRepository('fields').findOne({ filter: { collectionName: 'notes', name } });
  const options = valueOf(field, 'options') || {};
  if (!options.through || !options.foreignKey || !options.otherKey) throw new Error(`RELATION_METADATA_MISSING:${name}`);
  return options;
}

async function applyAdminRelationFilters(ctx: Context, filter: Record<string, any>, params: Record<string, any>) {
  let candidates: any[] | null = null;
  if (params.relatedId) {
    const options = await relationFieldOptions(ctx, 'relatedNotes');
    const through = sqlIdentifier(options.through); const foreignKey = sqlIdentifier(options.foreignKey); const otherKey = sqlIdentifier(options.otherKey);
    const [rows] = await ctx.db.sequelize.query(
      `SELECT ${foreignKey} AS id FROM ${through} WHERE ${otherKey} = :id UNION SELECT ${otherKey} AS id FROM ${through} WHERE ${foreignKey} = :id`,
      { replacements: { id: params.relatedId } },
    );
    candidates = (rows as any[]).map((row) => row.id);
  }
  if (params.hasAttachment === '1' || params.hasAttachment === '0') {
    const options = await relationFieldOptions(ctx, 'attachments');
    const through = sqlIdentifier(options.through); const foreignKey = sqlIdentifier(options.foreignKey);
    const [rows] = await ctx.db.sequelize.query(`SELECT DISTINCT ${foreignKey} AS id FROM ${through}`);
    const ids = (rows as any[]).map((row) => row.id);
    const attachmentIds = new Set(ids.map(String));
    if (candidates) candidates = candidates.filter((id) => params.hasAttachment === '1' ? attachmentIds.has(String(id)) : !attachmentIds.has(String(id)));
    else if (params.hasAttachment === '1') candidates = ids;
    else filter.id = { $notIn: ids };
  }
  if (candidates) filter.id = { $in: candidates };
}

function adminSort(value: unknown) {
  const allowed = new Set(['createdAt', '-createdAt', 'updatedAt', '-updatedAt', 'title', '-title', 'status', '-status']);
  return allowed.has(String(value)) ? String(value) : '-updatedAt';
}

function countValues(rows: any[], field: string) {
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    const raw = valueOf(row, field);
    const values = Array.isArray(raw) ? raw : [raw || (field === 'type' ? '普通笔记' : '')];
    values.filter(Boolean).forEach((value) => counts.set(String(value), (counts.get(String(value)) || 0) + 1));
  });
  return [...counts.entries()].sort((left, right) => right[1] - left[1]);
}

export default {
  name: 'notesWorkspace',
  actions: {
    async adminOverview(ctx: Context, next: Next) {
      requireAdministrator(ctx);
      const repository = ctx.db.getRepository('notes');
      const activeFilter = { deletedAt: null };
      const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
      const [total, draft, pending, done, month, rows, activities, users, views] = await Promise.all([
        repository.count({ filter: activeFilter }),
        repository.count({ filter: { ...activeFilter, status: 'Draft' } }),
        repository.count({ filter: { ...activeFilter, status: { $in: ['Inbox', 'Writing'] } } }),
        repository.count({ filter: { ...activeFilter, status: 'Done' } }),
        repository.count({ filter: { ...activeFilter, createdAt: { $gte: monthStart } } }),
        repository.find({ filter: activeFilter, fields: ['id', 'title', 'status', 'tags', 'type', 'updatedAt'], sort: '-updatedAt', pageSize: 5000 }),
        ctx.db.getRepository('noteActivities').find({ sort: '-createdAt', pageSize: 20, appends: ['actor'] }),
        ctx.db.getRepository('users').find({ fields: ['id', 'nickname', 'username', 'email'], sort: ['nickname', 'username'], pageSize: 500 }),
        ctx.db.getRepository('noteViews').find({ filter: { ownerId: currentUserId(ctx) }, sort: ['sort', 'createdAt'], pageSize: 100 }),
      ]);
      ctx.body = {
        metrics: { total, draft, pending, done, month },
        tags: countValues(rows, 'tags').slice(0, 12).map(([name, count]) => ({ name: displayText(name, 100), count })),
        types: countValues(rows, 'type').slice(0, 12).map(([name, count]) => ({ name: displayText(name, 80), count })),
        statuses: countValues(rows, 'status').map(([name, count]) => ({ name, count })),
        activities: activities.map(activityPayload),
        users: users.map(publicUser),
        views: views.map(viewSummary),
      };
      await next();
    },

    async adminList(ctx: Context, next: Next) {
      requireAdministrator(ctx);
      const urlParams = ctx.action.params || {};
      if (urlParams.q !== undefined) ctx.throw(405, 'SEARCH_REQUIRES_POST');
      const params = { ...urlParams, ...(urlParams.values || {}) };
      const page = Math.max(1, Math.trunc(Number(params.page) || 1));
      const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(params.pageSize) || 10)));
      const query = searchTerm(params.q);
      const tag = params.tag && params.tag !== 'all' ? searchTerm(params.tag) : '';
      if ((params.q && !query) || (params.tag && params.tag !== 'all' && !tag)) {
        ctx.body = { rows: [], total: 0, page, pageSize, totalPage: 1 };
        await next();
        return;
      }
      const filter = adminNoteFilter({ ...params, q: query, tag });
      await applyAdminRelationFilters(ctx, filter, params);
      const repository = ctx.db.getRepository('notes');
      const offset = (page - 1) * pageSize;
      const options = {
        filter, logging: false, sort: [adminSort(params.sort), 'id'],
        fields: [...NOTE_SUMMARY_FIELDS, 'priority', 'score'],
        appends: NOTE_DETAIL_APPENDS,
      };
      const rows = [];
      let total = 0;
      function projected(row: any, search?: { body: string; snippet: string }) {
        const raw = toPlain(row);
        return {
          ...noteSummary(raw, { access: 'Owner', ...search }),
          relatedNoteCount: (raw.relatedNotes || []).filter((relation: any) => !relation.deletedAt).length,
        };
      }
      if (query || tag) {
        for await (const batch of readRepository(repository, options)) {
          for (const row of batch) {
            const match = query ? searchProjection(row, query) : undefined;
            if (match === null) continue;
            if (tag && !(valueOf(row, 'tags') || []).some((value: unknown) => displayText(value, 100) === tag)) continue;
            if (total >= offset && rows.length < pageSize) rows.push(projected(row, match));
            total += 1;
          }
        }
      } else {
        const [batch, count] = await Promise.all([repository.find({ ...options, limit: pageSize, offset }), repository.count({ filter })]);
        rows.push(...batch.map((row: any) => projected(row)));
        total = count;
      }
      ctx.body = { rows, total, page, pageSize, totalPage: Math.max(1, Math.ceil(total / pageSize)) };
      await next();
    },

    async adminGet(ctx: Context, next: Next) {
      requireAdministrator(ctx);
      const id = ctx.action.params.id;
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: id, appends: NOTE_DETAIL_APPENDS });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      const [activities, revisions, collaborators] = await Promise.all([
        ctx.db.getRepository('noteActivities').find({ filter: { noteId: id }, sort: '-createdAt', pageSize: 50, appends: ['actor'] }),
        ctx.db.getRepository('noteRevisions').find({ filter: { noteId: id }, sort: '-createdAt', pageSize: 20, appends: ['author'] }),
        ctx.db.getRepository('noteCollaborators').find({ filter: { noteId: id }, sort: 'createdAt', pageSize: 100, appends: ['user'] }),
      ]);
      const related = (valueOf(note, 'relatedNotes') || []).filter((record: any) => !valueOf(record, 'deletedAt'))
        .map((record: any) => noteSummary(record, { access: 'Owner', body: '' }));
      ctx.body = {
        ...noteDetail(note, related, { access: 'Owner' }),
        activities: activities.map(activityPayload),
        revisions: revisions.map(revisionPayload),
        collaborators: collaborators.map(collaboratorPayload),
      };
      await next();
    },

    async adminBulk(ctx: Context, next: Next) {
      requireAdministrator(ctx);
      const values = ctx.action.params.values || {};
      const ids = Array.isArray(values.ids) ? [...new Set(values.ids.map(String))].slice(0, 500) : [];
      if (!ids.length) ctx.throw(422, 'ADMIN_SELECTION_REQUIRED');
      const notes = await ctx.db.getRepository('notes').find({ filter: { id: { $in: ids } }, pageSize: 500 });
      if (values.action === 'status') {
        if (!['Inbox', 'Draft', 'Writing', 'Done', 'Archived'].includes(values.status)) ctx.throw(422, 'INVALID_STATUS');
        await Promise.all(notes.map(async (note: any) => { await note.update({ status: values.status }); await recordActivity(ctx, 'updated', note, { fields: ['status'], bulk: true }); }));
      } else if (values.action === 'addTag') {
        const tag = safeText(values.tag, 50); if (!tag) ctx.throw(422, 'TAG_REQUIRED');
        await Promise.all(notes.map(async (note: any) => { const tags = [...new Set([...(valueOf(note, 'tags') || []), tag])]; await note.update({ tags }); await recordActivity(ctx, 'updated', note, { fields: ['tags'], bulk: true }); }));
      } else if (values.action === 'trash') {
        await Promise.all(notes.map(async (note: any) => { await note.update({ deletedAt: new Date() }); await recordActivity(ctx, 'trashed', note, { bulk: true }); }));
      } else if (values.action === 'restore') {
        await Promise.all(notes.map(async (note: any) => { await note.update({ deletedAt: null }); await recordActivity(ctx, 'restored', note, { bulk: true }); }));
      } else ctx.throw(422, 'INVALID_BULK_ACTION');
      ctx.body = { updated: notes.length };
      await next();
    },

    async bootstrap(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const defaultNotebook = await ensurePersonalNotebook(ctx);
      const [access, views, templates] = await Promise.all([
        loadWorkspaceAccess(ctx, true),
        ctx.db.getRepository('noteViews').find({ filter: { ownerId: userId }, sort: ['sort', 'createdAt'] }),
        ctx.db.getRepository('noteTemplates').find({
          filter: { $or: [{ ownerId: userId }, { shared: true }] },
          sort: '-updatedAt',
          fields: ['id', 'ownerId', 'shared', 'title', 'description', 'icon', 'createdAt', 'updatedAt'],
        }),
      ]);
      const notes = await listAccessibleNotes(ctx, access);
      const notebooks = access.notebooks.flatMap((notebook) => {
        const permission = access.notebookPermission(notebook.id);
        return permission
          ? [notebookSummary(notebook, permission, String(notebook.id) === String(valueOf(defaultNotebook, 'id')))]
          : [];
      });
      ctx.body = { notes, notebooks, views: views.map(viewSummary), templates: templates.map(templateSummary) };
      await next();
    },

    async dashboard(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const [access, reminders] = await Promise.all([
        loadWorkspaceAccess(ctx),
        ctx.db.getRepository('noteReminders').find({
          filter: { userId, status: 'pending' },
          sort: 'dueAt',
          pageSize: 100,
        }),
      ]);
      const ids = access.visibleNotes.map((note) => note.id);
      const [notes, activityRecords] = await Promise.all([
        listAccessibleNotes(ctx, access, { dashboard: true }),
        ids.length
          ? ctx.db.getRepository('noteActivities').find({
            filter: { noteId: { $in: ids } }, sort: ['-createdAt', '-id'], limit: 30, appends: ['actor'],
          })
          : [],
      ]);
      const accessibleIds = new Set(notes.map((note: any) => String(note.id)));
      const activities = activityRecords
        .filter((activity: any) => accessibleIds.has(String(valueOf(activity, 'noteId'))))
        .slice(0, 30)
        .map(activityPayload);
      const recentUploads = notes
        .flatMap((note: any) => (note.attachments || []).map((attachment: any) => ({
          ...attachment,
          noteId: note.id,
          noteTitle: note.title,
          access: note.access,
        })))
        .sort((left: any, right: any) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
        .slice(0, 12);
      ctx.body = {
        reminders: reminders.filter((reminder: any) => accessibleIds.has(String(valueOf(reminder, 'noteId')))).map(reminderPayload),
        activities,
        recentUploads,
      };
      await next();
    },

    async listMembers(ctx: Context, next: Next) {
      currentUserId(ctx);
      const query = safeText(ctx.action.params.q, 100);
      const filter = query ? {
        $or: [
          { nickname: { $includes: query } },
          { username: { $includes: query } },
          { email: { $includes: query } },
        ],
      } : {};
      const users = await ctx.db.getRepository('users').find({
        filter,
        fields: ['id', 'nickname', 'username', 'email'],
        sort: ['nickname', 'username'],
        pageSize: 50,
      });
      ctx.body = users.map(publicUser);
      await next();
    },

    async saveView(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      const title = safeText(values.title, 100);
      const type = String(values.type || 'list');
      if (!title) ctx.throw(422, 'VIEW_TITLE_REQUIRED');
      if (!VIEW_TYPES.has(type)) ctx.throw(422, 'INVALID_VIEW_TYPE');
      if (values.notebookId) {
        const access = await notebookAccess(ctx, values.notebookId);
        if (!access) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
      }
      let view = values.id
        ? await ctx.db.getRepository('noteViews').findOne({ filter: { id: values.id, ownerId: userId } })
        : null;
      const patch = {
        title,
        type,
        notebookId: values.notebookId || null,
        config: values.config && typeof values.config === 'object' ? values.config : {},
        sort: Number(values.sort || 0),
        ownerId: userId,
      };
      if (view) await view.update(patch);
      else view = await ctx.db.getRepository('noteViews').create({ values: patch });
      ctx.body = viewSummary(view);
      await next();
    },

    async deleteView(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const id = ctx.action.params.values?.id;
      const view = await ctx.db.getRepository('noteViews').findOne({ filter: { id, ownerId: userId } });
      if (!view) ctx.throw(404, 'VIEW_NOT_FOUND');
      await ctx.db.getRepository('noteViews').destroy({ filterByTk: id });
      ctx.body = { id };
      await next();
    },

    async createTemplate(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      if (values.shared === true) ctx.throw(422, 'TEMPLATE_SHARE_UNAVAILABLE');
      let note: any;
      if (values.noteId !== undefined && values.noteId !== null) {
        note = await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId });
        if (!note || valueOf(note, 'deletedAt')) ctx.throw(404, 'NOTE_NOT_FOUND');
        await requireNoteAccess(ctx, note, 'Editor');
      }
      const source = note ? toPlain(note) : values;
      const template = await ctx.db.getRepository('noteTemplates').create({ values: {
        title: templateText(values.title, 100) || templateText(source.title, 100) || '无标题模板',
        icon: templateText(source.icon, 32) || '📄',
        description: templateText(values.description, 500),
        ...templateBody(source),
        properties: templateProperties(note ? source : undefined),
        ownerId: userId,
        shared: false,
      } });
      if (note) await recordActivity(ctx, 'template-created', note, { templateId: valueOf(template, 'id') });
      ctx.body = templateSummary(template);
      await next();
    },

    async getTemplate(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const template = await readTemplate(ctx, ctx.action.params.id, userId);
      const plain = toPlain(template);
      const originalMetadata = String(plain.ownerId) === String(userId) ? { title: plain.title, description: plain.description } : {};
      ctx.body = { ...templateSummary(template), ...originalMetadata, ...templateBody(plain) };
      await next();
    },

    async updateTemplate(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      const title = templateText(values.title, 100);
      if (!title) ctx.throw(422, 'TEMPLATE_TITLE_REQUIRED');
      const template = await ctx.db.sequelize.transaction(async (transaction: any) => {
        const record = await readTemplate(ctx, values.id, userId, true, transaction);
        if (new Date(valueOf(record, 'updatedAt')).getTime() !== new Date(values.expectedUpdatedAt).getTime()) {
          ctx.throw(409, 'TEMPLATE_CONFLICT');
        }
        const body = typeof values.content === 'string' ? templateBody(values) : {};
        return record.update({ title, description: templateText(values.description, 500), ...body }, { transaction });
      });
      ctx.body = templateSummary(template);
      await next();
    },

    async duplicateTemplate(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const source = toPlain(await readTemplate(ctx, ctx.action.params.values?.id, userId));
      const template = await ctx.db.getRepository('noteTemplates').create({ values: {
        title: (templateText(source.title, 95) || '无标题模板') + ' 副本',
        icon: templateText(source.icon, 32) || '📄',
        description: templateText(source.description, 500),
        ...templateBody(source),
        properties: templateProperties(source.properties),
        ownerId: userId,
        shared: false,
      } });
      ctx.body = templateSummary(template);
      await next();
    },

    async instantiateTemplate(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      const template = toPlain(await readTemplate(ctx, values.templateId, userId));
      const note = await createNoteRecord(ctx, {
        ...templateProperties(template.properties),
        ...templateBody(template),
        title: templateText(values.title, 100) || template.title,
        icon: template.icon || '📄',
        notebookId: values.notebookId || null,
        parentId: values.parentId || null,
      });
      await recordActivity(ctx, 'template-used', note, { templateId: values.templateId });
      ctx.body = await notePayload(ctx, note);
      await next();
    },

    async deleteTemplate(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const id = ctx.action.params.values?.id;
      await readTemplate(ctx, id, userId, true);
      await ctx.db.getRepository('noteTemplates').destroy({ filterByTk: id });
      ctx.body = { id };
      await next();
    },

    async createNotebook(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      const title = String(values.title || '').trim();
      const parentId = values.parentId || null;
      if (!title) ctx.throw(422, 'NOTEBOOK_TITLE_REQUIRED');
      if (parentId) {
        const access = await notebookAccess(ctx, parentId);
        if (!hasAccess(access, 'Editor')) ctx.throw(403, 'NOTEBOOK_PARENT_FORBIDDEN');
      }
      const notebook = await ctx.db.getRepository('notebooks').create({ values: {
        title,
        icon: String(values.icon || '📚').slice(0, 32),
        parentId,
        ownerId: userId,
        sort: Number(values.sort || 0),
      } });
      ctx.body = notebookSummary(notebook, 'Owner');
      await next();
    },

    async updateNotebook(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const notebook = await ctx.db.getRepository('notebooks').findOne({ filterByTk: values.id });
      if (!notebook || valueOf(notebook, 'deletedAt')) ctx.throw(404, 'NOTEBOOK_NOT_FOUND');
      const access = await notebookAccess(ctx, values.id);
      if (!hasAccess(access, 'Editor')) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
      const patch: Record<string, unknown> = {};
      if (values.title !== undefined) {
        const title = String(values.title).trim();
        if (!title) ctx.throw(422, 'NOTEBOOK_TITLE_REQUIRED');
        patch.title = title;
      }
      if (values.icon !== undefined) patch.icon = String(values.icon || '📚').slice(0, 32);
      if (values.sort !== undefined) patch.sort = Number(values.sort || 0);
      await notebook.update(patch);
      ctx.body = notebookSummary(notebook, access!);
      await next();
    },

    async moveNotebook(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const parentId = values.parentId || null;
      const notebook = await ctx.db.getRepository('notebooks').findOne({ filterByTk: values.id });
      if (!notebook || valueOf(notebook, 'deletedAt')) ctx.throw(404, 'NOTEBOOK_NOT_FOUND');
      const access = await notebookAccess(ctx, values.id);
      if (!hasAccess(access, 'Editor')) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
      await ensureNoNotebookCycle(ctx, values.id, parentId);
      if (parentId) {
        const parentAccess = await notebookAccess(ctx, parentId);
        if (!hasAccess(parentAccess, 'Editor')) ctx.throw(403, 'NOTEBOOK_PARENT_FORBIDDEN');
      }
      await notebook.update({ parentId, sort: Number(values.sort || 0) });
      ctx.body = notebookSummary(notebook, access!);
      await next();
    },

    async trashNotebook(ctx: Context, next: Next) {
      const id = ctx.action.params.values?.id;
      const notebook = await ctx.db.getRepository('notebooks').findOne({ filterByTk: id });
      if (!notebook || valueOf(notebook, 'deletedAt')) ctx.throw(404, 'NOTEBOOK_NOT_FOUND');
      const access = await notebookAccess(ctx, id);
      if (!hasAccess(access, 'Owner')) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
      const ownerId = valueOf(notebook, 'ownerId');
      const notebooks = await treeRecords(ctx, 'notebooks', id);
      const notebookIds = notebooks.map((item: any) => valueOf(item, 'id'));
      const notes = await ctx.db.getRepository('notes').find({ filter: { notebookId: { $in: notebookIds }, deletedAt: null }, pageSize: 10000 });
      const deletedAt = new Date();
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        for (const item of notebooks) await item.update({ deletedAt }, { transaction });
        for (const note of notes) await note.update({ deletedAt }, { transaction });
      });
      // Every owner must retain one active root notebook for notes created
      // without an explicit destination. Deleting the current default now
      // promotes another root, or creates a fresh empty default when needed.
      const defaultNotebook = await ensureNotebookForOwner(ctx, ownerId);
      const defaultAccess = await notebookAccess(ctx, valueOf(defaultNotebook, 'id'));
      ctx.body = {
        notebookIds,
        noteIds: notes.map((item: any) => valueOf(item, 'id')),
        defaultNotebook: defaultAccess ? notebookSummary(defaultNotebook, defaultAccess, true) : undefined,
      };
      await next();
    },

    async listNotebookTrash(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const roles: string[] = ctx.state.currentRoles || [];
      const records = await ctx.db.getRepository('notebooks').find({
        filter: roles.includes('root') || roles.includes('admin') ? { deletedAt: { $notNull: true } } : { ownerId: userId, deletedAt: { $notNull: true } },
        sort: '-deletedAt', pageSize: 1000,
      });
      const deletedIds = new Set(records.map((item: any) => String(valueOf(item, 'id'))));
      ctx.body = records.filter((item: any) => !valueOf(item, 'parentId') || !deletedIds.has(String(valueOf(item, 'parentId'))))
        .map((item: any) => notebookSummary(item, 'Owner'));
      await next();
    },

    async restoreNotebook(ctx: Context, next: Next) {
      const id = ctx.action.params.values?.id;
      const notebook = await ctx.db.getRepository('notebooks').findOne({ filterByTk: id });
      if (!notebook || !valueOf(notebook, 'deletedAt')) ctx.throw(404, 'NOTEBOOK_NOT_FOUND');
      if (!canManageDeletedRecord(ctx, notebook)) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
      const notebooks = await treeRecords(ctx, 'notebooks', id);
      const notebookIds = notebooks.map((item: any) => valueOf(item, 'id'));
      const notes = await ctx.db.getRepository('notes').find({ filter: { notebookId: { $in: notebookIds }, deletedAt: { $notNull: true } }, pageSize: 10000 });
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        for (const item of notebooks) await item.update({ deletedAt: null }, { transaction });
        for (const note of notes) await note.update({ deletedAt: null }, { transaction });
      });
      ctx.body = { notebookIds, noteIds: notes.map((item: any) => valueOf(item, 'id')) };
      await next();
    },

    async search(ctx: Context, next: Next) {
      currentUserId(ctx);
      if ((ctx as Context & { method?: string }).method !== 'POST') ctx.throw(405, 'SEARCH_REQUIRES_POST');
      const query = searchTerm(ctx.action.params.values?.q);
      ctx.body = query ? await listAccessibleNotes(ctx, await loadWorkspaceAccess(ctx), { search: query }) : [];
      await next();
    },

    async get(ctx: Context, next: Next) {
      const id = ctx.action.params.id || ctx.action.params.filterByTk;
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: id, appends: NOTE_DETAIL_APPENDS });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, note, 'Viewer');
      ctx.body = await notePayload(ctx, note);
      await next();
    },

    async visit(ctx: Context, next: Next) {
      const noteId = ctx.action.params.values?.noteId;
      await requireNoteAccess(ctx, noteId, 'Viewer');
      ctx.body = await updateNoteState(ctx, noteId, { lastVisitedAt: new Date() });
      await next();
    },

    async create(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const note = await createNoteRecord(ctx, values);
      ctx.body = await notePayload(ctx, note);
      await next();
    },

    async save(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      const id = values.id;
      const expected = Number(values.expectedRevision);
      const patch = cleanPatch(values.patch);
      if (!id || !Number.isInteger(expected)) ctx.throw(400, 'INVALID_SAVE_REQUEST');
      const existing = await ctx.db.getRepository('notes').findOne({ filterByTk: id });
      if (!existing) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, existing, 'Editor');

      let saved: any;
      let latest: any;
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        const NoteModel = ctx.db.getModel('notes');
        const locked = await NoteModel.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!locked) ctx.throw(404, 'NOTE_NOT_FOUND');
        if (valueOf(locked, 'deletedAt')) ctx.throw(403, 'NOTE_FORBIDDEN');
        const latestRevision = Number(valueOf(locked, 'revision') || 0);
        if (latestRevision !== expected && values.force !== true) {
          latest = locked;
          return;
        }
        const latestAuto = await ctx.db.getRepository('noteRevisions').findOne({
          filter: { noteId: id, automatic: true },
          sort: '-createdAt',
          transaction,
        });
        const lastSnapshot = valueOf(latestAuto, 'createdAt');
        const snapshotDue = !lastSnapshot || Date.now() - new Date(lastSnapshot).getTime() >= 10 * 60 * 1000;
        const contentChanged = 'content' in patch || 'contentBlocks' in patch;
        if ((contentChanged && snapshotDue) || values.reason === 'ai-replace' || values.reason === 'leave') {
          await createSnapshot(ctx, locked, { transaction, reason: values.reason || 'auto' });
        }
        const nextRevision = latestRevision + 1;
        await locked.update({ ...patch, revision: nextRevision, updatedById: userId }, { transaction });
        saved = locked;
        await pruneAutomaticSnapshots(ctx, id, transaction);
      });
      if (latest) {
        const latestNote = await notePayload(ctx, latest);
        ctx.status = 409;
        ctx.body = { code: 'NOTE_CONFLICT', latestNote, latestRevision: valueOf(latest, 'revision') };
        return;
      }
      await recordActivity(ctx, values.reason === 'ai-replace' ? 'ai-updated' : 'updated', saved, {
        fields: Object.keys(patch).filter((key) => key !== 'content' && key !== 'contentBlocks'),
        contentChanged: 'content' in patch || 'contentBlocks' in patch,
      });
      ctx.body = { note: await notePayload(ctx, saved), revision: valueOf(saved, 'revision') };
      await next();
    },

    async move(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: values.id });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, note, 'Editor');
      await ensureNoCycle(ctx, values.id, values.parentId || null);
      if (values.parentId) {
        const parent = await ctx.db.getRepository('notes').findOne({ filterByTk: values.parentId });
        await requireNoteAccess(ctx, parent, 'Editor');
        values.notebookId = valueOf(parent, 'notebookId');
      } else if (values.notebookId) {
        const access = await notebookAccess(ctx, values.notebookId);
        if (!hasAccess(access, 'Editor')) ctx.throw(403, 'NOTEBOOK_FORBIDDEN');
      }
      await note.update({ parentId: values.parentId || null, notebookId: values.notebookId || valueOf(note, 'notebookId'), sort: Number(values.sort || 0) });
      await recordActivity(ctx, 'moved', note);
      ctx.body = await notePayload(ctx, note);
      await next();
    },

    async setState(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      await requireNoteAccess(ctx, values.noteId, 'Viewer');
      const patch = Object.fromEntries(Object.entries(values).filter(([key, value]) => ['favorite', 'expanded'].includes(key) && typeof value === 'boolean'));
      ctx.body = await updateNoteState(ctx, values.noteId, patch);
      await next();
    },

    async setRelatedNotes(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, note, 'Editor');
      const ids = Array.isArray(values.ids) ? [...new Set(values.ids.map(String))].filter((id) => id !== String(values.noteId)) : [];
      for (const id of ids) await requireNoteAccess(ctx, id, 'Viewer');
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        const locked = await ctx.db.getModel('notes').findByPk(values.noteId, { transaction, lock: transaction.LOCK.UPDATE });
        await requireNoteAccess(ctx, locked, 'Editor');
        const relation = ctx.db.getRepository('notes.relatedNotes', values.noteId);
        const current = await readAll(relation, { fields: ['id', 'ownerId', 'parentId', 'notebookId', 'deletedAt'], sort: 'id', transaction });
        const inaccessible = await Promise.all(current.map(async (record) =>
          await noteAccess(ctx, record) ? null : record.id,
        ));
        const retained = inaccessible.filter((id): id is RecordId => id != null).map(String);
        await relation.set([...new Set([...ids, ...retained])], { transaction });
      });
      await recordActivity(ctx, 'relations-updated', note, { count: ids.length });
      const updated = await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId, appends: NOTE_DETAIL_APPENDS });
      ctx.body = await notePayload(ctx, updated);
      await next();
    },

    async trash(ctx: Context, next: Next) {
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: ctx.action.params.values?.id });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, note, 'Owner');
      const records = await treeRecords(ctx, 'notes', valueOf(note, 'id'));
      const deletedAt = new Date();
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        for (const item of records) await item.update({ deletedAt }, { transaction });
      });
      await recordActivity(ctx, 'trashed', note);
      ctx.body = { ...noteSummary(note, { access: 'Owner', body: '' }), deletedAt, trashedIds: records.map((item: any) => valueOf(item, 'id')) };
      await next();
    },

    async listTrash(ctx: Context, next: Next) {
      currentUserId(ctx);
      const records = await readAll(ctx.db.getRepository('notes'), {
        filter: { deletedAt: { $notNull: true } },
        fields: NOTE_SUMMARY_FIELDS.filter((field) => field !== 'content'),
        sort: ['-deletedAt', 'id'],
      });
      const notes = [];
      for (const record of records) {
        if (await noteAccess(ctx, record, new Set(), true) === 'Owner') {
          notes.push(noteSummary(record, { access: 'Owner', body: '' }));
        }
      }
      const ids = new Set(notes.map((item: any) => String(valueOf(item, 'id'))));
      ctx.body = notes.filter((item: any) => !valueOf(item, 'parentId') || !ids.has(String(valueOf(item, 'parentId'))));
      await next();
    },

    async restore(ctx: Context, next: Next) {
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: ctx.action.params.values?.id });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      if (await noteAccess(ctx, note, new Set(), true) !== 'Owner') ctx.throw(403, 'NOTE_FORBIDDEN');
      const records = await treeRecords(ctx, 'notes', valueOf(note, 'id'));
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        for (const item of records) if (valueOf(item, 'deletedAt')) await item.update({ deletedAt: null }, { transaction });
      });
      await recordActivity(ctx, 'restored', note);
      const restored = await ctx.db.getRepository('notes').findOne({ filterByTk: valueOf(note, 'id') });
      ctx.body = { ...await notePayload(ctx, restored), restoredIds: records.map((item: any) => valueOf(item, 'id')) };
      await next();
    },

    async destroy(ctx: Context, next: Next) {
      const id = ctx.action.params.values?.id;
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: id });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      if (await noteAccess(ctx, note, new Set(), true) !== 'Owner') ctx.throw(403, 'NOTE_FORBIDDEN');
      const confirm = ctx.action.params.values?.confirm;
      const title = valueOf(note, 'title');
      if (confirm !== title && confirm !== displayText(title)) ctx.throw(422, 'DELETE_CONFIRMATION_MISMATCH');
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        // Support collections intentionally use scalar noteId fields because
        // `notes` is registered dynamically. Clean them atomically here.
        for (const collection of ['noteComments', 'noteRevisions', 'noteCollaborators', 'noteUserStates', 'noteActivities', 'noteReminders']) {
          await ctx.db.getRepository(collection).destroy({ filter: { noteId: id }, transaction });
        }
        await ctx.db.getRepository('notes').destroy({ filterByTk: id, transaction });
      });
      ctx.body = { id };
      await next();
    },

    async share(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      await requireNoteAccess(ctx, values.noteId, 'Owner');
      const permission = normalizeAccess(values.permission);
      if (!permission) ctx.throw(422, 'INVALID_PERMISSION');
      const repository = ctx.db.getRepository('noteCollaborators');
      let collaborator = await repository.findOne({ filter: { noteId: values.noteId, userId: values.userId } });
      if (collaborator) await collaborator.update({ permission });
      else collaborator = await repository.create({ values: { noteId: values.noteId, userId: values.userId, permission } });
      const result = await repository.findOne({ filterByTk: valueOf(collaborator, 'id'), appends: ['user'] });
      await recordActivity(ctx, 'shared', await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId }), {
        userId: values.userId,
        permission,
      });
      ctx.body = collaboratorPayload(result || collaborator);
      await next();
    },

    async listCollaborators(ctx: Context, next: Next) {
      const noteId = ctx.action.params.noteId;
      await requireNoteAccess(ctx, noteId, 'Owner');
      const records = await ctx.db.getRepository('noteCollaborators').find({
        filter: { noteId },
        sort: 'createdAt',
        pageSize: 500,
        appends: ['user'],
      });
      ctx.body = records.map(collaboratorPayload);
      await next();
    },

    async unshare(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      await requireNoteAccess(ctx, values.noteId, 'Owner');
      const repository = ctx.db.getRepository('noteCollaborators');
      const collaborator = await repository.findOne({ filter: { noteId: values.noteId, userId: values.userId } });
      if (!collaborator) ctx.throw(404, 'COLLABORATOR_NOT_FOUND');
      await repository.destroy({ filterByTk: valueOf(collaborator, 'id') });
      await recordActivity(ctx, 'unshared', await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId }), {
        userId: values.userId,
      });
      ctx.body = { id: valueOf(collaborator, 'id') };
      await next();
    },

    async createReminder(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, note, 'Viewer');
      const dueAt = new Date(values.dueAt);
      if (Number.isNaN(dueAt.getTime())) ctx.throw(422, 'INVALID_REMINDER_DATE');
      const reminder = await ctx.db.getRepository('noteReminders').create({ values: {
        noteId: values.noteId,
        userId: currentUserId(ctx),
        title: safeText(values.title || valueOf(note, 'title'), 160) || '笔记提醒',
        dueAt,
        status: 'pending',
      } });
      await recordActivity(ctx, 'reminder-created', note, { dueAt: dueAt.toISOString() });
      ctx.body = reminderPayload(reminder);
      await next();
    },

    async updateReminder(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const values = ctx.action.params.values || {};
      const reminder = await ctx.db.getRepository('noteReminders').findOne({
        filter: { id: values.id, userId },
      });
      if (!reminder) ctx.throw(404, 'REMINDER_NOT_FOUND');
      await requireNoteAccess(ctx, valueOf(reminder, 'noteId'), 'Viewer');
      const patch: Record<string, unknown> = {};
      if (values.completed === true) {
        patch.status = 'completed';
        patch.completedAt = new Date();
      } else if (values.completed === false) {
        patch.status = 'pending';
        patch.completedAt = null;
      }
      if (values.dueAt !== undefined) {
        const dueAt = new Date(values.dueAt);
        if (Number.isNaN(dueAt.getTime())) ctx.throw(422, 'INVALID_REMINDER_DATE');
        patch.dueAt = dueAt;
      }
      if (values.title !== undefined) patch.title = safeText(values.title, 160);
      await reminder.update(patch);
      ctx.body = reminderPayload(reminder);
      await next();
    },

    async deleteReminder(ctx: Context, next: Next) {
      const userId = currentUserId(ctx);
      const id = ctx.action.params.values?.id;
      const reminder = await ctx.db.getRepository('noteReminders').findOne({ filter: { id, userId } });
      if (!reminder) ctx.throw(404, 'REMINDER_NOT_FOUND');
      await ctx.db.getRepository('noteReminders').destroy({ filterByTk: id });
      ctx.body = { id };
      await next();
    },

    async listComments(ctx: Context, next: Next) {
      const noteId = ctx.action.params.noteId;
      await requireNoteAccess(ctx, noteId, 'Viewer');
      const records = await ctx.db.getRepository('noteComments').find({
        filter: { noteId }, sort: 'createdAt', appends: ['author', 'replies', 'replies.author'], pageSize: 1000,
      });
      const ids = new Set(records.map((record: any) => String(valueOf(record, 'id'))));
      ctx.body = records.map((record: any) => {
        const parent = valueOf(record, 'parentId');
        return { ...commentPayload(record, noteId), parentId: parent && ids.has(String(parent)) ? parent : null };
      });
      await next();
    },

    async comment(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      await requireNoteAccess(ctx, values.noteId, 'Commenter');
      if (values.parentId) {
        const parent = await ctx.db.getRepository('noteComments').findOne({
          filter: { id: values.parentId, noteId: values.noteId }, fields: ['id'],
        });
        if (!parent) ctx.throw(404, 'COMMENT_PARENT_NOT_FOUND');
      }
      if (!String(values.body || '').trim()) ctx.throw(422, 'COMMENT_EMPTY');
      const requestedMentions = Array.isArray(values.mentions) ? [...new Set(values.mentions.map(String))].slice(0, 50) : [];
      const mentionedUsers = requestedMentions.length ? await ctx.db.getRepository('users').find({
        filter: { id: { $in: requestedMentions } }, fields: ['id'], pageSize: 50,
      }) : [];
      const mentions = mentionedUsers.map((user: any) => valueOf(user, 'id'));
      const comment = await ctx.db.getRepository('noteComments').create({ values: {
        noteId: values.noteId,
        parentId: values.parentId || null,
        authorId: currentUserId(ctx),
        body: String(values.body).trim(),
        mentions,
      } });
      ctx.app.emit('notesWorkspace.comment.created', { comment: toPlain(comment), mentions });
      await recordActivity(ctx, 'commented', await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId }), {
        commentId: valueOf(comment, 'id'),
      });
      ctx.body = toPlain(comment);
      await next();
    },

    async resolveComment(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const comment = await ctx.db.getRepository('noteComments').findOne({ filterByTk: values.id });
      if (!comment) ctx.throw(404, 'COMMENT_NOT_FOUND');
      await requireNoteAccess(ctx, valueOf(comment, 'noteId'), 'Commenter');
      await comment.update(values.resolved === false
        ? { resolvedAt: null, resolvedById: null }
        : { resolvedAt: new Date(), resolvedById: currentUserId(ctx) });
      ctx.body = toPlain(comment);
      await next();
    },

    async listRevisions(ctx: Context, next: Next) {
      const noteId = ctx.action.params.noteId;
      await requireNoteAccess(ctx, noteId, 'Viewer');
      const records = await ctx.db.getRepository('noteRevisions').find({
        filter: { noteId }, sort: '-createdAt', pageSize: 1000, appends: ['author'],
      });
      ctx.body = records.map(revisionPayload);
      await next();
    },

    async createRevision(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId });
      if (!note) ctx.throw(404, 'NOTE_NOT_FOUND');
      await requireNoteAccess(ctx, note, 'Editor');
      await createSnapshot(ctx, note, { reason: 'manual', label: String(values.label || '').trim() || undefined });
      ctx.body = { revision: valueOf(note, 'revision') };
      await next();
    },

    async restoreRevision(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      const revision = await ctx.db.getRepository('noteRevisions').findOne({ filterByTk: values.id });
      if (!revision) ctx.throw(404, 'REVISION_NOT_FOUND');
      const note = await ctx.db.getRepository('notes').findOne({ filterByTk: valueOf(revision, 'noteId') });
      await requireNoteAccess(ctx, note, 'Editor');
      await ctx.db.sequelize.transaction(async (transaction: any) => {
        await createSnapshot(ctx, note, { transaction, reason: 'before-restore' });
        await note.update({
          ...valueOf(revision, 'properties'),
          content: valueOf(revision, 'content'),
          contentBlocks: valueOf(revision, 'contentBlocks'),
          revision: Number(valueOf(note, 'revision') || 0) + 1,
        }, { transaction });
      });
      await recordActivity(ctx, 'revision-restored', note, { revision: valueOf(revision, 'revision') });
      ctx.body = await notePayload(ctx, note);
      await next();
    },

    async attach(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      await requireNoteAccess(ctx, values.noteId, 'Editor');
      const attachment = await ctx.db.getRepository('attachments').findOne({
        filter: { id: values.attachmentId, createdById: currentUserId(ctx) },
      });
      if (!attachment) ctx.throw(404, 'ATTACHMENT_NOT_FOUND');
      const association = ctx.db.getRepository('notes.attachments', values.noteId);
      await association.add(values.attachmentId);
      await recordActivity(ctx, 'uploaded', await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId }), {
        attachmentId: values.attachmentId,
        filename: valueOf(attachment, 'filename') || valueOf(attachment, 'title'),
      });
      ctx.body = attachmentDetail(attachment);
      await next();
    },

    async syncAttachments(ctx: Context, next: Next) {
      const values = ctx.action.params.values || {};
      await requireNoteAccess(ctx, values.noteId, 'Editor');
      const association = ctx.db.getRepository('notes.attachments', values.noteId);
      const current = await association.find({ pageSize: 1000 });
      const requested = new Set((Array.isArray(values.attachmentIds) ? values.attachmentIds : []).map(String));
      const retained = current.filter((attachment: any) => requested.has(String(valueOf(attachment, 'id'))));
      const removed = current.filter((attachment: any) => !requested.has(String(valueOf(attachment, 'id'))));
      await association.set(retained.map((attachment: any) => valueOf(attachment, 'id')));
      if (removed.length) {
        await recordActivity(ctx, 'attachments-removed', await ctx.db.getRepository('notes').findOne({ filterByTk: values.noteId }), {
          attachmentIds: removed.map((attachment: any) => valueOf(attachment, 'id')),
          filenames: removed.map((attachment: any) => valueOf(attachment, 'filename') || valueOf(attachment, 'title')),
        });
      }
      ctx.body = retained.map(attachmentDetail);
      await next();
    },

    async download(ctx: Context, next: Next) {
      const noteId = ctx.action.params.noteId;
      const attachmentId = ctx.action.params.id;
      await requireNoteAccess(ctx, noteId, 'Viewer');
      const association = ctx.db.getRepository('notes.attachments', noteId);
      const attachment = await association.findOne({ filterByTk: attachmentId });
      if (!attachment) ctx.throw(404, 'ATTACHMENT_NOT_FOUND');
      const fileManager = ctx.app.pm.get('file-manager');
      const result = await fileManager.getFileStream(toPlain(attachment));
      const filename = String(valueOf(attachment, 'filename') || valueOf(attachment, 'title') || 'download');
      const disposition = ctx.action.params.download === '1' ? 'attachment' : 'inline';
      ctx.set('Cache-Control', 'private, no-store');
      ctx.set('X-Content-Type-Options', 'nosniff');
      ctx.set('Content-Type', result.contentType || valueOf(attachment, 'mimetype') || 'application/octet-stream');
      ctx.set('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}`);
      ctx.body = result.stream;
      await next();
    },
  },
};
