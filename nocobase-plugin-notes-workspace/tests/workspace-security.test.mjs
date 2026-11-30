import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from '../../nocobase-workspace/node_modules/esbuild/lib/main.js';

async function load(path) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
}

const { redactSensitiveText, displayBody } = await load('../src/server/services/redaction.ts');
const { default: { actions } } = await load('../src/server/resources/workspace.ts');

const markers = {
  key: 'synthetic-access-key-test-value',
  pass: 'synthetic-workspace-password-test-value',
  address: '192.0.2.213',
  holder: 'synthetic-user',
};
const rawBody = [
  '# Deployment handoff',
  'The smoke test checks a harmless engineering sentence.',
  `password = "${markers.pass}"`,
  `ssh ${markers.holder}@${markers.address}`,
  '| Service | AccessKeySecret |',
  '| --- | --- |',
  `| Mock provider | ${markers.key} |`,
].join('\n');

test('redacts common settings and connection details before formatting and clipping', () => {
  const safe = displayBody(rawBody, 'Deployment handoff');
  for (const token of Object.values(markers)) assert(!safe.includes(token));
  assert(!safe.includes('Deployment handoff'));
  assert(safe.includes('harmless engineering sentence'));
  assert.equal(redactSensitiveText(safe), safe);
  const synthetic = [
    'Authorization: Bearer abcdefg-synthetic-bearer',
    '**密码：** synthetic-bold-secret',
    'AWS_SECRET_ACCESS_KEY=synthetic-cloud-secret',
    'client_secret:\n  synthetic-indented-secret',
    'https://synthetic-user:synthetic-pass@connections.example.invalid',
    '-----BEGIN PRIVATE KEY-----\nSYNTHETIC PEM MARKER\n-----END PRIVATE KEY-----',
    '| DB_URL | postgres://synthetic-user@connections.example.invalid |',
  ];
  assert(synthetic.every((input) => /已隐藏/.test(redactSensitiveText(input))));
  assert(synthetic.every((input) => !/synthetic|SYNTHETIC|connections\.example/.test(redactSensitiveText(input))));
});

