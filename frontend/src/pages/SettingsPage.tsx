import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Crown, LogOut, ShieldBan, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { useTheme } from '../context/ThemeContext';
import {
  deleteMyAccount,
  fetchBlockedUsers,
  saveMyProfile,
  unblockUserAccount,
} from '../services/api';
import type { BlockedUserItem, UserProfile } from '../types';

export function SettingsPage() {
  const navigate = useNavigate();
  const { firebaseUser, profile, entitlement, setProfileOptimistic, clearUserLocalCache, logout } =
    useAuth();
  const {
    soundEnabled,
    setSoundEnabled,
    browserPushEnabled,
    setBrowserPushEnabled,
    browserPushPermission,
    requestBrowserPushPermission,
  } = useNotifications();
  const { theme, toggleTheme } = useTheme();
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserItem[]>([]);
  const [loadingBlocked, setLoadingBlocked] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const saveSeqRef = useRef(0);
  const lastSyncedProfileRef = useRef<UserProfile | null>(null);

  useEffect(() => {
    if (!firebaseUser) {
      setBlockedUsers([]);
      return;
    }
    let active = true;
    setLoadingBlocked(true);
    fetchBlockedUsers()
      .then((list) => {
        if (active) setBlockedUsers(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingBlocked(false);
      });
    return () => {
      active = false;
    };
  }, [firebaseUser]);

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
      age: optimisticProfile.age ?? null,
      gender: optimisticProfile.gender ?? 'unspecified',
      roleStatus: optimisticProfile.roleStatus ?? 'unspecified',
      country: optimisticProfile.country ?? '',
      state: optimisticProfile.state ?? '',
      city: optimisticProfile.city ?? '',
      locationVisibility: optimisticProfile.locationVisibility ?? 'state_country',
      goalsText: optimisticProfile.goalsText,
      experienceText: optimisticProfile.experienceText,
      interests: optimisticProfile.interests,
      connectionPreferences: optimisticProfile.connectionPreferences,
      commitmentLevel: optimisticProfile.commitmentLevel,
      availability: optimisticProfile.availability,
      preferredLanguage: optimisticProfile.preferredLanguage ?? 'en',
      profilePrompts: optimisticProfile.profilePrompts ?? [],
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

  const handleToggleBrowserPush = async () => {
    if (browserPushPermission === 'unsupported') return;
    if (browserPushEnabled) {
      setBrowserPushEnabled(false);
      return;
    }
    if (browserPushPermission === 'granted') {
      setBrowserPushEnabled(true);
      return;
    }
    await requestBrowserPushPermission();
  };

  const handleUnblock = async (userId: string) => {
    setUnblockingId(userId);
    setError(null);
    try {
      await unblockUserAccount(userId);
      setBlockedUsers((prev) => prev.filter((item) => item.userId !== userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unblock user right now');
    } finally {
      setUnblockingId(null);
    }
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

  const switchTrackOff = 'bg-[#CFCBE0] dark:bg-white/20';
  const switchTrackOn = 'bg-[#B9A4FA]';
  const switchThumb = 'h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-150 dark:bg-[#10111A]';

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF]">
          Settings &amp; Privacy
        </h1>
        <p className="mt-1 text-sm text-[#5A5B70] dark:text-[#85869C]">
          You are always in control of your visibility, alerts, and data.
        </p>

        {error && (
          <div className="mt-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="mt-7 space-y-5">
          {/* Membership & Explorer Trial */}
          <section className="glass-panel rounded-3xl border border-[#B9A4FA]/25 p-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#7C5DFA] dark:text-[#B9A4FA]">
                  <Crown className="h-4 w-4" />
                  Membership &amp; Explorer Trial
                </h2>
                <p className="mt-1.5 text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  {entitlement.isPlusActive
                    ? 'FindOne Plus Active'
                    : entitlement.isTrialActive
                      ? `3-Day Free Explorer Trial · ${
                          entitlement.trialHoursRemaining >= 24
                            ? `${entitlement.trialDaysRemaining} day${
                                entitlement.trialDaysRemaining === 1 ? '' : 's'
                              } left`
                            : `${Math.max(1, entitlement.trialHoursRemaining)}h left`
                        }`
                      : 'Free Plan · Explorer Trial ended'}
                </p>
                <p className="mt-0.5 text-xs text-[#5A5B70] dark:text-[#85869C]">
                  {entitlement.isPlusActive && entitlement.plusExpiresAt
                    ? `Active through ${new Date(entitlement.plusExpiresAt).toLocaleDateString()}.`
                    : entitlement.isTrialActive
                      ? 'Gender, country, and state discovery filters are unlocked during your trial.'
                      : 'Goal matching remains free. Upgrade to FindOne Plus for gender & location filters.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/plus')}
                className="min-h-[44px] shrink-0 whitespace-nowrap rounded-full bg-[#B9A4FA] px-5 text-xs font-semibold text-[#10111A] transition hover:bg-[#D5C9FC]"
              >
                {entitlement.isPlusActive ? 'Manage Plus' : 'Explore FindOne Plus'}
              </button>
            </div>
          </section>

          {/* Privacy Controls */}
          <section className="glass-panel space-y-4 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
              <ShieldCheck className="h-4 w-4 text-[#7C5DFA] dark:text-[#B9A4FA]" />
              Discovery &amp; Privacy
            </h2>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Profile Discoverability
                </p>
                <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                  Pause discovery anytime without losing your connections or messages.
                </p>
              </div>
              <button
                type="button"
                disabled={!profile}
                onClick={() => toggleSetting('isDiscoverable')}
                aria-label="Toggle Profile Discoverability"
                className={`min-h-[34px] w-14 shrink-0 rounded-full p-1 transition ${
                  profile?.isDiscoverable ? switchTrackOn : switchTrackOff
                }`}
                aria-pressed={Boolean(profile?.isDiscoverable)}
              >
                <div
                  className={`${switchThumb} ${
                    profile?.isDiscoverable ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  AI Semantic Matching
                </p>
                <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                  Generate semantic embeddings from your profile goals and interests for smarter matches.
                </p>
              </div>
              <button
                type="button"
                disabled={!profile}
                onClick={() => toggleSetting('consentAiMatching')}
                aria-label="Toggle AI Semantic Matching"
                className={`min-h-[34px] w-14 shrink-0 rounded-full p-1 transition ${
                  profile?.consentAiMatching ? switchTrackOn : switchTrackOff
                }`}
                aria-pressed={Boolean(profile?.consentAiMatching)}
              >
                <div
                  className={`${switchThumb} ${
                    profile?.consentAiMatching ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Show Online Status
                </p>
                <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                  Allow your connections to see when you are online in Messages.
                </p>
              </div>
              <button
                type="button"
                disabled={!profile}
                onClick={() => toggleSetting('showOnlineStatus')}
                aria-label="Toggle Show Online Status"
                className={`min-h-[34px] w-14 shrink-0 rounded-full p-1 transition ${
                  profile?.showOnlineStatus ? switchTrackOn : switchTrackOff
                }`}
                aria-pressed={Boolean(profile?.showOnlineStatus)}
              >
                <div
                  className={`${switchThumb} ${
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
                <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                  Current theme: {theme === 'dark' ? 'Midnight Dark' : 'Soft Light'}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="min-h-[40px] rounded-full border border-black/15 px-4 text-xs font-medium text-[#10111A] dark:border-white/15 dark:text-[#F4EFFF]"
              >
                Switch to {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
            </div>
          </section>

          {/* Notifications & Alerts */}
          <section className="glass-panel space-y-4 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
              <Bell className="h-4 w-4 text-[#7C5DFA] dark:text-[#B9A4FA]" />
              Notifications &amp; Alerts
            </h2>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Message &amp; Activity Sound
                </p>
                <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                  Play a subtle chime when a new message or connection alert arrives.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                aria-label="Toggle Message Sound"
                className={`min-h-[34px] w-14 shrink-0 rounded-full p-1 transition ${
                  soundEnabled ? switchTrackOn : switchTrackOff
                }`}
                aria-pressed={soundEnabled}
              >
                <div
                  className={`${switchThumb} ${
                    soundEnabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                  Browser Tab Alerts
                </p>
                <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                  {browserPushPermission === 'unsupported'
                    ? 'Desktop notifications are not supported in this browser.'
                    : browserPushPermission === 'denied'
                      ? 'Notifications are blocked in your browser site settings.'
                      : 'Show a desktop notification when new messages arrive while you are in another tab.'}
                </p>
              </div>
              <button
                type="button"
                disabled={browserPushPermission === 'unsupported'}
                onClick={() => void handleToggleBrowserPush()}
                aria-label="Toggle Browser Push Alerts"
                className={`min-h-[34px] w-14 shrink-0 rounded-full p-1 transition disabled:opacity-45 ${
                  browserPushEnabled && browserPushPermission === 'granted'
                    ? switchTrackOn
                    : switchTrackOff
                }`}
                aria-pressed={browserPushEnabled && browserPushPermission === 'granted'}
              >
                <div
                  className={`${switchThumb} ${
                    browserPushEnabled && browserPushPermission === 'granted'
                      ? 'translate-x-6'
                      : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Blocked Users */}
          <section className="glass-panel space-y-4 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
              <ShieldBan className="h-4 w-4 text-[#7C5DFA] dark:text-[#B9A4FA]" />
              Blocked Accounts ({blockedUsers.length})
            </h2>
            {loadingBlocked ? (
              <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">Loading blocked list...</p>
            ) : blockedUsers.length === 0 ? (
              <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                You haven&apos;t blocked anyone. Blocked users cannot see your profile or message you.
              </p>
            ) : (
              <ul className="space-y-3">
                {blockedUsers.map((item) => (
                  <li
                    key={item.userId}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-black/10 bg-black/[0.03] p-3 dark:border-white/10 dark:bg-white/[0.03]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <GeneratedAvatar
                        name={item.displayName}
                        avatarUrl={item.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[#10111A] dark:text-[#F4EFFF]">
                          {item.displayName}
                        </p>
                        <p className="text-[11px] text-[#5A5B70] dark:text-[#85869C]">
                          Blocked on {new Date(item.blockedAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={unblockingId === item.userId}
                      onClick={() => void handleUnblock(item.userId)}
                      className="min-h-[38px] shrink-0 rounded-full border border-black/15 px-4 text-xs font-medium text-[#10111A] transition hover:border-[#B9A4FA] dark:border-white/15 dark:text-[#F4EFFF]"
                    >
                      {unblockingId === item.userId ? 'Unblocking...' : 'Unblock'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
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
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-black/15 px-5 text-sm font-medium text-[#10111A] dark:border-white/15 dark:text-[#F4EFFF]"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>

            <div className="border-t border-black/10 pt-4 dark:border-white/10">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete Account &amp; All Data
                </button>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-rose-700 dark:text-rose-300">
                    This permanently deletes your profile, embeddings, and connection history.
                  </p>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="min-h-[40px] rounded-full border border-black/15 px-4 text-xs text-[#10111A] dark:border-white/15 dark:text-[#F4EFFF]"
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
