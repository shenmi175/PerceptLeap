import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'notebookCollaborators',
  timestamps: true,
  createdBy: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'notebook', type: 'belongsTo', target: 'notebooks', foreignKey: 'notebookId', onDelete: 'CASCADE' },
    { name: 'user', type: 'belongsTo', target: 'users', foreignKey: 'userId', onDelete: 'CASCADE' },
    { name: 'permission', type: 'string', allowNull: false, defaultValue: 'Viewer' },
  ],
  indexes: [{ unique: true, fields: ['notebookId', 'userId'] }],
});
