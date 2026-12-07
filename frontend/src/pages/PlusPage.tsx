import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Clock,
  Crown,
  Globe2,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { AuthModal } from '../components/AuthModal';
import { useAuth } from '../context/AuthContext';
import {
  createBillingOrder,
  fetchBillingStatus,
  verifyBillingPayment,
} from '../services/api';
import type { BillingPlanId, PlusPlanInfo } from '../types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
    };
  }
}

const FALLBACK_PLANS: PlusPlanInfo[] = [
  {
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
  {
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
  const { firebaseUser, entitlement, setEntitlement, refreshProfile } = useAuth();
  const [plans, setPlans] = useState<PlusPlanInfo[]>(FALLBACK_PLANS);
  const [selectedPlanId, setSelectedPlanId] = useState<BillingPlanId>('plus_quarterly');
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

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? plans[0];

  const handleCheckout = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!firebaseUser) {
      setAuthModalOpen(true);
      return;
    }

    setProcessingCheckout(true);
    try {
      const order = await createBillingOrder(selectedPlan.id);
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
        description: order.plan.name,
        order_id: order.orderId,
        prefill: {
          email: order.prefill.email,
        },
        theme: {
          color: '#7C5DFA',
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
            setStatusMessage('Welcome to FindOne Plus! Gender and country/state filters are unlocked.');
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
      : '3-Day Explorer Trial ended · Upgrade to unlock precision filters';

  return (
    <AppShell>
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        <button
          type="button"
          onClick={() => navigate('/discover')}
          className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-[#5A5B70] transition hover:text-[#10111A] dark:text-[#85869C] dark:hover:text-[#F4EFFF]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Discover
        </button>

        {/* Hero Section */}
        <div className="mt-5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#7C5DFA] dark:text-[#B9A4FA]">
            <Crown className="h-4 w-4" />
            FindOne Plus
          </div>
          <h1 className="mt-2 text-balance text-3xl font-semibold tracking-tight text-[#10111A] dark:text-[#F4EFFF] sm:text-4xl">
            Meet your exact cohort across states &amp; borders.
          </h1>
          <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#5A5B70] dark:text-[#85869C]">
            Goal matching and conversations stay free forever. Upgrade when you want precision filtering across gender, Indian states, and 35+ countries.
          </p>

          <div className="mt-4 inline-flex items-center gap-2 text-xs font-medium text-[#10111A] dark:text-[#D5C9FC]">
            <Clock className="h-3.5 w-3.5 text-[#7C5DFA] dark:text-[#B9A4FA]" />
            <span>{trialStatusLine}</span>
          </div>
        </div>

        {statusMessage && (
          <div className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-200">
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div className="mt-6 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-200">
            {errorMessage}
          </div>
        )}

        {/* Plan Selector */}
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {plans.map((plan) => {
            const isSelected = selectedPlan.id === plan.id;
            return (
              <button
                key={plan.id}
                type="button"
                onClick={() => setSelectedPlanId(plan.id)}
                className={`glass-panel flex flex-col justify-between rounded-3xl border p-6 text-left transition ${
                  isSelected
                    ? 'border-[#7C5DFA] bg-[#B9A4FA]/10 shadow-lg dark:border-[#B9A4FA]'
                    : 'border-black/10 hover:border-[#B9A4FA]/50 dark:border-white/10'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-base font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                      {plan.name}
                    </span>
                    {plan.badge && (
                      <span className="text-xs font-semibold text-[#7C5DFA] dark:text-[#B9A4FA]">
                        {plan.badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[#5A5B70] dark:text-[#85869C]">
                    {plan.tagline}
                  </p>

                  <div className="mt-5 flex items-baseline gap-2">
                    <span className="text-3xl font-semibold tabular-nums text-[#10111A] dark:text-[#F4EFFF]">
                      ₹{plan.amountInr}
                    </span>
                    <span className="text-xs text-[#5A5B70] dark:text-[#85869C]">
                      / {plan.durationDays} days · {plan.approxUsd}
                    </span>
                  </div>

                  <ul className="mt-5 space-y-2.5">
                    {plan.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-start gap-2.5 text-xs text-[#10111A] dark:text-[#D5C9FC]"
                      >
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 flex items-center justify-between border-t border-black/10 pt-4 text-xs font-medium dark:border-white/10">
                  <span className="text-[#5A5B70] dark:text-[#85869C]">
                    {isSelected ? 'Selected plan' : 'Click to select'}
                  </span>
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${
                      isSelected
                        ? 'border-[#7C5DFA] bg-[#7C5DFA] text-white dark:border-[#B9A4FA] dark:bg-[#B9A4FA] dark:text-[#10111A]'
                        : 'border-black/20 dark:border-white/25'
                    }`}
                  >
                    {isSelected && <Check className="h-3 w-3" />}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Checkout Card */}
        <section className="glass-panel mt-6 rounded-3xl border border-black/10 p-6 dark:border-white/10">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-semibold text-[#10111A] dark:text-[#F4EFFF]">
                {entitlement.isPlusActive
                  ? `Extend with ${selectedPlan.name}`
                  : `Activate ${selectedPlan.name}`}
              </h2>
              <p className="mt-1 text-xs text-[#5A5B70] dark:text-[#85869C]">
                One-time UPI, card, or netbanking checkout via Razorpay · No hidden auto-debits.
              </p>
              {!loadingStatus && !razorpayConfigured && (
                <p className="mt-2 text-xs font-medium text-[#6F4CE6] dark:text-[#D5C9FC]">
                  Merchant Key ID &amp; Secret are pending setup — checkout opens automatically once added in server environment.
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={processingCheckout}
              onClick={() => void handleCheckout()}
              className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#B9A4FA] px-7 text-sm font-semibold text-[#10111A] shadow-glow-sm transition hover:bg-[#D5C9FC] disabled:opacity-55"
            >
              <Crown className="h-4 w-4" />
              {processingCheckout
                ? 'Opening Checkout...'
                : !firebaseUser
                  ? 'Sign in to Upgrade'
                  : `Continue · ₹${selectedPlan.amountInr}`}
            </button>
          </div>
        </section>

        {/* Transparent Comparison */}
        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          <div className="glass-panel rounded-3xl border border-black/10 p-6 dark:border-white/10">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#5A5B70] dark:text-[#85869C]">
              <Sparkles className="h-4 w-4 text-[#7C5DFA] dark:text-[#B9A4FA]" />
              Always Free on FindOne
            </h3>
            <ul className="mt-4 space-y-2.5 text-xs text-[#5A5B70] dark:text-[#C7C8DC]">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Unlimited AI goal matching with real members &amp; companions</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Role (Student, Worker, Founder), pace &amp; schedule filters</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Private connections, audio/video messaging &amp; weekly goals</span>
              </li>
            </ul>
          </div>

          <div className="glass-panel rounded-3xl border border-[#B9A4FA]/25 p-6">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#7C5DFA] dark:text-[#B9A4FA]">
              <SlidersHorizontal className="h-4 w-4" />
              Included in 3-Day Trial &amp; Plus
            </h3>
            <ul className="mt-4 space-y-2.5 text-xs text-[#10111A] dark:text-[#D5C9FC]">
              <li className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                <span>Filter by all 36 Indian states/UTs or 35+ countries</span>
              </li>
              <li className="flex items-start gap-2">
                <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                <span>Gender preference filter &amp; 1-tap Near My State discovery</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C5DFA] dark:text-[#B9A4FA]" />
                <span>IP region verification indicator without exposing raw IPs</span>
              </li>
            </ul>
          </div>
        </section>
      </div>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        headline="Upgrade with your account."
        subheadline="Sign in so your FindOne Plus membership stays synced across devices."
        onSuccess={() => setAuthModalOpen(false)}
      />
    </AppShell>
  );
}
