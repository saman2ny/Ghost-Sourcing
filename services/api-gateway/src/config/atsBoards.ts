/**
 * ============================================================================
 * Configurable Public ATS & Job Feed Registry — Tier-1, Tier-2 & Tier-3/4/5 SMB
 * ============================================================================
 * Unauthenticated public JSON endpoints:
 * - Greenhouse:      https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true
 * - Lever:           https://api.lever.co/v0/postings/{slug}?mode=json
 * - Ashby:           https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true
 * - SmartRecruiters: https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100
 * - Workday:         POST https://{host}/wday/cxs/{tenant}/{site}/jobs   (slug = host|tenant|site)
 * - Oracle HCM:      GET  https://{host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions (slug = host|siteNumber)
 * - Aggregator:      Tier-3/4/5 SMB & Startup public feeds (arbeitnow, jobicy, remotive, himalayas)
 * ============================================================================
 */

export type AtsProvider =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workable'
  | 'smartrecruiters'
  | 'recruitee'
  | 'personio'
  | 'teamtailor'
  | 'pinpoint'
  | 'breezy'
  | 'bamboohr'
  | 'rippling'
  | 'workday'
  | 'oraclehcm'
  | 'phenom_direct'
  | 'eightfold_direct'
  | 'successfactors_direct'
  | 'enterprise_direct'
  | 'aggregator'
  | 'jobspy';

export type JobIndustry =
  | 'IT Services & Consulting'
  | 'Product & Cloud SaaS'
  | 'FinTech & Banking'
  | 'AI & Data'
  | 'E-Commerce & Consumer'
  | 'Healthcare & Life Sciences'
  | 'Enterprise GCC'
  | 'Mid-Market & Startups';

export type CompanyTier =
  | 'Tier-1 (Enterprise / Big Tech)'
  | 'Tier-2 (Growth / GCC)'
  | 'Tier-3 / SMB & Startups';

export interface AtsBoardConfig {
  company: string;
  ats: AtsProvider;
  slug: string;
  industry?: JobIndustry;
  tier?: CompanyTier;
  openJobs?: number;
  boardUrl?: string;
  apiUrl?: string;
  enabled?: boolean;
}

