import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ProfileTournaments from './ProfileTournaments';
import UserAvatarLink from './UserAvatarLink';
import { getJonCoinBalance } from '../services/joncoin';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { profileAPI, galleryAPI, messagingAPI, verificationAPI, sponsorAPI, streamsAPI, liveStreamAPI } from '../services/api';
import { confirmGoLiveInBrowser } from '../utils/goLiveConfirm';
import { navigateToEmbedGoLive } from '../utils/goLiveNavigate';
import { normalizeYoutubeChannelId } from '../utils/youtubeChannel';
// import userStreamsAPI from '../services/userStreamsAPI';
import Videos from './Videos';
import MediaSection from './media/MediaSection';
import { usePosts } from '../contexts/PostsContext';
import EditProfile from './EditProfile';
import { useAuth } from '../contexts/AuthContext';
import ProfileSelector from './profiles/ProfileSelector';
import { ClubBadge } from '../utils/clubLogos';
import { getFoundingYear, isOrgProfileRole, publicProfileInitials, publicProfileName } from '../utils/orgProfile';
import TransferHistory from './TransferHistory';
import VideoCallSimple from './VideoCallSimple';
import { getFullUrl } from '../utils/mediaUrl';
import { LiveStreamChat, LiveStreamReactions, LiveStreamGuests } from './profile/LiveStreamWidgets';
import ProfileSponsorsPanel from './profile/ProfileSponsorsPanel';
import ProfileGalleryPanel from './profile/ProfileGalleryPanel';
import FollowListModal from './FollowListModal';
import ShareProfileCvButton from './ShareProfileCvButton';
import VerifiedBadge from './VerifiedBadge';
import ParentVerificationModal from './ParentVerificationModal';
import { MapPinIcon } from '@heroicons/react/24/outline';
import { hasTier } from '../utils/subscriptionAccess';
import { useLocale } from '../contexts/LocaleContext';
import './ProfileTheme.css';

