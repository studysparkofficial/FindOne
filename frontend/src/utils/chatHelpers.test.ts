import { describe, expect, it } from 'vitest';
import {
  computeSingleEmojiReactions,
  getUserSelectedReaction,
  isMessageHiddenByBlock,
  isOutgoingMessageBlocked,
} from './chatHelpers';

describe('computeSingleEmojiReactions', () => {
  it('adds an emoji when the user has not reacted yet', () => {
    const result = computeSingleEmojiReactions({}, 'u1', '❤️');
    expect(result).toEqual({ '❤️': ['u1'] });
    expect(getUserSelectedReaction(result, 'u1')).toBe('❤️');
  });

  it('switches emojis when selecting a different emoji, keeping only one per user', () => {
    const step1 = computeSingleEmojiReactions({ '👍': ['u2'] }, 'u1', '❤️');
    expect(step1).toEqual({ '👍': ['u2'], '❤️': ['u1'] });

    const step2 = computeSingleEmojiReactions(step1, 'u1', '🔥');
    expect(step2).toEqual({ '👍': ['u2'], '🔥': ['u1'] });
    expect(step2['❤️']).toBeUndefined();
    expect(getUserSelectedReaction(step2, 'u1')).toBe('🔥');
    expect(getUserSelectedReaction(step2, 'u2')).toBe('👍');
  });

  it('removes the emoji when clicking the already-selected emoji', () => {
    const step1 = computeSingleEmojiReactions({ '😂': ['u1', 'u2'] }, 'u1', '😂');
    expect(step1).toEqual({ '😂': ['u2'] });
    expect(getUserSelectedReaction(step1, 'u1')).toBeNull();

    const step2 = computeSingleEmojiReactions(step1, 'u2', '😂');
    expect(step2).toEqual({});
  });
});

describe('isMessageHiddenByBlock', () => {
  const blockedAt = 1_700_000_010_000;

  it('hides incoming messages sent during block via hiddenForUids or timestamp while keeping pre-block history', () => {
    expect(
      isMessageHiddenByBlock(
        { senderUid: 'other', hiddenForUids: [], createdAt: blockedAt - 5000 },
        'me',
        true,
        blockedAt,
      ),
    ).toBe(false);

    expect(
      isMessageHiddenByBlock(
        { senderUid: 'other', hiddenForUids: ['me'], createdAt: blockedAt - 1000 },
        'me',
        true,
        blockedAt,
      ),
    ).toBe(true);

    expect(
      isMessageHiddenByBlock(
        { senderUid: 'other', hiddenForUids: [], createdAt: blockedAt + 2000 },
        'me',
        true,
        blockedAt,
      ),
    ).toBe(true);
  });

  it('reveals all stored messages once unblocked', () => {
    expect(
      isMessageHiddenByBlock(
        { senderUid: 'other', hiddenForUids: ['me'], createdAt: blockedAt + 2000 },
        'me',
        false,
        null,
      ),
    ).toBe(false);
  });
});

describe('isOutgoingMessageBlocked', () => {
  const blockedAt = 1_700_000_050_000;

  it('flags outgoing messages flagged in hiddenForUids or sent after block timestamp', () => {
    expect(
      isOutgoingMessageBlocked(
        { senderUid: 'bob', hiddenForUids: ['alice'], createdAt: blockedAt - 100, readBy: ['bob'] },
        'bob',
        'alice',
        true,
        blockedAt,
      ),
    ).toBe(true);

    expect(
      isOutgoingMessageBlocked(
        { senderUid: 'bob', hiddenForUids: [], createdAt: blockedAt + 500, readBy: ['bob'] },
        'bob',
        'alice',
        true,
        blockedAt,
      ),
    ).toBe(true);

    // Pre-block delivered message stays normal
    expect(
      isOutgoingMessageBlocked(
        { senderUid: 'bob', hiddenForUids: [], createdAt: blockedAt - 5000, readBy: ['bob'] },
        'bob',
        'alice',
        true,
        blockedAt,
      ),
    ).toBe(false);
  });

  it('clears blocked cue once hiddenForUids is cleared and unblocked', () => {
    expect(
      isOutgoingMessageBlocked(
        { senderUid: 'bob', hiddenForUids: [], createdAt: blockedAt + 500, readBy: ['bob'] },
        'bob',
        'alice',
        false,
        null,
      ),
    ).toBe(false);
  });
});
