import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Camera, Check, MapPin, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { AuthModal } from '../components/AuthModal';
import { AvatarCropperModal } from '../components/AvatarCropperModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { COUNTRIES_AND_STATES, getStatesForCountry } from '../data/locations';
import { CONNECTION_PREFERENCES, type AgeGroup, type Gender, type RoleStatus } from '../types';

const TOTAL_STEPS = 5;
const MIN_GOAL_WORDS = 3;
const MIN_GOAL_CHARS = 10;

export function OnboardingPage() {
  const navigate = useNavigate();
  const {
    firebaseUser,
    onboardingDraft,
    setOnboardingDraft,
    syncOnboardingToProfile,
    detectedLocation,
  } = useAuth();
  const [step, setStep] = useState(1);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [interestInput, setInterestInput] = useState('');
  const [autoDetectedApplied, setAutoDetectedApplied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (autoDetectedApplied || !detectedLocation?.detected || !detectedLocation.country) return;
    setOnboardingDraft((prev) => {
      if (prev.country?.trim()) return prev;
      return {
        ...prev,
        country: detectedLocation.country ?? '',
        state: prev.state?.trim() ? prev.state : (detectedLocation.state ?? ''),
        city: prev.city?.trim() ? prev.city : (detectedLocation.city ?? ''),
      };
    });
    setAutoDetectedApplied(true);
  }, [autoDetectedApplied, detectedLocation, setOnboardingDraft]);

  const maxStep = firebaseUser ? TOTAL_STEPS : 6;
  const availableStates = getStatesForCountry(onboardingDraft.country);

  const trimmedGoals = onboardingDraft.goalsText.trim();
  const goalCharCount = trimmedGoals.length;
  const goalWordCount = trimmedGoals ? trimmedGoals.split(/\s+/).filter(Boolean).length : 0;
  const goalsReady =
    (goalWordCount >= MIN_GOAL_WORDS && goalCharCount >= MIN_GOAL_CHARS) || goalCharCount >= 15;
  const wordsRemaining = Math.max(0, MIN_GOAL_WORDS - goalWordCount);
  const charsRemaining = Math.max(0, MIN_GOAL_CHARS - goalCharCount);

  const nameReady = onboardingDraft.displayName.trim().length >= 1;
  const ageReady =
    typeof onboardingDraft.age === 'number' &&
    onboardingDraft.age >= 13 &&
    onboardingDraft.age <= 120;
  const genderReady = Boolean(onboardingDraft.gender && onboardingDraft.gender !== 'unspecified');
  const roleReady = Boolean(
    onboardingDraft.roleStatus && onboardingDraft.roleStatus !== 'unspecified',
  );
  const countryReady = Boolean(onboardingDraft.country && onboardingDraft.country.trim().length > 0);
  const stateReady =
    availableStates.length === 0 ||
    Boolean(onboardingDraft.state && onboardingDraft.state.trim().length > 0);
  const step1Ready = nameReady && ageReady && genderReady && roleReady && countryReady && stateReady;

  const missingStep1Fields: string[] = [];
  if (!nameReady) missingStep1Fields.push('name');
  if (!ageReady) {
    missingStep1Fields.push(
      typeof onboardingDraft.age === 'number' &&
        (onboardingDraft.age < 13 || onboardingDraft.age > 120)
        ? 'valid age (13–120)'
        : 'age',
    );
  }
  if (!genderReady) missingStep1Fields.push('gender');
  if (!roleReady) missingStep1Fields.push('role');
  if (!countryReady) missingStep1Fields.push('country');
  else if (!stateReady) missingStep1Fields.push('state');

  const formatMissingFields = (fields: string[]) => {
    if (fields.length <= 1) return fields[0] ?? '';
    if (fields.length === 2) return `${fields[0]} and ${fields[1]}`;
    return `${fields.slice(0, -1).join(', ')}, and ${fields[fields.length - 1]}`;
  };

  const canProceed = () => {
    if (step === 1) return step1Ready;
    if (step === 3) return goalsReady;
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

                  <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                        Age
                      </label>
                      <input
                        type="number"
                        min={13}
                        max={120}
                        value={typeof onboardingDraft.age === 'number' ? onboardingDraft.age : ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          if (!raw) {
                            setOnboardingDraft((prev) => ({ ...prev, age: null }));
                            return;
                          }
                          const parsed = Number.parseInt(raw, 10);
                          if (Number.isFinite(parsed)) {
                            setOnboardingDraft((prev) => ({
                              ...prev,
                              age: parsed,
                              ageGroup: parsed < 18 ? 'minor_13_17' : 'adult_18_plus',
                            }));
                          }
                        }}
                        placeholder="e.g. 22"
                        aria-label="Your age"
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                        Gender
                      </label>
                      <select
                        value={onboardingDraft.gender ?? 'unspecified'}
                        onChange={(e) =>
                          setOnboardingDraft((prev) => ({
                            ...prev,
                            gender: e.target.value as Gender,
                          }))
                        }
                        aria-label="Gender"
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                      >
                        <option value="unspecified">Select gender...</option>
                        <option value="female">Female</option>
                        <option value="male">Male</option>
                        <option value="non_binary">Non-binary</option>
                        <option value="prefer_not_to_say">Prefer not to say</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                        I am a
                      </label>
                      <select
                        value={onboardingDraft.roleStatus ?? 'unspecified'}
                        onChange={(e) =>
                          setOnboardingDraft((prev) => ({
                            ...prev,
                            roleStatus: e.target.value as RoleStatus,
                          }))
                        }
                        aria-label="Current role"
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                      >
                        <option value="unspecified">Select role...</option>
                        <option value="student">Student</option>
                        <option value="worker">Working Professional</option>
                        <option value="founder">Founder / Builder</option>
                        <option value="freelancer">Freelancer / Creative</option>
                      </select>
                    </div>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                        Country
                      </label>
                      <select
                        value={onboardingDraft.country ?? ''}
                        onChange={(e) => {
                          const nextCountry = e.target.value;
                          setOnboardingDraft((prev) => ({
                            ...prev,
                            country: nextCountry,
                            state: '',
                          }));
                        }}
                        aria-label="Country"
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                      >
                        <option value="">Select country...</option>
                        {COUNTRIES_AND_STATES.map((c) => (
                          <option key={c.code} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                        State / Region
                      </label>
                      {availableStates.length > 0 ? (
                        <select
                          value={onboardingDraft.state ?? ''}
                          onChange={(e) =>
                            setOnboardingDraft((prev) => ({
                              ...prev,
                              state: e.target.value,
                            }))
                          }
                          aria-label="State or region"
                          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                        >
                          <option value="">Select state...</option>
                          {availableStates.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          maxLength={80}
                          value={onboardingDraft.state ?? ''}
                          onChange={(e) =>
                            setOnboardingDraft((prev) => ({ ...prev, state: e.target.value }))
                          }
                          placeholder={
                            onboardingDraft.country ? 'Enter state or region' : 'Select country first'
                          }
                          disabled={!onboardingDraft.country}
                          aria-label="State or region"
                          className="mt-1.5 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                        />
                      )}
                    </div>
                  </div>

                  {detectedLocation?.detected && detectedLocation.country && (
                    <p className="mt-2.5 inline-flex items-center gap-1.5 text-[11px] text-[#5A5B70] dark:text-[#85869C]">
                      <MapPin className="h-3.5 w-3.5 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                      Suggested from your region:{' '}
                      {[detectedLocation.state, detectedLocation.country].filter(Boolean).join(', ')}
                    </p>
                  )}

                  {!step1Ready && (
                    <p
                      aria-live="polite"
                      className="mt-4 text-xs font-medium text-[#6F4CE6] dark:text-[#D5C9FC]"
                    >
                      Fill in your {formatMissingFields(missingStep1Fields)} to continue.
                    </p>
                  )}

                  <p className="mt-4 text-[11px] text-[#5A5B70] dark:text-[#85869C]">
                    New accounts include a 3-day Free Explorer Trial to filter by gender, country, and state.
                  </p>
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

                  <div
                    aria-live="polite"
                    className="mt-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    {goalsReady ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                        <Check className="h-3.5 w-3.5" />
                        Ready to continue
                      </span>
                    ) : wordsRemaining > 0 ? (
                      <span className="font-medium text-[#6F4CE6] dark:text-[#D5C9FC]">
                        Write {wordsRemaining} more {wordsRemaining === 1 ? 'word' : 'words'} to
                        continue (minimum {MIN_GOAL_WORDS} words)
                      </span>
                    ) : (
                      <span className="font-medium text-[#6F4CE6] dark:text-[#D5C9FC]">
                        Add {charsRemaining} more{' '}
                        {charsRemaining === 1 ? 'character' : 'characters'} to continue
                      </span>
                    )}

                    <span
                      className={`tabular-nums font-medium ${
                        goalsReady
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-[#5A5B70] dark:text-[#85869C]'
                      }`}
                    >
                      {goalsReady
                        ? `${goalWordCount} ${goalWordCount === 1 ? 'word' : 'words'}`
                        : `${goalWordCount} / ${MIN_GOAL_WORDS} words`}
                    </span>
                  </div>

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

              {step <= TOTAL_STEPS && (step >= 4 || canProceed()) && (
                <div className="mt-8 flex items-center justify-between gap-4">
                  {step >= 4 ? (
                    <button
                      type="button"
                      onClick={handleNext}
                      className="min-h-[44px] text-sm font-medium text-[#5A5B70] hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
                    >
                      Skip for now
                    </button>
                  ) : (
                    <div />
                  )}

                  {canProceed() && (
                    <button
                      type="button"
                      onClick={handleNext}
                      className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-[#B9A4FA] px-7 text-sm font-semibold text-[#10111A] shadow-glow-sm transition hover:bg-[#D5C9FC]"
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
                  )}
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
