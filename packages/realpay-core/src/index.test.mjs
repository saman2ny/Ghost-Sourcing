import assert from 'node:assert/strict';
import { calculateRealPay, INDIA_FY2627_PROFILE } from '../dist/index.js';

const bm = {
  city: 'Bengaluru',
  area: 'Bellandur',
  housing_type: 'solo_1bhk',
  median_monthly_rent: 22000,
  p25_monthly_rent: 17000,
  p75_monthly_rent: 28000,
  typical_deposit_months: 6,
  est_commute_monthly: 1800,
};

// 1. ₹3.36L fresher: ₹0 income tax, PF & PT itemized
const r336 = calculateRealPay({ countryCode: 'IN', annualCtc: 336000, benchmark: bm, taxProfile: INDIA_FY2627_PROFILE });
assert.equal(r336.annualTax, 0, '₹3.36L should have ₹0 income tax');
assert.equal(r336.monthlyInHand, 26000, '₹3.36L in-hand should be 28000 - 1800 PF - 200 PT = 26000');

// 2. ₹12.75L (PF separate): taxable = 12,00,000 -> ₹0 tax via 87A rebate
const r1275 = calculateRealPay({
  countryCode: 'IN',
  annualCtc: 1275000,
  benchmark: bm,
  taxProfile: INDIA_FY2627_PROFILE,
  overrides: { pfIncludedInCtc: false },
});
assert.equal(r1275.annualTax, 0, '₹12.75L with ₹75K std deduction should have ₹0 tax');

// 3. ₹12.85L (PF separate): taxable = 12,10,000 -> marginal relief caps pre-cess tax at ₹10,000 (+4% cess = ₹10,400)
const r1285 = calculateRealPay({
  countryCode: 'IN',
  annualCtc: 1285000,
  benchmark: bm,
  taxProfile: INDIA_FY2627_PROFILE,
  overrides: { pfIncludedInCtc: false },
});
assert.equal(r1285.annualTax, 10400, '₹12.85L marginal relief tax + 4% cess must equal ₹10,400');

// 4. ₹15L (PF separate): taxable = 14,25,000 -> 20k + 40k + 33.75k = 93,750 * 1.04 = 97,500
const r15 = calculateRealPay({
  countryCode: 'IN',
  annualCtc: 1500000,
  benchmark: bm,
  taxProfile: INDIA_FY2627_PROFILE,
  overrides: { pfIncludedInCtc: false },
});
assert.equal(r15.annualTax, 97500, '₹15L slab tax + 4% cess must equal ₹97,500');

// 5. manual_only fallback (US)
const rUs = calculateRealPay({
  countryCode: 'US',
  annualCtc: 120000,
  benchmark: { city: 'Austin', area: 'Downtown', housing_type: 'solo_1bhk', median_monthly_rent: 2000, est_commute_monthly: 150 },
  taxProfile: { country_code: 'US', currency: 'USD', locale: 'en-US', tax_year_label: 'Manual take-home', calculator_key: 'manual_only', rules_json: {} },
  overrides: { manualMonthlyInHand: 7200 },
});
assert.equal(rUs.annualTax, 0);
assert.equal(rUs.monthlyInHand, 7200);
assert.equal(rUs.monthlySurplus, 5050);

console.log('ALL_5_REALPAY_CORE_UNIT_TESTS_PASSED');
