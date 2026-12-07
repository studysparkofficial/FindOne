import { describe, expect, it } from 'vitest';
import {
  computeUserEntitlement,
  hasPremiumDiscoveryFilters,
  TRIAL_DURATION_DAYS,
  TRIAL_DURATION_MS,
} from './entitlements.js';

describe('entitlements service', () => {
  it('grants a 3-day active Explorer Trial for newly registered users', () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const trialEndsAt = new Date(now + TRIAL_DURATION_MS).toISOString();

    const ent = computeUserEntitlement(
      {
        planTier: 'free',
        trialStartedAt: new Date(now).toISOString(),
        trialEndsAt,
        plusExpiresAt: null,
        createdAt: new Date(now).toISOString(),
      },
      now + 60_000,
    );

    expect(ent.effectiveTier).toBe('trial');
    expect(ent.isTrialActive).toBe(true);
    expect(ent.isPlusActive).toBe(false);
    expect(ent.canUsePremiumFilters).toBe(true);
    expect(ent.trialDaysRemaining).toBe(TRIAL_DURATION_DAYS);
  });

  it('locks premium filters once the 3-day trial expires on a free plan', () => {
    const start = Date.UTC(2026, 5, 1, 0, 0, 0);
    const ent = computeUserEntitlement(
      {
        planTier: 'free',
        trialStartedAt: new Date(start).toISOString(),
        trialEndsAt: new Date(start + TRIAL_DURATION_MS).toISOString(),
        plusExpiresAt: null,
      },
      start + TRIAL_DURATION_MS + 1000,
    );

    expect(ent.effectiveTier).toBe('free');
    expect(ent.isTrialActive).toBe(false);
    expect(ent.canUsePremiumFilters).toBe(false);
    expect(ent.trialHoursRemaining).toBe(0);
  });

  it('keeps premium filters unlocked while FindOne Plus is active and revokes when expired', () => {
    const now = Date.UTC(2026, 5, 10, 0, 0, 0);
    const activePlus = computeUserEntitlement(
      {
        planTier: 'plus',
        trialStartedAt: new Date(now - 20 * 86_400_000).toISOString(),
        trialEndsAt: new Date(now - 17 * 86_400_000).toISOString(),
        plusExpiresAt: new Date(now + 10 * 86_400_000).toISOString(),
      },
      now,
    );
    expect(activePlus.effectiveTier).toBe('plus');
    expect(activePlus.isPlusActive).toBe(true);
    expect(activePlus.canUsePremiumFilters).toBe(true);

    const expiredPlus = computeUserEntitlement(
      {
        planTier: 'plus',
        trialStartedAt: new Date(now - 40 * 86_400_000).toISOString(),
        trialEndsAt: new Date(now - 37 * 86_400_000).toISOString(),
        plusExpiresAt: new Date(now - 1000).toISOString(),
      },
      now,
    );
    expect(expiredPlus.effectiveTier).toBe('free');
    expect(expiredPlus.isPlusActive).toBe(false);
    expect(expiredPlus.canUsePremiumFilters).toBe(false);
  });

  it('classifies gender, country, and state as premium filters while keeping goal filters free', () => {
    expect(hasPremiumDiscoveryFilters(undefined)).toBe(false);
    expect(
      hasPremiumDiscoveryFilters({
        roleStatus: 'student',
        commitmentLevel: 'steady',
        availability: 'weekends',
        lookingFor: 'A study partner',
        interest: 'AI',
      }),
    ).toBe(false);

    expect(hasPremiumDiscoveryFilters({ gender: 'female' })).toBe(true);
    expect(hasPremiumDiscoveryFilters({ country: 'India' })).toBe(true);
    expect(hasPremiumDiscoveryFilters({ state: 'Delhi' })).toBe(true);
  });
});
