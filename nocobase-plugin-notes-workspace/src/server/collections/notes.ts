import { extendCollection } from '@nocobase/database';

export default extendCollection({
  name: 'notes',
  fields: [
    // NocoBase loads this user-defined collection after plugin code
    // collections. Scalar relationship keys avoid Sequelize association
    // binding before the dynamic model exists; workspace actions resolve the
    // notebook, parent and owner explicitly and enforce their permissions.
    { name: 'notebookId', type: 'bigInt', index: true },
    { name: 'parentId', type: 'bigInt', index: true },
    { name: 'ownerId', type: 'bigInt', index: true },
    { name: 'sort', type: 'integer', defaultValue: 0, index: true },
    { name: 'type', type: 'string', defaultValue: '普通笔记', index: true },
    { name: 'icon', type: 'string' },
    { name: 'cover', type: 'text' },
    { name: 'startDate', type: 'date' },
    { name: 'endDate', type: 'date' },
    { name: 'deletedAt', type: 'date', index: true },
    { name: 'revision', type: 'integer', allowNull: false, defaultValue: 0 },
    { name: 'layout', type: 'jsonb', defaultValue: {} },
  ],
});