function dataSet() {
  const note = (id, ownerId, overrides = {}) => ({
    id, title: `Note ${id}`, status: 'Inbox', tags: [], sort: Number(id), content: 'description',
    contentBlocks: [{ type: 'paragraph', content: 'description' }],
    revision: 4, notebookId: String(Number(ownerId) * 10), parentId: null, ownerId, deletedAt: null,
    ...overrides,
  });
  const notes = [
    note('1', '1', { title: 'Deployment handoff', content: rawBody, relatedNotes: ['2', '3', '4'] }),
    note('2', '1', { title: 'Child', parentId: '1' }),
    note('3', '1', { title: 'Secret sibling' }),
    note('4', '1', { title: 'Deleted note', deletedAt: '2030-01-01' }),
    note('8', '2', { title: 'Shared through notebook', notebookId: '22' }),
    note('9', '2', { title: 'Only visible to owner 2' }),
  ];
  const books = [
    { id: '10', title: 'Workspace one', ownerId: '1', parentId: null, deletedAt: null },
    { id: '20', title: 'Workspace two', ownerId: '2', parentId: null, deletedAt: null },
    { id: '22', title: 'Group notebook', ownerId: '2', parentId: '20', deletedAt: null },
    { id: '30', title: 'Workspace three', ownerId: '3', parentId: null, deletedAt: null },
    { id: '40', title: 'Administrator notebook', ownerId: '4', parentId: null, deletedAt: null },
  ];
  const people = [
    { id: '1', nickname: 'Owner one', email: 'owner.one@example.invalid' },
    { id: '2', nickname: 'Reader two', email: 'reader.two@example.invalid' },
    { id: '3', nickname: 'Reader three' },
    { id: '4', nickname: 'Administrator' },
  ];
  const table = {
    notes, notebooks: books, users: people,
    noteCollaborators: [{ id: '1', noteId: '1', userId: '2', permission: 'Editor', createdById: '1' }],
    notebookCollaborators: [{ id: '1', notebookId: '22', userId: '3', permission: 'Viewer' }],
    noteUserStates: [],
    noteViews: [],
    noteTemplates: [{ id: '3', title: 'Mock template', content: rawBody, contentBlocks: [{ content: rawBody }], ownerId: '2', shared: true }],
    noteComments: [
      { id: '2', noteId: '1', parentId: null, body: 'visible', authorId: '2', replies: ['3'] },
      { id: '3', noteId: '3', parentId: '2', body: 'inaccessible descendant comment', authorId: '1' },
    ],
    noteReminders: [{ id: '3', userId: '2', noteId: '1', status: 'pending', title: 'Routine reminder' }],
    noteActivities: [
      { id: '3', noteId: '1', actorId: '1', actor: people[0], title: 'Deployment handoff', details: { secret: rawBody }, kind: 'updated' },
      { id: '4', noteId: '3', actorId: '1', actor: people[0], title: 'Hidden activity', kind: 'updated' },
    ],
  };
  const matches = (row, filter = {}) => Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((entry) => matches(row, entry));
    const value = row[key];
    if (typeof expected === 'object' && expected !== null) {
      if ('$in' in expected) return expected.$in.map(String).includes(String(value));
      if ('$includes' in expected) return String(value).toLowerCase().includes(String(expected.$includes).toLowerCase());
      if ('$match' in expected) return JSON.stringify(value ?? null).toLowerCase().includes(String(expected.$match).toLowerCase());
      if ('$notNull' in expected) return value != null;
    }
    return expected == null ? value == null : String(expected) === String(value);
  });
  const byId = (group, id) => table[group].find((item) => String(item.id) === String(id));
  function project(group, row, fields, appends = []) {
    if (!row) return null;
    const keys = fields || Object.keys(row).filter((key) => !['relatedNotes', 'replies'].includes(key));
    const result = Object.fromEntries(keys.map((key) => [key, row[key]]));
    if (group === 'notes' && appends.includes('relatedNotes')) {
      result.relatedNotes = (row.relatedNotes || []).map((id) => project('notes', byId('notes', id))).filter(Boolean);
    }
    if (group === 'noteComments' && appends.includes('replies')) {
      result.replies = (row.replies || []).map((id) => project('noteComments', byId('noteComments', id))).filter(Boolean);
    }
    return result;
  }
  const db = {
    sequelize: { async transaction(handler) { await handler({ LOCK: { UPDATE: 'UPDATE' } }); } },
    getModel(group) {
      if (group === 'noteUserStates') return {
        async upsert(state) {
          const existing = table[group].find((entry) => matches(entry, { noteId: state.noteId, userId: state.userId }));
          if (existing) Object.assign(existing, state);
          else table[group].push(state);
        },
      };
      return { async findByPk(id) { return byId(group, id); } };
    },
    getRepository(group, scope) {
      if (group === 'notes.relatedNotes') return {
        async find(options = {}) {
          return byId('notes', scope).relatedNotes.map((id) => project('notes', byId('notes', id), options.fields)).filter(Boolean);
        },
        async set(ids) { byId('notes', scope).relatedNotes = [...ids]; },
      };
      return {
        async find(options = {}) {
          const rows = table[group].filter((row) => matches(row, options.filter));
          const start = options.offset || 0;
          const size = options.limit || options.pageSize || rows.length;
          return rows.slice(start, start + size).map((row) => project(group, row, options.fields, options.appends));
        },
        async findOne(options = {}) {
          const row = options.filterByTk
            ? byId(group, options.filterByTk)
            : table[group].find((item) => matches(item, options.filter));
          return project(group, row, options.fields, options.appends);
        },
        async count(options = {}) { return table[group].filter((row) => matches(row, options.filter)).length; },
        async create({ values }) { table[group].push(values); return values; },
      };
    },
  };
  async function request(userId, action, params = {}, method = 'GET', roles = []) {
    const ctx = {
      action: { params }, method, auth: userId ? { user: { id: userId } } : undefined, state: { currentRoles: roles }, db,
      app: { logger: { warn() { throw new Error('Unexpected activity warning'); } } },
      throw(status, message) { throw Object.assign(new Error(message), { status }); },
    };
    await actions[action](ctx, async () => {});
    return ctx.body;
  }
  return { request, table };
}

test('bootstrap answers with summary fields and real sharing provenance, including admin override', async () => {
  const { request } = dataSet();
  const own = await request('1', 'bootstrap');
  assert.deepEqual(own.notes.map((note) => note.sharing.kind), ['outgoing', 'outgoing', 'private']);
  assert.deepEqual(own.notes[0].sharing.collaborators, [{ id: '2', name: 'Reader two' }]);
  assert.equal(own.notes[0].content, undefined);
  assert.equal(own.notes[0].contentBlocks, undefined);
  assert.match(own.notes[0].excerpt, /harmless engineering/);
  assert(!JSON.stringify(own).includes(markers.pass));
  assert(!JSON.stringify(own).includes('owner.one@example.invalid'));
  assert.equal(own.templates[0].content, undefined);
  const editor = await request('2', 'bootstrap');
  assert.equal(editor.notes.find((note) => note.id === '1').sharing.sourceName, 'Owner one');
  assert.equal(editor.notes.find((note) => note.id === '3'), undefined);
  const inherited = await request('3', 'bootstrap');
  assert.deepEqual(inherited.notes.map((note) => [note.id, note.access, note.sharing.kind]), [['8', 'Viewer', 'incoming']]);
  const admin = await request('4', 'bootstrap', {}, 'GET', ['admin']);
  assert.equal(admin.notes.find((note) => note.id === '1').sharing.kind, 'none');
  assert.equal(admin.notes.find((note) => note.id === '1').access, 'Owner');
  await assert.rejects(request(undefined, 'bootstrap'), { status: 401 });
});

