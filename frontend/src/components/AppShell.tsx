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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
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

export function AppShell({ children }: { children: React.ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const { firebaseUser, profile } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="relative flex min-h-screen flex-col">
      {/* Top Bar */}
      <header className="pt-safe sticky top-0 z-30 border-b border-black/5 bg-[#F8F7FC]/80 backdrop-blur-xl dark:border-white/5 dark:bg-[#10111A]/80">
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
              {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 text-sm font-medium transition ${
                      isActive
                        ? 'bg-[#B9A4FA]/15 text-[#7C5DFA] dark:text-[#B9A4FA]'
                        : 'text-[#5A5B70] hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </NavLink>
              ))}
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

      {/* Main Content */}
      <main className="relative z-10 flex-1 pb-20 md:pb-8">{children}</main>

      {/* Mobile Bottom Nav */}
      {firebaseUser && (
        <nav
          aria-label="Mobile navigation"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-black/5 bg-[#F8F7FC]/90 px-2 pt-2 backdrop-blur-xl dark:border-white/5 dark:bg-[#10111A]/90 md:hidden"
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex min-h-[44px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-[11px] font-medium transition ${
                  isActive
                    ? 'text-[#7C5DFA] dark:text-[#B9A4FA]'
                    : 'text-[#5A5B70] dark:text-[#85869C]'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
