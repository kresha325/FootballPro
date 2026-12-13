import { useLocale } from '../context/LocaleContext';
import React, { useCallback, useEffect, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from '../theme/nativeComponents';
import {
  extractErrorMessage,
  generateTournamentBracketRequest,
  acceptTournamentParticipantRequest,
  rejectTournamentParticipantRequest,
  joinTournamentRequest,
  leaveTournamentRequest,
  startTournamentRequest,
  tournamentBracketRequest,
  tournamentByIdRequest,
  tournamentMatchDetailRequest,
  tournamentMatchesRequest,
  tournamentStandingsRequest,
  tournamentStatsRequest,
  updateTournamentMatchScoreRequest,
  saveTournamentMatchPlayerStatsRequest,
  scheduleTournamentMatchRequest,
  createTournamentMatchRequest,
  deleteTournamentMatchRequest,
  tournamentClubEntriesRequest,
  claimTournamentClubEntryRequest,
  saveTournamentClubPlayerStatsRequest,
} from '../api/client';
import TournamentBracketView from '../components/TournamentBracketView';
import UserAvatar, { resolveUserPhotoUri } from '../components/UserAvatar';
import { useAuth } from '../context/AuthContext';
import { openUserProfile } from '../utils/openUserProfile';
import { groupMatchesByRound, knockoutRoundLabel, roundsFromBracketApi } from '../utils/tournamentBracket';
import { formatTournamentTitle } from '../utils/footballSeason';
import { resolveParticipantUserId } from '../utils/tournamentParticipants';
import { createAthleteIdentityKey } from '../utils/athleteIdentity';

function participantLabel(p, participantType) {
  const club = p?.Profile?.club;
  const name = [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim();
  const uid = resolveParticipantUserId(p);
  const tag = uid ? `#${uid}` : '';
  if (participantType === 'club') return name || club || (tag ? `Club ${tag}` : 'Club');
  if (club && name) return `${name} (${club})`;
  return name || (tag ? `User ${tag}` : 'User');
}

function athleteId(p) {
  return resolveParticipantUserId(p) || p?.id || p?.userId || null;
}

function athleteLabel(p) {
  const name = [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim();
  const id = athleteId(p);
  return name || (id ? `Lojtari #${id}` : 'Lojtari');
}

/** Squad athletes for home/away club in this tournament; individual falls back to the participant. */
function squadMembersForSide(participants, clubOrUserId) {
  if (clubOrUserId == null || clubOrUserId === '') return [];
  const list = Array.isArray(participants) ? participants : [];
  const club = list.find((p) => String(resolveParticipantUserId(p)) === String(clubOrUserId));
  if (!club) return [];
  const squad = Array.isArray(club.squadAthletes) ? club.squadAthletes.filter(Boolean) : [];
  if (squad.length > 0) return squad;
  if (String(club.role || '').toLowerCase() !== 'club') return [club];
  return [];
}

function countGoalsBySide(events) {
  let home = 0;
  let away = 0;
  (Array.isArray(events) ? events : []).forEach((ev) => {
    if (!ev?.userId && !ev?.athleteName?.trim()) return;
    if (ev.side === 'home') home += 1;
    else if (ev.side === 'away') away += 1;
  });
  return { home, away };
}

function TournamentStatsBlock({ stats, onOpenMatch }) {
  const { t } = useLocale();
  if (!stats || typeof stats !== 'object') return null;

  const recent = Array.isArray(stats.recentResults) ? stats.recentResults : [];

  return (
    <View style={statsStyles.wrap}>
      <Text style={statsStyles.sectionTitle}>{t("Statistikat")}</Text>
      <View style={statsStyles.grid}>
        <View style={statsStyles.statBox}>
          <Text style={statsStyles.statLabel}>{t("Matches")}</Text>
          <Text style={statsStyles.statValue}>
            {stats.finishedMatches ?? 0}/{stats.totalMatches ?? 0}
          </Text>
          <Text style={statsStyles.statHint}>{t("të përfunduara")}</Text>
        </View>
        <View style={statsStyles.statBox}>
          <Text style={statsStyles.statLabel}>{t("Goals")}</Text>
          <Text style={[statsStyles.statValue, statsStyles.statValueAccent]}>{stats.totalGoals ?? 0}</Text>
          <Text style={statsStyles.statHint}>{t("në turne")}</Text>
        </View>
        <View style={statsStyles.statBox}>
          <Text style={statsStyles.statLabel}>{t("Golashënuesi kryesor")}</Text>
          <Text style={statsStyles.statValueSmall} numberOfLines={1}>
            {stats.topScorerName || '—'}
          </Text>
          <Text style={statsStyles.statHint}>{stats.topScorerGoals ?? 0} gola</Text>
        </View>
        <View style={statsStyles.statBox}>
          <Text style={statsStyles.statLabel}>{t("Kryesuesi i pikëve")}</Text>
          <Text style={statsStyles.statValueSmall} numberOfLines={1}>
            {stats.topTeamName || '—'}
          </Text>
          <Text style={statsStyles.statHint}>{stats.topTeamPoints ?? 0} pikë</Text>
        </View>
      </View>
      <Text style={statsStyles.summary}>
        Pjesëmarrës: {stats.totalParticipants ?? 0} · Të planifikuara: {stats.scheduledMatches ?? 0} · Mesatarja e golave
        / ndeshje e përfunduar: {stats.avgGoalsPerMatch ?? 0}
      </Text>
      {recent.length > 0 ? (
        <View style={statsStyles.recentWrap}>
          <Text style={statsStyles.recentTitle}>{t("Rezultatet e fundit")}</Text>
          {recent.map((r) => (
            <TouchableOpacity
              key={String(r.id)}
              style={statsStyles.recentRow}
              onPress={() => onOpenMatch?.(r.id)}
            >
              <Text style={statsStyles.recentScore}>
                {r.scoreHome ?? '—'} – {r.scoreAway ?? '—'}
              </Text>
              <Text style={statsStyles.recentNames} numberOfLines={1}>
                {r.homeName || 'Vendas'} vs {r.awayName || 'Mysafir'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const statsStyles = StyleSheet.create({
  wrap: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e2e8f0' },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#0f172a', marginBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statBox: {
    width: '48%',
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 10,
    alignItems: 'center',
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748b',
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  statValue: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  statValueAccent: { color: '#9A6B12' },
  statValueSmall: { fontSize: 13, fontWeight: '700', color: '#0f172a', textAlign: 'center' },
  statHint: { fontSize: 10, color: '#94a3b8', marginTop: 2 },
  summary: { fontSize: 13, color: '#475569', lineHeight: 19, marginTop: 10 },
  recentWrap: { marginTop: 12 },
  recentTitle: { fontSize: 12, fontWeight: '700', color: '#64748b', marginBottom: 8, textTransform: 'uppercase' },
  recentRow: {
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  recentScore: { fontSize: 15, fontWeight: '800', color: '#0f172a', fontVariant: ['tabular-nums'] },
  recentNames: { fontSize: 12, color: '#64748b', marginTop: 2 },
});

function participantJoinStatus(p) {
  return p?.participantStatus || p?.TournamentParticipant?.status || p?.status || 'accepted';
}

export default function TournamentDetailScreen({ route, navigation }) {
  const { t } = useLocale();
  const { user } = useAuth();
  const { colors } = useTheme();
  const tournamentId = route?.params?.tournamentId;
  const initialTab = route?.params?.initialTab || 'overview';

  const [tab, setTab] = useState(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tournament, setTournament] = useState(null);
  const [standings, setStandings] = useState(null);
  const [matches, setMatches] = useState([]);
  const [bracketData, setBracketData] = useState(null);
  const [stats, setStats] = useState(null);
  const [matchModal, setMatchModal] = useState({ open: false, loading: false, data: null, error: '' });
  const [scoreHomeInput, setScoreHomeInput] = useState('');
  const [scoreAwayInput, setScoreAwayInput] = useState('');
  const [savingScore, setSavingScore] = useState(false);
  const [goalEvents, setGoalEvents] = useState([]);
  const [matchPlayerStats, setMatchPlayerStats] = useState([]);
  const [savingPlayerStats, setSavingPlayerStats] = useState(false);
  const [coachStatsSide, setCoachStatsSide] = useState('home');
  const [matchDateInput, setMatchDateInput] = useState('');
  const [matchVenueInput, setMatchVenueInput] = useState('');
  const [matchRefereeInput, setMatchRefereeInput] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [manualFixtureOpen, setManualFixtureOpen] = useState(false);
  const [fixturePickerSide, setFixturePickerSide] = useState(null);
  const [fixtureHomeId, setFixtureHomeId] = useState('');
  const [fixtureAwayId, setFixtureAwayId] = useState('');
  const [fixtureDate, setFixtureDate] = useState('');
  const [fixtureVenue, setFixtureVenue] = useState('');
  const [savingFixture, setSavingFixture] = useState(false);
  const [startingTournament, setStartingTournament] = useState(false);
  const [expandedSquadClubId, setExpandedSquadClubId] = useState(null);
  const [clubEntries, setClubEntries] = useState([]);
  const [clubPlayerDrafts, setClubPlayerDrafts] = useState({});
  const [savingClubStats, setSavingClubStats] = useState(null);

  const parseGoalEvents = (data) => {
    const all = [
      ...(data?.scorersBySide?.home || []).map((row) => ({ ...row, side: 'home' })),
      ...(data?.scorersBySide?.away || []).map((row) => ({ ...row, side: 'away' })),
    ];
    return all.map((row) => ({
      userId: row.userId ? String(row.userId) : '',
      athleteName: row.athleteName || '',
      athleteIdentityKey: row.userId ? null : row.athleteIdentityKey || createAthleteIdentityKey(),
      minute: row.minute != null ? String(row.minute) : '',
      assistUserId: row.assistUserId ? String(row.assistUserId) : '',
      side: row.side || '',
    }));
  };

  const loadDetail = useCallback(async () => {
    if (!tournamentId) return;
    setLoading(true);
    setError('');
    try {
      const [tRes, stRes, mRes, statRes, bracketRes, clubEntriesRes] = await Promise.all([
        tournamentByIdRequest(tournamentId),
        tournamentStandingsRequest(tournamentId).catch(() => ({ data: null })),
        tournamentMatchesRequest(tournamentId).catch(() => ({ data: [] })),
        tournamentStatsRequest(tournamentId).catch(() => ({ data: null })),
        tournamentBracketRequest(tournamentId).catch(() => ({ data: null })),
        tournamentClubEntriesRequest(tournamentId).catch(() => ({ data: { entries: [] } })),
      ]);
      setTournament(tRes.data);
      setStandings(stRes.data);
      setMatches(Array.isArray(mRes.data) ? mRes.data : []);
      setStats(statRes.data);
      setBracketData(bracketRes.data);
      const entries = Array.isArray(clubEntriesRes.data?.entries) ? clubEntriesRes.data.entries : [];
      setClubEntries(entries);
      setClubPlayerDrafts(Object.fromEntries(entries.map((entry) => [entry.id, (entry.playerStats || []).map((row) => ({ athleteIdentityKey: row.athleteIdentityKey, athleteName: row.athleteName, athleteUserId: row.athleteUserId, goals: String(row.goals ?? 0), assists: String(row.assists ?? 0) }))])));
    } catch (err) {
      setError(extractErrorMessage(err, 'Nuk u arrit ngarkimi i turneut'));
    } finally {
      setLoading(false);
    }
  }, [tournamentId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const participants = Array.isArray(tournament?.participants) ? tournament.participants : [];
  const pt = tournament?.participantType || 'individual';
  const isLigaTournament = !!(tournament?.ligaId || tournament?.sourceRole === 'liga');
  const displayParticipants =
    pt === 'club' ? participants.filter((p) => p.role === 'club' || p.squadCount != null) : participants;
  const participantCount = isLigaTournament && clubEntries.length ? clubEntries.length : displayParticipants.length;
  const isInSquad = participants.some((p) =>
    (Array.isArray(p.squadAthletes) ? p.squadAthletes : []).some(
      (a) => String(a.id || a.userId) === String(user?.id)
    )
  );
  const isJoined =
    isInSquad ||
    participants.some((p) => String(resolveParticipantUserId(p)) === String(user?.id));
  const isCreator = String(tournament?.creatorId) === String(user?.id);
  const canJoin =
    !isJoined &&
    tournament?.status === 'open' &&
    participantCount < (tournament?.maxParticipants || 999) &&
    !(user?.role === 'athlete' && isLigaTournament) &&
    !(pt === 'club' && user?.role !== 'club') &&
    !(pt === 'mixed' && !['club', 'athlete'].includes(user?.role)) &&
    !(pt === 'individual' && user?.role === 'club');

  const onJoin = async () => {
    if (user?.role === 'athlete' && isLigaTournament) {
      Alert.alert(
        'Nuk mund të bashkoheni',
        'Atletët marrin pjesë në turnet e ligës përmes klubit (skuadra), jo me Join.'
      );
      return;
    }
    const category = String(tournament?.category || '').toLowerCase();
    if (
      user?.role === 'club' &&
      category.startsWith('u') &&
      (pt === 'club' || pt === 'mixed')
    ) {
      const joinGroup = (squadGroup) => {
        joinTournamentRequest(tournamentId, { squadGroup, athleteIds: [] })
          .then(() => {
            Alert.alert('Sukses', `Klubi u bashkua me grupin ${category.toUpperCase()}/${squadGroup}.`);
            loadDetail();
          })
          .catch((err) => {
            Alert.alert('Bashkimi dështoi', extractErrorMessage(err, 'Nuk u arrit bashkimi'));
          });
      };
      Alert.alert(`Grupi ${category.toUpperCase()}`, 'Zgjidh A, B ose C. Në turne hyjnë atletët e atij grupi.', [
        { text: 'A', onPress: () => joinGroup('A') },
        { text: 'B', onPress: () => joinGroup('B') },
        { text: 'C', onPress: () => joinGroup('C') },
        { text: 'Anulo', style: 'cancel' },
      ]);
      return;
    }
    try {
      await joinTournamentRequest(tournamentId, { athleteIds: [] });
      Alert.alert(
        'Sukses',
        pt === 'club' || (pt === 'mixed' && user?.role === 'club')
          ? 'Klubi u bashkua. Hap turneun në web ose përdor «Cakto lojtarët» për të zgjedhur atletët e skuadrës.'
          : 'U bashkove në turne.'
      );
      loadDetail();
    } catch (err) {
      Alert.alert('Bashkimi dështoi', extractErrorMessage(err, 'Nuk u arrit bashkimi'));
    }
  };

  const onLeave = async () => {
    Alert.alert('Dil nga turneu', 'A je i sigurt?', [
      { text: 'Anulo', style: 'cancel' },
      {
        text: 'Dil',
        style: 'destructive',
        onPress: async () => {
          try {
            await leaveTournamentRequest(tournamentId);
            loadDetail();
          } catch (err) {
            Alert.alert('Gabim', extractErrorMessage(err, 'Nuk u arrit dalja'));
          }
        },
      },
    ]);
  };

  const openMatch = async (matchId) => {
    setScoreHomeInput('');
    setScoreAwayInput('');
    setGoalEvents([]);
    setMatchPlayerStats([]);
    setMatchModal({ open: true, loading: true, data: null, error: '' });
    try {
      const res = await tournamentMatchDetailRequest(tournamentId, matchId);
      const m = res.data?.match;
      setScoreHomeInput(m?.scoreHome != null ? String(m.scoreHome) : '');
      setScoreAwayInput(m?.scoreAway != null ? String(m.scoreAway) : '');
      setGoalEvents(parseGoalEvents(res.data));
      const matchDate = m?.matchDate ? new Date(m.matchDate) : new Date();
      setMatchDateInput(new Date(matchDate.getTime() - matchDate.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
      setMatchVenueInput(m?.venue || '');
      setMatchRefereeInput(m?.refereeName || '');
      setMatchPlayerStats((m?.playerStats || []).map((row) => ({ userId: row.userId ? String(row.userId) : '', athleteName: row.athleteName || '', athleteIdentityKey: row.athleteIdentityKey || null, side: row.side || 'home', minutes: String(row.minutes || 0), goals: String(row.goals || 0), assists: String(row.assists || 0), yellowCards: String(row.yellowCards || 0), redCards: String(row.redCards || 0) })));
      setMatchModal({ open: true, loading: false, data: res.data, error: '' });
    } catch (err) {
      setMatchModal({
        open: true,
        loading: false,
        data: null,
        error: extractErrorMessage(err, 'Nuk u arrit ngarkimi i ndeshjes'),
      });
    }
  };

  const isKnockoutType = tournament?.type === 'knockout' || tournament?.type === 'cup';
  const canStartTournament =
    isCreator && tournament?.status === 'open' && participantCount >= 2 && matches.length === 0;

  const onStartTournament = () => {
    Alert.alert(
      'Nis turneun',
      isKnockoutType
        ? 'Do të krijohen ndeshjet e raundit 1 (çiftëzim i pjesëmarrësve). Vazhdo?'
        : 'Do të krijohen të gjitha ndeshjet e ligës (çdo kundër çdo). Vazhdo?',
      [
        { text: 'Anulo', style: 'cancel' },
        {
          text: 'Nis',
          onPress: async () => {
            setStartingTournament(true);
            try {
              const res = await startTournamentRequest(tournamentId);
              const count = res.data?.matchesCreated ?? res.data?.matches?.length ?? 0;
              Alert.alert('Sukses', `Turneu nisi. U krijuan ${count} ndeshje.`);
              loadDetail();
              setTab(isKnockoutType ? 'bracket' : 'matches');
            } catch (err) {
              Alert.alert('Gabim', extractErrorMessage(err, 'Nuk u nis dot turneu'));
            } finally {
              setStartingTournament(false);
            }
          },
        },
      ]
    );
  };

  const onGenerateBracket = () => {
    Alert.alert(
      'Gjenero bracket',
      'Krijo ndeshjet e raundit 1 me bracket (knockout). Vazhdo?',
      [
        { text: 'Anulo', style: 'cancel' },
        {
          text: 'Gjenero',
          onPress: async () => {
            setStartingTournament(true);
            try {
              const res = await generateTournamentBracketRequest(tournamentId);
              const count = Array.isArray(res.data?.matches) ? res.data.matches.length : 0;
              Alert.alert('Sukses', `Bracket u gjenerua (${count} ndeshje).`);
              loadDetail();
              setTab('bracket');
            } catch (err) {
              Alert.alert('Gabim', extractErrorMessage(err, 'Nuk u gjenerua dot bracket'));
            } finally {
              setStartingTournament(false);
            }
          },
        },
      ]
    );
  };

  const canEditMatchScore = (match) => {
    if (!user?.id) return false;
    if (user.role === 'admin') return true;
    const creatorId =
      tournament?.creatorId ?? tournament?.creator?.id ?? match?.Tournament?.creatorId;
    if (creatorId == null) return false;
    return Number(creatorId) === Number(user.id);
  };

  const clubStatsSide = (match) => user?.role === 'club'
    ? (Number(user.id) === Number(match?.homeUserId) ? 'home' : Number(user.id) === Number(match?.awayUserId) ? 'away' : null)
    : null;
  const canEditMatchPlayerStats = (match) => canEditMatchScore(match) || Boolean(clubStatsSide(match)) || user?.role === 'coach';
  const onSaveMatchPlayerStats = async () => {
    const match = matchModal.data?.match;
    if (!match?.id) return;
    const manager = canEditMatchScore(match);
    const allowedSide = clubStatsSide(match);
    const players = matchPlayerStats.filter((row) => manager || (allowedSide ? row.side === allowedSide : user?.role === 'coach' && row.side === coachStatsSide)).map((row) => ({ ...row, userId: row.userId ? Number(row.userId) : null }));
    setSavingPlayerStats(true);
    try {
      await saveTournamentMatchPlayerStatsRequest(match.id, players);
      Alert.alert('Ruajtur', 'Statistikat e ndeshjes u përditësuan.');
      await openMatch(match.id);
    } catch (err) { Alert.alert('Gabim', extractErrorMessage(err, 'Statistikat nuk u ruajtën')); }
    finally { setSavingPlayerStats(false); }
  };

  const onSaveMatchSchedule = async () => {
    const match = matchModal.data?.match;
    const date = new Date(matchDateInput);
    if (!match?.id || Number.isNaN(date.getTime())) {
      Alert.alert('Orari', 'Shkruaj datën dhe orën në formatin e vlefshëm.');
      return;
    }
    setSavingSchedule(true);
    try {
      await scheduleTournamentMatchRequest(match.id, { matchDate: date.toISOString(), venue: matchVenueInput, refereeName: matchRefereeInput });
      Alert.alert('Ruajtur', 'Orari i ndeshjes u përditësua.');
      await openMatch(match.id);
      loadDetail();
    } catch (err) { Alert.alert('Gabim', extractErrorMessage(err, 'Orari nuk u ruajt')); }
    finally { setSavingSchedule(false); }
  };

  const createManualFixture = async () => {
    const date = new Date(fixtureDate);
    if (!fixtureHomeId || !fixtureAwayId || fixtureHomeId === fixtureAwayId || Number.isNaN(date.getTime())) {
      Alert.alert('Ndeshja', 'Zgjidh dy ekipe të ndryshme dhe vendos datën/orën.');
      return;
    }
    setSavingFixture(true);
    try {
      await createTournamentMatchRequest(tournamentId, { homeClubEntryId: Number(fixtureHomeId), awayClubEntryId: Number(fixtureAwayId), matchDate: date.toISOString(), venue: fixtureVenue });
      setManualFixtureOpen(false);
      setFixtureHomeId(''); setFixtureAwayId(''); setFixtureVenue('');
      await loadDetail();
    } catch (err) { Alert.alert('Gabim', extractErrorMessage(err, 'Ndeshja nuk u krijua')); }
    finally { setSavingFixture(false); }
  };

  const deleteMatch = (matchId) => Alert.alert('Fshi ndeshjen', 'Do të fshihen edhe statistikat e saj. Të vazhdohet?', [
    { text: 'Anulo', style: 'cancel' },
    { text: 'Fshi', style: 'destructive', onPress: async () => {
      try { await deleteTournamentMatchRequest(matchId); setMatchModal({ open: false, loading: false, data: null, error: '' }); await loadDetail(); }
      catch (err) { Alert.alert('Gabim', extractErrorMessage(err, 'Ndeshja nuk u fshi')); }
    } },
  ]);

  const syncScoresFromGoals = (events) => {
    const { home, away } = countGoalsBySide(events);
    setScoreHomeInput(String(home));
    setScoreAwayInput(String(away));
  };

  const addGoalEvent = () => {
    setGoalEvents((prev) => {
      const next = [...prev, { userId: '', athleteName: '', athleteIdentityKey: createAthleteIdentityKey(), minute: '', assistUserId: '', side: 'home' }];
      syncScoresFromGoals(next);
      return next;
    });
  };

  const updateGoalEvent = (index, patch) => {
    const match = matchModal.data?.match;
    setGoalEvents((prev) => {
      const next = prev.map((row, i) => {
        if (i !== index) return row;
        const updated = { ...row, ...patch };
        if (patch.side != null && patch.side !== row.side) {
          const allowed = new Set(
            squadMembersForSide(
              participants,
              patch.side === 'home' ? match?.homeUserId : match?.awayUserId
            ).map((p) => String(athleteId(p)))
          );
          if (updated.userId && !allowed.has(String(updated.userId))) updated.userId = '';
          if (updated.assistUserId && !allowed.has(String(updated.assistUserId))) {
            updated.assistUserId = '';
          }
          if (!updated.userId && updated.athleteName) updated.athleteIdentityKey = createAthleteIdentityKey();
        }
        return updated;
      });
      syncScoresFromGoals(next);
      return next;
    });
  };

  const removeGoalEvent = (index) => {
    setGoalEvents((prev) => {
      const next = prev.filter((_, i) => i !== index);
      syncScoresFromGoals(next);
      return next;
    });
  };

  const onSaveMatchScore = async () => {
    const match = matchModal.data?.match;
    if (!match?.id) return;
    const scoreHome = Number(scoreHomeInput);
    const scoreAway = Number(scoreAwayInput);
    if (!Number.isFinite(scoreHome) || !Number.isFinite(scoreAway) || scoreHome < 0 || scoreAway < 0) {
      Alert.alert('Rezultati', 'Vendos gola të vlefshme (numra ≥ 0).');
      return;
    }
    setSavingScore(true);
    try {
      await updateTournamentMatchScoreRequest(match.id, {
        scoreHome,
        scoreAway,
        status: 'finished',
        goalEvents: goalEvents
          .filter((ev) => ev.userId || ev.athleteName?.trim())
          .map((ev) => ({
            userId: ev.userId ? Number(ev.userId) : null,
            athleteName: ev.athleteName || null,
            athleteIdentityKey: ev.userId ? null : ev.athleteIdentityKey,
            minute: ev.minute === '' ? null : Number(ev.minute),
            assistUserId: ev.assistUserId ? Number(ev.assistUserId) : null,
            side: ev.side || undefined,
          })),
      });
      Alert.alert('Ruajtur', 'Rezultati u përditësua.');
      setMatchModal({ open: false, loading: false, data: null, error: '' });
      loadDetail();
    } catch (err) {
      Alert.alert('Gabim', extractErrorMessage(err, 'Nuk u ruajt dot rezultati'));
    } finally {
      setSavingScore(false);
    }
  };

  const onRejectParticipant = (participantUserId) => {
    Alert.alert('Refuzo pjesëmarrësin', 'Je i sigurt?', [
      { text: 'Anulo', style: 'cancel' },
      {
        text: 'Refuzo',
        style: 'destructive',
        onPress: async () => {
          try {
            await rejectTournamentParticipantRequest(tournamentId, participantUserId);
            loadDetail();
          } catch (err) {
            Alert.alert('Gabim', extractErrorMessage(err, 'Nuk u refuzua'));
          }
        },
      },
    ]);
  };

  const onAcceptParticipant = async (participantUserId) => {
    try {
      await acceptTournamentParticipantRequest(tournamentId, participantUserId);
      loadDetail();
    } catch (err) {
      Alert.alert('Gabim', extractErrorMessage(err, 'Nuk u pranua'));
    }
  };

  if (!tournamentId) {
    return (
      <View style={styles.centered}>
        <Text style={styles.error}>Mungon ID e turneut.</Text>
      </View>
    );
  }

  if (loading && !tournament) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#9A6B12" />
      </View>
    );
  }

  const standingRows = Array.isArray(standings?.rows)
    ? standings.rows
    : Array.isArray(standings?.standings)
      ? standings.standings
      : Array.isArray(standings)
        ? standings
        : [];
  const standingsCaption = standings?.caption;

  const detailTabs = [
    { key: 'overview', label: 'Përmbledhje' },
    { key: 'table', label: 'Renditja' },
    ...(isKnockoutType ? [{ key: 'bracket', label: 'Braketa' }] : []),
    { key: 'matches', label: 'Ndeshjet' },
    ...(isLigaTournament ? [{ key: 'teams', label: 'Ekipet' }] : []),
  ];

  const saveClubPlayers = async (entry) => {
    setSavingClubStats(entry.id);
    try {
      await saveTournamentClubPlayerStatsRequest(entry.id, clubPlayerDrafts[entry.id] || []);
      Alert.alert('Sukses', 'Statistikat e lojtarëve u ruajtën.');
      await loadDetail();
    } catch (err) {
      Alert.alert('Gabim', extractErrorMessage(err, 'Statistikat nuk u ruajtën.'));
    } finally { setSavingClubStats(null); }
  };

  const requestClubEntryClaim = async (entry) => {
    try {
      await claimTournamentClubEntryRequest(entry.id);
      Alert.alert('Kërkesa u dërgua', 'Liga duhet ta aprovojë lidhjen me klubin.');
      await loadDetail();
    } catch (err) {
      Alert.alert('Nuk u dërgua', extractErrorMessage(err, 'Kontrollo emrin dhe verifikimin e klubit.'));
    }
  };

  const matchesGrouped = groupMatchesByRound(matches);
  const bracketRounds =
    matchesGrouped.length > 0 ? matchesGrouped : roundsFromBracketApi(bracketData) || [];
  const matchesByRound = isKnockoutType ? matchesGrouped : [];
  const matchRoundNumbers = matchesByRound.map((r) => r.round);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.hero}>
        <Text style={styles.title}>{formatTournamentTitle(tournament)}</Text>
        <Text style={styles.sub}>
          {tournament?.type || '—'} · {participantCount}/{tournament?.maxParticipants || '—'} · {tournament?.status}
          {tournament?.season ? ` · ${tournament.season}` : ''}
        </Text>
        {tournament?.description ? <Text style={styles.desc}>{tournament.description}</Text> : null}
        {isCreator ? (
          <View style={styles.badgeWrap}>
            <Text style={styles.badgeText}>{t("Krijuesi")}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.actions}>
        {canJoin ? (
          <TouchableOpacity style={styles.primaryBtn} onPress={onJoin}>
            <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>{t("Bashkohu")}</Text>
          </TouchableOpacity>
        ) : null}
        {!isJoined && user?.role === 'athlete' && isLigaTournament && tournament?.status === 'open' ? (
          <Text style={styles.hint}>
            Atletët nuk bashkohen drejtpërdrejt — klubi ju cakton në skuadrën e turneut.
          </Text>
        ) : null}
        {isJoined && !isCreator && !isInSquad ? (
          <TouchableOpacity style={styles.secondaryBtn} onPress={onLeave}>
            <Text style={styles.secondaryBtnText}>{t("Dil")}</Text>
          </TouchableOpacity>
        ) : null}
        {isJoined ? (
          <Text style={styles.joinedLabel}>{isInSquad ? '✓ Në skuadrën e klubit' : '✓ Në turne'}</Text>
        ) : null}
        {canStartTournament ? (
          <TouchableOpacity
            style={[styles.startBtn, startingTournament && styles.btnDisabled]}
            onPress={onStartTournament}
            disabled={startingTournament}
          >
            {startingTournament ? (
              <ActivityIndicator color={colors.onPrimary} size="small" />
            ) : (
              <Text style={styles.startBtnText}>{t("Nis turneun")}</Text>
            )}
          </TouchableOpacity>
        ) : null}
        {isCreator && isKnockoutType && tournament?.status === 'open' && participantCount >= 2 && matches.length === 0 ? (
          <TouchableOpacity
            style={[styles.bracketBtn, startingTournament && styles.btnDisabled]}
            onPress={onGenerateBracket}
            disabled={startingTournament}
          >
            <Text style={styles.bracketBtnText}>Gjenero bracket</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {isCreator && tournament?.status === 'open' && participantCount < 2 ? (
        <Text style={styles.hint}>Duhen të paktën 2 pjesëmarrës për të nisur turneun.</Text>
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabScroll}>
        <View style={styles.tabRow}>
          {detailTabs.map((t) => (
            <TouchableOpacity
              key={t.key}
              style={[styles.tabBtn, tab === t.key && styles.tabBtnActive]}
              onPress={() => setTab(t.key)}
            >
              <Text style={[styles.tabText, tab === t.key && styles.tabTextActive, tab === t.key && { color: colors.onPrimary }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {tab === 'overview' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Pjesëmarrës ({participantCount})</Text>
          {['club', 'mixed'].includes(pt) ? (
            <Text style={styles.muted}>
              Tabela është vetëm për klube. Kliko numrin e lojtarëve për listën e atletëve të caktuar.
            </Text>
          ) : null}
          {displayParticipants.length === 0 ? (
            <Text style={styles.muted}>Ende nuk ka pjesëmarrës.</Text>
          ) : (
            displayParticipants.slice(0, 30).map((p) => {
              const joinStatus = participantJoinStatus(p);
              const uid = resolveParticipantUserId(p);
              const canOpenProfile = uid && joinStatus !== 'pending';
              const squadAthletes = Array.isArray(p.squadAthletes) ? p.squadAthletes : [];
              const squadCount = p.squadCount != null ? p.squadCount : squadAthletes.length;
              const isClubRow = p.role === 'club' || pt === 'club';
              const expanded = expandedSquadClubId != null && String(expandedSquadClubId) === String(uid);
              return (
                <View key={String(uid || p.id)} style={styles.participantRowWrap}>
                  <View style={styles.participantRow}>
                    <TouchableOpacity
                      style={styles.participantInfo}
                      activeOpacity={canOpenProfile ? 0.85 : 1}
                      disabled={!canOpenProfile}
                      onPress={() => canOpenProfile && openUserProfile(navigation, uid)}
                    >
                      <UserAvatar
                        user={p}
                        uri={resolveUserPhotoUri(p)}
                        size={36}
                        style={styles.standAvatar}
                      />
                      <View style={styles.standBody}>
                        <Text style={[styles.row, canOpenProfile && styles.rowLink]}>
                          {participantLabel(p, pt)}
                        </Text>
                        {joinStatus !== 'accepted' ? (
                          <Text style={styles.participantStatus}>{joinStatus}</Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                    {isClubRow && ['club', 'mixed'].includes(pt) ? (
                      <TouchableOpacity
                        style={styles.squadCountBtn}
                        onPress={() => setExpandedSquadClubId(expanded ? null : uid)}
                      >
                        <Text style={styles.squadCountNum}>{squadCount}</Text>
                        <Text style={styles.squadCountLabel}>lojtarë</Text>
                      </TouchableOpacity>
                    ) : null}
                    {isCreator && tournament?.status === 'open' && joinStatus === 'pending' && uid ? (
                      <View style={styles.participantActions}>
                        <TouchableOpacity style={styles.acceptBtn} onPress={() => onAcceptParticipant(uid)}>
                          <Text style={styles.acceptBtnText}>{t("Prano")}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.rejectBtn} onPress={() => onRejectParticipant(uid)}>
                          <Text style={styles.rejectBtnText}>{t("Refuzo")}</Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </View>
                  {expanded ? (
                    <View style={styles.squadList}>
                      {squadAthletes.length ? (
                        squadAthletes.map((ath) => {
                          const aid = ath.id || ath.userId;
                          const aname =
                            `${ath.firstName || ''} ${ath.lastName || ''}`.trim() || `Lojtari #${aid}`;
                          return (
                            <TouchableOpacity
                              key={String(aid)}
                              style={styles.squadAthleteRow}
                              onPress={() => openUserProfile(navigation, aid)}
                            >
                              <UserAvatar user={ath} uri={resolveUserPhotoUri(ath)} size={28} />
                              <Text style={styles.squadAthleteName}>{aname}</Text>
                            </TouchableOpacity>
                          );
                        })
                      ) : (
                        <Text style={styles.muted}>Klubi nuk ka caktuar ende lojtarë.</Text>
                      )}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
          <TournamentStatsBlock stats={stats} onOpenMatch={openMatch} />
        </View>
      ) : null}

      {tab === 'table' ? (
        <View style={styles.card}>
          {standingsCaption ? <Text style={styles.muted}>{standingsCaption}</Text> : null}
          {standingRows.length === 0 ? (
            <Text style={styles.muted}>
              {isKnockoutType
                ? 'Ende nuk ka ndeshje të përfunduara. Për eliminim direkt, shih Ndeshjet; tabela mbushet pasi ruhen rezultatet.'
                : 'Ende nuk ka renditje.'}
            </Text>
          ) : (
            standingRows.map((row, idx) => {
              const rowUser = row.User || row.user || row;
              const uid = row.userId || rowUser?.id;
              return (
              <TouchableOpacity
                key={String(row.clubEntryId || row.userId || row.id || idx)}
                style={styles.standRow}
                activeOpacity={0.85}
                onPress={() => uid && openUserProfile(navigation, uid)}
              >
                <UserAvatar
                  user={rowUser}
                  uri={resolveUserPhotoUri(rowUser?.Profile ? { Profile: rowUser.Profile, ...rowUser } : rowUser)}
                  size={36}
                  style={styles.standAvatar}
                />
                <View style={styles.standBody}>
                  <Text style={styles.standName}>
                    #{row.rank ?? row.position ?? idx + 1}{' '}
                    {row.clubName || participantLabel(rowUser, pt)}
                  </Text>
                  <Text style={styles.standPts}>
                    {row.points ?? 0} pikë · {row.played ?? 0} ndeshje · {row.goalsFor ?? 0} GF · GD {row.goalDifference ?? 0}
                  </Text>
                </View>
              </TouchableOpacity>
            );})
          )}
        </View>
      ) : null}

      {tab === 'bracket' && isKnockoutType ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Braketa e eliminimit direkt</Text>
          <Text style={styles.muted}>
            Lëviz horizontalisht për raundet. Prek një ndeshje për të vendosur rezultatin.
          </Text>
          <TournamentBracketView
            rounds={bracketRounds}
            participantType={pt}
            onMatchPress={(m) => openMatch(m.id)}
          />
        </View>
      ) : null}

      {tab === 'teams' && isLigaTournament ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Ekipet dhe statistikat</Text>
          {clubEntries.filter((entry) => entry.groupName || entry.clubUserId).length === 0 ? <Text style={styles.muted}>Liga ende nuk ka caktuar ekipe.</Text> : clubEntries.filter((entry) => entry.groupName || entry.clubUserId).map((entry) => {
            const isClubOwner = user?.role === 'club' && Number(user.id) === Number(entry.clubUserId);
            const players = clubPlayerDrafts[entry.id] || [];
            return (
              <View key={entry.id} style={styles.teamEntryCard}>
                <Text style={styles.teamEntryName}>{entry.clubName}</Text>
                <Text style={styles.muted}>Grupi {entry.groupName || '—'} · {entry.claimStatus === 'linked' ? 'Klub i lidhur' : entry.claimStatus === 'pending' ? 'Pret aprovim nga liga' : 'Klub pa profil'}</Text>
                <Text style={styles.teamEntryStats}>{entry.played || 0} ndeshje · {entry.wins || 0} fitore · {entry.goalsFor || 0}:{entry.goalsAgainst || 0} · {entry.points || 0} pikë</Text>
                {isClubOwner && matches.length === 0 ? (
                  <View style={styles.clubStatsEditor}>
                    <Text style={styles.sectionTitle}>Golat dhe asistet e lojtarëve</Text>
                    <Text style={styles.muted}>Plotëso sipas emrit. Lidhja me llogarinë e atletit bëhet vetëm kur është pjesëtar i aprovuar i klubit.</Text>
                    {players.map((player, index) => <View key={player.athleteIdentityKey || `${player.athleteName}-${index}`} style={styles.clubPlayerRow}>
                      <TextInput style={[styles.input, styles.playerNameInput]} value={player.athleteName} onChangeText={(value) => setClubPlayerDrafts((current) => ({ ...current, [entry.id]: players.map((row, rowIndex) => rowIndex === index ? { ...row, athleteName: value } : row) }))} placeholder="Emri i atletit" />
                      <TextInput style={styles.statInput} value={String(player.goals)} onChangeText={(value) => setClubPlayerDrafts((current) => ({ ...current, [entry.id]: players.map((row, rowIndex) => rowIndex === index ? { ...row, goals: value } : row) }))} keyboardType="number-pad" placeholder="Gola" />
                      <TextInput style={styles.statInput} value={String(player.assists)} onChangeText={(value) => setClubPlayerDrafts((current) => ({ ...current, [entry.id]: players.map((row, rowIndex) => rowIndex === index ? { ...row, assists: value } : row) }))} keyboardType="number-pad" placeholder="Asiste" />
                    </View>)}
                    <View style={styles.actionRow}>
                      <TouchableOpacity style={styles.secondaryBtn} onPress={() => setClubPlayerDrafts((current) => ({ ...current, [entry.id]: [...players, { athleteIdentityKey: createAthleteIdentityKey(), athleteName: '', goals: '0', assists: '0' }] }))}><Text style={styles.secondaryBtnText}>+ Shto lojtar</Text></TouchableOpacity>
                      <TouchableOpacity style={styles.primaryBtn} disabled={savingClubStats === entry.id} onPress={() => saveClubPlayers(entry)}><Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>{savingClubStats === entry.id ? 'Duke ruajtur…' : 'Ruaj statistikat'}</Text></TouchableOpacity>
                    </View>
                    {entry.playerStats?.length ? entry.playerStats.map((player) => <Text key={player.id} style={styles.muted}>{player.athleteName}: {player.goals} gola · {player.assists} asiste</Text>) : null}
                  </View>
                ) : isClubOwner ? <Text style={styles.muted}>Turneu ka ndeshje. Plotëso statistikat te ndeshja përkatëse pasi liga ta ruajë rezultatin.</Text> : null}
                {!entry.clubUserId && user?.role === 'club' && entry.claimStatus !== 'pending' ? <TouchableOpacity style={styles.secondaryBtn} onPress={() => requestClubEntryClaim(entry)}><Text style={styles.secondaryBtnText}>Kërko lidhjen me klubin tim</Text></TouchableOpacity> : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {tab === 'matches' ? (
        <View style={styles.card}>
          {isLigaTournament && isCreator && ['active', 'in_progress'].includes(tournament?.lifecycle || tournament?.status) && clubEntries.length >= 2 ? <TouchableOpacity style={[styles.primaryBtn, { marginBottom: 10 }]} onPress={() => { const now = new Date(); setFixtureDate(new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)); setManualFixtureOpen(true); }}><Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>+ Shto ndeshje</Text></TouchableOpacity> : null}
          {matches.length === 0 ? (
            <Text style={styles.muted}>{t("Nuk ka ndeshje të planifikuara.")}</Text>
          ) : isKnockoutType && matchesByRound.length > 0 ? (
            matchesByRound.map(({ round, matches: roundMatches }) => (
              <View key={String(round)} style={styles.roundSection}>
                <Text style={styles.roundHeader}>
                  {knockoutRoundLabel(round, matchRoundNumbers)}
                </Text>
                {roundMatches.map((m) => (
                  <TouchableOpacity
                    key={String(m.id)}
                    style={styles.matchRow}
                    onPress={() => openMatch(m.id)}
                  >
                    <Text style={styles.matchTitle}>
                      {m.homeName || m.homeClubEntry?.clubName || participantLabel(m.homeUser, pt)} vs {m.awayName || m.awayClubEntry?.clubName || participantLabel(m.awayUser, pt)}
                    </Text>
                    <Text style={styles.muted}>
                      {m.matchDate ? new Date(m.matchDate).toLocaleString() : 'Pa datë'} · {m.status} · {m.scoreHome != null ? `${m.scoreHome}-${m.scoreAway}` : 'Përcaktohet'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ))
          ) : (
            matches.map((m) => (
              <TouchableOpacity key={String(m.id)} style={styles.matchRow} onPress={() => openMatch(m.id)}>
                <Text style={styles.matchTitle}>
                  {m.homeName || m.homeClubEntry?.clubName || participantLabel(m.homeUser, pt)} vs {m.awayName || m.awayClubEntry?.clubName || participantLabel(m.awayUser, pt)}
                </Text>
                <Text style={styles.muted}>
                  {m.matchDate ? new Date(m.matchDate).toLocaleString() : 'Pa datë'} · {m.status} · {m.scoreHome != null ? `${m.scoreHome}-${m.scoreAway}` : 'Përcaktohet'}
                  {m.round ? ` · R${m.round}` : ''}
                </Text>
              </TouchableOpacity>
            ))
          )}
        </View>
      ) : null}

      <Modal visible={manualFixtureOpen} animationType="slide" transparent onRequestClose={() => { setManualFixtureOpen(false); setFixturePickerSide(null); }}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <TouchableOpacity style={styles.modalClose} onPress={() => { setManualFixtureOpen(false); setFixturePickerSide(null); }}><Text style={styles.modalCloseText}>Mbyll</Text></TouchableOpacity>
            <Text style={styles.modalTitle}>{t("Shto ndeshje")}</Text>
            <Text style={styles.muted}>Mund të përdorësh datë të kaluar për ndeshjet e këtij sezoni.</Text>
            <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 8 }]} onPress={() => setFixturePickerSide('home')}><Text style={styles.secondaryBtnText}>Vendas: {clubEntries.find((entry) => String(entry.id) === fixtureHomeId)?.clubName || 'Zgjidh klubin'}</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 8 }]} onPress={() => setFixturePickerSide('away')}><Text style={styles.secondaryBtnText}>Mysafir: {clubEntries.find((entry) => String(entry.id) === fixtureAwayId)?.clubName || 'Zgjidh klubin'}</Text></TouchableOpacity>
            <TextInput style={[styles.input, { marginTop: 8 }]} value={fixtureDate} onChangeText={setFixtureDate} placeholder="YYYY-MM-DDTHH:mm (ora lokale)" />
            <TextInput style={[styles.input, { marginTop: 8 }]} value={fixtureVenue} onChangeText={setFixtureVenue} placeholder="Stadiumi" />
            {fixturePickerSide ? <ScrollView style={{ maxHeight: 220, marginTop: 8 }}>{clubEntries.map((entry) => <TouchableOpacity key={entry.id} style={styles.participantRow} onPress={() => { if (fixturePickerSide === 'home') setFixtureHomeId(String(entry.id)); else setFixtureAwayId(String(entry.id)); setFixturePickerSide(null); }}><Text style={styles.row}>{entry.clubName}</Text></TouchableOpacity>)}</ScrollView> : null}
            <TouchableOpacity style={[styles.primaryBtn, { marginTop: 10 }]} disabled={savingFixture} onPress={createManualFixture}>{savingFixture ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>{t("Krijo ndeshjen")}</Text>}</TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={matchModal.open} animationType="slide" transparent onRequestClose={() => setMatchModal({ open: false })}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <TouchableOpacity style={styles.modalClose} onPress={() => setMatchModal({ open: false })}>
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
            {matchModal.loading ? <ActivityIndicator color="#9A6B12" /> : null}
            {matchModal.error ? <Text style={styles.error}>{matchModal.error}</Text> : null}
            {matchModal.data?.match ? (
              <ScrollView>
                <Text style={styles.modalTitle}>{t("Ndeshja")}</Text>
                <Text style={styles.row}>
                  {matchModal.data.match.homeName || matchModal.data.match.homeClubEntry?.clubName || participantLabel(matchModal.data.match.homeUser, pt)} vs{' '}
                  {matchModal.data.match.awayName || matchModal.data.match.awayClubEntry?.clubName || participantLabel(matchModal.data.match.awayUser, pt)}
                </Text>
                <View
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={`Rezultati zyrtar: ${matchModal.data.match.scoreHome ?? 'pa rezultat'} me ${matchModal.data.match.scoreAway ?? 'pa rezultat'}`}
                  style={[styles.officialScoreCard, { backgroundColor: colors.bg, borderColor: colors.border }]}
                >
                  <Text style={[styles.officialScore, { color: colors.text }]}>
                    {matchModal.data.match.scoreHome ?? '—'} : {matchModal.data.match.scoreAway ?? '—'}
                  </Text>
                  <Text style={[styles.officialScoreLabel, { color: colors.muted }]}>{t("Rezultati zyrtar")}</Text>
                </View>
                <Text style={styles.muted}>
                  Status: {matchModal.data.match.status}
                  {matchModal.data.match.matchDate ? ` · ${new Date(matchModal.data.match.matchDate).toLocaleString()}` : ''}
                  {matchModal.data.match.round ? ` · Raundi ${matchModal.data.match.round}` : ''}
                </Text>
                {canEditMatchScore(matchModal.data.match) ? (
                  <View style={styles.clubStatsEditor}>
                    <Text style={styles.sectionTitle}>{t("Orari dhe vendi")}</Text>
                    <Text style={styles.muted}>Data/ora lokale: YYYY-MM-DDTHH:mm</Text>
                    <TextInput style={styles.input} value={matchDateInput} onChangeText={setMatchDateInput} placeholder="2026-11-10T18:30" />
                    <TextInput style={[styles.input, { marginTop: 6 }]} value={matchVenueInput} onChangeText={setMatchVenueInput} placeholder="Stadiumi / vendi" />
                    <TextInput style={[styles.input, { marginTop: 6 }]} value={matchRefereeInput} onChangeText={setMatchRefereeInput} placeholder="Gjyqtari" />
                    <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 8 }]} disabled={savingSchedule} onPress={onSaveMatchSchedule}>{savingSchedule ? <ActivityIndicator color="#9A6B12" size="small" /> : <Text style={styles.secondaryBtnText}>{t("Ruaj orarin")}</Text>}</TouchableOpacity>
                  </View>
                ) : null}
                {canEditMatchScore(matchModal.data.match) ? (
                  isLigaTournament ? <TouchableOpacity style={styles.rejectBtn} onPress={() => deleteMatch(matchModal.data.match.id)}><Text style={styles.rejectBtnText}>{t("Fshi ndeshjen")}</Text></TouchableOpacity> : null
                ) : null}
                {canEditMatchScore(matchModal.data.match) ? (
                  <View style={styles.scoreForm}>
                    <Text style={styles.scoreFormTitle}>{t("Fut rezultatin")}</Text>
                    <View style={styles.scoreRow}>
                      <TextInput
                        style={styles.scoreInput}
                        keyboardType="number-pad"
                        value={scoreHomeInput}
                        onChangeText={setScoreHomeInput}
                        placeholder="Shtëpi"
                        maxLength={3}
                      />
                      <Text style={styles.scoreDash}>:</Text>
                      <TextInput
                        style={styles.scoreInput}
                        keyboardType="number-pad"
                        value={scoreAwayInput}
                        onChangeText={setScoreAwayInput}
                        placeholder="Mysafir"
                        maxLength={3}
                      />
                    </View>
                    <Text style={styles.muted}>Rezultati përditësohet nga golat (Vendas / Mysafir).</Text>
                    <Text style={styles.scoreFormTitle}>Golat (golashënues, minuta, asist)</Text>
                    {goalEvents.map((ev, index) => {
                      const match = matchModal.data.match;
                      const side = ev.side === 'away' ? 'away' : ev.side === 'home' ? 'home' : '';
                      const sideMembers = side
                        ? squadMembersForSide(
                            participants,
                            side === 'home' ? match.homeUserId : match.awayUserId
                          )
                        : [];
                      const scorer = sideMembers.find((p) => String(athleteId(p)) === String(ev.userId));
                      const assist = sideMembers.find((p) => String(athleteId(p)) === String(ev.assistUserId));
                      const assistOptions = sideMembers.filter(
                        (p) => String(athleteId(p)) !== String(ev.userId)
                      );
                      const clubEntryId = side === 'home' ? match.homeClubEntryId : side === 'away' ? match.awayClubEntryId : null;
                      const manualAthletes = clubEntries.find((entry) => Number(entry.id) === Number(clubEntryId))?.playerStats || [];
                      return (
                        <View key={`goal-${index}`} style={styles.goalPickerBox}>
                          <View style={styles.goalEventRow}>
                            <Text style={styles.goalEventText}>
                              Goli #{index + 1}
                              {scorer ? ` · ${athleteLabel(scorer)}` : ''}
                              {ev.minute ? ` · ${ev.minute}'` : ''}
                              {assist ? ` · asist ${athleteLabel(assist)}` : ''}
                            </Text>
                            <TouchableOpacity onPress={() => removeGoalEvent(index)}>
                              <Text style={styles.rejectBtnText}>Fshi</Text>
                            </TouchableOpacity>
                          </View>
                          <Text style={styles.muted}>{t("Ekipi")}</Text>
                          <View style={styles.sideRow}>
                            {[
                              { key: 'home', label: 'Vendas' },
                              { key: 'away', label: 'Mysafir' },
                            ].map((opt) => (
                              <TouchableOpacity
                                key={opt.key}
                                style={[styles.chipBtn, side === opt.key && styles.chipBtnActive]}
                                onPress={() => updateGoalEvent(index, { side: opt.key })}
                              >
                                <Text
                                  style={[
                                    styles.chipBtnText,
                                    side === opt.key && styles.chipBtnTextActive,
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                          <Text style={styles.muted}>{t("Golashënuesi")}</Text>
                          {!side ? (
                            <Text style={styles.muted}>{t("Zgjidh Vendas ose Mysafir.")}</Text>
                          ) : (
                            <>
                            {sideMembers.length > 0 && (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                              {sideMembers.map((p) => {
                                const id = athleteId(p);
                                const selected = String(ev.userId) === String(id);
                                return (
                                  <TouchableOpacity
                                    key={`scorer-${index}-${id}`}
                                    style={[styles.chipBtn, selected && styles.chipBtnActive]}
                                    onPress={() =>
                                      updateGoalEvent(index, { userId: String(id), athleteName: '', athleteIdentityKey: null, side })
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.chipBtnText,
                                        selected && styles.chipBtnTextActive,
                                      ]}
                                    >
                                      {athleteLabel(p)}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </ScrollView>
                            )}
                            <TextInput style={styles.goalMinuteInput} placeholder="Emri i golashënuesit pa profil" value={ev.athleteName || ''} onChangeText={(v) => updateGoalEvent(index, { athleteName: v, athleteIdentityKey: createAthleteIdentityKey(), userId: '', assistUserId: '' })} />
                            {manualAthletes.length > 0 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }}>{manualAthletes.map((player) => {
                              const selected = ev.athleteIdentityKey === player.athleteIdentityKey;
                              return <TouchableOpacity key={player.athleteIdentityKey} style={[styles.chipBtn, selected && styles.chipBtnActive]} onPress={() => updateGoalEvent(index, { athleteName: player.athleteName, athleteIdentityKey: player.athleteIdentityKey, userId: '', assistUserId: '' })}><Text style={[styles.chipBtnText, selected && styles.chipBtnTextActive]}>{player.athleteName} · #{String(player.athleteIdentityKey).slice(0, 6)}</Text></TouchableOpacity>;
                            })}</ScrollView> : null}
                            </>
                          )}
                          <TextInput
                            style={styles.goalMinuteInput}
                            keyboardType="number-pad"
                            placeholder="Minuta"
                            value={ev.minute || ''}
                            onChangeText={(v) => updateGoalEvent(index, { minute: v })}
                          />
                          <Text style={styles.muted}>{t("Asist (opsional)")}</Text>
                          {side ? (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                              <TouchableOpacity
                                style={[styles.chipBtn, !ev.assistUserId && styles.chipBtnActive]}
                                onPress={() => updateGoalEvent(index, { assistUserId: '' })}
                              >
                                <Text
                                  style={[
                                    styles.chipBtnText,
                                    !ev.assistUserId && styles.chipBtnTextActive,
                                  ]}
                                >
                                  Pa asist
                                </Text>
                              </TouchableOpacity>
                              {assistOptions.map((p) => {
                                const id = athleteId(p);
                                const selected = String(ev.assistUserId) === String(id);
                                return (
                                  <TouchableOpacity
                                    key={`assist-${index}-${id}`}
                                    style={[styles.chipBtn, selected && styles.chipBtnActive]}
                                    onPress={() =>
                                      updateGoalEvent(index, { assistUserId: String(id) })
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.chipBtnText,
                                        selected && styles.chipBtnTextActive,
                                      ]}
                                    >
                                      {athleteLabel(p)}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </ScrollView>
                          ) : null}
                        </View>
                      );
                    })}
                    <TouchableOpacity style={styles.secondaryBtn} onPress={addGoalEvent}>
                      <Text style={styles.secondaryBtnText}>+ Shto gol</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.primaryBtn, savingScore && styles.btnDisabled]}
                      onPress={onSaveMatchScore}
                      disabled={savingScore}
                    >
                      {savingScore ? (
                        <ActivityIndicator color={colors.onPrimary} size="small" />
                      ) : (
                        <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>{t("Ruaj rezultatin")}</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Text style={styles.row}>
                    Vetëm krijuesi i ndeshjes mund të vendosë dhe ruajë statistikat.
                  </Text>
                )}
                {canEditMatchPlayerStats(matchModal.data.match) && matchModal.data.match.status === 'finished' ? (
                  <View style={styles.clubStatsEditor}>
                    <Text style={styles.sectionTitle}>{t("Statistikat e lojtarëve")}</Text>
                    <Text style={styles.muted}>Golat e regjistruar për lojtarët duhet të jenë brenda rezultatit zyrtar.</Text>
                    {matchPlayerStats.map((row, index) => {
                      const manager = canEditMatchScore(matchModal.data.match);
                      const side = row.side || 'home';
                      const ownSide = clubStatsSide(matchModal.data.match);
                      const editable = manager || ownSide === side || (user?.role === 'coach' && coachStatsSide === side);
                      const teamId = side === 'home' ? matchModal.data.match.homeUserId : matchModal.data.match.awayUserId;
                      const roster = squadMembersForSide(participants, teamId);
                      return (
                        <View key={`match-stat-${row.userId}-${index}`} style={styles.teamEntryCard}>
                          {manager || user?.role === 'coach' ? <View style={styles.sideRow}>{[{ key: 'home', label: matchModal.data.match.homeName || 'Vendas' }, { key: 'away', label: matchModal.data.match.awayName || 'Mysafir' }].map((opt) => <TouchableOpacity key={opt.key} onPress={() => { if (user?.role === 'coach') setCoachStatsSide(opt.key); setMatchPlayerStats((all) => all.map((item, i) => i === index ? { ...item, side: opt.key, userId: '' } : item)); }} style={[styles.chipBtn, side === opt.key && styles.chipBtnActive]}><Text style={[styles.chipBtnText, side === opt.key && styles.chipBtnTextActive]}>{opt.label}</Text></TouchableOpacity>)}</View> : <Text style={styles.row}>{side === 'home' ? matchModal.data.match.homeName || 'Vendas' : matchModal.data.match.awayName || 'Mysafir'}</Text>}
                          <ScrollView horizontal showsHorizontalScrollIndicator={false}>{roster.map((athlete) => { const id = athleteId(athlete); const selected = String(row.userId) === String(id); return <TouchableOpacity key={id} disabled={!editable} onPress={() => setMatchPlayerStats((all) => all.map((item, i) => i === index ? { ...item, userId: String(id), athleteName: '', athleteIdentityKey: null } : item))} style={[styles.chipBtn, selected && styles.chipBtnActive]}><Text style={[styles.chipBtnText, selected && styles.chipBtnTextActive]}>{athleteLabel(athlete)}</Text></TouchableOpacity>; })}</ScrollView>
                          <View style={styles.clubPlayerRow}>{[['minutes', 'Minuta'], ['goals', 'Gola'], ['assists', 'Asiste'], ['yellowCards', 'Të verdhë'], ['redCards', 'Të kuq']].map(([field, label]) => <TextInput key={field} accessibilityLabel={label} style={styles.statInput} editable={editable} keyboardType="number-pad" placeholder={label} value={row[field]} onChangeText={(value) => setMatchPlayerStats((all) => all.map((item, i) => i === index ? { ...item, [field]: value } : item))} />)}</View>
                          {editable ? <TouchableOpacity onPress={() => setMatchPlayerStats((all) => all.filter((_, i) => i !== index))}><Text style={styles.rejectBtnText}>{t("Hiq lojtarin")}</Text></TouchableOpacity> : null}
                        </View>
                      );
                    })}
                    <View style={styles.actionRow}>
                      <TouchableOpacity style={styles.secondaryBtn} onPress={() => setMatchPlayerStats((all) => [...all, { userId: '', athleteName: '', side: clubStatsSide(matchModal.data.match) || coachStatsSide || 'home', minutes: '0', goals: '0', assists: '0', yellowCards: '0', redCards: '0' }])}><Text style={styles.secondaryBtnText}>+ Shto lojtar</Text></TouchableOpacity>
                      <TouchableOpacity style={[styles.primaryBtn, savingPlayerStats && styles.btnDisabled]} disabled={savingPlayerStats} onPress={onSaveMatchPlayerStats}>{savingPlayerStats ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>{t("Ruaj statistikat")}</Text>}</TouchableOpacity>
                    </View>
                  </View>
                ) : null}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 14, paddingBottom: 40 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  hero: {
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  title: { color: '#fff', fontSize: 22, fontWeight: '800' },
  sub: { color: '#94a3b8', marginTop: 4 },
  desc: { color: '#cbd5e1', marginTop: 8 },
  badgeWrap: {
    alignSelf: 'flex-start',
    marginTop: 8,
    backgroundColor: '#7c3aed',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  badgeText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' },
  primaryBtn: { backgroundColor: '#9A6B12', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
  primaryBtnText: { color: '#fff', fontWeight: '700' },
  secondaryBtn: { borderWidth: 1, borderColor: '#dc2626', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
  secondaryBtnText: { color: '#dc2626', fontWeight: '700' },
  joinedLabel: { color: '#16a34a', fontWeight: '700' },
  startBtn: {
    backgroundColor: '#7c3aed',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    minWidth: 120,
    alignItems: 'center',
  },
  startBtnText: { color: '#fff', fontWeight: '700' },
  bracketBtn: {
    borderWidth: 1,
    borderColor: '#7c3aed',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
  },
  bracketBtnText: { color: '#7c3aed', fontWeight: '700' },
  btnDisabled: { opacity: 0.6 },
  hint: { color: '#64748b', fontSize: 13, marginBottom: 10, marginTop: -4 },
  scoreForm: { marginTop: 14 },
  scoreFormTitle: { fontWeight: '700', color: '#0f172a', marginBottom: 8 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 12 },
  scoreInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    width: 72,
    paddingVertical: 10,
    textAlign: 'center',
    fontSize: 20,
    fontWeight: '800',
    color: '#0f172a',
  },
  scoreDash: { fontSize: 22, fontWeight: '800', color: '#64748b' },
  tabScroll: { marginBottom: 10, maxHeight: 44 },
  tabRow: { flexDirection: 'row', gap: 6, paddingRight: 8 },
  tabBtn: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8, backgroundColor: '#e2e8f0', alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#9A6B12' },
  tabText: { color: '#334155', fontWeight: '700', fontSize: 12 },
  tabTextActive: { color: '#fff' },
  card: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: 12,
  },
  cardTitle: { fontWeight: '800', color: '#0f172a', marginBottom: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#0f172a', marginBottom: 6 },
  teamEntryCard: { marginTop: 10, padding: 10, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, backgroundColor: '#f8fafc' },
  teamEntryName: { color: '#0f172a', fontSize: 16, fontWeight: '800' },
  teamEntryStats: { color: '#334155', marginTop: 4, marginBottom: 8, fontWeight: '600' },
  clubStatsEditor: { borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 10, marginTop: 8 },
  clubPlayerRow: { flexDirection: 'row', gap: 6, marginTop: 6 },
  input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 8, color: '#0f172a', backgroundColor: '#fff' },
  playerNameInput: { flex: 1, minWidth: 0 },
  statInput: { width: 64, textAlign: 'center', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingHorizontal: 4, color: '#0f172a', backgroundColor: '#fff' },
  actionRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 8, marginBottom: 6 },
  row: { color: '#334155', marginBottom: 4 },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  participantRowWrap: {
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  squadCountBtn: {
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(154,107,18,0.12)',
    marginLeft: 6,
  },
  squadCountNum: { fontSize: 16, fontWeight: '800', color: '#9A6B12' },
  squadCountLabel: { fontSize: 9, fontWeight: '700', color: '#78500c', textTransform: 'uppercase' },
  squadList: { paddingLeft: 46, paddingBottom: 10, gap: 6 },
  squadAthleteRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  squadAthleteName: { color: '#0f172a', fontWeight: '600', fontSize: 13 },
  participantInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 8 },
  rowLink: { color: '#9A6B12' },
  participantStatus: { color: '#b45309', fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
  participantActions: { flexDirection: 'row', gap: 6 },
  acceptBtn: { backgroundColor: '#9A6B12', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  acceptBtnText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  rejectBtn: { borderWidth: 1, borderColor: '#dc2626', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  rejectBtnText: { color: '#dc2626', fontWeight: '700', fontSize: 12 },
  muted: { color: '#64748b', marginBottom: 6 },
  standRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    gap: 10,
  },
  standAvatar: { marginRight: 2 },
  standBody: { flex: 1, minWidth: 0 },
  standName: { color: '#0f172a', fontWeight: '600' },
  standPts: { color: '#9A6B12', fontWeight: '700', marginTop: 2, fontSize: 12 },
  roundSection: { marginBottom: 12 },
  roundHeader: { fontWeight: '800', color: '#9A6B12', marginBottom: 6, fontSize: 14 },
  matchRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  matchTitle: { color: '#0f172a', fontWeight: '700' },
  error: { color: '#b91c1c', marginBottom: 8 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, maxHeight: '70%' },
  modalClose: { alignSelf: 'flex-end', marginBottom: 8 },
  modalCloseText: { color: '#9A6B12', fontWeight: '700' },
  modalTitle: { fontSize: 18, fontWeight: '800', marginBottom: 8 },
  officialScoreCard: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12, paddingVertical: 12, marginVertical: 8 },
  officialScore: { fontSize: 32, fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: 1 },
  officialScoreLabel: { marginTop: 2, fontSize: 12, fontWeight: '700' },
  goalEventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    padding: 8,
    marginBottom: 6,
  },
  goalEventText: { flex: 1, color: '#0f172a', fontSize: 13, fontWeight: '600' },
  goalEventActions: { marginLeft: 8 },
  goalPickerBox: { marginTop: 8, marginBottom: 8 },
  chipBtn: {
    backgroundColor: '#ecfdf5',
    borderColor: '#9A6B12',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 6,
    marginBottom: 6,
  },
  chipBtnActive: {
    backgroundColor: '#9A6B12',
    borderColor: '#9A6B12',
  },
  chipBtnText: { color: '#9A6B12', fontWeight: '700', fontSize: 12 },
  chipBtnTextActive: { color: '#fff' },
  sideRow: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 },
  goalMinuteInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
    marginTop: 4,
  },
});
