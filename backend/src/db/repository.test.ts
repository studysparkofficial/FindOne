import { describe, expect, it } from 'vitest';
import type { DiscoverableCandidate } from '../types/domain.js';
import {
  blockUser,
  clearSkippedProfiles,
  createConnectionRequest,
  createNotification,
  deleteConversationGoal,
  ensureUserByFirebaseUid,
  getBlockDirectionForPair,
  getConversationGoal,
  getExcludedUserIdsForUser,
  getProfileByUserId,
  getSeenAiExposures,
  listBlockedUsers,
  listConnectionsForUser,
  listDiscoverableCandidates,
  listNotifications,
  markAllNotificationsRead,
  matchesDiscoverFilters,
  recordAiExposure,
  recordSkippedProfile,
  unblockUser,
  updateConnectionRequestStatus,
  updateUserDemographics,
  upsertConversationGoal,
  upsertProfile,
} from './repository.js';

function makeCand(overrides: Partial<DiscoverableCandidate> = {}): DiscoverableCandidate {
  return {
    userId: 'cand-test',
    firebaseUid: 'fb-cand-test',
    age: 24,
    ageGroup: 'adult_18_plus',
    gender: 'male',
    roleStatus: 'worker',
    displayName: 'Rohan',
    avatarUrl: null,
    avatarType: 'generated',
    goalsText: 'Build an indie SaaS with React and PostgreSQL',
    experienceText: '3 years fullstack',
    interests: ['TypeScript', 'Design'],
    connectionPreferences: ['A startup co-founder'],
    commitmentLevel: 'deep',
    availability: 'weekends',
    preferredLanguage: 'en',
    showOnlineStatus: true,
    embedding: null,
    ...overrides,
  };
}

