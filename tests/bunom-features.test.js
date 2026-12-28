const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const bidPlanSource = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-bid-plan.js'), 'utf8');
const molitSource = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-molit-trades.js'), 'utf8');
const styleSource = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const activity = require(path.join(ROOT, 'src', 'molitActivity.js'));
const fixture = require(path.join(__dirname, 'fixtures', 'mock-molit-activity.js'));

// ── 1. 입찰가 계산: 매매사업자 모드 · 건물분 부가가치세 ───────────────
const storage = new Map();
const bidSandbox = {
  window: { __auctionV2: { state: { report: null } } },
  document: { getElementById: () => null, dispatchEvent: () => {} },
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
vm.createContext(bidSandbox);
vm.runInContext(bidPlanSource, bidSandbox, { filename: 'app-v2-bid-plan.js' });
const bidApi = bidSandbox.window.__auctionBidPlan;
assert(bidApi, 'bid plan bridge should be exposed');

const report = {
  court: '서울중앙지방법원',
  caseNo: '2021타경110754',
  basic: { 감정평가액: '700,000,000원', 최저매각가격: '500,000,000원', 입찰보증금률: '10%' },
  inherited: { total: 10_000_000 },
  bidRec: {},
  risk: { level: 'warn' },
};
const basePlan = {
  ...bidApi.FIELD_DEFAULTS,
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
};

const individual = bidApi.computePlan(basePlan, report);
assert.strictEqual(individual.traderMode, 'individual', '기본값은 개인 양도세');
assert.strictEqual(individual.basicDeduction, 2_500_000, '개인 모드는 기본공제 250만 원 유지');
assert.strictEqual(individual.incomeTaxRate, 50, '개인 단기 6개월은 50%');
assert.strictEqual(individual.buildingVat, 0, '개인 모드는 건물분 부가세 없음');
assert.strictEqual(individual.buildingVatApplies, false);

const dealer = bidApi.computePlan({ ...basePlan, traderMode: 'dealer' }, report);
assert.strictEqual(dealer.isDealerMode, true);
assert.strictEqual(dealer.traderModeLabel, '매매사업자(단타)');
assert.strictEqual(dealer.basicDeduction, 0, '매매사업자 모드는 양도소득 기본공제 미적용');
assert.strictEqual(dealer.taxableBase, dealer.gainBeforeDeduction, '매매사업자 과세표준은 차익 전액');
assert.strictEqual(dealer.incomeTaxRate, 24, '사업소득 누진세율 구간 적용');
assert.strictEqual(dealer.incomeTaxDeduction, 5_760_000, '누진공제 적용');
assert.strictEqual(dealer.incomeTax, Math.round(dealer.taxableBase * 0.24) - 5_760_000);
assert.strictEqual(dealer.localIncomeTax, Math.round(dealer.incomeTax * 0.1));
assert(dealer.totalTax < individual.totalTax, '단타 기준 매매사업자 세금이 개인 단기세율보다 작아야 한다');
assert(dealer.afterTaxProfit > individual.afterTaxProfit, '매매사업자 모드 순수익이 더 큼');
assert(dealer.maxBid.amount > individual.maxBid.amount, '같은 목표 수익률에서 매입 가능 최대 응찰가가 커짐');
assert(dealer.taxAssumptionNotes.some((n) => n.includes('매매사업자(단타) 모드')), '과세 방식 차이 계산식 안내');
assert(dealer.taxAssumptionNotes.some((n) => n.includes('세무사 확인')), '세무사 확인 안내');

// 85㎡ 이하 면세
const dealer85 = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', exclusiveArea: '85' }, report);
assert.strictEqual(dealer85.buildingVatApplies, false);
assert.strictEqual(dealer85.buildingVat, 0, '전용 85㎡ 이하는 건물분 부가세 면세');
// 85㎡ 초과 — 건물분 부가세 10% 반영
const dealer92 = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', exclusiveArea: '92', buildingRatio: '40' }, report);
assert.strictEqual(dealer92.buildingVatApplies, true);
assert.strictEqual(dealer92.buildingVat, 26_000_000, '650,000,000 × 40% × 10%');
assert.strictEqual(dealer92.totalCost, dealer.totalCost + 26_000_000, '건물분 부가세가 총 비용에 추가');
assert.strictEqual(dealer92.afterTaxProfit, dealer.afterTaxProfit - 26_000_000, '순수익에서 부가세 차감');
assert(dealer92.maxBid.amount < dealer.maxBid.amount, '부가세 반영 시 최대 응찰가 하락');
assert(dealer92.taxAssumptionNotes.some((n) => n.includes('건물분 부가가치세 26,000,000원')), '부가세 계산 근거 안내');
// 건물 비율 사용자 조정
const dealer50 = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', exclusiveArea: '92', buildingRatio: '50' }, report);
assert.strictEqual(dealer50.buildingVat, 32_500_000, '건물 비율 50% → 650,000,000 × 50% × 10%');
// 개인 모드에서는 85㎡ 초과여도 부가세 없음
const indiv92 = bidApi.computePlan({ ...basePlan, exclusiveArea: '92' }, report);
assert.strictEqual(indiv92.buildingVatApplies, false);
assert.strictEqual(indiv92.buildingVat, 0);
// 매매사업자 + 직접 입력 세율
const dealerManual = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', incomeTaxRate: '30' }, report);
assert.strictEqual(dealerManual.incomeTaxRate, 30);

// ── 2. 입찰가 5구간 시뮬레이터 ──────────────────────────────────────
const sim = individual.bidSimulator;
assert.strictEqual(sim.available, true);
assert.strictEqual(sim.rows.length, 5, '5구간 표');
assert.strictEqual(sim.lower, 500_000_000, '첫 구간은 최저매각가');
assert.strictEqual(sim.rows[0].bid, 500_000_000);
assert.strictEqual(sim.upper, individual.maxBid.amount, '상한은 최대 응찰가');
assert.strictEqual(sim.upperSource, '최대 응찰가');
assert.strictEqual(sim.rows[4].bid, individual.maxBid.amount);
assert.strictEqual(sim.salePrice, 650_000_000);
for (let i = 0; i < sim.rows.length; i += 1) {
  const row = sim.rows[i];
  assert(row.appraisedRate > 0, '감정가 대비 낙찰가율');
  assert(row.totalBurden > row.bid, '총 투자금은 낙찰가 + 취득비용 + 인수금');
  assert.strictEqual(typeof row.afterTaxProfit, 'number');
  assert.strictEqual(typeof row.roi, 'number');
  if (i > 0) {
    assert(sim.rows[i].bid > sim.rows[i - 1].bid, '입찰가는 오름차순');
    assert(sim.rows[i].afterTaxProfit < sim.rows[i - 1].afterTaxProfit, '입찰가가 오를수록 세후 순수익은 줄어든다');
    assert(sim.rows[i].roi < sim.rows[i - 1].roi, '입찰가가 오를수록 수익률은 줄어든다');
  }
}
assert.strictEqual(sim.rows[4].meetsTarget, true, '최대 응찰가는 목표 수익률을 충족');
const simDealer = dealer92.bidSimulator;
assert.strictEqual(simDealer.rows[0].buildingVat, 26_000_000, '시뮬레이터 행에도 건물분 부가세 반영');
assert(simDealer.rows[0].totalCost >= dealer92.buildingVat + sim.rows[0].totalBurden, '총 비용에 부가세가 포함');

// 최대 응찰가가 없으면 감정가 상한
const noTarget = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '520000000' }, report);
assert.strictEqual(noTarget.maxBid, null);
assert.strictEqual(noTarget.bidSimulator.upper, 700_000_000, '최대 응찰가가 없으면 감정가 상한');
assert.strictEqual(noTarget.bidSimulator.upperSource, '감정가 상한');
assert.strictEqual(noTarget.bidSimulator.rows[0].profitAvailable, false, '예상 매도가가 없으면 수익은 미표시');
assert.strictEqual(noTarget.bidSimulator.rows[0].afterTaxProfit, 0);

