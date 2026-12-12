import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Clock,
  Crown,
  Gift,
  Globe2,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AuthModal } from '../components/AuthModal';
import { useAuth } from '../context/AuthContext';
import {
  createBillingOrder,
  fetchBillingStatus,
  previewBillingPromo,
  verifyBillingPayment,
} from '../services/api';
import type {
  BillingPlanId,
  PlusPlanInfo,
  PromoEvaluationResult,
  SeasonalOfferInfo,
} from '../types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

const PLUS_HOLIDAY_IMAGE = '/assets/images/winter_plus_holiday_1796737191952.jpg';

const DEFAULT_SEASONAL_OFFER: SeasonalOfferInfo = {
  active: true,
  id: 'winter_christmas_2026',
  title: 'Winter & Christmas Sale',
  subtitle:
    'Save up to 55% automatically on FindOne Plus passes, plus stack a holiday promo code through Dec 31.',
  endsAt: '2026-12-31T23:59:59.000Z',
  featuredPromoCodes: [
    { code: 'XMAS30', label: 'Extra 30% off Quarterly & Annual (15% off Monthly)' },
    { code: 'WINTER20', label: 'Extra 20% off any plan' },
    { code: 'FIRSTSNOW', label: 'Instant ₹30 off any plan' },
  ],
};

