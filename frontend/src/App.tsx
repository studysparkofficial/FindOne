import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { ThemeProvider } from './context/ThemeContext';
import { LandingPage } from './pages/LandingPage';
import { OnboardingPage } from './pages/OnboardingPage';

const MatchingPage = lazy(() =>
  import('./pages/MatchingPage').then((m) => ({ default: m.MatchingPage })),
);
const DiscoverPage = lazy(() =>
  import('./pages/DiscoverPage').then((m) => ({ default: m.DiscoverPage })),
);
const ConnectionsPage = lazy(() =>
  import('./pages/ConnectionsPage').then((m) => ({ default: m.ConnectionsPage })),
);
const MessagesPage = lazy(() =>
  import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })),
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const PlusPage = lazy(() =>
  import('./pages/PlusPage').then((m) => ({ default: m.PlusPage })),
);

function RequireAuthRoute({ children }: { children: React.ReactNode }) {
  const { firebaseUser, loadingAuth } = useAuth();
  if (loadingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#85869C]">
        Loading...
      </div>
    );
  }
  if (!firebaseUser) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <NotificationsProvider>
          <BrowserRouter>
          <Suspense
            fallback={
              <div className="flex min-h-screen items-center justify-center text-sm text-[#85869C]">
                Loading...
              </div>
            }
          >
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/onboarding" element={<OnboardingPage />} />
              <Route path="/matching" element={<MatchingPage />} />
              <Route path="/discover" element={<DiscoverPage />} />
              <Route
                path="/connections"
                element={
                  <RequireAuthRoute>
                    <ConnectionsPage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/messages"
                element={
                  <RequireAuthRoute>
                    <MessagesPage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/profile"
                element={
                  <RequireAuthRoute>
                    <ProfilePage />
                  </RequireAuthRoute>
                }
              />
              <Route
                path="/settings"
                element={
                  <RequireAuthRoute>
                    <SettingsPage />
                  </RequireAuthRoute>
                }
              />
              <Route path="/plus" element={<PlusPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        </NotificationsProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
export default App;
