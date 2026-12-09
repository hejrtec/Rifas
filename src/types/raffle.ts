import type { Timestamp } from 'firebase/firestore';

export type NumberStatus = 'available' | 'reserved' | 'pending_review' | 'paid';
export type ReservationStatus = 'reserved' | 'pending_review' | 'paid' | 'cancelled' | 'expired';
export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'random';
export type CampaignImageId = 'logo' | 'prize_1' | 'prize_2' | 'prize_3';

export interface PrizeItem {
  rank: 1 | 2 | 3;
  title: string;
  description: string;
  imageUrl: string;
}

export interface LegalComplianceChecklist {
  regulationsApproved: boolean;
  bankAccountValidated: boolean;
  legalAuthorizationConfirmed: boolean;
  authorizationReference: string;
}

export interface CampaignConfig {
  title: string;
  purpose?: string;
  subtitle?: string;
  logoUrl?: string;
  ticketPrice: number;
  pixKey: string;
  pixKeyType?: PixKeyType;
  pixMerchantName: string;
  pixMerchantCity: string;
  drawDateTimeIso?: string;
  instagramHandle?: string;
  instagramUrl?: string;
  regulationText?: string;
  drawMethodText?: string;
  prizes: [PrizeItem, PrizeItem, PrizeItem];
  demoMode: boolean;
  legalCompliance?: LegalComplianceChecklist;
  campaignClosed: boolean;
  numbersInitialized: boolean;
  updatedAt?: Timestamp;
  updatedByEmail?: string;
}

export interface CampaignImageDoc {
  imageId: CampaignImageId;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  updatedAt?: Timestamp;
  updatedByEmail?: string;
}

export interface RaffleNumber {
  number: number;
  code: string;
  status: NumberStatus;
  reservationId?: string | null;
  reservedAt?: Timestamp | null;
  reservedUntil?: Timestamp | null;
  updatedAt?: Timestamp;
}

export interface Reservation {
  reservationId: string;
  numbers: string[];
  fullName: string;
  fullNameNormalized: string;
  whatsappDisplay: string;
  whatsappNormalized: string;
  accessCodeHash: string;
  paymentProofHash?: string | null;
  lookupHash: string;
  antiAbuseNonce: string;
  totalAmount: number;
  status: ReservationStatus;
  paymentDeclaredAt?: Timestamp | null;
  confirmedAt?: Timestamp | null;
  confirmedByUid?: string | null;
  confirmedByEmail?: string | null;
  cancelledAt?: Timestamp | null;
  cancelledByUid?: string | null;
  cancelReason?: string | null;
  reservedAt: Timestamp;
  reservedUntil: Timestamp;
  updatedAt: Timestamp;
}

export interface LookupReservationEntry {
  reservationId: string;
  numbers: string[];
  totalAmount: number;
  status: ReservationStatus;
  reservedAtIso: string;
  reservedUntilIso: string;
  paymentDeclaredAtIso?: string | null;
  confirmedAtIso?: string | null;
}

export interface ParticipantLookup {
  lookupHash: string;
  accessCodeHash: string;
  paymentProofHash?: string | null;
  participantLabel: string;
  reservations: LookupReservationEntry[];
  updatedAt?: Timestamp;
}

export interface DrawWinnerItem {
  rank: 1 | 2 | 3;
  prizeTitle: string;
  winningNumber: string;
  winnerDisplayName: string;
}

export interface DrawResult {
  published: boolean;
  locked: boolean;
  method: string;
  methodReference?: string;
  winners: [DrawWinnerItem, DrawWinnerItem, DrawWinnerItem];
  drawnAt?: Timestamp;
  drawnByUid: string;
  drawnByEmail: string;
  rectificationNote?: string;
}

export interface AuditLog {
  id?: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  targetId: string;
  details: string;
  createdAt?: Timestamp;
}

export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  role: 'admin';
  createdAt?: Timestamp;
}

export interface AdminEmail {
  email: string;
  name: string;
  role: 'admin';
  addedByEmail: string;
  createdAt?: Timestamp;
}
