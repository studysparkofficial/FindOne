import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDocs,
  increment,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCheck,
  Download,
  ExternalLink,
  FileText,
  Film,
  Flag,
  Info,
  Loader2,
  Maximize2,
  Mic,
  Paperclip,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldBan,
  ShieldCheck,
  Smile,
  MessagesSquare,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { WeeklyGoal } from '../components/WeeklyGoal';
import { AppShell } from '../components/AppShell';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { loadLocalJson, pruneLocalMessageCaches, saveLocalJson, useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import {
  blockUserAccount,
  fetchConnections,
  fetchConversationStarters,
  notifyConversationMessageSent,
  reportUserAccount,
  sendConversationMessage,
  toggleMessageReaction,
  unblockUserAccount,
  uploadChatMedia,
} from '../services/api';
import { firestore } from '../services/firebase';
import {
  GENDER_LABELS,
  QUICK_REACTION_EMOJIS,
  ROLE_STATUS_LABELS,
  type ChatMediaType,
  type ChatMessage,
  type ConnectionItem,
  type SharedWeeklyGoal,
  type QuickReactionEmoji,
} from '../types';
import {
  computeSingleEmojiReactions,
  getUserSelectedReaction,
  isMessageHiddenByBlock,
  isOutgoingMessageBlocked,
} from '../utils/chatHelpers';
import { compressImageBlob } from '../utils/imageCompression';

const QUICK_EMOJIS = ['✨', '🚀', '💡', '🙌', '😊', '🔥', '🌱', '💬'];
const MAX_MEDIA_BYTES = 500 * 1024 * 1024; // 500 MB
const MAX_VOICE_NOTE_SECONDS = 30;
const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  '3gp': 'video/3gpp',
  webm: 'video/webm',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

interface StagedAttachment {
  id: string;
  file: File;
  previewUrl: string;
  mediaType: ChatMediaType;
  contentType: string;
}

interface PendingUploadEntry {
  message: ChatMessage;
  file: File;
  previewUrl: string;
  mediaType: ChatMediaType;
  contentType: string;
  mediaDurationSec?: number | null;
  convId: string;
  otherUid: string;
  otherName: string;
  persistedUrl?: string | null;
}

function normalizeDeclaredMime(raw: string, fileName: string): string {
  const clean = raw.split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpg' || clean === 'image/pjpeg') return 'image/jpeg';
  if (clean === 'image/x-ms-bmp') return 'image/bmp';
  if (clean === 'video/x-m4v' || clean === 'video/3gpp') return 'video/mp4';
  if (clean === 'video/webm' && fileName.toLowerCase().includes('voice')) return 'audio/webm';
  if (clean === 'audio/x-m4a' || clean === 'audio/m4a') return 'audio/mp4';
  if (clean === 'audio/x-aac') return 'audio/aac';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  return clean;
}

function classifyMediaFile(
  file: File,
): { mediaType: ChatMediaType; contentType: string } | { error: string } {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const declared =
    file.type && file.type.toLowerCase() !== 'application/octet-stream'
      ? file.type
      : EXT_TO_MIME[ext] || '';
  const contentType = normalizeDeclaredMime(declared || EXT_TO_MIME[ext] || '', file.name);

  let mediaType: ChatMediaType | null = null;
  if (
    [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/avif',
      'image/bmp',
      'image/heic',
      'image/heif',
    ].includes(contentType)
  ) {
    mediaType = 'image';
  } else if (['video/mp4', 'video/webm', 'video/quicktime'].includes(contentType)) {
    mediaType = 'video';
  } else if (
    [
      'audio/webm',
      'audio/ogg',
      'audio/opus',
      'audio/3gpp',
      'audio/mp4',
      'audio/aac',
      'audio/mpeg',
      'audio/wav',
    ].includes(contentType)
  ) {
    mediaType = 'audio';
  } else if (contentType === 'application/pdf') {
    mediaType = 'pdf';
  }

  if (!mediaType) {
    return {
      error: `Unsupported file "${file.name}". Please choose an image, video, audio note, or PDF.`,
    };
  }
  if (file.size <= 0 || file.size > MAX_MEDIA_BYTES) {
    return { error: `"${file.name}" exceeds the 500 MB upload limit.` };
  }
  return { mediaType, contentType };
}

function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatAudioDuration(seconds?: number | null): string {
  const total = Math.max(0, Math.round(seconds ?? 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function normalizeMediaUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const apiMediaMatch = /^https?:\/\/[^/]+(\/api\/media\/.*)$/i.exec(trimmed);
  if (apiMediaMatch?.[1]) {
    return apiMediaMatch[1];
  }
  if (!/^(https?:\/\/|\/|blob:)/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function extractGcsProxyFallbackUrl(url?: string | null): string | null {
  if (!url) return null;
  const fbMatch = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/([^?]+)/i.exec(
    url,
  );
  if (fbMatch?.[1]) {
    try {
      const key = decodeURIComponent(fbMatch[1]);
      if (/^(avatars|chat)\//i.test(key)) {
        return `/api/media/gcs/${key}`;
      }
    } catch {
      return null;
    }
  }
  const gcsMatch = /^https:\/\/storage\.googleapis\.com\/[^/]+\/(.+?)(?:\?|$)/i.exec(url);
  if (gcsMatch?.[1] && /^(avatars|chat)\//i.test(gcsMatch[1])) {
    return `/api/media/gcs/${gcsMatch[1]}`;
  }
  const s3VirtualMatch = /^https:\/\/[^/]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com\/(.+?)(?:\?|$)/i.exec(
    url,
  );
  if (s3VirtualMatch?.[1] && /^(avatars|chat)\//i.test(s3VirtualMatch[1])) {
    return `/api/media/s3/${s3VirtualMatch[1]}`;
  }
  const s3PathMatch = /^https:\/\/s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com\/[^/]+\/(.+?)(?:\?|$)/i.exec(
    url,
  );
  if (s3PathMatch?.[1] && /^(avatars|chat)\//i.test(s3PathMatch[1])) {
    return `/api/media/s3/${s3PathMatch[1]}`;
  }
  return null;
}

function inferMediaType(message: ChatMessage): ChatMediaType | null {
  if (message.mediaType) return message.mediaType;
  const mime = (message.mediaMimeType || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  const url = (message.mediaUrl || message.imageUrl || '').toLowerCase();
  if (!url) return null;
  if (/\.(mp3|wav|ogg|m4a|aac)(\?|$)/.test(url)) return 'audio';
  if (/\.(mp4|m4v|webm|mov)(\?|$)/.test(url)) return 'video';
  if (/\.pdf(\?|$)/.test(url)) return 'pdf';
  return 'image';
}

function formatLastSeenStatus(
  typing: boolean,
  online: boolean,
  lastSeenMs: number | null,
): string {
  if (typing) return 'Typing...';
  if (online) return 'Online';
  if (!lastSeenMs) return 'Offline';
  const diffMs = Math.max(0, Date.now() - lastSeenMs);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'Last seen just now';
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  const now = new Date();
  const seen = new Date(lastSeenMs);
  const sameDay =
    now.getFullYear() === seen.getFullYear() &&
    now.getMonth() === seen.getMonth() &&
    now.getDate() === seen.getDate();
  const timeStr = seen.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Last seen today at ${timeStr}`;
  if (diffMs < 48 * 60 * 60 * 1000) return `Last seen yesterday at ${timeStr}`;
  return `Last seen ${seen.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

function formatSidebarTime(ms: number): string {
  if (!ms || ms <= 0) return '';
  const now = new Date();
  const d = new Date(ms);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfMsgDay) / 86_400_000);
  if (dayDiff <= 0) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (dayDiff === 1) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function useMobileViewport() {
  const [viewport, setViewport] = useState(() => {
    const hasWin = typeof window !== 'undefined';
    const vv = hasWin ? window.visualViewport : null;
    const width = hasWin ? window.innerWidth : 1024;
    const height = vv?.height ?? (hasWin ? window.innerHeight : 800);
    const offsetTop = vv?.offsetTop ?? 0;
    return {
      isMobile: width < 768,
      height,
      offsetTop,
      keyboardOpen: false,
    };
  });

  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.visualViewport?.height ?? window.innerHeight : 800,
  );
  const lastWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 1024,
  );

  useEffect(() => {
    const update = () => {
      const vv = window.visualViewport;
      const width = window.innerWidth;
      const isMobile = width < 768;
      const height = vv?.height ?? window.innerHeight;
      const offsetTop = vv?.offsetTop ?? 0;

      // Reset baseline on desktop resize or portrait/landscape orientation switch
      if (!isMobile || Math.abs(width - lastWidthRef.current) > 40 || height > baselineHeightRef.current) {
        baselineHeightRef.current = height;
      }
      lastWidthRef.current = width;

      const keyboardOpen = isMobile && baselineHeightRef.current - height > 120;
      setViewport({ isMobile, height, offsetTop, keyboardOpen });
    };

    update();
    const vv = window.visualViewport;
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
    };
  }, []);

  return viewport;
}

export function MessagesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const viewport = useMobileViewport();
  const { firebaseUser, profile, cachedConnections, setCachedConnections } = useAuth();
  const {
    unreadByConversation,
    conversationPreviews,
    setActiveConversationId,
    clearConversationUnread,
    refreshConnectionsCount,
    notifyToast,
  } = useNotifications();

  const [connections, setConnections] = useState<ConnectionItem[]>(cachedConnections.accepted);
  const [localActivityAtByConv, setLocalActivityAtByConv] = useState<Record<string, number>>({});
  const [convBlockedBy, setConvBlockedBy] = useState<Record<string, number | null>>({});
  const [liveBlockedByOtherOverride, setLiveBlockedByOtherOverride] = useState<
    Record<string, boolean>
  >({});
  const prevFirestoreBlockedOtherRef = useRef<boolean | null>(null);
  const selectedConvId = searchParams.get('c');
  const [searchQuery, setSearchQuery] = useState('');
  const [showInfoPanel, setShowInfoPanel] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingEntries, setPendingEntries] = useState<PendingUploadEntry[]>([]);
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const [failedMediaUrls, setFailedMediaUrls] = useState<Record<string, boolean>>({});
  const [mediaErrorReasons, setMediaErrorReasons] = useState<Record<string, 'missing' | 'format'>>({});
  const [fallbackMediaUrls, setFallbackMediaUrls] = useState<Record<string, string>>({});
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [lightboxVideo, setLightboxVideo] = useState<{ url: string; name?: string | null } | null>(
    null,
  );
  const [lightboxVideoError, setLightboxVideoError] = useState(false);
  const [lightboxPdf, setLightboxPdf] = useState<{ url: string; name?: string | null } | null>(
    null,
  );
  const [goalsById, setGoalsById] = useState<Record<string, SharedWeeklyGoal | null>>({});
  const [drafts, setDrafts] = useState<Record<string,string>>({});
  const draftKey = (firebaseUser?.uid ?? '') + ':' + selectedConvId;
  const composerText = drafts[draftKey] ?? '';
  const setComposerText = (value:string) => setDrafts(prev=>({...prev,[draftKey]:value}));
  useEffect(() => {
    setReplyTo(null);
    setStagedAttachments(prev => {
      prev.forEach(item => URL.revokeObjectURL(item.previewUrl));
      return [];
    });
    setEmojiOpen(false);
  }, [draftKey]);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [starters, setStarters] = useState<string[]>([]);
  const [loadingStarters, setLoadingStarters] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);
  const [otherOnline, setOtherOnline] = useState(false);
  const [otherLastSeenMs, setOtherLastSeenMs] = useState<number | null>(null);

  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'inappropriate_content' | 'impersonation' | 'other'>('harassment');
  const [reportDetails, setReportDetails] = useState('');
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [activeMessageActionId, setActiveMessageActionId] = useState<string | null>(null);
  const [swipeOffsets, setSwipeOffsets] = useState<Record<string, number>>({});
  const touchGestureRef = useRef<{
    msgId: string;
    isMine: boolean;
    startX: number;
    startY: number;
    currentDx: number;
    locked: 'horizontal' | 'vertical' | null;
  } | null>(null);

  const [recordingState, setRecordingState] = useState<'idle' | 'recording'>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecondsRef = useRef(0);
  const recordStartMsRef = useRef(0);
  const recordStopModeRef = useRef<'send' | 'cancel'>('cancel');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  // Tell NotificationsContext which conversation is actively viewed
  useEffect(() => {
    setActiveConversationId(selectedConvId);
    if (selectedConvId) {
      clearConversationUnread(selectedConvId);
    }
    return () => {
      setActiveConversationId(null);
    };
  }, [clearConversationUnread, selectedConvId, setActiveConversationId]);

  // Load accepted connections once and cache in localStorage for instant 2nd-login restore
  useEffect(() => {
    let active = true;
    fetchConnections()
      .then((data) => {
        if (!active) return;
        setConnections(data.accepted);
        setCachedConnections(data);
        const currentParam = new URLSearchParams(window.location.search).get('c');
        const firstConvId = data.accepted[0]?.conversationId;
        if (!currentParam && firstConvId && window.innerWidth >= 768) {
          setSearchParams({ c: firstConvId }, { replace: true });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [setCachedConnections, setSearchParams]);

  const activeConnection = useMemo(
    () => connections.find((c) => c.conversationId === selectedConvId) ?? null,
    [connections, selectedConvId],
  );

  const sortedConnections = useMemo(() => {
    const getSortMs = (c: ConnectionItem): number => {
      const convMs = c.conversationId
        ? conversationPreviews[c.conversationId]?.lastMessageAtMs ?? 0
        : 0;
      const localMs = c.conversationId ? localActivityAtByConv[c.conversationId] ?? 0 : 0;
      const fallbackMs = Number.isFinite(Date.parse(c.updatedAt))
        ? Date.parse(c.updatedAt)
        : 0;
      return Math.max(convMs, localMs, fallbackMs);
    };
    return [...connections].sort((a, b) => getSortMs(b) - getSortMs(a));
  }, [connections, conversationPreviews, localActivityAtByConv]);

  const filteredConnections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedConnections;
    return sortedConnections.filter(
      (c) =>
        c.otherUser.displayName.toLowerCase().includes(q) ||
        c.otherUser.goalsText.toLowerCase().includes(q),
    );
  }, [sortedConnections, searchQuery]);

  // Update own online presence if allowed
  useEffect(() => {
    if (!firestore || !firebaseUser) return;
    const ref = doc(firestore, 'presence', firebaseUser.uid);
    const visible = profile?.showOnlineStatus ?? true;
    setDoc(
      ref,
      { online: true, visible, lastSeenAt: serverTimestamp(), updatedAt: serverTimestamp() },
      { merge: true },
    ).catch(() => undefined);
    return () => {
      setDoc(
        ref,
        { online: false, visible, lastSeenAt: serverTimestamp(), updatedAt: serverTimestamp() },
        { merge: true },
      ).catch(() => undefined);
    };
  }, [firebaseUser, profile?.showOnlineStatus]);

  // Hydrate cached messages on conversation open & subscribe to Firestore updates
  useEffect(() => {
    setActiveMessageActionId(null);
    setConvBlockedBy({});
    prevFirestoreBlockedOtherRef.current = null;
    if (!firebaseUser || !selectedConvId) {
      setMessages([]);
      return;
    }

    const msgCacheKey = `findone_user_${firebaseUser.uid}_msgs_${selectedConvId}`;
    const cachedMsgs = loadLocalJson<ChatMessage[]>(msgCacheKey, []);
    if (cachedMsgs.length > 0) {
      setMessages(cachedMsgs);
    } else {
      setMessages([]);
    }

    if (!firestore || !activeConnection) {
      return;
    }

    const convRef = doc(firestore, 'conversations', selectedConvId);
    const unsubConv = onSnapshot(convRef, (snap) => {
      const data = snap.data();
      if (!data) return;

      if ('sharedGoal' in data) {
        setGoalsById(prev=>({...prev,[selectedConvId]:data.sharedGoal ?? null}));
      }
      const rawBlocked = (data.blockedBy ?? {}) as Record<
        string,
        { toMillis?: () => number } | boolean | null
      >;
      const parsedBlocked: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(rawBlocked)) {
        if (v && typeof v === 'object' && typeof v.toMillis === 'function') {
          parsedBlocked[k] = v.toMillis();
        } else if (v) {
          parsedBlocked[k] = Date.now();
        }
      }
      setConvBlockedBy(parsedBlocked);

      const otherUid = activeConnection.otherUser.firebaseUid;
      const firestoreBlockedOther = Boolean(parsedBlocked[otherUid]);
      if (
        (prevFirestoreBlockedOtherRef.current !== null &&
          prevFirestoreBlockedOtherRef.current !== firestoreBlockedOther) ||
        firestoreBlockedOther
      ) {
        setLiveBlockedByOtherOverride((prev) =>
          prev[selectedConvId] === firestoreBlockedOther
            ? prev
            : { ...prev, [selectedConvId]: firestoreBlockedOther },
        );
      }
      prevFirestoreBlockedOtherRef.current = firestoreBlockedOther;

      const isBlockedByCurrent =
        Boolean(activeConnection.blockedByMe) || Boolean(parsedBlocked[firebaseUser.uid]);
      const isBlockedByOther =
        Boolean(activeConnection.blockedByOther) || firestoreBlockedOther;
      const typingMap = (data.typing ?? {}) as Record<string, boolean>;
      setOtherTyping(!isBlockedByCurrent && !isBlockedByOther && Boolean(typingMap[otherUid]));

      const counts = (data.unreadCounts ?? {}) as Record<string, number>;
      if ((counts[firebaseUser.uid] ?? 0) > 0) {
        updateDoc(convRef, { [`unreadCounts.${firebaseUser.uid}`]: 0 }).catch(() => undefined);
      }
    });

    const msgsQuery = query(
      collection(firestore, 'conversations', selectedConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limitToLast(150),
    );
    const unsubMsgs = onSnapshot(msgsQuery, (snap) => {
      const list: ChatMessage[] = snap.docs.map((d) => {
        const data = d.data();
        const ts = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
        return {
          id: d.id,
          senderUid: data.senderUid,
          text: data.text ?? '',
          imageUrl: data.imageUrl ?? null,
          mediaUrl: data.mediaUrl ?? data.imageUrl ?? null,
          mediaType: data.mediaType ?? null,
          mediaName: data.mediaName ?? null,
          mediaMimeType: data.mediaMimeType ?? null,
          mediaSize: data.mediaSize ?? null,
          mediaDurationSec:
            typeof data.mediaDurationSec === 'number' ? data.mediaDurationSec : null,
          replyTo: data.replyTo ?? null,
          reactions: (data.reactions as Record<string, string[]> | undefined) ?? {},
          hiddenForUids: Array.isArray(data.hiddenForUids) ? (data.hiddenForUids as string[]) : [],
          readBy: data.readBy ?? [],
          createdAt: ts,
        };
      });
      setMessages(list);
      saveLocalJson(msgCacheKey, list.slice(-35));
      pruneLocalMessageCaches(12, msgCacheKey);
    });

    const presenceRef = doc(firestore, 'presence', activeConnection.otherUser.firebaseUid);
    const unsubPresence = onSnapshot(
      presenceRef,
      (snap) => {
        const d = snap.data();
        const visible = Boolean(d?.visible);
        setOtherOnline(Boolean(visible && d?.online));
        const tsSource = d?.lastSeenAt ?? d?.updatedAt;
        const tsMs = tsSource?.toMillis ? tsSource.toMillis() : null;
        setOtherLastSeenMs(visible ? tsMs : null);
      },
      () => {
        setOtherOnline(false);
        setOtherLastSeenMs(null);
      },
    );

    return () => {
      unsubConv();
      unsubMsgs();
      unsubPresence();
    };
  }, [activeConnection, firebaseUser, selectedConvId]);

  const activeBlockedByMe = useMemo(() => {
    if (!activeConnection) return false;
    const uid = firebaseUser?.uid;
    return Boolean(activeConnection.blockedByMe || (uid && convBlockedBy[uid] !== undefined && convBlockedBy[uid] !== null));
  }, [activeConnection, convBlockedBy, firebaseUser?.uid]);

  const activeBlockedSinceMs = useMemo(() => {
    if (!activeBlockedByMe) return null;
    const connMs = activeConnection?.blockedByMeAt ? Date.parse(activeConnection.blockedByMeAt) : NaN;
    const uid = firebaseUser?.uid;
    const convMs = uid ? convBlockedBy[uid] : null;
    if (typeof convMs === 'number' && convMs > 0 && Number.isFinite(connMs)) {
      return Math.min(convMs, connMs);
    }
    if (typeof convMs === 'number' && convMs > 0) return convMs;
    return Number.isFinite(connMs) ? connMs : null;
  }, [activeBlockedByMe, activeConnection?.blockedByMeAt, convBlockedBy, firebaseUser?.uid]);

  const activeBlockedByOther = useMemo(() => {
    if (!activeConnection || !selectedConvId || activeBlockedByMe) return false;
    const otherUid = activeConnection.otherUser.firebaseUid;
    if (convBlockedBy[otherUid] !== undefined && convBlockedBy[otherUid] !== null) {
      return true;
    }
    if (liveBlockedByOtherOverride[selectedConvId] !== undefined) {
      return liveBlockedByOtherOverride[selectedConvId];
    }
    return Boolean(activeConnection.blockedByOther);
  }, [
    activeConnection,
    activeBlockedByMe,
    convBlockedBy,
    liveBlockedByOtherOverride,
    selectedConvId,
  ]);

  const activeBlockedByOtherSinceMs = useMemo(() => {
    if (!activeBlockedByOther || !activeConnection) return null;
    const otherUid = activeConnection.otherUser.firebaseUid;
    const convMs = convBlockedBy[otherUid];
    return typeof convMs === 'number' && convMs > 0 ? convMs : null;
  }, [activeBlockedByOther, activeConnection, convBlockedBy]);

  const triggerBlockedSendNotice = (otherName: string, convId: string) => {
    setStatusNote(`You are blocked by ${otherName}. Your message was not delivered.`);
    notifyToast({
      conversationId: convId,
      senderName: otherName,
      previewText: `You are blocked by ${otherName}. Your message was not delivered.`,
      badgeText: 'Blocked',
      tone: 'blocked',
    });
    setLiveBlockedByOtherOverride((prev) =>
      prev[convId] === true ? prev : { ...prev, [convId]: true },
    );
  };

  const displayedMessages = useMemo(() => {
    const visiblePersisted = messages.filter(
      (m) => !isMessageHiddenByBlock(m, firebaseUser?.uid, activeBlockedByMe, activeBlockedSinceMs),
    );
    const persistedUrls = new Set(
      visiblePersisted.map((m) => m.mediaUrl || m.imageUrl).filter((u): u is string => Boolean(u)),
    );
    const activePending = pendingEntries
      .filter((p) => p.convId === selectedConvId && (!p.persistedUrl || !persistedUrls.has(p.persistedUrl)))
      .map((p) => p.message);
    return [...visiblePersisted, ...activePending].sort((a, b) => a.createdAt - b.createdAt);
  }, [
    messages,
    pendingEntries,
    selectedConvId,
    firebaseUser?.uid,
    activeBlockedByMe,
    activeBlockedSinceMs,
  ]);

  // Mark only currently visible incoming messages as read (never mark messages hidden during block)
  useEffect(() => {
    if (!firestore || !firebaseUser || !selectedConvId || activeBlockedByMe) return;
    for (const m of displayedMessages) {
      if (m.id.startsWith('pending-')) continue;
      if (m.senderUid !== firebaseUser.uid && !m.readBy?.includes(firebaseUser.uid)) {
        updateDoc(doc(firestore, 'conversations', selectedConvId, 'messages', m.id), {
          readBy: arrayUnion(firebaseUser.uid),
        }).catch(() => undefined);
      }
    }
  }, [activeBlockedByMe, displayedMessages, firebaseUser, selectedConvId]);

  useEffect(() => {
    if (pendingEntries.length === 0) return;
    const persistedUrls = new Set(
      messages.map((m) => m.mediaUrl || m.imageUrl).filter((u): u is string => Boolean(u)),
    );
    const toRemove = pendingEntries.filter(
      (p) => p.persistedUrl && persistedUrls.has(p.persistedUrl),
    );
    if (toRemove.length === 0) return;
    const removeIds = new Set(toRemove.map((p) => p.message.id));
    setPendingEntries((prev) => prev.filter((p) => !removeIds.has(p.message.id)));
    toRemove.forEach((p) => URL.revokeObjectURL(p.previewUrl));
  }, [messages, pendingEntries]);

  useEffect(() => {
    const behavior: ScrollBehavior = viewport.keyboardOpen ? 'auto' : 'smooth';
    const raf = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [displayedMessages.length, selectedConvId, viewport.keyboardOpen, viewport.height]);

  const setTypingState = (isTyping: boolean) => {
    if (!firestore || !firebaseUser || !selectedConvId) return;
    updateDoc(doc(firestore, 'conversations', selectedConvId), {
      [`typing.${firebaseUser.uid}`]: isTyping,
    }).catch(() => undefined);
  };

  const handleComposerChange = (value: string) => {
    setComposerText(value);
    setTypingState(value.trim().length > 0);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => setTypingState(false), 2000);
  };

  const stageFiles = (files: FileList | File[]) => {
    const next: StagedAttachment[] = [];
    for (const file of Array.from(files)) {
      const classified = classifyMediaFile(file);
      if ('error' in classified) {
        setStatusNote(classified.error);
        continue;
      }
      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        mediaType: classified.mediaType,
        contentType: classified.contentType,
      });
    }
    if (next.length > 0) {
      setStagedAttachments((prev) => [...prev, ...next]);
    }
  };

  const removeStagedAttachment = (id: string) => {
    setStagedAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  };

  const uploadAndPersistPending = async (entry: PendingUploadEntry) => {
    if (!firebaseUser) return;
    try {
      let uploadBlob: Blob = entry.file;
      let uploadType = entry.contentType;

      if (entry.mediaType === 'image' && entry.contentType !== 'image/gif') {
        try {
          const compressed = await compressImageBlob(entry.file, {
            maxDimension: 1280,
            quality: 0.82,
          });
          uploadBlob = compressed.blob;
          uploadType = compressed.blob.type || 'image/webp';
        } catch {
          if (entry.contentType === 'image/heic' || entry.contentType === 'image/heif') {
            throw new Error(
              'HEIC photos are not supported by this browser. Please select a JPEG, PNG, or WebP image.',
            );
          }
          uploadBlob = entry.file;
        }
      }

      const publicUrl = await uploadChatMedia(uploadBlob, uploadType, {
        onProgress: ({ percent, uploadedBytes, totalBytes }) => {
          const progressInfo =
            totalBytes >= 1024 * 1024
              ? `${percent}% (${formatFileSize(uploadedBytes)} / ${formatFileSize(totalBytes)})`
              : `${percent}%`;
          setPendingEntries((prev) =>
            prev.map((p) =>
              p.message.id === entry.message.id
                ? {
                    ...p,
                    message: {
                      ...p.message,
                      uploadProgress: percent,
                      uploadChunkInfo: progressInfo,
                    },
                  }
                : p,
            ),
          );
        },
      });

      const summary =
        entry.message.text ||
        (entry.mediaType === 'image'
          ? 'Shared a photo'
          : entry.mediaType === 'video'
            ? 'Shared a video'
            : entry.mediaType === 'audio'
              ? `Voice note (${formatAudioDuration(entry.mediaDurationSec)})`
              : `Shared a PDF: ${entry.file.name}`);

      let savedViaClient = false;
      if (firestore) {
        try {
          const recipientBlockedSender =
            Boolean(convBlockedBy[entry.otherUid]) ||
            (liveBlockedByOtherOverride[entry.convId] !== undefined
              ? liveBlockedByOtherOverride[entry.convId]
              : Boolean(
                  connections.find((c) => c.conversationId === entry.convId)?.blockedByOther,
                ));
          const msgDocRef = await addDoc(
            collection(firestore, 'conversations', entry.convId, 'messages'),
            {
              senderUid: firebaseUser.uid,
              text: entry.message.text,
              imageUrl: entry.mediaType === 'image' ? publicUrl : null,
              mediaUrl: publicUrl,
              mediaType: entry.mediaType,
              mediaName: entry.file.name,
              mediaMimeType: uploadType,
              mediaSize: entry.file.size,
              mediaDurationSec: entry.mediaDurationSec ?? null,
              replyTo: entry.message.replyTo ?? null,
              reactions: {},
              hiddenForUids: recipientBlockedSender ? [entry.otherUid] : [],
              readBy: [firebaseUser.uid],
              createdAt: serverTimestamp(),
            },
          );

          if (recipientBlockedSender) {
            triggerBlockedSendNotice(entry.otherName, entry.convId);
          } else {
            await updateDoc(doc(firestore, 'conversations', entry.convId), {
              lastMessage: summary,
              lastMessageAt: serverTimestamp(),
              [`unreadCounts.${entry.otherUid}`]: increment(1),
              updatedAt: serverTimestamp(),
            }).catch(() => undefined);
            void notifyConversationMessageSent(entry.convId)
              .then((res) => {
                if (res?.blockedByOther) {
                  updateDoc(msgDocRef, { hiddenForUids: [entry.otherUid] }).catch(() => undefined);
                  triggerBlockedSendNotice(entry.otherName, entry.convId);
                }
              })
              .catch(() => undefined);
          }

          savedViaClient = true;
          setLocalActivityAtByConv((prev) => ({ ...prev, [entry.convId]: Date.now() }));
        } catch {
          savedViaClient = false;
        }
      }

      if (!savedViaClient) {
        const sendRes = await sendConversationMessage(entry.convId, {
          text: entry.message.text,
          mediaUrl: publicUrl,
          mediaType: entry.mediaType,
          mediaName: entry.file.name,
          mediaMimeType: uploadType,
          mediaSize: entry.file.size,
          mediaDurationSec: entry.mediaDurationSec ?? null,
          replyTo: entry.message.replyTo ?? null,
        });
        if (sendRes?.blockedByOther) {
          triggerBlockedSendNotice(entry.otherName, entry.convId);
        }
        setLocalActivityAtByConv((prev) => ({ ...prev, [entry.convId]: Date.now() }));
      }

      setPendingEntries((prev) =>
        prev.map((p) =>
          p.message.id === entry.message.id
            ? {
                ...p,
                persistedUrl: publicUrl,
                message: {
                  ...p.message,
                  imageUrl: entry.mediaType === 'image' ? publicUrl : p.message.imageUrl,
                  mediaUrl: publicUrl,
                  uploadStatus: undefined,
                  uploadProgress: undefined,
                  uploadChunkInfo: undefined,
                },
              }
            : p,
        ),
      );

      if (!firestore) {
        window.setTimeout(() => {
          setPendingEntries((prev) => {
            const target = prev.find((p) => p.message.id === entry.message.id);
            if (target) {
              URL.revokeObjectURL(target.previewUrl);
            }
            return prev.filter((p) => p.message.id !== entry.message.id);
          });
        }, 60_000);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Media upload failed';
      setPendingEntries((prev) =>
        prev.map((p) =>
          p.message.id === entry.message.id
            ? {
                ...p,
                message: {
                  ...p.message,
                  uploadStatus: 'failed',
                  uploadError: errMsg,
                },
              }
            : p,
        ),
      );
      setStatusNote(errMsg);
    }
  };

  const handleRetryPending = (id: string) => {
    const entry = pendingEntries.find((p) => p.message.id === id);
    if (!entry) return;
    const resetEntry: PendingUploadEntry = {
      ...entry,
      message: { ...entry.message, uploadStatus: 'uploading', uploadError: null },
    };
    setPendingEntries((prev) => prev.map((p) => (p.message.id === id ? resetEntry : p)));
    void uploadAndPersistPending(resetEntry);
  };

  const handleDismissPending = (id: string) => {
    setPendingEntries((prev) => {
      const target = prev.find((p) => p.message.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.message.id !== id);
    });
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = composerText.trim();
    const attachmentsToSend = [...stagedAttachments];

    if (
      (!text && attachmentsToSend.length === 0) ||
      !firebaseUser ||
      !selectedConvId ||
      !activeConnection
    ) {
      return;
    }

    setComposerText('');
    setStagedAttachments([]);
    setTypingState(false);
    const replySnapshot = replyTo
      ? { id: replyTo.id, text: replyTo.text.slice(0, 120), senderUid: replyTo.senderUid }
      : null;
    setReplyTo(null);

    if (activeBlockedByMe) {
      return;
    }

    if (attachmentsToSend.length === 0) {
      const otherUid = activeConnection.otherUser.firebaseUid;
      const otherName = activeConnection.otherUser.displayName;
      let sentViaClient = false;
      if (firestore) {
        try {
          const recipientBlockedSender = Boolean(convBlockedBy[otherUid]) || activeBlockedByOther;
          const msgDocRef = await addDoc(
            collection(firestore, 'conversations', selectedConvId, 'messages'),
            {
              senderUid: firebaseUser.uid,
              text,
              imageUrl: null,
              mediaUrl: null,
              mediaType: null,
              replyTo: replySnapshot,
              reactions: {},
              hiddenForUids: recipientBlockedSender ? [otherUid] : [],
              readBy: [firebaseUser.uid],
              createdAt: serverTimestamp(),
            },
          );

          if (recipientBlockedSender) {
            triggerBlockedSendNotice(otherName, selectedConvId);
          } else {
            await updateDoc(doc(firestore, 'conversations', selectedConvId), {
              lastMessage: text,
              lastMessageAt: serverTimestamp(),
              [`unreadCounts.${otherUid}`]: increment(1),
              updatedAt: serverTimestamp(),
            }).catch(() => undefined);
            void notifyConversationMessageSent(selectedConvId)
              .then((res) => {
                if (res?.blockedByOther) {
                  updateDoc(msgDocRef, { hiddenForUids: [otherUid] }).catch(() => undefined);
                  triggerBlockedSendNotice(otherName, selectedConvId);
                }
              })
              .catch(() => undefined);
          }

          sentViaClient = true;
          setLocalActivityAtByConv((prev) => ({ ...prev, [selectedConvId]: Date.now() }));
        } catch {
          sentViaClient = false;
        }
      }

      if (!sentViaClient) {
        try {
          const sendRes = await sendConversationMessage(selectedConvId, {
            text,
            replyTo: replySnapshot,
          });
          if (sendRes?.blockedByOther) {
            triggerBlockedSendNotice(otherName, selectedConvId);
          }
          setLocalActivityAtByConv((prev) => ({ ...prev, [selectedConvId]: Date.now() }));
        } catch (err) {
          setDrafts(prev=>({...prev,[draftKey]:prev[draftKey] || text}));
          setStatusNote(err instanceof Error ? err.message : 'Failed to send message');
        }
      }
      return;
    }

    // Optimistically display media immediately in chat, then upload to storage
    const baseTime = Date.now();
    const newEntries: PendingUploadEntry[] = attachmentsToSend.map((att, index) => {
      const tempId = `pending-${baseTime}-${index}-${Math.random().toString(36).slice(2)}`;
      return {
        file: att.file,
        previewUrl: att.previewUrl,
        mediaType: att.mediaType,
        contentType: att.contentType,
        convId: selectedConvId,
        otherUid: activeConnection.otherUser.firebaseUid,
        otherName: activeConnection.otherUser.displayName,
        message: {
          id: tempId,
          senderUid: firebaseUser.uid,
          text: index === 0 ? text : '',
          imageUrl: att.mediaType === 'image' ? att.previewUrl : null,
          mediaUrl: att.previewUrl,
          mediaType: att.mediaType,
          mediaName: att.file.name,
          mediaMimeType: att.contentType,
          mediaSize: att.file.size,
          uploadStatus: 'uploading',
          uploadProgress: 0,
          replyTo: index === 0 ? replySnapshot : null,
          readBy: [firebaseUser.uid],
          createdAt: baseTime + index,
        },
      };
    });

    setPendingEntries((prev) => [...prev, ...newEntries]);
    for (const entry of newEntries) {
      void uploadAndPersistPending(entry);
    }
  };

  const stopVoiceRecording = (mode: 'send' | 'cancel') => {
    recordStopModeRef.current = mode;
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
      setRecordingState('idle');
      setRecordingSeconds(0);
    }
  };

  useEffect(() => {
    return () => {
      recordStopModeRef.current = 'cancel';
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [selectedConvId]);

  const startVoiceRecording = async () => {
    if (!firebaseUser || !selectedConvId || !activeConnection) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setStatusNote('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/aac',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      const chosenMime = candidates.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recordStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recordChunksRef.current = [];
      recordSecondsRef.current = 0;
      recordStartMsRef.current = Date.now();
      recordStopModeRef.current = 'cancel';
      setRecordingSeconds(0);
      setRecordingState('recording');
      setEmojiOpen(false);

      const convIdSnapshot = selectedConvId;
      const otherUidSnapshot = activeConnection.otherUser.firebaseUid;
      const otherNameSnapshot = activeConnection.otherUser.displayName;
      const replySnapshot = replyTo
        ? {
            id: replyTo.id,
            text: (replyTo.text || 'Voice note').slice(0, 120),
            senderUid: replyTo.senderUid,
          }
        : null;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
        mediaRecorderRef.current = null;
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const elapsedSec = recordStartMsRef.current
          ? Math.round((Date.now() - recordStartMsRef.current) / 1000)
          : recordSecondsRef.current;
        const durationSec = Math.max(
          1,
          Math.min(MAX_VOICE_NOTE_SECONDS, Math.max(recordSecondsRef.current, elapsedSec)),
        );
        const mode = recordStopModeRef.current;
        const chunks = [...recordChunksRef.current];
        recordChunksRef.current = [];
        setRecordingState('idle');
        setRecordingSeconds(0);

        if (mode !== 'send') {
          return;
        }
        if (chunks.length === 0) {
          setStatusNote('Voice note was too short or empty. Please record for at least 1 second.');
          return;
        }

        const chunkDeclaredMime = chunks.find((c) => Boolean(c.type))?.type;
        const baseMime = (recorder.mimeType || chunkDeclaredMime || chosenMime || 'audio/webm')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const normalizedMime =
          baseMime === 'video/webm'
            ? 'audio/webm'
            : baseMime === 'video/mp4' || baseMime === 'audio/x-m4a' || baseMime === 'audio/m4a'
              ? 'audio/mp4'
              : baseMime;
        const ext = normalizedMime.includes('aac')
          ? 'aac'
          : normalizedMime.includes('mp4') || normalizedMime.includes('3gpp')
            ? 'm4a'
            : normalizedMime.includes('ogg') || normalizedMime.includes('opus')
              ? 'ogg'
              : 'webm';
        const blob = new Blob(chunks, { type: normalizedMime });
        if (blob.size <= 0) {
          setStatusNote('Voice note could not be saved. Please try again.');
          return;
        }

        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, {
          type: normalizedMime,
        });
        const previewUrl = URL.createObjectURL(file);
        const tempId = `pending-voice-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const entry: PendingUploadEntry = {
          file,
          previewUrl,
          mediaType: 'audio',
          contentType: normalizedMime,
          mediaDurationSec: durationSec,
          convId: convIdSnapshot,
          otherUid: otherUidSnapshot,
          otherName: otherNameSnapshot,
          message: {
            id: tempId,
            senderUid: firebaseUser.uid,
            text: '',
            mediaUrl: previewUrl,
            mediaType: 'audio',
            mediaName: file.name,
            mediaMimeType: normalizedMime,
            mediaSize: file.size,
            mediaDurationSec: durationSec,
            uploadStatus: 'uploading',
            uploadProgress: 0,
            replyTo: replySnapshot,
            readBy: [firebaseUser.uid],
            createdAt: Date.now(),
          },
        };
        setReplyTo(null);
        setPendingEntries((prev) => [...prev, entry]);
        void uploadAndPersistPending(entry);
      };

      if (chosenMime && (chosenMime.includes('webm') || chosenMime.includes('ogg'))) {
        recorder.start(250);
      } else {
        recorder.start();
      }
      recordTimerRef.current = window.setInterval(() => {
        recordSecondsRef.current += 1;
        setRecordingSeconds(recordSecondsRef.current);
        if (recordSecondsRef.current >= MAX_VOICE_NOTE_SECONDS) {
          stopVoiceRecording('send');
        }
      }, 1000);
    } catch {
      setStatusNote('Microphone permission denied or unavailable.');
      setRecordingState('idle');
    }
  };

  const handleToggleReaction = async (message: ChatMessage, emoji: QuickReactionEmoji) => {
    if (!selectedConvId || !firebaseUser || message.id.startsWith('pending-')) return;
    // Immediately remove/dismiss the quick-reaction bar after selection
    setActiveMessageActionId(null);

    const uid = firebaseUser.uid;
    const optimisticReactions = computeSingleEmojiReactions(message.reactions, uid, emoji);

    setMessages((prev) =>
      prev.map((m) => (m.id === message.id ? { ...m, reactions: optimisticReactions } : m)),
    );

    try {
      const authoritative = await toggleMessageReaction(selectedConvId, message.id, emoji);
      setMessages((prev) =>
        prev.map((m) => (m.id === message.id ? { ...m, reactions: authoritative } : m)),
      );
    } catch (backendErr) {
      // Fallback to direct 1-to-1 Firestore transaction when backend Admin SDK is unconfigured
      if (firestore) {
        try {
          const msgRef = doc(firestore, 'conversations', selectedConvId, 'messages', message.id);
          const syncedReactions = await runTransaction(firestore, async (tx) => {
            const snap = await tx.get(msgRef);
            if (!snap.exists()) return optimisticReactions;
            const currentRaw = snap.data()?.reactions as Record<string, string[]> | undefined;
            const computed = computeSingleEmojiReactions(currentRaw, uid, emoji);
            tx.update(msgRef, { reactions: computed });
            return computed;
          });
          setMessages((prev) =>
            prev.map((m) => (m.id === message.id ? { ...m, reactions: syncedReactions } : m)),
          );
          return;
        } catch {
          // Fall through to status note error
        }
      }
      setStatusNote(backendErr instanceof Error ? backendErr.message : 'Unable to update reaction.');
    }
  };

  const handleMessageTouchStart = (
    e: React.TouchEvent,
    msgId: string,
    isMine: boolean,
  ) => {
    if (msgId.startsWith('pending-') || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('video, audio, button, a, input, select')) return;
    const t = e.touches[0];
    touchGestureRef.current = {
      msgId,
      isMine,
      startX: t.clientX,
      startY: t.clientY,
      currentDx: 0,
      locked: null,
    };
  };

  const handleMessageTouchMove = (e: React.TouchEvent) => {
    const gesture = touchGestureRef.current;
    if (!gesture || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - gesture.startX;
    const dy = t.clientY - gesture.startY;

    if (!gesture.locked) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      gesture.locked = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'horizontal' : 'vertical';
    }

    if (gesture.locked !== 'horizontal') return;
    const clamped = gesture.isMine
      ? Math.max(-56, Math.min(0, dx))
      : Math.max(0, Math.min(56, dx));
    gesture.currentDx = clamped;
    setSwipeOffsets((prev) => ({ ...prev, [gesture.msgId]: clamped }));
  };

  const handleMessageTouchEnd = (message: ChatMessage) => {
    const gesture = touchGestureRef.current;
    touchGestureRef.current = null;
    if (!gesture || gesture.msgId !== message.id) return;

    const triggered = Math.abs(gesture.currentDx) >= 42;
    setSwipeOffsets((prev) => {
      if (!(message.id in prev)) return prev;
      const next = { ...prev };
      delete next[message.id];
      return next;
    });

    if (triggered) {
      setReplyTo(message);
      setActiveMessageActionId(null);
    }
  };

  const handleLoadStarters = async () => {
    if (!activeConnection) return;
    setLoadingStarters(true);
    try {
      const list = await fetchConversationStarters(activeConnection.otherUser.userId);
      setStarters(list);
    } catch {
      setStarters([]);
    } finally {
      setLoadingStarters(false);
    }
  };

  const handleBlock = async () => {
    if (!activeConnection || !firebaseUser) return;
    try {
      await blockUserAccount(activeConnection.otherUser.userId);
      const blockedAtIso = new Date().toISOString();
      const blockedAtMs = Date.now();
      if (firestore && selectedConvId) {
        await updateDoc(doc(firestore, 'conversations', selectedConvId), {
          [`blockedBy.${firebaseUser.uid}`]: serverTimestamp(),
          [`unreadCounts.${firebaseUser.uid}`]: 0,
          [`typing.${firebaseUser.uid}`]: false,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      setConvBlockedBy((prev) => ({ ...prev, [firebaseUser.uid]: blockedAtMs }));
      const next = connections.map((c) =>
        c.id === activeConnection.id
          ? { ...c, blockedByMe: true, blockedByMeAt: blockedAtIso }
          : c,
      );
      setConnections(next);
      setCachedConnections({
        incoming: cachedConnections.incoming,
        outgoing: cachedConnections.outgoing,
        accepted: next,
      });
      setReplyTo(null);
      setComposerText('');
      setActiveMessageActionId(null);
      setShowInfoPanel(false);
      void refreshConnectionsCount();
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to block user right now.');
    }
  };

  const handleUnblockActive = async () => {
    if (!activeConnection || !firebaseUser) return;
    try {
      await unblockUserAccount(activeConnection.otherUser.userId);
      if (firestore && selectedConvId) {
        await updateDoc(doc(firestore, 'conversations', selectedConvId), {
          [`blockedBy.${firebaseUser.uid}`]: deleteField(),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);

        const hiddenSnap = await getDocs(
          query(
            collection(firestore, 'conversations', selectedConvId, 'messages'),
            where('hiddenForUids', 'array-contains', firebaseUser.uid),
          ),
        ).catch(() => null);
        if (hiddenSnap && !hiddenSnap.empty) {
          const batch = writeBatch(firestore);
          for (const d of hiddenSnap.docs) {
            batch.update(d.ref, { hiddenForUids: arrayRemove(firebaseUser.uid) });
          }
          await batch.commit().catch(() => undefined);
        }
      }

      setConvBlockedBy((prev) => {
        const copy = { ...prev };
        delete copy[firebaseUser.uid];
        return copy;
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.hiddenForUids?.includes(firebaseUser.uid)
            ? {
                ...m,
                hiddenForUids: m.hiddenForUids.filter((id) => id !== firebaseUser.uid),
              }
            : m,
        ),
      );
      const next = connections.map((c) =>
        c.id === activeConnection.id
          ? { ...c, blockedByMe: false, blockedByMeAt: null }
          : c,
      );
      setConnections(next);
      setCachedConnections({
        incoming: cachedConnections.incoming,
        outgoing: cachedConnections.outgoing,
        accepted: next,
      });
      void refreshConnectionsCount();
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to unblock user right now.');
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConnection) return;
    try {
      await reportUserAccount(activeConnection.otherUser.userId, reportReason, reportDetails);
      setReportModalOpen(false);
      setReportDetails('');
      setStatusNote('Report submitted. Thank you for keeping FindOne safe.');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to submit report right now.');
    }
  };

  const selectConversation = (convId: string | null) => {
    if (recordingState === 'recording') {
      stopVoiceRecording('cancel');
    }
    setStarters([]);
    setActiveMessageActionId(null);
    setStagedAttachments((prev) => {
      prev.forEach((att) => URL.revokeObjectURL(att.previewUrl));
      return [];
    });
    if (convId) {
      setSearchParams({ c: convId }, { state: { fromList: true } });
    } else {
      const navState = location.state as { fromList?: boolean } | null;
      if (navState?.fromList) {
        navigate(-1);
      } else {
        setSearchParams({}, { replace: true });
      }
    }
  };

  const isMobileChatOpen = viewport.isMobile && Boolean(selectedConvId);

  return (
    <AppShell hideMobileChrome={Boolean(selectedConvId)}>
      <div
        style={
          isMobileChatOpen
            ? { top: `${viewport.offsetTop}px`, height: `${viewport.height}px` }
            : undefined
        }
        className={
          isMobileChatOpen
            ? 'fixed inset-x-0 z-20 mx-auto flex w-full max-w-6xl overflow-hidden bg-[#FFFBF5] dark:bg-[#151D29]'
            : 'fixed inset-x-0 bottom-[calc(3.3125rem+max(1rem,env(safe-area-inset-bottom)))] top-[calc(3.5rem+max(0.75rem,env(safe-area-inset-top))+1px)] z-10 mx-auto flex w-full max-w-6xl overflow-hidden md:static md:h-[calc(100dvh-5.5rem)] md:px-6 md:py-4'
        }
      >
        <div className="ice-chat-shell flex min-h-0 w-full max-w-full flex-1 overflow-hidden border md:rounded-3xl">
          {/* Left Sidebar: Conversation List */}
          <aside
            className={`${
              selectedConvId ? 'hidden md:flex' : 'flex'
            } min-h-0 min-w-0 w-full flex-col border-r border-[#BFAC9C]/30 bg-white/40 dark:border-[#DED2C7]/15 dark:bg-[#091A26]/55 md:w-80`}
          >
            <div className="shrink-0 border-b border-[#BFAC9C]/30 p-4 dark:border-[#DED2C7]/15">
              <div className="flex items-center justify-between">
                <h1 className="text-lg font-semibold text-[#202527] dark:text-[#FFF7EA]">Messages</h1>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#BFAC9C]/40 bg-[#F6EADF]/60 px-2 py-0.5 text-[10px] font-semibold text-[#155E75] dark:border-[#DED2C7]/20 dark:bg-[#0E2C3E] dark:text-[#DED2C7]">
                  <MessagesSquare className="h-3 w-3" />
                  {connections.length} chats
                </span>
              </div>
              <div className="relative mt-3">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#595551] dark:text-[#C2C9D0]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search conversations..."
                  className="min-h-[40px] w-full rounded-xl border border-[#BFAC9C]/40 bg-white/75 pl-9 pr-3 text-sm text-[#202527] placeholder-[#595551]/70 focus:border-[#38BDF8] focus:outline-none dark:border-[#DED2C7]/20 dark:bg-[#0D2231]/80 dark:text-[#FFF7EA] dark:placeholder-[#C2C9D0]/70"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {filteredConnections.length === 0 ? (
                <div className="p-6 text-center text-sm text-[#595551] dark:text-[#C2C9D0]">
                  No conversations yet. Connect with someone in Discover first.
                </div>
              ) : (
                filteredConnections.map((conn) => {
                  const isSelected = conn.conversationId === selectedConvId;
                  const isBlocked = Boolean(conn.blockedByMe);
                  const isBlockedByOther =
                    !isBlocked &&
                    Boolean(
                      conn.conversationId && liveBlockedByOtherOverride[conn.conversationId] !== undefined
                        ? liveBlockedByOtherOverride[conn.conversationId]
                        : conn.blockedByOther,
                    );
                  const unread = isBlocked
                    ? 0
                    : conn.conversationId
                      ? unreadByConversation[conn.conversationId] ?? 0
                      : 0;
                  const previewMeta = conn.conversationId
                    ? conversationPreviews[conn.conversationId]
                    : undefined;
                  const preview = isBlocked
                    ? 'Blocked contact'
                    : previewMeta?.lastMessage ?? null;
                  const lastTs = isBlocked
                    ? 0
                    : Math.max(
                        previewMeta?.lastMessageAtMs ?? 0,
                        conn.conversationId ? localActivityAtByConv[conn.conversationId] ?? 0 : 0,
                      );
                  const timeLabel = formatSidebarTime(lastTs);
                  return (
                    <button
                      key={conn.id}
                      type="button"
                      onClick={() => selectConversation(conn.conversationId)}
                      className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl p-3 text-left transition ${
                        isSelected
                          ? 'border border-[#BFAC9C]/45 bg-[#F6EADF]/70 shadow-xs dark:border-[#DED2C7]/25 dark:bg-[#123042]/80'
                          : unread > 0
                            ? 'bg-[#C94A5A]/[0.06] hover:bg-[#C94A5A]/10'
                            : 'hover:bg-[#F6EADF]/40 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <GeneratedAvatar
                          name={conn.otherUser.displayName}
                          avatarUrl={conn.otherUser.avatarUrl}
                          size="md"
                        />
                        {unread > 0 && !isBlocked && (
                          <span
                            aria-hidden="true"
                            className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-[#C94A5A] ring-2 ring-[#FFFBF5] dark:ring-[#151D29]"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-[#202527] dark:text-[#FFF7EA]">
                              {conn.otherUser.displayName}
                            </span>
                            {isBlockedByOther && (
                              <span
                                title="Hint: You were blocked by this user"
                                className="shrink-0 rounded-full border border-[#E47280]/30 bg-[#C94A5A]/10 px-1.5 py-0.5 text-[9px] font-medium text-[#A32E3D] dark:text-[#F6B2BA]"
                              >
                                Unavailable
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {timeLabel && (
                              <span
                                className={`text-[11px] tabular-nums ${
                                  unread > 0
                                    ? 'font-semibold text-[#C94A5A] dark:text-[#E47280]'
                                    : 'text-[#595551] dark:text-[#C2C9D0]'
                                }`}
                              >
                                {timeLabel}
                              </span>
                            )}
                            {unread > 0 && !isBlocked && (
                              <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[#C94A5A] px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                                {unread > 99 ? '99+' : unread}
                              </span>
                            )}
                          </div>
                        </div>
                        <p
                          className={`truncate text-xs ${
                            isBlocked
                              ? 'italic text-[#64748B] dark:text-[#94A3B8]'
                              : unread > 0
                                ? 'font-medium text-[#202527] dark:text-[#FFF7EA]'
                                : 'text-[#595551] dark:text-[#C2C9D0]'
                          }`}
                        >
                          {preview || conn.otherUser.goalsText}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Center: Active Conversation */}
          <section
            className={`${
              selectedConvId ? 'flex' : 'hidden md:flex'
            } min-h-0 min-w-0 w-full max-w-full flex-1 flex-col overflow-hidden`}
          >
            {!activeConnection ? (
              <div className="ice-chat-feed flex flex-1 flex-col items-center justify-center p-8 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-3xl border border-[#BFAC9C]/45 bg-white/75 shadow-sm dark:border-[#DED2C7]/20 dark:bg-[#263648]/80">
                  <MessagesSquare className="h-8 w-8 text-[#A13B22] dark:text-[#BFAC9C]" />
                </div>
                <p className="mt-4 text-sm font-medium text-[#202527] dark:text-[#FFF7EA]">
                  Your conversations
                </p>
                <p className="mt-1 text-xs text-[#595551] dark:text-[#C2C9D0]">
                  Select a conversation to begin messaging.
                </p>
              </div>
            ) : (
              <>
                {/* Chat Header */}
                <div className="flex shrink-0 items-center justify-between border-b border-[#BFAC9C]/30 bg-white/50 px-3 py-2.5 backdrop-blur-md dark:border-[#DED2C7]/15 dark:bg-[#1F2A39]/65 sm:px-4 sm:py-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => selectConversation(null)}
                      aria-label="Back to conversations"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#202527] hover:bg-[#F6EADF]/70 dark:text-[#FFF7EA] dark:hover:bg-white/10 md:hidden"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <GeneratedAvatar
                      name={activeConnection.otherUser.displayName}
                      avatarUrl={activeConnection.otherUser.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-[#202527] dark:text-[#FFF7EA]">
                        {activeConnection.otherUser.displayName}
                      </h2>
                      <p
                        className={`text-[11px] ${
                          activeBlockedByOther
                            ? 'text-[#A32E3D] dark:text-[#F6B2BA]'
                            : 'text-[#595551] dark:text-[#C2C9D0]'
                        }`}
                      >
                        {activeBlockedByMe
                          ? 'Blocked · Unblock to resume messages'
                          : activeBlockedByOther
                            ? 'Unavailable · You were blocked by this user'
                            : formatLastSeenStatus(otherTyping, otherOnline, otherLastSeenMs)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowInfoPanel((v) => !v)}
                    aria-label="Toggle profile info"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/70 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA]"
                  >
                    <Info className="h-5 w-5" />
                  </button>
                </div>

                {selectedConvId && !activeBlockedByMe && !activeBlockedByOther && (
                  <WeeklyGoal key={selectedConvId} conversationId={selectedConvId}
                    goal={selectedConvId in goalsById ? goalsById[selectedConvId] : activeConnection.sharedGoal ?? null}
                    onChange={next=>setGoalsById(prev=>({...prev,[selectedConvId]:next}))}/>
                )}

                {statusNote && (
                  <div
                    role="status"
                    className={`flex shrink-0 items-center justify-between px-4 py-2 text-xs ${
                      statusNote.startsWith('You are blocked by')
                        ? 'bg-[#C94A5A]/15 font-medium text-[#8A2332] dark:bg-[#C94A5A]/22 dark:text-[#FDE8EA]'
                        : 'bg-[#FF997C]/18 text-[#202527] dark:text-[#FFD0BC]'
                    }`}
                  >
                    <span>{statusNote}</span>
                    <button type="button" onClick={() => setStatusNote(null)} aria-label="Dismiss notice">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Messages Feed */}
                <div className="ice-chat-feed min-h-0 flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden p-3 sm:p-4">
                  {!firestore && (
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
                      Real-time messaging requires Firebase Firestore configuration in{' '}
                      <code>frontend/.env</code>.
                    </div>
                  )}

                  {displayedMessages.map((m) => {
                    const isMine = m.senderUid === firebaseUser?.uid;
                    const readByOther =
                      isMine &&
                      m.readBy?.includes(activeConnection.otherUser.firebaseUid);
                    const sentWhileBlocked = isOutgoingMessageBlocked(
                      m,
                      firebaseUser?.uid,
                      activeConnection.otherUser.firebaseUid,
                      activeBlockedByOther,
                      activeBlockedByOtherSinceMs,
                    );
                    const rawMediaUrl = normalizeMediaUrl(m.mediaUrl || m.imageUrl);
                    const effectiveMediaUrl = rawMediaUrl
                      ? fallbackMediaUrls[rawMediaUrl] ?? rawMediaUrl
                      : null;
                    const mediaKind = inferMediaType(m);
                    const mediaLoadFailed = effectiveMediaUrl
                      ? Boolean(failedMediaUrls[effectiveMediaUrl])
                      : false;
                    const mediaErrorReason = effectiveMediaUrl
                      ? mediaErrorReasons[effectiveMediaUrl]
                      : undefined;
                    const handleMediaLoadError = () => {
                      if (!effectiveMediaUrl) return;
                      const proxyFallback = extractGcsProxyFallbackUrl(effectiveMediaUrl);
                      if (proxyFallback && proxyFallback !== effectiveMediaUrl && rawMediaUrl) {
                        setFallbackMediaUrls((prev) => ({
                          ...prev,
                          [rawMediaUrl]: proxyFallback,
                        }));
                        return;
                      }
                      if (
                        mediaKind === 'video' &&
                        m.uploadStatus === 'uploading' &&
                        effectiveMediaUrl.startsWith('blob:')
                      ) {
                        setFailedMediaUrls((prev) => ({
                          ...prev,
                          [effectiveMediaUrl]: true,
                        }));
                        return;
                      }
                      setFailedMediaUrls((prev) => ({
                        ...prev,
                        [effectiveMediaUrl]: true,
                      }));
                      if (effectiveMediaUrl.startsWith('/api/media/') || effectiveMediaUrl.startsWith('http')) {
                        fetch(effectiveMediaUrl, { method: 'HEAD' })
                          .then((res) => {
                            if (res.ok) {
                              if (
                                mediaKind === 'video' &&
                                rawMediaUrl &&
                                effectiveMediaUrl.startsWith('/api/media/') &&
                                !effectiveMediaUrl.includes('compat=')
                              ) {
                                const compatUrl = `${effectiveMediaUrl}${
                                  effectiveMediaUrl.includes('?') ? '&' : '?'
                                }compat=2`;
                                setFallbackMediaUrls((prev) => ({
                                  ...prev,
                                  [rawMediaUrl]: compatUrl,
                                }));
                                setFailedMediaUrls((prev) => {
                                  const next = { ...prev };
                                  delete next[effectiveMediaUrl];
                                  return next;
                                });
                                return;
                              }
                              setMediaErrorReasons((prev) => ({
                                ...prev,
                                [effectiveMediaUrl]: 'format',
                              }));
                            } else {
                              setMediaErrorReasons((prev) => ({
                                ...prev,
                                [effectiveMediaUrl]: 'missing',
                              }));
                            }
                          })
                          .catch(() => {
                            setMediaErrorReasons((prev) => ({
                              ...prev,
                              [effectiveMediaUrl]: 'missing',
                            }));
                          });
                      } else {
                        setMediaErrorReasons((prev) => ({
                          ...prev,
                          [effectiveMediaUrl]: 'format',
                        }));
                      }
                    };
                    const retryFailedMedia = () => {
                      if (!effectiveMediaUrl) return;
                      setFailedMediaUrls((prev) => {
                        const next = { ...prev };
                        delete next[effectiveMediaUrl];
                        return next;
                      });
                      setMediaErrorReasons((prev) => {
                        const next = { ...prev };
                        delete next[effectiveMediaUrl];
                        return next;
                      });
                    };
                    const swipeDx = swipeOffsets[m.id] ?? 0;
                    const showActions = activeMessageActionId === m.id;
                    const reactionEntries = Object.entries(m.reactions ?? {}).filter(
                      ([, uids]) => Array.isArray(uids) && uids.length > 0,
                    );
                    const mySelectedEmoji = getUserSelectedReaction(m.reactions, firebaseUser?.uid);
                    const isPending = m.id.startsWith('pending-');

                    return (
                      <div
                        key={m.id}
                        onTouchStart={(e) => handleMessageTouchStart(e, m.id, isMine)}
                        onTouchMove={handleMessageTouchMove}
                        onTouchEnd={() => handleMessageTouchEnd(m)}
                        className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        {m.replyTo && (
                          <div className="mb-1 max-w-xs rounded-xl border border-[#BFAC9C]/35 bg-white/75 px-3 py-1.5 text-[11px] text-[#595551] backdrop-blur-sm dark:border-[#DED2C7]/18 dark:bg-[#0D2231]/80 dark:text-[#9BB5CA]">
                            Replying to: {m.replyTo.text || 'Attachment'}
                          </div>
                        )}
                        <div
                          style={swipeDx ? { transform: `translateX(${swipeDx}px)` } : undefined}
                          className="flex max-w-full items-end gap-1.5 transition-transform duration-150"
                        >
                          {isMine && !isPending && (
                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveMessageActionId((prev) => (prev === m.id ? null : m.id))
                                }
                                aria-label="React to message"
                                className="flex h-7 w-7 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/80 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA]"
                              >
                                <Smile className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyTo(m);
                                  setActiveMessageActionId(null);
                                }}
                                aria-label="Reply"
                                className="flex h-7 w-7 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/80 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA]"
                              >
                                <Reply className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                          <div
                            onClick={(ev) => {
                              if (isPending) return;
                              const target = ev.target as HTMLElement;
                              if (target.closest('button, a, audio, video, img, input, select')) {
                                return;
                              }
                              setActiveMessageActionId((prev) => (prev === m.id ? null : m.id));
                            }}
                            className={`max-w-[78vw] cursor-pointer rounded-2xl px-4 py-2.5 text-sm sm:max-w-md ${
                              isMine ? 'ice-bubble-mine' : 'ice-bubble-other'
                            }`}
                          >
                            {effectiveMediaUrl && mediaKind === 'image' && !mediaLoadFailed && (
                              <button
                                type="button"
                                onClick={() => setLightboxImage(effectiveMediaUrl)}
                                className="mb-2 block w-full overflow-hidden rounded-xl focus:outline-none"
                              >
                                <img
                                  key={effectiveMediaUrl}
                                  src={effectiveMediaUrl}
                                  alt={m.mediaName || 'Shared attachment'}
                                  onError={handleMediaLoadError}
                                  className="block max-h-64 min-h-[80px] w-full rounded-xl bg-black/10 object-cover"
                                />
                              </button>
                            )}

                            {effectiveMediaUrl && mediaKind === 'image' && mediaLoadFailed && (
                              <div
                                className={`mb-2 rounded-xl border p-3 text-xs ${
                                  isMine
                                    ? 'border-white/20 bg-black/20 text-[#FFF7EA]'
                                    : 'border-[#924329]/12 bg-[#FFFBF5]/75 text-[#595551] dark:border-[#DED2C7]/12 dark:bg-white/5 dark:text-[#C2C9D0]'
                                }`}
                              >
                                <p className="font-semibold">Image unavailable</p>
                                <p className="mt-0.5 text-[11px] opacity-80">
                                  {mediaErrorReason === 'missing'
                                    ? effectiveMediaUrl.startsWith('/api/media/files/')
                                      ? `${m.mediaName || 'This photo'} expired on an earlier server restart. Please resend it — new uploads now save to cloud storage.`
                                      : `${m.mediaName || 'This photo'} is no longer available on the server.`
                                    : `${m.mediaName || 'Attachment'} could not be loaded right now.`}
                                </p>
                                <div className="mt-2 flex flex-wrap items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={retryFailedMedia}
                                    className="inline-flex items-center gap-1 font-semibold underline"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Retry
                                  </button>
                                  {mediaErrorReason !== 'missing' && m.uploadStatus !== 'uploading' && (
                                    <a
                                      href={effectiveMediaUrl}
                                      download={m.mediaName || 'photo.jpg'}
                                      className="inline-flex items-center gap-1 font-semibold underline"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                      Save
                                    </a>
                                  )}
                                </div>
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'video' && !mediaLoadFailed && (
                              <div className="mb-2 overflow-hidden rounded-xl bg-black">
                                <video
                                  key={effectiveMediaUrl}
                                  src={effectiveMediaUrl}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  onError={handleMediaLoadError}
                                  className="block max-h-64 w-full bg-black"
                                />
                                {m.uploadStatus !== 'uploading' && (
                                  <div className="flex items-center justify-between gap-2 bg-black/80 px-2.5 py-1.5 text-[11px] text-white/85">
                                    <span className="truncate">{m.mediaName || 'Video'}</span>
                                    <div className="flex shrink-0 items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setLightboxVideo({
                                            url: effectiveMediaUrl,
                                            name: m.mediaName,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/15"
                                      >
                                        <Maximize2 className="h-3 w-3" />
                                        Watch
                                      </button>
                                      <a
                                        href={effectiveMediaUrl}
                                        download={m.mediaName || 'video.mp4'}
                                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/15"
                                      >
                                        <Download className="h-3 w-3" />
                                        Save
                                      </a>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'video' && mediaLoadFailed && (
                              <div
                                className={`mb-2 rounded-xl border p-3 text-xs ${
                                  isMine
                                    ? 'border-white/20 bg-black/20 text-[#FFF7EA]'
                                    : 'border-[#924329]/12 bg-[#FFFBF5]/75 text-[#595551] dark:border-[#DED2C7]/12 dark:bg-white/5 dark:text-[#C2C9D0]'
                                }`}
                              >
                                {m.uploadStatus === 'uploading' ? (
                                  <div className="flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    <span className="font-medium">
                                      Uploading &amp; optimizing video for playback…
                                    </span>
                                  </div>
                                ) : !mediaErrorReason ? (
                                  <div className="flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    <span className="font-medium">
                                      Checking video compatibility…
                                    </span>
                                  </div>
                                ) : (
                                  <>
                                    <p className="font-semibold">
                                      {mediaErrorReason === 'missing'
                                        ? 'Video unavailable'
                                        : 'Unable to play video inline'}
                                    </p>
                                    <p className="mt-0.5 text-[11px] opacity-80">
                                      {mediaErrorReason === 'missing'
                                        ? effectiveMediaUrl.startsWith('/api/media/files/')
                                          ? `${m.mediaName || 'This video'} was stored on temporary disk and cleared on restart. Please resend it — new videos now save to cloud storage.`
                                          : `${m.mediaName || 'This video'} is no longer available on the server.`
                                        : `${m.mediaName || 'This video'} uses a format not supported by this browser.`}
                                    </p>
                                    <div className="mt-2 flex flex-wrap items-center gap-3">
                                      <button
                                        type="button"
                                        onClick={retryFailedMedia}
                                        className="inline-flex items-center gap-1 font-semibold underline"
                                      >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Retry
                                      </button>
                                      {mediaErrorReason !== 'missing' && (
                                        <a
                                          href={effectiveMediaUrl}
                                          download={m.mediaName || 'video.mp4'}
                                          className="inline-flex items-center gap-1.5 font-semibold underline"
                                        >
                                          <Download className="h-3.5 w-3.5" />
                                          Download video
                                        </a>
                                      )}
                                    </div>
                                  </>
                                )}
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'audio' && !mediaLoadFailed && (
                              <div
                                className={`mb-1.5 flex min-w-[200px] flex-col gap-1.5 rounded-xl border p-2.5 ${
                                  isMine
                                    ? 'border-white/20 bg-black/20 text-[#FFF7EA]'
                                    : 'border-[#924329]/12 bg-[#FFFBF5]/75 dark:border-[#DED2C7]/12 dark:bg-white/5'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Volume2 className="h-3.5 w-3.5" />
                                    Voice note
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {typeof m.mediaDurationSec === 'number' && m.mediaDurationSec > 0 && (
                                      <span className="tabular-nums opacity-75">
                                        {formatAudioDuration(m.mediaDurationSec)}
                                      </span>
                                    )}
                                    {m.uploadStatus !== 'uploading' && (
                                      <a
                                        href={effectiveMediaUrl}
                                        download={m.mediaName || 'voice-note.webm'}
                                        aria-label="Download voice note"
                                        className="inline-flex items-center rounded p-0.5 opacity-75 hover:opacity-100"
                                      >
                                        <Download className="h-3.5 w-3.5" />
                                      </a>
                                    )}
                                  </div>
                                </div>
                                <audio
                                  key={effectiveMediaUrl}
                                  src={effectiveMediaUrl}
                                  controls
                                  preload="metadata"
                                  onError={handleMediaLoadError}
                                  className="h-9 w-full max-w-[260px]"
                                />
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'audio' && mediaLoadFailed && (
                              <div
                                className={`mb-1.5 rounded-xl border p-3 text-xs ${
                                  isMine
                                    ? 'border-white/20 bg-black/20 text-[#FFF7EA]'
                                    : 'border-[#924329]/12 bg-[#FFFBF5]/75 text-[#595551] dark:border-[#DED2C7]/12 dark:bg-white/5 dark:text-[#C2C9D0]'
                                }`}
                              >
                                <p className="font-semibold">
                                  {mediaErrorReason === 'missing'
                                    ? 'Voice note unavailable'
                                    : 'Unable to play voice note inline'}
                                </p>
                                <p className="mt-0.5 text-[11px] opacity-80">
                                  {mediaErrorReason === 'missing'
                                    ? effectiveMediaUrl.startsWith('/api/media/files/')
                                      ? `${m.mediaName || 'This voice note'} expired on an earlier server restart. Please record again — new voice notes now save to cloud storage.`
                                      : `${m.mediaName || 'This voice note'} is no longer available on the server.`
                                    : `${m.mediaName || 'This audio clip'} uses a format not supported by this browser.`}
                                </p>
                                {m.uploadStatus !== 'uploading' && (
                                  <div className="mt-2 flex flex-wrap items-center gap-3">
                                    <button
                                      type="button"
                                      onClick={retryFailedMedia}
                                      className="inline-flex items-center gap-1 font-semibold underline"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Retry
                                    </button>
                                    {mediaErrorReason !== 'missing' && (
                                      <a
                                        href={effectiveMediaUrl}
                                        download={m.mediaName || 'voice-note.m4a'}
                                        className="inline-flex items-center gap-1.5 font-semibold underline"
                                      >
                                        <Download className="h-3.5 w-3.5" />
                                        Download audio
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'pdf' && (
                              <div
                                className={`mb-2 flex items-center gap-3 rounded-xl border p-3 ${
                                  isMine
                                    ? 'border-white/20 bg-black/20'
                                    : 'border-[#924329]/12 bg-[#FFFBF5]/75 dark:border-[#DED2C7]/12 dark:bg-white/5'
                                }`}
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#C94A5A]/20 text-[#C94A5A] dark:text-[#F6B2BA]">
                                  <FileText className="h-5 w-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold">
                                    {m.mediaName || 'Document.pdf'}
                                  </p>
                                  <p
                                    className={`text-[11px] ${
                                      isMine ? 'text-[#FFF7EA]/75' : 'text-[#595551] dark:text-[#C2C9D0]'
                                    }`}
                                  >
                                    PDF{m.mediaSize ? ` • ${formatFileSize(m.mediaSize)}` : ''}
                                  </p>
                                </div>
                                {m.uploadStatus !== 'uploading' && (
                                  <div className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setLightboxPdf({
                                          url: effectiveMediaUrl,
                                          name: m.mediaName,
                                        })
                                      }
                                      aria-label="Open PDF"
                                      className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                                    >
                                      <ExternalLink className="h-4 w-4" />
                                    </button>
                                    <a
                                      href={effectiveMediaUrl}
                                      download={m.mediaName || 'document.pdf'}
                                      aria-label="Download PDF"
                                      className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                                    >
                                      <Download className="h-4 w-4" />
                                    </a>
                                  </div>
                                )}
                              </div>
                            )}

                            {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}

                            {m.uploadStatus === 'uploading' && (
                              <div className="mt-1.5 space-y-1 text-[11px] opacity-85">
                                <div className="flex items-center gap-1.5">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>
                                    {mediaKind === 'video' ? 'Uploading video' : 'Uploading'}
                                    {m.uploadChunkInfo
                                      ? ` • ${m.uploadChunkInfo}`
                                      : typeof m.uploadProgress === 'number'
                                        ? ` • ${m.uploadProgress}%`
                                        : '...'}
                                  </span>
                                </div>
                                {typeof m.uploadProgress === 'number' && (
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                                    <div
                                      className="h-full rounded-full bg-[#FF997C] transition-all duration-200"
                                      style={{ width: `${Math.max(4, m.uploadProgress)}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            )}

                            {m.uploadStatus === 'failed' && (
                              <div className="mt-2 flex flex-col gap-1.5 rounded-lg border border-[#E47280]/40 bg-[#C94A5A]/25 px-2.5 py-1.5 text-[11px] text-white">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold">Upload failed</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRetryPending(m.id)}
                                    className="inline-flex items-center gap-1 font-semibold underline"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Retry
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDismissPending(m.id)}
                                    className="underline opacity-85"
                                  >
                                    Remove
                                  </button>
                                </div>
                                {m.uploadError && (
                                  <p className="text-[10px] leading-snug opacity-90">{m.uploadError}</p>
                                )}
                              </div>
                            )}

                            <div
                              className={`mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                                isMine ? 'text-[#FFF7EA]/75' : 'text-[#595551] dark:text-[#C2C9D0]'
                              }`}
                            >
                              <span>
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isMine && !m.uploadStatus && (
                                sentWhileBlocked ? (
                                  <span
                                    title="This message was not delivered because this user blocked you"
                                    className="text-[10px] font-medium text-[#F6B2BA]"
                                  >
                                    Not delivered
                                  </span>
                                ) : (
                                  <CheckCheck
                                    aria-label={readByOther ? 'Seen' : 'Sent'}
                                    className={`h-3.5 w-3.5 ${
                                      readByOther ? 'text-[#FF997C]' : 'text-[#FFF7EA]/55'
                                    }`}
                                  />
                                )
                              )}
                            </div>
                          </div>
                          {!isMine && !isPending && (
                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveMessageActionId((prev) => (prev === m.id ? null : m.id))
                                }
                                aria-label="React to message"
                                className="flex h-7 w-7 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/80 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA]"
                              >
                                <Smile className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyTo(m);
                                  setActiveMessageActionId(null);
                                }}
                                aria-label="Reply"
                                className="flex h-7 w-7 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/80 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA]"
                              >
                                <Reply className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Grouped Reactions (1 emoji per user per message) */}
                        {reactionEntries.length > 0 && (
                          <div
                            className={`mt-1 flex flex-wrap gap-1 ${
                              isMine ? 'justify-end' : 'justify-start'
                            }`}
                          >
                            {reactionEntries.map(([emoji, uids]) => {
                              const reactedByMe = Boolean(firebaseUser && uids.includes(firebaseUser.uid));
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() =>
                                    void handleToggleReaction(m, emoji as QuickReactionEmoji)
                                  }
                                  className={`inline-flex min-h-[26px] items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs backdrop-blur-md transition ${
                                    reactedByMe
                                      ? 'border-[#38BDF8]/65 bg-[#F6EADF]/85 text-[#0C4A6E] shadow-xs dark:border-[#BFAC9C]/55 dark:bg-[#123A52]/90 dark:text-[#F6EADF]'
                                      : 'border-[#BFAC9C]/35 bg-white/85 text-[#202527] hover:border-[#38BDF8]/70 dark:border-[#DED2C7]/20 dark:bg-[#0C2130]/85 dark:text-[#FFF7EA]'
                                  }`}
                                >
                                  <span>{emoji}</span>
                                  <span className="text-[10px] font-semibold tabular-nums">
                                    {uids.length}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Frosted Reaction & Reply Picker — mounts ONLY when opened and dismisses immediately on pick */}
                        {!isPending && showActions && (
                          <div className="mt-1.5 flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-1 rounded-full border border-[#BFAC9C]/55 bg-[#F4FAFF]/95 px-2.5 py-1 shadow-lg backdrop-blur-xl dark:border-[#DED2C7]/25 dark:bg-[#0B2231]/95">
                            {QUICK_REACTION_EMOJIS.map((emoji) => {
                              const isSelectedEmoji = mySelectedEmoji === emoji;
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => void handleToggleReaction(m, emoji)}
                                  aria-label={`React with ${emoji}`}
                                  aria-pressed={isSelectedEmoji}
                                  className={`flex h-8 w-8 items-center justify-center rounded-full text-sm transition ${
                                    isSelectedEmoji
                                      ? 'border border-[#38BDF8]/70 bg-[#F6EADF] shadow-xs dark:border-[#BFAC9C]/60 dark:bg-[#164159]'
                                      : 'hover:bg-[#F6EADF]/70 dark:hover:bg-white/10'
                                  }`}
                                >
                                  {emoji}
                                </button>
                              );
                            })}
                            <span className="mx-0.5 h-4 w-px bg-[#BFAC9C]/35 dark:bg-white/15" />
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(m);
                                setActiveMessageActionId(null);
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-[#595551] hover:bg-[#F6EADF]/70 hover:text-[#202527] dark:text-[#BFD1E2] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA]"
                            >
                              <Reply className="h-3.5 w-3.5" />
                              Reply
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveMessageActionId(null)}
                              aria-label="Close message actions"
                              className="flex h-7 w-7 items-center justify-center rounded-full text-[#64748B] hover:bg-[#F6EADF]/70 dark:text-[#94A3B8] dark:hover:bg-white/10"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {/* Optional Conversation Starters */}
                {!activeBlockedByMe && (!viewport.keyboardOpen || starters.length > 0) && (
                  <div className="shrink-0 border-t border-[#924329]/10 px-3 pt-1.5 dark:border-[#DED2C7]/10 sm:px-4 sm:pt-2">
                    {starters.length > 0 ? (
                      <div className="flex flex-wrap gap-2 pb-2">
                        {starters.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setComposerText(s)}
                            className="rounded-full border border-[#924329]/25 bg-[#924329]/10 px-3 py-1.5 text-left text-xs text-[#924329] transition hover:bg-[#924329]/18 dark:border-[#FF997C]/35 dark:bg-[#FF997C]/15 dark:text-[#FFD0BC] dark:hover:bg-[#FF997C]/25"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={loadingStarters}
                        onClick={handleLoadStarters}
                        className="inline-flex items-center gap-1.5 pb-1 text-xs font-medium text-[#595551] hover:text-[#924329] dark:text-[#C2C9D0] dark:hover:text-[#FF997C]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {loadingStarters ? 'Thinking of starters...' : 'Suggest conversation starters'}
                      </button>
                    )}
                  </div>
                )}

                {/* Reply Banner */}
                {replyTo && (
                  <div className="flex shrink-0 items-center justify-between bg-[#924329]/10 px-4 py-2 text-xs text-[#595551] dark:bg-white/5 dark:text-[#C2C9D0]">
                    <span className="truncate">
                      Replying to: {replyTo.text || 'Attachment'}
                    </span>
                    <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}

                {/* Staged Media Preview Tray in Chat Box */}
                {stagedAttachments.length > 0 && (
                  <div className="flex shrink-0 flex-wrap gap-2.5 border-t border-[#924329]/12 bg-[#FFFBF5]/60 px-3 py-2.5 dark:border-[#DED2C7]/12 dark:bg-white/[0.03]">
                    {stagedAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="relative flex items-center gap-2.5 rounded-2xl border border-[#924329]/15 bg-white/80 p-1.5 pr-7 dark:border-[#DED2C7]/15 dark:bg-[#1F2A39]/90"
                      >
                        {att.mediaType === 'image' && (
                          <img
                            src={att.previewUrl}
                            alt={att.file.name}
                            className="h-14 w-14 rounded-xl object-cover"
                          />
                        )}
                        {att.mediaType === 'video' && (
                          <div className="relative h-14 w-20 overflow-hidden rounded-xl bg-black">
                            <video
                              src={att.previewUrl}
                              muted
                              playsInline
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute bottom-1 left-1 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                              <Film className="h-3 w-3" />
                            </span>
                          </div>
                        )}
                        {att.mediaType === 'audio' && (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#924329]/15 text-[#924329] dark:bg-[#FF997C]/18 dark:text-[#FF997C]">
                            <Volume2 className="h-5 w-5" />
                          </div>
                        )}
                        {att.mediaType === 'pdf' && (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#C94A5A]/15 text-[#C94A5A] dark:text-[#F6B2BA]">
                            <FileText className="h-5 w-5" />
                          </div>
                        )}
                        <div className="max-w-[140px]">
                          <p className="truncate text-xs font-medium text-[#202527] dark:text-[#FFF7EA]">
                            {att.file.name}
                          </p>
                          <p className="text-[10px] text-[#595551] dark:text-[#C2C9D0]">
                            {att.mediaType.toUpperCase()} • {formatFileSize(att.file.size)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeStagedAttachment(att.id)}
                          aria-label={`Remove ${att.file.name}`}
                          className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Subtle Hint when blocked by the other user */}
                {activeBlockedByOther && !activeBlockedByMe && (
                  <div className="flex shrink-0 items-center gap-2 border-t border-[#E47280]/25 bg-[#C94A5A]/[0.08] px-3 py-1.5 text-[11px] text-[#8A2332] dark:border-[#E47280]/20 dark:bg-[#C94A5A]/12 dark:text-[#F6B2BA] sm:px-4">
                    <ShieldBan className="h-3.5 w-3.5 shrink-0 opacity-85" />
                    <span className="truncate">
                      Hint: You were blocked by {activeConnection.otherUser.displayName}. New messages won&apos;t notify them unless they unblock you.
                    </span>
                  </div>
                )}

                {/* Composer or WhatsApp/Telegram-style Blocked Footer */}
                {activeBlockedByMe ? (
                  <div className="flex w-full shrink-0 flex-col items-center justify-between gap-2 border-t border-[#BFAC9C]/35 bg-white/60 px-4 py-3 text-center backdrop-blur-md dark:border-[#DED2C7]/15 dark:bg-[#1F2A39]/80 sm:flex-row sm:text-left">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#202527] dark:text-[#FFF7EA]">
                        You blocked {activeConnection.otherUser.displayName}
                      </p>
                      <p className="text-[11px] text-[#595551] dark:text-[#C2C9D0]">
                        Incoming messages stay hidden until you unblock this contact.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleUnblockActive()}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full bg-[#924329] px-4 text-xs font-semibold text-[#FFF7EA] transition hover:bg-[#25634F] dark:bg-[#FF997C] dark:text-[#202527] dark:hover:bg-[#FFD0BC]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Unblock
                    </button>
                  </div>
                ) : recordingState === 'recording' ? (
                  <div
                    className={`flex w-full max-w-full shrink-0 items-center justify-between gap-2 border-t border-[#BFAC9C]/30 bg-white/45 px-2 backdrop-blur-md dark:border-[#DED2C7]/15 dark:bg-[#1F2A39]/65 sm:gap-3 sm:px-4 ${
                      viewport.keyboardOpen ? 'py-2' : 'pb-safe pt-2.5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording('cancel')}
                      aria-label="Cancel voice recording"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#BFAC9C]/40 text-[#C94A5A] hover:bg-[#C94A5A]/10 dark:border-[#DED2C7]/20 dark:text-[#E47280] sm:h-11 sm:w-11"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>

                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-full border border-[#C94A5A]/30 bg-[#C94A5A]/10 px-3 py-2 text-xs text-[#202527] dark:text-[#FFF7EA] sm:px-4 sm:py-2.5">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#C94A5A]" />
                        <span className="truncate">Recording voice note</span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-[#A32E3D] dark:text-[#F6B2BA]">
                        {formatAudioDuration(recordingSeconds)} / {formatAudioDuration(MAX_VOICE_NOTE_SECONDS)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => stopVoiceRecording('send')}
                      aria-label="Send voice note"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#D74729] text-white transition hover:bg-[#BD3920] sm:h-11 sm:w-11"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => handleSendMessage(e)}
                    className={`relative flex w-full max-w-full shrink-0 items-center gap-1 border-t border-[#BFAC9C]/30 bg-white/45 px-2 backdrop-blur-md dark:border-[#DED2C7]/15 dark:bg-[#1F2A39]/65 sm:gap-2 sm:px-3 ${
                      viewport.keyboardOpen ? 'py-2' : 'pb-safe pt-2'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,image/heic,image/heif,video/mp4,video/x-m4v,video/webm,video/quicktime,video/3gpp,audio/*,application/pdf,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp,.heic,.heif,.mp4,.m4v,.webm,.mov,.3gp,.mp3,.wav,.ogg,.opus,.m4a,.aac,.pdf"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          stageFiles(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Attach photo, video, audio, or PDF"
                      title="Attach photo, video, audio, or PDF"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/70 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA] sm:h-10 sm:w-10"
                    >
                      <Paperclip className="h-5 w-5" />
                    </button>

                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => setEmojiOpen((v) => !v)}
                        aria-label="Insert emoji"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#595551] hover:bg-[#F6EADF]/70 hover:text-[#202527] dark:text-[#C2C9D0] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA] sm:h-10 sm:w-10"
                      >
                        <Smile className="h-5 w-5" />
                      </button>
                      {emojiOpen && (
                        <div className="ice-chat-shell absolute bottom-12 left-0 z-20 flex max-w-[calc(100vw-2rem)] flex-wrap gap-1 rounded-2xl border p-2 shadow-xl">
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                handleComposerChange(composerText + em);
                                setEmojiOpen(false);
                              }}
                              className="rounded-lg p-1.5 text-lg hover:bg-[#F6EADF]/70 dark:hover:bg-white/10"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <input
                      type="text"
                      value={composerText}
                      onChange={(e) => handleComposerChange(e.target.value)}
                      onPaste={(e) => {
                        const files = e.clipboardData?.files;
                        if (files && files.length > 0) {
                          e.preventDefault();
                          stageFiles(files);
                        }
                      }}
                      placeholder="Write a thoughtful message..."
                      className="min-h-[40px] w-0 min-w-0 flex-1 rounded-full border border-[#BFAC9C]/45 bg-white/80 px-3 text-base text-[#202527] placeholder-[#595551]/70 focus:border-[#38BDF8] focus:outline-none dark:border-[#DED2C7]/20 dark:bg-[#0D2333]/85 dark:text-[#FFF7EA] dark:placeholder-[#C2C9D0]/70 sm:min-h-[44px] sm:px-4 sm:text-sm"
                    />

                    {!composerText.trim() && stagedAttachments.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => void startVoiceRecording()}
                        aria-label="Record voice note"
                        title="Record voice note (up to 30s)"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#BFAC9C]/45 text-[#595551] transition hover:border-[#38BDF8] hover:bg-[#F6EADF]/70 hover:text-[#202527] dark:border-[#DED2C7]/20 dark:text-[#BFD1E2] dark:hover:bg-white/10 dark:hover:text-[#FFF7EA] sm:h-11 sm:w-11"
                      >
                        <Mic className="h-4 w-4" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        aria-label="Send message"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D74729] text-white transition hover:bg-[#BD3920] sm:h-11 sm:w-11"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    )}
                  </form>
                )}
              </>
            )}
          </section>

          {/* Right Collapsible Profile Info Drawer (Responsive on Mobile & Desktop) */}
          {showInfoPanel && activeConnection && (
            <>
              <div
                onClick={() => setShowInfoPanel(false)}
                aria-hidden="true"
                className="fixed inset-0 z-30 bg-black/50 backdrop-blur-xs lg:hidden"
              />
              <aside
                aria-label="Connection details"
                className="fixed inset-y-0 right-0 z-40 flex w-80 max-w-[88vw] flex-col border-l border-[#924329]/15 bg-[#FFFBF5] p-5 shadow-2xl dark:border-[#DED2C7]/15 dark:bg-[#1F2A39] lg:static lg:z-auto lg:w-72 lg:bg-transparent lg:shadow-none dark:lg:bg-transparent"
              >
                <div className="flex items-center justify-end lg:hidden">
                  <button
                    type="button"
                    onClick={() => setShowInfoPanel(false)}
                    aria-label="Close profile info"
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-[#924329]/15 text-[#595551] hover:text-[#202527] dark:border-[#DED2C7]/15 dark:text-[#C2C9D0] dark:hover:text-[#FFF7EA]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex flex-col items-center text-center">
                  <GeneratedAvatar
                    name={activeConnection.otherUser.displayName}
                    avatarUrl={activeConnection.otherUser.avatarUrl}
                    size="lg"
                  />
                  <h3 className="mt-3 font-semibold text-[#202527] dark:text-[#FFF7EA]">
                    {activeConnection.otherUser.displayName}
                  </h3>
                  {(() => {
                    const demoParts: string[] = [];
                    if (
                      typeof activeConnection.otherUser.age === 'number' &&
                      activeConnection.otherUser.age >= 13
                    ) {
                      demoParts.push(`${activeConnection.otherUser.age}`);
                    }
                    if (
                      activeConnection.otherUser.gender &&
                      activeConnection.otherUser.gender !== 'unspecified' &&
                      activeConnection.otherUser.gender !== 'prefer_not_to_say'
                    ) {
                      demoParts.push(GENDER_LABELS[activeConnection.otherUser.gender]);
                    }
                    if (
                      activeConnection.otherUser.roleStatus &&
                      activeConnection.otherUser.roleStatus !== 'unspecified'
                    ) {
                      demoParts.push(ROLE_STATUS_LABELS[activeConnection.otherUser.roleStatus]);
                    }
                    return demoParts.length > 0 ? (
                      <p className="mt-0.5 text-[11px] text-[#595551] dark:text-[#C2C9D0]">
                        {demoParts.join(' · ')}
                      </p>
                    ) : null;
                  })()}
                  {!activeBlockedByMe && !activeBlockedByOther && activeConnection.otherUser.activeToday && (
                    <span className="mt-1 inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-[#7ED4B4]">
                      Active today
                    </span>
                  )}
                </div>

                <div className="mt-5 flex-1 space-y-4 overflow-y-auto text-xs">
                  {activeConnection.matchReason && (
                    <div className="rounded-2xl border border-[#FF997C]/35 bg-[#FF997C]/10 p-3">
                      <h4 className="font-semibold uppercase tracking-wider text-[#A13B22] dark:text-[#FF997C]">
                        Why You Matched
                      </h4>
                      <p className="mt-1 leading-relaxed text-[#202527] dark:text-[#FFF7EA]">
                        {activeConnection.matchReason}
                      </p>
                    </div>
                  )}

                  {(activeConnection.sharedInterests?.length ||
                    activeConnection.otherUser.interests.length > 0) && (
                    <div>
                      <h4 className="font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                        {activeConnection.sharedInterests &&
                        activeConnection.sharedInterests.length > 0
                          ? 'Shared Interests'
                          : 'Interests'}
                      </h4>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {(activeConnection.sharedInterests &&
                        activeConnection.sharedInterests.length > 0
                          ? activeConnection.sharedInterests
                          : activeConnection.otherUser.interests
                        ).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-[#924329]/20 bg-[#924329]/10 px-2.5 py-1 text-[11px] font-medium text-[#924329] dark:border-[#FF997C]/25 dark:bg-[#FF997C]/12 dark:text-[#FFD0BC]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <h4 className="font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                      Goals
                    </h4>
                    <p className="mt-1 leading-relaxed text-[#202527] dark:text-[#FFF7EA]">
                      {activeConnection.otherUser.goalsText}
                    </p>
                  </div>

                  {activeConnection.otherUser.experienceText && (
                    <div>
                      <h4 className="font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                        Experience
                      </h4>
                      <p className="mt-1 leading-relaxed text-[#595551] dark:text-[#BFD1E2]">
                        {activeConnection.otherUser.experienceText}
                      </p>
                    </div>
                  )}

                  {activeConnection.otherUser.profilePrompts &&
                    activeConnection.otherUser.profilePrompts.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="font-semibold uppercase tracking-wider text-[#595551] dark:text-[#C2C9D0]">
                          Icebreakers
                        </h4>
                        {activeConnection.otherUser.profilePrompts.map((prompt) => (
                          <button
                            key={prompt.question}
                            type="button"
                            onClick={() => {
                              setComposerText(
                                `Saw your prompt "${prompt.question}" — ${prompt.answer.slice(0, 60)} `,
                              );
                              setShowInfoPanel(false);
                            }}
                            className="w-full rounded-2xl border border-[#BFAC9C]/35 bg-[#F6EADF]/45 p-2.5 text-left transition hover:border-[#38BDF8]/60 dark:border-[#DED2C7]/15 dark:bg-white/[0.04]"
                          >
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#924329] dark:text-[#FF997C]">
                              {prompt.question}
                            </p>
                            <p className="mt-0.5 text-xs text-[#202527] dark:text-[#FFF7EA]">
                              {prompt.answer}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                </div>

                <div className="mt-4 space-y-2 border-t border-[#BFAC9C]/30 pt-4 dark:border-[#DED2C7]/15">
                  <button
                    type="button"
                    onClick={() => setReportModalOpen(true)}
                    className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-[#924329]/18 text-xs font-medium text-[#595551] hover:text-[#A13B22] dark:border-[#DED2C7]/15 dark:text-[#C2C9D0] dark:hover:text-[#FF997C]"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report User
                  </button>
                  {activeBlockedByMe ? (
                    <button
                      type="button"
                      onClick={() => void handleUnblockActive()}
                      className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-emerald-600/35 bg-emerald-500/10 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:border-[#7ED4B4]/30 dark:text-[#7ED4B4]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Unblock User
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleBlock}
                      className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-[#C94A5A]/30 text-xs font-medium text-[#C94A5A] hover:bg-[#C94A5A]/10 dark:border-[#E47280]/25 dark:text-[#F6B2BA]"
                    >
                      <ShieldBan className="h-3.5 w-3.5" />
                      Block User
                    </button>
                  )}
                </div>
              </aside>
            </>
          )}
        </div>
      </div>

      {/* Report Modal */}
      {reportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040B11]/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleReportSubmit}
            className="glass-panel w-full max-w-md rounded-3xl border border-[#924329]/18 bg-[#FFFEFD]/95 p-6 dark:border-[#DED2C7]/18 dark:bg-[#1F2A39]/95"
          >
            <h3 className="text-lg font-semibold text-[#202527] dark:text-[#FFF7EA]">Report User</h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="mt-4 min-h-[44px] w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 px-3 text-sm text-[#202527] focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-[#151D29] dark:text-[#FFF7EA]"
            >
              <option value="harassment">Harassment</option>
              <option value="spam">Spam</option>
              <option value="inappropriate_content">Inappropriate content</option>
              <option value="impersonation">Impersonation</option>
              <option value="other">Other</option>
            </select>
            <textarea
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Optional details..."
              className="mt-3 w-full rounded-xl border border-[#924329]/15 bg-[#FFFBF5]/85 p-3 text-sm text-[#202527] placeholder-[#595551]/70 focus:border-[#FF997C] focus:outline-none dark:border-[#DED2C7]/15 dark:bg-white/5 dark:text-[#FFF7EA] dark:placeholder-[#C2C9D0]/70"
            />
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="min-h-[42px] flex-1 rounded-full border border-[#924329]/18 text-xs font-medium text-[#595551] dark:border-[#DED2C7]/18 dark:text-[#C2C9D0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[42px] flex-1 rounded-full bg-[#C94A5A] text-xs font-semibold text-white transition hover:bg-[#D95B6B]"
              >
                Submit Report
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            aria-label="Close image preview"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxImage}
            alt="Full size preview"
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
      {/* Video Lightbox */}
      {lightboxVideo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setLightboxVideo(null);
            setLightboxVideoError(false);
          }}
        >
          <button
            type="button"
            onClick={() => {
              setLightboxVideo(null);
              setLightboxVideoError(false);
            }}
            aria-label="Close video player"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
          <div
            className="flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxVideoError ? (
              <div className="rounded-2xl border border-white/15 bg-white/5 p-6 text-center text-sm text-white/90">
                <p className="font-semibold">Unable to play video in browser</p>
                <p className="mt-1 text-xs text-white/65">
                  You can still save the video file directly to your device.
                </p>
              </div>
            ) : (
              <video
                key={lightboxVideo.url}
                src={lightboxVideo.url}
                controls
                autoPlay
                playsInline
                onError={() => {
                  if (
                    lightboxVideo.url.startsWith('/api/media/') &&
                    !lightboxVideo.url.includes('compat=')
                  ) {
                    setLightboxVideo({
                      ...lightboxVideo,
                      url: `${lightboxVideo.url}${lightboxVideo.url.includes('?') ? '&' : '?'}compat=2`,
                    });
                    return;
                  }
                  setLightboxVideoError(true);
                }}
                className="max-h-[80vh] max-w-[92vw] rounded-2xl bg-black"
              />
            )}
            <div className="flex items-center gap-3 text-xs text-white/80">
              {lightboxVideo.name && <span className="truncate max-w-xs">{lightboxVideo.name}</span>}
              <a
                href={lightboxVideo.url}
                download={lightboxVideo.name || 'video.mp4'}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 font-medium text-white hover:bg-white/25"
              >
                <Download className="h-3.5 w-3.5" />
                Save video
              </a>
            </div>
          </div>
        </div>
      )}
      {/* PDF Preview Lightbox */}
      {lightboxPdf && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/90 p-3 backdrop-blur-sm sm:p-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxPdf(null)}
        >
          <div
            className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 pb-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="truncate text-sm font-semibold">
              {lightboxPdf.name || 'Document.pdf'}
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <a
                href={lightboxPdf.url}
                download={lightboxPdf.name || 'document.pdf'}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/25"
              >
                <Download className="h-3.5 w-3.5" />
                Save PDF
              </a>
              <button
                type="button"
                onClick={() => setLightboxPdf(null)}
                aria-label="Close PDF preview"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div
            className="mx-auto min-h-0 w-full max-w-4xl flex-1 overflow-hidden rounded-2xl bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <iframe
              src={lightboxPdf.url}
              title={lightboxPdf.name || 'PDF Document'}
              className="h-full w-full border-0"
            />
          </div>
        </div>
      )}
    </AppShell>
  );
}
