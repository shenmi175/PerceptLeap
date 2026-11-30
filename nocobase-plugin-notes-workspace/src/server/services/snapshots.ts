import type { Transaction } from '@nocobase/database';

const PROPERTY_NAMES = [
  'title', 'status', 'tags', 'notebookId', 'parentId', 'sort', 'icon', 'cover',
  'startDate', 'endDate', 'layout',
];

function read(record: any, key: string) {
  return record?.get ? record.get(key) : record?.[key];
}

export function snapshotValues(note: any, authorId: string | number, reason = 'auto', label?: string) {
  return {
    noteId: read(note, 'id'),
    revision: Number(read(note, 'revision') || 0),
    contentBlocks: read(note, 'contentBlocks'),
    content: read(note, 'content'),
    properties: Object.fromEntries(PROPERTY_NAMES.map((name) => [name, read(note, name)])),
    authorId,
    reason,
    label: label || null,
    automatic: !label && reason === 'auto',
  };
}

export async function createSnapshot(ctx: any, note: any, options: {
  transaction?: Transaction;
  reason?: string;
  label?: string;
}) {
  const values = snapshotValues(note, ctx.auth.user.id, options.reason, options.label);
  const repository = ctx.db.getRepository('noteRevisions');
  const existing = await repository.findOne({
    filter: { noteId: values.noteId, revision: values.revision },
    transaction: options.transaction,
  });
  if (!existing) await repository.create({ values, transaction: options.transaction });
}

export async function pruneAutomaticSnapshots(ctx: any, noteId: string | number, transaction?: Transaction) {
  const repository = ctx.db.getRepository('noteRevisions');
  const automatic = await repository.find({
    filter: { noteId, automatic: true },
    sort: '-createdAt',
    pageSize: 1000,
    fields: ['id'],
    transaction,
  });
  const stale = automatic.slice(100).map((item: any) => item.get ? item.get('id') : item.id);
  if (stale.length) await repository.destroy({ filter: { id: { $in: stale } }, transaction });
}
