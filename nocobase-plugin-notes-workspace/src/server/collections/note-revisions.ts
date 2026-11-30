import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteRevisions',
  timestamps: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'noteId', type: 'bigInt', allowNull: false, index: true },
    { name: 'revision', type: 'integer', allowNull: false },
    { name: 'contentBlocks', type: 'jsonb' },
    { name: 'content', type: 'text' },
    { name: 'properties', type: 'jsonb', defaultValue: {} },
    { name: 'author', type: 'belongsTo', target: 'users', foreignKey: 'authorId', onDelete: 'SET NULL' },
    { name: 'reason', type: 'string', allowNull: false, defaultValue: 'auto' },
    { name: 'label', type: 'string' },
    { name: 'automatic', type: 'boolean', allowNull: false, defaultValue: true },
  ],
  indexes: [
    { unique: true, fields: ['noteId', 'revision'] },
    { fields: ['noteId', 'createdAt'] },
  ],
});
