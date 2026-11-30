import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteReminders',
  timestamps: true,
  updatedBy: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'noteId', type: 'bigInt', allowNull: false, index: true },
    { name: 'user', type: 'belongsTo', target: 'users', foreignKey: 'userId', onDelete: 'CASCADE' },
    { name: 'title', type: 'string', allowNull: false },
    { name: 'dueAt', type: 'date', allowNull: false, index: true },
    { name: 'status', type: 'string', allowNull: false, defaultValue: 'pending', index: true },
    { name: 'completedAt', type: 'date' },
  ],
  indexes: [
    { fields: ['userId', 'status', 'dueAt'] },
    { fields: ['noteId', 'userId'] },
  ],
});
