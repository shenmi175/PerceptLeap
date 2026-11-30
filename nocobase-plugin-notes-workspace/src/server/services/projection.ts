import { toPlain, type AccessLevel } from './access';
import { displayBody, displayText, normalizeSearchText, redactSensitiveText } from './redaction';
import type { NoteSharing } from './workspace-access';

const noteFields = [
  'id', 'notebookId', 'parentId', 'ownerId', 'sort', 'startDate', 'endDate', 'deletedAt',
  'revision', 'createdAt', 'updatedAt',
] as const;
const statuses = new Set(['Inbox', 'Draft', 'Writing', 'Done', 'Archived']);
const allowedEditors = new Set(['default', 'markdown-focus']);

function pick(record: any, fields: readonly string[]): Record<string, any> {
  return Object.fromEntries(fields.filter((field) => record?.[field] !== undefined).map((field) => [field, record[field]]));
}

function safeCover(value: unknown) {
  if (typeof value !== 'string' || value.length > 1000 || redactSensitiveText(value) !== value) return undefined;
  try {
    const relative = value.startsWith('/') && !value.startsWith('//');
    const url = new URL(value, 'https://cover.invalid');
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return undefined;
    if (!relative && url.search) return undefined;
    if (relative && url.search) {
      if (url.pathname !== '/api/notesWorkspace:download' || !/^[?](?:(?:noteId|id|download)=\d+(?:&|$))+$/.test(url.search)) return undefined;
    }
    return value;
  } catch {
    return undefined;
  }
}

export function userStatePayload(record: any) {
  const state = toPlain(record);
  if (!state) return null;
  return pick(state, ['favorite', 'expanded', 'lastVisitedAt']);
}

export function displayUser(record: any) {
  const user = toPlain(record);
  if (!user) return undefined;
  return {
    id: user.id,
    nickname: displayText(user.nickname, 100),
    username: displayText(user.username, 100),
  };
}

export function attachmentMetadata(record: any) {
  const attachment = toPlain(record);
  return {
    ...pick(attachment, ['id', 'size', 'createdAt']),
    title: displayText(attachment.title),
    filename: displayText(attachment.filename),
    mimetype: displayText(attachment.mimetype, 100),
  };
}

export function attachmentDetail(record: any) {
  const attachment = toPlain(record);
  return {
    ...pick(attachment, ['id', 'size', 'createdAt', 'mimetype', 'title', 'filename', 'url']),
  };
}

export function activityPayload(record: any) {
  const activity = toPlain(record);
  return {
    ...pick(activity, ['id', 'noteId', 'actorId', 'createdAt']),
    kind: displayText(activity.kind, 80),
    title: displayText(activity.title),
    actor: displayUser(activity.actor),
  };
}

export function reminderPayload(record: any) {
  const reminder = toPlain(record);
  return {
    ...pick(reminder, ['id', 'noteId', 'dueAt', 'status', 'completedAt']),
    title: displayText(reminder.title, 160),
  };
}

export function collaboratorPayload(record: any) {
  const collaborator = toPlain(record);
  return {
    ...pick(collaborator, ['id', 'noteId', 'userId', 'permission']),
    user: displayUser(collaborator.user),
  };
}

export function revisionPayload(record: any) {
  const revision = toPlain(record);
  return {
    ...pick(revision, ['id', 'noteId', 'revision', 'automatic', 'createdAt']),
    reason: displayText(revision.reason, 80),
    label: displayText(revision.label, 100),
    author: displayUser(revision.author),
  };
}

export function templateSummary(record: any) {
  const template = toPlain(record);
  return {
    ...pick(template, ['id', 'ownerId', 'shared', 'createdAt', 'updatedAt']),
    title: displayText(template.title, 100),
    description: displayText(template.description, 500),
    icon: displayText(template.icon, 32),
  };
}

export function viewSummary(record: any) {
  const view = toPlain(record);
  const values = pick(view.config, [
    'query', 'q', 'status', 'tag', 'sort', 'type', 'trash', 'createdById', 'updatedById', 'createdFrom',
    'createdTo', 'updatedFrom', 'updatedTo', 'relatedId', 'hasAttachment',
  ]);
  const config: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'number' || typeof value === 'boolean') config[key] = value;
    if (typeof value !== 'string') continue;
    const safe = displayText(value, 200);
    if (['query', 'q'].includes(key) && safe !== value.trim()) continue;
    config[key] = safe;
  }
  return {
    ...pick(view, ['id', 'notebookId', 'sort']),
    title: displayText(view.title, 100),
    type: displayText(view.type, 32),
    config,
  };
}

