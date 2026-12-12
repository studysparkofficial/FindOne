export type AgeGroup = 'minor_13_17' | 'adult_18_plus' | 'unspecified';
export type Gender = 'female' | 'male' | 'non_binary' | 'prefer_not_to_say' | 'unspecified';
export type RoleStatus = 'student' | 'worker' | 'founder' | 'freelancer' | 'unspecified';
export type CommitmentLevel = 'casual' | 'steady' | 'deep' | 'unspecified';
export type Availability = 'flexible' | 'weekdays' | 'weekends' | 'evenings' | 'unspecified';
export type AvatarType = 'uploaded' | 'generated';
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

export interface PlusPlanInfo {
  id: BillingPlanId;
  name: string;
  tagline: string;
  originalAmountInr?: number;
  amountInr: number;
  amountPaise: number;
  discountPercent?: number;
  approxUsd: string;
  durationDays: number;
  bonusDays?: number;
  badge: string | null;
  features: string[];
}

export interface SeasonalOfferInfo {
  active: boolean;
  id: string;
  title: string;
  subtitle: string;
  endsAt: string;
  featuredPromoCodes: Array<{ code: string; label: string }>;
}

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

export interface DetectedLocation {
  detected: boolean;
  country: string | null;
  state: string | null;
  city: string | null;
  source: 'header' | 'geoip' | 'local';
}

export const GENDER_LABELS: Record<Gender, string> = {
  female: 'Female',
  male: 'Male',
  non_binary: 'Non-binary',
  prefer_not_to_say: 'Prefer not to say',
  unspecified: 'Not specified',
};

export const ROLE_STATUS_LABELS: Record<RoleStatus, string> = {
  student: 'Student',
  worker: 'Working Professional',
  founder: 'Founder / Builder',
  freelancer: 'Freelancer / Creative',
  unspecified: 'Not specified',
};

export const CONNECTION_PREFERENCES = [
  'Someone with similar goals',
  'A learning partner',
  'An accountability partner',
  'A startup co-founder',
  'A creative collaborator',
  'A mentor',
  'A meaningful friend',
  'Someone with complementary skills',
] as const;

export const PROFILE_PROMPT_QUESTIONS = [
  'Currently obsessed with...',
  'Ask me about...',
  'Best chai/coffee spot in town...',
  'A goal I am chasing this month...',
  'Weekend reset looks like...',
  'One skill I am learning right now...',
] as const;

export const QUICK_REACTION_EMOJIS = ['❤️', '😂', '👍', '🔥'] as const;
export type QuickReactionEmoji = (typeof QUICK_REACTION_EMOJIS)[number];

export interface ProfilePrompt {
  question: string;
  answer: string;
}

export interface DiscoverFilters {
  gender?: 'female' | 'male' | 'non_binary';
  roleStatus?: 'student' | 'worker' | 'founder' | 'freelancer';
  commitmentLevel?: Exclude<CommitmentLevel, 'unspecified'>;
  availability?: Exclude<Availability, 'unspecified'>;
  lookingFor?: string;
  interest?: string;
  country?: string;
  state?: string;
}

export type WeeklyGoalStatus = 'in_progress' | 'on_track' | 'completed';

export interface SharedWeeklyGoal {
  conversationId: string;
  title: string;
  status: WeeklyGoalStatus;
  createdByUid: string;
  lastCheckinByUid: string | null;
  lastCheckinAt: string | null;
  updatedAt: string;
}

export interface BlockedUserItem {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  blockedAt: string;
}

export interface OnboardingDraft {
  displayName: string;
  avatarUrl: string | null;
  avatarPreviewDataUrl: string | null;
  avatarType: AvatarType;
  age?: number | null;
  gender?: Gender;
  roleStatus?: RoleStatus;
  country?: string;
  state?: string;
  city?: string;
  locationVisibility?: LocationVisibility;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: CommitmentLevel;
  availability: Availability;
  ageGroup: AgeGroup;
  profilePrompts?: ProfilePrompt[];
}

export const DEFAULT_ONBOARDING_DRAFT: OnboardingDraft = {
  displayName: '',
  avatarUrl: null,
  avatarPreviewDataUrl: null,
  avatarType: 'generated',
  age: null,
  gender: 'unspecified',
  roleStatus: 'unspecified',
  country: '',
  state: '',
  city: '',
  locationVisibility: 'state_country',
  goalsText: '',
  experienceText: '',
  interests: [],
  connectionPreferences: [],
  commitmentLevel: 'unspecified',
  availability: 'unspecified',
  ageGroup: 'adult_18_plus',
  profilePrompts: [],
};

export interface MatchProfile {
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

export interface UserProfile {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  age?: number | null;
  gender?: Gender;
  roleStatus?: RoleStatus;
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
  profilePrompts?: ProfilePrompt[];
  isDiscoverable: boolean;
  consentDiscoverable: boolean;
  consentAiMatching: boolean;
  showOnlineStatus: boolean;
  embeddingModel: string | null;
}

export interface ConnectionItem {
  id: string;
  senderId: string;
  recipientId: string;
  introMessage: string;
  status: 'pending' | 'accepted' | 'declined' | 'withdrawn';
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
  blockedByMe?: boolean;
  blockedByMeAt?: string | null;
  blockedByOther?: boolean;
  sharedInterests?: string[];
  matchReason?: string;
  sharedGoal?: SharedWeeklyGoal | null;
  otherUser: {
    userId: string;
    firebaseUid: string;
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
    interests: string[];
    connectionPreferences: string[];
    commitmentLevel?: CommitmentLevel;
    availability?: Availability;
    profilePrompts?: ProfilePrompt[];
    activeToday?: boolean;
    showOnlineStatus: boolean;
  };
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
}

export type ChatMediaType = 'image' | 'video' | 'pdf' | 'audio';

export interface ChatMessage {
  id: string;
  senderUid: string;
  text: string;
  imageUrl?: string | null;
  mediaUrl?: string | null;
  mediaType?: ChatMediaType | null;
  mediaName?: string | null;
  mediaMimeType?: string | null;
  mediaSize?: number | null;
  mediaDurationSec?: number | null;
  uploadStatus?: 'uploading' | 'failed';
  uploadProgress?: number;
  uploadChunkInfo?: string | null;
  uploadError?: string | null;
  replyTo?: {
    id: string;
    text: string;
    senderUid: string;
  } | null;
  reactions?: Record<string, string[]>;
  hiddenForUids?: string[];
  readBy?: string[];
  createdAt: number;
}
