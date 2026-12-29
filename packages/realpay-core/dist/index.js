"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.INDIA_FY2627_PROFILE = void 0;
exports.formatMoney = formatMoney;
exports.calculateRealPay = calculateRealPay;
exports.INDIA_FY2627_PROFILE = {
    country_code: 'IN',
    currency: 'INR',
    locale: 'en-IN',
    tax_year_label: 'FY 2026-27 (New Regime)',
    calculator_key: 'in_new_regime_2026_27',
    rules_json: {
        standardDeduction: 75000,
        slabs: [
            { upTo: 400000, rate: 0.0 },
            { upTo: 800000, rate: 0.05 },
            { upTo: 1200000, rate: 0.1 },
            { upTo: 1600000, rate: 0.15 },
            { upTo: 2000000, rate: 0.2 },
            { upTo: 2400000, rate: 0.25 },
            { upTo: null, rate: 0.3 },
        ],
        rebateMaxTaxable: 1200000,
        rebateMaxAmount: 60000,
        marginalReliefEnabled: true,
        cessRate: 0.04,
        defaultMonthlyEpfCap: 1800,
        defaultMonthlyProfTax: 200,
    },
};
function formatMoney(amount, locale = 'en-IN', currency = 'INR') {
    return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
    }).format(Math.round(amount));
}
function calculateRealPay(params) {
    const { taxProfile, benchmark } = params;
    const ov = params.overrides || {};
    const annualCtc = Math.max(0, Number(params.annualCtc || 0));
    const rawBonus = Number(ov.variableBonusPct ?? 0);
    const bonusFrac = rawBonus > 1 ? Math.min(0.5, rawBonus / 100) : Math.max(0, Math.min(0.5, rawBonus));
    let annualTax = 0;
    let monthlyInHand = 0;
    const assumptionsUsed = [];
    if (taxProfile.calculator_key === 'in_new_regime_2026_27') {
        const r = taxProfile.rules_json || {};
        const stdDed = Number(r.standardDeduction ?? 75000);
        const epfCap = Number(r.defaultMonthlyEpfCap ?? 1800);
        const empPf = ov.employeeMonthlyPf != null ? Math.max(0, Number(ov.employeeMonthlyPf)) : epfCap;
        const profTax = ov.monthlyProfTax != null ? Math.max(0, Number(ov.monthlyProfTax)) : Number(r.defaultMonthlyProfTax ?? 200);
        const pfInCtc = ov.pfIncludedInCtc !== false;
        const annualFixed = annualCtc * (1 - bonusFrac);
        const grossTaxable = Math.max(0, pfInCtc ? annualFixed - epfCap * 12 : annualFixed);
        const taxableIncome = Math.max(0, grossTaxable - stdDed);
        const slabs = Array.isArray(r.slabs) && r.slabs.length ? r.slabs : exports.INDIA_FY2627_PROFILE.rules_json.slabs;
        let prev = 0;
        let slabTax = 0;
        for (const slab of slabs) {
            const upper = slab.upTo == null ? Infinity : slab.upTo;
            if (taxableIncome > prev) {
                slabTax += (Math.min(taxableIncome, upper) - prev) * slab.rate;
            }
            prev = upper;
        }
        const rebateLimit = Number(r.rebateMaxTaxable ?? 1200000);
        const rebateMax = Number(r.rebateMaxAmount ?? 60000);
        let preCessTax = slabTax;
        if (taxableIncome <= rebateLimit) {
            preCessTax = Math.max(0, slabTax - rebateMax);
        }
        else if (r.marginalReliefEnabled !== false) {
            preCessTax = Math.min(slabTax, taxableIncome - rebateLimit);
        }
        const cessRate = Number(r.cessRate ?? 0.04);
        annualTax = Math.round(preCessTax * (1 + cessRate));
        monthlyInHand = Math.max(0, Math.round((annualFixed - annualTax) / 12 - empPf - profTax));
        assumptionsUsed.push(`${taxProfile.tax_year_label}`, `${formatMoney(empPf, taxProfile.locale, taxProfile.currency)} PF/mo`, `${formatMoney(profTax, taxProfile.locale, taxProfile.currency)} prof. tax/mo`);
        if (pfInCtc)
            assumptionsUsed.push('Employer PF inside CTC');
        if (bonusFrac > 0)
            assumptionsUsed.push(`${Math.round(bonusFrac * 100)}% variable excluded`);
    }
    else {
        monthlyInHand = Math.max(0, Math.round(Number(ov.manualMonthlyInHand ?? annualCtc / 12)));
        assumptionsUsed.push('Manual take-home mode');
    }
    const monthlyRentMid = Math.max(0, Math.round(Number(ov.rent ?? benchmark.median_monthly_rent ?? 0)));
    const monthlyRentLow = Math.max(0, Math.round(Number(benchmark.p25_monthly_rent ?? monthlyRentMid)));
    const monthlyRentHigh = Math.max(0, Math.round(Number(benchmark.p75_monthly_rent ?? monthlyRentMid)));
    const monthlyCommute = Math.max(0, Math.round(Number(ov.commute ?? benchmark.est_commute_monthly ?? 0)));
    const depositMonths = Math.max(0, Number(ov.depositMonths ?? benchmark.typical_deposit_months ?? 2));
    const depositUpfront = Math.round(monthlyRentMid * depositMonths);
    const monthlySurplus = monthlyInHand - monthlyRentMid - monthlyCommute;
    const keptPct = monthlyInHand > 0 ? Math.round((monthlySurplus / monthlyInHand) * 100) : 0;
    const rentSharePct = monthlyInHand > 0 ? Math.round((monthlyRentMid / monthlyInHand) * 100) : 0;
    const depositMonthsOfSurplus = monthlySurplus > 0 ? Number((depositUpfront / monthlySurplus).toFixed(1)) : null;
    return {
        countryCode: taxProfile.country_code,
        currency: taxProfile.currency,
        locale: taxProfile.locale,
        annualCtc,
        annualTax,
        monthlyInHand,
        monthlyRentLow,
        monthlyRentMid,
        monthlyRentHigh,
        monthlyCommute,
        monthlySurplus,
        keptPct,
        rentSharePct,
        depositUpfront,
        depositMonthsOfSurplus,
        assumptionsUsed,
    };
}
//# sourceMappingURL=index.js.map