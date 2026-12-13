import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { profileAPI, clubMembersAPI, ligaAPI } from '../services/api';
import EditAthleteProfile from './profiles/edit/EditAthleteProfile';
import EditCoachProfile from './profiles/edit/EditCoachProfile';
import EditLigaProfile from './profiles/edit/EditLigaProfile';
import EditFederationProfile from './profiles/edit/EditFederationProfile';
import AcademyScheduleEditor from './AcademyScheduleEditor';
import EditClubProfile from './profiles/edit/EditClubProfile';
import EditBusinessProfile from './profiles/edit/EditBusinessProfile';
import EditManagerProfile from './profiles/edit/EditManagerProfile';
import EditRefereeProfile from './profiles/edit/EditRefereeProfile';
import EditScoutProfile from './profiles/edit/EditScoutProfile';
import { useLocale } from '../contexts/LocaleContext';

const EditProfile = ({ user, onClose }) => {
  const { t } = useLocale();
  const location = useLocation();
  const initialPath = useRef(location.pathname);

  useEffect(() => {
    if (location.pathname !== initialPath.current) {
      onClose();
    }
  }, [location.pathname, onClose]);

  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const [ligaUser, setLigaUser] = useState(user);

  useEffect(() => {
    let cancelled = false;
    if (user?.role !== 'liga') {
      setLigaUser(user);
      return undefined;
    }
    ligaAPI
      .getLiga(user.id)
      .then((res) => {
        if (!cancelled) setLigaUser({ ...user, ...res.data });
      })
      .catch(() => {
        if (!cancelled) setLigaUser(user);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleSave = async (form) => {
    setLoading(true);
    try {
      if (user.role === 'liga') {
        await ligaAPI.updateLiga(form);
      } else {
        await profileAPI.updateProfile(form);
        if (user.role === 'athlete') {
          const oldClubId = String(user.clubId || '');
          const newClubId = String(form.get('clubId') || '');
          const oldName = String(user.club || '').trim().toLowerCase();
          const newName = String(form.get('club') || '').trim().toLowerCase();
          const changed = oldClubId && newClubId ? oldClubId !== newClubId : oldName !== newName;
          if ((newClubId || newName) && changed) {
            try {
              await clubMembersAPI.requestMembership({
                clubId: form.get('clubId') || undefined,
                clubName: form.get('club') || undefined,
                position: form.get('position') || undefined,
                jerseyNumber: JSON.parse(form.get('stats') || '{}').jerseyNumber || undefined,
              });
            } catch {
              /* membership request may fail if already pending */
            }
          }
        }
      }
      setLoading(false);
      onClose(true);
    } catch {
      setLoading(false);
      setErrors({ general: t('Gabim gjatë ruajtjes së profilit.') });
    }
  };

  return (
    <div className="xt-edit-profile-modal">
      <div className="space-y-6 max-h-[70vh] overflow-y-auto pr-2">
        {user.role === 'athlete' && (
          <EditAthleteProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {(user.role === 'coach' || user.role === 'trajner') && (
          <EditCoachProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'liga' && (
          <EditLigaProfile user={ligaUser} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'federation' && (
          <EditFederationProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'club' && <AcademyScheduleEditor />}
        {user.role === 'club' && (
          <EditClubProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'business' && (
          <EditBusinessProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'media' && (
          <EditBusinessProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'manager' && (
          <EditManagerProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'referee' && (
          <EditRefereeProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
        {user.role === 'scout' && (
          <EditScoutProfile user={user} onSave={handleSave} loading={loading} errors={errors} />
        )}
      </div>
      <div className="mt-6 flex justify-end gap-3 border-t border-gray-200 pt-4">
        <button
          type="button"
          onClick={onClose}
          className="xt-edit-cancel rounded px-6 py-2 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={loading}
        >
          {t('Anulo')}
        </button>
      </div>
    </div>
  );
};

export default EditProfile;
