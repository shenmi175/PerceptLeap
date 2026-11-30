import type { Context } from '@nocobase/actions';
import { toPlain } from './access';
import { displayText } from './redaction';

const STATUS_VALUES = new Set(['Inbox', 'Draft', 'Writing', 'Done', 'Archived']);
const MEDIA_BLOCKS = new Set(['image', 'file', 'audio', 'video']);
const PRIVATE_DESTINATION = /(?:\/api\/notesWorkspace(?::|%3a)download\b|\/storage\/|(?:\/workspace\/?|^)#note-)/i;

function object(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export function templateSummary(record: unknown) {
  const template = toPlain(record);
  return {
    id: template.id,
    title: displayText(template.title, 100),
    icon: displayText(template.icon, 32),
    description: displayText(template.description, 500),
    ownerId: template.ownerId,
    shared: template.shared === true,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

export function templateText(value: unknown, maximum: number) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, maximum).join('') : '';
}

export function templateProperties(value: unknown) {
  const properties = object(value);
  const layout = object(properties?.layout);
  return {
    status: typeof properties?.status === 'string' && STATUS_VALUES.has(properties.status) ? properties.status : 'Inbox',
    tags: Array.isArray(properties?.tags) ? properties.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    layout: Object.fromEntries(Object.entries(layout || {}).filter(([key, setting]) =>
      ((key === 'fullWidth' || key === 'hideProperties') && typeof setting === 'boolean') ||
      (key === 'editorStyle' && (setting === 'default' || setting === 'markdown-focus')))),
  };
}

function copyBlockData(value: unknown): unknown {
  if (Array.isArray(value)) return value.flatMap(item => {
    const record = object(item);
    if (record?.type === 'link' && typeof record.href === 'string' && PRIVATE_DESTINATION.test(record.href)) {
      return copyBlockData(record.content || []) as unknown[];
    }
    return [copyBlockData(item)];
  });
  const record = object(value);
  if (!record) return value;
  if (typeof record.type === 'string' && MEDIA_BLOCKS.has(record.type)) {
    return { id: record.id, type: 'paragraph', content: '［附件］', children: copyBlockData(record.children || []) };
  }
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, copyBlockData(item)]));
}

function safeMarkdown(content: unknown) {
  if (typeof content !== 'string') return '';
  return content
    .replace(/!\[([^\]\r\n]*(?:\[[^\]\r\n]*\][^\]\r\n]*)*)\](?:\([^\r\n]*?\)|\[[^\]\r\n]*\])?/g, '［附件］')
    .replace(/\[([^\]\r\n]+)\]\(<?([^\s)<>]+)>?(?:\s+"[^"\r\n]*")?\)/g,
      (link, label: string, target: string) => PRIVATE_DESTINATION.test(target) ? label : link)
    .replace(/^ {0,3}\[[^\]\r\n]+\]:\s*(\S+).*$/gm,
      (definition, target: string) => PRIVATE_DESTINATION.test(target.replace(/^<|>$/g, '')) ? '' : definition)
    .replace(/<\/?(?:img|audio|video|iframe|source)\b[^>]*>/gi, '');
}

export function templateBody(record: { content?: unknown; contentBlocks?: unknown }) {
  let blocks = record.contentBlocks;
  if (typeof blocks === 'string') {
    try { blocks = JSON.parse(blocks); } catch { blocks = null; }
  }
  return {
    content: safeMarkdown(record.content),
    contentBlocks: Array.isArray(blocks) && blocks.length ? copyBlockData(blocks) : null,
  };
}

export async function readTemplate(ctx: Context, id: unknown, userId: string | number, ownerOnly = false, transaction?: any) {
  if (typeof id !== 'number' && typeof id !== 'string' || !/^[1-9]\d*$/.test(String(id))) ctx.throw(404, 'TEMPLATE_NOT_FOUND');
  const template = await ctx.db.getRepository('noteTemplates').findOne({
    filterByTk: id,
    ...(transaction && { transaction, lock: transaction.LOCK.UPDATE }),
  });
  if (!template) ctx.throw(404, 'TEMPLATE_NOT_FOUND');
  const record = toPlain(template);
  if (String(record.ownerId) !== String(userId) && (ownerOnly || record.shared !== true)) ctx.throw(404, 'TEMPLATE_NOT_FOUND');
  return template;
}
