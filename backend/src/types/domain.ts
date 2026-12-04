export type AgeGroup = 'minor_13_17' | 'adult_18_plus' | 'unspecified';
export type CommitmentLevel = 'casual' | 'steady' | 'deep' | 'unspecified';
export type Availability = 'flexible' | 'weekdays' | 'weekends' | 'evenings' | 'unspecified';
export type AvatarType = 'uploaded' | 'generated';
export type ConnectionRequestStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn';

export interface UserRecord {
  id: string;
  firebaseUid: string;
  email: string | null;
  emailVerified: boolean;
  ageGroup: AgeGroup;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileRecord {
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
  embedding: number[] | null;
  embeddingModel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoverableCandidate {
  userId: string;
  firebaseUid: string;
  ageGroup: AgeGroup;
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
  showOnlineStatus: boolean;
  embedding: number[] | null;
  vectorSimilarity?: number;
}

export interface PublicMatchResult {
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
