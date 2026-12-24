/**
 * ============================================================================
 * Super Admin Feature-Flag & Plan Matrix (`feature-flags.ts`)
 * ============================================================================
 * Single source of truth for organization-level module toggles and plan
 * presets. All values are strictly allowlisted before saving to backend.
 * ============================================================================
 */

export type FeatureKey =
  | 'naukri'
  | 'markets'
  | 'cv_studio'
  | 'interviews'
  | 'insights'
  | 'batches_outcomes'
  | 'ai_interview_prep'
  | 'billing_credits'
  | 'offers_fees'
  | 'team_permissions'
  | 'candidate_alerts'
  | 'white_label';

export type PlanTier = 'Starter' | 'Growth' | 'Enterprise' | 'Custom';

export interface FeatureDefinition {
  key: FeatureKey;
  label: string;
  group: 'core' | 'business';
}

export const FEATURE_CATALOG: readonly FeatureDefinition[] = [
  { key: 'naukri', label: 'Naukri / Indeed / Shine', group: 'core' },
  { key: 'markets', label: 'Talent Markets', group: 'core' },
  { key: 'cv_studio', label: 'ATS CV Studio', group: 'core' },
  { key: 'interviews', label: 'Interviews', group: 'core' },
  { key: 'insights', label: 'Insights', group: 'core' },
  { key: 'batches_outcomes', label: 'Batches & Outcomes', group: 'business' },
  { key: 'ai_interview_prep', label: 'AI Interview Prep', group: 'business' },
  { key: 'billing_credits', label: 'Billing & Credits', group: 'business' },
  { key: 'offers_fees', label: 'Offers & Fees', group: 'business' },
  { key: 'team_permissions', label: 'Team & Permissions', group: 'business' },
  { key: 'candidate_alerts', label: 'Candidate Alerts', group: 'business' },
  { key: 'white_label', label: 'White-Label', group: 'business' },
] as const;

export const ALLOWED_FEATURE_SET = new Set<string>(FEATURE_CATALOG.map((f) => f.key));

export const CORE_DEFAULT_FEATURES: readonly FeatureKey[] = [
  'naukri',
  'markets',
  'cv_studio',
  'interviews',
  'insights',
];

export const PLAN_PRESETS: Record<Exclude<PlanTier, 'Custom'>, readonly FeatureKey[]> = {
  Starter: [...CORE_DEFAULT_FEATURES],
  Growth: [
    ...CORE_DEFAULT_FEATURES,
    'batches_outcomes',
    'ai_interview_prep',
    'billing_credits',
  ],
  Enterprise: FEATURE_CATALOG.map((f) => f.key),
};

export function sanitizeFeatureList(raw: readonly string[] | null | undefined): FeatureKey[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<FeatureKey>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const key = item.trim().toLowerCase();
    if (ALLOWED_FEATURE_SET.has(key)) seen.add(key as FeatureKey);
  }
  return Array.from(seen);
}

export function detectPlanTier(raw: readonly string[] | null | undefined): PlanTier {
  const active = new Set(sanitizeFeatureList(raw));
  const matches = (preset: readonly FeatureKey[]) =>
    active.size === preset.length && preset.every((k) => active.has(k));
  if (matches(PLAN_PRESETS.Enterprise)) return 'Enterprise';
  if (matches(PLAN_PRESETS.Growth)) return 'Growth';
  if (matches(PLAN_PRESETS.Starter)) return 'Starter';
  return 'Custom';
}