export function notebookSummary(notebook: any, access: AccessLevel, isDefault?: boolean) {
  notebook = toPlain(notebook);
  return {
    ...pick(toPlain(notebook), ['id', 'ownerId', 'parentId', 'sort', 'deletedAt']),
    title: displayText(notebook.title),
    icon: displayText(notebook.icon, 32),
    access,
    isDefault,
  };
}

type SummaryOptions = {
  access?: AccessLevel | null;
  state?: unknown;
  sharing?: NoteSharing;
  body?: string;
  snippet?: string;
  includeAttachmentNames?: boolean;
};

export function noteSummary(record: any, options: SummaryOptions = {}) {
  const note = toPlain(record);
  const body = options.body ?? displayBody(note.content, note.title);
  const flags = {
    ...(typeof note.layout?.fullWidth === 'boolean' ? { fullWidth: note.layout.fullWidth } : {}),
    ...(typeof note.layout?.hideProperties === 'boolean' ? { hideProperties: note.layout.hideProperties } : {}),
    ...(allowedEditors.has(note.layout?.editorStyle) ? { editorStyle: note.layout.editorStyle } : {}),
  };
  return {
    ...pick(note, noteFields),
    title: displayText(note.title) || '无标题',
    excerpt: displayText(body, 160),
    status: statuses.has(note.status) ? note.status : 'Inbox',
    tags: displayTags(note.tags),
    type: displayText(note.type, 80),
    icon: displayText(note.icon, 32),
    cover: safeCover(note.cover),
    layout: flags,
    priority: typeof note.priority === 'number' ? note.priority : displayText(note.priority, 80),
    score: typeof note.score === 'number' ? note.score : displayText(note.score, 80),
    createdBy: displayUser(note.createdBy),
    updatedBy: displayUser(note.updatedBy),
    attachmentCount: Array.isArray(note.attachments) ? note.attachments.length : undefined,
    ...(options.includeAttachmentNames && Array.isArray(note.attachments) ? { attachments: note.attachments.map(attachmentMetadata) } : {}),
    access: options.access,
    userState: userStatePayload(options.state),
    sharing: options.sharing,
    snippet: options.snippet,
  };
}

function displayTags(value: unknown) {
  return Array.isArray(value) ? value.map((item) => displayText(item, 100)).filter(Boolean) : [];
}

export function searchProjection(record: any, query: string) {
  const note = toPlain(record);
  const expected = normalizeSearchText(query);
  const title = displayText(note.title);
  const body = displayBody(note.content, note.title);
  const index = normalizeSearchText(body).indexOf(expected);
  if (index < 0 && ![title, ...displayTags(note.tags)].some((value) => normalizeSearchText(value).includes(expected))) return null;
  const start = Math.max(0, index - 36);
  return { body, snippet: (start > 0 ? '…' : '') + displayText(body.slice(start), 160) };
}

export function noteDetail(record: any, related: unknown[], options: SummaryOptions = {}) {
  const note = toPlain(record);
  const summary = noteSummary(note, options);
  return {
    ...summary,
    ...pick(note, ['title', 'content', 'contentBlocks', 'status', 'tags', 'type', 'icon', 'cover', 'layout', 'priority', 'score']),
    attachments: Array.isArray(note.attachments) ? note.attachments.map(attachmentDetail) : undefined,
    relatedNotes: related,
    summary,
  };
}

export function commentPayload(record: any, noteId: unknown) {
  const comment = toPlain(record);
  return {
    ...pick(comment, ['id', 'noteId', 'parentId', 'authorId', 'body', 'resolvedAt', 'createdAt', 'mentions']),
    author: displayUser(comment.author),
    replies: Array.isArray(comment.replies)
      ? comment.replies.filter((reply: any) => String(toPlain(reply).noteId) === String(noteId)).map((reply: any) => commentPayload(reply, noteId))
      : undefined,
  };
}
