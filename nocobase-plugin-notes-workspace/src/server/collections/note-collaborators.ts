import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'noteCollaborators',
  timestamps: true,
  createdBy: true,
  fields: [
    { name: 'id', type: 'bigInt', autoIncrement: true, primaryKey: true },
    // `notes` is a dynamic collection and is registered after code collections
    // during application upgrade. Keep the FK value scalar so plugin startup
    // never depends on that registration order; record-level integrity is
    // enforced by the workspace actions.
    { name: 'noteId', type: 'bigInt', allowNull: false, index: true },
    { name: 'user', type: 'belongsTo', target: 'users', foreignKey: 'userId', onDelete: 'CASCADE' },
    { name: 'permission', type: 'string', allowNull: false, defaultValue: 'Viewer' },
  ],
  indexes: [{ unique: true, fields: ['noteId', 'userId'] }],
});
