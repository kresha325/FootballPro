const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const { Tournament } = require('../models/Tournament');
const {
  createTournament,
  updateTournament,
  getTournaments,
  getTrendingTournaments,
  getTournament,
  joinTournament,
  leaveTournament,
  getLeaderboard,
  getStandings,
  generateBracket,
  getBracket,
  updateMatchScore,
  getMatches,
  getTournamentMatchDetail,
  scheduleMatch,
  createLeagueFixture,
  deleteLeagueFixture,
  getTournamentStats,
  startTournamentAndGenerateMatches,
  updateMatchResultForTournament,
  acceptParticipant,
  rejectParticipant,
  removeParticipant,
  setTournamentSquad,
  getTournamentSquad,
  getCompetitionPlayerStats,
  addTournamentMatchEvent,
  setTournamentMatchLineup,
  saveTournamentPlayerStats,
  transitionCompetition,
  collectCompetitionRecipients,
} = require('../controllers/tournaments');
const clubEntries = require('../controllers/tournamentClubEntries');

// Tournament CRUD
router.post('/', auth, createTournament);
router.put('/:id', auth, updateTournament);
router.get('/', auth.optionalAuth, getTournaments);
router.get('/trending', auth.optionalAuth, getTrendingTournaments);
router.get('/verified-clubs', auth, clubEntries.getVerifiedClubs);
router.get('/club-entries/club/:clubId', auth.optionalAuth, clubEntries.getClubTournamentEntries);
router.post('/club-entries/:entryId/claim', auth, clubEntries.requestClubEntryClaim);
router.post('/club-entries/:entryId/player-stats', auth, clubEntries.saveClubPlayerStats);
router.get('/:id/club-entries', auth.optionalAuth, clubEntries.getTournamentClubEntries);
router.put('/:id/club-entries', auth, clubEntries.replaceTournamentClubEntries);
router.put('/:id/club-entries/:entryId/stats', auth, clubEntries.updateTournamentClubEntryStats);
router.put('/:id/club-entries/:entryId/claim', auth, clubEntries.reviewClubEntryClaim);

router.delete('/:id', auth, async (req, res) => {
  try {
    const tournament = await Tournament.findByPk(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });
    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && tournament.creatorId !== req.user.id) {
      return res.status(403).json({ error: 'Nuk keni të drejtë të fshini këtë turne.' });
    }
    const Match = require('../models/Match');
    const MatchScorer = require('../models/MatchScorer');
    const Bracket = require('../models/Bracket');
    const { TournamentParticipant } = require('../models/Tournament');
    const { Op } = require('sequelize');
    const sequelize = require('../config/database');
    const snapshot = await sequelize.transaction(async transaction => {
      const locked = await Tournament.findByPk(tournament.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!locked) throw new Error('Tournament no longer exists');
      const recipients = await collectCompetitionRecipients(locked, transaction);
      const matches = await Match.findAll({ where: { tournamentId: locked.id }, attributes: ['id'], transaction });
      const matchIds = matches.map(m => m.id);
      await Bracket.destroy({ where: { tournamentId: locked.id }, transaction });
      if (matchIds.length) {
        await MatchScorer.destroy({ where: { matchId: { [Op.in]: matchIds } }, transaction });
        await Match.destroy({ where: { tournamentId: locked.id }, transaction });
      }
      await require('../models/TournamentSquadMember').destroy({ where: { tournamentId: locked.id }, transaction });
      await TournamentParticipant.destroy({ where: { tournamentId: locked.id }, transaction });
      const name = locked.name;
      await locked.destroy({ transaction });
      return { recipients, name };
    });
    const { notifyTournament } = require('../controllers/notifications');
    for (const userId of snapshot.recipients) {
      try {
        await notifyTournament(userId, tournament.id, 'Turneu u anulua', snapshot.name, {
          link: '/tournaments',
          idempotencyKey: ['competition', tournament.id, 'deleted', userId].join(':'),
        });
      } catch (err) { console.warn('Tournament cancellation notice:', err?.message || err); }
    }
    res.json({ success: true });
  } catch (err) {
    console.error('delete tournament:', err);
    res.status(500).json({ error: 'Nuk u fshi dot turneu.' });
  }
});

// Participation
router.post('/:id/join', auth, joinTournament);
router.get('/:id/squad', auth, getTournamentSquad);
router.put('/:id/squad', auth, setTournamentSquad);
router.delete('/:id/leave', auth, leaveTournament);

// Accept, reject, remove participant
router.put('/:id/participants/:userId/accept', auth, acceptParticipant);
router.put('/:id/participants/:userId/reject', auth, rejectParticipant);
router.delete('/:id/participants/:userId', auth, removeParticipant);

// Leaderboard & standings (tabela sipas rregullave të turneut)
router.get('/:id/leaderboard', auth.optionalAuth, getLeaderboard);
router.get('/:id/standings', auth.optionalAuth, getStandings);
router.get('/:id/player-stats', auth.optionalAuth, getCompetitionPlayerStats);
router.post('/:id/lifecycle', auth, transitionCompetition);

router.get('/:id', auth.optionalAuth, getTournament);

// Bracket (knockout/cup)
router.post('/:id/bracket/generate', auth, generateBracket);
router.get('/:id/bracket', auth.optionalAuth, getBracket);

// Matches (detail para listës që të mos përplaset me segmente të tjera)
router.get('/:id/matches/:matchId', auth.optionalAuth, getTournamentMatchDetail);
router.get('/:id/matches', auth.optionalAuth, getMatches);
router.put('/matches/:matchId/score', auth, updateMatchScore);
router.put('/matches/:matchId/result', auth, updateMatchResultForTournament);
router.put('/matches/:matchId/schedule', auth, scheduleMatch);
router.delete('/matches/:matchId', auth, deleteLeagueFixture);
router.post('/matches/:matchId/events', auth, addTournamentMatchEvent);
router.put('/matches/:matchId/lineup', auth, setTournamentMatchLineup);
router.put('/matches/:matchId/player-stats', auth, saveTournamentPlayerStats);

// Start tournament and generate matches automatically
router.post('/:id/start', auth, startTournamentAndGenerateMatches);
router.post('/:id/matches', auth, createLeagueFixture);

// Statistics
router.get('/:id/stats', auth.optionalAuth, getTournamentStats);

module.exports = router;
