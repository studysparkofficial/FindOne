import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Crown,
  HeartHandshake,
  Lock,
  MapPin,
  MessageSquareQuote,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AuthModal } from '../components/AuthModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { COUNTRIES_AND_STATES, getStatesForCountry } from '../data/locations';
import {
  ApiRequestError,
  discoverMatch,
  resetSkippedMatches,
  sendConnectionRequest,
  skipMatch,
} from '../services/api';
import {
  CONNECTION_PREFERENCES,
  GENDER_LABELS,
  ROLE_STATUS_LABELS,
  type DiscoverFilters,
  type MatchProfile,
} from '../types';

const COMMITMENT_LABELS: Record<string, string> = {
  casual: 'Casual check-ins',
  steady: 'Steady weekly',
  deep: 'Deep collaboration',
};

const AVAILABILITY_LABELS: Record<string, string> = {
  flexible: 'Flexible schedule',
  weekdays: 'Weekdays',
  weekends: 'Weekends',
  evenings: 'Evenings',
};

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
    clearSkippedIds,
    pendingMatch,
    setPendingMatch,
    syncOnboardingToProfile,
    entitlement,
    setEntitlement,
    detectedLocation,
  } = useAuth();
  const { refreshConnectionsCount } = useNotifications();

  const locationState = location.state as {
    initialMatch?: MatchProfile | null;
    initialMeta?: {
      matchSource?: 'real' | 'ai' | null;
      availableRealCount?: number;
      skippedRealCount?: number;
      canTryAi?: boolean;
    };
  } | null;
  const hasRouteInitialMatch = Boolean(locationState && 'initialMatch' in locationState);
  const stateMatch = locationState?.initialMatch;

  const [match, setMatch] = useState<MatchProfile | null>(
    hasRouteInitialMatch ? (stateMatch ?? null) : (pendingMatch ?? null),
  );
  const [skippedRealCount, setSkippedRealCount] = useState<number>(
    locationState?.initialMeta?.skippedRealCount ?? 0,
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
  const [modalError, setModalError] = useState<string | null>(null);
  const [upgradePrompt, setUpgradePrompt] = useState<{ message: string; teaserCount: number } | null>(
    null,
  );

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<DiscoverFilters>({});
  const [draftFilters, setDraftFilters] = useState<DiscoverFilters>({});
  const [resettingSkipped, setResettingSkipped] = useState(false);

  const canUsePremiumFilters = entitlement?.canUsePremiumFilters ?? true;
  const draftStates = useMemo(
    () => getStatesForCountry(draftFilters.country),
    [draftFilters.country],
  );
  const suggestedCountry = profile?.country || onboardingDraft.country || detectedLocation?.country || '';
  const suggestedState = profile?.state || onboardingDraft.state || detectedLocation?.state || '';

  const totalSkippedCount = Math.max(skippedRealCount, skippedIds.length);

  const activeFiltersCount = useMemo(
    () =>
      [
        filters.gender,
        filters.country?.trim(),
        filters.state?.trim(),
        filters.roleStatus,
        filters.commitmentLevel,
        filters.availability,
        filters.lookingFor?.trim(),
        filters.interest?.trim(),
      ].filter(Boolean).length,
    [filters],
  );

  const skippedIdsRef = useRef<string[]>(skippedIds);
  useEffect(() => {
    skippedIdsRef.current = skippedIds;
  }, [skippedIds]);

  const filtersRef = useRef<DiscoverFilters>(filters);
  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  const initialFetchDoneRef = useRef<boolean>(hasRouteInitialMatch || Boolean(pendingMatch));
  const activeRequestIdRef = useRef<number>(0);

  const loadNextMatch = useCallback(
    async (
      extraExclude?: string,
      options?: { nextFilters?: DiscoverFilters; clearExcluded?: boolean; includeAi?: boolean },
    ) => {
      const requestId = ++activeRequestIdRef.current;
      setLoading(true);
      setError(null);
      setUpgradePrompt(null);
      setSentSuccess(null);
      setAcceptedConv(null);
      try {
        const baseExclude = options?.clearExcluded ? [] : skippedIdsRef.current;
        const exclude = extraExclude
          ? Array.from(new Set([...baseExclude, extraExclude]))
          : baseExclude;
        const appliedFilters = options?.nextFilters ?? filtersRef.current;

        const res = await discoverMatch({
          draft: firebaseUser && profile ? undefined : onboardingDraft,
          excludeUserIds: exclude,
          filters: appliedFilters,
          includeAi: options?.includeAi,
        });
        if (requestId !== activeRequestIdRef.current) return;
        if (res.entitlement) {
          setEntitlement(res.entitlement);
        }
        if (res.upgradeRequired || res.code === 'PLUS_REQUIRED') {
          setMatch(null);
          setPendingMatch(null);
          setUpgradePrompt({
            message:
              res.error ||
              'Your 3-day Free Explorer Trial has ended. Upgrade to FindOne Plus to filter by gender, country, or state.',
            teaserCount: res.teaserCount ?? 0,
          });
          return;
        }
        setMatch(res.match);
        setPendingMatch(res.match);
        if (typeof res.skippedRealCount === 'number') {
          setSkippedRealCount(res.skippedRealCount);
        }
      } catch (err) {
        if (requestId !== activeRequestIdRef.current) return;
        if (err instanceof ApiRequestError && err.code === 'PLUS_REQUIRED') {
          if (err.entitlement) {
            setEntitlement(err.entitlement);
          }
          setMatch(null);
          setPendingMatch(null);
          setUpgradePrompt({
            message: err.message,
            teaserCount: err.teaserCount ?? 0,
          });
          return;
        }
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
    [firebaseUser, onboardingDraft, profile, setEntitlement, setPendingMatch],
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
    await skipMatch(currentId).catch(() => undefined);
    await loadNextMatch(currentId);
  };

  const handleReviewSkipped = async () => {
    setResettingSkipped(true);
    try {
      await resetSkippedMatches().catch(() => undefined);
      clearSkippedIds();
      skippedIdsRef.current = [];
      setSkippedRealCount(0);
      setPendingMatch(null);
      await loadNextMatch(undefined, { clearExcluded: true });
    } finally {
      setResettingSkipped(false);
    }
  };

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setFilters(draftFilters);
    filtersRef.current = draftFilters;
    setFiltersOpen(false);
    setPendingMatch(null);
    void loadNextMatch(undefined, { nextFilters: draftFilters });
  };

  const handleClearFilters = () => {
    setDraftFilters({});
    setFilters({});
    filtersRef.current = {};
    setFiltersOpen(false);
    setPendingMatch(null);
    void loadNextMatch(undefined, { nextFilters: {} });
  };

  const handleConnectClick = (prefillPrompt?: { question: string; answer: string }) => {
    if (!match) return;
    setModalError(null);
    setPendingMatch(match);
    if (prefillPrompt) {
      setIntroMessage(`Loved your prompt "${prefillPrompt.question}" — `);
    }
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
    setModalError(null);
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
      const msg = err instanceof Error ? err.message : 'Could not send connection request';
      setModalError(msg);
      setError(msg);
    } finally {
      setSending(false);
    }
  };

  const handleClearPremiumFilters = () => {
    const remaining: DiscoverFilters = {
      ...filters,
      gender: undefined,
      country: undefined,
      state: undefined,
    };
    setDraftFilters(remaining);
    setFilters(remaining);
    filtersRef.current = remaining;
    setUpgradePrompt(null);
    setPendingMatch(null);
    void loadNextMatch(undefined, { nextFilters: remaining });
  };

  const matchLocation = [match?.state, match?.country].filter(Boolean).join(', ');

  const metaItems: string[] = [];
  if (typeof match?.age === 'number' && match.age >= 13) {
    metaItems.push(`${match.age}`);
  }
  if (match?.gender && match.gender !== 'unspecified' && match.gender !== 'prefer_not_to_say') {
    metaItems.push(GENDER_LABELS[match.gender]);
  }
  if (match?.roleStatus && match.roleStatus !== 'unspecified') {
    metaItems.push(ROLE_STATUS_LABELS[match.roleStatus]);
  }
  if (matchLocation) {
    metaItems.push(matchLocation);
  }
  if (match?.commitmentLevel && match.commitmentLevel !== 'unspecified') {
    metaItems.push(COMMITMENT_LABELS[match.commitmentLevel] ?? match.commitmentLevel);
  }
  if (match?.availability && match.availability !== 'unspecified') {
    metaItems.push(AVAILABILITY_LABELS[match.availability] ?? match.availability);
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-10">
        {firebaseUser && entitlement && !entitlement.isPlusActive && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#B9A4FA]/20 bg-[#B9A4FA]/10 px-4 py-2.5 text-xs">
            <span className="text-[#10111A] dark:text-[#F4EFFF]">
              {entitlement.isTrialActive
                ? `Explorer Trial · ${entitlement.trialDaysRemaining}d left for Gender, Country & State filters`
                : 'Free Explorer · Core goal matching is free. Unlock Gender & Location filters with Plus.'}
            </span>
            <button
              type="button"
              onClick={() => navigate('/plus')}
              className="inline-flex items-center gap-1 font-semibold text-[#7C5DFA] hover:underline dark:text-[#D5C9FC]"
            >
              <Crown className="h-3.5 w-3.5" />
              {entitlement.isTrialActive ? 'View Plus' : 'Upgrade to Plus'}
            </button>
          </div>
        )}

        {/* Top Filter Controls Bar */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setDraftFilters(filters);
              setFiltersOpen((v) => !v);
            }}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-full border px-4 text-xs font-medium transition ${
              activeFiltersCount > 0 || filtersOpen
                ? 'border-[#B9A4FA] bg-[#B9A4FA]/15 text-[#7C5DFA] dark:text-[#D5C9FC]'
                : 'border-black/10 text-[#5A5B70] hover:border-[#B9A4FA]/40 dark:border-white/15 dark:text-[#85869C]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Filters</span>
            {activeFiltersCount > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#B9A4FA] px-1.5 text-[11px] font-semibold tabular-nums text-[#10111A]">
                {activeFiltersCount}
              </span>
            )}
          </button>

          <div className="flex flex-wrap items-center gap-3">
            {totalSkippedCount > 0 && (
              <button
                type="button"
                disabled={resettingSkipped || loading}
                onClick={() => void handleReviewSkipped()}
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[#7C5DFA] hover:underline disabled:opacity-50 dark:text-[#D5C9FC]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {resettingSkipped
                  ? 'Restoring...'
                  : `Show skipped again (${totalSkippedCount})`}
              </button>
            )}
            {activeFiltersCount > 0 && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[#5A5B70] hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
              >
                <X className="h-3.5 w-3.5" />
                Clear filters
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Filters Drawer */}
        {filtersOpen && (
          <form
            onSubmit={handleApplyFilters}
            className="glass-panel mb-6 space-y-4 rounded-3xl border border-[#B9A4FA]/25 p-5"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  <span>Gender</span>
                  {!canUsePremiumFilters && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#7C5DFA] dark:text-[#D5C9FC]">
                      <Lock className="h-3 w-3" />
                      Plus
                    </span>
                  )}
                </label>
                <select
                  value={draftFilters.gender ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      gender: e.target.value
                        ? (e.target.value as DiscoverFilters['gender'])
                        : undefined,
                    }))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="">Any gender</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="non_binary">Non-binary</option>
                </select>
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  <span>Country</span>
                  {!canUsePremiumFilters && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#7C5DFA] dark:text-[#D5C9FC]">
                      <Lock className="h-3 w-3" />
                      Plus
                    </span>
                  )}
                </label>
                <select
                  value={draftFilters.country ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      country: e.target.value || undefined,
                      state: undefined,
                    }))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="">Anywhere in the world</option>
                  {COUNTRIES_AND_STATES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                    <span>State / Region</span>
                    {!canUsePremiumFilters && (
                      <Lock className="h-3 w-3 text-[#7C5DFA] dark:text-[#D5C9FC]" />
                    )}
                  </label>
                  {suggestedCountry && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraftFilters((prev) => ({
                          ...prev,
                          country: suggestedCountry,
                          state: suggestedState || undefined,
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7C5DFA] hover:underline dark:text-[#D5C9FC]"
                    >
                      <MapPin className="h-3 w-3" />
                      Near my region
                    </button>
                  )}
                </div>
                {draftStates.length > 0 ? (
                  <select
                    value={draftFilters.state ?? ''}
                    onChange={(e) =>
                      setDraftFilters((prev) => ({
                        ...prev,
                        state: e.target.value || undefined,
                      }))
                    }
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                  >
                    <option value="">Any state / region</option>
                    {draftStates.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    maxLength={80}
                    value={draftFilters.state ?? ''}
                    onChange={(e) =>
                      setDraftFilters((prev) => ({
                        ...prev,
                        state: e.target.value || undefined,
                      }))
                    }
                    placeholder={
                      draftFilters.country
                        ? 'Enter state / region'
                        : 'Select country or type region'
                    }
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Role / Status
                </label>
                <select
                  value={draftFilters.roleStatus ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      roleStatus: e.target.value
                        ? (e.target.value as DiscoverFilters['roleStatus'])
                        : undefined,
                    }))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="">Anyone (Student, Worker...)</option>
                  <option value="student">Student</option>
                  <option value="worker">Working Professional</option>
                  <option value="founder">Founder / Builder</option>
                  <option value="freelancer">Freelancer / Creative</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Commitment Pace
                </label>
                <select
                  value={draftFilters.commitmentLevel ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      commitmentLevel: e.target.value
                        ? (e.target.value as DiscoverFilters['commitmentLevel'])
                        : undefined,
                    }))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="">Any pace</option>
                  <option value="casual">Casual check-ins</option>
                  <option value="steady">Steady weekly growth</option>
                  <option value="deep">Deep collaboration</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Availability
                </label>
                <select
                  value={draftFilters.availability ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      availability: e.target.value
                        ? (e.target.value as DiscoverFilters['availability'])
                        : undefined,
                    }))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="">Any schedule</option>
                  <option value="flexible">Flexible</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekends">Weekends</option>
                  <option value="evenings">Evenings</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Looking For
                </label>
                <select
                  value={draftFilters.lookingFor ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      lookingFor: e.target.value || undefined,
                    }))
                  }
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="">Anyone compatible</option>
                  {CONNECTION_PREFERENCES.map((pref) => (
                    <option key={pref} value={pref}>
                      {pref}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Interest Focus
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={draftFilters.interest ?? ''}
                  onChange={(e) =>
                    setDraftFilters((prev) => ({
                      ...prev,
                      interest: e.target.value,
                    }))
                  }
                  placeholder="e.g. AI, Startups, Design"
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="min-h-[40px] rounded-full border border-black/10 px-4 text-xs font-medium text-[#5A5B70] dark:border-white/15 dark:text-[#85869C]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-full bg-[#B9A4FA] px-5 text-xs font-semibold text-[#10111A] hover:bg-[#D5C9FC]"
              >
                Apply Filters
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="glass-panel animate-pulse rounded-3xl border border-black/10 p-8 dark:border-white/10">
            <div className="mx-auto h-24 w-24 rounded-full bg-black/10 dark:bg-white/10" />
            <div className="mx-auto mt-5 h-6 w-40 rounded-full bg-black/10 dark:bg-white/10" />
            <div className="mt-6 h-24 rounded-2xl bg-black/10 dark:bg-white/10" />
            <div className="mt-4 h-20 rounded-2xl bg-black/10 dark:bg-white/10" />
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
                  setPendingMatch(null);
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
        ) : upgradePrompt ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel rounded-3xl border border-[#B9A4FA]/30 p-8 text-center sm:p-10"
          >
            <Crown className="mx-auto h-10 w-10 text-[#7C5DFA] dark:text-[#B9A4FA]" />
            <h2 className="mt-4 text-2xl font-semibold text-[#10111A] dark:text-[#F4EFFF]">
              Unlock Gender &amp; Location Filters
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
              {upgradePrompt.message}
              {upgradePrompt.teaserCount > 0 && (
                <span className="mt-2 block font-medium text-[#7C5DFA] dark:text-[#D5C9FC]">
                  {upgradePrompt.teaserCount} matching{' '}
                  {upgradePrompt.teaserCount === 1 ? 'person fits' : 'people fit'} these filters right now.
                </span>
              )}
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => navigate('/plus')}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] hover:bg-[#D5C9FC]"
              >
                <Crown className="h-4 w-4" />
                Explore FindOne Plus
              </button>
              <button
                type="button"
                onClick={handleClearPremiumFilters}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full border border-black/15 px-6 text-sm font-medium text-[#5A5B70] dark:border-white/15 dark:text-[#F4EFFF]"
              >
                Continue Free Without Location/Gender Filters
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
              {activeFiltersCount > 0 ? 'No matches fit these filters' : 'No new matches right now'}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
              {error ||
                (totalSkippedCount > 0
                  ? 'Review profiles you skipped earlier or adjust your filters to see more people.'
                  : activeFiltersCount > 0
                    ? 'Try clearing your filters to see more people.'
                    : 'Check back soon as new people join.')}
            </p>
            {(totalSkippedCount > 0 || activeFiltersCount > 0) && (
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                {totalSkippedCount > 0 && (
                  <button
                    type="button"
                    disabled={resettingSkipped}
                    onClick={() => void handleReviewSkipped()}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] hover:bg-[#D5C9FC]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    {resettingSkipped
                      ? 'Restoring...'
                      : `Review skipped profiles (${totalSkippedCount})`}
                  </button>
                )}
                {activeFiltersCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-full border border-black/10 px-6 text-sm font-medium text-[#5A5B70] dark:border-white/15 dark:text-[#F4EFFF]"
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            )}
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
              <div className="mb-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
                {error}
              </div>
            )}

            {/* Header: Avatar + Name + Activity / Availability */}
            <div className="flex flex-col items-center text-center">
              <GeneratedAvatar
                name={match.displayName}
                avatarUrl={match.avatarUrl}
                size="xl"
              />
              <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                {match.displayName}
              </h1>

              {(match.activeToday || metaItems.length > 0 || (match.regionVerified && matchLocation)) && (
                <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#5A5B70] dark:text-[#85869C]">
                  {match.activeToday && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Active today
                    </span>
                  )}
                  {metaItems.map((item, idx) => (
                    <React.Fragment key={item}>
                      {(match.activeToday || idx > 0) && <span aria-hidden="true">·</span>}
                      <span>{item}</span>
                    </React.Fragment>
                  ))}
                  {match.regionVerified && matchLocation && (
                    <>
                      {(match.activeToday || metaItems.length > 0) && <span aria-hidden="true">·</span>}
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Region verified
                      </span>
                    </>
                  )}
                </div>
              )}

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
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Goals &amp; Ambitions
                </h2>
                <p className="mt-2 text-base leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                  {match.goalsText}
                </p>
              </div>

              {match.experienceText && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                    Current Experience
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
                    {match.experienceText}
                  </p>
                </div>
              )}

              {/* Profile Prompt Icebreakers */}
              {match.profilePrompts && match.profilePrompts.length > 0 && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                    Icebreakers
                  </h2>
                  <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                    {match.profilePrompts.map((prompt) => (
                      <div
                        key={prompt.question}
                        className="flex flex-col justify-between rounded-2xl border border-black/10 bg-black/[0.03] p-4 dark:border-white/10 dark:bg-white/[0.03]"
                      >
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7C5DFA] dark:text-[#B9A4FA]">
                            {prompt.question}
                          </p>
                          <p className="mt-1.5 text-sm leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                            &ldquo;{prompt.answer}&rdquo;
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleConnectClick(prompt)}
                          className="mt-3 inline-flex items-center gap-1.5 self-start text-xs font-medium text-[#7C5DFA] hover:underline dark:text-[#D5C9FC]"
                        >
                          <MessageSquareQuote className="h-3.5 w-3.5" />
                          Reply to this prompt
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(match.sharedInterests.length > 0 || match.interests.length > 0) && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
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
                onClick={() => handleConnectClick()}
                className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] shadow-glow-sm transition hover:bg-[#D5C9FC]"
              >
                <HeartHandshake className="h-4 w-4" />
                Connect with this person
              </button>
              <button
                type="button"
                onClick={handleDiscoverAnother}
                className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full border border-black/15 px-6 text-sm font-medium text-[#5A5B70] transition hover:border-[#B9A4FA]/40 hover:text-[#10111A] dark:border-white/15 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
              >
                Discover someone else
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            {totalSkippedCount > 0 && (
              <div className="mt-4 flex justify-center">
                <button
                  type="button"
                  disabled={resettingSkipped}
                  onClick={() => void handleReviewSkipped()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[#5A5B70] hover:text-[#7C5DFA] dark:text-[#85869C] dark:hover:text-[#B9A4FA]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {resettingSkipped
                    ? 'Restoring skipped real profiles...'
                    : `Show ${totalSkippedCount} skipped real profile${totalSkippedCount === 1 ? '' : 's'} again`}
                </button>
              </div>
            )}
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

            {modalError && (
              <div className="mt-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
                {modalError}
              </div>
            )}

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setModalError(null);
                  setConnectModalOpen(false);
                }}
                className="min-h-[44px] flex-1 rounded-full border border-black/10 px-4 text-sm font-medium text-[#5A5B70] dark:border-white/10 dark:text-[#85869C]"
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
