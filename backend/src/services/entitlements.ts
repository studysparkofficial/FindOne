import type {
  BillingPlanId,
  DiscoverFilters,
  EntitlementInfo,
  UserRecord,
} from '../types/domain.js';

export const TRIAL_DURATION_DAYS = 3;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;

export interface PlusPlanDefinition {
  id: BillingPlanId;
  name: string;
  tagline: string;
  amountInr: number;
  amountPaise: number;
  approxUsd: string;
  durationDays: number;
  badge: string | null;
  features: string[];
}

export const PLUS_PLANS: Record<BillingPlanId, PlusPlanDefinition> = {
  plus_monthly: {
    id: 'plus_monthly',
    name: 'FindOne Plus Monthly',
    tagline: 'Flexible month-to-month access to regional & gender discovery.',
    amountInr: 199,
    amountPaise: 19_900,
    approxUsd: '$2.40 / mo',
    durationDays: 30,
    badge: 'Most Popular',
    features: [
      'Filter matches by Gender (Female, Male, Non-binary)',
      'Filter across India states & 35+ countries worldwide',
      '1-tap Near My State & Global Relocation Explorer',
      'IP-verified regional trust indicator on your profile',
    ],
  },
  plus_quarterly: {
    id: 'plus_quarterly',
    name: 'FindOne Plus Quarterly',
    tagline: 'Save 25% over 3 full months of unlimited goal discovery.',
    amountInr: 449,
    amountPaise: 44_900,
    approxUsd: '$5.40 / 3 mo',
    durationDays: 90,
    badge: 'Save 25%',
    features: [
      'Everything in Monthly for 90 days',
      'Best value for focused goal & accountability cohorts',
      'Priority AI semantic matching & regional personas',
      'Verified regional trust indicator across your connections',
    ],
  },
};

export function computeUserEntitlement(
  user?: Partial<UserRecord> | null,
  nowMs = Date.now(),
): EntitlementInfo {
  if (!user) {
    const trialEndsAt = new Date(nowMs + TRIAL_DURATION_MS).toISOString();
    return {
      planTier: 'free',
      effectiveTier: 'trial',
      isTrialActive: true,
      isPlusActive: false,
      canUsePremiumFilters: true,
      trialStartedAt: new Date(nowMs).toISOString(),
      trialEndsAt,
      trialHoursRemaining: TRIAL_DURATION_DAYS * 24,
      trialDaysRemaining: TRIAL_DURATION_DAYS,
      plusExpiresAt: null,
    };
  }

  const plusExpiresMs = user.plusExpiresAt ? new Date(user.plusExpiresAt).getTime() : null;
  const isPlusActive =
    user.planTier === 'plus' &&
    (plusExpiresMs === null || (Number.isFinite(plusExpiresMs) && plusExpiresMs > nowMs));

  const fallbackStartIso = user.createdAt ?? new Date(nowMs).toISOString();
  const trialStartedAt = user.trialStartedAt ?? fallbackStartIso;
  const startedMs = new Date(trialStartedAt).getTime();
  const defaultEndIso = new Date(
    (Number.isFinite(startedMs) ? startedMs : nowMs) + TRIAL_DURATION_MS,
  ).toISOString();
  const trialEndsAt = user.trialEndsAt ?? defaultEndIso;
  const trialEndsMs = new Date(trialEndsAt).getTime();
  const trialMsRemaining =
    Number.isFinite(trialEndsMs) && trialEndsMs > nowMs ? trialEndsMs - nowMs : 0;
  const isTrialActive = !isPlusActive && trialMsRemaining > 0;
  const trialHoursRemaining = Math.ceil(trialMsRemaining / (60 * 60 * 1000));
  const trialDaysRemaining = Math.ceil(trialMsRemaining / (24 * 60 * 60 * 1000));

  return {
    planTier: isPlusActive ? 'plus' : 'free',
    effectiveTier: isPlusActive ? 'plus' : isTrialActive ? 'trial' : 'free',
    isTrialActive,
    isPlusActive,
    canUsePremiumFilters: isPlusActive || isTrialActive,
    trialStartedAt,
    trialEndsAt,
    trialHoursRemaining,
    trialDaysRemaining,
    plusExpiresAt: user.plusExpiresAt ?? null,
  };
}

export function hasPremiumDiscoveryFilters(filters?: DiscoverFilters): boolean {
  if (!filters) return false;
  return Boolean(
    filters.gender ||
      (filters.country && filters.country.trim()) ||
      (filters.state && filters.state.trim()),
  );
}