describe('Repository discovery filters, blocks, skipped reset, notifications & shared goals', () => {
  it('filters candidates accurately by gender, roleStatus, commitment, availability, lookingFor, and interest', () => {
    const candidate = makeCand();

    expect(
      matchesDiscoverFilters(candidate, {
        gender: 'male',
        roleStatus: 'worker',
        commitmentLevel: 'deep',
        availability: 'weekends',
        lookingFor: 'co-founder',
        interest: 'typescript',
      }),
    ).toBe(true);

    expect(matchesDiscoverFilters(candidate, { gender: 'female' })).toBe(false);
    expect(matchesDiscoverFilters(candidate, { roleStatus: 'student' })).toBe(false);
    expect(matchesDiscoverFilters(candidate, { commitmentLevel: 'casual' })).toBe(false);
    expect(matchesDiscoverFilters(candidate, { availability: 'evenings' })).toBe(false);
    expect(matchesDiscoverFilters(makeCand({ availability: 'flexible' }), { availability: 'evenings' })).toBe(
      true,
    );
    expect(matchesDiscoverFilters(candidate, { lookingFor: 'mentor' })).toBe(false);
    expect(matchesDiscoverFilters(candidate, { interest: 'cooking' })).toBe(false);
  });

  it('respects country, state, hidden visibility, and minor state-hiding rules in location filters', () => {
    const delhiAdult = makeCand({
      country: 'India',
      state: 'Delhi',
      locationVisibility: 'state_country',
      ageGroup: 'adult_18_plus',
    });
    expect(matchesDiscoverFilters(delhiAdult, { country: 'India', state: 'Delhi' })).toBe(true);
    expect(matchesDiscoverFilters(delhiAdult, { country: 'India', state: 'Maharashtra' })).toBe(false);
    expect(matchesDiscoverFilters(delhiAdult, { country: 'Canada' })).toBe(false);

    const hiddenCand = makeCand({
      country: 'India',
      state: 'Delhi',
      locationVisibility: 'hidden',
    });
    expect(matchesDiscoverFilters(hiddenCand, { country: 'India' })).toBe(false);

    const minorCand = makeCand({
      age: 16,
      ageGroup: 'minor_13_17',
      country: 'India',
      state: 'Delhi',
      locationVisibility: 'state_country',
    });
    expect(matchesDiscoverFilters(minorCand, { country: 'India' })).toBe(true);
    expect(matchesDiscoverFilters(minorCand, { country: 'India', state: 'Delhi' })).toBe(false);
  });

  it('syncs registration age, ageGroup, and gender onto user and profile', async () => {
    const user = await ensureUserByFirebaseUid({
      firebaseUid: `test-demo-${Date.now()}`,
      email: null,
      emailVerified: false,
    });
    const updated = await updateUserDemographics(user.id, {
      age: 16,
      ageGroup: 'minor_13_17',
      gender: 'female',
    });
    expect(updated?.age).toBe(16);
    expect(updated?.ageGroup).toBe('minor_13_17');
    expect(updated?.gender).toBe('female');

    await upsertProfile(user.id, {
      displayName: 'Minor Demo',
      avatarUrl: null,
      avatarType: 'generated',
      age: 16,
      gender: 'female',
      roleStatus: 'student',
      goalsText: 'Learning algorithms and competitive programming.',
      experienceText: '',
      interests: ['Algorithms'],
      connectionPreferences: ['A learning partner'],
      commitmentLevel: 'steady',
      availability: 'weekends',
      preferredLanguage: 'en',
      isDiscoverable: true,
      consentDiscoverable: true,
      consentAiMatching: true,
      showOnlineStatus: true,
      embedding: null,
      embeddingModel: null,
    });

    const savedProfile = await getProfileByUserId(user.id);
    expect(savedProfile?.age).toBe(16);
    expect(savedProfile?.gender).toBe('female');
    expect(savedProfile?.roleStatus).toBe('student');
  });

  it('resets skipped profiles without clearing blocks, and lists/unblocks blocked accounts', async () => {
    const viewer = await ensureUserByFirebaseUid({
      firebaseUid: `test-viewer-${Date.now()}`,
      email: null,
      emailVerified: false,
    });
    const skippedTarget = await ensureUserByFirebaseUid({
      firebaseUid: `test-skip-${Date.now()}`,
      email: null,
      emailVerified: false,
    });
    const blockedTarget = await ensureUserByFirebaseUid({
      firebaseUid: `test-block-${Date.now()}`,
      email: null,
      emailVerified: false,
    });

    await upsertProfile(blockedTarget.id, {
      displayName: 'Blocked Person',
      avatarUrl: null,
      avatarType: 'generated',
      goalsText: 'Testing block list',
      experienceText: '',
      interests: [],
      connectionPreferences: [],
      commitmentLevel: 'steady',
      availability: 'flexible',
      preferredLanguage: 'en',
      isDiscoverable: true,
      consentDiscoverable: true,
      consentAiMatching: true,
      showOnlineStatus: true,
      embedding: null,
      embeddingModel: null,
    });

    await recordSkippedProfile(viewer.id, skippedTarget.id);
    await blockUser(viewer.id, blockedTarget.id);

    const beforeReset = await getExcludedUserIdsForUser(viewer.id);
    expect(beforeReset.has(skippedTarget.id)).toBe(true);
    expect(beforeReset.has(blockedTarget.id)).toBe(true);

    const blockedList = await listBlockedUsers(viewer.id);
    expect(blockedList.some((b) => b.userId === blockedTarget.id)).toBe(true);

    await clearSkippedProfiles(viewer.id);
    const afterSkipReset = await getExcludedUserIdsForUser(viewer.id);
    expect(afterSkipReset.has(skippedTarget.id)).toBe(false);
    expect(afterSkipReset.has(blockedTarget.id)).toBe(true);

    await unblockUser(viewer.id, blockedTarget.id);
    const afterUnblock = await listBlockedUsers(viewer.id);
    expect(afterUnblock.some((b) => b.userId === blockedTarget.id)).toBe(false);
  });

  it('creates, updates, checks in, and deletes shared weekly goals', async () => {
    const convId = `conv-goal-${Date.now()}`;
    expect(await getConversationGoal(convId)).toBeNull();

    const created = await upsertConversationGoal({
      conversationId: convId,
      title: 'Finish landing page by Sunday',
      status: 'in_progress',
      createdByUid: 'uid-a',
    });
    expect(created.title).toBe('Finish landing page by Sunday');
    expect(created.status).toBe('in_progress');

    const checkedIn = await upsertConversationGoal({
      conversationId: convId,
      title: 'Finish landing page by Sunday',
      status: 'on_track',
      createdByUid: 'uid-a',
      lastCheckinByUid: 'uid-b',
      lastCheckinAt: new Date().toISOString(),
    });
    expect(checkedIn.status).toBe('on_track');
    expect(checkedIn.lastCheckinByUid).toBe('uid-b');

    await deleteConversationGoal(convId);
    expect(await getConversationGoal(convId)).toBeNull();
  });

  it('marks all notifications read for a user', async () => {
    const user = await ensureUserByFirebaseUid({
      firebaseUid: `test-notif-${Date.now()}`,
      email: null,
      emailVerified: false,
    });
    await createNotification({
      userId: user.id,
      type: 'connection_request',
      title: 'New request',
      body: 'Someone wants to connect',
    });
    await createNotification({
      userId: user.id,
      type: 'connection_accepted',
      title: 'Accepted',
      body: 'You can now chat',
    });

    const before = await listNotifications(user.id);
    expect(before.filter((n) => !n.isRead).length).toBeGreaterThanOrEqual(2);

    await markAllNotificationsRead(user.id);
    const after = await listNotifications(user.id);
    expect(after.every((n) => n.isRead)).toBe(true);
  });

  it('never records real users in AI exposure history and restores skipped real users on reset', async () => {
    const viewer = await ensureUserByFirebaseUid({
      firebaseUid: `test-real-viewer-${Date.now()}`,
      email: null,
      emailVerified: false,
    });
    const realCandidate = await ensureUserByFirebaseUid({
      firebaseUid: `test-real-cand-${Date.now()}`,
      email: null,
      emailVerified: false,
    });
    await upsertProfile(realCandidate.id, {
      displayName: 'Real Database User',
      avatarUrl: null,
      avatarType: 'generated',
      goalsText: 'Looking for genuine collaborators in climate tech and AI.',
      experienceText: '2 years building web products',
      interests: ['Climate Tech', 'AI'],
      connectionPreferences: ['Someone with similar goals'],
      commitmentLevel: 'steady',
      availability: 'weekends',
      preferredLanguage: 'en',
      isDiscoverable: true,
      consentDiscoverable: true,
      consentAiMatching: true,
      showOnlineStatus: true,
      embedding: null,
      embeddingModel: null,
    });

    const viewerKey = `user:${viewer.id}`;
    await recordAiExposure({ viewerKeys: [viewerKey], aiUserId: realCandidate.id });
    const seenAi = await getSeenAiExposures([viewerKey]);
    expect(seenAi.userIds.includes(realCandidate.id)).toBe(false);

    await recordSkippedProfile(viewer.id, realCandidate.id);
    const excludedWhileSkipped = await getExcludedUserIdsForUser(viewer.id);
    const whileSkipped = await listDiscoverableCandidates(
      null,
      50,
      [viewer.id, ...Array.from(excludedWhileSkipped)],
    );
    expect(whileSkipped.some((c) => c.userId === realCandidate.id)).toBe(false);

    await clearSkippedProfiles(viewer.id);
    const excludedAfterReset = await getExcludedUserIdsForUser(viewer.id);
    const afterReset = await listDiscoverableCandidates(
      null,
      50,
      [viewer.id, ...Array.from(excludedAfterReset)],
    );
    expect(afterReset.some((c) => c.userId === realCandidate.id)).toBe(true);
  });

  it('keeps accepted connections for WhatsApp/Telegram message history across block and unblock', async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const alice = await ensureUserByFirebaseUid({
      firebaseUid: `alice-${suffix}`,
      email: null,
      emailVerified: false,
    });
    const bob = await ensureUserByFirebaseUid({
      firebaseUid: `bob-${suffix}`,
      email: null,
      emailVerified: false,
    });

    await upsertProfile(alice.id, {
      displayName: 'Alice',
      avatarUrl: null,
      avatarType: 'generated',
      goalsText: 'Learning distributed systems.',
      experienceText: '',
      interests: ['Systems'],
      connectionPreferences: [],
      commitmentLevel: 'steady',
      availability: 'weekends',
      preferredLanguage: 'en',
      isDiscoverable: true,
      consentDiscoverable: true,
      consentAiMatching: true,
      showOnlineStatus: true,
      embedding: null,
      embeddingModel: null,
    });
    await upsertProfile(bob.id, {
      displayName: 'Bob',
      avatarUrl: null,
      avatarType: 'generated',
      goalsText: 'Building cloud apps.',
      experienceText: '',
      interests: ['Cloud'],
      connectionPreferences: [],
      commitmentLevel: 'steady',
      availability: 'weekends',
      preferredLanguage: 'en',
      isDiscoverable: true,
      consentDiscoverable: true,
      consentAiMatching: true,
      showOnlineStatus: true,
      embedding: null,
      embeddingModel: null,
    });

    const req = await createConnectionRequest({
      senderId: alice.id,
      recipientId: bob.id,
      introMessage: 'Hi Bob!',
    });
    await updateConnectionRequestStatus({
      id: req.id,
      status: 'accepted',
      conversationId: `conv-${suffix}`,
    });

    // Alice blocks Bob
    await blockUser(alice.id, bob.id);

    const aliceDir = await getBlockDirectionForPair(alice.id, bob.id);
    expect(aliceDir.blockedByMe).toBe(true);
    expect(aliceDir.blockedByMeAt).toBeTruthy();
    expect(aliceDir.blockedByOther).toBe(false);

    const bobDir = await getBlockDirectionForPair(bob.id, alice.id);
    expect(bobDir.blockedByMe).toBe(false);
    expect(bobDir.blockedByOther).toBe(true);

    const aliceConnsBlocked = await listConnectionsForUser(alice.id);
    const aliceBobConn = aliceConnsBlocked.find((c) => c.otherUser.userId === bob.id);
    expect(aliceBobConn?.blockedByMe).toBe(true);
    expect(aliceBobConn?.otherUser.showOnlineStatus).toBe(false);

    // Bob still keeps the conversation to send messages (stored while blocked), with subtle blocked flag
    const bobConnsBlocked = await listConnectionsForUser(bob.id);
    const bobAliceConn = bobConnsBlocked.find((c) => c.otherUser.userId === alice.id);
    expect(bobAliceConn?.blockedByMe).toBe(false);
    expect(bobAliceConn?.blockedByOther).toBe(true);
    expect(bobAliceConn?.otherUser.showOnlineStatus).toBe(false);

    // Alice unblocks Bob -> connection metadata clears immediately so stored messages appear
    await unblockUser(alice.id, bob.id);
    const aliceConnsUnblocked = await listConnectionsForUser(alice.id);
    const restored = aliceConnsUnblocked.find((c) => c.otherUser.userId === bob.id);
    expect(restored?.blockedByMe).toBe(false);
    expect(restored?.blockedByMeAt).toBeNull();

    const bobConnsUnblocked = await listConnectionsForUser(bob.id);
    const bobRestored = bobConnsUnblocked.find((c) => c.otherUser.userId === alice.id);
    expect(bobRestored?.blockedByOther).toBe(false);
  });
});
