import { Migration } from '@nocobase/server';
import { adoptLegacyNotes } from '../services/bootstrap';

export default class extends Migration {
  on = 'afterSync' as const;
  appVersion = '<=2.2.2';

  async up() {
    await adoptLegacyNotes(this.db);
    if (this.sequelize.getDialect() === 'postgres') {
      await this.sequelize.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
      await this.sequelize.query('CREATE INDEX IF NOT EXISTS notes_workspace_title_trgm ON "notes" USING gin ("title" gin_trgm_ops)');
      await this.sequelize.query('CREATE INDEX IF NOT EXISTS notes_workspace_content_trgm ON "notes" USING gin ("content" gin_trgm_ops)');
    }
  }
}
