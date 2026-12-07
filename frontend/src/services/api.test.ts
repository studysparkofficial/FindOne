import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiRequestError,
  detectMyLocation,
  discoverMatch,
  sendConnectionRequest,
} from './api';
import { DEFAULT_ONBOARDING_DRAFT } from '../types';

describe('API client error handling & pipeline resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('surfaces HTTP 402 PLUS_REQUIRED metadata cleanly in discoverMatch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: 'Trial ended',
          code: 'PLUS_REQUIRED',
          upgradeRequired: true,
          teaserCount: 4,
          entitlement: {
            planTier: 'free',
            effectiveTier: 'free',
            isTrialActive: false,
            isPlusActive: false,
            canUsePremiumFilters: false,
            trialStartedAt: null,
            trialEndsAt: null,
            trialHoursRemaining: 0,
            trialDaysRemaining: 0,
            plusExpiresAt: null,
          },
        }),
        {
          status: 402,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    await expect(
      discoverMatch({
        draft: {
          ...DEFAULT_ONBOARDING_DRAFT,
          goalsText: 'Build an AI learning platform with a partner.',
        },
        filters: { gender: 'female', country: 'India', state: 'Delhi' },
      }),
    ).rejects.toMatchObject({
      name: 'ApiRequestError',
      status: 402,
      code: 'PLUS_REQUIRED',
      upgradeRequired: true,
      teaserCount: 4,
      message: 'Trial ended',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry POST requests on 403 HTML and provides actionable session guidance', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html><head><title>403 Forbidden</title></head><body><h1>403 Forbidden</h1></body></html>', {
        status: 403,
        headers: { 'content-type': 'text/html' },
      }),
    );

    let caught: unknown;
    try {
      await sendConnectionRequest('11111111-1111-4111-8111-111111111101', 'Hello!');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiRequestError);
    expect(caught).toMatchObject({
      status: 403,
      code: 'PROXY_FORBIDDEN',
    });
    expect((caught as Error).message).toContain('preview session expired');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries GET requests once when receiving 503 HTML warmup page', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('<html><body>Warming up</body></html>', {
          status: 503,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            detected: true,
            country: 'India',
            state: 'Delhi',
            city: 'New Delhi',
            source: 'ip',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );

    const loc = await detectMyLocation();
    expect(loc.country).toBe('India');
    expect(loc.state).toBe('Delhi');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('omits short/empty goalsText when sending draft to discoverMatch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ match: null, hasMore: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await discoverMatch({
      draft: {
        ...DEFAULT_ONBOARDING_DRAFT,
        goalsText: '',
      },
    });

    const bodyStr = String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}');
    const parsed = JSON.parse(bodyStr) as Record<string, unknown>;
    expect(parsed.goalsText).toBeUndefined();
  });
});
