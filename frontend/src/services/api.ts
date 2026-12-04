import type {
  AppNotification,
  ConnectionItem,
  MatchProfile,
  OnboardingDraft,
  UserProfile,
} from '../types/index.js';
import { auth } from './firebase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (auth?.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = await getAuthHeaders();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...headers,
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // Ignore JSON parse error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function discoverMatch(params: {
  draft?: OnboardingDraft;
  excludeUserIds?: string[];
}): Promise<{ match: MatchProfile | null; hasMore: boolean }> {
  const payload = params.draft
    ? {
        displayName: params.draft.displayName || undefined,
        goalsText: params.draft.goalsText,
        experienceText: params.draft.experienceText,
        interests: params.draft.interests,
        connectionPreferences: params.draft.connectionPreferences,
        commitmentLevel: params.draft.commitmentLevel,
        availability: params.draft.availability,
        ageGroup: params.draft.ageGroup,
        excludeUserIds: params.excludeUserIds ?? [],
      }
    : {
        excludeUserIds: params.excludeUserIds ?? [],
      };

  return apiFetch('/match/discover', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function skipMatch(targetUserId: string): Promise<void> {
  await apiFetch('/match/skip', {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  });
}

export async function fetchMyProfile(): Promise<{
  user: { id: string; firebaseUid: string; email: string | null; emailVerified: boolean; ageGroup: string };
  profile: UserProfile | null;
}> {
  return apiFetch('/profile/me');
}

export async function saveMyProfile(input: {
  displayName: string;
  avatarUrl: string | null;
  avatarType: 'uploaded' | 'generated';
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: string;
  availability: string;
  preferredLanguage?: string;
  isDiscoverable: boolean;
  consentDiscoverable: boolean;
  consentAiMatching: boolean;
  showOnlineStatus: boolean;
}): Promise<{ profile: UserProfile }> {
  return apiFetch('/profile/me', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function deleteMyAccount(): Promise<void> {
  await apiFetch('/profile/me', { method: 'DELETE' });
}

export async function getPresignedUploadUrl(
  kind: 'avatar' | 'chat',
  contentType: 'image/jpeg' | 'image/png' | 'image/webp',
  contentLength: number,
): Promise<{ uploadUrl: string; publicUrl: string; key: string }> {
  const endpoint = kind === 'avatar' ? '/profile/avatar-upload-url' : '/media/chat-upload-url';
  return apiFetch(endpoint, {
    method: 'POST',
    body: JSON.stringify({ contentType, contentLength }),
  });
}

export async function uploadImageWithPresignedUrl(
  kind: 'avatar' | 'chat',
  blob: Blob,
): Promise<string> {
  const contentType = (blob.type || 'image/webp') as 'image/jpeg' | 'image/png' | 'image/webp';
  const { uploadUrl, publicUrl } = await getPresignedUploadUrl(kind, contentType, blob.size);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!putRes.ok) {
    throw new Error('Failed to upload image to storage');
  }
  return publicUrl;
}

export async function fetchConnections(): Promise<{
  incoming: ConnectionItem[];
  outgoing: ConnectionItem[];
  accepted: ConnectionItem[];
}> {
  return apiFetch('/connections');
}

export async function sendConnectionRequest(recipientId: string, introMessage: string) {
  return apiFetch<{ request: { id: string; status: string } }>('/connections/request', {
    method: 'POST',
    body: JSON.stringify({ recipientId, introMessage }),
  });
}

export async function acceptConnectionRequest(requestId: string) {
  return apiFetch<{ request: ConnectionItem; conversationId: string }>(
    `/connections/${requestId}/accept`,
    { method: 'POST' },
  );
}

export async function declineConnectionRequest(requestId: string) {
  return apiFetch(`/connections/${requestId}/decline`, { method: 'POST' });
}

export async function withdrawConnectionRequest(requestId: string) {
  return apiFetch(`/connections/${requestId}/withdraw`, { method: 'POST' });
}

export async function fetchConversationStarters(otherUserId: string): Promise<string[]> {
  const res = await apiFetch<{ starters: string[] }>('/connections/starters', {
    method: 'POST',
    body: JSON.stringify({ otherUserId }),
  });
  return res.starters;
}

export async function blockUserAccount(targetUserId: string): Promise<void> {
  await apiFetch('/safety/block', {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  });
}

export async function reportUserAccount(
  targetUserId: string,
  reason: 'spam' | 'harassment' | 'inappropriate_content' | 'impersonation' | 'other',
  details: string,
): Promise<void> {
  await apiFetch('/safety/report', {
    method: 'POST',
    body: JSON.stringify({ targetUserId, reason, details }),
  });
}

export async function fetchNotifications(): Promise<AppNotification[]> {
  const res = await apiFetch<{ notifications: AppNotification[] }>('/safety/notifications');
  return res.notifications;
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiFetch(`/safety/notifications/${id}/read`, { method: 'POST' });
}
