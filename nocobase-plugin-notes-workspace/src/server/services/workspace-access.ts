import type { Context } from '@nocobase/actions';
import { highestAccess, isAdministrator, normalizeAccess, toPlain, type AccessLevel } from './access';
import { displayText } from './redaction';

export type RecordId = string | number;
type WorkspaceRecord = { id: RecordId; ownerId?: RecordId; parentId?: RecordId; notebookId?: RecordId };
type Grant = { id: RecordId; userId: RecordId; permission: AccessLevel; actorId: RecordId | undefined };
export interface NoteSharing {
  kind: 'private' | 'outgoing' | 'incoming' | 'none';
  sourceName?: string;
  collaborators?: Array<{ id: RecordId; name: string }>;
  collaboratorCount?: number;
}

export const readBatchSize = 400;

export async function* readRepository(repository: any, options: Record<string, unknown>) {
  for (let offset = 0; ; offset += readBatchSize) {
    const rows: any[] = await repository.find({ ...options, limit: readBatchSize, offset });
    yield rows;
    if (rows.length < readBatchSize) return;
  }
}

export async function readAll(repository: any, options: Record<string, unknown>) {
  const rows: any[] = [];
  for await (const batch of readRepository(repository, options)) rows.push(...batch.map(toPlain));
  return rows;
}

function indexGrants(rows: any[], field: 'noteId' | 'notebookId') {
  const byTarget = new Map<string, Grant[]>();
  for (const grant of rows) {
    const permission = normalizeAccess(grant.permission);
    if (!permission || grant.userId == null || grant[field] == null) continue;
    const key = String(grant[field]);
    const list = byTarget.get(key) || [];
    list.push({ id: grant.id, userId: grant.userId, permission, actorId: grant.createdById });
    byTarget.set(key, list);
  }
  return byTarget;
}

type Principal = { id: RecordId; permission: AccessLevel; sourceId?: RecordId };
type PrincipalMap = Map<string, Principal>;

function mergePrincipal(map: PrincipalMap, entry: Principal) {
  const key = String(entry.id);
  const previous = map.get(key);
  if (!previous || highestAccess([previous.permission, entry.permission]) === entry.permission) map.set(key, entry);
}

