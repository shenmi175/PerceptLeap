import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteTemplates',
  timestamps: true,
  createdBy: true,
  updatedBy: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    { name: 'title', type: 'string', allowNull: false },
    { name: 'icon', type: 'string' },
    { name: 'description', type: 'text' },
    { name: 'contentBlocks', type: 'jsonb' },
    { name: 'content', type: 'text' },
    { name: 'properties', type: 'jsonb', defaultValue: {} },
    { name: 'owner', type: 'belongsTo', target: 'users', foreignKey: 'ownerId', onDelete: 'CASCADE' },
    { name: 'shared', type: 'boolean', allowNull: false, defaultValue: false },
  ],
});
