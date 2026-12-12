export type AgeGroup = 'minor_13_17' | 'adult_18_plus' | 'unspecified';
export type Gender = 'female' | 'male' | 'non_binary' | 'prefer_not_to_say' | 'unspecified';
export type RoleStatus = 'student' | 'worker' | 'founder' | 'freelancer' | 'unspecified';
export type CommitmentLevel = 'casual' | 'steady' | 'deep' | 'unspecified';
export type Availability = 'flexible' | 'weekdays' | 'weekends' | 'evenings' | 'unspecified';
export type AvatarType = 'uploaded' | 'generated';
export type ConnectionRequestStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn';
export type WeeklyGoalStatus = 'in_progress' | 'on_track' | 'completed';
export type LocationVisibility = 'state_country' | 'country_only' | 'hidden';
export type PlanTier = 'free' | 'plus';
export type BillingPlanId = 'plus_monthly' | 'plus_quarterly' | 'plus_annual';

export interface EntitlementInfo {
  planTier: PlanTier;
  effectiveTier: 'free' | 'trial' | 'plus';
  isTrialActive: boolean;
  isPlusActive: boolean;
  canUsePremiumFilters: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialHoursRemaining: number;
  trialDaysRemaining: number;
  plusExpiresAt: string | null;
}

export interface ProfilePrompt {
  question: string;
  answer: string;
}

export interface DiscoverFilters {
  gender?: Gender;
  roleStatus?: RoleStatus;
  commitmentLevel?: CommitmentLevel;
  availability?: Availability;
  lookingFor?: string;
  interest?: string;
  country?: string;
  state?: string;
}

export interface SharedGoalRecord {
  conversationId: string;
  title: string;
  status: WeeklyGoalStatus;
  createdByUid: string;
  lastCheckinByUid: string | null;
  lastCheckinAt: string | null;
  updatedAt: string;
}

export interface BlockedUserRecord {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  blockedAt: string;
}

export interface UserRecord {
  id: string;
  firebaseUid: string;
  email: string | null;
  emailVerified: boolean;
  age: number | null;
  ageGroup: AgeGroup;
  gender: Gender;
  planTier: PlanTier;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  plusExpiresAt: string | null;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileRecord {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  age: number | null;
  gender: Gender;
  roleStatus: RoleStatus;
  country?: string;
  state?: string;
  city?: string;
  locationVisibility?: LocationVisibility;
  regionVerified?: boolean;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: CommitmentLevel;
  availability: Availability;
  preferredLanguage: string;
  profilePrompts: ProfilePrompt[];
  isDiscoverable: boolean;
  consentDiscoverable: boolean;
  consentAiMatching: boolean;
  showOnlineStatus: boolean;
  embedding: number[] | null;
  embeddingModel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoverableCandidate {
  userId: string;
  firebaseUid: string;
  age: number | null;
  ageGroup: AgeGroup;
  gender: Gender;
  roleStatus: RoleStatus;
  country?: string;
  state?: string;
  locationVisibility?: LocationVisibility;
  regionVerified?: boolean;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: CommitmentLevel;
  availability: Availability;
  preferredLanguage: string;
  profilePrompts?: ProfilePrompt[];
  activeToday?: boolean;
  showOnlineStatus: boolean;
  embedding: number[] | null;
  vectorSimilarity?: number;
}

export interface PublicMatchResult {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  age?: number | null;
  gender?: Gender;
  roleStatus?: RoleStatus;
  country?: string;
  state?: string;
  regionVerified?: boolean;
  goalsText: string;
  experienceText: string;
  sharedInterests: string[];
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel?: CommitmentLevel;
  availability?: Availability;
  profilePrompts?: ProfilePrompt[];
  activeToday?: boolean;
  whyConnect: string;
}

export interface ConnectionRequestRecord {
  id: string;
  senderId: string;
  recipientId: string;
  introMessage: string;
  status: ConnectionRequestStatus;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
}

export interface MatchingWeights {
  goal: number;
  interests: number;
  commitment: number;
  experience: number;
  availability: number;
}
