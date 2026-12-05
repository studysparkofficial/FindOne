import React, { useEffect, useRef, useState } from 'react';
import { Check, Save, Upload } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AvatarCropperModal } from '../components/AvatarCropperModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import { saveMyProfile, uploadImageWithPresignedUrl } from '../services/api';
import { CONNECTION_PREFERENCES, type Availability, type CommitmentLevel } from '../types';

export function ProfilePage() {
  const { profile, onboardingDraft, refreshProfile } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarType, setAvatarType] = useState<'uploaded' | 'generated'>('generated');
  const [goalsText, setGoalsText] = useState('');
  const [experienceText, setExperienceText] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [interestInput, setInterestInput] = useState('');
  const [connectionPreferences, setConnectionPreferences] = useState<string[]>([]);
  const [commitmentLevel, setCommitmentLevel] = useState<CommitmentLevel>('unspecified');
  const [availability, setAvailability] = useState<Availability>('unspecified');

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
    setGoalsText(src.goalsText || '');
    setExperienceText(src.experienceText || '');
    setInterests(src.interests || []);
    setConnectionPreferences(src.connectionPreferences || []);
    setCommitmentLevel(src.commitmentLevel || 'unspecified');
    setAvailability(src.availability || 'unspecified');
  }, [onboardingDraft, profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedBanner(false);
    try {
      await saveMyProfile({
        displayName: displayName.trim(),
        avatarUrl,
        avatarType,
        goalsText: goalsText.trim(),
        experienceText: experienceText.trim(),
        interests,
        connectionPreferences,
        commitmentLevel,
        availability,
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
          Updating your goals automatically refreshes your AI matching embeddings.
        </p>

        <form onSubmit={handleSave} className="mt-7 space-y-6">
          {error && (
            <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-xs text-rose-200">
              {error}
            </div>
          )}
          {savedBanner && (
            <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-xs text-emerald-200">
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
                  className="min-h-[42px] rounded-full border border-white/10 px-4 text-xs text-[#85869C]"
                >
                  Use Generated Avatar
                </button>
              )}
            </div>
          </div>

          <div className="glass-panel space-y-5 rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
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

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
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
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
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
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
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
                  placeholder="Add an interest..."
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
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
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
                          : 'border-black/10 text-[#85869C] dark:border-white/10'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3 text-[#B9A4FA]" />}
                      {pref}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                  Commitment Level
                </label>
                <select
                  value={commitmentLevel}
                  onChange={(e) => setCommitmentLevel(e.target.value as CommitmentLevel)}
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                >
                  <option value="unspecified">Prefer not to say</option>
                  <option value="casual">Casual check-ins</option>
                  <option value="steady">Steady weekly growth</option>
                  <option value="deep">Deep collaboration</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#85869C]">
                  Availability
                </label>
                <select
                  value={availability}
                  onChange={(e) => setAvailability(e.target.value as Availability)}
                  className="mt-2 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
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
