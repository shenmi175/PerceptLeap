import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteComments',
  timestamps: true,
  createdBy: true,
  updatedBy: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'noteId', type: 'bigInt', allowNull: false, index: true },
    { name: 'parent', type: 'belongsTo', target: 'noteComments', foreignKey: 'parentId', onDelete: 'CASCADE' },
    { name: 'replies', type: 'hasMany', target: 'noteComments', foreignKey: 'parentId', sourceKey: 'id' },
    { name: 'author', type: 'belongsTo', target: 'users', foreignKey: 'authorId', onDelete: 'SET NULL' },
    { name: 'body', type: 'text', allowNull: false },
    { name: 'mentions', type: 'jsonb', defaultValue: [] },
    { name: 'resolvedAt', type: 'date' },
    { name: 'resolvedBy', type: 'belongsTo', target: 'users', foreignKey: 'resolvedById', onDelete: 'SET NULL' },
    { name: 'editedAt', type: 'date' },
  ],
});
