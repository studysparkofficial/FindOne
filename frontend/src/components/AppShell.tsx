import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  CheckCheck,
  Compass,
  Crown,
  MessageCircle,
  Moon,
  Settings,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { useTheme } from '../context/ThemeContext';
import { GeneratedAvatar } from './GeneratedAvatar';
import { Logo } from './Logo';

const NAV_ITEMS = [
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/messages', label: 'Messages', icon: MessageCircle },
  { to: '/connections', label: 'Connections', icon: Users },
  { to: '/profile', label: 'Profile', icon: User },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function formatActivityTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

interface AppShellProps {
  children: React.ReactNode;
  hideMobileChrome?: boolean;
}

export function AppShell({ children, hideMobileChrome = false }: AppShellProps) {
  const { theme, toggleTheme } = useTheme();
  const { firebaseUser, profile, entitlement } = useAuth();
  const {
    totalUnreadMessages,
    incomingRequestsCount,
    notifications,
    unreadNotificationsCount,
    markActivityRead,
    markAllActivityRead,
    toast,
    dismissToast,
  } = useNotifications();
  const navigate = useNavigate();
  const [notifOpen, setNotifOpen] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        notifContainerRef.current &&
        !notifContainerRef.current.contains(event.target as Node)
      ) {
        setNotifOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [notifOpen]);

  const getBadgeCount = (to: string): number => {
    if (to === '/messages') return totalUnreadMessages;
    if (to === '/connections') return incomingRequestsCount;
    return 0;
  };

  return (
    <div className="relative flex min-h-screen w-full max-w-full flex-col overflow-x-clip">
      {/* Top Bar */}
      <header
        className={`${
          hideMobileChrome ? 'hidden md:block ' : ''
        }pt-safe sticky top-0 z-30 border-b border-black/5 bg-[#F8F7FC]/80 backdrop-blur-xl dark:border-white/5 dark:bg-[#10111A]/80`}
      >
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:h-16 sm:px-6">
          <button
            type="button"
            onClick={() => navigate(firebaseUser ? '/discover' : '/')}
            className="shrink-0 focus:outline-none"
          >
            <Logo size="sm" />
          </button>

          {firebaseUser && (
            <nav className="hidden items-center gap-1 md:flex" aria-label="Primary navigation">
              {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
                const badge = getBadgeCount(to);
                return (
                  <NavLink
                    key={to}
                    to={to}
                    className={({ isActive }) =>
                      `relative inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 text-sm font-medium transition ${
                        isActive
                          ? 'bg-[#B9A4FA]/15 text-[#7C5DFA] dark:text-[#B9A4FA]'
                          : 'text-[#5A5B70] hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]'
                      }`
                    }
                  >
                    <span className="relative">
                      <Icon className="h-4 w-4" />
                      {badge > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[#F8F7FC] dark:ring-[#10111A]"
                        />
                      )}
                    </span>
                    <span>{label}</span>
                    {badge > 0 && (
                      <span className="ml-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          )}

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {firebaseUser && (
              <button
                type="button"
                onClick={() => navigate('/plus')}
                aria-label="FindOne Plus membership"
                className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition sm:h-10 sm:px-3 ${
                  entitlement.isPlusActive
                    ? 'border-[#B9A4FA]/50 bg-[#B9A4FA]/15 text-[#7C5DFA] dark:text-[#D5C9FC]'
                    : 'border-black/10 text-[#5A5B70] hover:border-[#B9A4FA]/40 hover:text-[#10111A] dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF]'
                }`}
              >
                <Crown className="h-3.5 w-3.5 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                <span className="hidden sm:inline">
                  {entitlement.isPlusActive
                    ? 'Plus'
                    : entitlement.isTrialActive
                      ? 'Trial'
                      : 'Plus'}
                </span>
              </button>
            )}
            {firebaseUser && (
              <div ref={notifContainerRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((prev) => !prev)}
                  aria-label="Activity notifications"
                  aria-expanded={notifOpen}
                  className="relative flex h-9 w-9 items-center justify-center rounded-full border border-black/10 text-[#5A5B70] transition hover:border-[#B9A4FA]/40 hover:text-[#10111A] dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF] sm:h-10 sm:w-10"
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white ring-2 ring-[#F8F7FC] tabular-nums dark:ring-[#10111A]">
                      {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div
                    role="dialog"
                    aria-label="Recent activity"
                    className="fixed inset-x-3 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.75rem)] z-50 w-auto overflow-hidden rounded-2xl border border-black/10 bg-white/95 shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#171928]/95 sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96 sm:max-w-[calc(100vw-2rem)]"
                  >
                    <div className="flex items-center justify-between border-b border-black/10 px-4 py-3 dark:border-white/10">
                      <div>
                        <h2 className="text-sm font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                          Activity
                        </h2>
                        <p className="text-[11px] text-[#5A5B70] dark:text-[#85869C]">
                          Connection requests and acceptances
                        </p>
                      </div>
                      {unreadNotificationsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void markAllActivityRead()}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 text-xs font-medium text-[#6F4CE6] transition hover:bg-[#B9A4FA]/15 dark:text-[#B9A4FA]"
                        >
                          <CheckCheck className="h-3.5 w-3.5" />
                          Mark all read
                        </button>
                      )}
                    </div>

                    <div className="max-h-80 divide-y divide-black/5 overflow-y-auto dark:divide-white/5">
                      {notifications.length === 0 ? (
                        <div className="px-4 py-8 text-center text-xs text-[#5A5B70] dark:text-[#85869C]">
                          You&apos;re all caught up.
                        </div>
                      ) : (
                        notifications.slice(0, 20).map((item) => {
                          const convId =
                            typeof item.metadata?.conversationId === 'string'
                              ? item.metadata.conversationId
                              : null;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                if (!item.isRead) {
                                  void markActivityRead(item.id);
                                }
                                setNotifOpen(false);
                                if (convId) {
                                  navigate(`/messages?c=${encodeURIComponent(convId)}`);
                                } else {
                                  navigate('/connections');
                                }
                              }}
                              className={`flex w-full items-start gap-3 px-4 py-3 text-left transition ${
                                item.isRead
                                  ? 'hover:bg-black/5 dark:hover:bg-white/5'
                                  : 'bg-[#B9A4FA]/10 hover:bg-[#B9A4FA]/15'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                  item.isRead ? 'bg-transparent' : 'bg-[#7C5DFA] dark:bg-[#B9A4FA]'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="truncate text-xs font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                                    {item.title}
                                  </span>
                                  <span className="shrink-0 text-[10px] text-[#5A5B70] tabular-nums dark:text-[#85869C]">
                                    {formatActivityTime(item.createdAt)}
                                  </span>
                                </div>
                                <p className="mt-0.5 line-clamp-2 text-xs text-[#5A5B70] dark:text-[#C7C8DC]">
                                  {item.body}
                                </p>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-black/10 text-[#5A5B70] transition hover:border-[#B9A4FA]/40 dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF] sm:h-10 sm:w-10"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            {firebaseUser && (
              <button
                type="button"
                onClick={() => navigate('/profile')}
                aria-label="Your profile"
                className="shrink-0 rounded-full focus:outline-none"
              >
                <GeneratedAvatar
                  name={profile?.displayName || firebaseUser.displayName || 'F'}
                  avatarUrl={profile?.avatarUrl}
                  size="sm"
                />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* WhatsApp / Telegram-style Live Incoming Message Notification Toast */}
      {firebaseUser && toast && (
        <div className="fixed right-4 top-20 z-50 w-[calc(100%-2rem)] max-w-sm">
          <div className="glass-panel flex items-center gap-3 rounded-2xl border border-rose-500/35 bg-[#181A2A]/95 p-3.5 text-[#F4EFFF] shadow-2xl">
            <button
              type="button"
              onClick={() => {
                const convId = toast.conversationId;
                dismissToast();
                navigate(`/messages?c=${encodeURIComponent(convId)}`);
              }}
              className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
            >
              <div className="relative shrink-0">
                <GeneratedAvatar name={toast.senderName} size="md" />
                <span
                  aria-hidden="true"
                  className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-[#181A2A]"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-[#F4EFFF]">
                    {toast.senderName}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                    New
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[#C7C8DC]">{toast.previewText}</p>
              </div>
            </button>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Dismiss notification"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#85869C] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className={`relative z-10 flex-1 ${hideMobileChrome ? 'pb-0 md:pb-8' : 'pb-20 md:pb-8'}`}>
        {children}
      </main>

      {/* Mobile Bottom Nav */}
      {firebaseUser && !hideMobileChrome && (
        <nav
          aria-label="Mobile navigation"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-black/5 bg-[#F8F7FC]/90 px-2 pt-2 backdrop-blur-xl dark:border-white/5 dark:bg-[#10111A]/90 md:hidden"
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
            const badge = getBadgeCount(to);
            return (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `relative flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[11px] font-medium transition ${
                    isActive
                      ? 'text-[#7C5DFA] dark:text-[#B9A4FA]'
                      : 'text-[#5A5B70] dark:text-[#85869C]'
                  }`
                }
              >
                <span className="relative">
                  <Icon className="h-5 w-5" />
                  {badge > 0 && (
                    <span className="absolute -right-2 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white ring-2 ring-[#F8F7FC] dark:ring-[#10111A]">
                      {badge > 99 ? '99+' : badge}
                    </span>
                  )}
                </span>
                <span>{label}</span>
              </NavLink>
            );
          })}
        </nav>
      )}
    </div>
  );
}