// 최저가·감정가도 없으면 계산 불가 안내
const emptyReport = { basic: {}, inherited: { total: 0 }, risk: { level: 'ok' } };
const unavailable = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS }, emptyReport);
assert.strictEqual(unavailable.bidSimulator.available, false);
assert(unavailable.bidSimulator.reason.includes('최저매각가'));

// ── 3. 사건번호 연도 힌트 ─────────────────────────────────────────────
assert.deepStrictEqual(
  { ...bidApi.parseCaseYearHint('2021타경110754') },
  { year: 2021, badge: '2021타경', tone: 'warn', text: '폭등기 감정 시점 주의 — 현 시세 대조 필수' }
);
assert.strictEqual(bidApi.parseCaseYearHint('2022타경5').tone, 'warn');
assert.strictEqual(bidApi.parseCaseYearHint('2023타경12').text, '조정기 감정 시점');
assert.strictEqual(bidApi.parseCaseYearHint('2025타경999').text, '최근 감정 시점 — 향후 시세 변동 유의');
assert.strictEqual(bidApi.parseCaseYearHint('2026타경1').tone, 'info');
assert.strictEqual(bidApi.parseCaseYearHint('2024타경7').text, '감정 시점 연도 확인');
assert.strictEqual(bidApi.parseCaseYearHint('2024타경7').tone, 'muted');
assert.strictEqual(bidApi.parseCaseYearHint('').year, null);

// ── 4. 실거래 활발도 카드 클라이언트 로직 ────────────────────────────
const molitSandbox = {
  window: { __auctionV2: { state: { raw: { basic: { '물건종별': '다세대주택', '감정평가액': '300,000,000원' } }, report: { case: '2021타경110754', court: '서울중앙지방법원' } } }, __auctionBidPlan: bidApi },
  document: { getElementById: () => null, addEventListener: () => {} },
  sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  setInterval: () => 1,
  URLSearchParams,
  fetch: async () => { throw new Error('unexpected fetch'); },
  console,
};
vm.createContext(molitSandbox);
vm.runInContext(molitSource, molitSandbox, { filename: 'app-v2-molit-trades.js' });
const molitApi = molitSandbox.window.__auctionMolitActivity;
assert(molitApi, 'molit activity bridge should be exposed');

