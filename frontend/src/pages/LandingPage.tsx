import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, MessageCircle, Moon, Sun } from 'lucide-react';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { AuthModal } from '../components/AuthModal';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { useTheme } from '../context/ThemeContext';

export function LandingPage() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { firebaseUser, profile, cachedConnections, onboardingDraft } = useAuth();
  const { totalUnreadMessages } = useNotifications();
  const [authOpen, setAuthOpen] = useState(false);

  const hasSavedDraft = onboardingDraft.goalsText.trim().length >= 10;
  const savedConnectionsCount = cachedConnections.accepted.length;

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden">
      <AmbientCanvas />

      {/* Subtle top ambient radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-[#B9A4FA]/10 blur-[120px]"
      />

      <header className="pt-safe relative z-10 mx-auto flex h-20 w-full max-w-6xl items-center justify-between px-6">
        <Logo size="md" />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-black/10 text-[#5A5B70] transition hover:border-[#B9A4FA]/40 dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {firebaseUser ? (
            <div className="flex items-center gap-2">
              {totalUnreadMessages > 0 && (
                <button
                  type="button"
                  onClick={() => navigate('/messages')}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-rose-500/40 bg-rose-500/10 px-4 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <span className="h-2 w-2 rounded-full bg-rose-500" />
                  <MessageCircle className="h-3.5 w-3.5" />
                  {totalUnreadMessages} New
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('/discover')}
                className="min-h-[42px] rounded-full border border-[#B9A4FA]/30 px-5 text-sm font-medium text-[#7C5DFA] transition hover:bg-[#B9A4FA]/10 dark:text-[#F4EFFF]"
              >
                Open App
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="min-h-[42px] rounded-full px-4 text-sm font-medium text-[#5A5B70] transition hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-6 pb-16">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto max-w-2xl text-center"
        >
          <h1 className="text-4xl font-semibold leading-[1.12] tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-6xl">
            Somewhere, someone shares your dream.
          </h1>

          <p className="mx-auto mt-6 max-w-lg text-base leading-relaxed text-[#5A5B70] dark:text-[#85869C] sm:text-lg">
            Different lives. Similar ambitions. One meaningful connection.
          </p>

          <div className="mt-10 flex flex-col items-center gap-4">
            {firebaseUser && (profile || hasSavedDraft) ? (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate(totalUnreadMessages > 0 ? '/messages' : '/discover')}
                  className="group inline-flex min-h-[54px] items-center gap-2.5 rounded-full bg-[#B9A4FA] px-8 text-base font-semibold text-[#10111A] shadow-glow-sm transition duration-200 hover:bg-[#D5C9FC] hover:shadow-glow-md focus:outline-none focus:ring-2 focus:ring-[#B9A4FA]/50"
                >
                  Welcome back, {profile?.displayName || onboardingDraft.displayName || 'Friend'}
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </button>
                {savedConnectionsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => navigate('/messages')}
                    className="inline-flex min-h-[54px] items-center gap-2 rounded-full border border-black/10 px-6 text-sm font-medium text-[#10111A] transition hover:border-[#B9A4FA]/40 dark:border-white/15 dark:text-[#F4EFFF]"
                  >
                    <MessageCircle className="h-4 w-4 text-[#B9A4FA]" />
                    Messages ({savedConnectionsCount})
                    {totalUnreadMessages > 0 && (
                      <span className="h-2 w-2 rounded-full bg-rose-500" />
                    )}
                  </button>
                )}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => navigate(hasSavedDraft ? '/discover' : '/onboarding')}
                  className="group inline-flex min-h-[54px] items-center gap-2.5 rounded-full bg-[#B9A4FA] px-8 text-base font-semibold text-[#10111A] shadow-glow-sm transition duration-200 hover:bg-[#D5C9FC] hover:shadow-glow-md focus:outline-none focus:ring-2 focus:ring-[#B9A4FA]/50"
                >
                  {hasSavedDraft ? 'Continue Discovery' : 'Find My Person'}
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </button>
                <p className="text-xs tracking-wide text-[#5A5B70] dark:text-[#85869C]">
                  {hasSavedDraft
                    ? 'Your saved goals and discovery progress are ready.'
                    : 'No account needed to get started.'}
                </p>
              </>
            )}
          </div>
        </motion.div>
      </main>

      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        headline="Welcome back."
        subheadline="Sign in to restore your profile, connections, and conversations."
        initialMode="signin"
        onSuccess={() => {
          setAuthOpen(false);
          navigate('/discover');
        }}
      />
    </div>
  );
}
