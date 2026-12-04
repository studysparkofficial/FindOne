import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../context/AuthContext';
import { ThemeProvider } from '../context/ThemeContext';
import { LandingPage } from './LandingPage';

// Mock canvas getContext for jsdom
HTMLCanvasElement.prototype.getContext = vi.fn(() => null);

describe('LandingPage', () => {
  it('renders FindOne headline, subheading, primary CTA, and secondary text', () => {
    render(
      <ThemeProvider>
        <AuthProvider>
          <MemoryRouter>
            <LandingPage />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    expect(screen.getByText('Somewhere, someone shares your dream.')).toBeInTheDocument();
    expect(
      screen.getByText('Different lives. Similar ambitions. One meaningful connection.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /find my person/i })).toBeInTheDocument();
    expect(screen.getByText('No account needed to get started.')).toBeInTheDocument();
  });
});
