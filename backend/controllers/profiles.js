const Profile = require('../models/Profile');
const User = require('../models/User');
const Gallery = require('../models/Gallery');
const Post = require('../models/Post');
const Follow = require('../models/Follow');
const Notification = require('../models/Notification');
const { sendEmail } = require('../services/emailService');
const ClubMember = require('../models/ClubMember');
const ClubStaff = require('../models/ClubStaff');
const { Op, fn, col, where: sequelizeWhere } = require('sequelize');
const { getCompletedLedgerBalance } = require('../utils/joncoinLedger');
const { Tournament, TournamentParticipant } = require('../models/Tournament');
const TournamentSquadMember = require('../models/TournamentSquadMember');
const Match = require('../models/Match');
const MatchScorer = require('../models/MatchScorer');
const TournamentClubPlayerStat = require('../models/TournamentClubPlayerStat');
const sequelize = require('../config/database');
const { parseClubJoinedYear, syncCurrentClubCareer, buildCareerHistoryFromTransfers, isAutoCareerHistory, applyCurrentClubJoinedYear } = require('../utils/currentClubCareer');
const { loadRecentMatchesForUser } = require('../utils/userRecentMatches');

async function loadRosterAssignments(userId, role) {
  if (role !== 'athlete') return [];
  const rows = await ClubMember.findAll({
    where: { athleteId: userId, status: 'approved', leftAt: null,
      [Op.or]: [{ joinedAt: null }, { joinedAt: { [Op.lte]: new Date() } }] },
    attributes: ['clubId', 'teamType', 'competitionCategory', 'squadGroup'],
    order: [['clubId', 'ASC'], ['teamType', 'ASC']],
    raw: true,
  });
  return rows.map(row => ({
    clubId: row.clubId,
    teamType: row.teamType,
    competitionCategory: row.competitionCategory,
    squadGroup: row.squadGroup,
    label: [String(row.competitionCategory || row.teamType || '').toUpperCase().replace('FIRST_TEAM', 'SENIOR'), row.squadGroup].filter(Boolean).join(' – '),
  }));
}

/** Prefer full transfer-derived club timeline over a single auto current-club row. */
async function resolveCareerHistoryForProfile(userId, role, existingCareer, clubJoinedYear = null) {
  if (String(role || '').toLowerCase() !== 'athlete') return existingCareer;
  try {
    const fromTransfers = await buildCareerHistoryFromTransfers(userId, {
      currentJoinedYear: clubJoinedYear,
    });
    if (fromTransfers.length) {
      // Persist so CV / other clients stay in sync
      try {
        const existingLen = Array.isArray(existingCareer) ? existingCareer.length : 0;
        if (existingLen !== fromTransfers.length || isAutoCareerHistory(existingCareer)) {
          await Profile.update({ careerHistory: fromTransfers }, { where: { userId } });
        }
      } catch (_e) {
        /* non-fatal */
      }
      return fromTransfers;
    }
  } catch (err) {
    console.warn('resolveCareerHistoryForProfile:', err?.message || err);
  }

  const empty =
    existingCareer == null ||
    existingCareer === '' ||
    (Array.isArray(existingCareer) && existingCareer.length === 0);
  if (!empty && !isAutoCareerHistory(existingCareer)) {
    const y = parseClubJoinedYear(clubJoinedYear);
    if (y && Array.isArray(existingCareer) && existingCareer.length) {
      return existingCareer.map((row) => {
        if (!row || !row.ongoing) return row;
        return {
          ...row,
          fromYear: y,
          season: `nga ${y} · vazhdon`,
        };
      });
    }
    return existingCareer;
  }
  return existingCareer;
}

/**
 * Numëron ndjekësit / duke ndjekur duke përjashtuar:
 * - status ≠ accepted
 * - përdorues të fshirë / që nuk ekzistojnë
 */
async function countFollowStats(userId) {
  const uid = parseInt(userId, 10);
  if (!Number.isFinite(uid) || uid <= 0) {
    return { followers: 0, following: 0 };
  }

  const [rows] = await sequelize.query(
    `
    SELECT
      (
        SELECT COUNT(*)::int
        FROM "Follows" f
        INNER JOIN "Users" u ON u.id = f."followerId"
        WHERE f."followingId" = :uid
          AND COALESCE(f.status, 'accepted') = 'accepted'
          AND u."deletedAt" IS NULL
      ) AS followers,
      (
        SELECT COUNT(*)::int
        FROM "Follows" f
        INNER JOIN "Users" u ON u.id = f."followingId"
        WHERE f."followerId" = :uid
          AND COALESCE(f.status, 'accepted') = 'accepted'
          AND u."deletedAt" IS NULL
      ) AS following
    `,
    { replacements: { uid } }
  );

  const row = Array.isArray(rows) ? rows[0] : rows;
  return {
    followers: Number(row?.followers) || 0,
    following: Number(row?.following) || 0,
  };
}

const resolveClubUser = async ({ clubId, clubName }) => {
  let clubUser;

  if (clubId && !isNaN(Number(clubId))) {
    const clubById = await User.findByPk(parseInt(clubId));
    if (clubById && clubById.role === 'club') {
      clubUser = clubById;
    }
  }

  if (!clubUser && clubName) {
    const clubByUser = await User.findOne({
      where: {
        role: 'club',
        [Op.or]: [
          { firstName: { [Op.iLike]: `%${clubName}%` } },
          { lastName: { [Op.iLike]: `%${clubName}%` } },
          { email: { [Op.iLike]: `%${clubName}%` } },
        ],
      },
    });

    if (clubByUser) {
      clubUser = clubByUser;
    } else {
      const clubProfile = await Profile.findOne({
        where: {
          club: {
            [Op.iLike]: `%${clubName}%`,
          },
        },
        include: [{
          model: User,
          where: { role: 'club' },
        }],
      });

      if (clubProfile) {
        clubUser = clubProfile.User;
      }
    }
  }

  return clubUser;
};

/** Attach clubId + live club logo (club profile photo) for display / deep links. */
async function enrichClubDisplayFields(req, response) {
  if (!response || typeof response !== 'object') return response;

  let clubId = response.clubId != null && response.clubId !== ''
    ? parseInt(response.clubId, 10)
    : null;
  if (!Number.isFinite(clubId) || clubId <= 0) clubId = null;

  if (!clubId && response.club) {
    try {
      const clubUser = await resolveClubUser({ clubId: null, clubName: response.club });
      if (clubUser?.id) {
        clubId = clubUser.id;
        response.clubId = clubUser.id;
      }
    } catch (_e) {
      /* ignore resolve errors */
    }
  }

  if (clubId) {
    response.clubId = clubId;
    try {
      const clubUser = await User.findByPk(clubId, {
        attributes: ['id', 'firstName', 'lastName', 'role'],
      });
      if (clubUser && String(clubUser.role || '').toLowerCase() === 'club') {
        const clubDisplayName = [clubUser.firstName, clubUser.lastName]
          .map((part) => String(part || '').trim())
          .filter(Boolean)
          .join(' ')
          .trim();
        if (clubDisplayName) {
          response.club = clubDisplayName;
        }
      }

      const clubProfile = await Profile.findOne({
        where: { userId: clubId },
        attributes: ['profilePhoto', 'club', 'clubLogo', 'coverPhoto'],
      });
      if (clubProfile) {
        const logo = clubProfile.profilePhoto || clubProfile.clubLogo || response.clubLogo;
        if (logo) {
          response.clubLogo = toAbsoluteUploadsUrl(req, logo);
        }
        if (!response.club && clubProfile.club) {
          response.club = clubProfile.club;
        }
        const ownCover = String(response.coverPhoto || '').trim();
        const clubCover = String(clubProfile.coverPhoto || '').trim();
        if (
          !ownCover &&
          clubCover &&
          String(response.role || '').toLowerCase() === 'athlete'
        ) {
          response.coverPhoto = toAbsoluteUploadsUrl(req, clubCover);
          response.coverPhotoFromClub = true;
        }
      } else if (response.clubLogo) {
        response.clubLogo = toAbsoluteUploadsUrl(req, response.clubLogo);
      }
    } catch (_e) {
      if (response.clubLogo) {
        response.clubLogo = toAbsoluteUploadsUrl(req, response.clubLogo);
      }
    }
  } else if (response.clubLogo) {
    response.clubLogo = toAbsoluteUploadsUrl(req, response.clubLogo);
  }

  return response;
}

const multer = require('multer');
const path = require('path');
const { toAbsoluteUploadsUrl, toCloudinaryVideoPosterUrl } = require('../utils/url');
const { uploadByteLimits } = require('../utils/uploadLimits');
const { normalizeYoutubeChannelId } = require('../utils/youtubeChannel');
const { isOrgProfileRole, getFoundingYear } = require('../utils/orgProfile');
const { findLigasForClub } = require('../utils/ligaTournaments');
const Stadium = require('../models/Stadium');

async function attachJoinedLigas(req, response, role, clubUserId) {
  if (role !== 'club' || !clubUserId) return;
  try {
    const joined = await findLigasForClub(clubUserId);
    response.joinedLigas = joined.map((l) => ({
      ...l,
      logo: l.logo ? toAbsoluteUploadsUrl(req, l.logo) : null,
    }));
    if (response.joinedLigas.length) {
      const names = response.joinedLigas.map((l) => l.name).filter(Boolean);
      if (names.length) {
        response.league = names.join(', ');
        const statsObj =
          response.stats && typeof response.stats === 'object' && !Array.isArray(response.stats)
            ? { ...response.stats }
            : {};
        statsObj.league = response.league;
        response.stats = statsObj;
      }
    } else if (!Array.isArray(response.joinedLigas)) {
      response.joinedLigas = [];
    }
  } catch (_e) {
    response.joinedLigas = [];
  }
}

/** Resolve catalog stadium onto club profile response (name + capacity). */
async function attachStadium(req, response, role) {
  if (role !== 'club' || !response) return;
  const sid = response.stadiumId != null ? parseInt(response.stadiumId, 10) : null;
  if (!Number.isFinite(sid) || sid <= 0) {
    response.Stadium = null;
    return;
  }
  try {
    const stadium = await Stadium.findByPk(sid);
    if (!stadium) {
      response.Stadium = null;
      return;
    }
    const plain = stadium.get({ plain: true });
    response.Stadium = {
      ...plain,
      photo: plain.photo ? toAbsoluteUploadsUrl(req, plain.photo) : null,
    };
    if (plain.name) response.stadium = plain.name;
    if (plain.capacity != null) response.capacity = plain.capacity;
    const statsObj =
      response.stats && typeof response.stats === 'object' && !Array.isArray(response.stats)
        ? { ...response.stats }
        : {};
    if (plain.name) statsObj.stadium = plain.name;
    if (plain.capacity != null) statsObj.capacity = plain.capacity;
    response.stats = statsObj;
  } catch (_e) {
    response.Stadium = null;
  }
}