test('search matches authorized safe text only and paginated admin search omits raw-only hits', async () => {
  const { request } = dataSet();
  const query = (q) => ({ values: { q } });
  const matched = await request('2', 'search', query('harmless engineering'), 'POST');
  assert.equal(matched.length, 1);
  assert.match(matched[0].snippet, /harmless engineering/);
  assert.equal(matched[0].content, undefined);
  for (const q of [markers.key, markers.pass, markers.address, markers.holder]) {
    assert.deepEqual(await request('2', 'search', query(q), 'POST'), []);
    assert.deepEqual(await request('4', 'adminList', query(q), 'POST', ['admin']), {
      rows: [], total: 0, page: 1, pageSize: 10, totalPage: 1,
    });
  }
  assert.deepEqual(await request('3', 'search', query('harmless engineering'), 'POST'), []);
  await assert.rejects(request('2', 'search', { q: 'harmless engineering' }), { status: 405 });
  await assert.rejects(request('4', 'adminList', { q: 'harmless engineering' }, 'GET', ['admin']), { status: 405 });
  await assert.rejects(request('3', 'adminList', query('harmless engineering'), 'POST'), { status: 403 });
});

test('authorized detail preserves raw editor content and checks linked notes, deletion and visit rights', async () => {
  const { request, table } = dataSet();
  const detail = await request('2', 'get', { id: '1' });
  assert.equal(detail.content, rawBody);
  assert(!JSON.stringify(detail.summary).includes(markers.pass));
  assert.deepEqual(detail.relatedNotes.map((note) => note.id), ['2']);
  assert.equal(table.noteUserStates.length, 0);
  const visited = await request('2', 'visit', { values: { noteId: '1' } }, 'POST');
  assert(visited.lastVisitedAt instanceof Date);
  assert.equal((await request('2', 'setState', { values: { noteId: '1', favorite: true } }, 'POST')).favorite, true);
  assert.equal(table.noteUserStates.length, 1);
  const updated = await request('2', 'setRelatedNotes', { values: { noteId: '1', ids: [] } }, 'POST');
  assert.deepEqual(updated.relatedNotes, []);
  assert.deepEqual(table.notes[0].relatedNotes, ['3', '4']);
  await assert.rejects(request('1', 'get', { id: '4' }), { status: 403 });
  await assert.rejects(request('4', 'get', { id: '4' }, 'GET', ['admin']), { status: 403 });
  assert.equal((await request('1', 'listTrash'))[0].id, '4');
});

test('dashboard and comments suppress revoked and cross-note data', async () => {
  const { request, table } = dataSet();
  const dashboard = await request('2', 'dashboard');
  assert.equal(dashboard.activities.length, 1);
  assert.equal(dashboard.activities[0].details, undefined);
  assert.equal(dashboard.activities[0].actor.email, undefined);
  assert.equal(dashboard.reminders.length, 1);
  const comments = await request('2', 'listComments', { noteId: '1' });
  assert.deepEqual(comments[0].replies, []);
  await assert.rejects(request('2', 'comment', { values: { noteId: '1', parentId: '3', body: 'rep' } }, 'POST'), { status: 404 });
  table.noteCollaborators.length = 0;
  assert.deepEqual((await request('2', 'dashboard')).reminders, []);
  await assert.rejects(request('2', 'visit', { values: { noteId: '1' } }, 'POST'), { status: 403 });
  await assert.rejects(request('2', 'get', { id: '1' }), { status: 403 });
  await assert.rejects(request('2', 'download', { noteId: '1', id: '5' }), { status: 403 });
});

test('bootstrap batches records and search can find authorized notes beyond the previous cap', async () => {
  const { request, table } = dataSet();
  for (let index = 10; index < 1120; index += 1) {
    table.notes.push({ id: String(index), title: `Synthetic note ${index}`, ownerId: '1', notebookId: '10', deletedAt: null });
  }
  const data = await request('1', 'bootstrap');
  assert.equal(data.notes.length, 1113);
  const search = await request('1', 'search', { values: { q: 'Synthetic note 1119' } }, 'POST');
  assert.deepEqual(search.map((record) => record.id), ['1119']);
});
