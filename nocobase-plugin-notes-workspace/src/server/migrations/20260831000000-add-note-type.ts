import { Migration } from '@nocobase/server';

export default class extends Migration {
  on = 'afterSync' as const;
  appVersion = '<=2.2.2';

  async up() {
    const queryInterface = this.sequelize.getQueryInterface();
    const columns = await queryInterface.describeTable('notes');
    if (!columns.type) {
      await queryInterface.addColumn('notes', 'type', {
        type: this.sequelize.Sequelize.STRING,
        allowNull: true,
        defaultValue: '普通笔记',
      });
    }

    await this.sequelize.query(
      'UPDATE "notes" SET "type" = :defaultType WHERE "type" IS NULL OR "type" = \'\'',
      { replacements: { defaultType: '普通笔记' } },
    );
  }
}
