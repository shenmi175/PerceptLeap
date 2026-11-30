const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('../../nocobase-workspace/node_modules/esbuild');

const bundled = buildSync({
  entryPoints: [resolve(__dirname, '../src/server/resources/workspace.ts')], bundle: true, platform: 'node', format: 'cjs', write: false,
});
const resource = { exports: {} };
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(require, resource, resource.exports);
const { actions } = resource.exports.default;

const attachmentUrl = '/api/notesWorkspace:download?noteId=10&id=123';
const table = { type: 'table', content: { type: 'tableContent', columnWidths: [280, 120], rows: [{ cells: [['设置'], ['对照']] }] } };
const note = {
  id: '10', ownerId: '1', notebookId: '21', title: '实验报告', status: 'Writing', tags: ['模型'],
  content: `[说明图](${attachmentUrl})\n\n![占位图](https://images.example.test/figure.svg)\n\n原文正文`,
  contentBlocks: [table, { id: 'image-1', type: 'image', props: { url: attachmentUrl } }],
  cover: 'https://images.example.test/cover.svg', attachments: [{ id: '123' }],
};

function fixture() {
  const collections = {
    notes: [{ ...note }],
    notebooks: [{ id: '21', ownerId: '1' }, { id: '22', ownerId: '2' }, { id: '23', ownerId: '2', deletedAt: '2026-11-01' }],
    noteCollaborators: [{ noteId: '10', userId: '2', permission: 'Editor' }, { noteId: '10', userId: '3', permission: 'Viewer' }],
    noteTemplates: [
      { id: '30', ownerId: '1', title: '既有共享模板', content: '已有完整正文', shared: true, updatedAt: '2026-11-01T03:00:00.000Z' },
      { id: '31', ownerId: '1', title: '私人模板', content: '单独授权正文', shared: false, updatedAt: '2026-11-01T03:00:00.000Z' },
    ],
    noteActivities: [],
  };
  let nextId = 100;
  let now = Date.parse('2026-11-30T01:30:00Z');
  const stamp = () => new Date(now += 1000).toISOString();
  function model(item) {
    if (!item) return undefined;
    return {
      get: key => item[key], toJSON: () => structuredClone(item),
      update: async values => { Object.assign(item, values, { updatedAt: stamp() }); return model(item); },
    };
  }
  function matches(item, options) {
    if (options.filterByTk !== undefined) return String(item.id) === String(options.filterByTk);
    return Object.entries(options.filter || {}).every(([key, value]) =>
      value === null ? item[key] == null : typeof value === 'object' && value.$in ? value.$in.map(String).includes(String(item[key])) : String(item[key]) === String(value));
  }
  function getRepository(name) {
    const items = collections[name] || [];
    return {
      findOne: async options => model(items.find(item => matches(item, options || {}))),
      find: async (options = {}) => items.filter(item => matches(item, options)).map(model),
      create: async ({ values }) => {
        const item = { id: String(++nextId), updatedAt: stamp(), ...values };
        items.push(item);
        return model(item);
      },
      destroy: async ({ filterByTk }) => {
        const index = items.findIndex(item => String(item.id) === String(filterByTk));
        if (index >= 0) items.splice(index, 1);
      },
    };
  }
  return {
    collections,
    async call(userId, action, params = {}, currentRoles = []) {
      const context = {
        auth: { user: { id: userId } }, state: { currentRoles }, action: { params, actionName: action },
        app: { logger: { warn() {} } }, set() {},
        db: { getRepository, sequelize: { transaction: use => use({ LOCK: { UPDATE: 'update' } }) } },
        throw(status, message) { throw Object.assign(new Error(message), { status }); },
      };
      await actions[action](context, async () => undefined);
      return context.body;
    },
  };
}

test('Editor can create a private reusable template without exposing, altering or retaining source media', async () => {
  const { call, collections } = fixture();
  await assert.rejects(call('2', 'createTemplate', { values: { noteId: '10', shared: true } }), { status: 422 });
  const created = await call('2', 'createTemplate', { values: { noteId: '10', title: '移交模板', ownerId: '1' } });
  assert.equal(created.shared, false);
  assert.equal(created.ownerId, '2');
  assert.equal('content' in created, false);
  await assert.rejects(call('1', 'getTemplate', { id: created.id }), { status: 404 });
  await assert.rejects(call('3', 'createTemplate', { values: { noteId: '10' } }), { status: 403 });
  const detail = await call('2', 'getTemplate', { id: created.id });
  assert.equal(detail.content.includes(attachmentUrl), false);
  assert.equal(detail.content.includes('images.example.test'), false);
  assert.deepEqual(detail.contentBlocks[0], table);
  assert.equal(detail.contentBlocks[1].type, 'paragraph');
  assert.equal(collections.noteTemplates.at(-1).properties.cover, undefined);
  assert.deepEqual(collections.notes[0], note);
});

test('shared access, private copies and metadata-only edits respect ownership and stale-edit recovery', async () => {
  const { call } = fixture();
  assert.equal((await call('2', 'getTemplate', { id: '30' })).content, '已有完整正文');
  await assert.rejects(call('2', 'getTemplate', { id: '31' }), { status: 404 });
  await assert.rejects(call('2', 'deleteTemplate', { values: { id: '30' } }), { status: 404 });
  await assert.rejects(call('2', 'updateTemplate', { values: { id: '30', title: '越权修改' } }), { status: 404 });
  const copy = await call('2', 'duplicateTemplate', { values: { id: '30', shared: true, ownerId: '1' } });
  assert.equal(copy.ownerId, '2');
  assert.equal(copy.shared, false);
  const edited = await call('2', 'updateTemplate', { values: { id: copy.id, expectedUpdatedAt: copy.updatedAt, title: '已编辑' } });
  assert.equal(edited.title, '已编辑');
  assert.equal((await call('2', 'getTemplate', { id: copy.id })).content, '已有完整正文');
  await assert.rejects(call('2', 'updateTemplate', { values: { id: copy.id, expectedUpdatedAt: copy.updatedAt, title: '过期储存' } }), { status: 409 });
  assert.equal((await call('2', 'getTemplate', { id: copy.id })).title, '已编辑');
  await call('2', 'deleteTemplate', { values: { id: copy.id } });
  await assert.rejects(call('2', 'getTemplate', { id: copy.id }), { status: 404 });
});

test('Markdown-only template use and note creation keep Markdown renderable with destination ACL', async () => {
  const { call, collections } = fixture();
  const template = await call('2', 'createTemplate', { values: { title: 'Markdown 实验', content: '## 实验步骤\n\n原始 Markdown 正文' } });
  await assert.rejects(call('2', 'instantiateTemplate', { values: { templateId: template.id, notebookId: '21' } }), { status: 403 });
  await assert.rejects(call('2', 'instantiateTemplate', { values: { templateId: template.id, notebookId: '23' } }, ['admin']), { status: 404 });
  await call('2', 'instantiateTemplate', { values: { templateId: template.id, notebookId: '22', title: '派生笔记' } });
  const instance = collections.notes.at(-1);
  assert.equal(instance.notebookId, '22');
  assert.equal(instance.content, '## 实验步骤\n\n原始 Markdown 正文');
  assert.equal(instance.contentBlocks, null);
  await call('2', 'create', { values: { title: 'Markdown 导入', notebookId: '22', content: '## 导入正文' } });
  assert.equal(collections.notes.at(-1).contentBlocks, null);
});
