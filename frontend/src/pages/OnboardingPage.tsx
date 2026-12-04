import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Camera, Check, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { AuthModal } from '../components/AuthModal';
import { AvatarCropperModal } from '../components/AvatarCropperModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { CONNECTION_PREFERENCES, type AgeGroup } from '../types';

const TOTAL_STEPS = 5;

export function OnboardingPage() {
  const navigate = useNavigate();
  const { firebaseUser, onboardingDraft, setOnboardingDraft, syncOnboardingToProfile } = useAuth();
  const [step, setStep] = useState(1);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [interestInput, setInterestInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const maxStep = firebaseUser ? TOTAL_STEPS : 6;

  const canProceed = () => {
    if (step === 1) return onboardingDraft.displayName.trim().length >= 1;
    if (step === 3) return onboardingDraft.goalsText.trim().length >= 10;
    return true;
  };

  const handleNext = async () => {
    if (!canProceed()) return;
    if (step < maxStep) {
      setStep((s) => s + 1);
    } else {
      if (firebaseUser) {
        await syncOnboardingToProfile(true).catch(() => undefined);
      }
      navigate('/matching');
    }
  };

  const handleBack = () => {
    if (step > 1) {
      setStep((s) => s - 1);
    } else {
      navigate('/');
    }
  };

  const togglePreference = (pref: string) => {
    setOnboardingDraft((prev) => {
      const exists = prev.connectionPreferences.includes(pref);
      return {
        ...prev,
        connectionPreferences: exists
          ? prev.connectionPreferences.filter((p) => p !== pref)
          : [...prev.connectionPreferences, pref],
      };
    });
  };

  const addInterest = () => {
    const clean = interestInput.trim();
    if (!clean) return;
    setOnboardingDraft((prev) => {
      if (prev.interests.some((i) => i.toLowerCase() === clean.toLowerCase())) return prev;
      return { ...prev, interests: [...prev.interests.slice(0, 11), clean] };
    });
    setInterestInput('');
  };

  return (
    <div className="relative flex min-h-screen flex-col">
      <AmbientCanvas />

      <header className="pt-safe relative z-10 mx-auto flex h-20 w-full max-w-3xl items-center justify-between px-6">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-full px-3 text-sm text-[#5A5B70] transition hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </button>

        <Logo size="sm" showWordmark={false} />

        <span className="text-xs font-medium text-[#85869C]">
          {Math.min(step, TOTAL_STEPS)} of {TOTAL_STEPS}
        </span>
      </header>

      {/* Progress bar */}
      <div className="relative z-10 mx-auto w-full max-w-xl px-6">
        <div className="h-1 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
          <motion.div
            className="h-full rounded-full bg-[#B9A4FA]"
            initial={false}
            animate={{ width: `${(Math.min(step, TOTAL_STEPS) / TOTAL_STEPS) * 100}%` }}
            transition={{ duration: 0.35 }}
          />
        </div>
      </div>

      <main className="relative z-10 flex flex-1 items-center justify-center px-6 py-10">
        <div className="w-full max-w-xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -14 }}
              transition={{ duration: 0.28 }}
              className="glass-panel rounded-3xl border border-black/10 p-7 shadow-xl dark:border-white/10 sm:p-10"
            >
              {step === 1 && (
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                    What should we call you?
                  </h1>
                  <p className="mt-2 text-sm text-[#5A5B70] dark:text-[#85869C]">
                    First name or nickname is wonderful.
                  </p>
                  <input
                    type="text"
                    autoFocus
                    maxLength={80}
                    value={onboardingDraft.displayName}
                    onChange={(e) =>
                      setOnboardingDraft((prev) => ({ ...prev, displayName: e.target.value }))
                    }
                    onKeyDown={(e) => e.key === 'Enter' && handleNext()}
                    placeholder="Your name"
                    className="mt-7 min-h-[54px] w-full rounded-2xl border border-black/10 bg-black/5 px-5 text-lg text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                  />
                </div>
              )}

              {step === 2 && (
                <div className="text-center">
                  <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                    Let&apos;s put a face to your dream.
                  </h1>
                  <p className="mt-2 text-sm text-[#5A5B70] dark:text-[#85869C]">
                    Upload a photo or keep your unique constellation avatar.
                  </p>

                  <div className="my-8 flex flex-col items-center gap-5">
                    <GeneratedAvatar
                      name={onboardingDraft.displayName || 'F'}
                      avatarUrl={onboardingDraft.avatarPreviewDataUrl}
                      size="xl"
                    />

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) setCropFile(file);
                        e.target.value = '';
                      }}
                    />

                    <div className="flex flex-wrap justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#B9A4FA]/40 bg-[#B9A4FA]/10 px-5 text-sm font-medium text-[#7C5DFA] transition hover:bg-[#B9A4FA]/20 dark:text-[#F4EFFF]"
                      >
                        <Upload className="h-4 w-4" />
                        Upload Photo
                      </button>

                      {onboardingDraft.avatarPreviewDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setOnboardingDraft((prev) => ({
                              ...prev,
                              avatarPreviewDataUrl: null,
                              avatarUrl: null,
                              avatarType: 'generated',
                            }))
                          }
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-black/10 px-5 text-sm text-[#5A5B70] hover:text-[#10111A] dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
                        >
                          <Camera className="h-4 w-4" />
                          Use Generated Avatar
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                    What are you dreaming of becoming?
                  </h1>
                  <p className="mt-2 text-sm text-[#5A5B70] dark:text-[#85869C]">
                    Write naturally in any language. Our AI understands meaning, not just keywords.
                  </p>

                  <textarea
                    autoFocus
                    rows={4}
                    maxLength={2000}
                    value={onboardingDraft.goalsText}
                    onChange={(e) =>
                      setOnboardingDraft((prev) => ({ ...prev, goalsText: e.target.value }))
                    }
                    placeholder="I want to become an AI engineer, build my own startup, travel the world and find someone who is equally passionate about technology."
                    className="mt-6 w-full resize-y rounded-2xl border border-black/10 bg-black/5 p-4 text-base leading-relaxed text-[#10111A] placeholder-[#85869C]/70 focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                  />

                  <div className="mt-4">
                    <label className="text-xs font-medium text-[#85869C]">
                      Optional interests (press Enter to add)
                    </label>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        value={interestInput}
                        onChange={(e) => setInterestInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addInterest();
                          }
                        }}
                        placeholder="e.g. Artificial Intelligence, Design, Philosophy"
                        className="min-h-[42px] flex-1 rounded-xl border border-black/10 bg-black/5 px-3.5 text-sm text-[#10111A] placeholder-[#85869C]/70 focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                      />
                      <button
                        type="button"
                        onClick={addInterest}
                        className="min-h-[42px] rounded-xl bg-[#B9A4FA]/20 px-4 text-xs font-semibold text-[#7C5DFA] dark:text-[#B9A4FA]"
                      >
                        Add
                      </button>
                    </div>
                    {onboardingDraft.interests.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {onboardingDraft.interests.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              setOnboardingDraft((prev) => ({
                                ...prev,
                                interests: prev.interests.filter((i) => i !== tag),
                              }))
                            }
                            className="rounded-full bg-[#B9A4FA]/15 px-3 py-1 text-xs font-medium text-[#7C5DFA] dark:text-[#D5C9FC]"
                          >
                            {tag} ×
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {step === 4 && (
                <div>
                  <div className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-[#B9A4FA]/10 px-3 py-1 text-xs font-medium text-[#7C5DFA] dark:text-[#B9A4FA]">
                    Optional
                  </div>
                  <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                    Where are you in your journey?
                  </h1>
                  <p className="mt-2 text-sm text-[#5A5B70] dark:text-[#85869C]">
                    Share your current experience, education, skills, or milestones so far.
                  </p>

                  <textarea
                    autoFocus
                    rows={4}
                    maxLength={2000}
                    value={onboardingDraft.experienceText}
                    onChange={(e) =>
                      setOnboardingDraft((prev) => ({ ...prev, experienceText: e.target.value }))
                    }
                    placeholder="e.g. Studying computer science, built two side projects, and currently learning machine learning..."
                    className="mt-6 w-full resize-y rounded-2xl border border-black/10 bg-black/5 p-4 text-base leading-relaxed text-[#10111A] placeholder-[#85869C]/70 focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                  />
                </div>
              )}

              {step === 5 && (
                <div>
                  <div className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-[#B9A4FA]/10 px-3 py-1 text-xs font-medium text-[#7C5DFA] dark:text-[#B9A4FA]">
                    Optional
                  </div>
                  <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                    Who would you love to meet?
                  </h1>
                  <p className="mt-2 text-sm text-[#5A5B70] dark:text-[#85869C]">
                    Choose as many as resonate with you.
                  </p>

                  <div className="mt-6 flex flex-wrap gap-2.5">
                    {CONNECTION_PREFERENCES.map((pref) => {
                      const selected = onboardingDraft.connectionPreferences.includes(pref);
                      return (
                        <button
                          key={pref}
                          type="button"
                          onClick={() => togglePreference(pref)}
                          className={`inline-flex min-h-[42px] items-center gap-2 rounded-full border px-4 text-sm font-medium transition ${
                            selected
                              ? 'border-[#B9A4FA] bg-[#B9A4FA]/20 text-[#10111A] dark:text-[#F4EFFF]'
                              : 'border-black/10 text-[#5A5B70] hover:border-[#B9A4FA]/40 dark:border-white/10 dark:text-[#85869C]'
                          }`}
                        >
                          {selected && <Check className="h-3.5 w-3.5 text-[#B9A4FA]" />}
                          {pref}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-6 border-t border-black/10 pt-5 dark:border-white/10">
                    <label className="block text-xs font-medium text-[#85869C]">
                      Age group (for age-appropriate matching)
                    </label>
                    <div className="mt-2 flex gap-2.5">
                      {(
                        [
                          { value: 'adult_18_plus', label: '18 or older' },
                          { value: 'minor_13_17', label: '13 – 17' },
                        ] as Array<{ value: AgeGroup; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setOnboardingDraft((prev) => ({ ...prev, ageGroup: opt.value }))
                          }
                          className={`min-h-[40px] rounded-full border px-4 text-xs font-medium transition ${
                            onboardingDraft.ageGroup === opt.value
                              ? 'border-[#B9A4FA] bg-[#B9A4FA]/15 text-[#10111A] dark:text-[#F4EFFF]'
                              : 'border-black/10 text-[#85869C] dark:border-white/10'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {step === 6 && !firebaseUser && (
                <div className="text-center">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#B9A4FA]/15 text-[#B9A4FA]">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-3xl">
                    Save your profile before we search?
                  </h1>
                  <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
                    Sign in to save your goals and become discoverable to people who share your
                    dream—or continue as a guest first.
                  </p>

                  <div className="mt-8 flex flex-col gap-3">
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[#B9A4FA] px-6 text-sm font-semibold text-[#10111A] shadow-glow-sm transition hover:bg-[#D5C9FC]"
                    >
                      <Sparkles className="h-4 w-4" />
                      Sign In &amp; Save Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('/matching')}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-black/10 px-6 text-sm font-medium text-[#5A5B70] transition hover:border-[#B9A4FA]/40 hover:text-[#10111A] dark:border-white/15 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
                    >
                      Continue Without Account
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {step <= TOTAL_STEPS && (
                <div className="mt-8 flex items-center justify-between gap-4">
                  {step >= 4 ? (
                    <button
                      type="button"
                      onClick={handleNext}
                      className="min-h-[44px] text-sm font-medium text-[#85869C] hover:text-[#F4EFFF]"
                    >
                      Skip for now
                    </button>
                  ) : (
                    <div />
                  )}

                  <button
                    type="button"
                    disabled={!canProceed()}
                    onClick={handleNext}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-[#B9A4FA] px-7 text-sm font-semibold text-[#10111A] shadow-glow-sm transition hover:bg-[#D5C9FC] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {step === TOTAL_STEPS && firebaseUser ? (
                      <>
                        <Sparkles className="h-4 w-4" />
                        Find My Person
                      </>
                    ) : (
                      <>
                        Continue
                        <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        headline="Save your dream."
        subheadline="Sign in or create an account to save your profile and find your person."
        onSuccess={async () => {
          setAuthModalOpen(false);
          await syncOnboardingToProfile(true).catch(() => undefined);
          navigate('/matching');
        }}
      />

      {cropFile && (
        <AvatarCropperModal
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onConfirm={({ dataUrl }) => {
            setOnboardingDraft((prev) => ({
              ...prev,
              avatarPreviewDataUrl: dataUrl,
              avatarType: 'uploaded',
            }));
            setCropFile(null);
          }}
        />
      )}
    </div>
  );
}
