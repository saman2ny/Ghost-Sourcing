export interface MarketHub {
  slug: string;
  label: string;
  totalJobs: number;
  freshJobs: number;
}

export interface MarketSummary {
  totalJobs: number;
  freshJobs: number;
  companiesCovered: number;
  hubs: MarketHub[];
}

export const CONSOLE_URL =
  typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:4200`
    : 'http://localhost:4200';

export async function fetchMarketSummary(): Promise<MarketSummary | null> {
  try {
    const res = await fetch('/api/markets/summary');
    return res.ok ? ((await res.json()) as MarketSummary) : null;
  } catch {
    return null;
  }
}

export interface SubmitResult {
  id: string;
  dbSaved?: boolean;
  emailSent?: boolean;
  emailNote?: string;
}

export async function submitEnquiry(payload: Record<string, string>): Promise<SubmitResult> {
  const res = await fetch('/api/business/public/enquiry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as SubmitResult & { error?: string };
  if (!res.ok || !data.id) throw new Error(data.error || 'Submission failed');
  return data;
}
