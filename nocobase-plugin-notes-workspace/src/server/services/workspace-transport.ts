import { randomUUID } from 'node:crypto';
import type { Context, Next } from '@nocobase/actions';
import { redactSensitiveText } from './redaction';

const employee = 'notes-assistant';
const service = 'notes-deepseek';
const workspaceScope = 'notes-workspace:v2';
const models = new Set(['deepseek-v4-flash', 'deepseek-v4-pro']);
const conversationLifetime = 120_000;
const maxPendingConversations = 4096;

type PendingConversation = { owner: string; model: string; expires: number };

function setValues(ctx: Context, values: Record<string, unknown>) {
  ctx.action.params.values = values;
  if (ctx.request) ctx.request.body = values;
}

function isWorkspaceScope(value: unknown): value is string {
  return typeof value === 'string' && (value.startsWith('notes:') || value === workspaceScope || value.startsWith(workspaceScope + ':'));
}

export function workspaceTransport() {
  const pending = new Map<string, PendingConversation>();

  return async function protectWorkspace(ctx: Context, next: Next) {
    const resource = ctx.action?.resourceName;
    const action = ctx.action?.actionName;
    if (resource === 'notesWorkspace') {
      ctx.set('Cache-Control', 'private, no-store');
      return next();
    }
    if (resource !== 'aiConversations' || (action !== 'create' && action !== 'sendMessages')) return next();

    const values = ctx.action.params.values || {};
    const employeeName = typeof values.aiEmployee === 'string' ? values.aiEmployee : values.aiEmployee?.username;
    const userId = ctx.auth?.user?.id;
    const sessionId = typeof values.sessionId === 'string'
      && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(values.sessionId) ? values.sessionId : null;
    const conversation = action === 'sendMessages' && sessionId && userId
      ? await ctx.db.getRepository('aiConversations').findOne({
        filter: { sessionId, userId }, fields: ['scope'],
      })
      : null;
    const savedScope = conversation?.get?.('scope') ?? conversation?.scope;
    if (employeeName !== employee && !isWorkspaceScope(values.scope) && !isWorkspaceScope(savedScope)) return next();

    ctx.set('Cache-Control', 'private, no-store');
    if (!userId) ctx.throw(401, 'AUTH_REQUIRED');

    if (action === 'create') {
      if (values.scope !== workspaceScope || employeeName !== employee) ctx.throw(409, 'WORKSPACE_AI_REFRESH_REQUIRED');
      const model = values.modelSettings?.model;
      if (!models.has(model)) ctx.throw(422, 'WORKSPACE_AI_INVALID_MODEL');
      const now = Date.now();
      for (const [key, entry] of pending) {
        if (entry.expires <= now) pending.delete(key);
      }
      if (pending.size >= maxPendingConversations) ctx.throw(503, 'WORKSPACE_AI_TRY_AGAIN');
      const scope = workspaceScope + ':' + randomUUID();
      // Bind a one-shot intent to the scope written by the native create
      // action, so we do not rely on any response serializer or client token.
      pending.set(scope, { owner: String(userId), model, expires: now + conversationLifetime });
      setValues(ctx, {
        aiEmployee: { username: employee }, scope, modelSettings: { llmService: service, model },
        systemMessage: '你是 Notes 助手。只回答用户输入的问题。使用 Markdown 输出。不要使用 MCP 或知识库检索。',
        tools: [], skillSettings: {},
      });
      try { await next(); }
      catch (error) { pending.delete(scope); throw error; }
      return;
    }

    const existing = pending.get(savedScope);
    if (!existing || existing.owner !== String(userId) || existing.expires <= Date.now() || employeeName !== employee) {
      ctx.throw(409, 'WORKSPACE_AI_REFRESH_REQUIRED');
    }
    if (typeof values.instruction !== 'string' || !values.instruction.trim() || values.instruction.length > 8000) {
      ctx.throw(422, 'WORKSPACE_AI_INVALID_QUESTION');
    }
    const question = redactSensitiveText(values.instruction).trim();
    if (!question) ctx.throw(422, 'WORKSPACE_AI_INVALID_QUESTION');
    pending.delete(savedScope);
    setValues(ctx, {
      aiEmployee: employee,
      sessionId: values.sessionId,
      messages: [{ role: 'user', content: { type: 'text', content: question } }],
      model: { llmService: service, model: existing.model },
      webSearch: values.webSearch === true,
    });
    return next();
  };
}
