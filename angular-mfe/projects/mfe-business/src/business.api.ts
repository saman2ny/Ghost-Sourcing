/**
 * ============================================================================
 * Business Modules DTOs (`business.api.ts`)
 * ============================================================================
 * Shared interfaces for Modules 1–8 backed by `/api/business/*`.
 * ============================================================================
 */

export interface BatchRecord {
  id: string;
  name: string;
  trainer: string;
  targetRole: string;
  startDate: string;
  candidateIds: string[];
  placedCount: number;
  avgCtcLpa: number;
  createdAt: string;
}

export interface PrepQuestion {
  category: string;
  question: string;
  tip: string;
}

export interface PrepSession {
  id: string;
  candidateId: string;
  candidateName: string;
  targetRole: string;
  company: string;
  readinessScore: number;
  questions: PrepQuestion[];
  createdAt: string;
}

export interface BillingLedgerEntry {
  id: string;
  invoiceNo: string;
  type: 'SEAT_TOPUP' | 'TOKEN_RECHARGE' | 'PLAN_SUBSCRIPTION';
  description: string;
  amountInr: number;
  status: 'PAID' | 'PENDING' | 'REQUESTED';
  createdAt: string;
}

export interface OfferRecord {
  id: string;
  candidateId: string;
  candidateName: string;
  company: string;
  role: string;
  ctcLpa: number;
  joiningDate: string;
  status: 'OFFERED' | 'ACCEPTED' | 'JOINED' | 'DROPPED';
  feeModel: 'FLAT' | 'PERCENT_CTC' | 'ISA';
  feeTotal: number;
  feeCollected: number;
  notes: string;
  createdAt: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'PLACEMENT_OFFICER' | 'TRAINER' | 'COUNSELOR' | 'VIEWER';
  assignedBatch: string;
  targetPlacements: number;
  status: 'ACTIVE' | 'PAUSED';
  createdAt: string;
}

export interface AlertRule {
  id: string;
  trigger: string;
  label: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'SMS';
  enabled: boolean;
}

export interface AlertLog {
  id: string;
  channel: string;
  audience: string;
  recipientCount: number;
  message: string;
  status: string;
  sentAt: string;
}

export interface OrgBranding {
  brandName: string;
  customDomain: string;
  logoUrl: string;
  accentColor: string;
  pdfHeaderNote: string;
  supportEmail: string;
  updatedAt?: string;
}
