import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { AuthProvider } from '../context/AuthContext';
import { NotificationsProvider } from '../context/NotificationsContext';
import { ThemeProvider } from '../context/ThemeContext';
import { LandingPage } from './LandingPage';

// Mock canvas getContext for jsdom
HTMLCanvasElement.prototype.getContext = vi.fn(() => null);

describe('LandingPage', () => {
  it('renders FindOne headline, subheading, primary CTA, and secondary text', () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <NotificationsProvider>
            <MemoryRouter>
              <LandingPage />
            </MemoryRouter>
          </NotificationsProvider>
        </AuthProvider>
      </ThemeProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Somewhere, someone shares your dream.' })).toBeInTheDocument();
    expect(
      screen.getByText('Different lives. Similar ambitions. One meaningful connection.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /find my person/i })).toBeInTheDocument();
    expect(screen.getByText('No account needed to get started.')).toBeInTheDocument();
  });

  it('renders only the first letter of the first name in GeneratedAvatar', () => {
    render(<GeneratedAvatar name="Ananya Sharma" avatarUrl={null} />);
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.queryByText('AS')).not.toBeInTheDocument();
  });
});
