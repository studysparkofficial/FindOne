import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, CheckCircle2, Compass, HeartHandshake, RefreshCw, Sparkles } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AuthModal } from '../components/AuthModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { discoverMatch, sendConnectionRequest, skipMatch } from '../services/api';
import type { MatchProfile } from '../types';

export function DiscoverPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    firebaseUser,
    profile,
    loadingAuth,
    onboardingDraft,
    skippedIds,
    addSkippedId,
    pendingMatch,
    setPendingMatch,
    syncOnboardingToProfile,
  } = useAuth();
  const { refreshConnectionsCount } = useNotifications();

  const locationState = location.state as { initialMatch?: MatchProfile | null } | null;
  const hasRouteInitialMatch = Boolean(locationState && 'initialMatch' in locationState);
  const stateMatch = locationState?.initialMatch;

  const [match, setMatch] = useState<MatchProfile | null>(
    hasRouteInitialMatch ? (stateMatch ?? null) : (pendingMatch ?? null),
  );
  const [loading, setLoading] = useState<boolean>(!hasRouteInitialMatch && !pendingMatch);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [introMessage, setIntroMessage] = useState('');
  const [consentChecked, setConsentChecked] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentSuccess, setSentSuccess] = useState<string | null>(null);
  const [acceptedConv, setAcceptedConv] = useState<{ conversationId: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const skippedIdsRef = useRef<string[]>(skippedIds);
  useEffect(() => {
    skippedIdsRef.current = skippedIds;
  }, [skippedIds]);

  const initialFetchDoneRef = useRef<boolean>(hasRouteInitialMatch || Boolean(pendingMatch));
  const activeRequestIdRef = useRef<number>(0);

  const loadNextMatch = useCallback(
    async (extraExclude?: string) => {
      const requestId = ++activeRequestIdRef.current;
      setLoading(true);
      setError(null);
      setSentSuccess(null);
      setAcceptedConv(null);
      try {
        const exclude = extraExclude
          ? Array.from(new Set([...skippedIdsRef.current, extraExclude]))
          : skippedIdsRef.current;
        const res = await discoverMatch({
          draft: firebaseUser && profile ? undefined : onboardingDraft,
          excludeUserIds: exclude,
        });
        if (requestId !== activeRequestIdRef.current) return;
        setMatch(res.match);
        setPendingMatch(res.match);
      } catch (err) {
        if (requestId !== activeRequestIdRef.current) return;
        const raw = err instanceof Error ? err.message : '';
        if (/RESOURCE_EXHAUSTED|quota|rate.?limit|429|generativelanguage|openai|api key/i.test(raw)) {
          setMatch(null);
          setPendingMatch(null);
        } else {
          setError(raw || 'Unable to load matches right now.');
        }
      } finally {
        if (requestId === activeRequestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [firebaseUser, onboardingDraft, profile, setPendingMatch],
  );

  useEffect(() => {
    if (loadingAuth) return;
    if (initialFetchDoneRef.current) return;

    if (onboardingDraft.goalsText.trim() || profile?.goalsText.trim()) {
      initialFetchDoneRef.current = true;
      void loadNextMatch();
    } else {
      setLoading(false);
    }
  }, [loadNextMatch, loadingAuth, onboardingDraft.goalsText, profile?.goalsText]);

  const handleDiscoverAnother = async () => {
    if (!match || loading) return;
    const currentId = match.userId;
    addSkippedId(currentId);
    setPendingMatch(null);
    skipMatch(currentId).catch(() => undefined);
    await loadNextMatch(currentId);
  };

  const handleConnectClick = () => {
    if (!match) return;
    setPendingMatch(match);
    if (!firebaseUser) {
      setAuthModalOpen(true);
      return;
    }
    setConnectModalOpen(true);
  };

  const handleAuthSuccess = async () => {
    setAuthModalOpen(false);
    await syncOnboardingToProfile(true);
    setConnectModalOpen(true);
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!match) return;
    setSending(true);
    setError(null);
    try {
      if (!profile) {
        await syncOnboardingToProfile(consentChecked);
      }
      const res = await sendConnectionRequest(match.userId, introMessage.trim());
      if (res.autoAccepted && res.conversationId) {
        setAcceptedConv({ conversationId: res.conversationId, name: match.displayName });
        setSentSuccess(`You and ${match.displayName} are now connected!`);
      } else {
        setSentSuccess(`Connection request sent to ${match.displayName}.`);
      }
      void refreshConnectionsCount();
      setPendingMatch(null);
      setConnectModalOpen(false);
      setIntroMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send connection request');
    } finally {
      setSending(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
        {loading ? (
          <div className="glass-panel animate-pulse rounded-3xl border border-black/10 p-8 dark:border-white/10">
            <div className="mx-auto h-24 w-24 rounded-full bg-white/10" />
            <div className="mx-auto mt-5 h-6 w-40 rounded-full bg-white/10" />
            <div className="mt-6 h-24 rounded-2xl bg-white/10" />
            <div className="mt-4 h-20 rounded-2xl bg-white/10" />
          </div>
        ) : sentSuccess ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel rounded-3xl border border-[#B9A4FA]/25 p-8 text-center"
          >
            <CheckCircle2 className="mx-auto h-12 w-12 text-[#B9A4FA]" />
            <h2 className="mt-4 text-2xl font-semibold text-[#10111A] dark:text-[#F4EFFF]">
              {sentSuccess}
            </h2>
            <p className="mt-2 text-sm text-[#5A5B70] dark:text-[#85869C]">
              {acceptedConv
                ? 'Jump straight into your private conversation whenever you are ready.'
                : "We'll notify you as soon as they accept so you can start a private conversation."}
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              {acceptedConv && (
                <button
                  type="button"
                  onClick={() => navigate(`/messages?c=${encodeURIComponent(acceptedConv.conversationId)}`)}
                  className="min-h-[46px] rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] hover:bg-[#D5C9FC]"
                >
                  Message {acceptedConv.name}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (match?.userId) addSkippedId(match.userId);
                  void loadNextMatch(match?.userId);
                }}
                className={`min-h-[46px] rounded-full px-6 text-sm ${
                  acceptedConv
                    ? 'border border-black/10 font-medium text-[#5A5B70] dark:border-white/15 dark:text-[#F4EFFF]'
                    : 'bg-[#B9A4FA] font-semibold text-[#10111A] hover:bg-[#D5C9FC]'
                }`}
              >
                Discover Someone Else
              </button>
              <button
                type="button"
                onClick={() => navigate('/connections')}
                className="min-h-[46px] rounded-full border border-black/10 px-6 text-sm font-medium text-[#5A5B70] dark:border-white/15 dark:text-[#F4EFFF]"
              >
                View Connections
              </button>
            </div>
          </motion.div>
        ) : !match ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel rounded-3xl border border-black/10 p-8 text-center dark:border-white/10 sm:p-10"
          >
            <Compass className="mx-auto h-10 w-10 text-[#B9A4FA]" />
            <h2 className="mt-4 text-2xl font-semibold text-[#10111A] dark:text-[#F4EFFF]">
              No new matches right now
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
              {error ||
                'We prioritize real, discoverable people who align with your ambitions. Try checking again shortly or refining your goals so others can find you.'}
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => void loadNextMatch()}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] hover:bg-[#D5C9FC]"
              >
                <RefreshCw className="h-4 w-4" />
                Check for Matches
              </button>
              <button
                type="button"
                onClick={() => navigate(firebaseUser ? '/profile' : '/onboarding')}
                className="min-h-[46px] rounded-full border border-black/10 px-6 text-sm font-medium text-[#5A5B70] dark:border-white/15 dark:text-[#F4EFFF]"
              >
                {firebaseUser ? 'Update Goals & Preferences' : 'Adjust Preferences'}
              </button>
              {!firebaseUser && (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="min-h-[46px] rounded-full border border-[#B9A4FA]/40 px-6 text-sm font-medium text-[#7C5DFA] dark:text-[#F4EFFF]"
                >
                  Register to Be Discoverable
                </button>
              )}
            </div>
          </motion.div>
        ) : (
          <motion.article
            key={match.userId}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="glass-panel rounded-3xl border border-black/10 p-6 shadow-xl dark:border-white/10 sm:p-10"
          >
            {error && (
              <div className="mb-5 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            {/* Header: Avatar + Name */}
            <div className="flex flex-col items-center text-center">
              <GeneratedAvatar
                name={match.displayName}
                avatarUrl={match.avatarUrl}
                size="xl"
              />
              <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                {match.displayName}
              </h1>

              {match.connectionPreferences.length > 0 && (
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {match.connectionPreferences.map((pref) => (
                    <span
                      key={pref}
                      className="rounded-full border border-[#B9A4FA]/25 bg-[#B9A4FA]/10 px-3 py-1 text-xs font-medium text-[#7C5DFA] dark:text-[#D5C9FC]"
                    >
                      {pref}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Why you two might connect */}
            <div className="mt-7 rounded-2xl border border-[#B9A4FA]/25 bg-[#B9A4FA]/10 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#7C5DFA] dark:text-[#B9A4FA]">
                <Sparkles className="h-4 w-4" />
                Why you two might connect
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                {match.whyConnect}
              </p>
            </div>

            {/* Goals and Ambitions */}
            <div className="mt-6 space-y-5">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                  Goals &amp; Ambitions
                </h2>
                <p className="mt-2 text-base leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                  {match.goalsText}
                </p>
              </div>

              {match.experienceText && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                    Current Experience
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
                    {match.experienceText}
                  </p>
                </div>
              )}

              {(match.sharedInterests.length > 0 || match.interests.length > 0) && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                    {match.sharedInterests.length > 0 ? 'Shared Interests' : 'Interests'}
                  </h2>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {(match.sharedInterests.length > 0
                      ? match.sharedInterests
                      : match.interests
                    ).map((interest) => (
                      <span
                        key={interest}
                        className="rounded-full bg-black/5 px-3.5 py-1.5 text-xs font-medium text-[#10111A] dark:bg-white/5 dark:text-[#F4EFFF]"
                      >
                        {interest}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Primary Actions */}
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={handleConnectClick}
                className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] shadow-glow-sm transition hover:bg-[#D5C9FC]"
              >
                <HeartHandshake className="h-4 w-4" />
                Connect with this person
              </button>
              <button
                type="button"
                onClick={handleDiscoverAnother}
                className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full border border-black/10 px-6 text-sm font-medium text-[#5A5B70] transition hover:border-[#B9A4FA]/40 hover:text-[#10111A] dark:border-white/15 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
              >
                Discover someone else
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </motion.article>
        )}
      </div>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      {/* Intro message & consent confirmation modal */}
      {connectModalOpen && match && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Send connection request"
        >
          <form
            onSubmit={handleSendRequest}
            className="glass-panel w-full max-w-md rounded-3xl border border-[#B9A4FA]/25 p-6 shadow-2xl"
          >
            <h3 className="text-xl font-semibold text-[#10111A] dark:text-[#F4EFFF]">
              Connect with {match.displayName}
            </h3>
            <p className="mt-1.5 text-sm text-[#5A5B70] dark:text-[#85869C]">
              Add an optional short note introducing yourself.
            </p>

            <textarea
              rows={3}
              maxLength={500}
              value={introMessage}
              onChange={(e) => setIntroMessage(e.target.value)}
              placeholder={`Hi ${match.displayName}, I'd love to connect around our shared ambitions...`}
              className="mt-4 w-full rounded-2xl border border-black/10 bg-black/5 p-3.5 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
            />

            {!profile && (
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs text-[#5A5B70] dark:text-[#85869C]">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 accent-[#B9A4FA]"
                />
                <span>
                  Make my profile discoverable so people who share my ambitions can find me too.
                </span>
              </label>
            )}

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setConnectModalOpen(false)}
                className="min-h-[44px] flex-1 rounded-full border border-black/10 px-4 text-sm font-medium text-[#85869C] dark:border-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                className="min-h-[44px] flex-1 rounded-full bg-[#B9A4FA] px-4 text-sm font-semibold text-[#10111A] hover:bg-[#D5C9FC] disabled:opacity-50"
              >
                {sending ? 'Sending...' : 'Send Request'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