/** Map free-text / locale labels to User.gender ENUM (male | female | other). */
function normalizeGenderInput(raw) {
  const t = String(raw ?? '').trim();
  if (t === '') return { value: null };
  const s = t.toLowerCase();
  const male = new Set(['m', 'male', 'mashkull', 'mask', 'masc', 'man', 'guy', 'männlich', 'mannlich']);
  const female = new Set(['f', 'female', 'femër', 'femer', 'femra', 'woman', 'girl', 'lady', 'frau', 'feminine']);
  const other = new Set(['o', 'other', 'tjetër', 'tjeter', 'prefer not', 'non-binary', 'nonbinary', 'nb']);
  if (male.has(s)) return { value: 'male' };
  if (female.has(s)) return { value: 'female' };
  if (other.has(s)) return { value: 'other' };
  return { invalid: true };
}

/** Accept YYYY-MM-DD only; invalid input must not reach Sequelize DATEONLY. */
function parseDateOnlyInput(raw) {
  const t = String(raw ?? '').trim();
  if (t === '') return { value: null };
  const s = t.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { invalid: true };
  const d = new Date(`${s}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return { invalid: true };
  const [Y, M, D] = s.split('-').map(Number);
  if (d.getUTCFullYear() !== Y || d.getUTCMonth() + 1 !== M || d.getUTCDate() !== D) return { invalid: true };
  return { value: s };
}

// Configure multer for profile photos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  },
});

const upload = multer({
  storage,
  limits: { fileSize: uploadByteLimits().maxImage },
  fileFilter: (req, file, cb) => {
    const allowedTypes = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif']);
    const extname = path.extname(file.originalname || '').toLowerCase();
    const mimetype = /^image\/(jpeg|png|gif|webp|bmp|heic|heif)$/i.test(file.mimetype || '');
    if (allowedTypes.has(extname) && mimetype) return cb(null, true);
    return cb(new Error('Invalid image file'));
  }
});

exports.upload = upload;

exports.createProfile = async (req, res) => {
  try {
    // Check if profile already exists
    const existingProfile = await Profile.findOne({ where: { userId: req.user.id } });
    if (existingProfile) {
      return res.status(400).json({ msg: 'Profile already exists' });
    }

    // Create new profile
    const joinedYearOnCreate = parseClubJoinedYear(req.body.clubJoinedYear);
    const profile = await Profile.create({
      userId: req.user.id,
      bio: req.body.bio || '',
      city: req.body.city || '',
      country: req.body.country || '',
      club: req.body.club || '',
      clubId: req.body.clubId || null,
      clubJoinedYear: joinedYearOnCreate,
      position: req.body.position || '',
    });

    if (req.user?.role === 'athlete') {
      const clubName = req.body.club;
      const clubId = req.body.clubId;
      const clubUser = await resolveClubUser({ clubId, clubName });

      if (clubUser) {
        const existing = await ClubMember.findOne({
          where: {
            clubId: clubUser.id,
            athleteId: req.user.id,
          },
        });

        if (!existing) {
          await ClubMember.create({
            clubId: clubUser.id,
            athleteId: req.user.id,
            status: 'pending',
            position: req.body.position || null,
            jerseyNumber: req.body.stats?.jerseyNumber,
          });
        }
      }

      if (String(clubName || '').trim() && joinedYearOnCreate) {
        await syncCurrentClubCareer({
          userId: req.user.id,
          clubName,
          clubUserId: clubUser?.id || clubId || null,
          year: joinedYearOnCreate,
          position: req.body.position,
          profile,
        });
      }
    }

    if (['coach', 'trajner'].includes(req.user?.role)) {
      const clubName = req.body.club;
      const clubId = req.body.clubId;
      const clubUser = await resolveClubUser({ clubId, clubName });

      if (clubUser) {
        if (profile) {
          await profile.update({ clubId: clubUser.id });
        }

        const existing = await ClubStaff.findOne({
          where: {
            clubId: clubUser.id,
            staffId: req.user.id,
          },
        });

        const category = req.body.coachCategory;
        const staffRoleMap = {
          general_trainer: 'head_coach',
          assistant_trainer: 'assistant_coach',
          fitness_trainer: 'fitness_coach',
          goalkeeper_trainer: 'goalkeeper_coach',
          technical_trainer: 'technical_coach',
          tactical_trainer: 'tactical_coach',
          psychological_trainer: 'sports_psychologist',
          youth_trainer: 'assistant_coach',
          rehabilitation_trainer: 'physiotherapist',
        };

        if (existing) {
          if (existing.status !== 'active') {
            existing.status = 'pending';
          }
          existing.staffRole = staffRoleMap[category] || existing.staffRole || 'assistant_coach';
          await existing.save();
        } else {
          await ClubStaff.create({
            clubId: clubUser.id,
            staffId: req.user.id,
            staffRole: staffRoleMap[category] || 'assistant_coach',
            teamType: 'first_team',
            status: 'pending',
          });
        }
      }
    }

    res.status(201).json(profile);
  } catch (err) {
      console.error('Create profile error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

exports.getProfile = async (req, res) => {
  try {
    console.log('🔎 [getProfile] viewerId:', req.user?.id, 'profileId:', req.params.id);
    const userId = parseInt(req.params.id || req.user.id, 10);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(400).json({ msg: 'ID e pavlefshme' });
    }
    let profile = await Profile.findOne({ 
      where: { userId }, 
      include: [{
        model: User,
        attributes: ['id', 'firstName', 'lastName', 'email', 'role', 'dateOfBirth', 'gender', 'joncoinBalance', 'verified', 'adminVerified', 'premium', 'parentVerified', 'clubVerified', 'clubVerifiedAt']
      }]
    });

    if (!profile) {
      // OAuth / edge cases: User exists without Profile row — self-heal for owner
      const viewerId = req.user?.id != null ? Number(req.user.id) : null;
      if (viewerId != null && viewerId === userId) {
        try {
          await Profile.create({ userId }, { fields: ['userId'] });
          profile = await Profile.findOne({
            where: { userId },
            include: [{
              model: User,
              attributes: ['id', 'firstName', 'lastName', 'email', 'role', 'dateOfBirth', 'gender', 'joncoinBalance', 'verified', 'adminVerified', 'premium', 'parentVerified', 'clubVerified', 'clubVerifiedAt']
            }]
          });
        } catch (createErr) {
          console.warn('getProfile auto-create failed:', createErr?.message || createErr);
        }
      }
      if (!profile) {
        return res.status(404).json({ msg: 'Profili nuk u gjet' });
      }
    }

    // Calculate age and age group (athletes/people only — orgs get founding year)
    let user = profile.User;
    if (user && String(user.role).toLowerCase() === 'athlete') {
      try {
        const { needsParentVerification } = require('../utils/userVerification');
        const { hasActiveGuardianConsent, hasGuardianAuthorization } = require('../utils/parentalAuthorization');
        if (needsParentVerification(user) && !hasGuardianAuthorization(user, await hasActiveGuardianConsent(user.id)) && req.user?.role !== 'admin') {
          return res.status(404).json({ msg: 'Profili nuk u gjet' });
        }
      } catch {
        if (req.user?.role !== 'admin') return res.status(503).json({ msg: 'Profili nuk mund të verifikohet tani.' });
      }
    }
    if (user) {
      try {
        const { ensureClubVerifiedFromRoster, ensureVerifiedSynced, isAthleteRole } = require('../utils/userVerification');
        if (isAthleteRole(user)) {
          await ensureClubVerifiedFromRoster(user);
        } else {
          await ensureVerifiedSynced(user);
        }
        await user.reload();
      } catch (syncErr) {
        console.warn('getProfile verification sync:', syncErr?.message || syncErr);
      }
    }
    const role = user ? user.role : null;
    if (user && role === 'athlete') {
      try {
        const { needsParentVerification } = require('../utils/userVerification');
        if (needsParentVerification(user)) {
          const { hasActiveGuardianConsent, hasGuardianAuthorization } = require('../utils/parentalAuthorization');
          if (!hasGuardianAuthorization(user, await hasActiveGuardianConsent(user.id))) user.parentVerified = false;
        }
      } catch {
        user.parentVerified = false;
      }
    }
    const isOrg = isOrgProfileRole(role);
    const age = !isOrg && user && user.getAge ? user.getAge() : null;
    const ageGroup = !isOrg && user && user.getAgeGroup ? user.getAgeGroup() : null;

    const { followers: followersCount, following: followingCount } = await countFollowStats(userId);

    // Clean profile object (avoid cyclic references)
    const plainProfile = profile.get({ plain: true });
    // Remove User object to avoid cycles
    delete plainProfile.User;

    // Merge user data into profile response
    // Account email, full birth date and wallet balance are private. Only load
    // the balance for the account owner; other profile fields remain public to
    // authenticated viewers.
    const isSelf = Number(req.user?.id) === Number(userId);
    let joncoinBalance;
    if (isSelf) {
      try {
        joncoinBalance = await getCompletedLedgerBalance(userId);
      } catch (_e) {
        joncoinBalance = user ? Math.round(parseFloat(user.joncoinBalance || 0) * 100) / 100 : 0;
      }
    }

    let ligaFoundedYear = null;
    if (role === 'liga') {
      try {
        const Liga = require('../models/Liga');
        const liga = await Liga.findOne({
          where: { userId },
          attributes: ['foundedYear'],
        });
        if (liga?.foundedYear) ligaFoundedYear = liga.foundedYear;
      } catch (_e) {
        /* ignore */
      }
    }

    const response = {
      ...plainProfile,
      id: plainProfile.userId,
      firstName: user ? user.firstName : null,
      lastName: user ? user.lastName : null,
      gender: user ? user.gender : null,
      verified: (() => {
        try {
          const { effectiveVerified } = require('../utils/userVerification');
          return effectiveVerified(user);
        } catch {
          return Boolean(user?.verified);
        }
      })(),
      adminVerified: Boolean(user?.adminVerified),
      premium: Boolean(user?.premium),
      parentVerified: Boolean(user?.parentVerified),
      clubVerified: Boolean(user?.clubVerified),
      clubVerifiedAt: user?.clubVerifiedAt || null,
      needsParentVerification: (() => {
        try {
          const { needsParentVerification } = require('../utils/userVerification');
          return needsParentVerification(user);
        } catch {
          return false;
        }
      })(),
      age,
      ageGroup,
      rosterAssignments: await loadRosterAssignments(userId, role),
      role,
      foundedYear: ligaFoundedYear || plainProfile.foundedYear || null,
      followers: followersCount,
      following: followingCount,
      matches: plainProfile.matches || [],
      achievements: plainProfile.achievements || [],
      media: plainProfile.media || [],
      performanceTrend: plainProfile.performanceTrend || [],
      ...(isSelf ? {
        email: user ? user.email : null,
        dateOfBirth: user ? user.dateOfBirth : null,
        joncoinBalance,
      } : {}),
    };

    try {
      const liveMatches = await loadRecentMatchesForUser(userId, 12);
      if (liveMatches.length) {
        response.matches = liveMatches;
      }
    } catch (matchErr) {
      console.warn('getProfile recent matches:', matchErr?.message || matchErr);
    }

    try {
      response.careerHistory = await resolveCareerHistoryForProfile(
        userId,
        role,
        response.careerHistory,
        response.clubJoinedYear
      );
      response.clubJoinedYear = parseClubJoinedYear(response.clubJoinedYear);
    } catch (careerErr) {
      console.warn('getProfile career history:', careerErr?.message || careerErr);
    }

    if (isOrg) {
      response.foundingYear = getFoundingYear(response);
      response.age = null;
      response.ageGroup = null;
    }

    // Ensure Club Information UI can read from stats.* even when columns are the source of truth
    if (response.founded != null || response.stadium || response.capacity != null || response.league) {
      const statsObj =
        response.stats && typeof response.stats === 'object' && !Array.isArray(response.stats)
          ? { ...response.stats }
          : {};
      if (response.founded != null && statsObj.founded == null) statsObj.founded = response.founded;
      if (response.stadium && !statsObj.stadium) statsObj.stadium = response.stadium;
      if (response.capacity != null && statsObj.capacity == null) statsObj.capacity = response.capacity;
      if (response.league && !statsObj.league) statsObj.league = response.league;
      response.stats = statsObj;
      if (response.founded != null && !response.foundingYear) {
        response.foundingYear = response.founded;
      }
    }

    // Standardize profilePhoto path for avatar
    if (response.profilePhoto) {
      response.profilePhoto = toAbsoluteUploadsUrl(req, response.profilePhoto);
    }
    if (response.coverPhoto) {
      response.coverPhoto = toAbsoluteUploadsUrl(req, response.coverPhoto);
    }
    await enrichClubDisplayFields(req, response);
    await attachJoinedLigas(req, response, role, userId);
    await attachStadium(req, response, role);
    if (Array.isArray(response.liveVideos) && response.liveVideos.length) {
      response.liveVideos = response.liveVideos.map((item) => {
        if (!item || typeof item !== 'object') return item;
        return {
          ...item,
          url: item.url ? toAbsoluteUploadsUrl(req, item.url) : item.url,
          thumbnail: item.thumbnail ? toAbsoluteUploadsUrl(req, item.thumbnail) : item.thumbnail,
        };
      });
    }

    try {
      const { finalizeProfileResponse } = require('../utils/playerProfileCv');
      await finalizeProfileResponse(req, response, user);
    } catch (cvErr) {
      console.warn('getProfile cv finalize:', cvErr?.message || cvErr);
    }

    res.json(response);
  } catch (err) {
      console.error('Get profile error:', err);
    res.status(500).json({ msg: 'Gabim në server' });
  }
};

/**
 * Public digital CV (no auth): overview + stats only.
 * Omits email, wallet, and other private fields.
 */
exports.getPublicProfileCv = async (req, res) => {
  try {
    const userId = parseInt(req.params.id, 10);
    if (!Number.isFinite(userId) || userId <= 0) {
      return res.status(400).json({ msg: 'ID e pavlefshme' });
    }

    const profile = await Profile.findOne({
      where: { userId },
      include: [{
        model: User,
        attributes: [
          'id',
          'firstName',
          'lastName',
          'role',
          'dateOfBirth',
          'gender',
          'verified',
          'adminVerified',
          'premium',
          'parentVerified',
          'clubVerified',
          'bannedAt',
          'deletedAt',
        ],
      }],
    });

    if (!profile || !profile.User || profile.User.deletedAt || profile.User.bannedAt) {
      return res.status(404).json({ msg: 'Profili nuk u gjet' });
    }

    const user = profile.User;
    const role = user.role;
    if (role === 'athlete') {
      try {
        const { needsParentVerification } = require('../utils/userVerification');
        if (needsParentVerification(user)) {
          const { hasActiveGuardianConsent, hasGuardianAuthorization } = require('../utils/parentalAuthorization');
          if (!hasGuardianAuthorization(user, await hasActiveGuardianConsent(user.id))) {
            return res.status(404).json({ msg: 'Profili nuk u gjet' });
          }
        }
      } catch {
        return res.status(503).json({ msg: 'Profili nuk mund të verifikohet tani.' });
      }
    }
    const isOrg = isOrgProfileRole(role);
    const age = !isOrg && user.getAge ? user.getAge() : null;
    const ageGroup = !isOrg && user.getAgeGroup ? user.getAgeGroup() : null;
    const { followers: followersCount, following: followingCount } = await countFollowStats(userId);

    const plainProfile = profile.get({ plain: true });
    delete plainProfile.User;

    let ligaFoundedYear = null;
    if (role === 'liga') {
      try {
        const Liga = require('../models/Liga');
        const liga = await Liga.findOne({
          where: { userId },
          attributes: ['foundedYear'],
        });
        if (liga?.foundedYear) ligaFoundedYear = liga.foundedYear;
      } catch (_e) {
        /* ignore */
      }
    }

    const contactRaw =
      plainProfile.contact && typeof plainProfile.contact === 'object' && !Array.isArray(plainProfile.contact)
        ? plainProfile.contact
        : {};
    const contact = {
      phone: contactRaw.phone || undefined,
      website: contactRaw.website || undefined,
      email: contactRaw.email || undefined,
      instagram: contactRaw.instagram || undefined,
      twitter: contactRaw.twitter || undefined,
      facebook: contactRaw.facebook || undefined,
    };
    Object.keys(contact).forEach((k) => {
      if (contact[k] == null || contact[k] === '') delete contact[k];
    });

    const response = {
      id: plainProfile.userId,
      userId: plainProfile.userId,
      firstName: user.firstName,
      lastName: user.lastName,
      role,
      verified: (() => {
        try {
          const { effectiveVerified } = require('../utils/userVerification');
          return effectiveVerified(user);
        } catch {
          return Boolean(user.verified);
        }
      })(),
      parentVerified: Boolean(user.parentVerified),
      clubVerified: Boolean(user.clubVerified),
      premium: Boolean(user.premium),
      adminVerified: Boolean(user.adminVerified),
      gender: user.gender || null,
      age,
      ageGroup,
      rosterAssignments: await loadRosterAssignments(userId, role),
      foundedYear: ligaFoundedYear || plainProfile.foundedYear || null,
      bio: plainProfile.bio || '',
      careerHistory: plainProfile.careerHistory || '',
      club: plainProfile.club || null,
      clubId: plainProfile.clubId || null,
      clubJoinedYear: plainProfile.clubJoinedYear ?? null,
      city: plainProfile.city || null,
      country: plainProfile.country || null,
      position: plainProfile.position || null,
      profilePhoto: plainProfile.profilePhoto || null,
      coverPhoto: plainProfile.coverPhoto || null,
      stats: plainProfile.stats && typeof plainProfile.stats === 'object' ? plainProfile.stats : {},
      founded: plainProfile.founded ?? null,
      stadium: plainProfile.stadium || null,
      stadiumId: plainProfile.stadiumId ?? null,
      capacity: plainProfile.capacity ?? null,
      league: plainProfile.league || null,
      contact,
      matches: Array.isArray(plainProfile.matches) ? plainProfile.matches : [],
      achievements: Array.isArray(plainProfile.achievements) ? plainProfile.achievements : [],
      followers: followersCount,
      following: followingCount,
      cv: true,
    };

    try {
      const liveMatches = await loadRecentMatchesForUser(userId, 12);
      if (liveMatches.length) {
        response.matches = liveMatches;
      }
    } catch (matchErr) {
      console.warn('getPublicProfileCv recent matches:', matchErr?.message || matchErr);
    }

    try {
      response.careerHistory = await resolveCareerHistoryForProfile(
        userId,
        role,
        response.careerHistory,
        response.clubJoinedYear
      );
      response.clubJoinedYear = parseClubJoinedYear(response.clubJoinedYear);
    } catch (careerErr) {
      console.warn('getPublicProfileCv career history:', careerErr?.message || careerErr);
    }

    if (isOrg) {
      response.foundingYear = getFoundingYear(response);
      response.age = null;
      response.ageGroup = null;
    }

    if (response.founded != null || response.stadium || response.capacity != null || response.league) {
      const statsObj =
        response.stats && typeof response.stats === 'object' && !Array.isArray(response.stats)
          ? { ...response.stats }
          : {};
      if (response.founded != null && statsObj.founded == null) statsObj.founded = response.founded;
      if (response.stadium && !statsObj.stadium) statsObj.stadium = response.stadium;
      if (response.capacity != null && statsObj.capacity == null) statsObj.capacity = response.capacity;
      if (response.league && !statsObj.league) statsObj.league = response.league;
      response.stats = statsObj;
      if (response.founded != null && !response.foundingYear) {
        response.foundingYear = response.founded;
      }
    }

    if (response.profilePhoto) {
      response.profilePhoto = toAbsoluteUploadsUrl(req, response.profilePhoto);
    }
    if (response.coverPhoto) {
      response.coverPhoto = toAbsoluteUploadsUrl(req, response.coverPhoto);
    }
    await enrichClubDisplayFields(req, response);
    await attachJoinedLigas(req, response, role, userId);
    await attachStadium(req, response, role);

    // Public CV extras: real counters + last 5 gallery photos
    let galleryPreview = [];
    let galleryCount = 0;
    let postsCount = 0;
    let athletesCount = null;
    let staffCount = null;
    let tournamentTotals = null;

    try {
      const galleryRows = await Gallery.findAll({
        where: { userId },
        order: [['createdAt', 'DESC']],
        limit: 12,
      });
      galleryCount = await Gallery.count({ where: { userId } });
      galleryPreview = galleryRows
        .filter((g) => g.imageUrl || g.videoUrl)
        .slice(0, 5)
        .map((g) => {
          const obj = g.get({ plain: true });
          const imageUrl = obj.imageUrl ? toAbsoluteUploadsUrl(req, obj.imageUrl) : null;
          const videoUrl = obj.videoUrl ? toAbsoluteUploadsUrl(req, obj.videoUrl) : null;
          const looksVideo =
            obj.type === 'video' ||
            !!videoUrl ||
            (imageUrl && /\/video\/upload\/|\.(mp4|mov|webm|m4v)(\?|$)/i.test(imageUrl));
          const playUrl = videoUrl || (looksVideo ? imageUrl : null);
          const poster =
            (imageUrl && !looksVideo ? imageUrl : null) ||
            (playUrl && toCloudinaryVideoPosterUrl(playUrl)) ||
            null;
          return {
            id: obj.id,
            title: obj.title || null,
            type: looksVideo ? 'video' : obj.type || 'photo',
            imageUrl: looksVideo ? null : imageUrl,
            videoUrl: playUrl,
            thumbnail: poster || imageUrl,
          };
        });
    } catch (_e) {
      /* ignore gallery */
    }

    try {
      postsCount = await Post.count({ where: { userId } });
    } catch (_e) {
      postsCount = 0;
    }

    if (String(role).toLowerCase() === 'club') {
      try {
        athletesCount = await ClubMember.count({
          where: { clubId: userId, status: 'approved' },
        });
      } catch (_e) {
        athletesCount = null;
      }
      try {
        staffCount = await ClubStaff.count({
          where: { clubId: userId, status: 'active' },
        });
      } catch (_e) {
        staffCount = null;
      }
    }

    if (String(role).toLowerCase() === 'athlete') {
      try {
        const { syncAthleteApprovedMemberships } = require('../utils/ligaTournaments');
        await syncAthleteApprovedMemberships(userId);
      } catch (_syncErr) {
        /* non-fatal */
      }
      try {
        const participations = await TournamentParticipant.findAll({
          where: { userId, status: { [Op.in]: ['accepted', 'pending'] } },
          attributes: ['tournamentId', 'points', 'goalsFor'],
        });
        const squadRows = await TournamentSquadMember.findAll({
          where: { athleteUserId: userId },
          attributes: ['tournamentId'],
        });
        const tournamentIds = new Set(
          [...participations.map((row) => row.tournamentId), ...squadRows.map((row) => row.tournamentId)]
            .filter(Boolean)
        );
        tournamentTotals = {
          tournamentsPlayed: tournamentIds.size,
          points: participations.reduce((s, p) => s + (Number(p.points) || 0), 0),
          goalsFor: participations.reduce((s, p) => s + (Number(p.goalsFor) || 0), 0),
        };
      } catch (_e) {
        tournamentTotals = null;
      }
    }

    response.galleryPreview = galleryPreview;
    response.galleryCount = galleryCount;
    response.postsCount = postsCount;
    response.athletesCount = athletesCount;
    response.staffCount = staffCount;
    response.tournamentTotals = tournamentTotals;
    response.profilePath = `/profile/${userId}`;
    response.cvPath = `/cv/${userId}`;
    response.playerPath = `/players/${userId}`;

    try {
      const { finalizeProfileResponse } = require('../utils/playerProfileCv');
      await finalizeProfileResponse(req, response, user);
    } catch (cvErr) {
      console.warn('getPublicProfileCv finalize:', cvErr?.message || cvErr);
    }

    res.json(response);
  } catch (err) {
    console.error('Get public CV error:', err);
    res.status(500).json({ msg: 'Gabim në server' });
  }
};

exports.updateProfile = async (req, res) => {
  const cloudinary = require('../utils/cloudinary');
  const fs = require('fs');
  try {
    console.log('📝 UPDATE PROFILE', { userId: req.user?.id, fileFields: Object.keys(req.files || {}) });

    let nextGender = undefined;
    if (req.body.gender !== undefined) {
      const g = normalizeGenderInput(req.body.gender);
      if (g.invalid) {
        return res.status(400).json({
          msg: 'Invalid gender. Use male, female, or other (e.g. Mashkull / Femër / Other).',
          field: 'gender',
        });
      }
      nextGender = g.value;
    }
    let nextDateOfBirth = undefined;
    if (req.body.dateOfBirth !== undefined) {
      const dob = parseDateOnlyInput(req.body.dateOfBirth);
      if (dob.invalid) {
        return res.status(400).json({
          msg: 'Invalid date of birth. Use format YYYY-MM-DD.',
          field: 'dateOfBirth',
        });
      }
      nextDateOfBirth = dob.value;
    }

    // Build updateData dynamically from req.body for Profile fields
    delete req.body.verified;
    delete req.body.clubVerified;
    delete req.body.adminVerified;
    delete req.body.parentVerified;
    delete req.body.verificationStatus;

    const profileFields = [
      'bio',
      'city',
      'country',
      'club',
      'clubId',
      'clubJoinedYear',
      'clubLogo',
      'position',
      'stats',
      'careerHistory',
      'contact',
      'privacy',
      'coachAffiliation',
      'coachCategory',
      'matches',
      'achievements',
      'founded',
      'stadium',
      'stadiumId',
      'capacity',
      'league',
    ];
    let updateData = {};
    for (const key in req.body) {
      if (profileFields.includes(key)) {
        if (key === 'clubId' || key === 'stadiumId') {
          const raw = String(req.body[key] ?? '').trim();
          if (!raw) {
            updateData[key] = null;
          } else {
            const parsed = parseInt(raw, 10);
            if (!Number.isNaN(parsed) && parsed > 0) {
              updateData[key] = parsed;
            }
          }
          continue;
        }
        if (key === 'clubJoinedYear') {
          updateData.clubJoinedYear = parseClubJoinedYear(req.body.clubJoinedYear);
          continue;
        }
        if (key === 'founded' || key === 'capacity') {
          const raw = String(req.body[key] ?? '').trim();
          if (!raw) {
            updateData[key] = null;
          } else {
            const n = parseInt(raw.replace(/[^\d]/g, ''), 10);
            updateData[key] = Number.isFinite(n) ? n : null;
          }
          continue;
        }
        if (key === 'stadium' || key === 'league') {
          const raw = String(req.body[key] ?? '').trim();
          updateData[key] = raw || null;
          continue;
        }
        // Parse JSON fields if needed
        if (
          (key === 'stats' ||
            key === 'careerHistory' ||
            key === 'contact' ||
            key === 'privacy' ||
            key === 'matches' ||
            key === 'achievements') &&
          typeof req.body[key] === 'string' &&
          req.body[key].trim() !== ''
        ) {
          try {
            updateData[key] = JSON.parse(req.body[key]);
          } catch {
            // careerHistory is often plain text on the web form; keep the string
            updateData[key] = key === 'careerHistory' ? req.body[key] : undefined;
          }
        } else {
          // ENUM fields: empty string from <select> must become null (not "")
          if (
            (key === 'coachAffiliation' || key === 'coachCategory') &&
            (req.body[key] === '' || req.body[key] == null)
          ) {
            updateData[key] = null;
          } else {
            updateData[key] = req.body[key];
          }
        }
      }
    }

    // Prepare club info ↔ stats sync (final merge with existing stats happens after profile load)
    if (updateData.stats && typeof updateData.stats === 'object' && !Array.isArray(updateData.stats)) {
      if (updateData.founded === undefined && updateData.stats.founded != null) {
        const n = parseInt(String(updateData.stats.founded).replace(/[^\d]/g, ''), 10);
        if (Number.isFinite(n)) updateData.founded = n;
      }
      if (updateData.stadium === undefined && updateData.stats.stadium != null) {
        updateData.stadium = String(updateData.stats.stadium).trim() || null;
      }
      if (updateData.capacity === undefined && updateData.stats.capacity != null) {
        const n = parseInt(String(updateData.stats.capacity).replace(/[^\d]/g, ''), 10);
        if (Number.isFinite(n)) updateData.capacity = n;
      }
      if (updateData.league === undefined && updateData.stats.league != null) {
        updateData.league = String(updateData.stats.league).trim() || null;
      }
    }
    if (
      updateData.founded !== undefined ||
      updateData.stadium !== undefined ||
      updateData.capacity !== undefined ||
      updateData.league !== undefined
    ) {
      const patch = {
        ...(updateData.stats && typeof updateData.stats === 'object' && !Array.isArray(updateData.stats)
          ? updateData.stats
          : {}),
      };
      if (updateData.founded !== undefined) patch.founded = updateData.founded;
      if (updateData.stadium !== undefined) patch.stadium = updateData.stadium;
      if (updateData.capacity !== undefined) patch.capacity = updateData.capacity;
      if (updateData.league !== undefined) patch.league = updateData.league;
      updateData.stats = patch;
      updateData._mergeStats = true;
    } else if (updateData.stats) {
      updateData._mergeStats = true;
    }

    // Catalog stadium: sync denormalized name + capacity when stadiumId is set
    if (updateData.stadiumId !== undefined) {
      if (updateData.stadiumId == null) {
        // keep free-text stadium/capacity if user cleared catalog link
      } else {
        try {
          const catalog = await Stadium.findByPk(updateData.stadiumId);
          if (!catalog) {
            return res.status(400).json({ msg: 'Stadiumi i zgjedhur nuk ekziston.', field: 'stadiumId' });
          }
          updateData.stadium = catalog.name;
          if (catalog.capacity != null) updateData.capacity = catalog.capacity;
          const patch = {
            ...(updateData.stats && typeof updateData.stats === 'object' && !Array.isArray(updateData.stats)
              ? updateData.stats
              : {}),
            stadium: catalog.name,
          };
          if (catalog.capacity != null) patch.capacity = catalog.capacity;
          updateData.stats = patch;
          updateData._mergeStats = true;
        } catch (e) {
          console.warn('stadiumId resolve failed:', e.message);
        }
      }
    }

    // Allow profilePhoto update from body (URL or string)
    if (req.body.profilePhoto) {
      updateData.profilePhoto = req.body.profilePhoto;
    }
    // Allow coverPhoto update from body (URL or string)
    if (req.body.coverPhoto) {
      updateData.coverPhoto = req.body.coverPhoto;
    }

    if (req.body.youtubeChannelId !== undefined) {
      const v = String(req.body.youtubeChannelId ?? '').trim();
      if (!v) {
        updateData.youtubeChannelId = null;
      } else {
        const norm = normalizeYoutubeChannelId(v);
        if (!norm) {
          return res.status(400).json({
            msg: 'YouTube Channel ID i pavlefshëm. Duhet të fillojë me UC (~24 karaktere gjithsej) ose link youtube.com/channel/UC… ose përdor «Gjej ID nga linku».',
            field: 'youtubeChannelId',
          });
        }
        updateData.youtubeChannelId = norm;
      }
    }

    if (req.body.profileTheme !== undefined) {
      const { normalizeProfileTheme } = require('../utils/profileThemes');
      const { hasTier } = require('../utils/subscriptionAccess');
      const theme = normalizeProfileTheme(req.body.profileTheme);
      if (!theme) {
        return res.status(400).json({
          msg: 'Tema e profilit nuk është e vlefshme.',
          field: 'profileTheme',
        });
      }
      if (theme !== 'default' && !hasTier(req.user, 'pro')) {
        return res.status(403).json({
          msg: 'Temat e personalizuara kërkojnë planin Pro.',
          code: 'PLAN_REQUIRED',
          requiredTier: 'pro',
        });
      }
      updateData.profileTheme = theme;
    }

    // Handle file uploads and add to gallery (Cloudinary)
    if (req.files) {
      console.log('📷 Files received:', Object.keys(req.files));
      if (req.files.profilePhoto) {
        let profilePublicId = req.body?._cloudinaryPublicIds?.profilePhoto;
        if (req.body.profilePhoto) {
          updateData.profilePhoto = req.body.profilePhoto;
        } else {
          const file = req.files.profilePhoto[0];
          const cloudRes = await cloudinary.uploader.upload(file.path, {
            resource_type: 'image',
            folder: 'profile_photos',
            type: await require('../utils/restrictedMedia').requiresAuthenticatedDelivery(req.user?.id, 'public')
              ? 'authenticated'
              : 'upload',
          });
          // Remove local file
          fs.unlink(file.path, () => {});
          updateData.profilePhoto = cloudRes.secure_url;
          profilePublicId = cloudRes.public_id;
        }
        console.log('✅ profilePhoto set to:', updateData.profilePhoto);
        // Add profile photo to gallery
        try {
          await Gallery.create({
            userId: req.user.id,
            title: 'Profile Photo',
            description: 'Profile photo',
            imageUrl: updateData.profilePhoto,
            type: 'photo',
            ...(profilePublicId ? { publicId: profilePublicId } : {}),
          });
        } catch (galleryErr) {
          console.warn('Gallery create failed (profile photo):', galleryErr.message);
        }
      }
      if (req.files.coverPhoto) {
        let coverPublicId = req.body?._cloudinaryPublicIds?.coverPhoto;
        // Prefer Cloudinary URL from middleware
        if (req.body.coverPhoto) {
          updateData.coverPhoto = req.body.coverPhoto;
        } else {
          const file = req.files.coverPhoto[0];
          const coverRes = await cloudinary.uploader.upload(file.path, {
            resource_type: 'image',
            folder: 'cover_photos',
            type: await require('../utils/restrictedMedia').requiresAuthenticatedDelivery(req.user?.id, 'public')
              ? 'authenticated'
              : 'upload',
          });
          fs.unlink(file.path, () => {});
          updateData.coverPhoto = coverRes.secure_url;
          coverPublicId = coverRes.public_id;
        }
        console.log('✅ coverPhoto set to:', updateData.coverPhoto);
        // Add cover photo to gallery
        try {
          await Gallery.create({
            userId: req.user.id,
            title: 'Cover Photo',
            description: 'Cover photo',
            imageUrl: updateData.coverPhoto,
            type: 'photo',
            ...(coverPublicId ? { publicId: coverPublicId } : {}),
          });
        } catch (galleryErr) {
          console.warn('Gallery create failed (cover photo):', galleryErr.message);
        }
      }
    } else {
      console.log('❌ No files in request');
    }

    let profile = await Profile.findOne({ where: { userId: req.user.id } });
    const previousProfilePhoto = profile?.profilePhoto || null;
    const previousCoverPhoto = profile?.coverPhoto || null;
    const previousProfileClubId = profile?.clubId ? Number(profile.clubId) : null;
    const previousProfileClubName = String(profile?.club || '').trim();

    if (updateData.stats && typeof updateData.stats === 'object' && !Array.isArray(updateData.stats)) {
      const { validateFootballStats } = require('../utils/playerProfileCv');
      const checked = validateFootballStats(updateData.stats);
      if (!checked.ok) {
        return res.status(400).json({ msg: checked.msg, field: checked.field });
      }
      updateData.stats = checked.stats;
    }
    if (updateData.privacy !== undefined) {
      const { parsePrivacyInput } = require('../utils/profilePrivacy');
      const checked = parsePrivacyInput(updateData.privacy);
      if (!checked.ok) {
        return res.status(400).json({ msg: checked.msg, field: checked.field });
      }
      const { normalizePrivacy } = require('../utils/profilePrivacy');
      const previous = normalizePrivacy(profile?.privacy);
      updateData.privacy = { ...previous, ...(checked.privacy || {}) };
    }
    if (updateData.achievements !== undefined) {
      const { sanitizeAchievements } = require('../utils/playerProfileCv');
      updateData.achievements = sanitizeAchievements(updateData.achievements);
    }

    if (updateData._mergeStats) {
      const prevStats =
        profile?.stats && typeof profile.stats === 'object' && !Array.isArray(profile.stats)
          ? profile.stats
          : {};
      const incoming =
        updateData.stats && typeof updateData.stats === 'object' && !Array.isArray(updateData.stats)
          ? updateData.stats
          : {};
      const { stripAuthoritativeStats } = require('../utils/playerProfileCv');
      updateData.stats = { ...prevStats, ...stripAuthoritativeStats(incoming) };
      delete updateData._mergeStats;
    }

    if (!profile) {
      profile = await Profile.create({
        userId: req.user.id,
        ...updateData
      });
    } else {
      await profile.update(updateData);
    }

    // Privacy changes must also restrict the provider asset type. Hiding a
    // field in API JSON alone does not revoke a previously copied Cloudinary
    // upload URL. Existing public sports profile images remain unaffected;
    // this applies to the gallery/video collections governed by these keys.
    const effectivePrivacy = require('../utils/profilePrivacy').normalizePrivacy(profile.privacy);
    if (effectivePrivacy.gallery !== 'public' || effectivePrivacy.videos !== 'public') {
      const mediaRows = await Gallery.findAll({ where: { userId: req.user.id } });
      const { restrictCloudinaryAsset } = require('../services/cloudinaryMediaJobs');
      for (const media of mediaRows) {
        const isVideo = ['video', 'highlight'].includes(String(media.type || '').toLowerCase()) || Boolean(media.videoUrl);
        const mustRestrict = effectivePrivacy.gallery !== 'public' || (isVideo && effectivePrivacy.videos !== 'public');
        if (!mustRestrict) continue;
        const restriction = { reason: 'profile_privacy_change', userId: req.user.id, preserveExplicitPublicReferences: true, ignoreGallery: true, ignoreVideos: true };
        if (media.imageUrl) media.imageUrl = (await restrictCloudinaryAsset(media.imageUrl, restriction)).restrictedUrl;
        if (media.videoUrl) media.videoUrl = (await restrictCloudinaryAsset(media.videoUrl, restriction)).restrictedUrl;
        await media.save();
      }
    }
    if (effectivePrivacy.videos !== 'public') {
      const videoRows = await require('../models/Video').findAll({ where: { userId: req.user.id } });
      const { restrictCloudinaryAsset } = require('../services/cloudinaryMediaJobs');
      const restriction = { reason: 'profile_video_privacy_change', userId: req.user.id, preserveExplicitPublicReferences: true, ignoreGallery: true, ignoreVideos: true };
      for (const video of videoRows) {
        if (video.videoUrl) video.videoUrl = (await restrictCloudinaryAsset(video.videoUrl, restriction)).restrictedUrl;
        if (video.thumbnailUrl) video.thumbnailUrl = (await restrictCloudinaryAsset(video.thumbnailUrl, restriction)).restrictedUrl;
        await video.save();
      }
      if (Array.isArray(profile.liveVideos)) {
        profile.liveVideos = await Promise.all(profile.liveVideos.map(async (entry) => {
          if (!entry?.url) return entry;
          const result = await restrictCloudinaryAsset(entry.url, restriction);
          return { ...entry, url: result.restrictedUrl };
        }));
        await profile.save();
      }
    }

    const currentProfilePhoto = profile?.profilePhoto || null;
    const currentCoverPhoto = profile?.coverPhoto || null;
    const profilePhotoChanged =
      Boolean(currentProfilePhoto) && String(currentProfilePhoto) !== String(previousProfilePhoto || '');
    const coverPhotoChanged =
      Boolean(currentCoverPhoto) && String(currentCoverPhoto) !== String(previousCoverPhoto || '');

    if (profilePhotoChanged) {
      await Post.create({
        userId: req.user.id,
        content: 'Ndryshoi foton e profilit.',
        imageUrl: currentProfilePhoto,
      });
    }

    if (coverPhotoChanged) {
      await Post.create({
        userId: req.user.id,
        content: 'Ndryshoi foton e cover-it.',
        imageUrl: currentCoverPhoto,
      });
    }

    // Update User fields (ENUM/date validation — free-text gender used to cause 500 from Sequelize)
    const hasUserPatch =
      req.body.firstName !== undefined ||
      req.body.lastName !== undefined ||
      req.body.dateOfBirth !== undefined ||
      req.body.gender !== undefined;
    if (hasUserPatch) {
      const user = await User.findByPk(req.user.id);
      if (user) {
        const patch = {};
        if (req.body.firstName !== undefined) patch.firstName = req.body.firstName || user.firstName;
        if (req.body.lastName !== undefined) patch.lastName = req.body.lastName || user.lastName;
        if (nextGender !== undefined) patch.gender = nextGender;
        if (nextDateOfBirth !== undefined) patch.dateOfBirth = nextDateOfBirth;
        if (Object.keys(patch).length) {
          await user.update(patch);
        }
      }
    }

    // Club/org heading is the organization name, not a person's first name.
    if (isOrgProfileRole(req.user?.role) && req.body.club != null) {
      const clubName = String(req.body.club).replace(/\s+/g, ' ').trim();
      if (clubName) {
        const orgUser = await User.findByPk(req.user.id);
        if (orgUser) {
          await orgUser.update({ firstName: clubName.slice(0, 120), lastName: '' });
        }
      }
    }

    if (req.user?.role === 'athlete') {
      const clubName = req.body.club || updateData.club;
      const clubId = req.body.clubId || updateData.clubId;
      const trimmedClubName = clubName != null ? String(clubName).trim() : '';

      if (!trimmedClubName && req.body.club !== undefined) {
        updateData.clubJoinedYear = null;
        try {
          await profile.update({ clubJoinedYear: null });
        } catch (_e) {
          /* non-fatal */
        }
      }

      let resolvedClubUserId = clubId ? parseInt(clubId, 10) : null;
      if (Number.isNaN(resolvedClubUserId)) resolvedClubUserId = null;

      if (clubId || trimmedClubName) {
        try {
          const clubUser = await resolveClubUser({ clubId, clubName: trimmedClubName });

          if (clubUser) {
            resolvedClubUserId = clubUser.id;
            const existing = await ClubMember.findOne({
              where: {
                clubId: clubUser.id,
                athleteId: req.user.id,
              },
            });

            if (existing) {
              if (existing.status === 'rejected') {
                existing.status = 'pending';
                await existing.save();
              }
            } else {
              await ClubMember.create({
                clubId: clubUser.id,
                athleteId: req.user.id,
                status: 'pending',
                position: updateData.position,
                jerseyNumber: updateData?.stats?.jerseyNumber,
              });
            }
          }
        } catch (clubMemberError) {
          console.warn('Club member request error:', clubMemberError.message);
        }
      }

      const joinedYear =
        updateData.clubJoinedYear !== undefined
          ? updateData.clubJoinedYear
          : parseClubJoinedYear(req.body.clubJoinedYear) ?? profile.clubJoinedYear;

      if (trimmedClubName && joinedYear) {
        if (updateData.clubJoinedYear === undefined) {
          updateData.clubJoinedYear = joinedYear;
          try {
            await profile.update({ clubJoinedYear: joinedYear });
          } catch (_e) {
            /* non-fatal */
          }
        }
        await syncCurrentClubCareer({
          userId: req.user.id,
          clubName: trimmedClubName,
          clubUserId: resolvedClubUserId,
          year: joinedYear,
          position: updateData.position || profile.position,
          profile,
        });
        try {
          await applyCurrentClubJoinedYear(req.user.id, joinedYear, profile);
        } catch (yearErr) {
          console.warn('applyCurrentClubJoinedYear:', yearErr?.message || yearErr);
        }
      }
    }

    if (['coach', 'trajner'].includes(req.user?.role)) {
      const hasClubInput = req.body.club !== undefined || req.body.clubId !== undefined;
      if (hasClubInput) {
        try {
          const clubName = String(req.body.club ?? updateData.club ?? '').trim();
          const requestedClubId = req.body.clubId ?? updateData.clubId;
          const clubUser = (clubName || requestedClubId)
            ? await resolveClubUser({ clubId: requestedClubId, clubName })
            : null;
          const previousClub = previousProfileClubId || previousProfileClubName
            ? await resolveClubUser({ clubId: previousProfileClubId, clubName: previousProfileClubName })
            : null;
          const oldClubId = Number(previousClub?.id || previousProfileClubId) || null;
          const sameName = (left, right) => String(left || '').trim().toLocaleLowerCase() === String(right || '').trim().toLocaleLowerCase();
          const clubChanged = clubUser
            ? (oldClubId ? oldClubId !== Number(clubUser.id) : !sameName(previousProfileClubName, clubUser.firstName || clubName))
            : Boolean(oldClubId || previousProfileClubName) && (!clubName || !sameName(previousProfileClubName, clubName));

          if (clubUser) {
            const clubProfile = await Profile.findOne({ where: { userId: clubUser.id } });
            const clubPatch = { clubId: clubUser.id };
            if (clubProfile?.profilePhoto) clubPatch.clubLogo = clubProfile.profilePhoto;
            if (!clubName && clubProfile?.club) clubPatch.club = clubProfile.club;
            await profile.update(clubPatch);
          } else if (clubChanged) {
            await profile.update({ clubId: null, clubLogo: null });
          }

          const normalizeCoachCategory = (value) => {
            const raw = String(value || '').toLowerCase();
            const map = {
              general_trainer: 'general_trainer', assistant_trainer: 'assistant_trainer',
              fitness_trainer: 'fitness_trainer', goalkeeper_trainer: 'goalkeeper_trainer',
              technical_trainer: 'technical_trainer', tactical_trainer: 'tactical_trainer',
              psychological_trainer: 'psychological_trainer', youth_trainer: 'youth_trainer',
              rehabilitation_trainer: 'rehabilitation_trainer',
              trajner_i_pergjithshem: 'general_trainer', trajner_i_përgjithshëm: 'general_trainer',
              trajner_ndihmes: 'assistant_trainer', trajner_ndihmës: 'assistant_trainer',
              trajner_fizik: 'fitness_trainer', trajner_i_portiereve: 'goalkeeper_trainer',
              trajner_i_portierëve: 'goalkeeper_trainer', trajner_teknik: 'technical_trainer',
              trajner_taktik: 'tactical_trainer', trajner_psikologjik: 'psychological_trainer',
              trajner_i_te_rinjve: 'youth_trainer', trajner_i_të_rinjve: 'youth_trainer',
              trajner_rehabilitimi: 'rehabilitation_trainer',
            };
            return map[raw] || value;
          };
          const category = normalizeCoachCategory(req.body.coachCategory || updateData.coachCategory);
          const staffRoleMap = {
            general_trainer: 'head_coach', assistant_trainer: 'assistant_coach',
            fitness_trainer: 'fitness_coach', goalkeeper_trainer: 'goalkeeper_coach',
            technical_trainer: 'technical_coach', tactical_trainer: 'tactical_coach',
            psychological_trainer: 'sports_psychologist', youth_trainer: 'assistant_coach',
            rehabilitation_trainer: 'physiotherapist',
          };
          const assignedStaffRole = staffRoleMap[category] || 'assistant_coach';

          if (clubChanged) {
            const previousAssignments = await ClubStaff.findAll({ where: { staffId: req.user.id } });
            for (const assignment of previousAssignments) {
              if (
                Number(assignment.clubId) !== Number(clubUser?.id) &&
                ['active', 'pending'].includes(assignment.status)
              ) {
                assignment.status = 'inactive';
                if (!assignment.leftAt) assignment.leftAt = new Date();
                await assignment.save();
              }
            }
          }

          if (clubUser) {
            const existing = await ClubStaff.findOne({ where: { clubId: clubUser.id, staffId: req.user.id } });
            if (existing) {
              existing.staffRole = assignedStaffRole;
              existing.teamType = existing.teamType || 'first_team';
              if (clubChanged) {
                existing.status = 'pending';
                existing.leftAt = null;
              }
              await existing.save();
            } else if (clubChanged) {
              await ClubStaff.create({
                clubId: clubUser.id,
                staffId: req.user.id,
                staffRole: assignedStaffRole,
                teamType: 'first_team',
                status: 'pending',
              });
            }
          }
        } catch (clubStaffError) {
          console.warn('Club staff request error:', clubStaffError.message);
        }
      }
    }

    const response = profile.get ? profile.get({ plain: true }) : profile;
    if (!response.role && req.user?.role) response.role = req.user.role;
    if (response.profilePhoto) {
      response.profilePhoto = toAbsoluteUploadsUrl(req, response.profilePhoto);
    }
    if (response.coverPhoto) {
      response.coverPhoto = toAbsoluteUploadsUrl(req, response.coverPhoto);
    }
    await enrichClubDisplayFields(req, response);
    await attachJoinedLigas(req, response, req.user.role, req.user.id);
    await attachStadium(req, response, req.user.role);
    res.json(response);
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

exports.getAllProfiles = async (req, res) => {
  try {
    const { role, search, random, limit } = req.query;
    const normalizedRole = role ? String(role).toLowerCase() : null;
    const filterRoleInJs = (itemRole) => {
      const r = String(itemRole || '').toLowerCase();
      if (!normalizedRole) return true;
      if (normalizedRole === 'club') return r === 'club';
      if (normalizedRole === 'coach') return ['coach', 'trajner'].includes(r);
      return r === normalizedRole;
    };

    // Exclude current user
    const excludeUserId = req.user?.id;

    // Build include for User model
    const userInclude = {
      model: User,
      attributes: ['id', 'firstName', 'lastName', 'email', 'role', 'verified', 'dateOfBirth', 'parentVerified'],
      where: role && !['club', 'coach'].includes(normalizedRole) ? { role } : {},
      required: true,
    };

    let profiles = [];
    try {
      profiles = await Profile.findAll({
        include: [userInclude],
        order: [['createdAt', 'DESC']]
      });
    } catch (includeError) {
      console.warn('Get all profiles include error, falling back:', includeError.message);
      const baseProfiles = await Profile.findAll({ order: [['createdAt', 'DESC']] });
      const userIds = baseProfiles.map(p => p.userId).filter(Boolean);
      const users = await User.findAll({
        where: { id: userIds },
        attributes: userInclude.attributes,
      });
      const userMap = new Map(users.map(u => [u.id, u]));
      profiles = baseProfiles
        .map(p => {
          p.User = userMap.get(p.userId);
          return p;
        })
        .filter(p => p.User);
    }

    if (String(req.user?.role || '').toLowerCase() !== 'admin') {
      const { needsParentVerification } = require('../utils/userVerification');
      const { Op } = require('sequelize');
      const minorProfiles = profiles.filter((profile) => profile?.User && needsParentVerification(profile.User));
      if (minorProfiles.length) {
        const GuardianConsent = require('../models/GuardianConsent');
        const consentRows = await GuardianConsent.findAll({
          where: {
            minorUserId: minorProfiles.map((profile) => profile.User.id),
            verifiedAt: { [Op.ne]: null },
            revokedAt: null,
          },
          attributes: ['minorUserId'],
        });
        const approvedIds = new Set(consentRows.map((consent) => Number(consent.minorUserId)));
        profiles = profiles.filter((profile) => {
          if (!profile?.User || !needsParentVerification(profile.User)) return true;
          const { hasGuardianAuthorization } = require('../utils/parentalAuthorization');
          return hasGuardianAuthorization(profile.User, approvedIds.has(Number(profile.User.id)));
        });
      }
    }


    // Merge user data into each profile dhe standardizo path-in e profilePhoto
    const { normalizePrivacy, applyProfilePrivacy, canView } = require('../utils/profilePrivacy');
    const viewerId = Number(req.user?.id);
    const followed = viewerId ? await Follow.findAll({ where: { followerId: viewerId, status: 'accepted' }, attributes: ['followingId'] }) : [];
    const followedIds = new Set(followed.map(row => Number(row.followingId)));
    let profilesWithUserData = profiles
      .filter(profile => profile && profile.User)
      .filter(profile => !String(profile.User.email || '').includes('@footballpro-smoke.invalid'))
      .map(profile => {
      const profileData = profile.toJSON();
      delete profileData.User;
      const privacy = normalizePrivacy(profileData.privacy);
      const viewer = { isOwner: viewerId === Number(profile.userId), isFollower: followedIds.has(Number(profile.userId)) };
      const birthDateVisible = canView(privacy.dateOfBirth, viewer);
      const obj = {
        ...profileData,
        id: profile.userId,
        firstName: profile.User.firstName,
        lastName: profile.User.lastName,
        role: profile.User.role,
        verified: profile.User.verified,
        age: birthDateVisible && typeof profile.User.getAge === 'function'
          ? profile.User.getAge()
          : null,
      };
      // Standardizo path-in e profilePhoto si në getProfile
      let photo = obj.profilePhoto;
      if (!photo && profile.profilePhoto) photo = profile.profilePhoto;
      if (photo) {
        obj.profilePhoto = toAbsoluteUploadsUrl(req, photo);
      } else {
        obj.profilePhoto = null;
      }
      if (obj.clubLogo) {
        obj.clubLogo = toAbsoluteUploadsUrl(req, obj.clubLogo);
      }
      return applyProfilePrivacy(obj, viewer, privacy);
    });

    if (role) {
      profilesWithUserData = profilesWithUserData.filter(p => filterRoleInJs(p.role));
    }

    // Exclude current user
    if (excludeUserId) {
      profilesWithUserData = profilesWithUserData.filter(p => p.id !== excludeUserId);
    }

    // Apply search filter if provided
    if (search) {
      const searchLower = String(search).toLowerCase();
      const safeLower = (value) => (typeof value === 'string' ? value.toLowerCase() : String(value || '').toLowerCase());
      profilesWithUserData = profilesWithUserData.filter(p =>
        safeLower(`${p.firstName} ${p.lastName}`).includes(searchLower) ||
        safeLower(p.club).includes(searchLower) ||
        safeLower(p.position).includes(searchLower) ||
        safeLower(p.city).includes(searchLower)
      );
    }

    // Randomize and limit if requested
    if (random === 'true') {
      // Shuffle array
      for (let i = profilesWithUserData.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [profilesWithUserData[i], profilesWithUserData[j]] = [profilesWithUserData[j], profilesWithUserData[i]];
      }
    }
    if (limit) {
      profilesWithUserData = profilesWithUserData.slice(0, parseInt(limit));
    }

    res.json(profilesWithUserData);
  } catch (err) {
    console.error('Get all profiles error:', err);
    res.status(500).json({ msg: 'Gabim në server' });
  }
};

exports.registerPushToken = async (req, res) => {
  const { token, type, deviceId } = req.body || {};
  try {
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ msg: 'Përdoruesi nuk u gjet' });
    const { registerDevice } = require('../services/notifications/service');
    const result = await registerDevice({
      userId: req.user.id,
      platform: type === 'web' ? 'web' : 'mobile',
      token,
      deviceId: deviceId || null,
    });
    if (result?.error === 'invalid_token') {
      return res.status(400).json({ msg: result.msg || 'Push token i pavlefshëm' });
    }
    res.json({ msg: result?.cleared ? 'Push token cleared' : 'Push token registered' });
  } catch (err) {
    console.error('registerPushToken', err);
    res.status(500).json({ msg: 'Gabim në server' });
  }
};

exports.clearPushToken = async (req, res) => {
  req.body = {
    ...(req.body || {}),
    token: null,
    type: req.body?.type || req.query?.type || 'mobile',
    deviceId: req.body?.deviceId || req.query?.deviceId || null,
  };
  return exports.registerPushToken(req, res);
};

// Follow a user
exports.followUser = async (req, res) => {
  try {
    const followerId = parseInt(req.user.id, 10);
    const followingId = parseInt(req.params.userId, 10);

    if (followerId === followingId) {
      return res.status(400).json({ msg: 'Nuk mund ta ndiqni veten' });
    }

    const userToFollow = await User.findByPk(followingId);
    if (!userToFollow || userToFollow.deletedAt) {
      return res.status(404).json({ msg: 'Përdoruesi nuk u gjet' });
    }

    const existingFollow = await Follow.findOne({
      where: { followerId, followingId },
    });

    let acceptedExisting = false;
    if (existingFollow) {
      if (existingFollow.status !== 'accepted') {
        acceptedExisting = true;
        existingFollow.status = 'accepted';
        await existingFollow.save();
      } else {
        return res.status(400).json({ msg: 'Tashmë po e ndiqni këtë përdorues' });
      }
    } else {
      await Follow.create({
        followerId,
        followingId,
        status: 'accepted',
      });
    }

    const { notifyFollow } = require('./notifications');
    await notifyFollow(followingId, followerId, { accepted: acceptedExisting });

    const [targetStats, viewerStats] = await Promise.all([
      countFollowStats(followingId),
      countFollowStats(followerId),
    ]);

    res.status(201).json({
      msg: 'Successfully followed user',
      followers: targetStats.followers,
      following: targetStats.following,
      myFollowers: viewerStats.followers,
      myFollowing: viewerStats.following,
    });
  } catch (err) {
    console.error('Follow user error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

// Unfollow a user
exports.unfollowUser = async (req, res) => {
  try {
    const followerId = parseInt(req.user.id, 10);
    const followingId = parseInt(req.params.userId, 10);

    const follow = await Follow.findOne({
      where: { followerId, followingId },
    });

    if (!follow) {
      return res.status(404).json({ msg: 'Nuk po e ndiqni këtë përdorues' });
    }

    await follow.destroy();

    const [targetStats, viewerStats] = await Promise.all([
      countFollowStats(followingId),
      countFollowStats(followerId),
    ]);

    res.json({
      msg: 'Ndjekja u hoq me sukses',
      followers: targetStats.followers,
      following: targetStats.following,
      myFollowers: viewerStats.followers,
      myFollowing: viewerStats.following,
    });
  } catch (err) {
    console.error('Unfollow user error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

// Get followers of a user
exports.getFollowers = async (req, res) => {
  try {
    const userId = parseInt(req.params.userId, 10);

    const followers = await Follow.findAll({
      where: {
        followingId: userId,
        status: 'accepted',
      },
      include: [{
        model: User,
        as: 'follower',
        attributes: ['id', 'firstName', 'lastName', 'verified'],
        required: true,
        where: { deletedAt: null },
        include: [{
          model: Profile,
          attributes: ['profilePhoto', 'bio', 'city', 'country'],
        }],
      }],
    });

    const valid = followers.filter((f) => f.follower !== null);
    const payload = valid.map((f) => {
      const j = typeof f.toJSON === 'function' ? f.toJSON() : f;
      if (j.follower?.Profile?.profilePhoto) {
        j.follower.Profile.profilePhoto = toAbsoluteUploadsUrl(req, j.follower.Profile.profilePhoto);
      }
      return j;
    });
    res.json(payload);
  } catch (err) {
    console.error('Get followers error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

// Get following of a user
exports.getFollowing = async (req, res) => {
  try {
    const userId = parseInt(req.params.userId, 10);

    const following = await Follow.findAll({
      where: {
        followerId: userId,
        status: 'accepted',
      },
      include: [{
        model: User,
        as: 'following',
        attributes: ['id', 'firstName', 'lastName', 'role', 'verified'],
        required: true,
        where: { deletedAt: null },
        include: [{
          model: Profile,
          attributes: ['profilePhoto', 'bio', 'position', 'club', 'city', 'country'],
        }],
      }],
    });

    const valid = following.filter((f) => f.following !== null);
    const payload = valid.map((f) => {
      const j = typeof f.toJSON === 'function' ? f.toJSON() : f;
      if (j.following?.Profile?.profilePhoto) {
        j.following.Profile.profilePhoto = toAbsoluteUploadsUrl(req, j.following.Profile.profilePhoto);
      }
      return j;
    });
    res.json(payload);
  } catch (err) {
    console.error('Get following error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

function sortTournamentStandingRows(rows) {
  return [...rows].sort((a, b) => {
    const pa = a.points ?? 0;
    const pb = b.points ?? 0;
    if (pb !== pa) return pb - pa;
    const gda = (a.goalsFor ?? 0) - (a.goalsAgainst ?? 0);
    const gdb = (b.goalsFor ?? 0) - (b.goalsAgainst ?? 0);
    if (gdb !== gda) return gdb - gda;
    const gfa = a.goalsFor ?? 0;
    const gfb = b.goalsFor ?? 0;
    if (gfb !== gfa) return gfb - gfa;
    return (b.wins ?? 0) - (a.wins ?? 0);
  });
}

exports.getUserTournamentSummary = async (req, res) => {
  try {
    const userId = parseInt(req.params.userId, 10);
    if (!Number.isFinite(userId)) {
      return res.status(400).json({ msg: 'ID e përdoruesit është e pavlefshme' });
    }

    // Backfill: approved club category → liga/club tournament participation
    try {
      const { syncAthleteApprovedMemberships } = require('../utils/ligaTournaments');
      await syncAthleteApprovedMemberships(userId);
    } catch (syncErr) {
      console.warn('syncAthleteApprovedMemberships:', syncErr && syncErr.message);
    }

    const participations = await TournamentParticipant.findAll({
      where: {
        userId,
        status: { [Op.in]: ['accepted', 'pending'] },
      },
      order: [['updatedAt', 'DESC']],
    });

    const squadRows = await TournamentSquadMember.findAll({
      where: { athleteUserId: userId },
      order: [['updatedAt', 'DESC']],
    });

    const targetAthlete = await User.findByPk(userId, { attributes: ['id', 'role', 'dateOfBirth', 'parentVerified'] });
    let clubReportedRows = [];
    if (String(targetAthlete?.role || '').toLowerCase() === 'athlete') {
      const { hasActiveGuardianConsent, hasGuardianAuthorization } = require('../utils/parentalAuthorization');
      const canExposeClubReportedStats = hasGuardianAuthorization(
        targetAthlete,
        await hasActiveGuardianConsent(targetAthlete.id)
      );
      if (canExposeClubReportedStats) {
        clubReportedRows = await TournamentClubPlayerStat.findAll({
          where: { athleteUserId: userId },
          include: [{ model: require('../models/TournamentClubEntry'), as: 'entry', attributes: ['id', 'tournamentId', 'clubUserId'], required: true }],
        });
      }
    }

    if (!participations.length && !squadRows.length && !clubReportedRows.length) {
      return res.json({
        userId,
        tournaments: [],
        totals: {
          points: 0,
          pointsPossible: 0,
          goalsFor: 0,
          scorerGoals: 0,
          scorerAssists: 0,
          tournamentsPlayed: 0,
          matchesPlayed: 0,
        },
      });
    }

    const tournamentIds = [
      ...new Set([
        ...participations.map((p) => p.tournamentId),
        ...squadRows.map((s) => s.tournamentId),
        ...clubReportedRows.map((row) => row.entry?.tournamentId),
      ].filter(Boolean)),
    ];
    const tournamentRows = await Tournament.findAll({ where: { id: tournamentIds } });
    const tournamentById = Object.fromEntries(tournamentRows.map((t) => [t.id, t]));

    const scorerRows = await MatchScorer.findAll({
      attributes: [
        [col('Match.tournamentId'), 'tournamentId'],
        [fn('SUM', col('MatchScorer.goals')), 'scorerGoals'],
      ],
      include: [{ model: Match, attributes: [], required: true, where: { tournamentId: { [Op.in]: tournamentIds } } }],
      where: { userId },
      group: [col('Match.tournamentId')],
      raw: true,
    });
    const scorerGoalsByTournament = {};
    for (const row of scorerRows) {
      scorerGoalsByTournament[row.tournamentId] = Number(row.scorerGoals) || 0;
    }

    const assistRows = await MatchScorer.findAll({
      attributes: [
        [col('Match.tournamentId'), 'tournamentId'],
        [fn('COUNT', col('MatchScorer.id')), 'scorerAssists'],
      ],
      include: [{ model: Match, attributes: [], required: true, where: { tournamentId: { [Op.in]: tournamentIds } } }],
      where: { assistUserId: userId },
      group: [col('Match.tournamentId')],
      raw: true,
    });
    const assistsByTournament = {};
    for (const row of assistRows) {
      assistsByTournament[row.tournamentId] = Number(row.scorerAssists) || 0;
    }
    const clubReportedByTournament = {};
    for (const row of clubReportedRows) {
      const tournamentId = Number(row.entry?.tournamentId);
      if (!tournamentId) continue;
      if (!clubReportedByTournament[tournamentId]) clubReportedByTournament[tournamentId] = { goals: 0, assists: 0 };
      clubReportedByTournament[tournamentId].goals += Number(row.goals) || 0;
      clubReportedByTournament[tournamentId].assists += Number(row.assists) || 0;
    }

    const allParticipants = await TournamentParticipant.findAll({
      where: { tournamentId: tournamentIds, status: 'accepted' },
    });
    const participantsByTournament = {};
    for (const p of allParticipants) {
      if (!participantsByTournament[p.tournamentId]) participantsByTournament[p.tournamentId] = [];
      participantsByTournament[p.tournamentId].push(p);
    }

    const tournaments = [];
    const seenTournamentIds = new Set();

    for (const p of participations) {
      const t = tournamentById[p.tournamentId];
      if (!t) continue;
      seenTournamentIds.add(t.id);

      const tableRows = sortTournamentStandingRows(
        (participantsByTournament[p.tournamentId] || []).map((ap) => {
          const gf = Number(ap.goalsFor) || 0;
          const ga = Number(ap.goalsAgainst) || 0;
          return {
            userId: ap.userId,
            points: Number(ap.points) || 0,
            wins: Number(ap.wins) || 0,
            draws: Number(ap.draws) || 0,
            losses: Number(ap.losses) || 0,
            goalsFor: gf,
            goalsAgainst: ga,
            goalDifference: gf - ga,
          };
        })
      );
      const rankIdx = tableRows.findIndex((r) => Number(r.userId) === userId);
      const myRow = tableRows[rankIdx] || {
        points: Number(p.points) || 0,
        wins: Number(p.wins) || 0,
        draws: Number(p.draws) || 0,
        losses: Number(p.losses) || 0,
        goalsFor: Number(p.goalsFor) || 0,
        goalsAgainst: Number(p.goalsAgainst) || 0,
        goalDifference: (Number(p.goalsFor) || 0) - (Number(p.goalsAgainst) || 0),
      };

      tournaments.push({
        tournamentId: t.id,
        tournamentName: t.name,
        tournamentDescription: t.description || null,
        tournamentSeason: t.season || null,
        tournamentType: t.type,
        tournamentStatus: t.status,
        tournamentCategory: t.category || 'open',
        participantStatus: p.status,
        viaSquad: false,
        clubUserId: null,
        rank: rankIdx >= 0 ? rankIdx + 1 : null,
        points: myRow.points,
        wins: myRow.wins,
        draws: myRow.draws,
        losses: myRow.losses,
        goalsFor: myRow.goalsFor,
        goalsAgainst: myRow.goalsAgainst,
        goalDifference: myRow.goalDifference,
        scorerGoals: Math.max(scorerGoalsByTournament[t.id] ?? 0, clubReportedByTournament[t.id]?.goals ?? 0),
        scorerAssists: Math.max(assistsByTournament[t.id] ?? 0, clubReportedByTournament[t.id]?.assists ?? 0),
        clubReportedGoals: clubReportedByTournament[t.id]?.goals ?? 0,
        clubReportedAssists: clubReportedByTournament[t.id]?.assists ?? 0,
        played: (myRow.wins || 0) + (myRow.draws || 0) + (myRow.losses || 0),
        pointsPossible:
          ((myRow.wins || 0) + (myRow.draws || 0) + (myRow.losses || 0)) * 3,
      });
    }

    for (const s of squadRows) {
      const t = tournamentById[s.tournamentId];
      if (!t) continue;

      // Points / team goals / rank = club's row on the tournament table (not the athlete).
      const tableRows = sortTournamentStandingRows(
        (participantsByTournament[s.tournamentId] || []).map((ap) => {
          const gf = Number(ap.goalsFor) || 0;
          const ga = Number(ap.goalsAgainst) || 0;
          return {
            userId: ap.userId,
            points: Number(ap.points) || 0,
            wins: Number(ap.wins) || 0,
            draws: Number(ap.draws) || 0,
            losses: Number(ap.losses) || 0,
            goalsFor: gf,
            goalsAgainst: ga,
            goalDifference: gf - ga,
          };
        })
      );
      const rankIdx = tableRows.findIndex((r) => Number(r.userId) === Number(s.clubUserId));
      const clubRow = tableRows[rankIdx] || {
        points: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDifference: 0,
      };
      const played = (clubRow.wins || 0) + (clubRow.draws || 0) + (clubRow.losses || 0);
      const clubStanding = {
        viaSquad: true,
        clubUserId: s.clubUserId,
        rank: rankIdx >= 0 ? rankIdx + 1 : null,
        points: clubRow.points,
        wins: clubRow.wins,
        draws: clubRow.draws,
        losses: clubRow.losses,
        goalsFor: clubRow.goalsFor,
        goalsAgainst: clubRow.goalsAgainst,
        goalDifference: clubRow.goalDifference,
        played,
        pointsPossible: played * 3,
      };

      if (seenTournamentIds.has(s.tournamentId)) {
        // Athlete may already be listed as a participant with empty table stats — use club standings.
        const idx = tournaments.findIndex((row) => row.tournamentId === s.tournamentId);
        if (idx >= 0) {
          tournaments[idx] = {
            ...tournaments[idx],
            ...clubStanding,
            scorerGoals: Math.max(tournaments[idx].scorerGoals || 0, clubReportedByTournament[s.tournamentId]?.goals || 0),
            scorerAssists: Math.max(tournaments[idx].scorerAssists || 0, clubReportedByTournament[s.tournamentId]?.assists || 0),
          };
        }
        continue;
      }

      seenTournamentIds.add(t.id);
      tournaments.push({
        tournamentId: t.id,
        tournamentName: t.name,
        tournamentDescription: t.description || null,
        tournamentSeason: t.season || null,
        tournamentType: t.type,
        tournamentStatus: t.status,
        tournamentCategory: t.category || 'open',
        participantStatus: 'accepted',
        ...clubStanding,
        scorerGoals: Math.max(scorerGoalsByTournament[t.id] ?? 0, clubReportedByTournament[t.id]?.goals ?? 0),
        scorerAssists: Math.max(assistsByTournament[t.id] ?? 0, clubReportedByTournament[t.id]?.assists ?? 0),
        clubReportedGoals: clubReportedByTournament[t.id]?.goals ?? 0,
        clubReportedAssists: clubReportedByTournament[t.id]?.assists ?? 0,
      });
    }

    for (const [tournamentIdKey, stats] of Object.entries(clubReportedByTournament)) {
      const tournamentId = Number(tournamentIdKey);
      if (seenTournamentIds.has(tournamentId)) {
        const idx = tournaments.findIndex((row) => Number(row.tournamentId) === tournamentId);
        if (idx >= 0) {
          tournaments[idx].scorerGoals = Math.max(tournaments[idx].scorerGoals || 0, stats.goals);
          tournaments[idx].scorerAssists = Math.max(tournaments[idx].scorerAssists || 0, stats.assists);
          tournaments[idx].clubReportedGoals = stats.goals;
          tournaments[idx].clubReportedAssists = stats.assists;
        }
        continue;
      }
      const t = tournamentById[tournamentId];
      if (!t) continue;
      seenTournamentIds.add(tournamentId);
      tournaments.push({
        tournamentId: t.id,
        tournamentName: t.name,
        tournamentDescription: t.description || null,
        tournamentSeason: t.season || null,
        tournamentType: t.type,
        tournamentStatus: t.status,
        tournamentCategory: t.category || 'open',
        participantStatus: 'accepted',
        viaSquad: false,
        viaClubReport: true,
        clubUserId: clubReportedRows.find((row) => Number(row.entry?.tournamentId) === tournamentId)?.entry?.clubUserId || null,
        rank: null,
        points: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDifference: 0,
        scorerGoals: Math.max(scorerGoalsByTournament[tournamentId] || 0, stats.goals),
        scorerAssists: Math.max(assistsByTournament[tournamentId] || 0, stats.assists),
        clubReportedGoals: stats.goals,
        clubReportedAssists: stats.assists,
        played: 0,
        pointsPossible: 0,
      });
    }

    const pointsEarned = tournaments.reduce((sum, row) => sum + (row.points || 0), 0);
    const pointsPossible = tournaments.reduce((sum, row) => sum + (row.pointsPossible || 0), 0);

    res.json({
      userId,
      tournaments,
      totals: {
        points: pointsEarned,
        pointsPossible,
        goalsFor: tournaments.reduce((sum, row) => sum + (row.goalsFor || 0), 0),
        scorerGoals: tournaments.reduce((sum, row) => sum + (row.scorerGoals || 0), 0),
        scorerAssists: tournaments.reduce((sum, row) => sum + (row.scorerAssists || 0), 0),
        tournamentsPlayed: tournaments.length,
        matchesPlayed: tournaments.reduce((sum, row) => sum + (row.played || 0), 0),
      },
    });
  } catch (err) {
    console.error('getUserTournamentSummary:', err);
    res.status(500).json({ msg: 'Gabim në server' });
  }
};

// Check if current user is following another user
exports.checkFollowStatus = async (req, res) => {
  try {
    const followerId = parseInt(req.user.id, 10);
    const followingId = parseInt(req.params.userId, 10);

    const follow = await Follow.findOne({
      where: {
        followerId,
        followingId,
        status: 'accepted',
      },
    });

    const reverseFollow = await Follow.findOne({
      where: {
        followerId: followingId,
        followingId: followerId,
        status: 'accepted',
      },
    });

    res.json({
      isFollowing: !!follow,
      isFollowedBy: !!reverseFollow,
    });
  } catch (err) {
    console.error('Check follow status error:', err);
    res.status(500).json({ msg: 'Gabim në server', error: err.message });
  }
};

/**
 * Public landing showcase — real athlete profiles (no auth).
 * Prefer players with photos; safe public fields only.
 */
exports.getLandingShowcase = async (req, res) => {
  try {
    const limitRaw = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 12) : 8;

    const userInclude = {
      model: User,
      attributes: [
        'id',
        'firstName',
        'lastName',
        'role',
        'verified',
        'parentVerified',
        'dateOfBirth',
        'bannedAt',
        'deletedAt',
        'email',
      ],
      where: {
        role: 'athlete',
        deletedAt: null,
        bannedAt: null,
      },
      required: true,
    };

    let rows = [];
    try {
      rows = await Profile.findAll({
        include: [userInclude],
        order: [['updatedAt', 'DESC']],
        limit: 60,
      });
    } catch (includeErr) {
      console.warn('Landing showcase include error:', includeErr.message);
      const athletes = await User.findAll({
        where: { role: 'athlete', deletedAt: null, bannedAt: null },
        attributes: userInclude.attributes,
        limit: 60,
        order: [['id', 'DESC']],
      });
      const ids = athletes.map((u) => u.id);
      const profiles = await Profile.findAll({ where: { userId: { [Op.in]: ids } } });
      const map = new Map(profiles.map((p) => [p.userId, p]));
      rows = athletes
        .map((u) => {
          const p = map.get(u.id);
          if (!p) return null;
          p.User = u;
          return p;
        })
        .filter(Boolean);
    }

    const { needsParentVerification } = require('../utils/userVerification');
    const minorRows = rows.filter((profile) => profile?.User && needsParentVerification(profile.User));
    if (minorRows.length) {
      const GuardianConsent = require('../models/GuardianConsent');
      const consentRows = await GuardianConsent.findAll({
        where: {
          minorUserId: minorRows.map((profile) => profile.User.id),
          verifiedAt: { [Op.ne]: null },
          revokedAt: null,
        },
        attributes: ['minorUserId'],
      });
      const consentIds = new Set(consentRows.map((consent) => Number(consent.minorUserId)));
      const { hasGuardianAuthorization } = require('../utils/parentalAuthorization');
      rows = rows.filter((profile) => !profile?.User || !needsParentVerification(profile.User) ||
        hasGuardianAuthorization(profile.User, consentIds.has(Number(profile.User.id))));
    }

    const mapped = rows
      .filter((profile) => profile?.User)
      .filter((profile) => !String(profile.User.email || '').includes('@footballpro-smoke.invalid'))
      .map((profile) => {
        const user = profile.User;
        const age = typeof user.getAge === 'function' ? user.getAge() : null;
        let photo = profile.profilePhoto || null;
        if (photo) photo = toAbsoluteUploadsUrl(req, photo);
        return {
          id: user.id,
          firstName: user.firstName,
          lastName: user.lastName,
          verified: Boolean(user.verified),
          position: profile.position || null,
          club: profile.club || null,
            city: profile.city || null,
          country: profile.country || null,
          age,
          profilePhoto: photo,
          hasPhoto: Boolean(photo),
        };
      });

    const withPhoto = mapped.filter((p) => p.hasPhoto);
    const withoutPhoto = mapped.filter((p) => !p.hasPhoto);
    const selected = [...withPhoto, ...withoutPhoto].slice(0, limit).map(({ hasPhoto, ...rest }) => rest);

    res.json({ players: selected, count: selected.length });
  } catch (err) {
    console.error('Landing showcase error:', err);
    res.status(500).json({ msg: 'Gabim në server' });
  }
};
