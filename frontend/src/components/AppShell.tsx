import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Compass,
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

interface AppShellProps {
  children: React.ReactNode;
  hideMobileChrome?: boolean;
}

export function AppShell({ children, hideMobileChrome = false }: AppShellProps) {
  const { theme, toggleTheme } = useTheme();
  const { firebaseUser, profile } = useAuth();
  const { totalUnreadMessages, incomingRequestsCount, toast, dismissToast } = useNotifications();
  const navigate = useNavigate();

  const getBadgeCount = (to: string): number => {
    if (to === '/messages') return totalUnreadMessages;
    if (to === '/connections') return incomingRequestsCount;
    return 0;
  };

  return (
    <div className="relative flex min-h-screen flex-col">
      {/* Top Bar */}
      <header
        className={`${
          hideMobileChrome ? 'hidden md:block ' : ''
        }pt-safe sticky top-0 z-30 border-b border-black/5 bg-[#F8F7FC]/80 backdrop-blur-xl dark:border-white/5 dark:bg-[#10111A]/80`}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigate(firebaseUser ? '/discover' : '/')}
            className="focus:outline-none"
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
                      <span className="ml-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </nav>
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-black/10 text-[#5A5B70] transition hover:border-[#B9A4FA]/40 dark:border-white/10 dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            {firebaseUser && (
              <button
                type="button"
                onClick={() => navigate('/profile')}
                aria-label="Your profile"
                className="rounded-full focus:outline-none"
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
