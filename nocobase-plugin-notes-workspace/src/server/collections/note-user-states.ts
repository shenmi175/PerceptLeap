import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteUserStates',
  timestamps: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'noteId', type: 'bigInt', allowNull: false, index: true },
    { name: 'user', type: 'belongsTo', target: 'users', foreignKey: 'userId', onDelete: 'CASCADE' },
    { name: 'favorite', type: 'boolean', allowNull: false, defaultValue: false },
    { name: 'expanded', type: 'boolean', allowNull: false, defaultValue: false },
    { name: 'lastVisitedAt', type: 'date' },
  ],
  indexes: [{ unique: true, fields: ['noteId', 'userId'] }],
});
