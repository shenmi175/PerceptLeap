import { Plugin } from '@nocobase/server';
import workspaceResource from './resources/workspace';
import { adoptLegacyNotes } from './services/bootstrap';
import { noteAccess } from './services/access';
import { workspaceTransport } from './services/workspace-transport';

export class PluginNotesWorkspaceServer extends Plugin {
  async load() {
    this.app.resourceManager.define(workspaceResource);
    this.app.acl.allow('notesWorkspace', '*', 'loggedIn');
    this.app.resourceManager.use(workspaceTransport());
    // Note bodies, search strings and model inputs are kept out of request audits.
    // Document changes are already captured by the workspace's activity history.
    this.app.auditManager.registerActions([
      'notesWorkspace:trash', 'notesWorkspace:restore', 'notesWorkspace:move',
      'notesWorkspace:share', 'notesWorkspace:unshare', 'notesWorkspace:adminBulk',
    ]);

    // The normal attachment URL remains the streaming endpoint, but access is
    // granted only when the attachment belongs to a page visible to this user.
    const fileManager: any = this.app.pm.get('file-manager');
    fileManager?.registerFileAccessAuthorizer?.({
      name: 'notes-workspace',
      authorize: async (ctx: any, params: any) => {
        if (
          params.dataSourceKey !== 'main' ||
          params.collectionName !== 'attachments' ||
          !ctx.auth?.user?.id
        ) return false;
        const note = await ctx.db.getRepository('notes').findOne({
          filter: { 'attachments.id': params.id, deletedAt: null },
          fields: ['id', 'ownerId', 'parentId', 'notebookId', 'deletedAt'],
        });
        return Boolean(note && await noteAccess(ctx, note));
      },
    });
  }

  async install() {
    const verification = await adoptLegacyNotes(this.db);
    this.app.logger.info(`Notes workspace adopted ${verification.length} legacy notes without content changes`);
    if (this.db.sequelize.getDialect() === 'postgres') {
      try {
        await this.db.sequelize.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
        await this.db.sequelize.query('CREATE INDEX IF NOT EXISTS notes_workspace_title_trgm ON "notes" USING gin ("title" gin_trgm_ops)');
        await this.db.sequelize.query('CREATE INDEX IF NOT EXISTS notes_workspace_content_trgm ON "notes" USING gin ("content" gin_trgm_ops)');
      } catch (error) {
        this.app.logger.warn('pg_trgm could not be enabled; workspace search will use the compatible fallback', error);
      }
    }
  }
}

export default PluginNotesWorkspaceServer;
