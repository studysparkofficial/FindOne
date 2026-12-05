import type { User as FirebaseUser } from 'firebase/auth';
import { onAuthStateChanged } from 'firebase/auth';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { fetchMyProfile, saveMyProfile, uploadImageWithPresignedUrl } from '../services/api';
import { auth, isFirebaseConfigured, signOutUser } from '../services/firebase';
import {
  DEFAULT_ONBOARDING_DRAFT,
  type ConnectionItem,
  type MatchProfile,
  type OnboardingDraft,
  type UserProfile,
} from '../types';

const DRAFT_STORAGE_KEY = 'findone_onboarding_draft';
const PENDING_MATCH_KEY = 'findone_pending_match';
const SKIPPED_IDS_KEY = 'findone_skipped_ids';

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

export function saveLocalJson(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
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

function profileToDraft(profile: UserProfile): OnboardingDraft {
  return {
    displayName: profile.displayName || '',
    avatarUrl: profile.avatarUrl ?? null,
    avatarPreviewDataUrl: profile.avatarUrl ?? null,
    avatarType: profile.avatarType ?? 'generated',
    goalsText: profile.goalsText || '',
    experienceText: profile.experienceText || '',
    interests: profile.interests || [],
    connectionPreferences: profile.connectionPreferences || [],
    commitmentLevel: profile.commitmentLevel || 'unspecified',
    availability: profile.availability || 'unspecified',
    ageGroup: 'adult_18_plus',
  };
}

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  backendUserId: string | null;
  profile: UserProfile | null;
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
    saveLocalJson(DRAFT_STORAGE_KEY, onboardingDraft);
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
    (uid: string, loadedProfile: UserProfile | null) => {
      if (!loadedProfile) return;
      saveLocalJson(userStorageKey(uid, 'profile'), loadedProfile);
      saveLocalJson(userStorageKey(uid, 'has_logged_in'), true);
      setIsReturningUser(true);

      // Populate draft from saved profile if draft is blank so returning users see all prior data
      setOnboardingDraft((prev) => {
        if (prev.goalsText.trim().length >= 10) return prev;
        return profileToDraft(loadedProfile);
      });
    },
    [],
  );

  const refreshProfile = useCallback(async () => {
    const currentUser = auth?.currentUser;
    if (!currentUser) {
      setBackendUserId(null);
      setProfile(null);
      return;
    }
    try {
      const data = await fetchMyProfile();
      setBackendUserId(data.user.id);
      setProfile(data.profile);
      if (data.profile) {
        applyRestoredUserState(currentUser.uid, data.profile);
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

      const saved = await saveMyProfile({
        displayName: onboardingDraft.displayName.trim() || currentUser.displayName || 'Dreamer',
        avatarUrl: resolvedAvatarUrl,
        avatarType: resolvedAvatarUrl ? 'uploaded' : onboardingDraft.avatarType,
        goalsText: onboardingDraft.goalsText.trim(),
        experienceText: onboardingDraft.experienceText.trim(),
        interests: onboardingDraft.interests,
        connectionPreferences: onboardingDraft.connectionPreferences,
        commitmentLevel: onboardingDraft.commitmentLevel,
        availability: onboardingDraft.availability,
        isDiscoverable: consentDiscoverable,
        consentDiscoverable,
        consentAiMatching: true,
        showOnlineStatus: true,
      });
      setProfile(saved.profile);
      saveLocalJson(userStorageKey(currentUser.uid, 'profile'), saved.profile);
      saveLocalJson(userStorageKey(currentUser.uid, 'has_logged_in'), true);
      return saved.profile;
    },
    [onboardingDraft, profile],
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
    setIsReturningUser(false);
    setCachedConnectionsState(EMPTY_CONNECTIONS);
    // Reset active draft/pending match so another account signing in on the same device
    // does not inherit a stale draft, while keeping user-scoped cache for returning login
    setOnboardingDraft(DEFAULT_ONBOARDING_DRAFT);
    setSkippedIds([]);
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
