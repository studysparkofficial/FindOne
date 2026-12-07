import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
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
  MessageCircle,
  Mic,
  Paperclip,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldBan,
  Smile,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { loadLocalJson, saveLocalJson, useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import {
  blockUserAccount,
  fetchConnections,
  fetchConversationStarters,
  notifyConversationMessageSent,
  reportUserAccount,
  toggleMessageReaction,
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
  type QuickReactionEmoji,
} from '../types';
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
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  pdf: 'application/pdf',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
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
}

function classifyMediaFile(
  file: File,
): { mediaType: ChatMediaType; contentType: string } | { error: string } {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const rawType = (file.type || EXT_TO_MIME[ext] || '').split(';')[0].trim().toLowerCase();
  const contentType =
    rawType === 'video/webm' && file.name.toLowerCase().includes('voice')
      ? 'audio/webm'
      : rawType === 'video/x-m4v'
        ? 'video/mp4'
        : rawType;

  let mediaType: ChatMediaType | null = null;
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(contentType)) {
    mediaType = 'image';
  } else if (['video/mp4', 'video/webm', 'video/quicktime'].includes(contentType)) {
    mediaType = 'video';
  } else if (
    ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav'].includes(contentType)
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
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/api\//i.test(trimmed)) {
    return trimmed.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, '');
  }
  if (!/^(https?:\/\/|\/|blob:)/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function inferMediaType(message: ChatMessage): ChatMediaType | null {
  if (message.mediaType) return message.mediaType;
  const mime = (message.mediaMimeType || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  const url = (message.mediaUrl || message.imageUrl || '').toLowerCase();
  if (!url) return null;
  if (/\.(mp3|wav|ogg|m4a)(\?|$)/.test(url)) return 'audio';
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
  } = useNotifications();

  const [connections, setConnections] = useState<ConnectionItem[]>(cachedConnections.accepted);
  const [localActivityAtByConv, setLocalActivityAtByConv] = useState<Record<string, number>>({});
  const selectedConvId = searchParams.get('c');
  const [searchQuery, setSearchQuery] = useState('');
  const [showInfoPanel, setShowInfoPanel] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingEntries, setPendingEntries] = useState<PendingUploadEntry[]>([]);
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const [failedMediaUrls, setFailedMediaUrls] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [lightboxVideo, setLightboxVideo] = useState<{ url: string; name?: string | null } | null>(
    null,
  );
  const [composerText, setComposerText] = useState('');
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
      const typingMap = (data.typing ?? {}) as Record<string, boolean>;
      setOtherTyping(Boolean(typingMap[activeConnection.otherUser.firebaseUid]));

      const counts = (data.unreadCounts ?? {}) as Record<string, number>;
      if ((counts[firebaseUser.uid] ?? 0) > 0) {
        updateDoc(convRef, { [`unreadCounts.${firebaseUser.uid}`]: 0 }).catch(() => undefined);
      }
    });

    const msgsQuery = query(
      collection(firestore, 'conversations', selectedConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100),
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
          readBy: data.readBy ?? [],
          createdAt: ts,
        };
      });
      setMessages(list);
      saveLocalJson(msgCacheKey, list.slice(-60));

      // Mark unread incoming messages as read
      for (const m of list) {
        if (m.senderUid !== firebaseUser.uid && !m.readBy?.includes(firebaseUser.uid)) {
          updateDoc(doc(firestore!, 'conversations', selectedConvId, 'messages', m.id), {
            readBy: arrayUnion(firebaseUser.uid),
          }).catch(() => undefined);
        }
      }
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

  const displayedMessages = useMemo(() => {
    const activePending = pendingEntries
      .filter((p) => p.convId === selectedConvId)
      .map((p) => p.message);
    return [...messages, ...activePending].sort((a, b) => a.createdAt - b.createdAt);
  }, [messages, pendingEntries, selectedConvId]);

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
    if (!firestore || !firebaseUser) return;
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

      await addDoc(collection(firestore, 'conversations', entry.convId, 'messages'), {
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
        readBy: [firebaseUser.uid],
        createdAt: serverTimestamp(),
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

      await updateDoc(doc(firestore, 'conversations', entry.convId), {
        lastMessage: summary,
        lastMessageAt: serverTimestamp(),
        [`unreadCounts.${entry.otherUid}`]: increment(1),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);

      setLocalActivityAtByConv((prev) => ({ ...prev, [entry.convId]: Date.now() }));
      void notifyConversationMessageSent(entry.convId);

      setPendingEntries((prev) => prev.filter((p) => p.message.id !== entry.message.id));
      URL.revokeObjectURL(entry.previewUrl);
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
      !firestore ||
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

    if (attachmentsToSend.length === 0) {
      try {
        await addDoc(collection(firestore, 'conversations', selectedConvId, 'messages'), {
          senderUid: firebaseUser.uid,
          text,
          imageUrl: null,
          mediaUrl: null,
          mediaType: null,
          replyTo: replySnapshot,
          readBy: [firebaseUser.uid],
          createdAt: serverTimestamp(),
        });

        await updateDoc(doc(firestore, 'conversations', selectedConvId), {
          lastMessage: text,
          lastMessageAt: serverTimestamp(),
          [`unreadCounts.${activeConnection.otherUser.firebaseUid}`]: increment(1),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);

        setLocalActivityAtByConv((prev) => ({ ...prev, [selectedConvId]: Date.now() }));
        void notifyConversationMessageSent(selectedConvId);
      } catch (err) {
        setStatusNote(err instanceof Error ? err.message : 'Failed to send message');
      }
      return;
    }

    // Optimistically display media immediately in chat, then upload to Google Cloud Storage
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
    if (!firestore || !firebaseUser || !selectedConvId || !activeConnection) return;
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
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime = candidates.find((m) => MediaRecorder.isTypeSupported(m));
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recordStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      recordChunksRef.current = [];
      recordSecondsRef.current = 0;
      recordStopModeRef.current = 'cancel';
      setRecordingSeconds(0);
      setRecordingState('recording');
      setEmojiOpen(false);

      const convIdSnapshot = selectedConvId;
      const otherUidSnapshot = activeConnection.otherUser.firebaseUid;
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
        const durationSec = Math.max(1, Math.min(MAX_VOICE_NOTE_SECONDS, recordSecondsRef.current || 1));
        const mode = recordStopModeRef.current;
        const chunks = [...recordChunksRef.current];
        recordChunksRef.current = [];
        setRecordingState('idle');
        setRecordingSeconds(0);

        if (mode !== 'send' || chunks.length === 0) {
          return;
        }

        const baseMime = (recorder.mimeType || chosenMime || 'audio/webm')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const normalizedMime = baseMime === 'video/webm' ? 'audio/webm' : baseMime;
        const ext = normalizedMime.includes('mp4')
          ? 'm4a'
          : normalizedMime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const blob = new Blob(chunks, { type: normalizedMime });
        if (blob.size <= 0) return;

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

      recorder.start(250);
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
    setActiveMessageActionId(null);

    const uid = firebaseUser.uid;
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== message.id) return m;
        const nextMap: Record<string, string[]> = { ...(m.reactions ?? {}) };
        const existing = nextMap[emoji] ?? [];
        if (existing.includes(uid)) {
          const filtered = existing.filter((id) => id !== uid);
          if (filtered.length > 0) nextMap[emoji] = filtered;
          else delete nextMap[emoji];
        } else {
          nextMap[emoji] = [...existing, uid];
        }
        return { ...m, reactions: nextMap };
      }),
    );

    try {
      const authoritative = await toggleMessageReaction(selectedConvId, message.id, emoji);
      setMessages((prev) =>
        prev.map((m) => (m.id === message.id ? { ...m, reactions: authoritative } : m)),
      );
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to update reaction.');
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
    if (!activeConnection) return;
    try {
      await blockUserAccount(activeConnection.otherUser.userId);
      const next = connections.filter((c) => c.id !== activeConnection.id);
      setConnections(next);
      setCachedConnections({
        incoming: cachedConnections.incoming,
        outgoing: cachedConnections.outgoing,
        accepted: next,
      });
      setSearchParams({}, { replace: true });
      setShowInfoPanel(false);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to block user right now.');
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
            ? 'fixed inset-x-0 z-20 mx-auto flex w-full max-w-6xl overflow-hidden bg-[#F8F7FC] dark:bg-[#10111A]'
            : 'fixed inset-x-0 bottom-[calc(3.3125rem+max(1rem,env(safe-area-inset-bottom)))] top-[calc(3.5rem+max(0.75rem,env(safe-area-inset-top))+1px)] z-10 mx-auto flex w-full max-w-6xl overflow-hidden md:static md:h-[calc(100dvh-5.5rem)] md:px-6 md:py-4'
        }
      >
        <div className="glass-panel flex min-h-0 w-full max-w-full flex-1 overflow-hidden border-black/10 dark:border-white/10 md:rounded-3xl md:border">
          {/* Left Sidebar: Conversation List */}
          <aside
            className={`${
              selectedConvId ? 'hidden md:flex' : 'flex'
            } min-h-0 min-w-0 w-full flex-col border-r border-black/10 dark:border-white/10 md:w-80`}
          >
            <div className="shrink-0 border-b border-black/10 p-4 dark:border-white/10">
              <h1 className="text-lg font-semibold text-[#10111A] dark:text-[#F4EFFF]">Messages</h1>
              <div className="relative mt-3">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#85869C]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search conversations..."
                  className="min-h-[40px] w-full rounded-xl border border-black/10 bg-black/5 pl-9 pr-3 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {filteredConnections.length === 0 ? (
                <div className="p-6 text-center text-sm text-[#85869C]">
                  No conversations yet. Connect with someone in Discover first.
                </div>
              ) : (
                filteredConnections.map((conn) => {
                  const isSelected = conn.conversationId === selectedConvId;
                  const unread = conn.conversationId
                    ? unreadByConversation[conn.conversationId] ?? 0
                    : 0;
                  const previewMeta = conn.conversationId
                    ? conversationPreviews[conn.conversationId]
                    : undefined;
                  const preview = previewMeta?.lastMessage ?? null;
                  const lastTs = Math.max(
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
                          ? 'bg-[#B9A4FA]/15'
                          : unread > 0
                            ? 'bg-rose-500/[0.06] hover:bg-rose-500/10'
                            : 'hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="relative shrink-0">
                        <GeneratedAvatar
                          name={conn.otherUser.displayName}
                          avatarUrl={conn.otherUser.avatarUrl}
                          size="md"
                        />
                        {unread > 0 && (
                          <span
                            aria-hidden="true"
                            className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-[#F8F7FC] dark:ring-[#10111A]"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                            {conn.otherUser.displayName}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {timeLabel && (
                              <span
                                className={`text-[11px] tabular-nums ${
                                  unread > 0
                                    ? 'font-semibold text-rose-600 dark:text-rose-400'
                                    : 'text-[#5A5B70] dark:text-[#85869C]'
                                }`}
                              >
                                {timeLabel}
                              </span>
                            )}
                            {unread > 0 && (
                              <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                                {unread > 99 ? '99+' : unread}
                              </span>
                            )}
                          </div>
                        </div>
                        <p
                          className={`truncate text-xs ${
                            unread > 0
                              ? 'font-medium text-[#10111A] dark:text-[#F4EFFF]'
                              : 'text-[#85869C]'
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
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                <MessageCircle className="h-10 w-10 text-[#B9A4FA]/60" />
                <p className="mt-3 text-sm text-[#85869C]">
                  Select a conversation to begin messaging.
                </p>
              </div>
            ) : (
              <>
                {/* Chat Header */}
                <div className="flex shrink-0 items-center justify-between border-b border-black/10 px-3 py-2.5 dark:border-white/10 sm:px-4 sm:py-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => selectConversation(null)}
                      aria-label="Back to conversations"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 md:hidden"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <GeneratedAvatar
                      name={activeConnection.otherUser.displayName}
                      avatarUrl={activeConnection.otherUser.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                        {activeConnection.otherUser.displayName}
                      </h2>
                      <p className="text-[11px] text-[#85869C]">
                        {formatLastSeenStatus(otherTyping, otherOnline, otherLastSeenMs)}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowInfoPanel((v) => !v)}
                    aria-label="Toggle profile info"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#85869C] hover:bg-black/5 hover:text-[#10111A] dark:hover:bg-white/10 dark:hover:text-[#F4EFFF]"
                  >
                    <Info className="h-5 w-5" />
                  </button>
                </div>

                {statusNote && (
                  <div className="flex shrink-0 items-center justify-between bg-[#B9A4FA]/15 px-4 py-2 text-xs text-[#5B3FD9] dark:text-[#D5C9FC]">
                    <span>{statusNote}</span>
                    <button type="button" onClick={() => setStatusNote(null)} aria-label="Dismiss notice">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Messages Feed */}
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden p-3 sm:p-4">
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
                    const effectiveMediaUrl = normalizeMediaUrl(m.mediaUrl || m.imageUrl);
                    const mediaKind = inferMediaType(m);
                    const mediaLoadFailed = effectiveMediaUrl
                      ? Boolean(failedMediaUrls[effectiveMediaUrl])
                      : false;
                    const swipeDx = swipeOffsets[m.id] ?? 0;
                    const showActions = activeMessageActionId === m.id;
                    const reactionEntries = Object.entries(m.reactions ?? {}).filter(
                      ([, uids]) => Array.isArray(uids) && uids.length > 0,
                    );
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
                          <div className="mb-1 max-w-xs rounded-xl bg-black/10 px-3 py-1.5 text-[11px] text-[#5A5B70] dark:bg-white/5 dark:text-[#85869C]">
                            Replying to: {m.replyTo.text || 'Attachment'}
                          </div>
                        )}
                        <div
                          style={swipeDx ? { transform: `translateX(${swipeDx}px)` } : undefined}
                          className="flex max-w-full items-end gap-1.5 transition-transform duration-150"
                        >
                          {!isMine && !isPending && (
                            <button
                              type="button"
                              onClick={() => setReplyTo(m)}
                              aria-label="Reply"
                              className={`transition ${
                                showActions ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <Reply className="h-3.5 w-3.5 text-[#85869C]" />
                            </button>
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
                              isMine
                                ? 'bg-[#B9A4FA] text-[#10111A]'
                                : 'bg-black/5 text-[#10111A] dark:bg-white/10 dark:text-[#F4EFFF]'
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
                                  onError={() =>
                                    setFailedMediaUrls((prev) => ({
                                      ...prev,
                                      [effectiveMediaUrl]: true,
                                    }))
                                  }
                                  className="block max-h-64 min-h-[80px] w-full rounded-xl bg-black/10 object-cover"
                                />
                              </button>
                            )}

                            {effectiveMediaUrl && mediaKind === 'image' && mediaLoadFailed && (
                              <div
                                className={`mb-2 rounded-xl border p-3 text-xs ${
                                  isMine
                                    ? 'border-[#10111A]/20 bg-[#10111A]/10 text-[#10111A]'
                                    : 'border-black/10 bg-black/5 text-[#5A5B70] dark:border-white/10 dark:bg-white/5 dark:text-[#85869C]'
                                }`}
                              >
                                <p className="font-semibold">Image unavailable</p>
                                <p className="mt-0.5 text-[11px] opacity-80">
                                  {m.mediaName || 'Attachment'} could not be loaded (the temporary file may have expired or the storage bucket is not active yet).
                                </p>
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
                                  onError={() =>
                                    setFailedMediaUrls((prev) => ({
                                      ...prev,
                                      [effectiveMediaUrl]: true,
                                    }))
                                  }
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
                                    ? 'border-[#10111A]/20 bg-[#10111A]/10 text-[#10111A]'
                                    : 'border-black/10 bg-black/5 text-[#5A5B70] dark:border-white/10 dark:bg-white/5 dark:text-[#85869C]'
                                }`}
                              >
                                <p className="font-semibold">Unable to play video inline</p>
                                <p className="mt-0.5 text-[11px] opacity-80">
                                  {m.mediaName || 'This video'} uses a format not supported by this browser or is no longer available.
                                </p>
                                {m.uploadStatus !== 'uploading' && (
                                  <a
                                    href={effectiveMediaUrl}
                                    download={m.mediaName || 'video.mp4'}
                                    className="mt-2 inline-flex items-center gap-1.5 font-semibold underline"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    Download video
                                  </a>
                                )}
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'audio' && (
                              <div
                                className={`mb-1.5 flex min-w-[210px] flex-col gap-1.5 rounded-xl border p-2.5 ${
                                  isMine
                                    ? 'border-[#10111A]/15 bg-[#10111A]/10'
                                    : 'border-black/10 bg-black/5 dark:border-white/10 dark:bg-white/5'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Volume2 className="h-3.5 w-3.5" />
                                    Voice note
                                  </span>
                                  {typeof m.mediaDurationSec === 'number' && m.mediaDurationSec > 0 && (
                                    <span className="tabular-nums opacity-75">
                                      {formatAudioDuration(m.mediaDurationSec)}
                                    </span>
                                  )}
                                </div>
                                <audio
                                  src={effectiveMediaUrl}
                                  controls
                                  preload="metadata"
                                  className="h-9 w-full max-w-[260px]"
                                />
                              </div>
                            )}

                            {effectiveMediaUrl && mediaKind === 'pdf' && (
                              <div
                                className={`mb-2 flex items-center gap-3 rounded-xl border p-3 ${
                                  isMine
                                    ? 'border-[#10111A]/15 bg-[#10111A]/10'
                                    : 'border-black/10 bg-black/5 dark:border-white/10 dark:bg-white/5'
                                }`}
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-500/20 text-rose-600 dark:text-rose-300">
                                  <FileText className="h-5 w-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold">
                                    {m.mediaName || 'Document.pdf'}
                                  </p>
                                  <p
                                    className={`text-[11px] ${
                                      isMine ? 'text-[#10111A]/70' : 'text-[#5A5B70] dark:text-[#85869C]'
                                    }`}
                                  >
                                    PDF{m.mediaSize ? ` • ${formatFileSize(m.mediaSize)}` : ''}
                                  </p>
                                </div>
                                {m.uploadStatus !== 'uploading' && (
                                  <div className="flex shrink-0 items-center gap-1">
                                    <a
                                      href={effectiveMediaUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label="Open PDF"
                                      className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                                    >
                                      <ExternalLink className="h-4 w-4" />
                                    </a>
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
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/20">
                                    <div
                                      className="h-full rounded-full bg-[#10111A] transition-all duration-200 dark:bg-[#10111A]"
                                      style={{ width: `${Math.max(4, m.uploadProgress)}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            )}

                            {m.uploadStatus === 'failed' && (
                              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-900 dark:text-rose-200">
                                <span>Upload failed</span>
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
                                  className="underline opacity-80"
                                >
                                  Remove
                                </button>
                              </div>
                            )}

                            <div
                              className={`mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                                isMine ? 'text-[#10111A]/65' : 'text-[#5A5B70] dark:text-[#85869C]'
                              }`}
                            >
                              <span>
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isMine && !m.uploadStatus && (
                                <CheckCheck
                                  aria-label={readByOther ? 'Seen' : 'Sent'}
                                  className={`h-3.5 w-3.5 ${
                                    readByOther ? 'text-[#0B57D0]' : 'text-[#10111A]/45'
                                  }`}
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Grouped Reactions */}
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
                                  className={`inline-flex min-h-[26px] items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition ${
                                    reactedByMe
                                      ? 'border-[#7C5DFA]/50 bg-[#B9A4FA]/25 text-[#4B2ED5] dark:border-[#B9A4FA]/60 dark:bg-[#B9A4FA]/20 dark:text-[#F4EFFF]'
                                      : 'border-black/10 bg-white/75 text-[#10111A] hover:border-[#7C5DFA]/40 dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]'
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

                        {/* Tap / Hover Quick Action Bar (Reply + Quick Reactions) */}
                        {!isPending && (
                          <div
                            className={`mt-1 flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-1 rounded-full border border-black/10 bg-white/90 px-2 py-1 shadow-sm transition dark:border-white/10 dark:bg-[#171928]/95 ${
                              showActions
                                ? 'pointer-events-auto opacity-100'
                                : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100'
                            }`}
                          >
                            {QUICK_REACTION_EMOJIS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                onClick={() => void handleToggleReaction(m, emoji)}
                                aria-label={`React with ${emoji}`}
                                className="flex h-7 w-7 items-center justify-center rounded-full text-sm transition hover:bg-black/5 dark:hover:bg-white/10"
                              >
                                {emoji}
                              </button>
                            ))}
                            <span className="mx-0.5 h-4 w-px bg-black/10 dark:bg-white/10" />
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(m);
                                setActiveMessageActionId(null);
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11px] font-medium text-[#5A5B70] hover:bg-black/5 hover:text-[#10111A] dark:text-[#C7C8DC] dark:hover:bg-white/10 dark:hover:text-[#F4EFFF]"
                            >
                              <Reply className="h-3 w-3" />
                              Reply
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {/* Optional AI Conversation Starters */}
                {(!viewport.keyboardOpen || starters.length > 0) && (
                  <div className="shrink-0 border-t border-black/5 px-3 pt-1.5 dark:border-white/5 sm:px-4 sm:pt-2">
                    {starters.length > 0 ? (
                      <div className="flex flex-wrap gap-2 pb-2">
                        {starters.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setComposerText(s)}
                            className="rounded-full border border-[#B9A4FA]/30 bg-[#B9A4FA]/10 px-3 py-1.5 text-left text-xs text-[#7C5DFA] transition hover:bg-[#B9A4FA]/20 dark:text-[#D5C9FC]"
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
                        className="inline-flex items-center gap-1.5 pb-1 text-xs font-medium text-[#85869C] hover:text-[#B9A4FA]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {loadingStarters ? 'Thinking of starters...' : 'Suggest conversation starters'}
                      </button>
                    )}
                  </div>
                )}

                {/* Reply Banner */}
                {replyTo && (
                  <div className="flex shrink-0 items-center justify-between bg-black/5 px-4 py-2 text-xs text-[#5A5B70] dark:bg-white/5 dark:text-[#85869C]">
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
                  <div className="flex shrink-0 flex-wrap gap-2.5 border-t border-black/10 bg-black/[0.03] px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
                    {stagedAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="relative flex items-center gap-2.5 rounded-2xl border border-black/10 bg-white/70 p-1.5 pr-7 dark:border-white/15 dark:bg-[#161826]/90"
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
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#B9A4FA]/20 text-[#5B3FD9] dark:text-[#D5C9FC]">
                            <Volume2 className="h-5 w-5" />
                          </div>
                        )}
                        {att.mediaType === 'pdf' && (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-500 dark:text-rose-300">
                            <FileText className="h-5 w-5" />
                          </div>
                        )}
                        <div className="max-w-[140px]">
                          <p className="truncate text-xs font-medium text-[#10111A] dark:text-[#F4EFFF]">
                            {att.file.name}
                          </p>
                          <p className="text-[10px] text-[#5A5B70] dark:text-[#85869C]">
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

                {/* Composer */}
                {recordingState === 'recording' ? (
                  <div
                    className={`flex w-full max-w-full shrink-0 items-center justify-between gap-2 border-t border-black/10 px-2 dark:border-white/10 sm:gap-3 sm:px-4 ${
                      viewport.keyboardOpen ? 'py-2' : 'pb-safe pt-2.5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording('cancel')}
                      aria-label="Cancel voice recording"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-black/10 text-rose-600 hover:bg-rose-500/10 dark:border-white/10 dark:text-rose-300 sm:h-11 sm:w-11"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>

                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-[#10111A] dark:text-[#F4EFFF] sm:px-4 sm:py-2.5">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rose-500" />
                        <span className="truncate">Recording voice note</span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                        {formatAudioDuration(recordingSeconds)} / {formatAudioDuration(MAX_VOICE_NOTE_SECONDS)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => stopVoiceRecording('send')}
                      aria-label="Send voice note"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#B9A4FA] text-[#10111A] transition hover:bg-[#D5C9FC] sm:h-11 sm:w-11"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => handleSendMessage(e)}
                    className={`relative flex w-full max-w-full shrink-0 items-center gap-1 border-t border-black/10 px-2 dark:border-white/10 sm:gap-2 sm:px-3 ${
                      viewport.keyboardOpen ? 'py-2' : 'pb-safe pt-2'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/x-m4v,video/webm,video/quicktime,audio/*,application/pdf,.jpg,.jpeg,.png,.webp,.gif,.mp4,.m4v,.webm,.mov,.mp3,.wav,.ogg,.m4a,.pdf"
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
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#5A5B70] hover:bg-black/5 hover:text-[#10111A] dark:text-[#85869C] dark:hover:bg-white/10 dark:hover:text-[#F4EFFF] sm:h-10 sm:w-10"
                    >
                      <Paperclip className="h-5 w-5" />
                    </button>

                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => setEmojiOpen((v) => !v)}
                        aria-label="Insert emoji"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#5A5B70] hover:bg-black/5 hover:text-[#10111A] dark:text-[#85869C] dark:hover:bg-white/10 dark:hover:text-[#F4EFFF] sm:h-10 sm:w-10"
                      >
                        <Smile className="h-5 w-5" />
                      </button>
                      {emojiOpen && (
                        <div className="glass-panel absolute bottom-12 left-0 z-20 flex max-w-[calc(100vw-2rem)] flex-wrap gap-1 rounded-2xl border border-black/10 p-2 shadow-xl dark:border-white/10">
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                handleComposerChange(composerText + em);
                                setEmojiOpen(false);
                              }}
                              className="rounded-lg p-1.5 text-lg hover:bg-black/5 dark:hover:bg-white/10"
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
                      className="min-h-[40px] w-0 min-w-0 flex-1 rounded-full border border-black/10 bg-black/5 px-3 text-base text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF] sm:min-h-[44px] sm:px-4 sm:text-sm"
                    />

                    {!composerText.trim() && stagedAttachments.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => void startVoiceRecording()}
                        aria-label="Record voice note"
                        title="Record voice note (up to 30s)"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-black/10 text-[#5A5B70] transition hover:border-[#7C5DFA]/40 hover:bg-[#B9A4FA]/15 hover:text-[#10111A] dark:border-white/10 dark:text-[#C7C8DC] dark:hover:text-[#F4EFFF] sm:h-11 sm:w-11"
                      >
                        <Mic className="h-4 w-4" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        aria-label="Send message"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#B9A4FA] text-[#10111A] transition hover:bg-[#D5C9FC] sm:h-11 sm:w-11"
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
                className="fixed inset-y-0 right-0 z-40 flex w-80 max-w-[88vw] flex-col border-l border-black/10 bg-[#F8F7FC] p-5 shadow-2xl dark:border-white/10 dark:bg-[#131524] lg:static lg:z-auto lg:w-72 lg:bg-transparent lg:shadow-none dark:lg:bg-transparent"
              >
                <div className="flex items-center justify-end lg:hidden">
                  <button
                    type="button"
                    onClick={() => setShowInfoPanel(false)}
                    aria-label="Close profile info"
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-black/10 text-[#5A5B70] hover:text-[#10111A] dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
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
                  <h3 className="mt-3 font-semibold text-[#10111A] dark:text-[#F4EFFF]">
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
                      <p className="mt-0.5 text-[11px] text-[#5A5B70] dark:text-[#85869C]">
                        {demoParts.join(' · ')}
                      </p>
                    ) : null;
                  })()}
                  {activeConnection.otherUser.activeToday && (
                    <span className="mt-1 inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Active today
                    </span>
                  )}
                </div>

                <div className="mt-5 flex-1 space-y-4 overflow-y-auto text-xs">
                  {activeConnection.matchReason && (
                    <div className="rounded-2xl border border-[#B9A4FA]/30 bg-[#B9A4FA]/10 p-3">
                      <h4 className="font-semibold uppercase tracking-wider text-[#5B3FD9] dark:text-[#D5C9FC]">
                        Why You Matched
                      </h4>
                      <p className="mt-1 leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                        {activeConnection.matchReason}
                      </p>
                    </div>
                  )}

                  {(activeConnection.sharedInterests?.length ||
                    activeConnection.otherUser.interests.length > 0) && (
                    <div>
                      <h4 className="font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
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
                            className="rounded-full border border-[#7C5DFA]/25 bg-[#B9A4FA]/10 px-2.5 py-1 text-[11px] font-medium text-[#5B3FD9] dark:text-[#D5C9FC]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <h4 className="font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                      Goals
                    </h4>
                    <p className="mt-1 leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                      {activeConnection.otherUser.goalsText}
                    </p>
                  </div>

                  {activeConnection.otherUser.experienceText && (
                    <div>
                      <h4 className="font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
                        Experience
                      </h4>
                      <p className="mt-1 leading-relaxed text-[#5A5B70] dark:text-[#C7C8DC]">
                        {activeConnection.otherUser.experienceText}
                      </p>
                    </div>
                  )}

                  {activeConnection.otherUser.profilePrompts &&
                    activeConnection.otherUser.profilePrompts.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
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
                            className="w-full rounded-2xl border border-black/10 bg-black/[0.03] p-2.5 text-left transition hover:border-[#7C5DFA]/40 dark:border-white/10 dark:bg-white/[0.03]"
                          >
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B3FD9] dark:text-[#B9A4FA]">
                              {prompt.question}
                            </p>
                            <p className="mt-0.5 text-xs text-[#10111A] dark:text-[#F4EFFF]">
                              {prompt.answer}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                </div>

                <div className="mt-4 space-y-2 border-t border-black/10 pt-4 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => setReportModalOpen(true)}
                    className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-black/15 text-xs font-medium text-[#5A5B70] hover:text-amber-700 dark:border-white/10 dark:text-[#85869C] dark:hover:text-amber-300"
                  >
                    <Flag className="h-3.5 w-3.5" />
                    Report User
                  </button>
                  <button
                    type="button"
                    onClick={handleBlock}
                    className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-rose-500/30 text-xs font-medium text-rose-700 hover:bg-rose-500/10 dark:border-rose-400/20 dark:text-rose-300"
                  >
                    <ShieldBan className="h-3.5 w-3.5" />
                    Block User
                  </button>
                </div>
              </aside>
            </>
          )}
        </div>
      </div>

      {/* Report Modal */}
      {reportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleReportSubmit}
            className="glass-panel w-full max-w-md rounded-3xl border border-black/10 bg-white/95 p-6 dark:border-white/10 dark:bg-[#171928]/95"
          >
            <h3 className="text-lg font-semibold text-[#10111A] dark:text-[#F4EFFF]">Report User</h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="mt-4 min-h-[44px] w-full rounded-xl border border-black/10 bg-black/5 px-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-[#10111A] dark:text-[#F4EFFF]"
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
              className="mt-3 w-full rounded-xl border border-black/10 bg-black/5 p-3 text-sm text-[#10111A] dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
            />
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="min-h-[42px] flex-1 rounded-full border border-black/15 text-xs font-medium text-[#5A5B70] dark:border-white/10 dark:text-[#85869C]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[42px] flex-1 rounded-full bg-rose-400 text-xs font-semibold text-[#10111A]"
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
          onClick={() => setLightboxVideo(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxVideo(null)}
            aria-label="Close video player"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
          <div
            className="flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <video
              key={lightboxVideo.url}
              src={lightboxVideo.url}
              controls
              autoPlay
              playsInline
              className="max-h-[80vh] max-w-[92vw] rounded-2xl bg-black"
            />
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
    </AppShell>
  );
}