const Profile = () => {
  const { t } = useLocale();
    // const [streams, setStreams] = useState([]);
    // const [streamsLoading, setStreamsLoading] = useState(true);
  const { id } = useParams();
  // Fix ReferenceError: sponsorList is not defined
  const [sponsorList, setSponsorList] = useState([]);
  const [sponsorLoading, setSponsorLoading] = useState(false);
  const [editingSponsorId, setEditingSponsorId] = useState(null);
  const [editingSponsor, setEditingSponsor] = useState({ name: '', link: '' });
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const { 
    allPosts, 
    likedPosts, 
    postComments, 
    fetchUserPosts, 
    toggleLike, 
    fetchComments, 
    addComment 
  } = usePosts();

  const fetchUserPostsRef = useRef(fetchUserPosts);
  useEffect(() => {
    fetchUserPostsRef.current = fetchUserPosts;
  }, [fetchUserPosts]);

  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [jonCoinBalance, setJonCoinBalance] = useState(0);
  const [gallery, setGallery] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editOpen, setEditOpen] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedGalleryImage, setSelectedGalleryImage] = useState(null);
  const [expandedComments, setExpandedComments] = useState(new Set());
  const [commentInputs, setCommentInputs] = useState({});

  const toggleComments = (postId) => {
    const expanded = new Set(expandedComments);
    if (expanded.has(postId)) {
      expanded.delete(postId);
    } else {
      expanded.add(postId);
      if (!postComments[postId]) {
        fetchComments(postId);
      }
    }
    setExpandedComments(expanded);
  };

  const handleComment = async (postId) => {
    const content = commentInputs[postId];
    if (!content?.trim()) return;
    await addComment(postId, content);
    setCommentInputs({ ...commentInputs, [postId]: '' });
  };

  const [showVideoCall, setShowVideoCall] = useState(false);
  const [showLiveModal, setShowLiveModal] = useState(false);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveDescription, setLiveDescription] = useState('');
  const [liveIsPublic, setLiveIsPublic] = useState(false);
  const [liveStreamId, setLiveStreamId] = useState(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraStream, setCameraStream] = useState(null);
  const [stats, setStats] = useState({
    posts: 0,
    followers: 0,
    following: 0,
  });
  const [tournamentSummary, setTournamentSummary] = useState({ tournaments: [], totals: null });
  const [clubTournamentEntries, setClubTournamentEntries] = useState([]);
  // Shtojme state per modalin e fotos full screen
  const [fullScreenImage, setFullScreenImage] = useState(null);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const [followListMode, setFollowListMode] = useState(null); // 'followers' | 'following' | null
  const [parentVerifyOpen, setParentVerifyOpen] = useState(false);
  const [clubVerifyHintOpen, setClubVerifyHintOpen] = useState(false);
  const livePreviewRef = useRef(null);

  useEffect(() => {
    setAvatarBroken(false);
  }, [profile?.profilePhoto, id]);

  useEffect(() => {
    if (!fullScreenImage) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setFullScreenImage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullScreenImage]);

  // Set gallery image as profile or cover photo

  const setAsProfilePhoto = async (imageUrl, type) => {
    try {
      const formData = new FormData();
      // Only prepend apiRoot if imageUrl is relative
      const fetchUrl = getFullUrl(imageUrl);
      const response = await fetch(fetchUrl);
      const blob = await response.blob();
      const filename = imageUrl.split('/').pop();
      const file = new File([blob], filename, { type: blob.type });

      if (type === 'profile') {
        formData.append('profilePhoto', file);
      } else {
        formData.append('coverPhoto', file);
      }

      await profileAPI.updateProfile(formData);

      // Refresh profile
      const res = await profileAPI.getProfile(id);
      setProfile(res.data);
    } catch (error) {
      console.error('Error setting photo:', error);
      alert('Nuk u arrit përditësimi i fotos');
    }
  };

  // Fshi item nga galeria (brenda komponentit, ku `galleryAPI` dhe `setGallery` ekzistojnë)
  const handleDeleteGalleryItem = async (itemId, e) => {
    e?.stopPropagation && e.stopPropagation();
    if (!window.confirm('A jeni i sigurt që doni ta fshini këtë media?')) return;
    try {
      const res = await galleryAPI.deleteMedia(itemId);
      if (res.status === 200) {
        setGallery((g) => g.filter((item) => item.id !== itemId));
        alert('Media u fshi me sukses!');
      } else {
        alert('Fshirja dështoi!');
      }
    } catch (err) {
      console.error('Delete gallery item error:', err);
      alert('Fshirja dështoi!');
    }
  };

  // Funksion për butonin e mesazheve (duhet të jetë brenda komponentit që të përdorë state profile)
  const handleMessage = async () => {
    if (profile && profile.id) {
      try {
        // Thirr API për të marrë ose krijuar bisedën
        const res = await messagingAPI.getOrCreateConversation(profile.id);
        const conversation = res.data;
        if (conversation && conversation.id) {
          navigate(`/messaging?conversationId=${conversation.id}`);
        } else {
          alert('Could not start conversation.');
        }
      } catch (err) {
        console.error('Error opening/creating conversation:', err);
        if (err?.response?.data?.code === 'GUARDIAN_COMMUNICATION_CONSENT_REQUIRED' &&
          ['coach', 'scout', 'manager'].includes(String(user?.role || '').toLowerCase())) {
          const channel = String(user.role).toLowerCase() === 'coach' ? 'direct_message' : 'guardian_mediated_group';
          if (window.confirm(t('Komunikimi me këtë atlet kërkon miratim specifik nga kujdestari. Dërgo kërkesë?'))) {
            try {
              await verificationAPI.requestCommunicationConsent({ athleteId: profile.id, channel });
              alert(t('Kujdestari do të vendosë për këtë komunikim.'));
            } catch (requestError) {
              alert(requestError?.response?.data?.msg || t('Kërkesa nuk u dërgua. Kontrollo caktimin dhe provo përsëri.'));
            }
          }
          return;
        }
        alert(err?.response?.data?.msg || 'Nuk u arrit hapja ose krijimi i bisedës.');
      }
    }
  };

  const userId = user?.id || profile?.id || null;

  const getLiveStreamShareLink = (streamId) => {
    if (!streamId) return window.location.href;
    return `${window.location.origin}/live/${streamId}`;
  };

  const handleStartLiveStream = async (e) => {
    e.preventDefault();
    if (!hasTier(user, 'pro')) {
      alert('Live streaming kërkon planin Pro.');
      navigate('/premium');
      return;
    }
    if (!cameraReady) {
      alert('Hape kamerën fillimisht para se të nisësh live.');
      return;
    }

    let youtubeChannelId = null;
    try {
      const prof = await profileAPI.getMyProfile();
      youtubeChannelId = normalizeYoutubeChannelId(prof?.data?.youtubeChannelId);
    } catch {
      /* ignore */
    }

    if (
      !confirmGoLiveInBrowser({
        title: liveTitle?.trim() || 'Transmetim Live',
        youtubeChannelId,
      })
    ) {
      return;
    }

    try {
      const payload = {
        title: liveTitle?.trim() || 'Transmetim Live',
        description: liveDescription?.trim() || '',
        isPublic: !!liveIsPublic,
      };

      let res;
      try {
        res = await streamsAPI.createStream({ ...payload, isPremium: false, playbackSource: 'livekit' });
      } catch {
        // Keep compatibility with deployments that still use /live-stream.
        res = await liveStreamAPI.start(payload);
      }

      const createdId =
        res?.data?.id ||
        res?.data?.stream?.id ||
        res?.data?.liveStream?.id ||
        null;

      if (!createdId) {
        throw new Error('Stream was created but no stream ID was returned.');
      }

      try {
        await streamsAPI.startStream(createdId);
      } catch {
        // Some deployments may already create live streams directly.
      }

      setLiveStreamId(createdId);
      stopCameraPreview();
      setShowLiveModal(false);
      navigateToEmbedGoLive(navigate, {
        streamId: createdId,
        title: payload.title,
        description: payload.description,
      });
    } catch (err) {
      console.error('Failed to start live stream:', err);
      const msg =
        err?.response?.data?.error ||
        err?.response?.data?.msg ||
        'Nuk u arrit nisja e transmetimit live. Ju lutem provoni përsëri.';
      alert(msg);
      if (err?.response?.data?.code === 'PLAN_REQUIRED') navigate('/premium');
    }
  };

  const stopCameraPreview = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
    }
    setCameraStream(null);
    setCameraReady(false);
    if (livePreviewRef.current) {
      livePreviewRef.current.srcObject = null;
    }
  };

  const handleOpenCameraFirst = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      setCameraStream(stream);
      setCameraReady(true);
      if (livePreviewRef.current) {
        livePreviewRef.current.srcObject = stream;
        await livePreviewRef.current.play?.();
      }
    } catch (err) {
      console.error('Camera open failed:', err);
      alert('Leja për kamerë/mikrofon është e detyrueshme.');
    }
  };

  useEffect(() => {
    if (!showLiveModal || !cameraStream || !livePreviewRef.current) return;
    livePreviewRef.current.srcObject = cameraStream;
    livePreviewRef.current.play?.().catch(() => {});
  }, [showLiveModal, cameraStream]);

  useEffect(() => {
    if (!showLiveModal) {
      stopCameraPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLiveModal]);

  useEffect(() => {
    return () => {
      stopCameraPreview();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchSponsors = async (userId) => {
    if (!userId) return;
    setSponsorLoading(true);
    try {
      const res = await sponsorAPI.getSponsorsByUser(userId);
      setSponsorList(res.data || []);
    } catch (err) {
      setSponsorList([]);
    } finally {
      setSponsorLoading(false);
    }
  };

  const handleEditSponsor = (sponsor) => {
    setEditingSponsorId(sponsor.id);
    setEditingSponsor({ name: sponsor.name || '', link: sponsor.link || '' });
  };

  const handleCancelEditSponsor = () => {
    setEditingSponsorId(null);
    setEditingSponsor({ name: '', link: '' });
  };

  const handleSaveSponsor = async () => {
    if (!editingSponsorId) return;
    try {
      const res = await sponsorAPI.updateSponsor(editingSponsorId, {
        name: editingSponsor.name,
        link: editingSponsor.link,
      });
      setSponsorList((prev) => prev.map(s => (s.id === editingSponsorId ? res.data : s)));
      handleCancelEditSponsor();
    } catch (err) {
      alert('Ndryshimi i sponsorit dështoi.');
    }
  };

  const handleDeleteSponsor = async (sponsorId) => {
    if (!window.confirm('A jeni i sigurt që doni ta fshini sponsorin?')) return;
    try {
      await sponsorAPI.deleteSponsor(sponsorId);
      setSponsorList((prev) => prev.filter(s => s.id !== sponsorId));
    } catch (err) {
      alert('Fshirja e sponsorit dështoi.');
    }
  };
  // Fetch streams for user (removed)
  // useEffect(() => {
  //   if (!id) return;
  //   setStreamsLoading(true);
  //   userStreamsAPI.getUserStreams(id)
  //     .then(setStreams)
  //     .catch(() => setStreams([]))
  //     .finally(() => setStreamsLoading(false));
  // }, [id]);

  // Fetch profile and related data
  useEffect(() => {
    if (!id) return;

    const fetchProfile = async () => {
      setLoading(true);
      setProfileError('');
      try {
        const res = await profileAPI.getProfile(id);
        setProfile(res.data);
        if (res.data?.joncoinBalance != null && user?.id != null && Number(user.id) === Number(id)) {
          setJonCoinBalance(Number(res.data.joncoinBalance) || 0);
        }

        // Fetch user posts using context
        await fetchUserPostsRef.current(id);

        // Fetch user gallery
        try {
          const galleryRes = await galleryAPI.getUserGallery(id);
          setGallery(galleryRes.data);
        } catch (err) {
          console.log('Gallery fetch error:', err);
          setGallery([]);
        }

        // Set stats
        setStats(prev => ({
          ...prev,
          followers: res.data.followers || 0,
          following: res.data.following || 0,
        }));

        await fetchSponsors(id);

        if (String(res.data?.role || '').toLowerCase() === 'athlete') {
          try {
            const tRes = await profileAPI.getProfileTournamentSummary(id);
            setTournamentSummary({
              tournaments: Array.isArray(tRes.data?.tournaments) ? tRes.data.tournaments : [],
              totals: tRes.data?.totals || null,
            });
          } catch {
            setTournamentSummary({ tournaments: [], totals: null });
          }
          setClubTournamentEntries([]);
        } else if (['club', 'coach', 'trajner'].includes(String(res.data?.role || '').toLowerCase())) {
          try {
            const entriesRes = await profileAPI.getClubTournamentEntries(id);
            setClubTournamentEntries(Array.isArray(entriesRes.data?.entries) ? entriesRes.data.entries : []);
          } catch {
            setClubTournamentEntries([]);
          }
          setTournamentSummary({ tournaments: [], totals: null });
        } else {
          setClubTournamentEntries([]);
          setTournamentSummary({ tournaments: [], totals: null });
        }
      } catch (err) {
        console.error('PROFILE FETCH ERROR:', err);
        setProfile(null);
        setProfileError(err?.response?.status === 404 ? 'Profili nuk u gjet' : 'Profili nuk u ngarkua. Provo përsëri.');
      } finally {
        setLoading(false);
      }
    };

    fetchProfile();
  }, [id, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const { balance } = await getJonCoinBalance();
        if (!cancelled) setJonCoinBalance(Number(balance) || 0);
      } catch {
        if (!cancelled) setJonCoinBalance(0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!id || !user || Number(user.id) === Number(id)) return;
    const checkStatus = async () => {
      try {
        const followStatusRes = await profileAPI.checkFollowStatus(id);
        setIsFollowing(followStatusRes.data.isFollowing);
      } catch (err) {
        console.error('Error checking follow status:', err);
      }
    };
    checkStatus();
  }, [id, user]);

  useEffect(() => {
    if (!id) return;
    const userPostsData = allPosts.filter(post => post.userId === parseInt(id));
    setStats(prev => ({ ...prev, posts: userPostsData.length }));
  }, [id, allPosts]);

  // Follow/Unfollow handlers
  const handleFollow = async () => {
    if (followLoading) return;
    setFollowLoading(true);
    try {
      let resFollow;
      if (isFollowing) {
        resFollow = await profileAPI.unfollowUser(id);
        setIsFollowing(false);
      } else {
        resFollow = await profileAPI.followUser(id);
        setIsFollowing(true);
      }
      const data = resFollow?.data || {};
      // Prefer counts returned by follow/unfollow; fall back to full profile refresh
      if (data.followers != null || data.following != null) {
        setStats((prev) => ({
          ...prev,
          followers: data.followers != null ? Number(data.followers) : prev.followers,
          following: data.following != null ? Number(data.following) : prev.following,
        }));
      } else {
        const res = await profileAPI.getProfile(id);
        setStats((prev) => ({
          ...prev,
          followers: res.data.followers || 0,
          following: res.data.following || 0,
        }));
      }
    } catch (error) {
      console.error('Follow error:', error);
      alert(error.response?.data?.msg || 'Nuk u arrit përditësimi i statusit të ndjekjes');
      try {
        const res = await profileAPI.getProfile(id);
        setStats((prev) => ({
          ...prev,
          followers: res.data.followers || 0,
          following: res.data.following || 0,
        }));
        const followStatusRes = await profileAPI.checkFollowStatus(id);
        setIsFollowing(!!followStatusRes.data.isFollowing);
      } catch {
        /* ignore */
      }
    } finally {
      setFollowLoading(false);
    }
  };

  const isOwner = user != null && profile != null && Number(user.id) === Number(profile.id);

  // Role-based profile component renderer
  const renderProfileContent = () => {
    if (!profile) return null;
    return (
      <ProfileSelector
        user={profile.User ? profile.User : profile}
        profile={profile}
        isOwner={isOwner}
        onEdit={() => setEditOpen(true)}
        tournamentSummary={tournamentSummary}
        gallery={gallery}
        onShowVideos={() => setActiveTab('videos')}
        onShowGallery={() => setActiveTab('gallery')}
      />
    );
  };

    // Handler for file input change (cover)
    const handleCoverFileChange = async (e) => {
      if (e.target.files && e.target.files[0]) {
        try {
          const formData = new FormData();
          formData.append('coverPhoto', e.target.files[0]);
          await profileAPI.updateProfile(formData);
          const res = await profileAPI.getProfile(id);
          setProfile(res.data);
        } catch (err) {
          alert('Nuk u ruajt fotoja!');
        }
      }
    };




  if (loading) return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6" aria-label="Po ngarkohet profili">
      <div className="xt-skeleton h-52 w-full rounded-xl" />
      <div className="xt-skeleton h-40 w-full rounded-xl" />
      <div className="grid gap-4 sm:grid-cols-2"><div className="xt-skeleton h-40 rounded-xl" /><div className="xt-skeleton h-40 rounded-xl" /></div>
    </div>
  );
  
  if (!profile) return (
    <div className="flex items-center justify-center h-screen px-4">
      <div className="xt-error-state xt-card max-w-md p-6 text-center">
        <p className="text-xl">{profileError || 'Profili nuk u gjet'}</p>
        <button type="button" className="btn btn-outline mt-4" onClick={() => window.location.reload()}>{t('Provo përsëri')}</button>
      </div>
    </div>
  );

  const isAthlete = String(profile?.role || '').toLowerCase() === 'athlete';
  const isClub = String(profile?.role || '').toLowerCase() === 'club';
  const displayName = publicProfileName(profile) || 'Profil';
  const isSponsoredProfile = sponsorList.length > 0;
  const completionFields = [
    Boolean(profile.profilePhoto), Boolean(profile.bio), Boolean(profile.position),
    Boolean(profile.dateOfBirth), Boolean(profile.country), Boolean(profile.city),
    Boolean(profile.club), Boolean(profile.stats?.preferredFoot), Boolean(profile.stats?.height),
    gallery.length > 0,
  ];
  const profileCompletion = Number.isFinite(Number(profile.completeness?.percent))
    ? Number(profile.completeness.percent)
    : Math.round((completionFields.filter(Boolean).length / completionFields.length) * 100);
  const verificationLabel = {
    VERIFIED: 'I verifikuar',
    PENDING: 'Verifikimi në pritje',
    REJECTED: 'Verifikimi u refuzua',
    UNVERIFIED: 'I paverifikuar',
  }[profile.verificationStatus];
  const tabs = [
    { key: 'overview', label: isAthlete ? 'CV i lojtarit' : 'Përmbledhje' },
    { key: 'posts', label: 'Postime' },
  ];
  if (isAthlete) {
    tabs.push({ key: 'stats', label: 'Performanca' }, { key: 'tournaments', label: 'Turnet' });
  }
  const showClubTournaments = isClub || ['coach', 'trajner'].includes(String(profile?.role || '').toLowerCase());
  if (showClubTournaments) tabs.push({ key: 'club-tournaments', label: 'Turnet' });
  tabs.push(
    { key: 'gallery', label: 'Foto' },
    { key: 'videos', label: 'Video' },
    { key: 'highlights', label: 'Highlights' },
    { key: 'about', label: isAthlete ? 'Karriera' : 'Rreth' },
    { key: 'contact', label: 'Kontakt' },
  );
  if (isOwner) {
    tabs.push({ key: 'sponsors', label: 'Sponsorët' });
  }

  return (
    <div
      className="xt-profile-themed mx-auto max-w-7xl px-4 sm:px-6"
      data-profile-theme={profile?.profileTheme || 'default'}
    >

      {/* Cover Photo */}
      <div className="relative flex h-52 items-center justify-center overflow-hidden rounded-t-xl bg-[var(--xt-profile-accent-soft)] sm:h-64">
        {profile.coverPhoto && (
          <img
            src={getFullUrl(profile.coverPhoto)}
            alt="Cover"
            className="w-full h-full object-cover bg-black/10 rounded-md cursor-pointer"
            loading="lazy"
            decoding="async"
            style={{ background: 'var(--xt-color-surface-raised)' }}
            title="View full size"
            tabIndex={0}
            role="button"
            onClick={() => setFullScreenImage(getFullUrl(profile.coverPhoto))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setFullScreenImage(getFullUrl(profile.coverPhoto));
              }
            }}
          />
        )}
        {/* Upload cover photo button (only for owner) */}
        {isOwner && (
          <div className="absolute bottom-4 right-4">
            <input type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/bmp,image/heic,image/heif" onChange={handleCoverFileChange} className="hidden" id="cover-upload-input" />
            <label htmlFor="cover-upload-input" className="btn btn-quiet cursor-pointer">{t('Ndrysho kopertinën')}</label>
          </div>
        )}
      </div>

      {/* Profile Header */}
      <div
        className={`xt-card relative z-10 -mt-5 overflow-visible ${isSponsoredProfile ? 'border-[var(--xt-color-gold)]' : ''}`}
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="-mt-16 flex flex-col items-center pb-6 md:mt-0 md:flex-row md:items-start">
            {/* Avatar + verification chips under photo */}
            <div className="flex shrink-0 flex-col items-center md:-mt-20">
              <div className="relative">
                <div className="xt-profile-accent-ring w-32 h-32 md:w-40 md:h-40 rounded-full border-4 border-white dark:border-gray-800 bg-gray-200 overflow-hidden shadow-lg flex items-center justify-center">
                  {profile.profilePhoto && !avatarBroken ? (
                    <img
                      src={getFullUrl(profile.profilePhoto)}
                      alt={displayName}
                      className="w-full h-full object-cover bg-white cursor-pointer"
                      loading="lazy"
                      decoding="async"
                      style={{ background: '#f3f4f6' }}
                      title="View full size"
                      tabIndex={0}
                      role="button"
                      onClick={() => setFullScreenImage(getFullUrl(profile.profilePhoto))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setFullScreenImage(getFullUrl(profile.profilePhoto));
                        }
                      }}
                      onError={() => setAvatarBroken(true)}
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-blue-600 to-purple-600 text-white flex items-center justify-center text-5xl font-bold">
                      {publicProfileInitials(profile)}
                    </div>
                  )}
                </div>
                {profile.verified && (
                  <div className="absolute bottom-2 right-2 bg-blue-600 rounded-full p-1.5 border-2 border-white dark:border-gray-800 shadow">
                    <VerifiedBadge verified size="md" tone="white" />
                  </div>
                )}
              </div>

              {isAthlete ? (
                <div className="mt-2 flex flex-row flex-wrap justify-center gap-1.5 max-w-[11rem] md:max-w-[12rem]">
                  <button
                    type="button"
                    disabled={profile.clubVerified || !isOwner}
                    onClick={() => {
                      if (!isOwner || profile.clubVerified) return;
                      setClubVerifyHintOpen(true);
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                      profile.clubVerified
                        ? 'bg-blue-600 text-white border-blue-600 cursor-default'
                        : isOwner
                          ? 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:border-gray-600 hover:border-blue-400 hover:text-blue-600 cursor-pointer'
                          : 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:border-gray-600 cursor-default'
                    }`}
                    title={
                      profile.clubVerified
                        ? 'I verifikuar nga klubi'
                        : isOwner
                          ? 'Kliko për udhëzime — pranim nga klubi'
                          : 'Në pritje të pranimit nga klubi'
                    }
                  >
                    {profile.clubVerified ? '✓' : '○'} Klubi
                  </button>
                  {(profile.needsParentVerification || profile.parentVerified) && (
                    <button
                      type="button"
                      disabled={profile.parentVerified || !isOwner}
                      onClick={() => {
                        if (!isOwner || profile.parentVerified) return;
                        setParentVerifyOpen(true);
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                        profile.parentVerified
                          ? 'bg-blue-600 text-white border-blue-600 cursor-default'
                          : isOwner
                            ? 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:border-gray-600 hover:border-blue-400 hover:text-blue-600 cursor-pointer'
                            : 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:border-gray-600 cursor-default'
                      }`}
                      title={
                        profile.parentVerified
                          ? 'I verifikuar nga prindi'
                          : isOwner
                            ? 'Kliko për të dërguar email prindit'
                            : 'Verifikimi i prindit (nën 18 vjeç)'
                      }
                    >
                      {profile.parentVerified ? '✓' : '○'} Prindi
                    </button>
                  )}
                </div>
              ) : profile.role && profile.role !== 'admin' ? (
                <div className="mt-2 flex flex-row flex-wrap justify-center gap-1.5 max-w-[11rem] md:max-w-[12rem]">
                  <button
                    type="button"
                    disabled={profile.premium || !isOwner}
                    onClick={() => {
                      if (!isOwner || profile.premium) return;
                      navigate('/premium');
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                      profile.premium
                        ? 'bg-blue-600 text-white border-blue-600 cursor-default'
                        : isOwner
                          ? 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:border-gray-600 hover:border-blue-400 hover:text-blue-600 cursor-pointer'
                          : 'bg-gray-100 text-gray-500 border-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:border-gray-600 cursor-default'
                    }`}
                    title={
                      profile.premium
                        ? 'Abonim aktiv — profil i verifikuar'
                        : isOwner
                          ? 'Kliko për abonim (verifikimi)'
                          : 'Duhet pagesa e abonimit'
                    }
                  >
                    {profile.premium ? '✓' : '○'} Abonim
                  </button>
                </div>
              ) : null}
            </div>

            {/* Name, XCoin Balance, and Stats */}
            <div className="mt-4 min-w-0 flex-1 text-center md:ml-6 md:mt-0 md:pt-6 md:text-left">
              <div className="flex items-center justify-center md:justify-start gap-2 flex-wrap">
                <h1 className="text-3xl font-bold text-gray-900 dark:text-white inline-flex items-center gap-2">
                  {displayName}
                  {profile.verified ? <VerifiedBadge verified size="lg" /> : null}
                </h1>
                {verificationLabel && (
                  <span className="rounded-full border border-[var(--xt-color-border)] px-2.5 py-1 text-xs font-semibold text-[var(--xt-color-text-muted)]">
                    {verificationLabel}
                  </span>
                )}
                {isSponsoredProfile && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 px-2.5 py-1 text-xs font-semibold">
                    <span>Sponsored</span>
                  </span>
                )}
                {/* XCoin — vetëm në profilin tënd (wallet nga ledger) */}
                {user && Number(user.id) === Number(id) && (
                  <span className="xt-badge xt-badge-gold ml-2 min-h-9 px-3" title="XCoin Balance">
                    {jonCoinBalance} XCoin
                  </span>
                )}
              </div>
              
              <div className="flex items-center justify-center md:justify-start gap-2 mt-3 text-gray-600 dark:text-gray-400 flex-wrap">
                {isOrgProfileRole(profile.role) ? (
                  (profile.foundingYear || getFoundingYear(profile)) && (
                    <span className="bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200 px-3 py-1 rounded-full text-sm font-medium flex items-center gap-1">
                      🏛️ Themeluar {profile.foundingYear || getFoundingYear(profile)}
                    </span>
                  )
                ) : null}
                {isAthlete && profile.age && profile.ageGroup && (
                  <span className="xt-badge xt-badge-gold px-3 py-1 text-sm">
                    {profile.age} vjeç · {profile.ageGroup}
                  </span>
                )}
                {profile.position && !isOrgProfileRole(profile.role) && (
                  <span className="xt-badge xt-badge-gold px-3 py-1 text-sm">
                    {profile.position}
                  </span>
                )}
                {profile.club && !isOrgProfileRole(profile.role) && (
                  profile.clubId ? (
                    <Link
                      to={`/profile/${profile.clubId}`}
                      className="bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-200 px-3 py-1 rounded-full text-sm font-medium flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-600 transition cursor-pointer"
                      title={`Shiko profilin e ${profile.club}`}
                    >
                      {profile.clubLogo ? (
                        <img
                          src={getFullUrl(profile.clubLogo)}
                          alt={profile.club}
                          className="w-6 h-6 rounded-full object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <ClubBadge clubName={profile.club} size="sm" />
                      )}
                      {profile.club}
                    </Link>
                  ) : (
                    <span className="bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-200 px-3 py-1 rounded-full text-sm font-medium flex items-center gap-2">
                      {profile.clubLogo ? (
                        <img
                          src={getFullUrl(profile.clubLogo)}
                          alt={profile.club}
                          className="w-6 h-6 rounded-full object-cover"
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <ClubBadge clubName={profile.club} size="sm" />
                      )}
                      {profile.club}
                    </span>
                  )
                )}
                {isOrgProfileRole(profile.role) && profile.club && profile.role !== 'club' && (
                  <span className="bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-200 px-3 py-1 rounded-full text-sm font-medium flex items-center gap-2">
                    {profile.club}
                  </span>
                )}
                {profile.stats?.jerseyNumber && !isOrgProfileRole(profile.role) && (
                  <span className="bg-gray-100 dark:bg-gray-700 px-3 py-1 rounded-full text-sm font-medium">
                    #{profile.stats.jerseyNumber}
                  </span>
                )}
                {profile.city && (
                  <span className="inline-flex items-center gap-1 text-sm text-[var(--xt-color-text-muted)]">
                    <MapPinIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {profile.city}{profile.country && `, ${profile.country}`}
                  </span>
                )}
              </div>

              {/* Stats */}
              <div className="flex items-center justify-center md:justify-start gap-6 mt-10">
                <div className="text-center">
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">{stats.posts}</div>
                  <div className="text-sm text-gray-500">{t('Postime')}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setFollowListMode('followers')}
                  className="text-center cursor-pointer hover:text-blue-600 transition"
                >
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">{stats.followers}</div>
                  <div className="text-sm text-gray-500">{t('Ndjekës')}</div>
                </button>
                <button
                  type="button"
                  onClick={() => setFollowListMode('following')}
                  className="text-center cursor-pointer hover:text-blue-600 transition"
                >
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">{stats.following}</div>
                  <div className="text-sm text-gray-500">{t('Duke ndjekur')}</div>
                </button>
              </div>
              
              {/* Social Links */}
              {(profile.contact?.instagram || profile.contact?.twitter || profile.contact?.facebook) && (
                <div className="flex items-center justify-center md:justify-start gap-3 mt-4">
                  {profile.contact.instagram && (
                    <a 
                      href={`https://instagram.com/${profile.contact.instagram.replace('@', '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-9 h-9 bg-gradient-to-br from-purple-600 to-pink-600 text-white rounded-lg flex items-center justify-center hover:scale-110 transition-transform"
                      aria-label="Instagram"
                    >
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
                      </svg>
                    </a>
                  )}
                  {profile.contact.twitter && (
                    <a 
                      href={`https://twitter.com/${profile.contact.twitter.replace('@', '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-9 h-9 bg-blue-500 text-white rounded-lg flex items-center justify-center hover:scale-110 transition-transform"
                      aria-label="Twitter"
                    >
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M23 3a10.9 10.9 0 01-3.14 1.53 4.48 4.48 0 00-7.86 3v1A10.66 10.66 0 013 4s-4 9 5 13a11.64 11.64 0 01-7 2c9 5 20 0 20-11.5a4.5 4.5 0 00-.08-.83A7.72 7.72 0 0023 3z"/>
                      </svg>
                    </a>
                  )}
                  {profile.contact.facebook && (
                    <a 
                      href={`https://facebook.com/${profile.contact.facebook}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-9 h-9 bg-blue-700 text-white rounded-lg flex items-center justify-center hover:scale-110 transition-transform"
                      aria-label="Facebook"
                    >
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
                      </svg>
                    </a>
                  )}
                </div>
              )}

              {isOwner && isAthlete && (
                <div className="mx-auto mt-5 max-w-md md:mx-0">
                  <div className="mb-1 flex items-center justify-between text-xs text-[var(--xt-color-text-muted)]">
                    <span>{t('Plotësia e profilit')}</span><span>{profileCompletion}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--xt-color-surface-raised)]" role="progressbar" aria-label="Plotësia e profilit" aria-valuemin={0} aria-valuemax={100} aria-valuenow={profileCompletion}>
                    <div className="h-full rounded-full bg-[var(--xt-color-gold)] transition-[width]" style={{ width: `${profileCompletion}%` }} />
                  </div>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="mt-8 md:mt-4 flex flex-wrap gap-2 justify-center md:justify-start">
              {isOwner && <ShareProfileCvButton profile={profile} />}
              {isOwner && (
                <button
                  onClick={() => setShowLiveModal(true)}
                  className="bg-red-600 hover:bg-red-700 text-white px-6 py-2 rounded-lg font-medium transition shadow-md hover:shadow-lg flex items-center gap-2"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
                  </svg>
                  Go Live
                </button>
              )}
              {/* Butoni Edit Profile */}
              {isOwner ? (
                <button
                  onClick={() => setEditOpen(true)}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-lg font-medium transition shadow-md hover:shadow-lg"
                >
                  Ndrysho profilin
                </button>
              ) : (
                <div className="flex gap-2">
                  <button 
                    onClick={handleFollow}
                    disabled={followLoading}
                    className={`${
                      isFollowing 
                        ? 'bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-900 dark:text-white' 
                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                    } px-5 py-2 rounded-lg font-medium transition shadow-md hover:shadow-lg disabled:opacity-50`}
                  >
                    {followLoading ? '...' : (isFollowing ? 'Duke ndjekur' : 'Ndiq')}
                  </button>
                  <button 
                    onClick={handleMessage}
                    className="bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-900 dark:text-white px-5 py-2 rounded-lg font-medium transition shadow-md hover:shadow-lg flex items-center gap-2"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 01-2.555-.337A5.972 5.972 0 015.41 20.97a5.969 5.969 0 01-.474-.065 4.48 4.48 0 00.978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25z" />
                    </svg>
                    <span className="hidden md:inline">{t('Mesazh')}</span>
                  </button>
                  <button 
                    onClick={() => setShowVideoCall(true)}
                    className="bg-green-600 hover:bg-green-700 text-white px-5 py-2 rounded-lg font-medium transition shadow-md hover:shadow-lg flex items-center gap-2"
                    title="Start Video Call"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
                      <path strokeLinecap="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
                    </svg>
                    <span className="hidden md:inline">{t('Video thirrje')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs & Content */}
      <div className="mx-auto mt-6 max-w-7xl">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Main Content - Tabs */}
          <div className="lg:col-span-3">
            <div className="xt-card overflow-hidden">
              {/* Tab Navigation */}
              <div className="border-b border-gray-200 dark:border-gray-700">
            <div role="tablist" aria-label="Seksionet e profilit" className="hide-scrollbar-mobile flex gap-2 overflow-x-auto px-3 sm:px-5">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  role="tab"
                  aria-selected={activeTab === tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`min-h-12 whitespace-nowrap border-b-2 px-3 py-3 font-medium transition ${
                    activeTab === tab.key
                      ? 'xt-profile-tab-active border-[var(--xt-profile-accent)] text-[var(--xt-profile-accent)]'
                      : 'border-transparent text-[var(--xt-color-text-muted)] hover:text-[var(--xt-color-text)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Tab Content */}
          <div className={activeTab === 'overview' ? '' : 'p-4 sm:p-6'}>
            {activeTab === 'overview' && renderProfileContent()}
            
            {activeTab === 'posts' && (
              <div className="space-y-4">
                {allPosts.filter(post => post.userId === parseInt(id)).length > 0 ? (
                  allPosts.filter(post => post.userId === parseInt(id)).map((post) => (
                    <div
                      key={post.id}
                      className={`border dark:border-gray-700 rounded-lg p-4 ${post.sponsors?.length > 0 ? 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800' : ''}`}
                    >
                      {/* Post Content */}
                      {post.content && (
                        <div className="flex items-center gap-2 mb-3">
                          <p className="text-gray-900 dark:text-white">{post.content}</p>
                          <button
                            title="Fun emoji action"
                            className="ml-2 text-xl hover:scale-125 transition-transform"
                            onClick={() => alert('🎉 Emoji fun!')}
                          >
                            🎉
                          </button>
                        </div>
                      )}
                      
                      {/* Post Image */}
                      {post.imageUrl && (
                        <div className="mt-3 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/60">
                          <img 
                            src={getFullUrl(post.imageUrl)}
                            alt="Post" 
                            className="w-full h-auto max-h-[min(80vh,48rem)] object-contain"
                            loading="lazy"
                            decoding="async"
                            onDoubleClick={() => setFullScreenImage(post.imageUrl)}
                          />
                        </div>
                      )}
                      
                      {/* Post Video */}
                      {post.videoUrl && (
                        <div className="mt-3 rounded-lg overflow-hidden">
                          <video 
                            src={getFullUrl(post.videoUrl)}
                            controls 
                            preload="metadata"
                            className="w-full h-auto"
                          />
                        </div>
                      )}
                      
                      {/* Action Buttons */}
                      <div className="flex items-center gap-4 mt-3 border-t border-gray-200 dark:border-gray-700 pt-3">
                        <button
                          onClick={() => toggleLike(post.id)}
                          className={`flex items-center space-x-1 px-3 py-1 rounded-md transition ${
                            likedPosts.has(post.id)
                              ? 'bg-red-100 dark:bg-red-900 text-red-600 dark:text-red-400' 
                              : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600'
                          }`}
                        >
                          <span>👍</span>
                          <span>{post.likes || 0}</span>
                        </button>
                        <button
                          onClick={() => toggleComments(post.id)}
                          className="flex items-center space-x-1 px-3 py-1 rounded-md bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600 transition"
                        >
                          <span>💬</span>
                          <span>{post.comments || 0}</span>
                        </button>
                        <span className="text-sm text-gray-500 ml-auto">
                          {new Date(post.createdAt).toLocaleDateString()}
                        </span>
                      </div>

                      {/* Comments Section */}
                      {expandedComments.has(post.id) && (
                        <div className="mt-4 border-t border-gray-200 dark:border-gray-700 pt-4">
                          {/* Comment Input */}
                          <div className="flex gap-2 mb-4">
                            <input
                              type="text"
                              value={commentInputs[post.id] || ''}
                              onChange={(e) => setCommentInputs({ ...commentInputs, [post.id]: e.target.value })}
                              onKeyPress={(e) => e.key === 'Enter' && handleComment(post.id)}
                              placeholder="Shkruaj një koment..."
                              className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                            <button
                              onClick={() => handleComment(post.id)}
                              disabled={!commentInputs[post.id]?.trim()}
                              className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
                            >
                              Dërgo
                            </button>
                          </div>

                          {/* Comments List */}
                          <div className="space-y-3">
                            {postComments[post.id]?.length > 0 ? (
                              postComments[post.id].map((comment) => (
                                <div key={comment.id} className="flex gap-3 bg-gray-50 dark:bg-gray-700 p-3 rounded-lg">
                                  <div className="flex-shrink-0">
                                    <div className="w-8 h-8 bg-gradient-to-br from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white text-sm font-bold">
                                      {comment.User?.firstName?.[0] || 'U'}
                                    </div>
                                  </div>
                                  <div className="flex-1">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className="font-semibold text-gray-900 dark:text-white text-sm inline-flex items-center gap-1">
                                        {comment.User ? `${comment.User.firstName} ${comment.User.lastName}` : 'I panjohur'}
                                        <VerifiedBadge verified={comment.User?.verified} size="sm" />
                                      </span>
                                      <span className="text-xs text-gray-500 dark:text-gray-400">
                                        {new Date(comment.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                    </div>
                                    <p className="text-gray-800 dark:text-gray-200 text-sm">{comment.content}</p>
                                  </div>
                                </div>
                              ))
                            ) : (
                              <p className="text-center text-gray-500 dark:text-gray-400 text-sm py-4">
                                Nuk ka komente ende. Bëhu i pari që komenton!
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-center text-gray-500 py-8">{t('Nuk ka postime ende')}</p>
                )}
              </div>
            )}

            {activeTab === 'tournaments' && isAthlete && (
              <ProfileTournaments
                tournaments={tournamentSummary.tournaments}
                totals={tournamentSummary.totals}
              />
            )}

            {activeTab === 'club-tournaments' && showClubTournaments && (
              <div className="space-y-3">
                <h2 className="text-xl font-bold">{t('Statistikat e turneve të klubit')}</h2>
                {clubTournamentEntries.length ? clubTournamentEntries.map((entry) => (
                  <article key={entry.id} className="rounded-xl border border-[var(--xt-color-border)] bg-[var(--xt-color-surface)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-bold">{entry.Tournament?.name || entry.clubName}</h3><p className="text-sm text-[var(--xt-color-text-muted)]">{entry.Tournament?.season || ''}{entry.groupName ? ` · ${t('Grupi')} ${entry.groupName}` : ''}</p></div><strong>{entry.points || 0} {t('Pkt')}</strong></div>
                    <div className="mt-3 grid grid-cols-4 gap-2 text-center text-sm">{[[t('Ndeshje'), entry.played], [t('Fitore'), entry.wins], [t('Gola'), entry.goalsFor], [t('Pikë'), entry.points]].map(([label, value]) => <div key={label} className="rounded-lg bg-[var(--xt-color-surface-raised)] p-2"><span className="block text-xs text-[var(--xt-color-text-muted)]">{label}</span><strong>{value || 0}</strong></div>)}</div>
                    {entry.playerStats?.length ? <div className="mt-3 border-t border-[var(--xt-color-border)] pt-3"><h4 className="mb-2 font-semibold">{t('Statistikat e lojtarëve')}</h4><ul className="space-y-1 text-sm">{entry.playerStats.map((player) => <li key={player.id} className="flex justify-between gap-3"><span>{player.athleteName}</span><span>{player.goals} {t('gola')} · {player.assists} {t('asiste')}</span></li>)}</ul></div> : null}
                  </article>
                )) : <p className="rounded-lg border border-dashed border-[var(--xt-color-border)] p-5 text-sm text-[var(--xt-color-text-muted)]">{t('Nuk ka ende statistika turnesh të lidhura me profilin e klubit.')}</p>}
              </div>
            )}

            {activeTab === 'gallery' && (
              <ProfileGalleryPanel
                gallery={gallery}
                isOwner={isOwner}
                selectedGalleryImage={selectedGalleryImage}
                setSelectedGalleryImage={setSelectedGalleryImage}
                onDeleteItem={handleDeleteGalleryItem}
                onSetAsProfilePhoto={setAsProfilePhoto}
              />
            )}

            {activeTab === 'videos' && (
              <div className="space-y-8">
                <MediaSection
                  context={String(profile?.role || '').toLowerCase() === 'club' ? 'club' : 'player'}
                  entityId={profile.userId || profile.id || id}
                  canManage={isOwner}
                  title="Video YouTube"
                  defaults={{
                    playerId: String(profile?.role || '').toLowerCase() === 'athlete' ? (profile.userId || profile.id) : undefined,
                    clubId: String(profile?.role || '').toLowerCase() === 'club' ? (profile.userId || profile.id) : undefined,
                  }}
                />
                {profile?.liveVideos?.length > 0 && (
                  <div>
                    <h3 className="text-xl font-bold mb-2">{t('Video LIVE')}</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {profile.liveVideos.map((video, idx) => (
                        <div key={idx} className="bg-gray-100 dark:bg-gray-700 rounded-lg overflow-hidden shadow">
                          <video src={getFullUrl(video.url)} controls poster={getFullUrl(video.thumbnail)} className="w-full h-auto" />
                          <div className="p-3">
                            <h4 className="text-lg font-semibold text-gray-900 dark:text-white">{video.title}</h4>
                            <span className="text-xs text-gray-500">{video.duration} min</span>
                            <span className="block text-xs text-gray-400 mt-1">{new Date(video.date).toLocaleDateString()}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <h3 className="text-xl font-bold mb-2">{t('Video të ngarkuara')}</h3>
                  <Videos userId={id} onlyUserVideos />
                </div>
              </div>
            )}

            {activeTab === 'highlights' && (
              <MediaSection
                context={String(profile?.role || '').toLowerCase() === 'club' ? 'club' : 'player'}
                entityId={profile.userId || profile.id || id}
                canManage={isOwner}
                title="Highlights & Gola"
                categoryFilter="match_highlight,goal"
                defaultCategory="match_highlight"
                defaults={{
                  playerId: String(profile?.role || '').toLowerCase() === 'athlete' ? (profile.userId || profile.id) : undefined,
                  clubId: String(profile?.role || '').toLowerCase() === 'club' ? (profile.userId || profile.id) : undefined,
                  category: 'match_highlight',
                }}
              />
            )}

            {activeTab === 'about' && (
              <div className="space-y-6">
                {/* Transfer History */}
                {(profile.role === 'athlete' ||
                  profile.role === 'coach' ||
                  profile.role === 'trajner' ||
                  profile.role === 'club') && (
                  <TransferHistory
                    userId={profile.userId || profile.id}
                    isOwner={isOwner}
                    onChanged={() => {
                      profileAPI.getProfile(id).then((res) => setProfile(res.data)).catch(() => {});
                    }}
                  />
                )}

                {profile.bio && (
                  <div>
                    <h3 className="font-semibold text-lg mb-2">{t('Bio')}</h3>
                    <p className="text-gray-600 dark:text-gray-400">{profile.bio}</p>
                  </div>
                )}
                
                <div>
                  <h3 className="font-semibold text-lg mb-2">{t('Informacion')}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {profile.city && (
                      <div className="flex items-center gap-2">
                        <span className="text-gray-500">📍</span>
                        <span>{profile.city}{profile.country && `, ${profile.country}`}</span>
                      </div>
                    )}
                    {profile.position && (
                      <div className="flex items-center gap-2">
                        <span className="text-gray-500">⚽</span>
                        <span>{profile.position}</span>
                      </div>
                    )}
                    {profile.club && (
                      <div className="flex items-center gap-2">
                        <span className="text-gray-500">🏆</span>
                        {profile.clubLogo ? (
                          <img
                            src={getFullUrl(profile.clubLogo)}
                            alt={profile.club}
                            className="w-6 h-6 rounded-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <ClubBadge clubName={profile.club} size="sm" />
                        )}
                        {profile.clubId ? (
                          <Link
                            to={`/profile/${profile.clubId}`}
                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                          >
                            {profile.club}
                          </Link>
                        ) : (
                          <span>{profile.club}</span>
                        )}
                      </div>
                    )}
                    {profile.stats?.preferredFoot && (
                      <div className="flex items-center gap-2">
                        <span className="text-gray-500">🦶</span>
                        <span>Preferred Foot: {profile.stats.preferredFoot}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'stats' && (
              <div className="space-y-6">
                <div>
                  <h2 className="mb-4 text-lg font-semibold">{t('Sezoni dhe garat')}</h2>
                  {profile.statisticsSource === 'matches' ? (
                    <p className="mb-3 text-sm text-[var(--xt-color-text-muted)]">{t('Totali i karrierës është te CV. Këtu është ndarja pa e përsëritur atë.')}</p>
                  ) : (
                    <p className="xt-empty-state rounded-lg border border-dashed border-[var(--xt-color-border-strong)] px-4 py-8 text-sm">{t('Ende nuk ka statistika nga ndeshjet.')}</p>
                  )}
                  {profile.statisticsSource === 'matches' && profile.performance?.season && Number(profile.performance.career?.appearances) !== Number(profile.performance.season?.appearances) && (
                  <div className="mb-6">
                    <h3 className="mb-3 text-base font-semibold">{t('Sezoni aktual')}</h3>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {[
                        ['Ndeshje', profile.performance.season.appearances],
                        ['Minuta', profile.performance.season.minutes],
                        ['Gola', profile.performance.season.goals],
                        ['Asiste', profile.performance.season.assists],
                        ['Kartona', (Number(profile.performance.season.yellowCards) || 0) + (Number(profile.performance.season.redCards) || 0)],
                        ['Vlerësimi', profile.performance.season.rating],
                      ].filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => (
                        <div className="xt-stat-card" key={label}>
                          <div className="text-2xl font-bold tabular-nums text-[var(--xt-color-gold-bright)]">{value}</div>
                          <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-[var(--xt-color-text-muted)]">{label}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                  )}
                  {profile.statisticsSource === 'matches' && Number(profile.performance?.career?.appearances) === Number(profile.performance?.season?.appearances) && (
                    <p className="mb-4 text-sm text-[var(--xt-color-text-muted)]">{t('Të gjitha ndeshjet e regjistruara janë të sezonit aktual, prandaj totali është vetëm te CV.')}</p>
                  )}
                  {Array.isArray(profile.performance?.competitions) && profile.performance.competitions.length > 1 && (
                    <div className="mt-6">
                      <h3 className="mb-3 text-base font-semibold">{t('Sipas garës')}</h3>
                      <div className="space-y-2">
                        {profile.performance.competitions.map((row) => (
                          <div key={`${row.id || row.name}`} className="rounded-lg border border-[var(--xt-color-border)] p-3 text-sm">
                            <p className="font-semibold">{row.name}</p>
                            <p className="text-[var(--xt-color-text-muted)]">
                              {[row.season, `${row.appearances} ndeshje`, `${row.goals} gola`, `${row.assists} asiste`, row.rating != null ? `vlerësim ${row.rating}` : null].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'contact' && (
              <div className="space-y-4">
                {isOwner && (profile.User?.email || profile.email) && (
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="text-[var(--xt-color-gold-bright)]">Email</span>
                    <span>{profile.User?.email || profile.email}</span>
                  </div>
                )}
                {profile.contact?.email && (
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="text-[var(--xt-color-gold-bright)]">Email</span>
                    <a className="text-[var(--xt-color-gold-bright)] hover:underline" href={`mailto:${profile.contact.email}`}>{profile.contact.email}</a>
                  </div>
                )}
                {profile.contact?.phone && (
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">📱</span>
                    <span>{profile.contact.phone}</span>
                  </div>
                )}
                {profile.contact?.instagram && (
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">📷</span>
                    <a href={`https://instagram.com/${profile.contact.instagram.replace('@', '')}`} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      {profile.contact.instagram}
                    </a>
                  </div>
                )}
                {profile.contact?.twitter && (
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">🐦</span>
                    <a href={`https://twitter.com/${profile.contact.twitter.replace('@', '')}`} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      {profile.contact.twitter}
                    </a>
                  </div>
                )}
                {profile.contact?.facebook && (
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">👤</span>
                    <a href={profile.contact.facebook.startsWith('http') ? profile.contact.facebook : `https://facebook.com/${profile.contact.facebook}`} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      Profili në Facebook
                    </a>
                  </div>
                )}
                {!(isOwner && (profile.User?.email || profile.email)) && !profile.contact?.email && !profile.contact?.phone && !profile.contact?.instagram && !profile.contact?.twitter && !profile.contact?.facebook && (
                  <p className="text-center text-gray-500 py-8">No contact information available</p>
                )}
              </div>
            )}

            {activeTab === 'sponsors' && isOwner && (
              <ProfileSponsorsPanel
                sponsorList={sponsorList}
                sponsorLoading={sponsorLoading}
                editingSponsorId={editingSponsorId}
                editingSponsor={editingSponsor}
                setEditingSponsor={setEditingSponsor}
                onEdit={handleEditSponsor}
                onCancelEdit={handleCancelEditSponsor}
                onSave={handleSaveSponsor}
                onDelete={handleDeleteSponsor}
              />
            )}
          </div>
        </div>
      </div>

      {followListMode && id && (
        <FollowListModal
          userId={id}
          mode={followListMode}
          onClose={() => setFollowListMode(null)}
        />
      )}

      <ParentVerificationModal
        open={parentVerifyOpen}
        onClose={() => {
          setParentVerifyOpen(false);
          // Refresh profile so Prindi badge updates after parent confirms later
          if (id) {
            profileAPI.getProfile(id).then((res) => setProfile(res.data)).catch(() => {});
          }
        }}
      />

      {clubVerifyHintOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/50"
          onClick={() => setClubVerifyHintOpen(false)}
        >
          <div
            className="bg-white dark:bg-gray-800 rounded-xl shadow-xl max-w-md w-full p-5 border border-gray-200 dark:border-gray-700"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2">Verifikimi i klubit</h3>
            <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
              Badge <strong>Klubi</strong> aktivizohet kur klubi të pranon në skuadër (roster).
              Nëse ke zgjedhur klubin në profil, prit miratimin nga klubi — ose përditëso klubin te Edit Profile.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setClubVerifyHintOpen(false);
                  setEditOpen(true);
                }}
                className="flex-1 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold"
              >
                Edit Profile
              </button>
              <button
                type="button"
                onClick={() => setClubVerifyHintOpen(false)}
                className="flex-1 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm"
              >
                Mbyll
              </button>
            </div>
          </div>
        </div>
      )}

      {editOpen && profile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-60">
          <div className="xt-edit-profile-modal relative w-full max-w-2xl rounded-lg bg-white p-6 shadow-lg">
            <button
              className="absolute top-2 right-2 text-2xl text-gray-500 hover:text-gray-800"
              onClick={() => setEditOpen(false)}
              aria-label="Mbyll"
            >
              &times;
            </button>
            <EditProfile
              user={profile}
              onClose={async (saved) => {
                setEditOpen(false);
                if (!saved) return;
                try {
                  const res = await profileAPI.getProfile(id);
                  setProfile(res.data);
                  setAvatarBroken(false);
                  if (typeof refreshUser === 'function') await refreshUser();
                } catch (err) {
                  console.error('Refresh profile after edit failed:', err);
                }
              }}
            />
          </div>
        </div>
      )}

      {showVideoCall && profile && (
        <VideoCallSimple
          targetUser={{
            id: profile.id,
            firstName: profile.firstName,
            lastName: profile.lastName,
            profilePhoto: profile.profilePhoto
          }}
          onClose={() => setShowVideoCall(false)}
        />
      )}

      {/* Full Screen Image Modal */}
      {fullScreenImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-90"
          onClick={() => setFullScreenImage(null)}
          role="presentation"
        >
          <img
            src={fullScreenImage}
            alt="Preview"
            className="max-h-[90vh] max-w-[90vw] rounded-lg shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            className="absolute top-6 right-8 text-white text-3xl font-bold bg-black bg-opacity-40 rounded-full px-4 py-2 hover:bg-opacity-60"
            onClick={(e) => {
              e.stopPropagation();
              setFullScreenImage(null);
            }}
            aria-label="Close"
          >
            ×
          </button>
        </div>
      )}

      {/* Modal për live stream */}
      {isOwner && showLiveModal && (
        createPortal(<div className="fixed inset-0 bg-black bg-opacity-60 flex items-start md:items-center justify-center z-[1000] overflow-y-auto p-3 sm:p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-4 sm:p-6 w-full max-w-md my-4 max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <h2 className="text-xl font-bold mb-4">Nis transmetim live</h2>
            <form onSubmit={handleStartLiveStream}>
              <div className="mb-3">
                <label className="block text-sm font-medium mb-1">Titulli</label>
                <input type="text" value={liveTitle} onChange={e => setLiveTitle(e.target.value)} required className="w-full px-3 py-2 border rounded" />
              </div>
              <div className="mb-3">
                <label className="block text-sm font-medium mb-1">Përshkrimi</label>
                <textarea value={liveDescription} onChange={e => setLiveDescription(e.target.value)} className="w-full px-3 py-2 border rounded" />
              </div>
              <div className="mb-3">
                <label className="block text-sm font-medium mb-1">Publik</label>
                <input type="checkbox" checked={liveIsPublic} onChange={e => setLiveIsPublic(e.target.checked)} />
              </div>
              <button
                type="button"
                onClick={handleOpenCameraFirst}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-medium mt-1"
              >
                {cameraReady ? 'Kamera gati' : 'Hap kamerën fillimisht'}
              </button>
              {cameraStream ? (
                <div className="mt-3">
                  <video ref={livePreviewRef} autoPlay muted playsInline className="w-full rounded border" />
                </div>
              ) : null}
              <button type="submit" className="bg-red-600 hover:bg-red-700 text-white px-6 py-2 rounded-lg font-medium mt-2">Nis LIVE</button>
              <button type="button" onClick={() => { stopCameraPreview(); setShowLiveModal(false); }} className="ml-2 bg-gray-300 hover:bg-gray-400 text-gray-800 px-4 py-2 rounded-lg font-medium mt-2">Anulo</button>
            </form>

            {liveStreamId ? (
              <>
                {/* Share Link */}
                <button
                  onClick={() => {
                    const link = getLiveStreamShareLink(liveStreamId);
                    navigator.clipboard.writeText(link);
                    alert('Linku u kopjua!');
                  }}
                  style={{ marginTop: '10px', padding: '8px 16px', background: '#007bff', color: '#fff', border: 'none', borderRadius: '4px' }}
                >
                  Kopjo Linkun e Stream-it
                </button>

                {/* Chat Live */}
                <LiveStreamChat streamId={liveStreamId} userId={userId} />

                {/* Reactions/Emoji */}
                <LiveStreamReactions streamId={liveStreamId} userId={userId} />

                {/* Invite Guests */}
                <LiveStreamGuests streamId={liveStreamId} userId={userId} />
              </>
            ) : null}
          </div>
        </div>, document.body)
      )}

        </div>
        </div>

      </div>
  );
}
export default Profile;
