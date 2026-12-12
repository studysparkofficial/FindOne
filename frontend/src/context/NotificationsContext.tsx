import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import {
  fetchConnections,
  fetchNotifications,
  markAllNotificationsRead as apiMarkAllNotificationsRead,
  markNotificationRead as apiMarkNotificationRead,
} from '../services/api';
import { firestore } from '../services/firebase';
import type { AppNotification } from '../types';
import { useAuth } from './AuthContext';

const SOUND_ENABLED_KEY = 'findone_sound_enabled';
const BROWSER_PUSH_KEY = 'findone_browser_push_enabled';

export interface IncomingMessageToast {
  id: string;
  conversationId: string;
  senderName: string;
  previewText: string;
  badgeText?: string;
  tone?: 'new' | 'blocked';
}

interface ConversationPreviewMeta {
  lastMessage: string | null;
  lastMessageAtMs: number;
}

interface NotificationsContextValue {
  unreadByConversation: Record<string, number>;
  conversationPreviews: Record<string, ConversationPreviewMeta>;
  totalUnreadMessages: number;
  incomingRequestsCount: number;
  notifications: AppNotification[];
  unreadNotificationsCount: number;
  markActivityRead: (id: string) => Promise<void>;
  markAllActivityRead: () => Promise<void>;
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  browserPushEnabled: boolean;
  setBrowserPushEnabled: (enabled: boolean) => void;
  browserPushPermission: NotificationPermission | 'unsupported';
  requestBrowserPushPermission: () => Promise<NotificationPermission | 'unsupported'>;
  activeConversationId: string | null;
  setActiveConversationId: (convId: string | null) => void;
  toast: IncomingMessageToast | null;
  notifyToast: (payload: Omit<IncomingMessageToast, 'id'>) => void;
  dismissToast: () => void;
  clearConversationUnread: (convId: string) => void;
  refreshConnectionsCount: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | undefined>(undefined);

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function playNotificationChime(): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.14, 0.055);
    playTone(880, 0.09, 0.2, 0.045);

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 500);
  } catch {
    // Audio playback blocked by browser autoplay policy or unsupported
  }
}

