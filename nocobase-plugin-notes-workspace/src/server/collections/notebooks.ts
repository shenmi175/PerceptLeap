import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'notebooks',
  title: 'Notebooks',
  tree: 'adjacency-list',
  sortable: 'sort',
  createdBy: true,
  updatedBy: true,
  timestamps: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true, allowNull: false },
    { name: 'title', type: 'string', allowNull: false },
    { name: 'icon', type: 'string' },
    { name: 'sort', type: 'integer', defaultValue: 0 },
    { name: 'parent', type: 'belongsTo', target: 'notebooks', foreignKey: 'parentId', onDelete: 'SET NULL' },
    { name: 'children', type: 'hasMany', target: 'notebooks', foreignKey: 'parentId', sourceKey: 'id' },
    { name: 'owner', type: 'belongsTo', target: 'users', foreignKey: 'ownerId', onDelete: 'CASCADE' },
    { name: 'deletedAt', type: 'date', index: true },
  ],
});