assert.strictEqual(molitApi.formatKoreanMoney(72_285_000), '7,229만원');
assert.strictEqual(molitApi.formatKoreanMoney(125_000_000), '1억 2,500만원');
assert.strictEqual(molitApi.formatKoreanMoney(100_000_000), '1억원');
assert.strictEqual(molitApi.formatKoreanMoney(0), '-');

const summaries = activity.summarizeByType(fixture.generateTrades(), { months: 12 });
const pickedRh = molitApi.pickActivitySummary({ summary: summaries });
assert.strictEqual(pickedRh.key, 'rh', '다세대주택은 연립·다세대 실거래를 우선 사용');
assert.strictEqual(pickedRh.label, '연립·다세대');
assert.strictEqual(pickedRh.fallback, false);

molitSandbox.window.__auctionV2.state.raw.basic['물건종별'] = '아파트';
const pickedApt = molitApi.pickActivitySummary({ summary: summaries });
assert.strictEqual(pickedApt.key, 'apt', '아파트는 아파트 실거래를 사용');

molitSandbox.window.__auctionV2.state.raw.basic['물건종별'] = '알수없음';
const pickedUnknown = molitApi.pickActivitySummary({ summary: summaries });
assert.strictEqual(pickedUnknown.key, 'rh', '용도를 모르면 거래가 가장 많은 유형을 대체 선택');
assert.strictEqual(pickedUnknown.fallback, false);

const farMismatch = molitApi.evaluateMismatch(summaries.rh, { priceWon: 300_000_000, area: 92, priceLabel: '감정가 3억원' });
assert.strictEqual(farMismatch.priceMismatch, true);
assert.strictEqual(farMismatch.areaMismatch, true);
assert(farMismatch.warnings[0].includes('가격대 미스매치 주의'));
assert(farMismatch.warnings[0].includes('감정가 3억원'));
assert(farMismatch.warnings[1].includes('전용면적 미스매치 주의'));

const nearMismatch = molitApi.evaluateMismatch(summaries.rh, { priceWon: 72_000_000, area: 39, priceLabel: '감정가 7,200만원' });
assert.strictEqual(nearMismatch.warnings.length, 0);

assert.strictEqual(molitApi.parseCaseYearHintLocal('2021타경1').tone, 'warn');
assert.strictEqual(molitApi.parseCaseYearHintLocal('2023타경1').text, '조정기 감정 시점');
assert.strictEqual(molitApi.parseCaseYearHintLocal('x').badge, '연도 미확인');

// ── 5. 화면 연결 고리 가드 ────────────────────────────────────────────
const bidHooks = [
  '입찰가 5구간 시뮬레이터',
  'v2BidSimulatorTable',
  'renderBidSimulatorHtml',
  'buildBidSimulator',
  'data-sim-bid',
  'data-bid-mode="dealer"',
  'data-bid-mode="individual"',
  'data-bid-plan="buildingVat"',
  'data-bid-plan="buildingVatNote"',
  'data-bid-plan="traderModeLabel"',
  'data-bid-plan="taxModeNote"',
  '매매사업자(단타)',
  '전용면적(㎡)',
  '건물 비율(%)',
  'data-year-hint="bid-plan"',
  'v2-year-hint',
  'parseCaseYearHint',
  '건물분 부가가치세',
  '세무사 확인이 필요합니다',
  '행을 누르면 입찰 예정가에 반영됩니다',
];
bidHooks.forEach((needle) => assert(bidPlanSource.includes(needle), `bid plan should include ${needle}`));

const molitHooks = [
  '거래 활발도 · 주력 수요층',
  '연 300건 기준 통과',
  '연 300건 기준 미달',
  '이상치 제외',
  '연환산 거래량',
  '주력 가격대(최빈 구간)',
  '주력 면적대(최빈 구간)',
  '미스매치 주의',
  '/api/molit/activity',
  'v2MolitAreaInput',
  'v2MolitMismatchLines',
  'data-year-hint="molit"',
  'renderActivityBins',
  'evaluateMismatch',
  'auction:bid-plan-change',
];
molitHooks.forEach((needle) => assert(molitSource.includes(needle), `molit trades should include ${needle}`));

const styleHooks = [
  '.v2-year-hint {',
  '.v2-year-hint.warn {',
  '.v2-mode-toggle {',
  '.v2-mode-btn.active {',
  '.v2-bid-sim-row.is-planned {',
  '.v2-bid-sim-tags em {',
  '.v2-activity-dists {',
  '.v2-activity-bar i {',
  '.v2-mismatch-warning {',
  '.v2-molit-area-field {',
];
styleHooks.forEach((needle) => assert(styleSource.includes(needle), `style.css should include ${needle}`));

console.log('Bunom 4-feature guard passed (bid plan + molit activity + year hint).');
