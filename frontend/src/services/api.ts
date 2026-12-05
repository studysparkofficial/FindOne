import type {
  AppNotification,
  ConnectionItem,
  MatchProfile,
  OnboardingDraft,
  UserProfile,
} from '../types/index.js';
import { auth } from './firebase';

function resolveApiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
  if (!configured) return '/api';
  try {
    if (
      typeof window !== 'undefined' &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(configured) &&
      window.location.origin !== new URL(configured).origin
    ) {
      return '/api';
    }
  } catch {
    return '/api';
  }
  return configured;
}

const API_BASE = resolveApiBase();
const CLIENT_ID_STORAGE_KEY = 'findone_client_id';

function getOrCreateClientId(): string {
  try {
    if (typeof window === 'undefined') return 'ssr-client';
    let id = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, id);
    }
    return id;
  } catch {
    return 'ephemeral-client';
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-findone-client-id': getOrCreateClientId(),
  };
  if (auth?.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    return {} as T;
  }
  if (/^\s*</.test(text)) {
    throw new Error(
      `API returned an HTML page instead of JSON (HTTP ${res.status}). Please refresh the page and try again.`,
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON response from server (HTTP ${res.status}).`);
  }
}

async function fetchWithHtmlRetry(
  url: string,
  initFactory: () => Promise<RequestInit>,
): Promise<Response> {
  const res = await fetch(url, await initFactory());
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    await new Promise((r) => setTimeout(r, 500));
    return fetch(url, await initFactory());
  }
  return res;
}

async function apiFetch<T>(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = 15_000, ...fetchInit } = init;
  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined' && !fetchInit.signal
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const res = await fetchWithHtmlRetry(`${API_BASE}${path}`, async () => {
      const headers = await getAuthHeaders();
      return {
        ...fetchInit,
        signal: fetchInit.signal ?? controller.signal,
        headers: {
          ...headers,
          ...(fetchInit.headers as Record<string, string> | undefined),
        },
      };
    });

    if (!res.ok) {
      let message = `Request failed (${res.status})`;
      try {
        const body = await parseJsonSafe<{ error?: string }>(res);
        if (body.error) message = body.error;
      } catch {
        // Ignore non-JSON error body
      }
      throw new Error(message);
    }
    return parseJsonSafe<T>(res);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out. Please try again.');
    }
    throw err;
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }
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
  contentType: string,
  contentLength: number,
): Promise<{ uploadUrl: string; publicUrl: string; key: string }> {
  const endpoint = kind === 'avatar' ? '/profile/avatar-upload-url' : '/media/chat-upload-url';
  return apiFetch(endpoint, {
    method: 'POST',
    body: JSON.stringify({ contentType, contentLength }),
  });
}

export interface MediaUploadProgress {
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
}

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB chunks
const CHUNK_THRESHOLD_BYTES = 512 * 1024; // Use chunked upload for files > 512 KB

function resolveReturnedMediaUrl(publicUrl: string): string {
  if (publicUrl.startsWith('/') && /^https?:\/\//i.test(API_BASE)) {
    return `${new URL(API_BASE).origin}${publicUrl}`;
  }
  return publicUrl;
}

async function uploadMediaSingleShot(
  folder: 'avatars' | 'chat',
  blob: Blob,
  contentType: string,
  onProgress?: (progress: MediaUploadProgress) => void,
): Promise<string> {
  const res = await fetchWithHtmlRetry(`${API_BASE}/media/upload?folder=${folder}`, async () => {
    const headers = await getAuthHeaders();
    headers['Content-Type'] = contentType;
    return {
      method: 'POST',
      headers,
      body: blob,
    };
  });

  if (!res.ok) {
    let message = `Media upload failed (${res.status})`;
    try {
      const body = await parseJsonSafe<{ error?: string }>(res);
      if (body.error) message = body.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(message);
  }

  onProgress?.({
    percent: 100,
    uploadedBytes: blob.size,
    totalBytes: blob.size,
    chunkIndex: 1,
    totalChunks: 1,
  });

  const data = await parseJsonSafe<{ publicUrl: string }>(res);
  return resolveReturnedMediaUrl(data.publicUrl);
}

async function uploadMediaInChunks(
  folder: 'avatars' | 'chat',
  blob: Blob,
  contentType: string,
  onProgress?: (progress: MediaUploadProgress) => void,
): Promise<string> {
  const totalSize = blob.size;
  const provisionalTotalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE_BYTES));

  const session = await apiFetch<{ uploadId: string; chunkSize: number }>('/media/chunks/init', {
    method: 'POST',
    body: JSON.stringify({
      folder,
      contentType,
      totalSize,
      totalChunks: provisionalTotalChunks,
    }),
  });

  const chunkSize = session.chunkSize || CHUNK_SIZE_BYTES;
  const totalChunks = Math.max(1, Math.ceil(totalSize / chunkSize));

  try {
    let uploadedBytes = 0;

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      const start = chunkIndex * chunkSize;
      const end = Math.min(totalSize, start + chunkSize);
      const chunkSlice = blob.slice(start, end);

      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const headers = await getAuthHeaders();
          headers['Content-Type'] = 'application/octet-stream';
          const res = await fetch(`${API_BASE}/media/chunks/${session.uploadId}/${chunkIndex}`, {
            method: 'PUT',
            headers,
            body: chunkSlice,
          });
          if (!res.ok) {
            let msg = `Chunk ${chunkIndex + 1}/${totalChunks} failed (${res.status})`;
            try {
              const errBody = await parseJsonSafe<{ error?: string }>(res);
              if (errBody.error) msg = errBody.error;
            } catch {
              // Ignore parse error
            }
            throw new Error(msg);
          }
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      uploadedBytes = end;
      onProgress?.({
        percent: Math.min(99, Math.round((uploadedBytes / totalSize) * 100)),
        uploadedBytes,
        totalBytes: totalSize,
        chunkIndex: chunkIndex + 1,
        totalChunks,
      });
    }

    const completed = await apiFetch<{ publicUrl: string }>(
      `/media/chunks/${session.uploadId}/complete`,
      { method: 'POST' },
    );

    onProgress?.({
      percent: 100,
      uploadedBytes: totalSize,
      totalBytes: totalSize,
      chunkIndex: totalChunks,
      totalChunks,
    });

    return resolveReturnedMediaUrl(completed.publicUrl);
  } catch (err) {
    await apiFetch(`/media/chunks/${session.uploadId}`, { method: 'DELETE' }).catch(() => undefined);
    throw err;
  }
}

export async function uploadImageWithPresignedUrl(
  kind: 'avatar' | 'chat',
  blob: Blob,
): Promise<string> {
  const contentType = blob.type || 'image/webp';
  const folder = kind === 'avatar' ? 'avatars' : 'chat';
  if (blob.size > CHUNK_THRESHOLD_BYTES) {
    return uploadMediaInChunks(folder, blob, contentType);
  }
  return uploadMediaSingleShot(folder, blob, contentType);
}

export async function uploadChatMedia(
  blob: Blob,
  contentType: string,
  options?: { onProgress?: (progress: MediaUploadProgress) => void },
): Promise<string> {
  if (blob.size > CHUNK_THRESHOLD_BYTES) {
    return uploadMediaInChunks('chat', blob, contentType, options?.onProgress);
  }
  return uploadMediaSingleShot('chat', blob, contentType, options?.onProgress);
}

export async function fetchConnections(): Promise<{
  incoming: ConnectionItem[];
  outgoing: ConnectionItem[];
  accepted: ConnectionItem[];
}> {
  return apiFetch('/connections');
}

export async function sendConnectionRequest(recipientId: string, introMessage: string) {
  return apiFetch<{
    request: { id: string; status: string };
    conversationId?: string | null;
    autoAccepted?: boolean;
  }>('/connections/request', {
    method: 'POST',
    body: JSON.stringify({ recipientId, introMessage }),
  });
}

export async function notifyConversationMessageSent(conversationId: string): Promise<void> {
  await apiFetch(`/connections/conversations/${encodeURIComponent(conversationId)}/activity`, {
    method: 'POST',
  }).catch(() => undefined);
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
