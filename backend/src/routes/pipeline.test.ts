import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';

describe('Express API pipeline endpoints', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('serves health, location, billing status, and protected 401 endpoints cleanly without 403', async () => {
    const [healthRes, locRes, countriesRes, billingRes, meRes, connRes] = await Promise.all([
      fetch(`${baseUrl}/api/health`),
      fetch(`${baseUrl}/api/location/detect`),
      fetch(`${baseUrl}/api/location/countries`),
      fetch(`${baseUrl}/api/billing/status`),
      fetch(`${baseUrl}/api/profile/me`),
      fetch(`${baseUrl}/api/connections`),
    ]);

    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { status: string };
    expect(health.status).toBe('ok');

    expect(locRes.status).toBe(200);
    expect(countriesRes.status).toBe(200);

    expect(billingRes.status).toBe(200);
    const billing = (await billingRes.json()) as { plans: unknown[] };
    expect(Array.isArray(billing.plans)).toBe(true);
    expect(billing.plans.length).toBeGreaterThanOrEqual(2);

    // Unauthenticated protected endpoints should return 401 JSON (never 403)
    expect(meRes.status).toBe(401);
    expect(connRes.status).toBe(401);
  });

  it('runs match discover -> skip -> reset-skipped pipeline cleanly', async () => {
    const discoverRes = await fetch(`${baseUrl}/api/match/discover`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-findone-client-id': 'pipeline-test-client',
      },
      body: JSON.stringify({
        displayName: 'Test Explorer',
        age: 24,
        gender: 'male',
        roleStatus: 'worker',
        goalsText: 'Build meaningful developer tools and collaborate with fellow builders.',
        experienceText: '3 years TypeScript',
        interests: ['AI', 'Design'],
        connectionPreferences: ['Someone with similar goals'],
        commitmentLevel: 'steady',
        availability: 'weekends',
        ageGroup: 'adult_18_plus',
        excludeUserIds: [],
      }),
    });

    expect(discoverRes.status).toBe(200);
    const body = (await discoverRes.json()) as {
      match: { userId: string; displayName: string } | null;
      hasMore: boolean;
    };
    expect(body).toHaveProperty('hasMore');

    if (body.match?.userId) {
      const skipRes = await fetch(`${baseUrl}/api/match/skip`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-findone-client-id': 'pipeline-test-client',
        },
        body: JSON.stringify({ targetUserId: body.match.userId }),
      });
      expect(skipRes.status).toBe(200);
    }

    const resetRes = await fetch(`${baseUrl}/api/match/reset-skipped`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-findone-client-id': 'pipeline-test-client',
      },
    });
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toEqual({ cleared: true });
  });

  it('rejects malformed goals gracefully with 400 JSON instead of 403 or 500', async () => {
    const res = await fetch(`${baseUrl}/api/match/discover`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goalsText: 'short' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('goals');
  });
});
