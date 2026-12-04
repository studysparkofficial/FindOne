import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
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
  Flag,
  Image as ImageIcon,
  Info,
  MessageCircle,
  Reply,
  Search,
  Send,
  ShieldBan,
  Smile,
  Sparkles,
  X,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { useAuth } from '../context/AuthContext';
import {
  blockUserAccount,
  fetchConnections,
  fetchConversationStarters,
  reportUserAccount,
  uploadImageWithPresignedUrl,
} from '../services/api';
import { firestore } from '../services/firebase';
import type { ChatMessage, ConnectionItem } from '../types';
import { compressImageBlob } from '../utils/imageCompression';

const QUICK_EMOJIS = ['✨', '🚀', '💡', '🙌', '😊', '🔥', '🌱', '💬'];

export function MessagesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { firebaseUser, profile } = useAuth();

  const [connections, setConnections] = useState<ConnectionItem[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(searchParams.get('c'));
  const [searchQuery, setSearchQuery] = useState('');
  const [showInfoPanel, setShowInfoPanel] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [starters, setStarters] = useState<string[]>([]);
  const [loadingStarters, setLoadingStarters] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);
  const [otherOnline, setOtherOnline] = useState(false);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});

  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'spam' | 'harassment' | 'inappropriate_content' | 'impersonation' | 'other'>('harassment');
  const [reportDetails, setReportDetails] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  // Load accepted connections
  useEffect(() => {
    fetchConnections()
      .then((data) => {
        setConnections(data.accepted);
        if (!selectedConvId && data.accepted.length > 0 && window.innerWidth >= 768) {
          const firstConv = data.accepted[0].conversationId;
          if (firstConv) setSelectedConvId(firstConv);
        }
      })
      .catch(() => undefined);
  }, [selectedConvId]);

  const activeConnection = useMemo(
    () => connections.find((c) => c.conversationId === selectedConvId) ?? null,
    [connections, selectedConvId],
  );

  const filteredConnections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter(
      (c) =>
        c.otherUser.displayName.toLowerCase().includes(q) ||
        c.otherUser.goalsText.toLowerCase().includes(q),
    );
  }, [connections, searchQuery]);

  // Update own online presence if allowed
  useEffect(() => {
    if (!firestore || !firebaseUser) return;
    const ref = doc(firestore, 'presence', firebaseUser.uid);
    const visible = profile?.showOnlineStatus ?? true;
    setDoc(ref, { online: true, visible, updatedAt: serverTimestamp() }, { merge: true }).catch(
      () => undefined,
    );
    return () => {
      setDoc(ref, { online: false, visible, updatedAt: serverTimestamp() }, { merge: true }).catch(
        () => undefined,
      );
    };
  }, [firebaseUser, profile?.showOnlineStatus]);

  // Listen to active conversation metadata (typing, unread) & messages
  useEffect(() => {
    if (!firestore || !firebaseUser || !selectedConvId || !activeConnection) {
      setMessages([]);
      return;
    }

    const convRef = doc(firestore, 'conversations', selectedConvId);
    const unsubConv = onSnapshot(convRef, (snap) => {
      const data = snap.data();
      if (!data) return;
      const typingMap = (data.typing ?? {}) as Record<string, boolean>;
      setOtherTyping(Boolean(typingMap[activeConnection.otherUser.firebaseUid]));

      const counts = (data.unreadCounts ?? {}) as Record<string, number>;
      setUnreadCounts((prev) => ({ ...prev, [selectedConvId]: counts[firebaseUser.uid] ?? 0 }));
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
          replyTo: data.replyTo ?? null,
          readBy: data.readBy ?? [],
          createdAt: ts,
        };
      });
      setMessages(list);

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
        setOtherOnline(Boolean(d?.visible && d?.online));
      },
      () => setOtherOnline(false),
    );

    return () => {
      unsubConv();
      unsubMsgs();
      unsubPresence();
    };
  }, [activeConnection, firebaseUser, selectedConvId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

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

  const handleSendMessage = async (e?: React.FormEvent, overrideImageUrl?: string) => {
    e?.preventDefault();
    const text = composerText.trim();
    if ((!text && !overrideImageUrl) || !firestore || !firebaseUser || !selectedConvId || !activeConnection) {
      return;
    }

    setComposerText('');
    setTypingState(false);
    const replySnapshot = replyTo
      ? { id: replyTo.id, text: replyTo.text.slice(0, 120), senderUid: replyTo.senderUid }
      : null;
    setReplyTo(null);

    await addDoc(collection(firestore, 'conversations', selectedConvId, 'messages'), {
      senderUid: firebaseUser.uid,
      text: text || (overrideImageUrl ? 'Shared an image' : ''),
      imageUrl: overrideImageUrl ?? null,
      replyTo: replySnapshot,
      readBy: [firebaseUser.uid],
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(firestore, 'conversations', selectedConvId), {
      lastMessage: text || 'Shared an image',
      lastMessageAt: serverTimestamp(),
      [`unreadCounts.${activeConnection.otherUser.firebaseUid}`]:
        (unreadCounts[selectedConvId] ?? 0) + 1,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
  };

  const handleImageUpload = async (file: File) => {
    setUploadingImage(true);
    try {
      const { blob } = await compressImageBlob(file, { maxDimension: 1280, quality: 0.82 });
      const publicUrl = await uploadImageWithPresignedUrl('chat', blob);
      await handleSendMessage(undefined, publicUrl);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setUploadingImage(false);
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
    await blockUserAccount(activeConnection.otherUser.userId);
    setConnections((prev) => prev.filter((c) => c.id !== activeConnection.id));
    setSelectedConvId(null);
    setShowInfoPanel(false);
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConnection) return;
    await reportUserAccount(activeConnection.otherUser.userId, reportReason, reportDetails);
    setReportModalOpen(false);
    setReportDetails('');
    setStatusNote('Report submitted. Thank you for keeping FindOne safe.');
  };

  const selectConversation = (convId: string | null) => {
    setSelectedConvId(convId);
    setStarters([]);
    if (convId) {
      setSearchParams({ c: convId });
    } else {
      setSearchParams({});
    }
  };

  return (
    <AppShell>
      <div className="mx-auto flex h-[calc(100vh-4.5rem)] max-w-6xl overflow-hidden md:px-6 md:py-4">
        <div className="glass-panel flex w-full overflow-hidden border-black/10 dark:border-white/10 md:rounded-3xl md:border">
          {/* Left Sidebar: Conversation List */}
          <aside
            className={`${
              selectedConvId ? 'hidden md:flex' : 'flex'
            } w-full flex-col border-r border-black/10 dark:border-white/10 md:w-80`}
          >
            <div className="border-b border-black/10 p-4 dark:border-white/10">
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
                  const unread = conn.conversationId ? unreadCounts[conn.conversationId] ?? 0 : 0;
                  return (
                    <button
                      key={conn.id}
                      type="button"
                      onClick={() => selectConversation(conn.conversationId)}
                      className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl p-3 text-left transition ${
                        isSelected
                          ? 'bg-[#B9A4FA]/15'
                          : 'hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <GeneratedAvatar
                        name={conn.otherUser.displayName}
                        avatarUrl={conn.otherUser.avatarUrl}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="truncate text-sm font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                            {conn.otherUser.displayName}
                          </span>
                          {unread > 0 && (
                            <span className="ml-2 rounded-full bg-[#B9A4FA] px-2 py-0.5 text-[10px] font-bold text-[#10111A]">
                              {unread}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-[#85869C]">{conn.otherUser.goalsText}</p>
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
            } flex-1 flex-col`}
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
                <div className="flex items-center justify-between border-b border-black/10 px-4 py-3 dark:border-white/10">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => selectConversation(null)}
                      aria-label="Back to conversations"
                      className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/10 md:hidden"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <GeneratedAvatar
                      name={activeConnection.otherUser.displayName}
                      avatarUrl={activeConnection.otherUser.avatarUrl}
                      size="sm"
                    />
                    <div>
                      <h2 className="text-sm font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                        {activeConnection.otherUser.displayName}
                      </h2>
                      <p className="text-[11px] text-[#85869C]">
                        {otherTyping ? 'Typing...' : otherOnline ? 'Online' : 'Offline'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowInfoPanel((v) => !v)}
                    aria-label="Toggle profile info"
                    className="flex h-10 w-10 items-center justify-center rounded-full text-[#85869C] hover:bg-white/10 hover:text-[#F4EFFF]"
                  >
                    <Info className="h-5 w-5" />
                  </button>
                </div>

                {statusNote && (
                  <div className="flex items-center justify-between bg-[#B9A4FA]/15 px-4 py-2 text-xs text-[#D5C9FC]">
                    <span>{statusNote}</span>
                    <button type="button" onClick={() => setStatusNote(null)}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Messages Feed */}
                <div className="flex-1 space-y-3 overflow-y-auto p-4">
                  {!firestore && (
                    <div className="rounded-2xl border border-amber-400/20 bg-amber-500/10 p-4 text-xs text-amber-200">
                      Real-time messaging requires Firebase Firestore configuration in{' '}
                      <code>frontend/.env</code>.
                    </div>
                  )}

                  {messages.map((m) => {
                    const isMine = m.senderUid === firebaseUser?.uid;
                    const readByOther =
                      isMine &&
                      m.readBy?.includes(activeConnection.otherUser.firebaseUid);
                    return (
                      <div
                        key={m.id}
                        className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        {m.replyTo && (
                          <div className="mb-1 max-w-xs rounded-xl bg-black/10 px-3 py-1.5 text-[11px] text-[#85869C] dark:bg-white/5">
                            Replying to: {m.replyTo.text}
                          </div>
                        )}
                        <div className="flex items-end gap-1.5">
                          {!isMine && (
                            <button
                              type="button"
                              onClick={() => setReplyTo(m)}
                              aria-label="Reply"
                              className="opacity-0 transition group-hover:opacity-100"
                            >
                              <Reply className="h-3.5 w-3.5 text-[#85869C]" />
                            </button>
                          )}
                          <div
                            className={`max-w-[78vw] rounded-2xl px-4 py-2.5 text-sm sm:max-w-md ${
                              isMine
                                ? 'bg-[#B9A4FA] text-[#10111A]'
                                : 'bg-black/5 text-[#10111A] dark:bg-white/10 dark:text-[#F4EFFF]'
                            }`}
                          >
                            {m.imageUrl && (
                              <img
                                src={m.imageUrl}
                                alt="Shared attachment"
                                className="mb-2 max-h-60 rounded-xl object-cover"
                              />
                            )}
                            <p className="whitespace-pre-wrap break-words">{m.text}</p>
                            <div
                              className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                                isMine ? 'text-[#10111A]/65' : 'text-[#85869C]'
                              }`}
                            >
                              <span>
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isMine && (
                                <CheckCheck
                                  className={`h-3 w-3 ${
                                    readByOther ? 'text-[#10111A]' : 'opacity-40'
                                  }`}
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {/* Optional AI Conversation Starters */}
                <div className="border-t border-black/5 px-4 pt-2 dark:border-white/5">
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

                {/* Reply Banner */}
                {replyTo && (
                  <div className="flex items-center justify-between bg-black/5 px-4 py-2 text-xs text-[#85869C] dark:bg-white/5">
                    <span className="truncate">Replying to: {replyTo.text}</span>
                    <button type="button" onClick={() => setReplyTo(null)}>
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}

                {/* Composer */}
                <form
                  onSubmit={(e) => handleSendMessage(e)}
                  className="pb-safe relative flex items-center gap-2 border-t border-black/10 p-3 dark:border-white/10"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImageUpload(f);
                      e.target.value = '';
                    }}
                  />

                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Share image"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#85869C] hover:bg-white/10 hover:text-[#F4EFFF]"
                  >
                    <ImageIcon className="h-5 w-5" />
                  </button>

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setEmojiOpen((v) => !v)}
                      aria-label="Insert emoji"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#85869C] hover:bg-white/10 hover:text-[#F4EFFF]"
                    >
                      <Smile className="h-5 w-5" />
                    </button>
                    {emojiOpen && (
                      <div className="glass-panel absolute bottom-12 left-0 z-20 flex gap-1.5 rounded-2xl border border-white/10 p-2 shadow-xl">
                        {QUICK_EMOJIS.map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => {
                              handleComposerChange(composerText + em);
                              setEmojiOpen(false);
                            }}
                            className="rounded-lg p-1.5 text-lg hover:bg-white/10"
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
                    placeholder="Write a thoughtful message..."
                    className="min-h-[44px] flex-1 rounded-full border border-black/10 bg-black/5 px-4 text-sm text-[#10111A] placeholder-[#85869C] focus:border-[#B9A4FA] focus:outline-none dark:border-white/10 dark:bg-white/5 dark:text-[#F4EFFF]"
                  />

                  <button
                    type="submit"
                    disabled={!composerText.trim()}
                    aria-label="Send message"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#B9A4FA] text-[#10111A] transition hover:bg-[#D5C9FC] disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </>
            )}
          </section>

          {/* Right Collapsible Profile Info Panel */}
          {showInfoPanel && activeConnection && (
            <aside className="hidden w-72 flex-col border-l border-black/10 p-5 dark:border-white/10 lg:flex">
              <div className="flex flex-col items-center text-center">
                <GeneratedAvatar
                  name={activeConnection.otherUser.displayName}
                  avatarUrl={activeConnection.otherUser.avatarUrl}
                  size="lg"
                />
                <h3 className="mt-3 font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                  {activeConnection.otherUser.displayName}
                </h3>
              </div>

              <div className="mt-5 flex-1 space-y-4 overflow-y-auto text-xs">
                <div>
                  <h4 className="font-semibold uppercase tracking-wider text-[#85869C]">Goals</h4>
                  <p className="mt-1 leading-relaxed text-[#10111A] dark:text-[#F4EFFF]">
                    {activeConnection.otherUser.goalsText}
                  </p>
                </div>
                {activeConnection.otherUser.experienceText && (
                  <div>
                    <h4 className="font-semibold uppercase tracking-wider text-[#85869C]">
                      Experience
                    </h4>
                    <p className="mt-1 leading-relaxed text-[#85869C]">
                      {activeConnection.otherUser.experienceText}
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
                <button
                  type="button"
                  onClick={() => setReportModalOpen(true)}
                  className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-white/10 text-xs text-[#85869C] hover:text-amber-300"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Report User
                </button>
                <button
                  type="button"
                  onClick={handleBlock}
                  className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-rose-400/20 text-xs text-rose-300 hover:bg-rose-500/10"
                >
                  <ShieldBan className="h-3.5 w-3.5" />
                  Block User
                </button>
              </div>
            </aside>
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
            className="glass-panel w-full max-w-md rounded-3xl border border-white/10 p-6"
          >
            <h3 className="text-lg font-semibold text-[#F4EFFF]">Report User</h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="mt-4 min-h-[44px] w-full rounded-xl border border-white/10 bg-white/5 px-3 text-sm text-[#F4EFFF]"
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
              className="mt-3 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-[#F4EFFF]"
            />
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setReportModalOpen(false)}
                className="min-h-[42px] flex-1 rounded-full border border-white/10 text-xs text-[#85869C]"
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
    </AppShell>
  );
}