function showBrowserPushNotification(title: string, body: string, tag: string): void {
  try {
    if (
      typeof window === 'undefined' ||
      typeof Notification === 'undefined' ||
      Notification.permission !== 'granted' ||
      !document.hidden
    ) {
      return;
    }
    const n = new Notification(title, {
      body,
      icon: '/favicon.ico',
      tag,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Notification blocked or unsupported
  }
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser, cachedConnections, setCachedConnections } = useAuth();
  const [unreadByConversation, setUnreadByConversation] = useState<Record<string, number>>({});
  const [conversationPreviews, setConversationPreviews] = useState<
    Record<string, ConversationPreviewMeta>
  >({});
  const [incomingRequestsCount, setIncomingRequestsCount] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [toast, setToast] = useState<IncomingMessageToast | null>(null);

  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() =>
    readBoolStorage(SOUND_ENABLED_KEY, true),
  );
  const [browserPushEnabled, setBrowserPushEnabledState] = useState<boolean>(() =>
    readBoolStorage(BROWSER_PUSH_KEY, false),
  );
  const [browserPushPermission, setBrowserPushPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && typeof Notification !== 'undefined'
      ? Notification.permission
      : 'unsupported',
  );

  const soundEnabledRef = useRef(soundEnabled);
  const browserPushEnabledRef = useRef(browserPushEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);
  useEffect(() => {
    browserPushEnabledRef.current = browserPushEnabled;
  }, [browserPushEnabled]);

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundEnabledState(enabled);
    soundEnabledRef.current = enabled;
    try {
      window.localStorage.setItem(SOUND_ENABLED_KEY, String(enabled));
    } catch {
      // Ignore storage quota
    }
    if (enabled) {
      playNotificationChime();
    }
  }, []);

  const setBrowserPushEnabled = useCallback((enabled: boolean) => {
    setBrowserPushEnabledState(enabled);
    browserPushEnabledRef.current = enabled;
    try {
      window.localStorage.setItem(BROWSER_PUSH_KEY, String(enabled));
    } catch {
      // Ignore storage quota
    }
  }, []);

  const requestBrowserPushPermission = useCallback(async (): Promise<
    NotificationPermission | 'unsupported'
  > => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setBrowserPushPermission('unsupported');
      return 'unsupported';
    }
    try {
      const perm = await Notification.requestPermission();
      setBrowserPushPermission(perm);
      if (perm === 'granted') {
        setBrowserPushEnabled(true);
      } else {
        setBrowserPushEnabled(false);
      }
      return perm;
    } catch {
      return browserPushPermission;
    }
  }, [browserPushPermission, setBrowserPushEnabled]);

  const prevUnreadRef = useRef<Record<string, number>>({});
  const prevTimestampRef = useRef<Record<string, number>>({});
  const seenActivityIdsRef = useRef<Set<string>>(new Set());
  const activityInitializedRef = useRef(false);
  const initializedRef = useRef(false);
  const activeConvRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const blockedConvIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const nextBlocked = new Set<string>();
    for (const conn of cachedConnections.accepted) {
      if (conn.blockedByMe && conn.conversationId) {
        nextBlocked.add(conn.conversationId);
      }
    }
    blockedConvIdsRef.current = nextBlocked;
    if (nextBlocked.size > 0) {
      setUnreadByConversation((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of nextBlocked) {
          if (next[id]) {
            next[id] = 0;
            changed = true;
          }
          prevUnreadRef.current[id] = 0;
        }
        return changed ? next : prev;
      });
    }
  }, [cachedConnections.accepted]);

  useEffect(() => {
    activeConvRef.current = activeConversationId;
  }, [activeConversationId]);

  const showToast = useCallback((nextToast: IncomingMessageToast) => {
    setToast(nextToast);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 6500);
  }, []);

  const notifyToast = useCallback(
    (payload: Omit<IncomingMessageToast, 'id'>) => {
      showToast({
        id: `${payload.conversationId}-${Date.now()}`,
        ...payload,
      });
    },
    [showToast],
  );

  const dismissToast = useCallback(() => {
    setToast(null);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
  }, []);

  const clearConversationUnread = useCallback(
    (convId: string) => {
      setUnreadByConversation((prev) => {
        if (!prev[convId]) return prev;
        return { ...prev, [convId]: 0 };
      });
      prevUnreadRef.current[convId] = 0;
      if (firestore && firebaseUser) {
        updateDoc(doc(firestore, 'conversations', convId), {
          [`unreadCounts.${firebaseUser.uid}`]: 0,
        }).catch(() => undefined);
      }
    },
    [firebaseUser],
  );

  const markActivityRead = useCallback(async (id: string) => {
    setNotifications((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isRead: true } : item)),
    );
    try {
      await apiMarkNotificationRead(id);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const markAllActivityRead = useCallback(async () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
    try {
      await apiMarkAllNotificationsRead();
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshConnectionsCount = useCallback(async () => {
    if (!firebaseUser) {
      setIncomingRequestsCount(0);
      setNotifications([]);
      seenActivityIdsRef.current.clear();
      activityInitializedRef.current = false;
      return;
    }
    try {
      const [connData, notifData] = await Promise.all([
        fetchConnections(),
        fetchNotifications().catch(() => null),
      ]);
      setIncomingRequestsCount(connData.incoming.length);
      setCachedConnections(connData);

      if (notifData) {
        if (activityInitializedRef.current) {
          const freshUnread = notifData.filter(
            (n) => !n.isRead && !seenActivityIdsRef.current.has(n.id),
          );
          if (freshUnread.length > 0) {
            if (soundEnabledRef.current) {
              playNotificationChime();
            }
            if (browserPushEnabledRef.current) {
              showBrowserPushNotification(
                freshUnread[0].title,
                freshUnread[0].body,
                `activity-${freshUnread[0].id}`,
              );
            }
          }
        }
        for (const n of notifData) {
          seenActivityIdsRef.current.add(n.id);
        }
        activityInitializedRef.current = true;
        setNotifications(notifData);
      }
    } catch {
      // Ignore transient network errors
    }
  }, [firebaseUser, setCachedConnections]);

  useEffect(() => {
    if (!firebaseUser) {
      setUnreadByConversation({});
      setConversationPreviews({});
      setIncomingRequestsCount(0);
      setNotifications([]);
      seenActivityIdsRef.current.clear();
      activityInitializedRef.current = false;
      setToast(null);
      prevUnreadRef.current = {};
      prevTimestampRef.current = {};
      initializedRef.current = false;
      return;
    }

    void refreshConnectionsCount();
    const interval = window.setInterval(() => {
      void refreshConnectionsCount();
    }, 25000);

    return () => window.clearInterval(interval);
  }, [firebaseUser, refreshConnectionsCount]);

  useEffect(() => {
    if (!firestore || !firebaseUser) return;

    initializedRef.current = false;
    prevUnreadRef.current = {};
    prevTimestampRef.current = {};

    const q = query(
      collection(firestore, 'conversations'),
      where('participantUids', 'array-contains', firebaseUser.uid),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const nextUnread: Record<string, number> = {};
        const nextPreviews: Record<string, ConversationPreviewMeta> = {};

        for (const d of snap.docs) {
          const data = d.data();
          const convId = d.id;
          const blockedMap = (data.blockedBy ?? {}) as Record<string, unknown>;
          const isConvBlockedByMe =
            blockedConvIdsRef.current.has(convId) || Boolean(blockedMap[firebaseUser.uid]);

          if (isConvBlockedByMe) {
            nextUnread[convId] = 0;
            nextPreviews[convId] = {
              lastMessage: null,
              lastMessageAtMs: prevTimestampRef.current[convId] ?? 0,
            };
            prevUnreadRef.current[convId] = 0;
            continue;
          }

          const counts = (data.unreadCounts ?? {}) as Record<string, number>;
          const myUnread = Math.max(0, Number(counts[firebaseUser.uid] ?? 0));
          const tsMs = data.lastMessageAt?.toMillis
            ? data.lastMessageAt.toMillis()
            : d.metadata.hasPendingWrites
              ? Date.now()
              : 0;
          const lastMsg = typeof data.lastMessage === 'string' ? data.lastMessage : null;

          // If user is currently viewing this conversation, clear unread automatically
          if (convId === activeConvRef.current && myUnread > 0) {
            nextUnread[convId] = 0;
            updateDoc(doc(firestore!, 'conversations', convId), {
              [`unreadCounts.${firebaseUser.uid}`]: 0,
            }).catch(() => undefined);
          } else {
            nextUnread[convId] = myUnread;
          }

          nextPreviews[convId] = {
            lastMessage: lastMsg,
            lastMessageAtMs: tsMs,
          };

          const prevUnread = prevUnreadRef.current[convId] ?? 0;
          const prevTs = prevTimestampRef.current[convId] ?? 0;

          if (
            initializedRef.current &&
            convId !== activeConvRef.current &&
            nextUnread[convId] > prevUnread &&
            tsMs >= prevTs
          ) {
            const profiles = (data.participantProfiles ?? {}) as Record<
              string,
              { displayName?: string }
            >;
            const participantUids = Array.isArray(data.participantUids)
              ? (data.participantUids as string[])
              : [];
            const otherUid = participantUids.find((uid) => uid !== firebaseUser.uid);
            const senderName =
              (otherUid && profiles[otherUid]?.displayName) || 'New connection';
            const previewText = lastMsg || 'Sent you a message';

            showToast({
              id: `${convId}-${Date.now()}`,
              conversationId: convId,
              senderName,
              previewText,
            });
            if (soundEnabledRef.current) {
              playNotificationChime();
            }
            if (browserPushEnabledRef.current) {
              showBrowserPushNotification(senderName, previewText, convId);
            }
          }

          prevUnreadRef.current[convId] = nextUnread[convId];
          prevTimestampRef.current[convId] = tsMs;
        }

        initializedRef.current = true;
        setUnreadByConversation(nextUnread);
        setConversationPreviews(nextPreviews);
      },
      (err) => {
        console.warn('[Notifications listener warning]', err.message);
      },
    );

    return () => unsub();
  }, [firebaseUser, showToast]);

  const totalUnreadMessages = useMemo(
    () => Object.values(unreadByConversation).reduce((sum, count) => sum + count, 0),
    [unreadByConversation],
  );

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications],
  );

  // Sync browser tab title like WhatsApp / Telegram
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const baseTitle = 'FindOne — Meaningful Human Connection';
    const totalAlerts = totalUnreadMessages + unreadNotificationsCount;
    document.title = totalAlerts > 0 ? `(${totalAlerts}) ${baseTitle}` : baseTitle;
  }, [totalUnreadMessages, unreadNotificationsCount]);

  return (
    <NotificationsContext.Provider
      value={{
        unreadByConversation,
        conversationPreviews,
        totalUnreadMessages,
        incomingRequestsCount,
        notifications,
        unreadNotificationsCount,
        markActivityRead,
        markAllActivityRead,
        soundEnabled,
        setSoundEnabled,
        browserPushEnabled,
        setBrowserPushEnabled,
        browserPushPermission,
        requestBrowserPushPermission,
        activeConversationId,
        setActiveConversationId,
        toast,
        notifyToast,
        dismissToast,
        clearConversationUnread,
        refreshConnectionsCount,
      }}
    >
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationsProvider');
  return ctx;
}
