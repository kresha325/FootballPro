'use strict';

// Preserve historical memberships and legitimate multi-role staff assignments.
// Fail rather than delete or merge existing records if duplicates exist.
const indexes = [
  ['ConversationMembers', 'conversation_members_conversation_user_uq', '"conversationId", "userId"', ''],
  ['ClubStaff', 'club_staff_active_assignment_uq', '"clubId", "staffId", "staffRole", "teamType"', ' WHERE status = \'active\' AND "leftAt" IS NULL'],
];

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const [table, name, columns, predicate] of indexes) {
        await queryInterface.sequelize.query(
          `CREATE UNIQUE INDEX "${name}" ON "${table}" (${columns})${predicate}`,
          { transaction }
        );
      }
    });
  },
  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const [, name] of indexes.slice().reverse()) {
        await queryInterface.sequelize.query(`DROP INDEX "${name}"`, { transaction });
      }
    });
  },
};
