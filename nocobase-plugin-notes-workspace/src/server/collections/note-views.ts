import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteViews',
  timestamps: true,
  createdBy: true,
  updatedBy: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'title', type: 'string', allowNull: false },
    { name: 'type', type: 'string', allowNull: false, defaultValue: 'list' },
    { name: 'notebook', type: 'belongsTo', target: 'notebooks', foreignKey: 'notebookId', onDelete: 'CASCADE' },
    { name: 'owner', type: 'belongsTo', target: 'users', foreignKey: 'ownerId', onDelete: 'CASCADE' },
    { name: 'config', type: 'jsonb', defaultValue: {} },
    { name: 'sort', type: 'integer', defaultValue: 0 },
  ],
});
