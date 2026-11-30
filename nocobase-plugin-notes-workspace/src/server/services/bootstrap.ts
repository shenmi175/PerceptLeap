import { createHash } from 'node:crypto';
import type { Transaction } from '@nocobase/database';

function read(record: any, key: string) {
  return record?.get ? record.get(key) : record?.[key];
}

function digest(value: unknown) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value ?? null)).digest('hex');
}

/** Idempotently adopts legacy notes without changing their primary keys or content. */
export async function adoptLegacyNotes(db: any) {
  return db.sequelize.transaction(async (transaction: Transaction) => {
    const notesRepository = db.getRepository('notes');
    // Dynamic collections are not registered yet when `afterSync` migrations
    // run. Read and update the legacy rows through SQL in that phase, while
    // retaining the repository path for normal install/bootstrap calls.
    const [rawNotes] = notesRepository
      ? [null]
      : await db.sequelize.query(
        'SELECT id, content, "contentBlocks", "ownerId", "createdById", revision FROM "notes" WHERE "notebookId" IS NULL FOR UPDATE',
        { transaction },
      );
    const notes = notesRepository
      ? await notesRepository.find({ filter: { notebookId: null }, transaction })
      : rawNotes as any[];
    const users = await db.getRepository('users').find({ sort: 'id', pageSize: 1, transaction });
    const fallbackOwner = read(users[0], 'id');
    const notebookByOwner = new Map<string, any>();
    const verification: Array<{ id: unknown; before: string; after: string }> = [];

    for (const note of notes) {
      const ownerId = read(note, 'ownerId') || read(note, 'createdById') || fallbackOwner;
      if (!ownerId) throw new Error('Cannot adopt notes without an owner');
      const key = String(ownerId);
      let notebook = notebookByOwner.get(key);
      if (!notebook) {
        notebook = await db.getRepository('notebooks').findOne({
          filter: { ownerId, title: '我的笔记', parentId: null },
          transaction,
        });
        if (!notebook) {
          notebook = await db.getRepository('notebooks').create({
            values: { title: '我的笔记', icon: '📚', ownerId, sort: 0 },
            transaction,
          });
        }
        notebookByOwner.set(key, notebook);
      }

      const before = digest({ content: read(note, 'content'), contentBlocks: read(note, 'contentBlocks') });
      if (note?.update) {
        await note.update({
          notebookId: read(notebook, 'id'),
          ownerId,
          revision: Number(read(note, 'revision') || 0),
        }, { transaction });
      } else {
        await db.sequelize.query(
          'UPDATE "notes" SET "notebookId" = :notebookId, "ownerId" = :ownerId, revision = :revision WHERE id = :id',
          {
            replacements: {
              id: read(note, 'id'),
              notebookId: read(notebook, 'id'),
              ownerId,
              revision: Number(read(note, 'revision') || 0),
            },
            transaction,
          },
        );
      }
      const after = digest({ content: read(note, 'content'), contentBlocks: read(note, 'contentBlocks') });
      if (before !== after) throw new Error(`Legacy note ${read(note, 'id')} content changed during adoption`);
      verification.push({ id: read(note, 'id'), before, after });
    }
    return verification;
  });
}