export async function loadWorkspaceAccess(ctx: Context, includeSharing = false) {
  const id = ctx.auth?.user?.id;
  if (!id) ctx.throw(401, 'AUTH_REQUIRED');
  const userId = String(id);
  const admin = isAdministrator(ctx);
  const grantFilter = includeSharing ? {} : { userId: id };
  const [notes, notebooks, noteGrants, notebookGrants] = await Promise.all([
    readAll(ctx.db.getRepository('notes'), {
      filter: { deletedAt: null }, fields: ['id', 'ownerId', 'parentId', 'notebookId'], sort: ['sort', '-updatedAt', 'id'],
    }) as Promise<WorkspaceRecord[]>,
    readAll(ctx.db.getRepository('notebooks'), {
      filter: { deletedAt: null }, fields: ['id', 'title', 'icon', 'ownerId', 'parentId', 'sort'], sort: ['sort', 'title', 'id'],
    }),
    readAll(ctx.db.getRepository('noteCollaborators'), { filter: grantFilter, sort: 'id' }),
    readAll(ctx.db.getRepository('notebookCollaborators'), { filter: grantFilter, sort: 'id' }),
  ]);
  const noteMap = new Map(notes.map((note) => [String(note.id), note]));
  const notebookMap = new Map<string, WorkspaceRecord>(notebooks.map((book) => [String(book.id), book]));
  const grantMap = indexGrants(noteGrants, 'noteId');
  const bookGrantMap = indexGrants(notebookGrants, 'notebookId');
  const noteCache = new Map<string, PrincipalMap>();
  const bookCache = new Map<string, PrincipalMap>();
  const resolvingBooks = new Set<string>();
  const resolvingNotes = new Set<string>();
  const empty: PrincipalMap = new Map();

  function ownAndDirect(map: PrincipalMap, resource: WorkspaceRecord, grants: Grant[] | undefined) {
    for (const grant of grants || []) {
      mergePrincipal(map, { id: grant.userId, permission: grant.permission, sourceId: grant.actorId ?? resource.ownerId });
    }
    if (resource.ownerId != null) {
      mergePrincipal(map, { id: resource.ownerId, permission: 'Owner', sourceId: resource.ownerId });
    }
  }

  function notebookPrincipals(id: RecordId | undefined): PrincipalMap {
    const key = String(id);
    const cached = bookCache.get(key);
    if (cached) return cached;
    const resource = notebookMap.get(key);
    if (!resource || resolvingBooks.has(key)) return empty;
    resolvingBooks.add(key);
    const result = new Map(notebookPrincipals(resource.parentId));
    ownAndDirect(result, resource, bookGrantMap.get(key));
    resolvingBooks.delete(key);
    bookCache.set(key, result);
    return result;
  }

  function notePrincipals(id: RecordId): PrincipalMap {
    const key = String(id);
    const cached = noteCache.get(key);
    if (cached) return cached;
    const resource = noteMap.get(key);
    if (!resource || resolvingNotes.has(key)) return empty;
    resolvingNotes.add(key);
    const result = new Map(notebookPrincipals(resource.notebookId));
    if (resource.parentId) {
      for (const principal of notePrincipals(resource.parentId).values()) mergePrincipal(result, principal);
    }
    ownAndDirect(result, resource, grantMap.get(key));
    resolvingNotes.delete(key);
    noteCache.set(key, result);
    return result;
  }

  function notePermission(id: RecordId) {
    return admin && noteMap.has(String(id)) ? 'Owner' as const : notePrincipals(id).get(userId)?.permission ?? null;
  }

  function notebookPermission(id: RecordId) {
    return admin && notebookMap.has(String(id)) ? 'Owner' as const : notebookPrincipals(id).get(userId)?.permission ?? null;
  }

  const visibleNotes = notes.flatMap((note) => {
    const access = notePermission(note.id);
    return access ? [{ id: note.id, access }] : [];
  });
  const names = new Map<string, string>();
  if (includeSharing) {
    const participantIds = new Set<RecordId>();
    for (const entry of visibleNotes) {
      const note = noteMap.get(String(entry.id))!;
      const principals = notePrincipals(note.id);
      if (String(note.ownerId) === userId) {
        for (const person of principals.values()) if (String(person.id) !== userId) participantIds.add(person.id);
      } else {
        const incoming = principals.get(userId);
        if (incoming?.sourceId != null) participantIds.add(incoming.sourceId);
      }
    }
    const ids = [...participantIds];
    for (let start = 0; start < ids.length; start += readBatchSize) {
      const users = await ctx.db.getRepository('users').find({
        filter: { id: { $in: ids.slice(start, start + readBatchSize) } }, fields: ['id', 'nickname', 'username'],
      });
      for (const user of users.map(toPlain)) {
        names.set(String(user.id), displayText(user.nickname || user.username, 100) || '成员');
      }
    }
  }

  function sharingFor(id: RecordId): NoteSharing {
    const note = noteMap.get(String(id));
    if (!note) return { kind: 'none' };
    const principals = notePrincipals(id);
    if (String(note.ownerId) === userId) {
      const recipients = [...principals.values()].filter((person) => String(person.id) !== userId);
      if (!recipients.length) return { kind: 'private' };
      return {
        kind: 'outgoing',
        collaboratorCount: recipients.length,
        collaborators: recipients.slice(0, 8).map((person) => ({ id: person.id, name: names.get(String(person.id)) || '成员' })),
      };
    }
    const incoming = principals.get(userId);
    return incoming
      ? { kind: 'incoming', sourceName: names.get(String(incoming.sourceId)) || '成员' }
      : { kind: 'none' };
  }

  return { visibleNotes, notebooks, notePermission, notebookPermission, sharingFor };
}
