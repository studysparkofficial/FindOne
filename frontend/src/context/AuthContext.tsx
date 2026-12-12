import type { User as FirebaseUser } from 'firebase/auth';
import { onAuthStateChanged } from 'firebase/auth';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  detectMyLocation,
  fetchMyProfile,
  saveMyProfile,
  uploadImageWithPresignedUrl,
} from '../services/api';
import { auth, previewMode, isFirebaseConfigured, signOutUser } from '../services/firebase';
import {
  DEFAULT_ONBOARDING_DRAFT,
  type AgeGroup,
  type ConnectionItem,
  type DetectedLocation,
  type EntitlementInfo,
  type Gender,
  type MatchProfile,
  type OnboardingDraft,
  type UserProfile,
} from '../types';

const DRAFT_STORAGE_KEY = 'findone_onboarding_draft';
const PENDING_MATCH_KEY = previewMode ? 'findone_sample_match' : 'findone_pending_match';
const SKIPPED_IDS_KEY = previewMode ? 'findone_sample_skipped' : 'findone_skipped_ids';

export interface CachedConnectionsState {
  incoming: ConnectionItem[];
  outgoing: ConnectionItem[];
  accepted: ConnectionItem[];
}

const EMPTY_CONNECTIONS: CachedConnectionsState = {
  incoming: [],
  outgoing: [],
  accepted: [],
};

function userStorageKey(uid: string, suffix: string): string {
  return `findone_user_${uid}_${suffix}`;
}

export function loadLocalJson<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const MSG_CACHE_KEY_RE = /^findone_user_[^_]+_msgs_/;

function evictLocalMessageCaches(keepKey?: string, maxToDelete = Infinity): number {
  if (typeof window === 'undefined') return 0;
  let removed = 0;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && MSG_CACHE_KEY_RE.test(k) && k !== keepKey) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      if (removed >= maxToDelete) break;
      window.localStorage.removeItem(k);
      removed++;
    }
  } catch {
    // Ignore storage errors
  }
  return removed;
}

