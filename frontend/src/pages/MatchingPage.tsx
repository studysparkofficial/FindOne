import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { hasBasics } from './OnboardingPage';
import { useAuth } from '../context/AuthContext';
import { ApiRequestError, discoverMatch, type DiscoverMatchResponse } from '../services/api';

const STATUS_MESSAGES = [
  'Understanding your ambitions...',
  'Discovering shared dreams...',
  'Looking for meaningful connections...',
];

export function MatchingPage() {
  const navigate = useNavigate();
  const { onboardingDraft, skippedIds, firebaseUser, profile, loadingAuth, setPendingMatch } =
    useAuth();
  const [stageIndex, setStageIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef<Promise<DiscoverMatchResponse> | null>(null);

  const latestArgsRef = useRef({
    onboardingDraft,
    skippedIds,
    firebaseUser,
    profile,
  });
  latestArgsRef.current = {
    onboardingDraft,
    skippedIds,
    firebaseUser,
    profile,
  };

  const hasGoals = Boolean((hasBasics(onboardingDraft) && onboardingDraft.goalsText.trim().length >= 10) || profile?.goalsText.trim());

  useEffect(() => {
    if (loadingAuth) return;

    if (!hasGoals) {
      navigate('/onboarding', { replace: true });
      return;
    }

    let cancelled = false;
    const interval = setInterval(() => {
      setStageIndex((i) => Math.min(i + 1, STATUS_MESSAGES.length - 1));
    }, 600);

    if (!inFlightRef.current) {
      const { firebaseUser: user, profile: prof, onboardingDraft: draft, skippedIds: skips } =
        latestArgsRef.current;
      inFlightRef.current = discoverMatch({
        draft: user && prof ? undefined : draft,
        excludeUserIds: skips,
      });
    }

    (async () => {
      try {
        setStageIndex(0);
        const result = await inFlightRef.current!;
        if (cancelled) return;
        inFlightRef.current = null;
        setPendingMatch(result.match);
        setStageIndex(2);
        navigate('/discover', {
          replace: true,
          state: {
            initialMatch: result.match,
            initialMeta: {
              matchSource: result.matchSource ?? null,
              availableRealCount: result.availableRealCount ?? 0,
              skippedRealCount: result.skippedRealCount ?? 0,
              canTryAi: result.canTryAi ?? false,
            },
          },
        });
      } catch (err) {
        if (cancelled) return;
        inFlightRef.current = null;
        if (err instanceof ApiRequestError && err.code === 'PLUS_REQUIRED') {
          setPendingMatch(null);
          navigate('/discover', {
            replace: true,
            state: { initialMatch: null },
          });
          return;
        }
        const raw = err instanceof Error ? err.message : '';
        if (/RESOURCE_EXHAUSTED|quota|rate.?limit|429|generativelanguage|openai|api key/i.test(raw)) {
          setPendingMatch(null);
          navigate('/discover', {
            replace: true,
            state: { initialMatch: null },
          });
          return;
        }
        setError(raw || 'Unable to search for matches right now.');
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [hasGoals, loadingAuth, navigate, setPendingMatch]);

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center px-6">


      <div className="relative z-10 flex flex-col items-center text-center">
        {/* Two orbiting points */}
        <div className="relative mb-10 flex h-36 w-36 items-center justify-center">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 8, ease: 'linear' }}
            className="absolute inset-0 rounded-full border border-[#FF997C]/35"
          >
            <div className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rounded-full bg-[#FF997C] shadow-winter-glow" />
          </motion.div>

          <motion.div
            animate={{ rotate: -360 }}
            transition={{ repeat: Infinity, duration: 11, ease: 'linear' }}
            className="absolute inset-5 rounded-full border border-[#924329]/30 dark:border-[#DED2C7]/25"
          >
            <div className="absolute -bottom-1.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-[#924329] dark:bg-[#DED2C7]" />
          </motion.div>

          <div className="h-4 w-4 rounded-full bg-[#FF997C]/85 blur-[1px]" />
        </div>

        {error ? (
          <div className="max-w-sm space-y-4">
            <p className="text-base text-rose-700 dark:text-rose-300">{error}</p>
            <button
              type="button"
              onClick={() => navigate('/onboarding')}
              className="min-h-[44px] rounded-full bg-[#D74729] px-6 text-sm font-semibold text-white"
            >
              Edit my goals
            </button>
          </div>
        ) : (
          <motion.p
            key={stageIndex}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-lg font-medium tracking-tight text-[#202527] dark:text-[#FFF7EA]"
          >
            {STATUS_MESSAGES[stageIndex]}
          </motion.p>
        )}
      </div>
    </div>
  );
}
