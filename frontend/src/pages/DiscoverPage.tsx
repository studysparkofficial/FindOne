import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  HeartHandshake,
  MapPin,
  MessageSquareQuote,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { previewMode } from '../services/firebase';
import { SampleConversation } from '../components/SampleConversation';
import { hasBasics } from './OnboardingPage';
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
  useEffect(() => {
    // Consume the match once so going back or refreshing cannot restore a skipped profile.
    if (hasRouteInitialMatch) navigate('/discover',{replace:true,state:null});
  },[hasRouteInitialMatch,navigate]);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [storedFilters] = useState<DiscoverFilters>(() => {
    if(hasRouteInitialMatch) return {};
    const lookingFor = new URLSearchParams(location.search).get('lookingFor');
    return lookingFor ? {lookingFor} : {};
  });
  const canSearch = !!profile || (hasBasics(onboardingDraft) && onboardingDraft.goalsText.trim().length>=10);
  useEffect(() => {
    if (!loadingAuth && !canSearch) navigate('/onboarding', {replace:true});
  },[canSearch,loadingAuth,navigate]);

  const [match, setMatch] = useState<MatchProfile | null>(
    storedFilters.lookingFor ? null : hasRouteInitialMatch ? (stateMatch ?? null) : (pendingMatch ?? null),
  );
  const [skippedRealCount, setSkippedRealCount] = useState<number>(
    locationState?.initialMeta?.skippedRealCount ?? 0,
  );
  const [loading, setLoading] = useState<boolean>(!hasRouteInitialMatch && !pendingMatch);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [introMessage, setIntroMessage] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentSuccess, setSentSuccess] = useState<string | null>(null);
  const [acceptedConv, setAcceptedConv] = useState<{ conversationId: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<DiscoverFilters>(storedFilters);
  const [draftFilters, setDraftFilters] = useState<DiscoverFilters>({});
  const [resettingSkipped, setResettingSkipped] = useState(false);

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

  const initialFetchDoneRef = useRef<boolean>(!storedFilters.lookingFor && (hasRouteInitialMatch || Boolean(pendingMatch)));
  const activeRequestIdRef = useRef<number>(0);

  const loadNextMatch = useCallback(
    async (
      extraExclude?: string,
      options?: { nextFilters?: DiscoverFilters; clearExcluded?: boolean; includeAi?: boolean },
    ) => {
      const requestId = ++activeRequestIdRef.current;
      window.scrollTo({top:0,behavior:'instant'});
      setIntroMessage('');
      setLoading(true);
      setError(null);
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
        setMatch(res.match);
        setPendingMatch(res.match);
        if (typeof res.skippedRealCount === 'number') {
          setSkippedRealCount(res.skippedRealCount);
        }
      } catch (err) {
        if (requestId !== activeRequestIdRef.current) return;
        if (err instanceof ApiRequestError && err.entitlement) {
          setEntitlement(err.entitlement);
        }
        setMatch(null);
        setPendingMatch(null);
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
    if (loadingAuth || !canSearch) return;
    if (initialFetchDoneRef.current) return;

    if (onboardingDraft.goalsText.trim() || profile?.goalsText.trim()) {
      initialFetchDoneRef.current = true;
      void loadNextMatch();
    } else {
      setLoading(false);
    }
  }, [canSearch, loadNextMatch, loadingAuth, onboardingDraft.goalsText, profile?.goalsText]);

  const handleDiscoverAnother = async () => {
    if (!match || loading) return;
    const currentId = match.userId;
    addSkippedId(currentId);
    setPendingMatch(null);
    setLoading(true);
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
    setIntroMessage('');
    if (prefillPrompt) {
      setIntroMessage(`Loved your prompt "${prefillPrompt.question}" — `);
    }
    if (previewMode) {
      setPracticeOpen(true);
      return;
    }
    if (!firebaseUser) {
      setAuthModalOpen(true);
      return;
    }
    setConnectModalOpen(true);
  };

  const handleAuthSuccess = () => {
    setAuthModalOpen(false);
    // Save a new profile only after the user reviews visibility and sends.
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

        <div className="row mb-5 justify-between">
          <h1 className="page-title">Discover</h1>
          <button className="outline-action" onClick={()=>navigate(profile?'/profile':'/onboarding')}>Edit my goals</button>
        </div>
        {previewMode && <p className="mb-4 text-sm muted">Preview · These profiles are fictional. Try a practice chat or set a weekly goal.</p>}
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
                ? 'border-[#924329]/40 bg-[#924329]/12 text-[#924329] dark:border-[#FF997C]/50 dark:bg-[#FF997C]/15 dark:text-[#FFD0BC]'
                : 'border-[#924329]/15 bg-white/50 text-[#595551] hover:border-[#FF997C]/50 dark:border-[#DED2C7]/18 dark:bg-[#1F2A39]/55 dark:text-[#C2C9D0]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Filters</span>
            {activeFiltersCount > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#FF997C] px-1.5 text-[11px] font-semibold tabular-nums text-[#202527]">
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
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[#924329] hover:underline disabled:opacity-50 dark:text-[#FF997C]"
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
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[#595551] hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:text-[#FFF7EA]"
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
            className="glass-panel mb-6 space-y-4 rounded-3xl border border-[#924329]/18 p-5 dark:border-[#DED2C7]/18"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                  <span>Gender</span>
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
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
                >
                  <option value="">Any gender</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="non_binary">Non-binary</option>
                </select>
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                  <span>Country</span>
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
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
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
                  <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                    <span>State / Region</span>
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
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#924329] hover:underline dark:text-[#FF997C]"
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
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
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
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] placeholder-[#595551]/70 focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-white/5 dark:text-[#FFF7EA] dark:placeholder-[#C2C9D0]"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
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
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
                >
                  <option value="">Anyone (Student, Worker...)</option>
                  <option value="student">Student</option>
                  <option value="worker">Working Professional</option>
                  <option value="founder">Founder / Builder</option>
                  <option value="freelancer">Freelancer / Creative</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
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
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
                >
                  <option value="">Any pace</option>
                  <option value="casual">Casual check-ins</option>
                  <option value="steady">Steady weekly growth</option>
                  <option value="deep">Deep collaboration</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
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
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
                >
                  <option value="">Any schedule</option>
                  <option value="flexible">Flexible</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekends">Weekends</option>
                  <option value="evenings">Evenings</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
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
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] dark:text-[#FFF7EA]"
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
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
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
                  placeholder="e.g. Technology, Startups, Design"
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] placeholder-[#595551]/70 focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-white/5 dark:text-[#FFF7EA] dark:placeholder-[#C2C9D0]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="min-h-[40px] rounded-full border border-[#924329]/15 px-4 text-xs font-medium text-[#595551] hover:text-[#202527] dark:border-[#DED2C7]/18 dark:text-[#C2C9D0] dark:hover:text-[#FFF7EA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-full bg-[#D74729] px-5 text-xs font-semibold text-white hover:bg-[#BD3920]"
              >
                Apply Filters
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="glass-panel animate-pulse rounded-3xl border border-[#924329]/14 p-8 dark:border-[#DED2C7]/14">
            <div className="mx-auto h-24 w-24 rounded-full bg-[#924329]/12 dark:bg-white/10" />
            <div className="mx-auto mt-5 h-6 w-40 rounded-full bg-[#924329]/12 dark:bg-white/10" />
            <div className="mt-6 h-24 rounded-2xl bg-[#924329]/10 dark:bg-white/10" />
            <div className="mt-4 h-20 rounded-2xl bg-[#924329]/10 dark:bg-white/10" />
          </div>
        ) : sentSuccess ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel rounded-3xl border border-[#FF997C]/35 p-8 text-center"
          >
            <CheckCircle2 className="mx-auto h-12 w-12 text-[#924329] dark:text-[#7ED4B4]" />
            <h2 className="mt-4 text-2xl font-semibold text-[#202527] dark:text-[#FFF7EA]">
              {sentSuccess}
            </h2>
            <p className="mt-2 text-sm text-[#595551] dark:text-[#C2C9D0]">
              {acceptedConv
                ? 'Jump straight into your private conversation whenever you are ready.'
                : "We'll notify you as soon as they accept so you can start a private conversation."}
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              {acceptedConv && (
                <button
                  type="button"
                  onClick={() => navigate(`/messages?c=${encodeURIComponent(acceptedConv.conversationId)}`)}
                  className="min-h-[46px] rounded-full bg-[#D74729] px-6 text-sm font-semibold text-white shadow-sm hover:bg-[#BD3920]"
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
                    ? 'border border-[#924329]/18 font-medium text-[#595551] dark:border-[#DED2C7]/18 dark:text-[#FFF7EA]'
                    : 'bg-[#FF997C] font-semibold text-[#202527] shadow-winter-glow hover:bg-[#FFD0BC]'
                }`}
              >
                Discover Someone Else
              </button>
              <button
                type="button"
                onClick={() => navigate('/connections')}
                className="min-h-[46px] rounded-full border border-[#924329]/18 px-6 text-sm font-medium text-[#595551] dark:border-[#DED2C7]/18 dark:text-[#FFF7EA]"
              >
                View Connections
              </button>
            </div>
          </motion.div>
        ) : !match ? (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel rounded-3xl border border-[#924329]/15 p-8 text-center dark:border-[#DED2C7]/15 sm:p-10"
          >
            <Compass className="mx-auto h-10 w-10 text-[#924329] dark:text-[#FF997C]" />
            <h2 className="mt-4 text-2xl font-semibold text-[#202527] dark:text-[#FFF7EA]">
              {activeFiltersCount > 0 ? 'No matches fit these filters' : 'No new matches right now'}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#595551] dark:text-[#C2C9D0]">
              {error ||
                (totalSkippedCount > 0
                  ? 'Review profiles you skipped earlier or adjust your filters to see more people.'
                  : activeFiltersCount > 0
                    ? 'Try clearing your filters to see more people.'
                    : 'Check back soon as new people join.')}
            </p>
            <button className="action mt-5" onClick={()=>void loadNextMatch()}>Search again</button>
            {(totalSkippedCount > 0 || activeFiltersCount > 0) && (
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                {totalSkippedCount > 0 && (
                  <button
                    type="button"
                    disabled={resettingSkipped}
                    onClick={() => void handleReviewSkipped()}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#D74729] px-6 text-sm font-semibold text-white shadow-sm hover:bg-[#BD3920]"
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
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-full border border-[#924329]/15 px-6 text-sm font-medium text-[#595551] dark:border-[#DED2C7]/18 dark:text-[#FFF7EA]"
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
            className="match-card paper"
          >
            {error && (
              <div className="mb-5 rounded-2xl border border-[#C94A5A]/35 bg-[#C94A5A]/12 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
                {error}
              </div>
            )}

            {/* Header: Avatar + Name + Activity / Availability */}
            <div className="flex flex-col items-center text-center">
              <GeneratedAvatar
                name={match.displayName}
                avatarUrl={match.avatarUrl}
                size="lg"
              />
              <h2 className="page-title">
                {match.displayName}
              </h2>

              {(match.activeToday || metaItems.length > 0 || (match.regionVerified && matchLocation)) && (
                <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#595551] dark:text-[#C2C9D0]">
                  {match.activeToday && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-[#7ED4B4]">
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
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-[#7ED4B4]">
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
                      className="rounded-full border border-[#924329]/20 bg-[#924329]/10 px-3 py-1 text-xs font-medium text-[#924329] dark:border-[#FF997C]/30 dark:bg-[#FF997C]/12 dark:text-[#FFD0BC]"
                    >
                      {pref}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Why you two might connect */}
            <div className="mt-7 rounded-2xl border border-[#FF997C]/35 bg-[#FF997C]/10 p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#A13B22] dark:text-[#FF997C]">
                <Sparkles className="h-4 w-4" />
                Why you two might connect
              </div>
              <p className="mt-2 text-sm leading-relaxed text-[#202527] dark:text-[#FFF7EA]">
                {match.whyConnect}
              </p>
            </div>

            {/* Goals and Ambitions */}
            <div className="mt-6 space-y-5">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                  Goals &amp; Ambitions
                </h2>
                <p className="mt-2 text-base leading-relaxed text-[#202527] dark:text-[#FFF7EA]">
                  {match.goalsText}
                </p>
              </div>

              {match.experienceText && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                    Current Experience
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#595551] dark:text-[#C2C9D0]">
                    {match.experienceText}
                  </p>
                </div>
              )}

              {/* Profile Prompt Icebreakers */}
              {match.profilePrompts && match.profilePrompts.length > 0 && (
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                    Icebreakers
                  </h2>
                  <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                    {match.profilePrompts.map((prompt) => (
                      <div
                        key={prompt.question}
                        className="flex flex-col justify-between rounded-2xl border border-[#924329]/12 bg-[#FFFBF5]/65 p-4 dark:border-[#DED2C7]/12 dark:bg-[#1F2A39]/60"
                      >
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#924329] dark:text-[#FF997C]">
                            {prompt.question}
                          </p>
                          <p className="mt-1.5 text-sm leading-relaxed text-[#202527] dark:text-[#FFF7EA]">
                            &ldquo;{prompt.answer}&rdquo;
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleConnectClick(prompt)}
                          className="mt-3 inline-flex items-center gap-1.5 self-start text-xs font-medium text-[#924329] hover:underline dark:text-[#FF997C]"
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
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                    {match.sharedInterests.length > 0 ? 'Shared Interests' : 'Interests'}
                  </h2>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {(match.sharedInterests.length > 0
                      ? match.sharedInterests
                      : match.interests
                    ).map((interest) => (
                      <span
                        key={interest}
                        className="rounded-full border border-[#924329]/10 bg-[#FFFBF5]/85 px-3.5 py-1.5 text-xs font-medium text-[#202527] dark:border-[#DED2C7]/10 dark:bg-white/5 dark:text-[#FFF7EA]"
                      >
                        {interest}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Primary Actions */}
            <div className="match-actions mt-7 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => handleConnectClick()}
                className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-[#D74729] px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-[#BD3920]"
              >
                <HeartHandshake className="h-4 w-4" />
                {previewMode ? 'Try a practice chat' : 'Connect with this person'}
              </button>
              <button
                type="button"
                onClick={handleDiscoverAnother}
                className="inline-flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full border border-[#924329]/18 px-6 text-sm font-medium text-[#595551] transition hover:border-[#FF997C]/50 hover:text-[#202527] dark:border-[#DED2C7]/18 dark:text-[#C2C9D0] dark:hover:text-[#FFF7EA]"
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
                  className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[#595551] hover:text-[#924329] dark:text-[#C2C9D0] dark:hover:text-[#FF997C]"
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

      {practiceOpen && match && <SampleConversation key={match.userId} match={match} intro={introMessage} close={()=>{setPracticeOpen(false);setIntroMessage('');}}/>}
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
            className="glass-panel w-full max-w-md rounded-3xl border border-[#924329]/20 p-6 shadow-2xl dark:border-[#DED2C7]/20"
          >
            <h3 className="text-xl font-semibold text-[#202527] dark:text-[#FFF7EA]">
              Connect with {match.displayName}
            </h3>
            <p className="mt-1.5 text-sm text-[#595551] dark:text-[#C2C9D0]">
              Add an optional short note introducing yourself.
            </p>

            <textarea
              rows={3}
              maxLength={500}
              value={introMessage}
              onChange={(e) => setIntroMessage(e.target.value)}
              placeholder={`Hi ${match.displayName}, I'd love to connect around our shared ambitions...`}
              className="mt-4 w-full rounded-2xl border border-[#924329]/15 bg-[#FFFBF5]/85 p-3.5 text-sm text-[#202527] placeholder-[#595551]/70 focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-white/5 dark:text-[#FFF7EA] dark:placeholder-[#C2C9D0]"
            />

            <div className="chips mt-3">
              <button type="button" onClick={()=>setIntroMessage('Hi '+match.displayName+'! What’s one thing you’d love to finish this week?')}>Ask about their week</button>
              <button type="button" onClick={()=>setIntroMessage('Hi '+match.displayName+'! Would you be up for a weekly check-in to keep each other on track?')}>Suggest a check-in</button>
            </div>
            {!profile && (
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs text-[#595551] dark:text-[#C2C9D0]">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 accent-[#924329] dark:accent-[#FF997C]"
                />
                <span>
                  Make my profile discoverable so people who share my ambitions can find me too.
                </span>
              </label>
            )}

            {modalError && (
              <div className="mt-4 rounded-2xl border border-[#C94A5A]/35 bg-[#C94A5A]/12 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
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
                className="min-h-[44px] flex-1 rounded-full border border-[#924329]/15 px-4 text-sm font-medium text-[#595551] dark:border-[#DED2C7]/18 dark:text-[#C2C9D0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                className="min-h-[44px] flex-1 rounded-full bg-[#D74729] px-4 text-sm font-semibold text-white hover:bg-[#BD3920] disabled:opacity-50"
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
