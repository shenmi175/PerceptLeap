import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteActivities',
  timestamps: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'noteId', type: 'bigInt', index: true },
    { name: 'actor', type: 'belongsTo', target: 'users', foreignKey: 'actorId', onDelete: 'SET NULL' },
    { name: 'kind', type: 'string', allowNull: false, index: true },
    { name: 'title', type: 'string', allowNull: false },
    { name: 'details', type: 'jsonb', defaultValue: {} },
  ],
  indexes: [
    { fields: ['createdAt'] },
    { fields: ['noteId', 'createdAt'] },
  ],
});
