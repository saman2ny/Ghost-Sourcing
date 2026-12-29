/**
 * ============================================================================
 * Shared Pure RealPay Estimator (`packages/realpay-core/src/index.ts`)
 * ============================================================================
 * Used identically by backend ranking & frontend calculator so numbers never
 * drift. Supports India FY 2026-27 New Regime (standard deduction ₹75K,
 * Section 87A rebate up to ₹12L, marginal relief cap, 4% cess, PF-in-CTC
 * toggle) and `manual_only` fallback for US/GB/AE/SG.
 * ============================================================================
 */
export interface TaxSlab {
    upTo: number | null;
    rate: number;
}
export interface TaxRulesJson {
    standardDeduction?: number;
    slabs?: TaxSlab[];
    rebateMaxTaxable?: number;
    rebateMaxAmount?: number;
    marginalReliefEnabled?: boolean;
    cessRate?: number;
    defaultMonthlyEpfCap?: number;
    defaultMonthlyProfTax?: number;
}
export interface CountryTaxProfile {
    country_code: string;
    currency: string;
    locale: string;
    tax_year_label: string;
    calculator_key: string;
    rules_json: TaxRulesJson;
}
export interface RentBenchmarkInput {
    city: string;
    area: string;
    housing_type: 'pg_shared' | 'shared_2bhk' | 'solo_1bhk';
    median_monthly_rent: number;
    p25_monthly_rent?: number | null;
    p75_monthly_rent?: number | null;
    typical_deposit_months?: number | null;
    est_commute_monthly?: number | null;
}
export interface RealPayOverrides {
    rent?: number;
    depositMonths?: number;
    commute?: number;
    variableBonusPct?: number;
    pfIncludedInCtc?: boolean;
    employeeMonthlyPf?: number;
    monthlyProfTax?: number;
    manualMonthlyInHand?: number;
}
export interface RealPayCalculationResult {
    countryCode: string;
    currency: string;
    locale: string;
    annualCtc: number;
    annualTax: number;
    monthlyInHand: number;
    monthlyRentLow: number;
    monthlyRentMid: number;
    monthlyRentHigh: number;
    monthlyCommute: number;
    monthlySurplus: number;
    keptPct: number;
    rentSharePct: number;
    depositUpfront: number;
    depositMonthsOfSurplus: number | null;
    assumptionsUsed: string[];
}
export declare const INDIA_FY2627_PROFILE: CountryTaxProfile;
export declare function formatMoney(amount: number, locale?: string, currency?: string): string;
export declare function calculateRealPay(params: {
    countryCode: string;
    annualCtc: number;
    benchmark: RentBenchmarkInput;
    taxProfile: CountryTaxProfile;
    overrides?: RealPayOverrides;
}): RealPayCalculationResult;
