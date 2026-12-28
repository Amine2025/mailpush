export interface UserProfile {
  email: string;
  name: string;
  picture?: string;
}

export interface TrackedLink {
  id: string;
  emailId: string;
  targetUrl: string;
  label: string;
  clickCount: number;
  lastClickedAt: string | null;
  createdAt: string;
}

export interface SendAsAlias {
  email: string;
  displayName: string;
  isDefault: boolean;
}

export interface TrackedEmail {
  id: string;
  userEmail: string;
  senderEmail: string;
  recipientEmail: string;
  recipientName: string;
  subject: string;
  bodyPreview: string;
  gmailMessageId: string;
  gmailThreadId: string;
  campaignId: string | null;
  groupId: string | null;
  trackOpens: boolean;
  trackLinks: boolean;
  monitorReply: boolean;
  openCount: number;
  clickCount: number;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  repliedAt: string | null;
  reminderDismissed: boolean;
  sentAt: string;
  links?: TrackedLink[];
}

export type ScheduledEmailStatus =
  | 'scheduled'
  | 'sending'
  | 'sent'
  | 'awaiting_auth'
  | 'failed'
  | 'cancelled';

export interface ScheduledEmail {
  id: string;
  userEmail: string;
  senderEmail: string;
  recipients: string[];
  recipientName: string;
  subject: string;
  body: string;
  trackOpens: boolean;
  trackLinks: boolean;
  monitorReply: boolean;
  includeSignature: boolean;
  signatureText: string;
  templateId: string | null;
  scheduledFor: string;
  status: ScheduledEmailStatus;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
}

export type TrackingEventType =
  | 'open'
  | 'click'
  | 'doc_view'
  | 'reply'
  | 'poll_vote'
  | 'video_view'
  | 'signature_signed';

export interface TrackingEvent {
  id: string;
  userEmail: string;
  emailId: string | null;
  linkId: string | null;
  documentId: string | null;
  eventType: TrackingEventType;
  recipientEmail: string;
  subject: string;
  deviceLabel: string;
  clientLabel: string;
  ipMasked: string;
  targetUrl: string | null;
  createdAt: string;
}

export interface EmailTemplate {
  id: string;
  userEmail: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Campaign {
  id: string;
  userEmail: string;
  name: string;
  subjectTemplate: string;
  bodyTemplate: string;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  openCount: number;
  clickCount: number;
  replyCount: number;
  trackOpens: boolean;
  trackLinks: boolean;
  createdAt: string;
}

export interface DocumentPageMetric {
  pageNumber: number;
  totalSeconds: number;
  viewCount: number;
}

export interface TrackedDocument {
  id: string;
  userEmail: string;
  title: string;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number;
  externalUrl: string | null;
  viewCount: number;
  totalReadSeconds: number;
  lastViewedAt: string | null;
  createdAt: string;
  pageMetrics?: DocumentPageMetric[];
}

export interface PollOptionStat {
  index: number;
  label: string;
  votes: number;
  percent: number;
}

export interface Poll {
  id: string;
  userEmail: string;
  question: string;
  options: PollOptionStat[];
  totalVotes: number;
  createdAt: string;
}

export interface VideoMessage {
  id: string;
  userEmail: string;
  title: string;
  description: string;
  mimeType: string;
  fileSize: number;
  durationSec: number;
  ctaLabel: string;
  ctaUrl: string;
  viewCount: number;
  totalWatchSec: number;
  maxPercentWatched: number;
  ctaClicks: number;
  lastViewedAt: string | null;
  createdAt: string;
}

export type SignatureStatus = 'pending' | 'signed';

export interface SignatureRequest {
  id: string;
  userEmail: string;
  title: string;
  documentId: string | null;
  documentText: string;
  signerName: string;
  signerEmail: string;
  status: SignatureStatus;
  signedName: string | null;
  signatureDataUrl: string | null;
  signedAt: string | null;
  signerIpMasked: string | null;
  signerUserAgent: string | null;
  documentHash: string;
  createdAt: string;
}

export interface CrmContact {
  id: string;
  userEmail: string;
  email: string;
  fullName: string;
  company: string;
  notes: string;
  tags: string[];
  emailsSent: number;
  emailsOpened: number;
  totalOpens: number;
  totalClicks: number;
  repliesCount: number;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserSettings {
  trackOpensDefault: boolean;
  trackLinksDefault: boolean;
  monitorReplyDefault: boolean;
  notOpenedHours: number;
  monitorReplyHours: number;
  desktopNotifications: boolean;
  soundNotifications: boolean;
  includeSignature: boolean;
  signatureText: string;
  sendAsAliases: SendAsAlias[];
}

export interface GmailConnectionStatus {
  ready: boolean;
  code?: 'api_disabled' | 'missing_scopes' | 'auth_expired' | 'unknown';
  message?: string;
  enableUrl?: string;
}

export interface BootstrapPayload {
  user: UserProfile;
  trackingBaseUrl: string;
  gmailStatus?: GmailConnectionStatus;
  emails: TrackedEmail[];
  scheduledEmails: ScheduledEmail[];
  events: TrackingEvent[];
  templates: EmailTemplate[];
  campaigns: Campaign[];
  documents: TrackedDocument[];
  polls: Poll[];
  videos: VideoMessage[];
  signatures: SignatureRequest[];
  contacts: CrmContact[];
  settings: UserSettings;
}

export type FollowUpBucket = 'not_opened' | 'no_reply' | 'replied' | 'opened';

export interface SpamAnalysisResult {
  score: number;
  level: 'safe' | 'caution' | 'risk';
  label: string;
  warnings: string[];
}

export interface CsvRecipientRow {
  email: string;
  variables: Record<string, string>;
}
