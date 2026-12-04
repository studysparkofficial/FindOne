import type { User as FirebaseUser } from 'firebase/auth';
import { onAuthStateChanged } from 'firebase/auth';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { fetchMyProfile, saveMyProfile } from '../services/api';
import { auth, isFirebaseConfigured, signOutUser } from '../services/firebase';
import {
  DEFAULT_ONBOARDING_DRAFT,
  type MatchProfile,
  type OnboardingDraft,
  type UserProfile,
} from '../types';

const DRAFT_STORAGE_KEY = 'findone_onboarding_draft';
const PENDING_MATCH_KEY = 'findone_pending_match';
const SKIPPED_IDS_KEY = 'findone_skipped_ids';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  backendUserId: string | null;
  profile: UserProfile | null;
  loadingAuth: boolean;
  isFirebaseConfigured: boolean;
  onboardingDraft: OnboardingDraft;
  setOnboardingDraft: React.Dispatch<React.SetStateAction<OnboardingDraft>>;
  clearOnboardingDraft: () => void;
  pendingMatch: MatchProfile | null;
  setPendingMatch: (match: MatchProfile | null) => void;
  skippedIds: string[];
  addSkippedId: (id: string) => void;
  refreshProfile: () => Promise<void>;
  syncOnboardingToProfile: (consentDiscoverable: boolean) => Promise<UserProfile | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function loadSessionJson<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [backendUserId, setBackendUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingAuth, setLoadingAuth] = useState<boolean>(isFirebaseConfigured);

  const [onboardingDraft, setOnboardingDraft] = useState<OnboardingDraft>(() =>
    loadSessionJson<OnboardingDraft>(DRAFT_STORAGE_KEY, DEFAULT_ONBOARDING_DRAFT),
  );

  const [pendingMatch, setPendingMatchState] = useState<MatchProfile | null>(() =>
    loadSessionJson<MatchProfile | null>(PENDING_MATCH_KEY, null),
  );

  const [skippedIds, setSkippedIds] = useState<string[]>(() =>
    loadSessionJson<string[]>(SKIPPED_IDS_KEY, []),
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(onboardingDraft));
    } catch {
      // Ignore quota exceeded on large base64 preview
    }
  }, [onboardingDraft]);

  const setPendingMatch = useCallback((match: MatchProfile | null) => {
    setPendingMatchState(match);
    if (match) {
      sessionStorage.setItem(PENDING_MATCH_KEY, JSON.stringify(match));
    } else {
      sessionStorage.removeItem(PENDING_MATCH_KEY);
    }
  }, []);

  const addSkippedId = useCallback((id: string) => {
    setSkippedIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      sessionStorage.setItem(SKIPPED_IDS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const clearOnboardingDraft = useCallback(() => {
    setOnboardingDraft(DEFAULT_ONBOARDING_DRAFT);
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!auth?.currentUser) {
      setBackendUserId(null);
      setProfile(null);
      return;
    }
    try {
      const data = await fetchMyProfile();
      setBackendUserId(data.user.id);
      setProfile(data.profile);
    } catch (err) {
      console.error('Failed to load profile:', err);
    }
  }, []);

  useEffect(() => {
    if (!auth) {
      setLoadingAuth(false);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await refreshProfile();
      } else {
        setBackendUserId(null);
        setProfile(null);
      }
      setLoadingAuth(false);
    });
    return () => unsub();
  }, [refreshProfile]);

  const syncOnboardingToProfile = useCallback(
    async (consentDiscoverable: boolean): Promise<UserProfile | null> => {
      if (!auth?.currentUser || !onboardingDraft.goalsText.trim()) {
        return profile;
      }
      const saved = await saveMyProfile({
        displayName: onboardingDraft.displayName.trim() || 'Dreamer',
        avatarUrl: onboardingDraft.avatarUrl,
        avatarType: onboardingDraft.avatarType,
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
      return saved.profile;
    },
    [onboardingDraft, profile],
  );

  const logout = useCallback(async () => {
    await signOutUser();
    setBackendUserId(null);
    setProfile(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        backendUserId,
        profile,
        loadingAuth,
        isFirebaseConfigured,
        onboardingDraft,
        setOnboardingDraft,
        clearOnboardingDraft,
        pendingMatch,
        setPendingMatch,
        skippedIds,
        addSkippedId,
        refreshProfile,
        syncOnboardingToProfile,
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