export function pruneLocalMessageCaches(maxConversations = 12, keepKey?: string): void {
  if (typeof window === 'undefined') return;
  try {
    const msgKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && MSG_CACHE_KEY_RE.test(k) && k !== keepKey) {
        msgKeys.push(k);
      }
    }
    const excess = msgKeys.length - Math.max(0, maxConversations - (keepKey ? 1 : 0));
    if (excess > 0) {
      for (let i = 0; i < excess; i++) {
        window.localStorage.removeItem(msgKeys[i]);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function saveLocalJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify(value);
  try {
    window.localStorage.setItem(key, serialized);
  } catch {
    // Evict cached chat transcripts first if browser localStorage quota is full, then retry once
    if (evictLocalMessageCaches(key) > 0) {
      try {
        window.localStorage.setItem(key, serialized);
      } catch {
        // Still over quota; ignore gracefully
      }
    }
  }
}

export function removeLocalKey(key: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function profileToDraft(profile: UserProfile, ageGroup?: AgeGroup): OnboardingDraft {
  const derivedGroup: AgeGroup =
    typeof profile.age === 'number'
      ? profile.age < 18
        ? 'minor_13_17'
        : 'adult_18_plus'
      : ageGroup ?? 'adult_18_plus';
  return {
    displayName: profile.displayName || '',
    avatarUrl: profile.avatarUrl ?? null,
    avatarPreviewDataUrl: profile.avatarUrl ?? null,
    avatarType: profile.avatarType ?? 'generated',
    age: profile.age ?? null,
    gender: profile.gender ?? 'unspecified',
    roleStatus: profile.roleStatus ?? 'unspecified',
    country: profile.country || '',
    state: profile.state || '',
    city: profile.city || '',
    locationVisibility: profile.locationVisibility ?? 'state_country',
    goalsText: profile.goalsText || '',
    experienceText: profile.experienceText || '',
    interests: profile.interests || [],
    connectionPreferences: profile.connectionPreferences || [],
    commitmentLevel: profile.commitmentLevel || 'unspecified',
    availability: profile.availability || 'unspecified',
    ageGroup: derivedGroup,
    profilePrompts: profile.profilePrompts || [],
  };
}

export interface AccountDemographics {
  age: number | null;
  ageGroup: AgeGroup;
  gender: Gender;
}

const DEFAULT_DEMOGRAPHICS: AccountDemographics = {
  age: null,
  ageGroup: 'adult_18_plus',
  gender: 'unspecified',
};

const DEFAULT_ENTITLEMENT: EntitlementInfo = {
  planTier: 'free',
  effectiveTier: 'trial',
  isTrialActive: true,
  isPlusActive: false,
  canUsePremiumFilters: true,
  trialStartedAt: null,
  trialEndsAt: null,
  trialHoursRemaining: 72,
  trialDaysRemaining: 3,
  plusExpiresAt: null,
};

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  backendUserId: string | null;
  profile: UserProfile | null;
  accountDemographics: AccountDemographics;
  entitlement: EntitlementInfo;
  setEntitlement: (next: EntitlementInfo) => void;
  detectedLocation: DetectedLocation | null;
  refreshDetectedLocation: () => Promise<DetectedLocation | null>;
  isReturningUser: boolean;
  loadingAuth: boolean;
  isFirebaseConfigured: boolean;
  onboardingDraft: OnboardingDraft;
  setOnboardingDraft: React.Dispatch<React.SetStateAction<OnboardingDraft>>;
  clearOnboardingDraft: () => void;
  pendingMatch: MatchProfile | null;
  setPendingMatch: (match: MatchProfile | null) => void;
  skippedIds: string[];
  addSkippedId: (id: string) => void;
  clearSkippedIds: () => void;
  cachedConnections: CachedConnectionsState;
  setCachedConnections: (connections: CachedConnectionsState) => void;
  setProfileOptimistic: (nextProfile: UserProfile) => void;
  refreshProfile: () => Promise<void>;
  syncOnboardingToProfile: (consentDiscoverable: boolean) => Promise<UserProfile | null>;
  clearUserLocalCache: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [backendUserId, setBackendUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [accountDemographics, setAccountDemographics] =
    useState<AccountDemographics>(DEFAULT_DEMOGRAPHICS);
  const [entitlement, setEntitlement] = useState<EntitlementInfo>(DEFAULT_ENTITLEMENT);
  const [detectedLocation, setDetectedLocation] = useState<DetectedLocation | null>(null);
  const [isReturningUser, setIsReturningUser] = useState<boolean>(false);
  const [loadingAuth, setLoadingAuth] = useState<boolean>(isFirebaseConfigured);

  const [onboardingDraft, setOnboardingDraft] = useState<OnboardingDraft>(() =>
    loadLocalJson<OnboardingDraft>(DRAFT_STORAGE_KEY, DEFAULT_ONBOARDING_DRAFT),
  );

  const [pendingMatch, setPendingMatchState] = useState<MatchProfile | null>(() =>
    loadLocalJson<MatchProfile | null>(PENDING_MATCH_KEY, null),
  );

  const [skippedIds, setSkippedIds] = useState<string[]>(() =>
    loadLocalJson<string[]>(SKIPPED_IDS_KEY, []),
  );

  const [cachedConnections, setCachedConnectionsState] =
    useState<CachedConnectionsState>(EMPTY_CONNECTIONS);

  useEffect(() => {
    const compactDraft: OnboardingDraft =
      onboardingDraft.avatarPreviewDataUrl &&
      onboardingDraft.avatarPreviewDataUrl.startsWith('data:') &&
      onboardingDraft.avatarPreviewDataUrl.length > 120_000
        ? { ...onboardingDraft, avatarPreviewDataUrl: null }
        : onboardingDraft;
    saveLocalJson(DRAFT_STORAGE_KEY, compactDraft);
  }, [onboardingDraft]);

  const setPendingMatch = useCallback((match: MatchProfile | null) => {
    setPendingMatchState(match);
    if (match) {
      saveLocalJson(PENDING_MATCH_KEY, match);
    } else {
      removeLocalKey(PENDING_MATCH_KEY);
    }
  }, []);

  const addSkippedId = useCallback(
    (id: string) => {
      setSkippedIds((prev) => {
        if (prev.includes(id)) return prev;
        const next = [...prev, id];
        saveLocalJson(SKIPPED_IDS_KEY, next);
        if (firebaseUser?.uid) {
          saveLocalJson(userStorageKey(firebaseUser.uid, 'skipped'), next);
        }
        return next;
      });
    },
    [firebaseUser?.uid],
  );

  const clearSkippedIds = useCallback(() => {
    setSkippedIds([]);
    removeLocalKey(SKIPPED_IDS_KEY);
    const uid = auth?.currentUser?.uid ?? firebaseUser?.uid;
    if (uid) {
      removeLocalKey(userStorageKey(uid, 'skipped'));
    }
  }, [firebaseUser?.uid]);

  const setCachedConnections = useCallback(
    (connections: CachedConnectionsState) => {
      setCachedConnectionsState(connections);
      if (firebaseUser?.uid) {
        saveLocalJson(userStorageKey(firebaseUser.uid, 'connections'), connections);
      }
    },
    [firebaseUser?.uid],
  );

  const setProfileOptimistic = useCallback(
    (nextProfile: UserProfile) => {
      setProfile(nextProfile);
      const uid = auth?.currentUser?.uid ?? firebaseUser?.uid;
      if (uid) {
        saveLocalJson(userStorageKey(uid, 'profile'), nextProfile);
      }
    },
    [firebaseUser?.uid],
  );

  const clearOnboardingDraft = useCallback(() => {
    setOnboardingDraft(DEFAULT_ONBOARDING_DRAFT);
    removeLocalKey(DRAFT_STORAGE_KEY);
  }, []);

  const applyRestoredUserState = useCallback(
    (uid: string, loadedProfile: UserProfile | null, demographics?: AccountDemographics) => {
      if (!loadedProfile) return;
      saveLocalJson(userStorageKey(uid, 'profile'), loadedProfile);
      saveLocalJson(userStorageKey(uid, 'has_logged_in'), true);
      setIsReturningUser(true);

      // Populate draft from saved profile if draft is blank so returning users see all prior data
      setOnboardingDraft((prev) => {
        if (prev.goalsText.trim().length >= 10) return prev;
        return profileToDraft(loadedProfile, demographics?.ageGroup);
      });
    },
    [],
  );

  const refreshDetectedLocation = useCallback(async (): Promise<DetectedLocation | null> => {
    try {
      const detected = await detectMyLocation();
      setDetectedLocation(detected);
      return detected;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!previewMode) void refreshDetectedLocation();
  }, [refreshDetectedLocation]);

  const refreshProfile = useCallback(async () => {
    const currentUser = auth?.currentUser;
    if (!currentUser) {
      setBackendUserId(null);
      setProfile(null);
      setAccountDemographics(DEFAULT_DEMOGRAPHICS);
      setEntitlement(DEFAULT_ENTITLEMENT);
      return;
    }
    try {
      const data = await fetchMyProfile();
      const demographics: AccountDemographics = {
        age: data.user.age ?? null,
        ageGroup: data.user.ageGroup ?? 'adult_18_plus',
        gender: data.user.gender ?? 'unspecified',
      };
      setBackendUserId(data.user.id);
      setAccountDemographics(demographics);
      if (data.entitlement) {
        setEntitlement(data.entitlement);
      }
      setProfile(data.profile);
      if (data.profile) {
        applyRestoredUserState(currentUser.uid, data.profile, demographics);
      } else if (demographics.age !== null || demographics.gender !== 'unspecified') {
        setOnboardingDraft((prev) => ({
          ...prev,
          age: prev.age ?? demographics.age,
          ageGroup: demographics.age !== null ? demographics.ageGroup : prev.ageGroup,
          gender:
            prev.gender && prev.gender !== 'unspecified' ? prev.gender : demographics.gender,
        }));
      }
    } catch (err) {
      console.error('Failed to load profile:', err);
    }
  }, [applyRestoredUserState]);

  useEffect(() => {
    if (!auth) {
      setLoadingAuth(false);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        // Hydrate previous user data from localStorage immediately for smooth 2nd-time login
        const cachedProf = loadLocalJson<UserProfile | null>(
          userStorageKey(user.uid, 'profile'),
          null,
        );
        const cachedConns = loadLocalJson<CachedConnectionsState>(
          userStorageKey(user.uid, 'connections'),
          EMPTY_CONNECTIONS,
        );
        const cachedSkips = loadLocalJson<string[]>(
          userStorageKey(user.uid, 'skipped'),
          [],
        );
        const seenBefore = loadLocalJson<boolean>(
          userStorageKey(user.uid, 'has_logged_in'),
          false,
        );

        if (cachedProf) {
          setProfile(cachedProf);
          setIsReturningUser(true);
          setOnboardingDraft((prev) =>
            prev.goalsText.trim().length >= 10 ? prev : profileToDraft(cachedProf),
          );
        } else if (seenBefore) {
          setIsReturningUser(true);
        }

        if (
          cachedConns.accepted.length > 0 ||
          cachedConns.incoming.length > 0 ||
          cachedConns.outgoing.length > 0
        ) {
          setCachedConnectionsState(cachedConns);
        }

        if (seenBefore) {
          setSkippedIds(cachedSkips);
          saveLocalJson(SKIPPED_IDS_KEY, cachedSkips);
        } else if (cachedSkips.length > 0) {
          setSkippedIds((prev) => {
            const merged = Array.from(new Set([...prev, ...cachedSkips]));
            saveLocalJson(SKIPPED_IDS_KEY, merged);
            return merged;
          });
        }

        if (cachedProf) {
          setLoadingAuth(false);
          void refreshProfile();
        } else {
          await refreshProfile();
          setLoadingAuth(false);
        }
      } else {
        setBackendUserId(null);
        setProfile(null);
        setAccountDemographics(DEFAULT_DEMOGRAPHICS);
        setEntitlement(DEFAULT_ENTITLEMENT);
        setIsReturningUser(false);
        setCachedConnectionsState(EMPTY_CONNECTIONS);
        setLoadingAuth(false);
      }
    });
    return () => unsub();
  }, [refreshProfile]);

  const syncOnboardingToProfile = useCallback(
    async (consentDiscoverable: boolean): Promise<UserProfile | null> => {
      const currentUser = auth?.currentUser;
      if (!currentUser || !onboardingDraft.goalsText.trim()) {
        return profile;
      }

      let resolvedAvatarUrl = onboardingDraft.avatarUrl;
      if (!resolvedAvatarUrl && onboardingDraft.avatarPreviewDataUrl?.startsWith('data:image/')) {
        try {
          const blob = await (await fetch(onboardingDraft.avatarPreviewDataUrl)).blob();
          resolvedAvatarUrl = await uploadImageWithPresignedUrl('avatar', blob);
        } catch {
          resolvedAvatarUrl = onboardingDraft.avatarPreviewDataUrl;
        }
      }

      const resolvedAge = onboardingDraft.age ?? accountDemographics.age ?? null;
      const resolvedGender =
        onboardingDraft.gender && onboardingDraft.gender !== 'unspecified'
          ? onboardingDraft.gender
          : accountDemographics.gender;

      const saved = await saveMyProfile({
        displayName: onboardingDraft.displayName.trim() || currentUser.displayName || 'Dreamer',
        avatarUrl: resolvedAvatarUrl,
        avatarType: resolvedAvatarUrl ? 'uploaded' : onboardingDraft.avatarType,
        age: resolvedAge,
        gender: resolvedGender,
        roleStatus: onboardingDraft.roleStatus ?? 'unspecified',
        country: onboardingDraft.country?.trim() || '',
        state: onboardingDraft.state?.trim() || '',
        city: onboardingDraft.city?.trim() || '',
        locationVisibility: onboardingDraft.locationVisibility ?? 'state_country',
        goalsText: onboardingDraft.goalsText.trim(),
        experienceText: onboardingDraft.experienceText.trim(),
        interests: onboardingDraft.interests,
        connectionPreferences: onboardingDraft.connectionPreferences,
        commitmentLevel: onboardingDraft.commitmentLevel,
        availability: onboardingDraft.availability,
        profilePrompts: onboardingDraft.profilePrompts ?? [],
        isDiscoverable: consentDiscoverable,
        consentDiscoverable,
        consentAiMatching: profile?.consentAiMatching ?? true,
        showOnlineStatus: profile?.showOnlineStatus ?? true,
      });
      setProfile(saved.profile);
      if (saved.entitlement) {
        setEntitlement(saved.entitlement);
      }
      if (typeof saved.profile.age === 'number' || (saved.profile.gender && saved.profile.gender !== 'unspecified')) {
        setAccountDemographics((prev) => ({
          age: saved.profile.age ?? prev.age,
          ageGroup:
            typeof saved.profile.age === 'number'
              ? saved.profile.age < 18
                ? 'minor_13_17'
                : 'adult_18_plus'
              : prev.ageGroup,
          gender:
            saved.profile.gender && saved.profile.gender !== 'unspecified'
              ? saved.profile.gender
              : prev.gender,
        }));
      }
      saveLocalJson(userStorageKey(currentUser.uid, 'profile'), saved.profile);
      saveLocalJson(userStorageKey(currentUser.uid, 'has_logged_in'), true);
      return saved.profile;
    },
    [onboardingDraft, profile, accountDemographics],
  );

  const clearUserLocalCache = useCallback(() => {
    const uid = auth?.currentUser?.uid ?? firebaseUser?.uid;
    if (uid) {
      removeLocalKey(userStorageKey(uid, 'profile'));
      removeLocalKey(userStorageKey(uid, 'connections'));
      removeLocalKey(userStorageKey(uid, 'skipped'));
      removeLocalKey(userStorageKey(uid, 'has_logged_in'));
    }
    removeLocalKey(DRAFT_STORAGE_KEY);
    removeLocalKey(PENDING_MATCH_KEY);
    removeLocalKey(SKIPPED_IDS_KEY);
  }, [firebaseUser?.uid]);

  const logout = useCallback(async () => {
    await signOutUser();
    setBackendUserId(null);
    setProfile(null);
    setAccountDemographics(DEFAULT_DEMOGRAPHICS);
    setEntitlement(DEFAULT_ENTITLEMENT);
    setIsReturningUser(false);
    setCachedConnectionsState(EMPTY_CONNECTIONS);
    // Reset active draft/pending match so another account signing in on the same device
    // does not inherit a stale draft, while keeping user-scoped cache for returning login
    setOnboardingDraft(DEFAULT_ONBOARDING_DRAFT);
    setSkippedIds([]);
    setPendingMatchState(null);
    removeLocalKey(DRAFT_STORAGE_KEY);
    removeLocalKey(PENDING_MATCH_KEY);
    removeLocalKey(SKIPPED_IDS_KEY);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        backendUserId,
        profile,
        accountDemographics,
        entitlement,
        setEntitlement,
        detectedLocation,
        refreshDetectedLocation,
        isReturningUser,
        loadingAuth,
        isFirebaseConfigured,
        onboardingDraft,
        setOnboardingDraft,
        clearOnboardingDraft,
        pendingMatch,
        setPendingMatch,
        skippedIds,
        addSkippedId,
        clearSkippedIds,
        cachedConnections,
        setCachedConnections,
        setProfileOptimistic,
        refreshProfile,
        syncOnboardingToProfile,
        clearUserLocalCache,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
