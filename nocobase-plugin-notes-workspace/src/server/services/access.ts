import type { Context } from '@nocobase/actions';

export const ACCESS_LEVELS = ['Viewer', 'Commenter', 'Editor', 'Owner'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

const RANK: Record<AccessLevel, number> = {
  Viewer: 1,
  Commenter: 2,
  Editor: 3,
  Owner: 4,
};

export function normalizeAccess(value: unknown): AccessLevel | null {
  return ACCESS_LEVELS.includes(value as AccessLevel) ? (value as AccessLevel) : null;
}

export function highestAccess(values: Array<AccessLevel | null | undefined>): AccessLevel | null {
  return values.reduce<AccessLevel | null>((best, value) => {
    if (!value) return best;
    return !best || RANK[value] > RANK[best] ? value : best;
  }, null);
}

export function hasAccess(actual: AccessLevel | null, required: AccessLevel) {
  return Boolean(actual && RANK[actual] >= RANK[required]);
}

function valueOf(record: any, key: string) {
  return record?.get ? record.get(key) : record?.[key];
}

export function isAdministrator(ctx: Context) {
  const roles: string[] = ctx.state.currentRoles || [];
  return roles.includes('root') || roles.includes('admin');
}

async function directShare(ctx: Context, collection: string, filter: Record<string, unknown>) {
  const collaborator = await ctx.db.getRepository(collection).findOne({
    filter,
    fields: ['permission'],
  });
  return normalizeAccess(valueOf(collaborator, 'permission'));
}

export async function notebookAccess(ctx: Context, notebookId: string | number | null | undefined, seen = new Set<string>()): Promise<AccessLevel | null> {
  if (!ctx.auth?.user?.id || !notebookId || seen.has(String(notebookId))) return null;
  seen.add(String(notebookId));
  const notebook = await ctx.db.getRepository('notebooks').findOne({ filterByTk: notebookId });
  if (!notebook || valueOf(notebook, 'deletedAt')) return null;
  if (isAdministrator(ctx)) return 'Owner';
  const userId = ctx.auth?.user?.id;
  if (String(valueOf(notebook, 'ownerId')) === String(userId)) return 'Owner';
  const current = await directShare(ctx, 'notebookCollaborators', { notebookId, userId });
  const parent = await notebookAccess(ctx, valueOf(notebook, 'parentId'), seen);
  return highestAccess([current, parent]);
}

/**
 * Resolve effective page access. A page inherits its notebook and every ancestor
 * page grant. A direct page grant does not expose siblings because traversal only
 * moves upward from the requested page.
 */
export async function noteAccess(
  ctx: Context,
  noteOrId: any,
  seen = new Set<string>(),
  allowTrashed = false,
): Promise<AccessLevel | null> {
  if (!ctx.auth?.user?.id) return null;

  const note = typeof noteOrId === 'object'
    ? noteOrId
    : noteOrId ? await ctx.db.getRepository('notes').findOne({ filterByTk: noteOrId }) : null;
  if (!note || (!allowTrashed && valueOf(note, 'deletedAt'))) return null;
  if (isAdministrator(ctx)) return 'Owner';

  const id = String(valueOf(note, 'id'));
  if (seen.has(id)) return null;
  seen.add(id);

  const userId = ctx.auth.user.id;
  if (String(valueOf(note, 'ownerId')) === String(userId)) return 'Owner';

  const direct = await directShare(ctx, 'noteCollaborators', { noteId: valueOf(note, 'id'), userId });
  const inheritedPage = valueOf(note, 'parentId')
    ? await noteAccess(ctx, valueOf(note, 'parentId'), seen, allowTrashed)
    : null;
  const inheritedNotebook = await notebookAccess(ctx, valueOf(note, 'notebookId'));
  return highestAccess([direct, inheritedPage, inheritedNotebook]);
}

export async function requireNoteAccess(ctx: Context, noteOrId: any, required: AccessLevel) {
  const access = await noteAccess(ctx, noteOrId);
  if (!hasAccess(access, required)) ctx.throw(403, 'NOTE_FORBIDDEN');
  return access as AccessLevel;
}

export function toPlain(record: any) {
  return record?.toJSON ? record.toJSON() : record;
}
