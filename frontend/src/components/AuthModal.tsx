import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertCircle, Mail, Sparkles, X } from 'lucide-react';
import {
  isFirebaseConfigured,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from '../services/firebase';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
  headline?: string;
  subheadline?: string;
  initialMode?: 'signup' | 'signin';
}

function formatFirebaseAuthError(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const message = err instanceof Error ? err.message : fallback;
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;

  if (code === 'auth/unauthorized-domain' || message.includes('auth/unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Google sign-in requires adding "${host}" to Firebase Console → Authentication → Settings → Authorized domains. You can also sign in with email and password below.`;
  }
  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    (inIframe && code === 'auth/internal-error')
  ) {
    return inIframe
      ? 'Google sign-in popups are often blocked inside the preview iframe. Open the app in a new browser tab for Google sign-in, or use email and password below.'
      : 'The sign-in popup was blocked or closed by the browser. Allow popups for this site or sign in with email and password below.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'This sign-in provider is not enabled in Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Switch to Sign In below.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/weak-password') {
    return 'Password should be at least 6 characters.';
  }
  if (code && !message.includes(code)) {
    return `${message || fallback} (${code})`;
  }
  return message || fallback;
}

export function AuthModal({
  isOpen,
  onClose,
  onSuccess,
  headline = 'Your connection is waiting.',
  subheadline = 'Create your account to begin a meaningful conversation.',
  initialMode = 'signup',
}: AuthModalProps) {
  const [mode, setMode] = useState<'signup' | 'signin'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      setVerificationSent(false);
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const handleGoogle = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
      await onSuccess();
    } catch (err) {
      setError(formatFirebaseAuthError(err, 'Google sign-in failed'));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'signup') {
        await signUpWithEmail(email.trim(), password);
        setVerificationSent(true);
      } else {
        await signInWithEmail(email.trim(), password);
      }
      await onSuccess();
    } catch (err) {
      setError(formatFirebaseAuthError(err, 'Authentication failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Authentication"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="glass-panel relative w-full max-w-md rounded-3xl border border-[#B9A4FA]/20 p-7 shadow-glow-md"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close authentication modal"
          className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full text-[#85869C] hover:bg-white/10 hover:text-[#F4EFFF]"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#B9A4FA]/15 text-[#B9A4FA]">
            <Sparkles className="h-5 w-5" />
          </div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF]">
            {headline}
          </h2>
          <p className="mt-1.5 text-sm text-[#5A5B70] dark:text-[#85869C]">{subheadline}</p>
        </div>

        {!isFirebaseConfigured && (
          <div className="mb-5 flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Firebase Authentication is not configured yet. Add <code>VITE_FIREBASE_*</code> keys
              to <code>frontend/.env</code> to enable Google and Email sign-in.
            </span>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {verificationSent && (
          <div className="mb-4 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            We sent a verification link to your email address.
          </div>
        )}

        <button
          type="button"
          disabled={loading || !isFirebaseConfigured}
          onClick={handleGoogle}
          className="min-h-[48px] mb-4 flex w-full items-center justify-center gap-3 rounded-full bg-[#F4EFFF] px-5 text-sm font-semibold text-[#10111A] transition hover:bg-white disabled:opacity-50"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          Continue with Google
        </button>

        <div className="my-4 flex items-center gap-3 text-xs text-[#85869C]">
          <div className="h-px flex-1 bg-white/10" />
          <span>or continue with email</span>
          <div className="h-px flex-1 bg-white/10" />
        </div>

        <form onSubmit={handleEmailSubmit} className="space-y-3">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            aria-label="Email address"
            className="min-h-[46px] w-full rounded-2xl border border-black/10 bg-black/5 px-4 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (6+ characters)"
            aria-label="Password"
            className="min-h-[46px] w-full rounded-2xl border border-black/10 bg-black/5 px-4 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
          />
          <button
            type="submit"
            disabled={loading || !isFirebaseConfigured}
            className="min-h-[48px] flex w-full items-center justify-center gap-2 rounded-full bg-[#B9A4FA] px-5 text-sm font-semibold text-[#10111A] transition hover:bg-[#D5C9FC] disabled:opacity-50"
          >
            <Mail className="h-4 w-4" />
            {loading
              ? 'Please wait...'
              : mode === 'signup'
                ? 'Create Account & Continue'
                : 'Sign In'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-[#85869C]">
          {mode === 'signup' ? 'Already have an account?' : 'New to FindOne?'}{' '}
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode(mode === 'signup' ? 'signin' : 'signup');
            }}
            className="font-medium text-[#7C5DFA] hover:underline dark:text-[#B9A4FA]"
          >
            {mode === 'signup' ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </motion.div>
    </div>
  );
}
