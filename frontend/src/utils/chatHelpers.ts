import type { ChatMessage } from '../types';

/**
 * Computes the next reactions map enforcing strictly ONE emoji per user per message.
 * - If the user already selected `emoji`, clicking it removes the reaction.
 * - If the user selected another emoji earlier, it removes the user from that emoji
 *   and switches their reaction to the newly chosen `emoji`.
 */
export function computeSingleEmojiReactions(
  currentReactions: Record<string, string[]> | undefined | null,
  userUid: string,
  emoji: string,
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  let wasAlreadySelected = false;

  if (currentReactions) {
    for (const [key, rawUids] of Object.entries(currentReactions)) {
      if (!Array.isArray(rawUids)) continue;
      const cleanUids = Array.from(
        new Set(rawUids.filter((id): id is string => typeof id === 'string')),
      );
      if (key === emoji && cleanUids.includes(userUid)) {
        wasAlreadySelected = true;
      }
      const withoutUser = cleanUids.filter((id) => id !== userUid);
      if (withoutUser.length > 0) {
        next[key] = withoutUser;
      }
    }
  }

  if (!wasAlreadySelected) {
    next[emoji] = [...(next[emoji] ?? []), userUid];
  }

  return next;
}

/**
 * Returns the single emoji reaction currently placed by `userUid` on a message, or null.
 */
export function getUserSelectedReaction(
  reactions: Record<string, string[]> | undefined | null,
  userUid: string | undefined | null,
): string | null {
  if (!reactions || !userUid) return null;
  for (const [emoji, uids] of Object.entries(reactions)) {
    if (Array.isArray(uids) && uids.includes(userUid)) {
      return emoji;
    }
  }
  return null;
}

/**
 * WhatsApp/Telegram-style visibility check for blocked threads:
 * - When `isBlockedByMe` is false (not blocked or unblocked), ALL stored messages are visible.
 * - While `isBlockedByMe` is true, messages sent by the blocked contact during the block period
 *   (flagged in `hiddenForUids` or created at/after `blockedSinceMs`) remain hidden until unblocked.
 */
export function isMessageHiddenByBlock(
  message: Pick<ChatMessage, 'senderUid' | 'hiddenForUids' | 'createdAt'>,
  viewerUid: string | undefined | null,
  isBlockedByMe: boolean,
  blockedSinceMs: number | null,
): boolean {
  if (!isBlockedByMe || !viewerUid) return false;
  if (message.senderUid === viewerUid) return false;
  if (Array.isArray(message.hiddenForUids) && message.hiddenForUids.includes(viewerUid)) {
    return true;
  }
  if (typeof blockedSinceMs === 'number' && blockedSinceMs > 0 && message.createdAt >= blockedSinceMs) {
    return true;
  }
  return false;
}

/**
 * Checks whether an outgoing message from `viewerUid` to `recipientUid` was held back
 * because the recipient blocked the sender (for displaying a subtle delivery cue).
 */
export function isOutgoingMessageBlocked(
  message: Pick<ChatMessage, 'senderUid' | 'hiddenForUids' | 'createdAt' | 'uploadStatus' | 'readBy'>,
  viewerUid: string | undefined | null,
  recipientUid: string | undefined | null,
  isBlockedByOther: boolean,
  blockedByOtherSinceMs: number | null,
): boolean {
  if (!viewerUid || !recipientUid) return false;
  if (message.senderUid !== viewerUid || message.uploadStatus) return false;
  if (Array.isArray(message.hiddenForUids) && message.hiddenForUids.includes(recipientUid)) {
    return true;
  }
  if (
    isBlockedByOther &&
    typeof blockedByOtherSinceMs === 'number' &&
    blockedByOtherSinceMs > 0 &&
    !message.readBy?.includes(recipientUid) &&
    message.createdAt >= blockedByOtherSinceMs
  ) {
    return true;
  }
  return false;
}
