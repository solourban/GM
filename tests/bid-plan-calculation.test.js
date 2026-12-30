const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const bidPlanSource = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-bid-plan.js'), 'utf8');
const copySummarySource = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-copy-summary.js'), 'utf8');
const finalJudgmentSource = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-final-judgment.js'), 'utf8');
const styleSource = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

const storage = new Map();
const sandbox = {
  window: { __auctionV2: { state: { report: null } } },
  document: {
    getElementById: () => null,
    dispatchEvent: () => {},
  },
  localStorage: {
    getItem: (key) => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  CustomEvent: function CustomEvent(type, init) {
    this.type = type;
    this.detail = init?.detail;
  },
  setInterval: () => 1,
  console,
};

vm.createContext(sandbox);
vm.runInContext(bidPlanSource, sandbox, { filename: 'app-v2-bid-plan.js' });

const api = sandbox.window.__auctionBidPlan;
assert(api, 'bid plan bridge should be exposed');
assert.strictEqual(typeof api.computePlan, 'function', 'computePlan should be testable');

const report = {
  court: '서울중앙지방법원',
  caseNo: '2024타경110754',
  basic: {
    감정평가액: '700,000,000원',
    최저매각가격: '500,000,000원',
    입찰보증금률: '10%',
  },
  inherited: { total: 10000000 },
  bidRec: { upper: 560000000 },
  risk: { level: 'warn' },
};

const mainPlanInput = {
  plannedBid: '520000000',
  expectedSalePrice: '650000000',
  acquisitionTaxRate: '1.1',
  registryCost: '1000000',
  legalFee: '800000',
  unpaidManagementFee: '2000000',
  repairCost: '20000000',
  evictionCost: '5000000',
  loanAmount: '400000000',
  appraisalLoanRate: '60',
  bidLoanRate: '80',
  roomDeduction: '55000000',
  annualInterestRate: '5',
  holdingMonths: '6',
  prepaymentPenaltyRate: '1',
  sellBrokerageFee: '3000000',
  incomeTaxRate: '20',
  localIncomeTaxRate: '10',
};
const snapshot = api.computePlan(mainPlanInput, report);

assert.strictEqual(snapshot.bidDeposit, 50000000, 'bid deposit should be based on the minimum sale price (500,000,000 × 10%), not the planned bid');
assert.strictEqual(snapshot.bidDepositBasis, 500000000, 'bid deposit basis should be the minimum sale price');
assert.strictEqual(snapshot.bidDepositBasisSource, '최저매각가격 기준');
assert.strictEqual(snapshot.acquisitionTax, 5720000, 'acquisition tax should use editable tax rate');
assert.strictEqual(snapshot.appraisalLoanCap, 420000000, 'appraisal loan cap should use appraised value and appraisal loan rate');
assert.strictEqual(snapshot.bidLoanCap, 416000000, 'bid loan cap should use planned bid and bid loan rate');
assert.strictEqual(snapshot.suggestedLoan, 361000000, 'suggested loan should subtract room deduction from the lower loan cap');
assert.strictEqual(snapshot.monthlyInterest, 1666667, 'monthly interest should include loan amount and annual rate');
assert.strictEqual(snapshot.holdingInterest, 10000002, 'holding period interest should be reflected');
assert.strictEqual(snapshot.prepaymentPenalty, 4000000, 'prepayment penalty should use loan amount and penalty rate');
assert.strictEqual(snapshot.totalAcquisitionCost, 568520002, 'total acquisition cost should include bid, taxes, fees, repair, eviction, interest, and prepayment penalty');
assert.strictEqual(snapshot.totalBurden, 578520002, 'total burden should include inherited amount separately');
assert.strictEqual(snapshot.requiredCash, 178520002, 'required cash should subtract the loan from total burden');
assert.strictEqual(snapshot.capitalGainAcquisitionPrice, 530000000, 'capital gain acquisition price should include bid plus inherited amount');
assert.strictEqual(snapshot.preTaxProfit, 120000000, 'pre-tax profit should subtract bid and inherited amount from sale price');
assert.strictEqual(snapshot.gainBeforeDeduction, 78480000, 'capital gain should subtract deductible costs excluding individual holding interest');
assert.strictEqual(snapshot.nonDeductibleHoldingInterest, 10000002, 'individual holding interest must be excluded from tax-deductible costs');
assert.strictEqual(snapshot.taxDeductibleHoldingInterest, 0, 'individual mode tax-deductible holding interest is zero');
assert.strictEqual(snapshot.basicDeduction, 2500000, 'annual basic deduction of 2.5M should be applied');
assert.strictEqual(snapshot.taxableBase, 75980000, 'taxable base should subtract basic deduction after costs and inherited amount');
assert.strictEqual(snapshot.hasManualBrokerageFee, true, 'manual brokerage fee should be respected when entered');
assert.strictEqual(snapshot.sellBrokerageFeeRate, 0.4, 'automatic brokerage reference rate should still be exposed');
assert.strictEqual(snapshot.autoSellBrokerageFee, 2600000, 'automatic brokerage fee should be available for comparison');
assert.strictEqual(snapshot.hasManualIncomeTaxRate, true, 'manual income tax rate should be respected when entered');
assert.strictEqual(snapshot.incomeTaxBeforeDeduction, 15196000, 'manual tax mode should expose gross income tax');
assert.strictEqual(snapshot.incomeTaxDeduction, 0, 'manual tax mode should not apply a progressive deduction');
assert.strictEqual(snapshot.incomeTax, 15196000, 'income tax should use taxable base and income tax rate');
assert.strictEqual(snapshot.localIncomeTax, 1519600, 'local income tax should use income tax and local tax rate');
assert.strictEqual(snapshot.totalTax, 16715600, 'local income tax should be added to income tax');
assert.strictEqual(snapshot.totalCost, 598235602, 'total cost should include burden, selling fee, and tax');
assert.strictEqual(snapshot.afterTaxProfit, 51764398, 'after-tax profit should subtract total costs and tax from sale price');
assert.strictEqual(snapshot.breakEvenSalePrice, 583635387, 'break-even sale price is unified to the solved inverse value (same as breakEvenSalePriceSolved)');
assert.strictEqual(snapshot.breakEvenSalePriceSolved, 583635387, 'solved break-even sale price should run binary search with sale-dependent tax and fee');
assert.strictEqual(snapshot.breakEvenSalePriceTotalCost, 598235602, 'total cost at the current expected sale price stays available separately');
assert.strictEqual(snapshot.holdingMonthlyCost, 5333334, 'monthly holding cost should average interest, management, and repair costs over holding months');
assert(snapshot.roi > 28.9 && snapshot.roi < 29.1, 'ROI should be calculated from after-tax profit / required cash');
assert.strictEqual(snapshot.acquisitionTaxRateSource, '직접 입력', 'manual acquisition tax rate should be marked as direct input');
assert(snapshot.maxBid && snapshot.maxBid.feasible, 'max bid back-calculation should be exposed');
assert.strictEqual(snapshot.maxBid.amount, 536209852, 'max bid should satisfy 20% after-tax ROI on the expected sale price');
assert.strictEqual(snapshot.maxBid.criterion, 'roi');
assert(snapshot.maxBid.roi >= 20 && snapshot.maxBid.roi < 20.01, 'after-tax ROI at max bid should meet the 20% target');
assert.strictEqual(snapshot.breakEvenBid, 585642545, 'break-even bid at the target sale price should be solved');
const atMaxBid = api.computePlan({ ...mainPlanInput, plannedBid: String(snapshot.maxBid.amount) }, report);
const aboveMaxBid = api.computePlan({ ...mainPlanInput, plannedBid: String(snapshot.maxBid.amount + 1) }, report);
assert(atMaxBid.roi >= 20, 'max bid amount should meet the target ROI');
assert(aboveMaxBid.roi < 20, 'one won above the max bid should miss the target ROI');

const autoLoan = api.computePlan({
  ...api.FIELD_DEFAULTS,
  plannedBid: '520000000',
  roomDeduction: '55000000',
}, report);
assert.strictEqual(autoLoan.suggestedLoan, 361000000, 'blank loan amount should use min(appraisal 60%, bid 80%) minus room deduction');
assert.strictEqual(autoLoan.loanAmount, 361000000, 'blank loan input should reflect the suggested reference loan amount');

const spreadsheetReference = api.computePlan({
  ...api.FIELD_DEFAULTS,
  plannedBid: '180000000',
  expectedSalePrice: '235000000',
  registryCost: '360000',
  legalFee: '800000',
  repairCost: '10000000',
  evictionCost: '1800000',
  annualInterestRate: '4.7',
  holdingMonths: '5',
  prepaymentPenaltyRate: '0.5',
  rentDeposit: '20000000',
  monthlyRent: '800000',
}, {
  basic: {},
  inherited: { total: 0 },
  bidRec: { base: 234000000 },
  risk: { level: 'ok' },
});
assert.strictEqual(spreadsheetReference.suggestedLoan, 140400000, 'spreadsheet reference should use appraised 60% auto loan cap');
assert.strictEqual(spreadsheetReference.monthlyInterest, 549900, 'spreadsheet reference should calculate monthly interest from 4.7%');
assert.strictEqual(spreadsheetReference.holdingInterest, 2749500, 'spreadsheet reference should carry holding interest for five months');
assert.strictEqual(spreadsheetReference.prepaymentPenalty, 702000, 'spreadsheet reference should calculate 0.5% prepayment penalty');
assert.strictEqual(spreadsheetReference.sellBrokerageFeeRate, 0.4, 'sale price around 235M should use 0.4% brokerage reference');
assert.strictEqual(spreadsheetReference.sellBrokerageFee, 940000, 'blank brokerage fee should auto-calculate from expected sale price');
assert.strictEqual(spreadsheetReference.gainBeforeDeduction, 38418000, 'capital gain should include auto brokerage and deductible costs excluding holding interest');
assert.strictEqual(spreadsheetReference.basicDeduction, 2500000, 'basic deduction should be applied before tax bracket');
assert.strictEqual(spreadsheetReference.taxableBase, 35918000, 'taxable base should subtract basic deduction from capital gain');
assert.strictEqual(spreadsheetReference.incomeTaxRate, 50, 'holding 5 months should use the 50% short-term rate');
assert.strictEqual(spreadsheetReference.incomeTaxDeduction, 0, 'short-term rate should not apply progressive deduction');
assert.strictEqual(spreadsheetReference.incomeTax, 17959000, 'short-term income tax should use the 50% rate on taxable base');
assert.strictEqual(spreadsheetReference.localIncomeTax, 1795900, 'local income tax should follow auto income tax');
assert.strictEqual(spreadsheetReference.requiredCash, 57991500, 'required cash should include bid costs minus auto loan');
assert.strictEqual(spreadsheetReference.afterTaxProfit, 15913600, 'after-tax profit should reflect auto fee and short-term tax');
assert.strictEqual(spreadsheetReference.monthlyRentNet, 250100, 'monthly rent net should subtract loan interest from monthly rent');
assert.strictEqual(spreadsheetReference.annualRentNet, 3001200, 'annual rent net should annualize monthly rent net');
assert.strictEqual(spreadsheetReference.rentNetInvestment, 35242000, 'rent net investment should subtract holding interest and deposit');
assert(spreadsheetReference.rentYield > 8.51 && spreadsheetReference.rentYield < 8.52, 'rent yield should follow monthly rent spreadsheet structure');

// 보유 12~24개월 미만: 단기 40%
const oneToTwoYears = api.computePlan({
  ...api.FIELD_DEFAULTS,
  plannedBid: '180000000',
  expectedSalePrice: '235000000',
  registryCost: '360000',
  legalFee: '800000',
  repairCost: '10000000',
  evictionCost: '1800000',
  annualInterestRate: '4.7',
  holdingMonths: '12',
  prepaymentPenaltyRate: '0.5',
}, { basic: {}, inherited: { total: 0 }, risk: { level: 'ok' } });
assert.strictEqual(oneToTwoYears.incomeTaxRate, 40, 'holding 12~23 months should use the 40% short-term rate');
assert.strictEqual(oneToTwoYears.incomeTaxDeduction, 0, '1~2 year short-term rate has no progressive deduction');

// 보유 24개월 이상: 누진세율 + 누진공제
const twoYearsPlus = api.computePlan({
  ...api.FIELD_DEFAULTS,
  plannedBid: '180000000',
  expectedSalePrice: '235000000',
  registryCost: '360000',
  legalFee: '800000',
  repairCost: '10000000',
  evictionCost: '1800000',
  annualInterestRate: '4.7',
  holdingMonths: '24',
  prepaymentPenaltyRate: '0.5',
}, { basic: {}, inherited: { total: 0 }, risk: { level: 'ok' } });
assert.strictEqual(twoYearsPlus.incomeTaxRate, 15, 'holding 24 months or more should use the progressive bracket');
assert.strictEqual(twoYearsPlus.taxBracketLabel, '5,000만원 이하');
assert.strictEqual(twoYearsPlus.incomeTaxDeduction, 1260000, 'long-term progressive rate should apply progressive deduction');
assert.strictEqual(twoYearsPlus.taxableBase, 35900000);
assert.strictEqual(twoYearsPlus.incomeTax, 4125000, 'progressive income tax should match the bracket');

// 취득세율 자동 제안: 토지·상가(비주거) 4.6%, 주택 구간별 1.1/2.2/3.3%, 직접 입력 우선
const landReport = { basic: { '물건종별': '토지', '감정평가액': '780,000,000원', '최저매각가격': '500,000,000원' }, inherited: { total: 0 }, risk: { level: 'ok' } };
const landPlan = api.computePlan({ ...api.FIELD_DEFAULTS, plannedBid: '500000000', expectedSalePrice: '650000000', holdingMonths: '36' }, landReport);
assert.strictEqual(landPlan.propertyKind, 'non_housing');
assert.strictEqual(landPlan.acquisitionTaxRate, 4.6, 'land should default to 4.6% acquisition tax');
assert.strictEqual(landPlan.acquisitionTaxRateSource, '자동 제안');
assert.strictEqual(landPlan.acquisitionTax, 23000000, 'land acquisition tax should use 4.6% of bid');
const landOverride = api.computePlan({ ...api.FIELD_DEFAULTS, plannedBid: '500000000', acquisitionTaxRate: '2' }, landReport);
assert.strictEqual(landOverride.acquisitionTaxRate, 2, 'manual acquisition tax rate should override auto suggestion');
assert.strictEqual(landOverride.acquisitionTax, 10000000);
assert.strictEqual(landOverride.acquisitionTaxRateSource, '직접 입력');
[
  [500000000, 1.1, 5500000],
  [600000000, 1.1, 6600000],
  [750000000, 2.2, 16500000],
  [1000000000, 3.3, 33000000],
].forEach(([bid, rate, tax]) => {
  const housing = api.computePlan({ ...api.FIELD_DEFAULTS, plannedBid: String(bid), propertyKind: 'housing' }, { basic: {}, inherited: { total: 0 }, risk: { level: 'ok' } });
  assert.strictEqual(housing.acquisitionTaxRate, rate, `housing bid ${bid} should suggest ${rate}%`);
  assert.strictEqual(housing.acquisitionTax, tax, `housing bid ${bid} acquisition tax should be ${tax}`);
});
const userKind = api.computePlan({ ...api.FIELD_DEFAULTS, plannedBid: '500000000', propertyKind: 'non_housing' }, { basic: {}, inherited: { total: 0 } });
assert.strictEqual(userKind.acquisitionTaxRate, 4.6, 'user-selected non-housing should apply 4.6%');

// 목표 순수익 기준 최대 응찰가 역산과 경계 검산
const profitTargetPlan = {
  ...api.FIELD_DEFAULTS,
  plannedBid: '520000000',
  expectedSalePrice: '650000000',
  acquisitionTaxRate: '1.1',
  registryCost: '1000000',
  legalFee: '800000',
  unpaidManagementFee: '2000000',
  repairCost: '20000000',
  evictionCost: '5000000',
  loanAmount: '400000000',
  annualInterestRate: '5',
  holdingMonths: '6',
  prepaymentPenaltyRate: '1',
  sellBrokerageFee: '3000000',
  localIncomeTaxRate: '10',
  targetSalePrice: '650000000',
  targetRoi: '',
  targetProfit: '50000000',
};
const profitTarget = api.computePlan(profitTargetPlan, report);
assert.strictEqual(profitTarget.maxBid.criterion, 'profit');
assert.strictEqual(profitTarget.maxBid.amount, 468765794, 'profit target max bid should be solved by binary search');
const atProfitMax = api.computePlan({ ...profitTargetPlan, plannedBid: String(profitTarget.maxBid.amount) }, report);
const aboveProfitMax = api.computePlan({ ...profitTargetPlan, plannedBid: String(profitTarget.maxBid.amount + 1) }, report);
assert.strictEqual(atProfitMax.afterTaxProfit, 50000000, 'after-tax profit at max bid should meet the minimum profit');
assert(aboveProfitMax.afterTaxProfit < 50000000, 'one won above max bid should miss the minimum profit');

// 세전수익이 250만 원 미만이면 기본공제는 세전수익까지만 적용된다
const tinyGain = api.computePlan({ ...api.FIELD_DEFAULTS, plannedBid: '100000000', expectedSalePrice: '101500000', acquisitionTaxRate: '0', sellBrokerageFee: '0', loanAmount: '0', holdingMonths: '36' }, { basic: {}, inherited: { total: 0 }, risk: { level: 'ok' } });
assert.strictEqual(tinyGain.gainBeforeDeduction, 1500000);
assert.strictEqual(tinyGain.basicDeduction, 1500000, 'basic deduction should cap at capital gain');
assert.strictEqual(tinyGain.taxableBase, 0);
assert.strictEqual(tinyGain.incomeTax, 0);

// 목표 매도가·예상 매도가가 없으면 최대 응찰가는 계산하지 않는다
const noSaleTarget = api.computePlan({ ...api.FIELD_DEFAULTS, plannedBid: '520000000' }, report);
assert.strictEqual(noSaleTarget.maxBid, null);
assert.strictEqual(noSaleTarget.breakEvenSalePriceSolved, 558007582, 'solved break-even sale price should still be exposed');

storage.set(api.storageKey(report), '520000000');
assert.strictEqual(api.loadPlan(report).plannedBid, '520000000', 'old single-number storage must stay readable');

storage.set(api.storageKey(report), JSON.stringify({
  plannedBid: '520000000',
  sellBrokerageFee: '0',
  incomeTaxRate: '0',
}));
const migratedPlan = api.loadPlan(report);
assert.strictEqual(migratedPlan.sellBrokerageFee, '', 'legacy zero brokerage default should migrate to blank auto mode');
assert.strictEqual(migratedPlan.incomeTaxRate, '', 'legacy zero tax default should migrate to blank auto mode');

api.savePlan(report, { ...api.FIELD_DEFAULTS, plannedBid: '530000000', repairCost: '10000000' });
const stored = JSON.parse(storage.get(api.storageKey(report)));
assert.strictEqual(stored.plannedBid, '530000000', 'new storage should keep planned bid in JSON');
assert.strictEqual(stored.repairCost, '10000000', 'new storage should keep cost fields in JSON');

const requiredCopySummaryHooks = [
  'function loadBidPlanSnapshot',
  'window.__auctionBidPlan.currentSnapshot',
  'FINAL_JUDGMENT_STORAGE_KEY',
  'function appendFinalJudgmentSummary',
  '최종 검토 방향',
  '다음 확인순서',
  '입찰가·자금 계산',
  '필요 현금',
  '세후수익',
  '금융기관·세무 확인',
];
for (const needle of requiredCopySummaryHooks) {
  assert(copySummarySource.includes(needle), `copy summary should include ${needle}`);
}

const requiredBidPlanDisplayHooks = [
  '핵심 계산 결과',
  '상세 비용·대출·세금 입력',
  '상세 계산값 보기',
  'v2-bid-entry-block',
  'v2-bid-summary-block',
  'v2-bid-advanced-inputs',
  'v2-bid-toggle',
  'v2-bid-detail-kpis',
  'v2-bid-calculation-detail',
  '계산 상세',
  '취득세+지방세',
  '감정가 기준 대출',
  '낙찰가 기준 대출',
  '방공제 금액',
  '중도상환수수료',
  '중개수수료 산정',
  '소득세율',
  '누진공제',
  '양도세/소득세',
  '양도세 지방세',
  '월세 셋팅',
  '월세 셋팅 참고',
  '총 비용(세금 포함)',
  '권리관계와 명도 가능성',
  'function brokerageRateForSale',
  'function taxBracketForBase',
  'data-bid-plan="totalCost"',
  'data-bid-plan="rentYield"',
  '목표 기반 최대 응찰가 역산',
  '최대 응찰가(진입 가능)',
  '손익분기 매도가(세금 반영)',
  'data-bid-plan="maxBidAmount"',
  'data-bid-plan="acquisitionTaxNote"',
  'data-bid-plan="taxAssumptionNotes"',
  'function holdingTaxRule',
  'function acquisitionTaxSuggestion',
  'function solveMaxBid',
  'function solveBreakEvenSalePrice',
];
for (const needle of requiredBidPlanDisplayHooks) {
  assert(bidPlanSource.includes(needle), `bid plan display should include ${needle}`);
}

const requiredBidPlanStyleHooks = [
  '.v2-bid-plan-card {',
  '.v2-bid-entry-block {',
  '.v2-bid-summary-block {',
  '.v2-bid-plan-card details.v2-form-block > summary::after',
  'content: "열기";',
  'content: "접기";',
  '.v2-bid-calculation-detail,',
  '.v2-bid-rent-block {',
  'body .v2-bid-plan-card .v2-input-grid {\n    grid-template-columns: 1fr;',
  'body .v2-bid-plan-card details.v2-form-block > summary {',
];
for (const needle of requiredBidPlanStyleHooks) {
  assert(styleSource.includes(needle), `bid plan style should include ${needle}`);
}

const dataBindings = [...bidPlanSource.matchAll(/data-bid-plan="([^"]+)"/g)].map((match) => match[1]);
const duplicateBindings = dataBindings.filter((key, index) => dataBindings.indexOf(key) !== index);
assert.deepStrictEqual(duplicateBindings, [], 'bid plan display bindings should not be duplicated');

const requiredFinalJudgmentHooks = [
  'function bidPlanSnapshot',
  'window.__auctionBidPlan?.currentSnapshot',
  'function nextChecks',
  '다음 확인순서',
  '최저가 기준 실질부담',
  '손익분기 매도가',
  '필요 현금',
  '세후수익',
  '수익률',
  '입찰가 산정',
];
for (const needle of requiredFinalJudgmentHooks) {
  assert(finalJudgmentSource.includes(needle), `final judgment should include ${needle}`);
}

console.log('Bid plan calculation guard passed.');
