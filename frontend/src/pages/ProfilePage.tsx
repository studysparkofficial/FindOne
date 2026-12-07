import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  MapPin,
  MessageSquareQuote,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AvatarCropperModal } from '../components/AvatarCropperModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import { COUNTRIES_AND_STATES, getStatesForCountry } from '../data/locations';
import { saveMyProfile, uploadImageWithPresignedUrl } from '../services/api';
import {
  CONNECTION_PREFERENCES,
  PROFILE_PROMPT_QUESTIONS,
  type Availability,
  type CommitmentLevel,
  type Gender,
  type LocationVisibility,
  type ProfilePrompt,
  type RoleStatus,
} from '../types';

export function ProfilePage() {
  const {
    profile,
    onboardingDraft,
    accountDemographics,
    refreshProfile,
    refreshDetectedLocation,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarType, setAvatarType] = useState<'uploaded' | 'generated'>('generated');
  const [ageInput, setAgeInput] = useState('');
  const [gender, setGender] = useState<Gender>('unspecified');
  const [roleStatus, setRoleStatus] = useState<RoleStatus>('unspecified');
  const [country, setCountry] = useState('');
  const [stateName, setStateName] = useState('');
  const [city, setCity] = useState('');
  const [locationVisibility, setLocationVisibility] = useState<LocationVisibility>('state_country');
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [detectNote, setDetectNote] = useState<string | null>(null);
  const [goalsText, setGoalsText] = useState('');
  const [experienceText, setExperienceText] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [interestInput, setInterestInput] = useState('');
  const [connectionPreferences, setConnectionPreferences] = useState<string[]>([]);
  const [commitmentLevel, setCommitmentLevel] = useState<CommitmentLevel>('unspecified');
  const [availability, setAvailability] = useState<Availability>('unspecified');
  const [profilePrompts, setProfilePrompts] = useState<ProfilePrompt[]>([]);

  const [cropFile, setCropFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const src = profile ?? onboardingDraft;
    setDisplayName(src.displayName || '');
    setAvatarUrl(src.avatarUrl ?? null);
    setAvatarType(src.avatarType ?? 'generated');
    const resolvedAge = src.age ?? accountDemographics.age ?? null;
    setAgeInput(typeof resolvedAge === 'number' && resolvedAge >= 13 ? String(resolvedAge) : '');
    const resolvedGender =
      src.gender && src.gender !== 'unspecified' ? src.gender : accountDemographics.gender;
    setGender(resolvedGender || 'unspecified');
    setRoleStatus(src.roleStatus || 'unspecified');
    setCountry(src.country || '');
    setStateName(src.state || '');
    setCity(src.city || '');
    setLocationVisibility(src.locationVisibility || 'state_country');
    setGoalsText(src.goalsText || '');
    setExperienceText(src.experienceText || '');
    setInterests(src.interests || []);
    setConnectionPreferences(src.connectionPreferences || []);
    setCommitmentLevel(src.commitmentLevel || 'unspecified');
    setAvailability(src.availability || 'unspecified');
    setProfilePrompts(src.profilePrompts || []);
  }, [onboardingDraft, profile, accountDemographics]);

  const availableStates = useMemo(() => getStatesForCountry(country), [country]);

  const handleUseDetectedLocation = async () => {
    setDetectingLocation(true);
    setDetectNote(null);
    try {
      const detected = await refreshDetectedLocation();
      if (detected?.detected && detected.country) {
        setCountry(detected.country);
        setStateName(detected.state ?? '');
        if (detected.city) setCity(detected.city);
        setDetectNote(
          `Detected ${[detected.state, detected.country].filter(Boolean).join(', ')}. Save your profile to verify.`,
        );
      } else {
        setDetectNote('Automatic region detection is unavailable on this connection — select manually below.');
      }
    } finally {
      setDetectingLocation(false);
    }
  };

  const completeness = useMemo(() => {
    const answeredPrompts = profilePrompts.filter((p) => p.question.trim() && p.answer.trim());
    const checks = [
      { label: 'Display name', done: displayName.trim().length > 0 },
      { label: 'Goals & ambitions', done: goalsText.trim().length >= 10 },
      { label: 'Current experience', done: experienceText.trim().length >= 10 },
      { label: 'At least 2 interests', done: interests.length >= 2 },
      { label: 'Who you want to meet', done: connectionPreferences.length >= 1 },
      { label: 'Photo or icebreaker prompt', done: Boolean(avatarUrl) || answeredPrompts.length >= 1 },
    ];
    const doneCount = checks.filter((c) => c.done).length;
    const percent = Math.round((doneCount / checks.length) * 100);
    const missing = checks.filter((c) => !c.done).map((c) => c.label);
    return { percent, doneCount, total: checks.length, missing };
  }, [
    avatarUrl,
    connectionPreferences.length,
    displayName,
    experienceText,
    goalsText,
    interests.length,
    profilePrompts,
  ]);

  const handleAddPrompt = () => {
    if (profilePrompts.length >= 3) return;
    const used = new Set(profilePrompts.map((p) => p.question));
    const nextQuestion =
      PROFILE_PROMPT_QUESTIONS.find((q) => !used.has(q)) ?? PROFILE_PROMPT_QUESTIONS[0];
    setProfilePrompts((prev) => [...prev, { question: nextQuestion, answer: '' }]);
  };

  const handleUpdatePrompt = (index: number, patch: Partial<ProfilePrompt>) => {
    setProfilePrompts((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const handleRemovePrompt = (index: number) => {
    setProfilePrompts((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedBanner(false);
    try {
      const cleanPrompts = profilePrompts
        .map((p) => ({ question: p.question.trim(), answer: p.answer.trim() }))
        .filter((p) => p.question && p.answer)
        .slice(0, 3);

      let parsedAge: number | null = null;
      if (ageInput.trim()) {
        const num = Number.parseInt(ageInput.trim(), 10);
        if (!Number.isFinite(num) || num < 13 || num > 120) {
          setError('Please enter a valid age between 13 and 120.');
          setSaving(false);
          return;
        }
        parsedAge = num;
      }

      await saveMyProfile({
        displayName: displayName.trim(),
        avatarUrl,
        avatarType,
        age: parsedAge,
        gender,
        roleStatus,
        country: country.trim(),
        state: stateName.trim(),
        city: city.trim(),
        locationVisibility,
        goalsText: goalsText.trim(),
        experienceText: experienceText.trim(),
        interests,
        connectionPreferences,
        commitmentLevel,
        availability,
        profilePrompts: cleanPrompts,
        isDiscoverable: profile?.isDiscoverable ?? true,
        consentDiscoverable: profile?.consentDiscoverable ?? true,
        consentAiMatching: profile?.consentAiMatching ?? true,
        showOnlineStatus: profile?.showOnlineStatus ?? true,
      });
      await refreshProfile();
      setSavedBanner(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarConfirmed = async ({ blob, dataUrl }: { blob: Blob; dataUrl: string }) => {
    setCropFile(null);
    try {
      const publicUrl = await uploadImageWithPresignedUrl('avatar', blob);
      setAvatarUrl(publicUrl);
      setAvatarType('uploaded');
    } catch {
      // Fallback to preview if cloud storage isn't configured in local dev
      setAvatarUrl(dataUrl);
      setAvatarType('uploaded');
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF]">
          Your Profile
        </h1>
        <p className="mt-1 text-sm text-[#5A5B70] dark:text-[#85869C]">
          Updating your goals or icebreakers automatically refreshes your matching embeddings.
        </p>

        {/* Profile Completeness Card */}
        <div className="glass-panel mt-5 rounded-3xl border border-black/10 p-5 dark:border-white/10">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
              Profile Completeness
            </span>
            <span className="text-sm font-semibold tabular-nums text-[#7C5DFA] dark:text-[#B9A4FA]">
              {completeness.percent}%
            </span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-[#B9A4FA] transition-all duration-300"
              style={{ width: `${completeness.percent}%` }}
            />
          </div>
          {completeness.missing.length > 0 ? (
            <p className="mt-2 text-xs text-[#5A5B70] dark:text-[#85869C]">
              Next up: {completeness.missing.slice(0, 3).join(' · ')}
            </p>
          ) : (
            <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Your profile is complete and ready for high-signal matches.
            </p>
          )}
        </div>

        <form onSubmit={handleSave} className="mt-6 space-y-6">
          {error && (
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}
          {savedBanner && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-200">
              Profile saved and matching embeddings updated.
            </div>
          )}

          <div className="glass-panel flex items-center gap-5 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <GeneratedAvatar name={displayName || 'F'} avatarUrl={avatarUrl} size="lg" />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setCropFile(f);
                e.target.value = '';
              }}
            />
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[#B9A4FA]/40 bg-[#B9A4FA]/10 px-4 text-xs font-medium text-[#7C5DFA] dark:text-[#F4EFFF]"
              >
                <Upload className="h-3.5 w-3.5" />
                Change Photo
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUrl(null);
                    setAvatarType('generated');
                  }}
                  className="min-h-[42px] rounded-full border border-black/15 px-4 text-xs text-[#5A5B70] dark:border-white/10 dark:text-[#85869C]"
                >
                  Use Generated Avatar
                </button>
              )}
            </div>
          </div>

          <div className="glass-panel space-y-5 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                Display Name
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-2 min-h-[46px] w-full rounded-2xl border border-black/10 bg-black/5 px-4 text-sm text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Age
                </label>
                <input
                  type="number"
                  min={13}
                  max={120}
                  value={ageInput}
                  onChange={(e) => setAgeInput(e.target.value)}
                  placeholder="e.g. 22"
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Gender
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as Gender)}
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="unspecified">Not specified</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="non_binary">Non-binary</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Current Role
                </label>
                <select
                  value={roleStatus}
                  onChange={(e) => setRoleStatus(e.target.value as RoleStatus)}
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="unspecified">Not specified</option>
                  <option value="student">Student</option>
                  <option value="worker">Working Professional</option>
                  <option value="founder">Founder / Builder</option>
                  <option value="freelancer">Freelancer / Creative</option>
                </select>
              </div>
            </div>

            {/* Location & Region */}
            <div className="rounded-2xl border border-black/10 bg-black/[0.02] p-4 dark:border-white/10 dark:bg-white/[0.02]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                    Location &amp; Region
                  </span>
                  {profile?.regionVerified && (country || stateName) && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Region verified
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={detectingLocation}
                  onClick={() => void handleUseDetectedLocation()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#B9A4FA]/35 bg-[#B9A4FA]/10 px-3 text-xs font-medium text-[#7C5DFA] transition hover:bg-[#B9A4FA]/20 disabled:opacity-50 dark:text-[#D5C9FC]"
                >
                  {detectingLocation ? 'Detecting...' : 'Auto-detect region'}
                </button>
              </div>

              {detectNote && (
                <p className="mt-2 text-xs text-[#7C5DFA] dark:text-[#D5C9FC]">{detectNote}</p>
              )}

              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-medium text-[#5A5B70] dark:text-[#85869C]">
                    Country
                  </label>
                  <select
                    value={country}
                    onChange={(e) => {
                      setCountry(e.target.value);
                      setStateName('');
                    }}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                  >
                    <option value="">Select country</option>
                    {COUNTRIES_AND_STATES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5A5B70] dark:text-[#85869C]">
                    State / Region
                  </label>
                  {availableStates.length > 0 ? (
                    <select
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                    >
                      <option value="">Select state / region</option>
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
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      placeholder="State / Province"
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[#5A5B70] dark:text-[#85869C]">
                    Public Visibility
                  </label>
                  <select
                    value={
                      Number(ageInput) >= 13 &&
                      Number(ageInput) < 18 &&
                      locationVisibility === 'state_country'
                        ? 'country_only'
                        : locationVisibility
                    }
                    onChange={(e) => setLocationVisibility(e.target.value as LocationVisibility)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                  >
                    {!(Number(ageInput) >= 13 && Number(ageInput) < 18) && (
                      <option value="state_country">Show State &amp; Country</option>
                    )}
                    <option value="country_only">Country only</option>
                    <option value="hidden">Hide my location</option>
                  </select>
                </div>
              </div>

              {Number(ageInput) >= 13 && Number(ageInput) < 18 && (
                <p className="mt-2.5 text-[11px] text-[#5A5B70] dark:text-[#85869C]">
                  Safety privacy: members aged 13–17 only share country-level or hidden location publicly.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                Goals &amp; Ambitions
              </label>
              <textarea
                required
                minLength={10}
                rows={4}
                maxLength={2000}
                value={goalsText}
                onChange={(e) => setGoalsText(e.target.value)}
                className="mt-2 w-full rounded-2xl border border-black/10 bg-black/5 p-4 text-sm leading-relaxed text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                Current Experience
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={experienceText}
                onChange={(e) => setExperienceText(e.target.value)}
                className="mt-2 w-full rounded-2xl border border-black/10 bg-black/5 p-4 text-sm leading-relaxed text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                Interests
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={interestInput}
                  onChange={(e) => setInterestInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = interestInput.trim();
                      if (clean && !interests.includes(clean)) {
                        setInterests([...interests, clean]);
                        setInterestInput('');
                      }
                    }
                  }}
                  placeholder="Add an interest and press Enter..."
                  className="min-h-[42px] flex-1 rounded-xl border border-black/10 bg-black/5 px-3.5 text-sm text-[#10111A] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {interests.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setInterests(interests.filter((i) => i !== tag))}
                    className="rounded-full bg-[#B9A4FA]/15 px-3 py-1 text-xs font-medium text-[#7C5DFA] dark:text-[#D5C9FC]"
                  >
                    {tag} ×
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                Who You&apos;d Love to Meet
              </label>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {CONNECTION_PREFERENCES.map((pref) => {
                  const selected = connectionPreferences.includes(pref);
                  return (
                    <button
                      key={pref}
                      type="button"
                      onClick={() =>
                        setConnectionPreferences((prev) =>
                          selected ? prev.filter((p) => p !== pref) : [...prev, pref],
                        )
                      }
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition ${
                        selected
                          ? 'border-[#B9A4FA] bg-[#B9A4FA]/20 text-[#10111A] dark:text-[#F4EFFF]'
                          : 'border-black/10 text-[#5A5B70] dark:border-white/10 dark:text-[#85869C]'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3 text-[#7C5DFA] dark:text-[#B9A4FA]" />}
                      {pref}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  Commitment Level
                </label>
                <select
                  value={commitmentLevel}
                  onChange={(e) => setCommitmentLevel(e.target.value as CommitmentLevel)}
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="unspecified">Prefer not to say</option>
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
                  value={availability}
                  onChange={(e) => setAvailability(e.target.value as Availability)}
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                >
                  <option value="unspecified">Prefer not to say</option>
                  <option value="flexible">Flexible</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekends">Weekends</option>
                  <option value="evenings">Evenings</option>
                </select>
              </div>
            </div>
          </div>

          {/* Profile Prompts (Icebreakers) */}
          <div className="glass-panel space-y-4 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                  <MessageSquareQuote className="h-4 w-4 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                  Profile Icebreakers ({profilePrompts.length}/3)
                </h2>
                <p className="mt-1 text-xs text-[#5A5B70] dark:text-[#85869C]">
                  Optional conversation starters shown on your Discover card and in chat info.
                </p>
              </div>
              {profilePrompts.length < 3 && (
                <button
                  type="button"
                  onClick={handleAddPrompt}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border border-[#B9A4FA]/40 bg-[#B9A4FA]/10 px-3.5 text-xs font-medium text-[#7C5DFA] dark:text-[#D5C9FC]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add prompt
                </button>
              )}
            </div>

            {profilePrompts.length === 0 ? (
              <p className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                Add a quick icebreaker so matches have an effortless way to say hello.
              </p>
            ) : (
              <div className="space-y-3">
                {profilePrompts.map((prompt, index) => (
                  <div
                    key={`${index}-${prompt.question}`}
                    className="space-y-2.5 rounded-2xl border border-black/10 bg-black/[0.03] p-4 dark:border-white/10 dark:bg-white/[0.03]"
                  >
                    <div className="flex items-center gap-2">
                      <select
                        value={prompt.question}
                        onChange={(e) => handleUpdatePrompt(index, { question: e.target.value })}
                        className="min-h-[38px] flex-1 rounded-xl border border-black/10 bg-white px-3 text-xs font-medium text-[#10111A] dark:border-white/10 dark:bg-[#171928] dark:text-[#F4EFFF]"
                      >
                        {PROFILE_PROMPT_QUESTIONS.map((q) => (
                          <option key={q} value={q}>
                            {q}
                          </option>
                        ))}
                        {!PROFILE_PROMPT_QUESTIONS.includes(
                          prompt.question as (typeof PROFILE_PROMPT_QUESTIONS)[number],
                        ) && (
                          <option value={prompt.question}>{prompt.question}</option>
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemovePrompt(index)}
                        aria-label="Remove icebreaker prompt"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[#5A5B70] hover:bg-rose-500/10 hover:text-rose-500 dark:text-[#85869C]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <input
                      type="text"
                      maxLength={280}
                      value={prompt.answer}
                      onChange={(e) => handleUpdatePrompt(index, { answer: e.target.value })}
                      placeholder="Write a short, authentic answer..."
                      className="min-h-[42px] w-full rounded-xl border border-black/10 bg-white px-3.5 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-[#B9A4FA] px-7 text-sm font-semibold text-[#10111A] shadow-glow-sm hover:bg-[#D5C9FC] disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </div>

      {cropFile && (
        <AvatarCropperModal
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onConfirm={handleAvatarConfirmed}
        />
      )}
    </AppShell>
  );
}
