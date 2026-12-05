export type AgeGroup = 'minor_13_17' | 'adult_18_plus' | 'unspecified';
export type CommitmentLevel = 'casual' | 'steady' | 'deep' | 'unspecified';
export type Availability = 'flexible' | 'weekdays' | 'weekends' | 'evenings' | 'unspecified';
export type AvatarType = 'uploaded' | 'generated';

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

export interface OnboardingDraft {
  displayName: string;
  avatarUrl: string | null;
  avatarPreviewDataUrl: string | null;
  avatarType: AvatarType;
  goalsText: string;
  experienceText: string;
  interests: string[];
  connectionPreferences: string[];
  commitmentLevel: CommitmentLevel;
  availability: Availability;
  ageGroup: AgeGroup;
}

export const DEFAULT_ONBOARDING_DRAFT: OnboardingDraft = {
  displayName: '',
  avatarUrl: null,
  avatarPreviewDataUrl: null,
  avatarType: 'generated',
  goalsText: '',
  experienceText: '',
  interests: [],
  connectionPreferences: [],
  commitmentLevel: 'unspecified',
  availability: 'unspecified',
  ageGroup: 'adult_18_plus',
};

export interface MatchProfile {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  avatarType: AvatarType;
  goalsText: string;
  experienceText: string;
  sharedInterests: string[];
  interests: string[];
  connectionPreferences: string[];
  whyConnect: string;
}

export interface UserProfile {
  userId: string;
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
  otherUser: {
    userId: string;
    firebaseUid: string;
    displayName: string;
    avatarUrl: string | null;
    avatarType: AvatarType;
    goalsText: string;
    experienceText: string;
    interests: string[];
    connectionPreferences: string[];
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

export type ChatMediaType = 'image' | 'video' | 'pdf';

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
  uploadStatus?: 'uploading' | 'failed';
  uploadProgress?: number;
  uploadChunkInfo?: string | null;
  uploadError?: string | null;
  replyTo?: {
    id: string;
    text: string;
    senderUid: string;
  } | null;
  readBy?: string[];
  createdAt: number;
}
