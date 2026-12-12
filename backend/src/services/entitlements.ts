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
  originalAmountInr: number;
  amountInr: number;
  amountPaise: number;
  discountPercent: number;
  approxUsd: string;
  durationDays: number;
  bonusDays: number;
  badge: string | null;
  features: string[];
}

export interface SeasonalPromoSummary {
  code: string;
  label: string;
}

export interface SeasonalOfferInfo {
  active: boolean;
  id: string;
  title: string;
  subtitle: string;
  endsAt: string;
  featuredPromoCodes: SeasonalPromoSummary[];
}

export const SEASONAL_WINTER_CAMPAIGN: SeasonalOfferInfo = {
  active: true,
  id: 'winter_christmas_2026',
  title: 'Winter & Christmas Sale',
  subtitle: 'Save up to 55% automatically on FindOne Plus plans, plus extra holiday code savings through Dec 31.',
  endsAt: '2026-12-31T23:59:59.000Z',
  featuredPromoCodes: [
    { code: 'XMAS30', label: 'Extra 30% off Quarterly & Annual (15% off Monthly)' },
    { code: 'WINTER20', label: 'Extra 20% off any plan' },
    { code: 'FIRSTSNOW', label: 'Instant ₹30 off any plan' },
  ],
};

export const PLUS_PLANS: Record<BillingPlanId, PlusPlanDefinition> = {
  plus_monthly: {
    id: 'plus_monthly',
    name: 'FindOne Plus Monthly',
    tagline: 'Flexible 30-day access to regional & gender discovery at a winter discount.',
    originalAmountInr: 199,
    amountInr: 129,
    amountPaise: 12_900,
    discountPercent: 35,
    approxUsd: '$1.55 / mo',
    durationDays: 30,
    bonusDays: 0,
    badge: 'Winter Offer · 35% Off',
    features: [
      'Filter matches by Gender (Female, Male, Non-binary)',
      'Filter across India states & 35+ countries worldwide',
      '1-tap Near My State & Global Relocation Explorer',
      'Verified regional trust indicator on your profile',
    ],
  },
  plus_quarterly: {
    id: 'plus_quarterly',
    name: 'FindOne Plus Quarterly',
    tagline: '40% Winter Sale savings plus 15 bonus Christmas days (105 days total).',
    originalAmountInr: 449,
    amountInr: 269,
    amountPaise: 26_900,
    discountPercent: 40,
    approxUsd: '$3.20 / 3.5 mo',
    durationDays: 105,
    bonusDays: 15,
    badge: 'Christmas Pick · 40% Off',
    features: [
      'Everything in Monthly for 90 + 15 bonus holiday days',
      'Best pick for New Year goal & study accountability cohorts',
      'Priority smart goal matching & regional discovery',
      'Verified regional trust indicator across connections',
    ],
  },
  plus_annual: {
    id: 'plus_annual',
    name: 'Winter Solstice Year Pass',
    tagline: '55% off all year plus 30 bonus holiday days (395 days total).',
    originalAmountInr: 1999,
    amountInr: 899,
    amountPaise: 89_900,
    discountPercent: 55,
    approxUsd: '$10.80 / 13 mo',
    durationDays: 395,
    bonusDays: 30,
    badge: 'Best Value · 55% Off',
    features: [
      'Full year (365 + 30 bonus winter days) of precision discovery',
      'Lock in 55% holiday savings for your entire 2027 journey',
      'Priority cohort matching across 35+ countries & India',
      'Zero auto-renewal surprises — simple one-time pass',
    ],
  },
};

export interface PromoEvaluationResult {
  valid: boolean;
  code: string;
  discountPercent: number;
  discountAmountInr: number;
  discountAmountPaise: number;
  finalAmountInr: number;
  finalAmountPaise: number;
  finalApproxUsd: string;
  message: string;
}

export function evaluatePromoCode(
  planId: BillingPlanId,
  rawCode?: string | null,
): PromoEvaluationResult {
  const plan = PLUS_PLANS[planId];
  const code = (rawCode || '').trim().toUpperCase();
  const baseInr = plan.amountInr;

  const formatResult = (discountInr: number, valid: boolean, pct: number, message: string): PromoEvaluationResult => {
    const clampedDiscountInr = Math.max(0, Math.min(baseInr - 1, Math.round(discountInr)));
    const finalInr = Math.max(1, baseInr - clampedDiscountInr);
    const finalPaise = finalInr * 100;
    const usdEstimate = (finalInr / 83.5).toFixed(2);
    const unit = plan.id === 'plus_annual' ? '13 mo' : plan.id === 'plus_quarterly' ? '3.5 mo' : 'mo';
    return {
      valid,
      code: valid ? code : '',
      discountPercent: pct,
      discountAmountInr: clampedDiscountInr,
      discountAmountPaise: clampedDiscountInr * 100,
      finalAmountInr: finalInr,
      finalAmountPaise: finalPaise,
      finalApproxUsd: `$${usdEstimate} / ${unit}`,
      message,
    };
  };

  if (!code) {
    return formatResult(0, false, 0, '');
  }

  if (code === 'WINTER20') {
    const discountInr = Math.round(baseInr * 0.2);
    return formatResult(
      discountInr,
      true,
      20,
      `WINTER20 applied — extra 20% off (₹${discountInr} saved).`,
    );
  }

  if (code === 'XMAS30') {
    const pct = planId === 'plus_monthly' ? 15 : 30;
    const discountInr = Math.round(baseInr * (pct / 100));
    return formatResult(
      discountInr,
      true,
      pct,
      planId === 'plus_monthly'
        ? `XMAS30 applied — extra 15% off Monthly (₹${discountInr} saved; 30% on Quarterly/Annual).`
        : `XMAS30 applied — extra 30% off (₹${discountInr} saved).`,
    );
  }

  if (code === 'FIRSTSNOW') {
    const discountInr = 30;
    const pct = Math.round((discountInr / baseInr) * 100);
    return formatResult(
      discountInr,
      true,
      pct,
      `FIRSTSNOW applied — ₹30 holiday credit deducted.`,
    );
  }

  return formatResult(0, false, 0, 'That holiday code is not recognized. Try XMAS30, WINTER20, or FIRSTSNOW.');
}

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
