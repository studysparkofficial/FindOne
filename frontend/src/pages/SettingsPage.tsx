import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { deleteMyAccount, saveMyProfile } from '../services/api';
import type { UserProfile } from '../types';

export function SettingsPage() {
  const navigate = useNavigate();
  const { profile, setProfileOptimistic, clearUserLocalCache, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saveSeqRef = useRef(0);
  const lastSyncedProfileRef = useRef<UserProfile | null>(null);

  const toggleSetting = (
    field: 'isDiscoverable' | 'consentAiMatching' | 'showOnlineStatus',
  ) => {
    if (!profile) return;
    setError(null);

    if (saveSeqRef.current === 0 || !lastSyncedProfileRef.current) {
      lastSyncedProfileRef.current = profile;
    }

    const nextValue = !profile[field];
    const optimisticProfile: UserProfile = {
      ...profile,
      isDiscoverable: field === 'isDiscoverable' ? nextValue : profile.isDiscoverable,
      consentDiscoverable:
        field === 'isDiscoverable'
          ? nextValue || profile.consentDiscoverable
          : profile.consentDiscoverable,
      consentAiMatching:
        field === 'consentAiMatching' ? nextValue : profile.consentAiMatching,
      showOnlineStatus: field === 'showOnlineStatus' ? nextValue : profile.showOnlineStatus,
    };

    // Flip UI state immediately without waiting for network roundtrip
    setProfileOptimistic(optimisticProfile);
    const seq = ++saveSeqRef.current;

    void saveMyProfile({
      displayName: optimisticProfile.displayName,
      avatarUrl: optimisticProfile.avatarUrl,
      avatarType: optimisticProfile.avatarType,
      goalsText: optimisticProfile.goalsText,
      experienceText: optimisticProfile.experienceText,
      interests: optimisticProfile.interests,
      connectionPreferences: optimisticProfile.connectionPreferences,
      commitmentLevel: optimisticProfile.commitmentLevel,
      availability: optimisticProfile.availability,
      isDiscoverable: optimisticProfile.isDiscoverable,
      consentDiscoverable: optimisticProfile.consentDiscoverable,
      consentAiMatching: optimisticProfile.consentAiMatching,
      showOnlineStatus: optimisticProfile.showOnlineStatus,
    })
      .then((res) => {
        if (seq === saveSeqRef.current) {
          lastSyncedProfileRef.current = res.profile;
          setProfileOptimistic(res.profile);
        }
      })
      .catch((err) => {
        if (seq === saveSeqRef.current) {
          if (lastSyncedProfileRef.current) {
            setProfileOptimistic(lastSyncedProfileRef.current);
          }
          setError(err instanceof Error ? err.message : 'Unable to update settings');
        }
      });
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteMyAccount();
      clearUserLocalCache();
      await logout();
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account right now');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF]">
          Settings &amp; Privacy
        </h1>
        <p className="mt-1 text-sm text-[#5A5B70] dark:text-[#85869C]">
          You are always in control of your visibility and data.
        </p>

        {error && (
          <div className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="mt-7 space-y-5">
          {/* Privacy Controls */}
          <section className="glass-panel space-y-4 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#85869C]">
              <ShieldCheck className="h-4 w-4 text-[#B9A4FA]" />
              Discovery &amp; Privacy
            </h2>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Profile Discoverability
                </p>
                <p className="text-xs text-[#85869C]">
                  Pause discovery anytime without losing your connections or messages.
                </p>
              </div>
              <button
                type="button"
                disabled={!profile}
                onClick={() => toggleSetting('isDiscoverable')}
                className={`min-h-[34px] w-14 rounded-full p-1 transition ${
                  profile?.isDiscoverable ? 'bg-[#B9A4FA]' : 'bg-white/15'
                }`}
                aria-pressed={profile?.isDiscoverable}
              >
                <div
                  className={`h-6 w-6 rounded-full bg-[#10111A] transition-transform duration-150 ${
                    profile?.isDiscoverable ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Show Online Status
                </p>
                <p className="text-xs text-[#85869C]">
                  Allow your connections to see when you are online in Messages.
                </p>
              </div>
              <button
                type="button"
                disabled={!profile}
                onClick={() => toggleSetting('showOnlineStatus')}
                className={`min-h-[34px] w-14 rounded-full p-1 transition ${
                  profile?.showOnlineStatus ? 'bg-[#B9A4FA]' : 'bg-white/15'
                }`}
                aria-pressed={profile?.showOnlineStatus}
              >
                <div
                  className={`h-6 w-6 rounded-full bg-[#10111A] transition-transform duration-150 ${
                    profile?.showOnlineStatus ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Appearance
                </p>
                <p className="text-xs text-[#85869C]">
                  Current theme: {theme === 'dark' ? 'Midnight Dark' : 'Soft Light'}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="min-h-[40px] rounded-full border border-black/10 px-4 text-xs font-medium dark:border-white/15"
              >
                Switch to {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
            </div>
          </section>

          {/* AI Transparency */}
          <section className="glass-panel rounded-3xl border border-[#B9A4FA]/20 p-6">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#7C5DFA] dark:text-[#B9A4FA]">
              <Sparkles className="h-4 w-4" />
              How FindOne AI Uses Your Information
            </h2>
            <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
              <li>
                • Your goals, experience, interests, and connection preferences are converted into
                semantic vector embeddings to find people with aligned ambitions.
              </li>
              <li>
                • Match explanations are generated strictly from information you and your match
                explicitly shared — we never fabricate personal facts.
              </li>
              <li>
                • Your private messages are never used for AI matching or training.
              </li>
            </ul>
          </section>

          {/* Session & Account Deletion */}
          <section className="glass-panel space-y-4 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-black/10 px-5 text-sm font-medium text-[#10111A] dark:border-white/15 dark:text-[#F4EFFF]"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>

            <div className="border-t border-black/10 pt-4 dark:border-white/10">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 text-xs font-medium text-rose-400 hover:underline"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete Account &amp; All Data
                </button>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-rose-300">
                    This permanently deletes your profile, embeddings, and connection history.
                  </p>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="min-h-[40px] rounded-full border border-white/15 px-4 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleDeleteAccount}
                      className="min-h-[40px] rounded-full bg-rose-500 px-4 text-xs font-semibold text-white"
                    >
                      Confirm Permanent Deletion
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
