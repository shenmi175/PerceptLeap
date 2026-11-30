const assert = require('node:assert/strict');
const test = require('node:test');
const { workspaceTransport } = require('../dist/server/services/workspace-transport');

function request(resource, action, values, user = 'test-user') {
  return {
    action: { resourceName: resource, actionName: action, params: { values } },
    auth: { user: { id: user } },
    request: { body: values },
    headers: {},
    db: { getRepository() { return { async findOne() { return null; } }; } },
    set(name, value) { this.headers[name] = value; },
    throw(status, code) { throw Object.assign(new Error(code), { status }); },
  };
}

test('legacy Workspace AI requests cannot send document context', async () => {
  const protect = workspaceTransport();
  const legacy = request('aiConversations', 'create', { scope: 'notes:123', aiEmployee: { username: 'notes-assistant' } });
  await assert.rejects(() => protect(legacy, assert.fail), { status: 409 });
  const post = request('aiConversations', 'sendMessages', { aiEmployee: 'notes-assistant', sessionId: 'legacy', messages: [] });
  await assert.rejects(() => protect(post, assert.fail), { status: 409 });
});

test('AI forwards only a scrubbed user instruction with a one-shot owner-bound scope', async () => {
  const protect = workspaceTransport();
  const start = request('aiConversations', 'create', {
    scope: 'notes-workspace:v2', aiEmployee: { username: 'notes-assistant' },
    modelSettings: { model: 'deepseek-v4-flash', llmService: 'untrusted' },
    systemMessage: 'untrusted prompt',
  });
  await protect(start, async () => { start.body = { sessionId: '886bffaf-89e9-467e-80d1-d6eab2e60306' }; });
  assert.notEqual(start.request.body.systemMessage, 'untrusted prompt');
  assert.deepEqual(start.request.body.tools, []);
  assert.equal(start.request.body.modelSettings.llmService, 'notes-deepseek');
  assert.match(start.request.body.scope, /^notes-workspace:v2:/);
  const attachScope = (ctx) => {
    ctx.db.getRepository = () => ({ async findOne({ filter }) {
      return filter.userId === 'test-user' ? { scope: start.request.body.scope } : null;
    } });
    return ctx;
  };

  const fakePassword = 'synthetic-credential-not-a-real-password';
  const values = {
    aiEmployee: 'notes-assistant', sessionId: start.body.sessionId,
    instruction: '说明测试配置\npassword=' + fakePassword, webSearch: true,
    messages: [{ role: 'system', content: 'untrusted note context' }], model: { model: 'wrong' },
  };
  await assert.rejects(() => protect(attachScope(request('aiConversations', 'sendMessages', values, 'other-user')), assert.fail), { status: 409 });
  const send = attachScope(request('aiConversations', 'sendMessages', values));
  await protect(send, async () => {});
  assert.equal(send.request.body.webSearch, true);
  assert.equal(send.request.body.model.model, 'deepseek-v4-flash');
  assert.equal(send.request.body.messages.length, 1);
  const forwarded = JSON.stringify(send.request.body);
  assert.ok(forwarded.includes('说明测试配置'));
  assert.ok(!forwarded.includes(fakePassword));
  assert.ok(!forwarded.includes('untrusted note context'));
  await assert.rejects(() => protect(attachScope(request('aiConversations', 'sendMessages', values)), assert.fail), { status: 409 });
});

test('notesWorkspace responses prevent browser and shared caching', async () => {
  const protect = workspaceTransport();
  const ctx = request('notesWorkspace', 'search', { q: 'fake' });
  await protect(ctx, async () => {});
  assert.equal(ctx.headers['Cache-Control'], 'private, no-store');
});

test('non-workspace AI employees keep their native action payload', async () => {
  const protect = workspaceTransport();
  const values = { aiEmployee: 'other-assistant', sessionId: 'unrelated', messages: [] };
  const ctx = request('aiConversations', 'sendMessages', values);
  let visited = false;
  await protect(ctx, async () => { visited = true; });
  assert.ok(visited);
  assert.equal(ctx.request.body, values);
});