export const GREENHOUSE_BOARDS: AtsBoardConfig[] = [
  // India High-Growth Product, FinTech & Mid-Market (Tier-2 / Tier-3)
  { company: 'Razorpay', ats: 'greenhouse', slug: 'razorpaysoftwareprivatelimited', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'InMobi', ats: 'greenhouse', slug: 'inmobi', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'HackerRank', ats: 'greenhouse', slug: 'hackerrank', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Zenoti', ats: 'greenhouse', slug: 'zenoti', industry: 'Product & Cloud SaaS', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Netradyne', ats: 'greenhouse', slug: 'netradyne', industry: 'AI & Data', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Together AI', ats: 'greenhouse', slug: 'togetherai', industry: 'AI & Data', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Payoneer', ats: 'greenhouse', slug: 'payoneer', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Couchbase', ats: 'greenhouse', slug: 'couchbaseinc', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Arcesium', ats: 'greenhouse', slug: 'arcesiumllc', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Sumo Logic', ats: 'greenhouse', slug: 'sumologic', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'CloudSEK', ats: 'greenhouse', slug: 'cloudsek', industry: 'Product & Cloud SaaS', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'CommerceIQ', ats: 'greenhouse', slug: 'commerceiq', industry: 'E-Commerce & Consumer', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Sigmoid', ats: 'greenhouse', slug: 'sigmoid', industry: 'IT Services & Consulting', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Instawork', ats: 'greenhouse', slug: 'instawork', industry: 'E-Commerce & Consumer', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Groww', ats: 'greenhouse', slug: 'groww', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'HighRadius', ats: 'greenhouse', slug: 'highradius', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Druva', ats: 'greenhouse', slug: 'druva', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Observe.AI', ats: 'greenhouse', slug: 'observeai', industry: 'AI & Data', tier: 'Tier-3 / SMB & Startups', enabled: true },
  // Global Enterprise Cloud, SaaS & Consumer Tech (Tier-1 / Tier-2)
  { company: 'Databricks', ats: 'greenhouse', slug: 'databricks', industry: 'AI & Data', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Stripe', ats: 'greenhouse', slug: 'stripe', industry: 'FinTech & Banking', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Cloudflare', ats: 'greenhouse', slug: 'cloudflare', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'MongoDB', ats: 'greenhouse', slug: 'mongodb', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Datadog', ats: 'greenhouse', slug: 'datadog', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Zscaler', ats: 'greenhouse', slug: 'zscaler', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Okta', ats: 'greenhouse', slug: 'okta', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Elastic', ats: 'greenhouse', slug: 'elastic', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Rubrik', ats: 'greenhouse', slug: 'rubrik', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'GitLab', ats: 'greenhouse', slug: 'gitlab', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Coinbase', ats: 'greenhouse', slug: 'coinbase', industry: 'FinTech & Banking', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Twilio', ats: 'greenhouse', slug: 'twilio', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Deliveroo', ats: 'greenhouse', slug: 'deliveroo', industry: 'E-Commerce & Consumer', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Airbnb', ats: 'greenhouse', slug: 'airbnb', industry: 'E-Commerce & Consumer', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Figma', ats: 'greenhouse', slug: 'figma', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Dropbox', ats: 'greenhouse', slug: 'dropbox', industry: 'Product & Cloud SaaS', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Pinterest', ats: 'greenhouse', slug: 'pinterest', industry: 'E-Commerce & Consumer', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Robinhood', ats: 'greenhouse', slug: 'robinhood', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Lyft', ats: 'greenhouse', slug: 'lyft', industry: 'E-Commerce & Consumer', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Discord', ats: 'greenhouse', slug: 'discord', industry: 'E-Commerce & Consumer', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Airtable', ats: 'greenhouse', slug: 'airtable', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
];

export const SMARTRECRUITERS_BOARDS: AtsBoardConfig[] = [
  // Major IT Services, Consulting, SaaS & Engineering GCCs
  { company: 'Nagarro', ats: 'smartrecruiters', slug: 'Nagarro1', industry: 'IT Services & Consulting', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Sutherland', ats: 'smartrecruiters', slug: 'Sutherland', industry: 'IT Services & Consulting', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Freshworks', ats: 'smartrecruiters', slug: 'Freshworks', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Experian', ats: 'smartrecruiters', slug: 'Experian', industry: 'Enterprise GCC', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Bosch Global', ats: 'smartrecruiters', slug: 'BoschGroup', industry: 'Enterprise GCC', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Eurofins', ats: 'smartrecruiters', slug: 'Eurofins', industry: 'Healthcare & Life Sciences', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'AbbVie', ats: 'smartrecruiters', slug: 'AbbVie', industry: 'Healthcare & Life Sciences', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
];

export const WORKDAY_BOARDS: AtsBoardConfig[] = [
  // Verified public Workday CXS JSON feeds (slug = host|tenant|site)
  {
    company: 'Salesforce',
    ats: 'workday',
    slug: 'salesforce.wd12.myworkdayjobs.com|salesforce|External_Career_Site',
    industry: 'Product & Cloud SaaS',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Caterpillar',
    ats: 'workday',
    slug: 'cat.wd5.myworkdayjobs.com|cat|CaterpillarCareers',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'AstraZeneca',
    ats: 'workday',
    slug: 'astrazeneca.wd3.myworkdayjobs.com|astrazeneca|Careers',
    industry: 'Healthcare & Life Sciences',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Maersk',
    ats: 'workday',
    slug: 'maersk.wd3.myworkdayjobs.com|maersk|Maersk_Careers',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Verizon',
    ats: 'workday',
    slug: 'verizon.wd12.myworkdayjobs.com|verizon|verizon-careers',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Pfizer',
    ats: 'workday',
    slug: 'pfizer.wd1.myworkdayjobs.com|pfizer|PfizerCareers',
    industry: 'Healthcare & Life Sciences',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
];

export const ORACLE_HCM_BOARDS: AtsBoardConfig[] = [
  // Verified public Oracle Cloud HCM REST feeds (slug = host|siteNumber)
  {
    company: 'Ford Business Solutions',
    ats: 'oraclehcm',
    slug: 'efds.fa.em5.oraclecloud.com|CX_1',
    industry: 'Enterprise GCC',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'JPMorgan Chase',
    ats: 'oraclehcm',
    slug: 'jpmc.fa.oraclecloud.com|CX_1001',
    industry: 'FinTech & Banking',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'Oracle',
    ats: 'oraclehcm',
    slug: 'eeho.fa.us2.oraclecloud.com|CX_1',
    industry: 'Product & Cloud SaaS',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
  {
    company: 'HCLTech',
    ats: 'oraclehcm',
    slug: 'fa-evmr-saasfaprod1.fa.ocs.oraclecloud.com|CX_1',
    industry: 'IT Services & Consulting',
    tier: 'Tier-1 (Enterprise / Big Tech)',
    enabled: true,
  },
];

export const ASHBY_BOARDS: AtsBoardConfig[] = [
  { company: 'OpenAI', ats: 'ashby', slug: 'openai', industry: 'AI & Data', tier: 'Tier-1 (Enterprise / Big Tech)', enabled: true },
  { company: 'Perplexity', ats: 'ashby', slug: 'perplexity', industry: 'AI & Data', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Supabase', ats: 'ashby', slug: 'supabase', industry: 'Product & Cloud SaaS', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Ramp', ats: 'ashby', slug: 'ramp', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Notion', ats: 'ashby', slug: 'notion', industry: 'Product & Cloud SaaS', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Vanta', ats: 'ashby', slug: 'vanta', industry: 'Product & Cloud SaaS', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Linear', ats: 'ashby', slug: 'linear', industry: 'Product & Cloud SaaS', tier: 'Tier-3 / SMB & Startups', enabled: true },
];

export const LEVER_BOARDS: AtsBoardConfig[] = [
  // Verified India Growth & Mid-Market Lever boards
  { company: 'Meesho', ats: 'lever', slug: 'meesho', industry: 'E-Commerce & Consumer', tier: 'Tier-2 (Growth / GCC)', enabled: true },
  { company: 'Hevo Data', ats: 'lever', slug: 'hevodata', industry: 'AI & Data', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Zeta', ats: 'lever', slug: 'zeta', industry: 'FinTech & Banking', tier: 'Tier-2 (Growth / GCC)', enabled: true },
];

export const AGGREGATOR_BOARDS: AtsBoardConfig[] = [
  // Tier-3, Tier-4, Tier-5 SMB, Boutique & Startup Live Job Feeds (hundreds of companies)
  { company: 'Arbeitnow (SMB & Tier-3/4)', ats: 'aggregator', slug: 'arbeitnow', industry: 'Mid-Market & Startups', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Jobicy (Mid-Market & Remote)', ats: 'aggregator', slug: 'jobicy', industry: 'Mid-Market & Startups', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Remotive (Startups & Remote)', ats: 'aggregator', slug: 'remotive', industry: 'Mid-Market & Startups', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'Himalayas (Startups & Tier-3/4)', ats: 'aggregator', slug: 'himalayas', industry: 'Mid-Market & Startups', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'WeWorkRemotely (Global Remote)', ats: 'aggregator', slug: 'weworkremotely', industry: 'Mid-Market & Startups', tier: 'Tier-3 / SMB & Startups', enabled: true },
  { company: 'RemoteOK (Startups & Tech)', ats: 'aggregator', slug: 'remoteok', industry: 'Mid-Market & Startups', tier: 'Tier-3 / SMB & Startups', enabled: true },
];

export const ATS_BOARDS: AtsBoardConfig[] = [
  ...GREENHOUSE_BOARDS,
  ...SMARTRECRUITERS_BOARDS,
  ...WORKDAY_BOARDS,
  ...ORACLE_HCM_BOARDS,
  ...ASHBY_BOARDS,
  ...LEVER_BOARDS,
  ...AGGREGATOR_BOARDS,
];

export function getActiveAtsBoards(boards: AtsBoardConfig[] = ATS_BOARDS): AtsBoardConfig[] {
  return boards.filter((b) => b.enabled !== false && b.slug.trim().length > 0);
}
