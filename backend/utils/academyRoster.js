const { Op } = require('sequelize');
const ClubMember = require('../models/ClubMember');
const User = require('../models/User');

async function loadAcademyRoster(clubId, { externalPublicationAuthorized = false } = {}) {
  // Fail closed until the scope of guardian consent is verified.
  if (externalPublicationAuthorized !== true) return [];
  const rows = await ClubMember.findAll({
    where: { clubId, status: 'approved', leftAt: null,
      [Op.or]: [{joinedAt: null}, {joinedAt: {[Op.lte]: new Date()}}] },
    attributes: ['competitionCategory','teamType','squadGroup'],
    include: [{model: User, as: 'athlete', required: true,
      where: {role: 'athlete', parentVerified: true, clubVerified: true, bannedAt: null, deletedAt: null},
      attributes: ['firstName','lastName']}]
  });
  return rows.map(row => ({
    name: [row.athlete.firstName,row.athlete.lastName].filter(Boolean).join(' '),
    category: String(row.competitionCategory || row.teamType || '').toUpperCase(),
    subgroup: row.squadGroup || null
  })).filter(row => row.name);
}
module.exports = {loadAcademyRoster};
