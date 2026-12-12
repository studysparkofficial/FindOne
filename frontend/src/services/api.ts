import type {
  AgeGroup,
  AppNotification,
  BillingPlanId,
  BlockedUserItem,
  ConnectionItem,
  DetectedLocation,
  DiscoverFilters,
  EntitlementInfo,
  Gender,
  LocationVisibility,
  MatchProfile,
  OnboardingDraft,
  PlusPlanInfo,
  ProfilePrompt,
  PromoEvaluationResult,
  QuickReactionEmoji,
  RoleStatus,
  SeasonalOfferInfo,
  SharedWeeklyGoal,
  UserProfile,
  WeeklyGoalStatus,
} from '../types';
import { previewMode, auth } from './firebase';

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

async function getAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-findone-client-id': getOrCreateClientId(),
  };
  if (auth?.currentUser) {
    const token = await auth.currentUser.getIdToken(forceRefresh);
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
  initFactory: (forceRefresh?: boolean) => Promise<RequestInit>,
): Promise<Response> {
  const firstInit = await initFactory(false);
  const method = (firstInit.method || 'GET').toUpperCase();
  let res = await fetch(url, {
    credentials: firstInit.credentials ?? 'same-origin',
    ...firstInit,
  });

  if (res.status === 401 && auth?.currentUser) {
    const refreshedInit = await initFactory(true);
    res = await fetch(url, {
      credentials: refreshedInit.credentials ?? 'same-origin',
      ...refreshedInit,
    });
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isWarmupGateway = res.status === 502 || res.status === 503 || res.status === 504;
  const isIdempotentHtml =
    contentType.includes('text/html') &&
    res.status !== 403 &&
    (method === 'GET' || method === 'HEAD');

  if (isWarmupGateway || isIdempotentHtml) {
    await new Promise((r) => setTimeout(r, 500));
    const retryInit = await initFactory(false);
    return fetch(url, {
      credentials: retryInit.credentials ?? 'same-origin',
      ...retryInit,
    });
  }
  return res;
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  upgradeRequired?: boolean;
  teaserCount?: number;
  entitlement?: EntitlementInfo;

  constructor(
    message: string,
    status: number,
    meta?: {
      code?: string;
      upgradeRequired?: boolean;
      teaserCount?: number;
      entitlement?: EntitlementInfo;
    },
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = meta?.code;
    this.upgradeRequired = meta?.upgradeRequired;
    this.teaserCount = meta?.teaserCount;
    this.entitlement = meta?.entitlement;
  }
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
    const res = await fetchWithHtmlRetry(`${API_BASE}${path}`, async (forceRefresh = false) => {
      const headers = await getAuthHeaders(forceRefresh);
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
      let meta: {
        code?: string;
        upgradeRequired?: boolean;
        teaserCount?: number;
        entitlement?: EntitlementInfo;
      } = {};
      const rawText = await res.text().catch(() => '');
      if (rawText) {
        if (/^\s*</.test(rawText)) {
          if (res.status === 403) {
            message =
              'Access was blocked or your preview session expired (403). Please refresh the page and try again.';
            meta.code = 'PROXY_FORBIDDEN';
          } else if (res.status >= 500) {
            message =
              'Server is restarting or temporarily unavailable. Please try again in a moment.';
            meta.code = 'PROXY_HTML';
          } else {
            message = `Unexpected HTML response (HTTP ${res.status}). Please refresh and try again.`;
          }
        } else {
          try {
            const body = JSON.parse(rawText) as {
              error?: string;
              message?: string;
              code?: string;
              upgradeRequired?: boolean;
              teaserCount?: number;
              entitlement?: EntitlementInfo;
            };
            if (body.error || body.message) {
              message = body.error || body.message || message;
            }
            meta = {
              code: body.code,
              upgradeRequired: body.upgradeRequired,
              teaserCount: body.teaserCount,
              entitlement: body.entitlement,
            };
          } catch {
            // Leave status fallback if response body is non-JSON plain text
          }
        }
      }
      throw new ApiRequestError(message, res.status, meta);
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

export interface DiscoverMatchResponse {
  match: MatchProfile | null;
  hasMore: boolean;
  matchSource?: 'real' | 'ai' | null;
  availableRealCount?: number;
  skippedRealCount?: number;
  canTryAi?: boolean;
  entitlement?: EntitlementInfo;
  code?: string;
  upgradeRequired?: boolean;
  teaserCount?: number;
  error?: string;
}

export async function discoverMatch(params: {
  draft?: OnboardingDraft;
  excludeUserIds?: string[];
  filters?: DiscoverFilters;
  includeAi?: boolean;
}): Promise<DiscoverMatchResponse> {
  if (previewMode && params.draft) {
    const { sampleMatch } = await import('./sampleMatches');
    const match = sampleMatch(params.draft, params.excludeUserIds ?? [], params.filters);
    return {match,hasMore:!!match};
  }
  const cleanFilters: DiscoverFilters | undefined = params.filters
    ? {
        ...(params.filters.gender ? { gender: params.filters.gender } : {}),
        ...(params.filters.roleStatus ? { roleStatus: params.filters.roleStatus } : {}),
        ...(params.filters.commitmentLevel ? { commitmentLevel: params.filters.commitmentLevel } : {}),
        ...(params.filters.availability ? { availability: params.filters.availability } : {}),
        ...(params.filters.lookingFor?.trim()
          ? { lookingFor: params.filters.lookingFor.trim() }
          : {}),
        ...(params.filters.interest?.trim() ? { interest: params.filters.interest.trim() } : {}),
        ...(params.filters.country?.trim() ? { country: params.filters.country.trim() } : {}),
        ...(params.filters.state?.trim() ? { state: params.filters.state.trim() } : {}),
      }
    : undefined;
  const hasFilters = Boolean(cleanFilters && Object.keys(cleanFilters).length > 0);
  const trimmedDraftGoals = params.draft?.goalsText?.trim() ?? '';

  const payload = params.draft
    ? {
        displayName: params.draft.displayName || undefined,
        ...(typeof params.draft.age === 'number' ? { age: params.draft.age } : {}),
        ...(params.draft.gender ? { gender: params.draft.gender } : {}),
        ...(params.draft.roleStatus ? { roleStatus: params.draft.roleStatus } : {}),
        ...(trimmedDraftGoals.length >= 10 ? { goalsText: trimmedDraftGoals } : {}),
        experienceText: params.draft.experienceText,
        interests: params.draft.interests,
        connectionPreferences: params.draft.connectionPreferences,
        commitmentLevel: params.draft.commitmentLevel,
        availability: params.draft.availability,
        ageGroup: params.draft.ageGroup,
        excludeUserIds: params.excludeUserIds?.slice(-200) ?? [],
        ...(params.includeAi ? { includeAi: true } : {}),
        ...(hasFilters ? { filters: cleanFilters } : {}),
      }
    : {
        excludeUserIds: params.excludeUserIds?.slice(-200) ?? [],
        ...(params.includeAi ? { includeAi: true } : {}),
        ...(hasFilters ? { filters: cleanFilters } : {}),
      };

  return apiFetch('/match/discover', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function skipMatch(targetUserId: string): Promise<void> {
  if (previewMode) return;
  await apiFetch('/match/skip', {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  });
}

export async function resetSkippedMatches(): Promise<void> {
  if (previewMode) return;
  await apiFetch('/match/reset-skipped', {
    method: 'POST',
  });
}

export async function detectMyLocation(): Promise<DetectedLocation> {
  return apiFetch('/location/detect');
}

export async function fetchBillingStatus(): Promise<{
  plans: PlusPlanInfo[];
  seasonalOffer?: SeasonalOfferInfo;
  razorpayConfigured: boolean;
  razorpayKeyId: string | null;
  entitlement: EntitlementInfo;
}> {
  return apiFetch('/billing/status');
}

export async function previewBillingPromo(
  planId: BillingPlanId,
  promoCode: string,
): Promise<PromoEvaluationResult> {
  return apiFetch('/billing/preview-promo', {
    method: 'POST',
    body: JSON.stringify({ planId, promoCode }),
  });
}

export async function createBillingOrder(
  planId: BillingPlanId,
  promoCode?: string,
): Promise<{
  configured: boolean;
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  plan: PlusPlanInfo;
  appliedPromo?: PromoEvaluationResult | null;
  prefill: { email: string };
}> {
  return apiFetch('/billing/create-order', {
    method: 'POST',
    body: JSON.stringify({
      planId,
      ...(promoCode?.trim() ? { promoCode: promoCode.trim().toUpperCase() } : {}),
    }),
  });
}

export async function verifyBillingPayment(payload: {
  planId: BillingPlanId;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}): Promise<{ verified: boolean; entitlement: EntitlementInfo }> {
  return apiFetch('/billing/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchMyProfile(): Promise<{
  user: {
    id: string;
    firebaseUid: string;
    email: string | null;
    emailVerified: boolean;
    age: number | null;
    ageGroup: AgeGroup;
    gender: Gender;
  };
  profile: UserProfile | null;
  entitlement?: EntitlementInfo;
}> {
  return apiFetch('/profile/me');
}

export async function saveRegistrationDetails(input: {
  age?: number | null;
  gender?: Gender;
}): Promise<void> {
  await apiFetch('/profile/registration-details', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function saveMyProfile(input: {
  displayName: string;
  avatarUrl: string | null;
  avatarType: 'uploaded' | 'generated';
  age?: number | null;
  gender?: Gender;
  roleStatus?: RoleStatus;
  country?: string;
  state?: string;
  city?: string;
  locationVisibility?: LocationVisibility;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: string;
  availability: string;
  preferredLanguage?: string;
  profilePrompts?: ProfilePrompt[];
  isDiscoverable: boolean;
  consentDiscoverable: boolean;
  consentAiMatching: boolean;
  showOnlineStatus: boolean;
}): Promise<{ profile: UserProfile; entitlement?: EntitlementInfo }> {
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

const CHUNK_SIZE_BYTES = 750 * 1024; // 750 KB chunks (safe under 1 MB proxy limits)
const CHUNK_THRESHOLD_BYTES = 256 * 1024; // Use chunked upload for files > 256 KB

function resolveReturnedMediaUrl(publicUrl: string): string {
  if (publicUrl.startsWith('/') && /^https?:\/\//i.test(API_BASE)) {
    const origin = new URL(API_BASE).origin;
    if (typeof window !== 'undefined' && origin === window.location.origin) {
      return publicUrl;
    }
    return `${origin}${publicUrl}`;
  }
  return publicUrl;
}

function sendUploadWithProgress(
  url: string,
  method: 'POST' | 'PUT',
  headers: Record<string, string>,
  body: Blob,
  timeoutMs: number,
  onByteProgress?: (loadedBytes: number) => void,
): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.withCredentials = true;
    xhr.timeout = timeoutMs;

    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onByteProgress) {
        onByteProgress(ev.loaded);
      }
    };

    xhr.onload = () => {
      resolve({ status: xhr.status, responseText: xhr.responseText || '' });
    };
    xhr.onerror = () => reject(new Error('Network error during media upload.'));
    xhr.ontimeout = () => reject(new Error('Media upload timed out. Please try again.'));
    xhr.onabort = () => reject(new Error('Media upload was cancelled.'));

    xhr.send(body);
  });
}

function parseUploadResponse<T>(status: number, responseText: string, fallbackError: string): T {
  const isSuccess = status >= 200 && status < 300;
  if (/^\s*</.test(responseText)) {
    if (status === 413) {
      throw new Error('File chunk exceeded proxy upload limit (413). Please retry with a smaller file.');
    }
    if (status === 403) {
      throw new Error(
        'Access was blocked or your preview session expired (403). Please refresh the page and try again.',
      );
    }
    throw new Error(
      `API returned an HTML page instead of JSON (HTTP ${status}). Please refresh the page and try again.`,
    );
  }
  let parsed: unknown = {};
  if (responseText.trim()) {
    try {
      parsed = JSON.parse(responseText);
    } catch {
      if (!isSuccess) {
        throw new Error(`${fallbackError} (${status})`);
      }
      throw new Error(`Invalid JSON response from server (HTTP ${status}).`);
    }
  }
  if (!isSuccess) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `${fallbackError} (${status})`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

function normalizeUploadMime(contentType: string): string {
  const clean = contentType.split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpg' || clean === 'image/pjpeg') return 'image/jpeg';
  if (clean === 'video/x-m4v') return 'video/mp4';
  if (clean === 'audio/x-m4a' || clean === 'audio/m4a') return 'audio/mp4';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  return clean || 'application/octet-stream';
}

async function uploadMediaSingleShot(
  folder: 'avatars' | 'chat',
  blob: Blob,
  contentType: string,
  onProgress?: (progress: MediaUploadProgress) => void,
): Promise<string> {
  const normalizedType = normalizeUploadMime(contentType);
  const url = `${API_BASE}/media/upload?folder=${folder}`;
  const runOnce = async (forceRefresh = false) => {
    const headers = await getAuthHeaders(forceRefresh);
    headers['Content-Type'] = normalizedType;
    return sendUploadWithProgress(url, 'POST', headers, blob, 120_000, (loaded) => {
      const clampedLoaded = Math.min(blob.size, loaded);
      onProgress?.({
        percent: Math.min(99, Math.round((clampedLoaded / Math.max(1, blob.size)) * 100)),
        uploadedBytes: clampedLoaded,
        totalBytes: blob.size,
        chunkIndex: 1,
        totalChunks: 1,
      });
    });
  };

  let res = await runOnce(false);
  if (res.status === 401 && auth?.currentUser) {
    res = await runOnce(true);
  } else if ((res.status === 502 || res.status === 503 || res.status === 504) && /^\s*</.test(res.responseText)) {
    await new Promise((r) => setTimeout(r, 500));
    res = await runOnce(false);
  }

  const data = parseUploadResponse<{ publicUrl: string }>(
    res.status,
    res.responseText,
    'Media upload failed',
  );

  onProgress?.({
    percent: 100,
    uploadedBytes: blob.size,
    totalBytes: blob.size,
    chunkIndex: 1,
    totalChunks: 1,
  });

  return resolveReturnedMediaUrl(data.publicUrl);
}

async function uploadMediaInChunks(
  folder: 'avatars' | 'chat',
  blob: Blob,
  contentType: string,
  onProgress?: (progress: MediaUploadProgress) => void,
): Promise<string> {
  const normalizedType = normalizeUploadMime(contentType);
  const totalSize = blob.size;
  const provisionalTotalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE_BYTES));

  const session = await apiFetch<{ uploadId: string; chunkSize: number }>('/media/chunks/init', {
    method: 'POST',
    body: JSON.stringify({
      folder,
      contentType: normalizedType,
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
          const headers = await getAuthHeaders(attempt > 0);
          headers['Content-Type'] = 'application/octet-stream';
          const res = await sendUploadWithProgress(
            `${API_BASE}/media/chunks/${session.uploadId}/${chunkIndex}`,
            'PUT',
            headers,
            chunkSlice,
            120_000,
            (chunkLoaded) => {
              const currentTotal = Math.min(totalSize, start + Math.min(chunkSlice.size, chunkLoaded));
              onProgress?.({
                percent: Math.min(99, Math.round((currentTotal / totalSize) * 100)),
                uploadedBytes: currentTotal,
                totalBytes: totalSize,
                chunkIndex: chunkIndex + 1,
                totalChunks,
              });
            },
          );
          parseUploadResponse(
            res.status,
            res.responseText,
            `Upload failed`,
          );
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
      { method: 'POST', timeoutMs: 300_000 },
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

export async function notifyConversationMessageSent(
  conversationId: string,
): Promise<{ blockedByOther?: boolean }> {
  return apiFetch<{ ok?: boolean; blockedByOther?: boolean }>(
    `/connections/conversations/${encodeURIComponent(conversationId)}/activity`,
    {
      method: 'POST',
    },
  ).catch(() => ({}));
}

export async function sendConversationMessage(
  conversationId: string,
  payload: {
    text: string;
    mediaUrl?: string | null;
    mediaType?: 'image' | 'video' | 'audio' | 'pdf' | null;
    mediaName?: string | null;
    mediaMimeType?: string | null;
    mediaSize?: number | null;
    mediaDurationSec?: number | null;
    replyTo?: { id: string; text: string; senderUid: string } | null;
  },
): Promise<{ id: string; blockedByOther?: boolean }> {
  return apiFetch<{ id: string; blockedByOther?: boolean }>(
    `/connections/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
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

export async function fetchBlockedUsers(): Promise<BlockedUserItem[]> {
  const res = await apiFetch<{ blockedUsers: BlockedUserItem[] }>('/safety/blocked');
  return res.blockedUsers;
}

export async function blockUserAccount(targetUserId: string): Promise<void> {
  await apiFetch('/safety/block', {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  });
}

export async function unblockUserAccount(userId: string): Promise<void> {
  await apiFetch(`/safety/block/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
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
  await apiFetch(`/safety/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiFetch('/safety/notifications/read-all', { method: 'POST' });
}

export async function toggleMessageReaction(
  conversationId: string,
  messageId: string,
  emoji: QuickReactionEmoji,
): Promise<Record<string, string[]>> {
  const res = await apiFetch<{ reactions: Record<string, string[]> }>(
    `/connections/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/react`,
    {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    },
  );
  return res.reactions;
}

export async function fetchConversationGoal(conversationId: string): Promise<SharedWeeklyGoal | null> {
  const res = await apiFetch<{ goal: SharedWeeklyGoal | null }>(
    `/connections/conversations/${encodeURIComponent(conversationId)}/goal`,
  );
  return res.goal;
}

export async function saveConversationGoal(
  conversationId: string,
  title: string,
  status: WeeklyGoalStatus = 'in_progress',
): Promise<SharedWeeklyGoal> {
  const res = await apiFetch<{ goal: SharedWeeklyGoal }>(
    `/connections/conversations/${encodeURIComponent(conversationId)}/goal`,
    {
      method: 'POST',
      body: JSON.stringify({ title, status }),
    },
  );
  return res.goal;
}

export async function updateConversationGoalStatus(
  conversationId: string,
  patch: {
    title?: string;
    status?: WeeklyGoalStatus;
    checkin?: boolean;
    checkinNote?: string;
  },
): Promise<SharedWeeklyGoal> {
  const res = await apiFetch<{ goal: SharedWeeklyGoal }>(
    `/connections/conversations/${encodeURIComponent(conversationId)}/goal`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  return res.goal;
}

export async function clearConversationGoal(conversationId: string): Promise<void> {
  await apiFetch(`/connections/conversations/${encodeURIComponent(conversationId)}/goal`, {
    method: 'DELETE',
  });
}
