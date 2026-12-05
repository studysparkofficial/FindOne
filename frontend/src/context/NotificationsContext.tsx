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
import { fetchConnections } from '../services/api';
import { firestore } from '../services/firebase';
import { useAuth } from './AuthContext';

export interface IncomingMessageToast {
  id: string;
  conversationId: string;
  senderName: string;
  previewText: string;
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
  activeConversationId: string | null;
  setActiveConversationId: (convId: string | null) => void;
  toast: IncomingMessageToast | null;
  dismissToast: () => void;
  clearConversationUnread: (convId: string) => void;
  refreshConnectionsCount: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | undefined>(undefined);

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { firebaseUser, setCachedConnections } = useAuth();
  const [unreadByConversation, setUnreadByConversation] = useState<Record<string, number>>({});
  const [conversationPreviews, setConversationPreviews] = useState<
    Record<string, ConversationPreviewMeta>
  >({});
  const [incomingRequestsCount, setIncomingRequestsCount] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [toast, setToast] = useState<IncomingMessageToast | null>(null);

  const prevUnreadRef = useRef<Record<string, number>>({});
  const prevTimestampRef = useRef<Record<string, number>>({});
  const initializedRef = useRef(false);
  const activeConvRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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

  const refreshConnectionsCount = useCallback(async () => {
    if (!firebaseUser) {
      setIncomingRequestsCount(0);
      return;
    }
    try {
      const data = await fetchConnections();
      setIncomingRequestsCount(data.incoming.length);
      setCachedConnections(data);
    } catch {
      // Ignore transient network errors
    }
  }, [firebaseUser, setCachedConnections]);

  useEffect(() => {
    if (!firebaseUser) {
      setUnreadByConversation({});
      setConversationPreviews({});
      setIncomingRequestsCount(0);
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
          const counts = (data.unreadCounts ?? {}) as Record<string, number>;
          const myUnread = Math.max(0, Number(counts[firebaseUser.uid] ?? 0));
          const tsMs = data.lastMessageAt?.toMillis ? data.lastMessageAt.toMillis() : 0;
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
            showToast({
              id: `${convId}-${Date.now()}`,
              conversationId: convId,
              senderName,
              previewText: lastMsg || 'Sent you a message',
            });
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

  // Sync browser tab title like WhatsApp / Telegram
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const baseTitle = 'FindOne — AI-Powered Human Connection';
    document.title = totalUnreadMessages > 0 ? `(${totalUnreadMessages}) ${baseTitle}` : baseTitle;
  }, [totalUnreadMessages]);

  return (
    <NotificationsContext.Provider
      value={{
        unreadByConversation,
        conversationPreviews,
        totalUnreadMessages,
        incomingRequestsCount,
        activeConversationId,
        setActiveConversationId,
        toast,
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