const FALLBACK_PLANS: PlusPlanInfo[] = [
  {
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
  {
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
  {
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
];

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function PlusPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { firebaseUser, entitlement, setEntitlement, refreshProfile } = useAuth();

  const initialPlanParam = searchParams.get('plan');
  const initialPlanId: BillingPlanId =
    initialPlanParam === 'plus_monthly' ||
    initialPlanParam === 'plus_quarterly' ||
    initialPlanParam === 'plus_annual'
      ? initialPlanParam
      : 'plus_quarterly';
  const initialPromoParam = (searchParams.get('promo') || '').trim().toUpperCase();

  const [plans, setPlans] = useState<PlusPlanInfo[]>(FALLBACK_PLANS);
  const [seasonalOffer, setSeasonalOffer] = useState<SeasonalOfferInfo>(DEFAULT_SEASONAL_OFFER);
  const [selectedPlanId, setSelectedPlanId] = useState<BillingPlanId>(initialPlanId);
  const [promoInput, setPromoInput] = useState<string>(initialPromoParam);
  const [activePromoCode, setActivePromoCode] = useState<string>(initialPromoParam);
  const [appliedPromo, setAppliedPromo] = useState<PromoEvaluationResult | null>(null);
  const [promoFeedback, setPromoFeedback] = useState<string | null>(null);
  const [checkingPromo, setCheckingPromo] = useState<boolean>(false);
  const [heroImgFailed, setHeroImgFailed] = useState<boolean>(false);

  const [razorpayConfigured, setRazorpayConfigured] = useState<boolean>(false);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [processingCheckout, setProcessingCheckout] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingStatus(true);
    fetchBillingStatus()
      .then((res) => {
        if (!active) return;
        if (res.plans?.length) setPlans(res.plans);
        if (res.seasonalOffer) setSeasonalOffer(res.seasonalOffer);
        setRazorpayConfigured(Boolean(res.razorpayConfigured));
        if (res.entitlement) setEntitlement(res.entitlement);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [firebaseUser, setEntitlement]);

  // Re-evaluate currently active promo code whenever selected plan or active code changes
  useEffect(() => {
    if (!activePromoCode) return;
    let active = true;
    previewBillingPromo(selectedPlanId, activePromoCode)
      .then((res) => {
        if (!active) return;
        if (res.valid) {
          setAppliedPromo(res);
          setPromoFeedback(res.message);
        } else {
          setAppliedPromo(null);
          setPromoFeedback(res.message || null);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [selectedPlanId, activePromoCode]);

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const handleApplyPromo = async (codeOverride?: string) => {
    const raw = (codeOverride ?? promoInput).trim().toUpperCase();
    setPromoInput(raw);
    if (!raw) {
      setActivePromoCode('');
      setAppliedPromo(null);
      setPromoFeedback(null);
      return;
    }

    setCheckingPromo(true);
    setPromoFeedback(null);
    try {
      const result = await previewBillingPromo(selectedPlan.id, raw);
      if (result.valid) {
        setActivePromoCode(result.code);
        setAppliedPromo(result);
        setPromoFeedback(result.message);
      } else {
        setActivePromoCode('');
        setAppliedPromo(null);
        setPromoFeedback(result.message || 'Holiday code could not be applied.');
      }
    } catch (err) {
      setActivePromoCode('');
      setAppliedPromo(null);
      setPromoFeedback(err instanceof Error ? err.message : 'Unable to validate holiday code.');
    } finally {
      setCheckingPromo(false);
    }
  };

  const handleClearPromo = () => {
    setPromoInput('');
    setActivePromoCode('');
    setAppliedPromo(null);
    setPromoFeedback(null);
  };

  const finalDueInr = appliedPromo?.valid ? appliedPromo.finalAmountInr : selectedPlan.amountInr;
  const regularAmountInr = selectedPlan.originalAmountInr ?? selectedPlan.amountInr;
  const winterSavingsInr = Math.max(0, regularAmountInr - selectedPlan.amountInr);
  const promoSavingsInr = appliedPromo?.valid ? appliedPromo.discountAmountInr : 0;
  const totalSavingsInr = winterSavingsInr + promoSavingsInr;

  const handleCheckout = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!firebaseUser) {
      setAuthModalOpen(true);
      return;
    }

    setProcessingCheckout(true);
    try {
      const order = await createBillingOrder(
        selectedPlan.id,
        appliedPromo?.valid ? appliedPromo.code : undefined,
      );
      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        setErrorMessage('Could not load the payment window. Please check your connection and try again.');
        setProcessingCheckout(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'FindOne Plus',
        description: order.appliedPromo?.valid
          ? `${order.plan.name} (${order.appliedPromo.code})`
          : order.plan.name,
        order_id: order.orderId,
        prefill: {
          email: order.prefill.email,
        },
        theme: {
          color: '#E8C57B',
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verified = await verifyBillingPayment({
              planId: selectedPlan.id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            setEntitlement(verified.entitlement);
            await refreshProfile();
            setStatusMessage(
              'Welcome to FindOne Plus! Gender and country/state filters are unlocked.',
            );
          } catch (verifyErr) {
            setErrorMessage(
              verifyErr instanceof Error
                ? verifyErr.message
                : 'Payment completed but could not verify automatically. Please contact support.',
            );
          } finally {
            setProcessingCheckout(false);
          }
        },
        modal: {
          ondismiss: () => {
            setProcessingCheckout(false);
          },
        },
      });
      rzp.open();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Online payment checkout is not available yet.',
      );
      setProcessingCheckout(false);
    }
  };

  const trialStatusLine = entitlement.isPlusActive
    ? `FindOne Plus active${
        entitlement.plusExpiresAt
          ? ` through ${new Date(entitlement.plusExpiresAt).toLocaleDateString()}`
          : ''
      }`
    : entitlement.isTrialActive
      ? `3-Day Explorer Trial active · ${
          entitlement.trialHoursRemaining >= 24
            ? `${entitlement.trialDaysRemaining} day${
                entitlement.trialDaysRemaining === 1 ? '' : 's'
              } remaining`
            : `${Math.max(1, entitlement.trialHoursRemaining)} hours remaining`
        }`
      : '3-Day Explorer Trial ended · Upgrade with Winter Sale pricing';

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <button
          type="button"
          onClick={() => navigate('/discover')}
          className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-[#475D6E] transition hover:text-[#0E1C26] dark:text-[#8EA6BC] dark:hover:text-[#F1F7FC]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Discover
        </button>

        {/* Winter & Christmas Editorial Hero Split */}
        <div className="mt-5 grid items-stretch gap-6 lg:grid-cols-12">
          <div className="flex flex-col justify-center lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#9A6B16] dark:text-[#E8C57B]">
              <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{seasonalOffer.title}</span>
              <span aria-hidden="true">·</span>
              <span>Valid through Dec 31</span>
            </div>
            <h1 className="font-display mt-2.5 text-balance text-3xl font-semibold tracking-tight text-[#0E1C26] dark:text-[#F1F7FC] sm:text-4xl">
              Meet your exact cohort across states &amp; borders — up to 55% off.
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#475D6E] dark:text-[#8EA6BC]">
              {seasonalOffer.subtitle}
            </p>
            <div className="mt-4 inline-flex items-center gap-2 text-xs font-medium text-[#0E1C26] dark:text-[#F6E2B3]">
              <Clock className="h-3.5 w-3.5 text-[#9A6B16] dark:text-[#E8C57B]" />
              <span>{trialStatusLine}</span>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-3xl border border-[#1D4D3E]/18 bg-gradient-to-br from-[#0F2922] via-[#0C1A24] to-[#1A2E3B] dark:border-[#BAE6FD]/18 lg:h-full">
              {!heroImgFailed ? (
                <img
                  src={PLUS_HOLIDAY_IMAGE}
                  alt="Frosted pine branch with brushed champagne ornament and warm candlelight"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-white/85">
                  <Gift className="h-9 w-9 text-[#E8C57B]" />
                  <p className="font-display mt-2 text-lg">Holiday Savings Edition</p>
                </div>
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#040A0F]/88 via-[#071118]/20 to-transparent"
              />
              <div className="absolute inset-x-0 bottom-0 p-4">
                <p className="text-xs font-medium text-[#F6E2B3]">
                  Gift yourself a focused 2027 cohort
                </p>
                <p className="mt-0.5 text-xs text-white/90">
                  Stack code <span className="font-semibold text-white">XMAS30</span> at checkout for up to 30% extra off.
                </p>
              </div>
            </div>
          </div>
        </div>

        {statusMessage && (
          <div className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-200">
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div className="mt-6 rounded-2xl border border-[#C94A5A]/35 bg-[#C94A5A]/12 p-4 text-sm text-rose-800 dark:text-rose-200">
            {errorMessage}
          </div>
        )}

        {/* 3-Column Holiday Plan Selector */}
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {plans.map((plan) => {
            const isSelected = selectedPlan.id === plan.id;
            const regularInr = plan.originalAmountInr ?? plan.amountInr;
            const hasSaleDiscount = regularInr > plan.amountInr;
            const bonusDays = plan.bonusDays ?? 0;
            return (
              <button
                key={plan.id}
                type="button"
                onClick={() => setSelectedPlanId(plan.id)}
                className={`glass-panel flex flex-col justify-between rounded-3xl border p-6 text-left transition ${
                  isSelected
                    ? 'border-[#E8C57B] bg-[#E8C57B]/12 shadow-winter-glow dark:border-[#E8C57B]'
                    : 'border-[#1D4D3E]/15 hover:border-[#E8C57B]/50 dark:border-[#BAE6FD]/14'
                }`}
              >
                <div>
                  <div className="text-xs font-semibold text-[#9A6B16] dark:text-[#E8C57B]">
                    {plan.badge || 'Winter Offer'}
                  </div>
                  <div className="mt-1.5 text-base font-semibold text-[#0E1C26] dark:text-[#F1F7FC]">
                    {plan.name}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#475D6E] dark:text-[#8EA6BC]">
                    {plan.tagline}
                  </p>

                  <div className="mt-5 flex flex-wrap items-baseline gap-2">
                    <span className="text-3xl font-semibold tabular-nums text-[#0E1C26] dark:text-[#F1F7FC]">
                      ₹{plan.amountInr}
                    </span>
                    {hasSaleDiscount && (
                      <span className="text-sm tabular-nums text-[#475D6E] line-through dark:text-[#8EA6BC]">
                        ₹{regularInr}
                      </span>
                    )}
                    <span className="text-xs text-[#475D6E] dark:text-[#8EA6BC]">
                      / {plan.durationDays}d · {plan.approxUsd}
                    </span>
                  </div>
                  {bonusDays > 0 && (
                    <p className="mt-1 text-xs font-medium text-[#1D4D3E] dark:text-[#7ED4B4]">
                      Includes +{bonusDays} bonus holiday days
                    </p>
                  )}

                  <ul className="mt-5 space-y-2.5">
                    {plan.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-start gap-2.5 text-xs text-[#0E1C26] dark:text-[#DCE8F3]"
                      >
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A6B16] dark:text-[#E8C57B]" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 flex items-center justify-between border-t border-[#1D4D3E]/10 pt-4 text-xs font-medium dark:border-[#BAE6FD]/10">
                  <span className="text-[#475D6E] dark:text-[#8EA6BC]">
                    {isSelected ? 'Selected pass' : 'Select pass'}
                  </span>
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${
                      isSelected
                        ? 'border-[#E8C57B] bg-[#E8C57B] text-[#0E1C26]'
                        : 'border-[#1D4D3E]/25 dark:border-[#BAE6FD]/25'
                    }`}
                  >
                    {isSelected && <Check className="h-3 w-3" />}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Promo Code + Itemized Holiday Checkout Card */}
        <section className="glass-panel mt-6 rounded-3xl border border-[#1D4D3E]/15 p-6 dark:border-[#BAE6FD]/14">
          <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-7">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0E1C26] dark:text-[#F1F7FC]">
                <Tag className="h-3.5 w-3.5 text-[#9A6B16] dark:text-[#E8C57B]" />
                <span>Apply a Winter &amp; Christmas Promo Code</span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleApplyPromo();
                    }
                  }}
                  placeholder="Enter code (e.g. XMAS30)"
                  maxLength={24}
                  aria-label="Holiday promo code"
                  className="min-h-[42px] w-full max-w-[230px] rounded-xl border border-[#1D4D3E]/18 bg-white/85 px-3.5 text-xs font-medium uppercase tracking-wider text-[#0E1C26] placeholder:normal-case placeholder:tracking-normal focus:border-[#E8C57B] focus:outline-none dark:border-[#BAE6FD]/18 dark:bg-[#071118]/80 dark:text-[#F1F7FC]"
                />
                <button
                  type="button"
                  disabled={checkingPromo}
                  onClick={() => void handleApplyPromo()}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[#1D4D3E]/18 px-4 text-xs font-semibold text-[#0E1C26] transition hover:border-[#E8C57B] dark:border-[#BAE6FD]/18 dark:text-[#F1F7FC]"
                >
                  {checkingPromo ? 'Checking...' : 'Apply'}
                </button>
                {appliedPromo?.valid && (
                  <button
                    type="button"
                    onClick={handleClearPromo}
                    aria-label="Remove promo code"
                    className="inline-flex min-h-[42px] items-center gap-1 rounded-xl px-3 text-xs text-[#475D6E] hover:text-[#C94A5A] dark:text-[#8EA6BC]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Remove
                  </button>
                )}
              </div>

              {/* 1-click holiday codes */}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#475D6E] dark:text-[#8EA6BC]">Available codes:</span>
                {seasonalOffer.featuredPromoCodes.map((item) => {
                  const isActiveCode = appliedPromo?.valid && appliedPromo.code === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => void handleApplyPromo(item.code)}
                      title={item.label}
                      className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                        isActiveCode
                          ? 'border-[#E8C57B] bg-[#E8C57B]/20 text-[#0E1C26] dark:text-[#F6E2B3]'
                          : 'border-[#1D4D3E]/14 text-[#475D6E] hover:border-[#E8C57B]/50 hover:text-[#0E1C26] dark:border-[#BAE6FD]/14 dark:text-[#8EA6BC] dark:hover:text-[#F1F7FC]'
                      }`}
                    >
                      {item.code}
                    </button>
                  );
                })}
              </div>

              {promoFeedback && (
                <p
                  className={`mt-2.5 text-xs font-medium ${
                    appliedPromo?.valid
                      ? 'text-emerald-700 dark:text-[#7ED4B4]'
                      : 'text-rose-600 dark:text-rose-300'
                  }`}
                >
                  {promoFeedback}
                </p>
              )}
            </div>

            <div className="flex flex-col justify-between gap-4 border-t border-[#1D4D3E]/10 pt-5 dark:border-[#BAE6FD]/10 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-[#475D6E] dark:text-[#8EA6BC]">
                  <span>{selectedPlan.name} (Regular)</span>
                  <span className="tabular-nums">₹{regularAmountInr}</span>
                </div>
                {winterSavingsInr > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 dark:text-[#7ED4B4]">
                    <span>Winter &amp; Christmas Sale</span>
                    <span className="tabular-nums">-₹{winterSavingsInr}</span>
                  </div>
                )}
                {promoSavingsInr > 0 && appliedPromo?.valid && (
                  <div className="flex items-center justify-between text-emerald-700 dark:text-[#7ED4B4]">
                    <span>Code {appliedPromo.code}</span>
                    <span className="tabular-nums">-₹{promoSavingsInr}</span>
                  </div>
                )}
                <div className="flex items-baseline justify-between border-t border-[#1D4D3E]/10 pt-2 text-sm font-semibold text-[#0E1C26] dark:border-[#BAE6FD]/10 dark:text-[#F1F7FC]">
                  <span>Total due ({selectedPlan.durationDays} days)</span>
                  <span className="text-xl tabular-nums">₹{finalDueInr}</span>
                </div>
                {totalSavingsInr > 0 && (
                  <p className="text-right text-[11px] font-medium text-[#9A6B16] dark:text-[#E8C57B]">
                    You save ₹{totalSavingsInr} on this pass
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={processingCheckout}
                onClick={() => void handleCheckout()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#E8C57B] px-7 text-sm font-semibold text-[#0E1C26] shadow-winter-glow transition hover:bg-[#F6E2B3] disabled:opacity-55"
              >
                <Crown className="h-4 w-4" />
                {processingCheckout
                  ? 'Opening Checkout...'
                  : !firebaseUser
                    ? 'Sign in to Claim Offer'
                    : `Continue · ₹${finalDueInr}`}
              </button>

              <p className="text-[11px] text-[#475D6E] dark:text-[#8EA6BC]">
                One-time UPI, card, or netbanking checkout via Razorpay · No auto-debits.
                {!loadingStatus && !razorpayConfigured && ' (Merchant keys pending setup on server)'}
              </p>
            </div>
          </div>
        </section>

        {/* Transparent Comparison */}
        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          <div className="glass-panel rounded-3xl border border-[#1D4D3E]/15 p-6 dark:border-[#BAE6FD]/14">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#475D6E] dark:text-[#8EA6BC]">
              <Sparkles className="h-4 w-4 text-[#1D4D3E] dark:text-[#7ED4B4]" />
              Always Free on FindOne
            </h3>
            <ul className="mt-4 space-y-2.5 text-xs text-[#475D6E] dark:text-[#BFD1E2]">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-[#7ED4B4]" />
                <span>Unlimited goal matching with real members &amp; global cohorts</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-[#7ED4B4]" />
                <span>Role (Student, Worker, Founder), pace &amp; schedule filters</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-[#7ED4B4]" />
                <span>Private connections, audio/video messaging &amp; weekly goals</span>
              </li>
            </ul>
          </div>

          <div className="glass-panel rounded-3xl border border-[#E8C57B]/35 p-6">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#9A6B16] dark:text-[#E8C57B]">
              <SlidersHorizontal className="h-4 w-4" />
              Included in 3-Day Trial &amp; Winter Plus
            </h3>
            <ul className="mt-4 space-y-2.5 text-xs text-[#0E1C26] dark:text-[#DCE8F3]">
              <li className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A6B16] dark:text-[#E8C57B]" />
                <span>Filter by all 36 Indian states/UTs or 35+ countries</span>
              </li>
              <li className="flex items-start gap-2">
                <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A6B16] dark:text-[#E8C57B]" />
                <span>Gender preference filter &amp; 1-tap Near My State discovery</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A6B16] dark:text-[#E8C57B]" />
                <span>Verified regional trust indicator without exposing raw IPs</span>
              </li>
            </ul>
          </div>
        </section>
      </div>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        headline="Claim your Winter Plus pass."
        subheadline="Sign in so your FindOne Plus membership stays synced across devices."
        onSuccess={() => setAuthModalOpen(false)}
      />
    </AppShell>
  );
}
