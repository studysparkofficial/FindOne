import { describe, expect, it } from 'vitest';
import type { AiChatScheduleRecord } from '../../db/repository.js';
import {
  computeReplyScheduleDecision,
  deferOutOfQuietHours,
  isQuietHoursIst,
  pickFollowUpProactiveDelayMs,
  pickInitialProactiveDelayMs,
  pickOfflineDurationMs,
  sanitizeHumanReplyText,
  splitIntoHumanBubbles,
} from './personaChat.js';

describe('AI Persona Human Chat Style & Offline Pacing', () => {
  it('strips brackets, parentheses, roleplay asterisks, em-dashes, and trims long paragraphs', () => {
    const raw =
      "Hey!! (smiling) [at library right now] *laughs* I'm from Delhi — North Campus side! Surviving on iced coffee today. How is your week going so far? Also tell me what projects you are building right now because I would love to hear everything about it.";
    const cleaned = sanitizeHumanReplyText(raw);

    expect(cleaned).not.toMatch(/[()[\]{}*—–]/);
    expect(cleaned.length).toBeLessThanOrEqual(165);
    expect(cleaned).toContain('Delhi');
  });

  it('picks offline durations across 1-2 hours and 2-3 hours', () => {
    const oneHourMs = 60 * 60 * 1000;
    const twoHoursMs = 120 * 60 * 1000;
    const threeHoursMs = 180 * 60 * 1000;

    // rand < 0.5 selects 1-2 hours
    const shortBreak = pickOfflineDurationMs(() => 0.25);
    expect(shortBreak).toBeGreaterThanOrEqual(oneHourMs);
    expect(shortBreak).toBeLessThan(twoHoursMs);

    // rand >= 0.5 selects 2-3 hours
    const longBreak = pickOfflineDurationMs(() => 0.75);
    expect(longBreak).toBeGreaterThanOrEqual(twoHoursMs);
    expect(longBreak).toBeLessThanOrEqual(threeHoursMs);
  });

  it('replies quickly on first message, stays offline during 1-3h break, and resets proactive state', () => {
    const t0 = Date.UTC(2026, 11, 5, 10, 0, 0);

    // 1. First message in conversation -> quick active reply
    const first = computeReplyScheduleDecision({
      existing: null,
      nowMs: t0,
      rand: () => 0.5,
    });
    expect(first.status).toBe('available');
    expect(first.isOfflineDelay).toBe(false);
    expect(first.proactiveCount).toBe(0);
    expect(first.nextProactiveAtIso).toBeNull();
    expect(first.delayMs).toBeGreaterThanOrEqual(4500);
    expect(first.delayMs).toBeLessThanOrEqual(20000);

    // 2. While offline for 2 hours -> delays reply until after offlineUntil
    const twoHoursLater = new Date(t0 + 2 * 60 * 60 * 1000).toISOString();
    const offlineRecord: AiChatScheduleRecord = {
      conversationId: 'conv-1',
      aiUid: 'ai-persona-1',
      humanUid: 'user-1',
      humanDisplayName: 'Anshul',
      status: 'offline',
      offlineUntil: twoHoursLater,
      sessionRepliesSent: 0,
      sessionReplyLimit: 2,
      pendingReplyAt: null,
      returnedFromOffline: false,
      proactiveCount: 2,
      nextProactiveAt: twoHoursLater,
      lastHumanMsgAt: new Date(t0 - 60_000).toISOString(),
      updatedAt: new Date(t0).toISOString(),
    };

    const duringBreak = computeReplyScheduleDecision({
      existing: offlineRecord,
      nowMs: t0 + 5 * 60 * 1000,
      rand: () => 0.4,
    });
    expect(duringBreak.status).toBe('offline');
    expect(duringBreak.isOfflineDelay).toBe(true);
    expect(duringBreak.returnedFromOffline).toBe(true);
    expect(duringBreak.proactiveCount).toBe(0);
    expect(duringBreak.nextProactiveAtIso).toBeNull();
    expect(new Date(duringBreak.pendingReplyAtIso).getTime()).toBeGreaterThan(
      new Date(twoHoursLater).getTime(),
    );

    // Sending another message 10 mins later keeps the same scheduled return time
    const followUpWhileOffline = computeReplyScheduleDecision({
      existing: {
        ...offlineRecord,
        pendingReplyAt: duringBreak.pendingReplyAtIso,
      },
      nowMs: t0 + 15 * 60 * 1000,
      rand: () => 0.9,
    });
    expect(followUpWhileOffline.pendingReplyAtIso).toBe(duringBreak.pendingReplyAtIso);

    // 3. After offlineUntil has elapsed -> resumes available with fresh session
    const afterBreak = computeReplyScheduleDecision({
      existing: offlineRecord,
      nowMs: t0 + 2 * 60 * 60 * 1000 + 60_000,
      rand: () => 0.3,
    });
    expect(afterBreak.status).toBe('available');
    expect(afterBreak.isOfflineDelay).toBe(false);
    expect(afterBreak.sessionRepliesSent).toBe(0);
    expect(afterBreak.returnedFromOffline).toBe(true);
    expect(afterBreak.proactiveCount).toBe(0);
  });

  it('occasionally splits two short sentences into two bubbles', () => {
    const shortTwo = 'North campus side! What about you?';
    expect(splitIntoHumanBubbles(shortTwo, () => 0.05)).toEqual([
      'North campus side!',
      'What about you?',
    ]);
    expect(splitIntoHumanBubbles(shortTwo, () => 0.5)).toEqual([shortTwo]);
    expect(splitIntoHumanBubbles('Just grabbing chai right now', () => 0.01)).toEqual([
      'Just grabbing chai right now',
    ]);
  });

  it('defers proactive check-ins scheduled during late night IST (1 AM - 7 AM) to morning', () => {
    // 2:30 AM IST is 21:00 UTC previous day
    const lateNightUtc = Date.UTC(2026, 11, 5, 21, 0, 0);
    expect(isQuietHoursIst(lateNightUtc)).toBe(true);

    const shiftedMs = deferOutOfQuietHours(lateNightUtc, () => 0.5);
    expect(isQuietHoursIst(shiftedMs)).toBe(false);
    expect(shiftedMs).toBeGreaterThan(lateNightUtc);

    // 2:30 PM IST is 09:00 UTC same day
    const afternoonUtc = Date.UTC(2026, 11, 5, 9, 0, 0);
    expect(isQuietHoursIst(afternoonUtc)).toBe(false);
    expect(deferOutOfQuietHours(afternoonUtc, () => 0.5)).toBe(afternoonUtc);
  });

  it('picks realistic proactive opener and follow-up intervals', () => {
    const openerMs = pickInitialProactiveDelayMs(() => 0.5);
    expect(openerMs).toBeGreaterThanOrEqual(8 * 60_000);
    expect(openerMs).toBeLessThanOrEqual(23 * 60_000);

    const firstFollowUpMs = pickFollowUpProactiveDelayMs(0, () => 0.5);
    expect(firstFollowUpMs).toBeGreaterThanOrEqual(4 * 60 * 60_000);
    expect(firstFollowUpMs).toBeLessThanOrEqual(12 * 60 * 60_000);

    const secondFollowUpMs = pickFollowUpProactiveDelayMs(1, () => 0.5);
    expect(secondFollowUpMs).toBeGreaterThanOrEqual(8 * 60 * 60_000);
    expect(secondFollowUpMs).toBeLessThanOrEqual(18 * 60 * 60_000);
  });
});

