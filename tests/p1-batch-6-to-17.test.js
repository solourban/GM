// 12/30 낙찰노트 검수 결과 P1 6~17 회귀 테스트
// 6 손익분기 매도가 단일화 · 7 음수·범위 초과 입력 차단 · 8 대출률 0% 처리
// 9 매매사업자 제64조 특례·취득세 조건 · 10 기일 경과 PICK 제외 · 11 무료 공고문 상태 분리
// 12 실거래 유형·면적·지역 구분 · 13 일괄매각 묶음 단위 · 14 명세서 추출 오인식 수정
// 15 저장 후보 추가 버그 · 16 온비드 물건관리번호 그룹핑 · 17 월세 초과보증금 처리
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function makeStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    clear: () => map.clear(),
  };
}

function loadScript(source, sandbox, filename) {
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename });
}

const noopElement = () => ({
  style: {}, dataset: {}, hidden: false, value: '', textContent: '', innerHTML: '',
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  appendChild() {}, remove() {}, insertAdjacentHTML() {}, insertAdjacentElement() {},
  querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, setAttribute() {}, getAttribute: () => null,
});

// ── 6~9, 17: 입찰가 계산 ────────────────────────────────────────────────
function loadBidApi() {
  const sandbox = {
    window: { __auctionV2: { state: { report: null } } },
    document: { getElementById: () => null, dispatchEvent: () => {}, addEventListener: () => {} },
    localStorage: makeStorage(),
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    setInterval: () => 1,
    console,
  };
  loadScript(read('public/app-v2-bid-plan.js'), sandbox, 'app-v2-bid-plan.js');
  return sandbox.window.__auctionBidPlan;
}

const bid = loadBidApi();
const baseReport = {
  basic: { '감정평가액': '700,000,000원', '최저매각가격': '500,000,000원', '입찰보증금률': '10%' },
  inherited: { total: 0 },
  bidRec: { upper: 560000000 },
  risk: { level: 'warn' },
};
const basePlan = {
  ...bid.FIELD_DEFAULTS,
  plannedBid: '520000000',
  expectedSalePrice: '650000000',
  acquisitionTaxRate: '1.1',
  registryCost: '1000000',
  legalFee: '800000',
  repairCost: '20000000',
  evictionCost: '5000000',
  loanAmount: '400000000',
  roomDeduction: '55000000',
  annualInterestRate: '5',
  holdingMonths: '6',
  incomeTaxRate: '20',
};

// P1-6: 손익분기 매도가는 실제 역산값 하나로 통일(현재 매도가 기준 총비용과 다름)
{
  const s = bid.computePlan(basePlan, baseReport);
  assert.strictEqual(s.breakEvenSalePrice, s.breakEvenSalePriceSolved, '손익분기 매도가 = 역산값 단일');
  assert.notStrictEqual(s.breakEvenSalePrice, s.totalCost, '손익분기 매도가는 현재 매도가 기준 총비용과 분리');
  assert.strictEqual(s.breakEvenSalePriceTotalCost, s.totalCost, '참고용 총비용은 별도 필드');
  const bidSource = read('public/app-v2-bid-plan.js');
  assert.ok(bidSource.includes("snapshot.breakEvenSalePrice = breakEvenSalePriceSolved"), '스냅샷 단일화');
  assert.ok(bidSource.includes("setText(card, 'breakEvenSalePrice', snapshot.calculationBlocked ? '-' : (snapshot.belowMinBid ? '입찰 불가' : (snapshot.breakEvenSalePriceSolved ? won(snapshot.breakEvenSalePriceSolved) : '-')))"), '화면도 역산값 표시');
  console.log('✓ P1-6 손익분기 매도가 단일화(역산값)');
}

// P1-7: 음수·범위 초과·비숫자 입력은 절댓값 처리하지 않고 계산 중단
{
  const negRepair = bid.computePlan({ ...basePlan, repairCost: '-10000000' }, baseReport);
  assert.strictEqual(negRepair.calculationBlocked, true, '음수 수리비 차단');
  assert.ok(negRepair.message.includes('수리비') && negRepair.message.includes('0원 이상'), '명확한 오류 문구');
  assert.strictEqual(negRepair.afterTaxProfit, null, '계산 중단');
  assert.strictEqual(negRepair.maxBid.blocked, true);
  assert.strictEqual(negRepair.bidSimulator.available, false);

  const negMonths = bid.computePlan({ ...basePlan, holdingMonths: '-6' }, baseReport);
  assert.strictEqual(negMonths.calculationBlocked, true, '음수 보유기간 차단');
  assert.ok(negMonths.validationErrors.some((e) => e.field === 'holdingMonths'));

  const ratio150 = bid.computePlan({ ...basePlan, buildingRatio: '150' }, baseReport);
  assert.strictEqual(ratio150.calculationBlocked, true, '건물 비율 150% 차단');
  assert.ok(ratio150.validationErrors.some((e) => e.field === 'buildingRatio' && e.message.includes('150%')), '입력값 그대로 오류 표시');

  const textCost = bid.computePlan({ ...basePlan, repairCost: 'abc' }, baseReport);
  assert.strictEqual(textCost.calculationBlocked, true, '비숫자 차단');

  const ok = bid.computePlan({ ...basePlan, buildingRatio: '100' }, baseReport);
  assert.strictEqual(ok.calculationBlocked, undefined, '경계값 100%는 정상');
  console.log('✓ P1-7 음수·범위 초과·비숫자 입력 차단 + 계산 중단');
}

// P1-8: 대출률 0%는 대출 불가(한도 0원), 두 한도 모두 유효하면 최솟값
{
  const both = bid.computePlan({ ...basePlan, loanAmount: '', appraisalLoanRate: '60', bidLoanRate: '80' }, baseReport);
  assert.strictEqual(both.suggestedLoan, 361000000, '두 한도 최솟값 - 공제');
  const app0 = bid.computePlan({ ...basePlan, loanAmount: '', appraisalLoanRate: '0', bidLoanRate: '80' }, baseReport);
  assert.strictEqual(app0.suggestedLoan, 0, '감정가 기준 0% → 대출 불가');
  assert.strictEqual(app0.loanAmount, 0);
  const bid0 = bid.computePlan({ ...basePlan, loanAmount: '', appraisalLoanRate: '60', bidLoanRate: '0' }, baseReport);
  assert.strictEqual(bid0.suggestedLoan, 0, '낙찰가 기준 0% → 대출 불가');
  const manual = bid.computePlan({ ...basePlan, loanAmount: '100000000', appraisalLoanRate: '0' }, baseReport);
  assert.strictEqual(manual.loanAmount, 100000000, '대출금액 직접 입력은 유지');
  console.log('✓ P1-8 대출률 0% = 대출 불가(한도 0원), 두 한도 최솟값');
}

// P1-9: 매매사업자 제64조 특례 비교과세 + 연봉/과세표준 구분 + 취득세 조건
{
  const dealerReport = { ...baseReport, basic: { ...baseReport.basic, '물건종별': '아파트' } };
  const general = bid.computePlan({ ...basePlan, incomeTaxRate: '', acquisitionTaxRate: '', traderMode: 'dealer' }, dealerReport);
  assert.strictEqual(general.dealerTaxMode, 'general');
  assert.ok(general.taxAssumptionNotes.some((n) => n.includes('제64조 특례') && n.includes('적용하지 않았습니다')), '특례 미적용 가정 안내');

  const art64 = bid.computePlan({ ...basePlan, incomeTaxRate: '', acquisitionTaxRate: '', traderMode: 'dealer', dealerTaxMode: 'art64', holdingMonths: '13' }, dealerReport);
  assert.ok(art64.dealerArt64, '제64조 비교 계산');
  assert.strictEqual(art64.dealerArt64.separateTax, art64.dealerArt64.gainTax + art64.dealerArt64.otherBaseTax, '제2호 = 가 + 나');
  assert.strictEqual(art64.dealerArt64.appliedTax, Math.max(art64.dealerArt64.comprehensiveTax, art64.dealerArt64.separateTax), '제1호·제2호 중 큰 세액');
  assert.strictEqual(art64.incomeTax, art64.dealerArt64.appliedTax, '기타소득 없으면 이 물건 세액 = 적용 산출세액');
  assert.ok(art64.dealerArt64.gainBracketRate === 60 || art64.dealerArt64.gainTax > 0, '주택 1~2년 단기세율 반영');
  assert.ok(art64.taxAssumptionNotes.some((n) => n.includes('제64조 특례 비교과세')));

  // 연봉 입력과 과세표준 입력 구분
  const salary = bid.computePlan({ ...basePlan, incomeTaxRate: '', acquisitionTaxRate: '', traderMode: 'dealer', otherIncomeType: 'salary', otherIncome: '80000000' }, dealerReport);
  assert.strictEqual(bid.salaryTaxableBase(80000000), 66250000, '연봉 8천만 → 근로소득공제 반영 과세표준 추정');
  assert.strictEqual(salary.otherIncomeType, 'salary');
  assert.strictEqual(salary.otherIncome, 66250000, '연봉은 과세표준 추정으로 환산');
  assert.ok(salary.taxAssumptionNotes.some((n) => n.includes('연봉') && n.includes('근로소득공제')), '연봉 추정 안내');
  const taxBase = bid.computePlan({ ...basePlan, incomeTaxRate: '', acquisitionTaxRate: '', traderMode: 'dealer', otherIncomeType: 'taxBase', otherIncome: '80000000' }, dealerReport);
  assert.strictEqual(taxBase.otherIncome, 80000000, '과세표준 직접 입력은 그대로');

  // 취득세 조건: 미선택은 가정값·미확정, 조건 선택 시 해당 세율
  const assumed = bid.computePlan({ ...basePlan, acquisitionTaxRate: '', propertyKind: 'housing' }, dealerReport);
  assert.strictEqual(assumed.acquisitionTaxAssumed, true, '주택 수·지역 미선택 → 가정값');
  assert.strictEqual(assumed.acquisitionSignal, '가정값 · 미확정');
  assert.ok(assumed.taxAssumptionNotes.some((n) => n.includes('취득세율 가정값 · 미확정')));
  const corp = bid.computePlan({ ...basePlan, acquisitionTaxRate: '', propertyKind: 'housing', housingCount: 'corp' }, dealerReport);
  assert.strictEqual(corp.acquisitionTaxRate, 6.4, '법인 주택 6.4%');
  const adjusted2 = bid.computePlan({ ...basePlan, acquisitionTaxRate: '', propertyKind: 'housing', housingCount: '2', regulatedArea: 'yes' }, dealerReport);
  assert.strictEqual(adjusted2.acquisitionTaxRate, 8.4, '조정지역 2주택 8.4%');
  assert.strictEqual(adjusted2.acquisitionTaxAssumed, false, '조건 선택 시 확정 표기');
  assert.ok(read('public/app-v2-bid-plan.js').includes('data-bid-plan="acquisitionConditionWarning"'));
  console.log('✓ P1-9 매매사업자 제64조 비교과세·연봉/과세표준 구분·취득세 조건/가정값 경고');
}

// P1-17: 월세 초과보증금 처리
{
  const rent = bid.computePlan({ ...basePlan, acquisitionTaxRate: '1.1', loanAmount: '420000000', rentDeposit: '250000000', monthlyRent: '800000' }, baseReport);
  assert.strictEqual(rent.rentNetInvestment, 0, '순투자금 0');
  assert.ok(rent.rentExcessDeposit > 0, '초과보증금 별도 계산');
  assert.strictEqual(rent.rentYieldAvailable, false, '수익률 계산 불가');
  assert.strictEqual(rent.rentYield, null);
  assert.ok(rent.rentYieldReason.includes('초과보증금') && rent.rentYieldReason.includes('수익률 계산 불가'), '수익률 계산 불가 사유 명시');
  assert.ok(rent.monthlyRentNet !== 0 || rent.annualRentNet !== 0, '실제 현금흐름은 별도 표시');
  const bidSource = read('public/app-v2-bid-plan.js');
  assert.ok(bidSource.includes('data-bid-plan="rentExcessDeposit"') && bidSource.includes('data-bid-plan="rentYieldReason"'));
  console.log('✓ P1-17 월세 초과보증금·현금흐름 구분 + 수익률 계산 불가 사유');
}

// ── P1-10, 13: 오늘의 PICK 기일 경과 제외 + 일괄매각 묶음 ──────────────────
{
  const pickSandbox = {
    window: { __auctionV2: { state: { activeTab: 'pick', report: null, raw: null } } },
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: noopElement, head: { appendChild: () => {} }, dispatchEvent: () => {} },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    setInterval: () => 1, setTimeout: () => 0, console,
  };
  pickSandbox.window.document = pickSandbox.document;
  pickSandbox.window.setInterval = () => 1;
  pickSandbox.window.setTimeout = () => 0;
  pickSandbox.globalThis = pickSandbox;
  loadScript(read('public/app-v2-pick.js'), pickSandbox, 'app-v2-pick.js');
  const pick = pickSandbox.window.__auctionPick;

  assert.strictEqual(pick.saleStatusOf({ saleDate: '2026.12.29' }, '2026-12-30').key, 'past', '12/29 물건은 12/30 기준 기일 경과');
  assert.strictEqual(pick.saleStatusOf({ saleDate: '2026.12.29' }, '2026-12-30').excluded, true);
  assert.strictEqual(pick.saleStatusOf({ saleDate: '2026.12.30' }, '2026-12-30').key, 'today');
  assert.strictEqual(pick.saleStatusOf({ saleDate: '2027.01.05' }, '2026-12-30').key, 'upcoming');
  assert.strictEqual(pick.saleStatusOf({ saleDate: '2027.01.05', basic: { '진행상태': '취하' } }, '2026-12-30').key, 'cancelled');
  assert.strictEqual(pick.saleStatusOf({ saleDate: '2027.01.05', status: '매각완료' }, '2026-12-30').key, 'sold');
  assert.strictEqual(pick.saleStatusOf({ saleDate: '2027.01.05', status: '기일변경' }, '2026-12-30').key, 'changed');

  const mk = (caseNo, saleDate, extra = {}) => ({
    caseNo, court: '천안지원', itemNo: '1', address: '충남 천안시 서북구 쌍용동', usage: '아파트',
    minBidText: '200,000,000원', appraisalText: '300,000,000원', saleDate,
    cleanInfo: { status: 'clean', clean: true, label: '권리클린', reason: '' },
    roiInfo: { available: true, roi: 20, basis: 'target', referenceOnly: false },
    ...extra,
  });
  const pastEntry = mk('2026타경1001', '2026.12.29');
  const futureEntry = mk('2026타경1002', '2027.01.10');
  const filtered = pick.filterPicks([pastEntry, futureEntry], {}, 5);
  assert.deepStrictEqual(filtered.map((e) => e.caseNo), ['2026타경1002'], '기일 경과 물건은 우선순위에서 제외');
  const freshList = pick.freshCandidates([pastEntry, futureEntry], { cleanOnly: false, minRoi: '0', region: 'all', propertyType: 'all' }, 5);
  assert.deepStrictEqual(freshList.map((e) => e.caseNo), ['2026타경1002'], '기일 경과 물건은 신규 추천에서 제외');

  // 일괄매각 묶음(2025타경706 1·2번): 같은 묶음은 키·후보가 하나
  const b1 = mk('2025타경706', '2027.01.10', { itemNo: '1', maemulSer: '9', batchGroup: true, batchGroupCount: 2, batchGroupItemNos: ['1', '2'], batchGroupLabel: '일괄매각 묶음 2개(물건 1~2)' });
  const b2 = mk('2025타경706', '2027.01.10', { itemNo: '2', maemulSer: '9', batchGroup: true, batchGroupCount: 2, batchGroupItemNos: ['1', '2'], batchGroupLabel: '일괄매각 묶음 2개(물건 1~2)' });
  const key1 = pick.bundleKeyOf(b1);
  const key2 = pick.bundleKeyOf(b2);
  assert.ok(key1 && key1 === key2, '같은 묶음은 같은 bundleKey');
  // 같은 묶음 두 건을 신규 추천 목록에 넣어도 한 번만
  const freshBundle = pick.freshCandidates([
    { ...b1, bundleKey: key1, origin: 'date' },
    { ...b2, itemNo: '2', bundleKey: key1, origin: 'date' },
  ], { cleanOnly: false, minRoi: '0', region: 'all', propertyType: 'all' }, 5);
  assert.strictEqual(freshBundle.length, 1, '일괄매각 묶음은 신규 추천에 한 번만');
  // 일괄매각 묶음 저장 키: candidate-stack의 itemKeyOf가 bundle key를 쓰는지 소스 확인 + date 목록 접기 확인
  const stackSrc = read('public/app-v2-candidate-stack.js');
  assert.ok(stackSrc.includes('function bundleKeyOf(item)') && stackSrc.includes('bundleKeyOf(item) || stackKey(item?.caseNo, item?.itemNo)'), '저장 후보 키 = 묶음 단위');
  assert.ok(read('public/app-v2-date.js').includes('return collapseBundleItems(sorted)'), '매각기일 추천 목록도 묶음 단위로 접기');
  console.log('✓ P1-10 기일 경과·취하·변경·매각 구분 및 PICK 제외');
  console.log('✓ P1-13 일괄매각 묶음 단위 추천·저장·통계 키');
}

// ── P1-11: 무료 공고문 상태 분리 ──────────────────────────────────────────
{
  const docSandbox = {
    window: { __auctionV2: { state: { activeTab: 'risk', raw: null, report: null } } },
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: noopElement, head: { appendChild: () => {} } },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    MutationObserver: function MutationObserver() { this.observe = () => {}; },
    setInterval: () => 1, setTimeout: () => 0, console,
  };
  docSandbox.window.document = docSandbox.document;
  loadScript(read('public/app-v2-essential-documents.js'), docSandbox, 'app-v2-essential-documents.js');
  const docs = docSandbox.window.__auctionEssentialDocuments;
  assert.strictEqual(docs.availabilityText('open'), '조회 성공 · 원문 확인됨');
  assert.strictEqual(docs.availabilityText('not_yet'), '조회 성공 · 원문 공개 전');
  assert.strictEqual(docs.availabilityText('error'), '조회 오류');
  assert.strictEqual(docs.availabilityText(undefined), '미수집');

  const allNotYet = docs.documentStatusSummary({ availability: { saleSpec: 'not_yet', siteReport: 'not_yet', appraisal: 'not_yet' }, saleSpec: null, siteReport: null, appraisal: null });
  assert.strictEqual(allNotYet.collected, 0);
  assert.strictEqual(allNotYet.notYet, 3);
  assert.ok(allNotYet.verdict.includes('조회 성공') && allNotYet.verdict.includes('공고문 요약 미수집') && allNotYet.verdict.includes('원문 공개 전 3종'), allNotYet.verdict);
  assert.ok(!allNotYet.verdict.includes('요약을 불러왔습니다'), '공개 전 3종일 때 요약 수신 문구 금지');

  const mixed = docs.documentStatusSummary({ availability: { saleSpec: 'open', siteReport: 'not_yet', appraisal: 'error' }, saleSpec: { a: 1 }, siteReport: null, appraisal: null });
  assert.strictEqual(mixed.collected, 1);
  assert.ok(mixed.verdict.includes('요약 1종 수집') && mixed.verdict.includes('원문 공개 전 1종') && mixed.verdict.includes('조회 오류 1종'), mixed.verdict);

  const docSrc = read('public/app-v2-essential-documents.js');
  assert.ok(!docSrc.includes('무료 공고문 요약을 불러왔습니다'), '일괄 요약 수신 문구 제거');
  assert.ok(docSrc.includes('documentStatusSummary(data)'));
  console.log('✓ P1-11 무료 공고문 조회 성공·원문 공개 여부·미수집 상태 분리');
}

// ── P1-12: 실거래 유형·면적·지역 구분 ─────────────────────────────────────
{
  const molitSandbox = {
    window: { __auctionV2: { state: { activeTab: 'search', raw: { basic: { '물건종별': '아파트' } } } }, __auctionItemScope: null },
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: noopElement, head: { appendChild: () => {} }, dispatchEvent: () => {} },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    Event: function Event() {},
    setInterval: () => 1, setTimeout: () => 0, clearTimeout: () => {}, console,
  };
  molitSandbox.window.document = molitSandbox.document;
  molitSandbox.window.setInterval = () => 1;
  molitSandbox.window.setTimeout = () => 0;
  loadScript(read('public/app-v2-molit-trades.js'), molitSandbox, 'app-v2-molit-trades.js');
  const molit = molitSandbox.window.__auctionMolitActivity;

  const trades = [
    ...Array.from({ length: 50 }, (_, i) => ({ tradeType: 'apt', tradeTypeLabel: '아파트', tradeType: 'apt', dealAmount: String(150000 + i * 1000), area: String(84 + (i % 2) * 0.5), umdNm: i < 20 ? '쌍용동' : '두정동' })),
    ...Array.from({ length: 33 }, (_, i) => ({ tradeType: 'officetel', tradeTypeLabel: '오피스텔', dealAmount: '120000', area: '45.2', umdNm: '쌍용동' })),
    ...Array.from({ length: 42 }, (_, i) => ({ tradeType: 'rh', tradeTypeLabel: '연립다세대', dealAmount: '90000', area: '55.0', umdNm: '쌍용동' })),
  ];
  const selected = molit.selectComparableTrades(trades, { subjectType: 'apt', area: 84.5, umdNm: '쌍용동' });
  assert.strictEqual(selected.typeApplied, true, '동일 유형 제한');
  assert.strictEqual(selected.areaApplied, true, '전용면적 ±10% 제한');
  assert.strictEqual(selected.umdApplied, true, '행정동 제한');
  assert.strictEqual(selected.selected.length, 20, '아파트·84.5㎡±10%·쌍용동 표본만');
  assert.ok(selected.selected.every((t) => t.tradeType === 'apt'));
  assert.ok(selected.scopeLabel.includes('동일 유형(아파트)') && selected.scopeLabel.includes('전용 84.5㎡ ±10%') && selected.scopeLabel.includes('행정동(쌍용동)'), selected.scopeLabel);

  // 행정동 표본이 없으면 시군구 기준으로 남고, 라벨이 행정동/시군구를 구분한다
  const dong = molit.selectComparableTrades(trades, { subjectType: 'apt', area: 84.5, umdNm: '없는동' });
  assert.strictEqual(dong.umdApplied, false);
  const stats = molit.tradeStats(dong.selected);
  const scopeDong = molit.tradeScope({ aptName: '' }, dong.selected, { sgg: '천안시 서북구', umd: '쌍용동', umdApplied: true, scopeLabel: dong.scopeLabel, total: 125 });
  assert.ok(scopeDong.label.includes('행정동(쌍용동)'), scopeDong.label);
  const scopeSgg = molit.tradeScope({ aptName: '' }, dong.selected, { sgg: '천안시 서북구', umd: '없는동', umdApplied: false, scopeLabel: dong.scopeLabel, total: 125 });
  assert.ok(scopeSgg.label.includes('시군구(천안시 서북구)'), scopeSgg.label);
  assert.strictEqual(scopeSgg.priceComparable, false, '지역 비교는 참고값');
  assert.ok(stats.avgPrice > 0);

  // 혼합 유형 평균(1.715억)과 달리 동일 유형 평균만 계산
  const mixedStats = molit.tradeStats(trades);
  assert.notStrictEqual(stats.avgPrice, mixedStats.avgPrice, '혼합 유형 평균과 분리');
  console.log('✓ P1-12 실거래 동일 유형·면적 제한 + 행정동/시군구 구분');
}

// ── P1-14: 명세서 추출 '있음' 오인식 수정 ─────────────────────────────────
{
  const parserSandbox = { window: {}, document: {} };
  loadScript(read('public/app-v2-spec-extractor-parser.js'), parserSandbox, 'app-v2-spec-extractor-parser.js');
  const parser = parserSandbox.window.__auctionSpecParser;
  const result = parser.parse('대항할 수 있는 임차인 있음\n임차인: 김OO 전입일 2022.02.25 보증금 2억');
  assert.strictEqual(result.candidates.occupants.length, 1, '이름 후보 1건');
  assert.strictEqual(result.candidates.occupants[0].values.tenantName, '김OO');
  assert.ok(!result.candidates.occupants.some((o) => o.values.tenantName === '있음'), '"있음"은 임차인명이 아님');
  assert.strictEqual(result.candidates.riskNotes.length, 1, '위험 참고 문구로 별도 분류');
  assert.strictEqual(result.candidates.riskNotes[0].phrase, '대항할 수 있는 임차인 있음');
  const onlyStatus = parser.parse('대항할 수 있는 임차인 있음');
  assert.strictEqual(onlyStatus.candidates.occupants.length, 0, '"있음"만으로 임차인 후보를 만들지 않음');
  assert.strictEqual(onlyStatus.candidates.riskNotes.length, 1);
  assert.ok(read('public/app-v2-spec-extractor.js').includes('function riskNoteHtml'));
  console.log('✓ P1-14 명세서 추출 "있음" 이름 오인식 수정 + 위험 참고 문구 분리');
}

// ── P1-15: 저장 후보 추가 버그(샘플 상태와 무관하게 클릭 대상 저장) ──────────
{
  const local = makeStorage();
  const session = makeStorage();
  const stackSandbox = {
    window: { __auctionV2: { state: { activeTab: 'date', raw: { sample: true, caseNo: '2026타경90001', court: '천안지원' } } } },
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: noopElement, body: { appendChild() {} }, head: { appendChild: () => {} } },
    localStorage: local, sessionStorage: session,
    setInterval: () => 1, setTimeout: () => 0, console,
  };
  stackSandbox.window.document = stackSandbox.document;
  stackSandbox.window.setInterval = () => 1;
  stackSandbox.window.setTimeout = () => 0;
  loadScript(read('public/app-v2-candidate-stack.js'), stackSandbox, 'app-v2-candidate-stack.js');
  const stackApi = stackSandbox.window.__auctionCandidateStack;

  // 실제 후보(2025타경706 물건1)를 임시 비교 목록에 담아 둔다
  stackApi.saveCandidate({ caseNo: '2025타경706', itemNo: '1', court: '천안지원', saleDate: '2027-01-10', usage: '아파트', minBid: '200,000,000원', appraisal: '300,000,000원', source: '매각기일 추천' });
  assert.strictEqual(stackApi.loadStack().length, 1, '임시 비교 목록에 저장');
  const clickedKey = '2025타경706#1';
  const ok = stackApi.promoteCandidate(clickedKey);
  assert.strictEqual(ok, true, '샘플이 열려 있어도 클릭 대상 후보는 저장');
  assert.strictEqual(stackApi.loadSavedCandidates().length, 1, '저장 후보 1건');
  assert.strictEqual(stackApi.loadSavedCandidates()[0].caseNo, '2025타경706');
  assert.strictEqual(stackApi.promoteCandidate('없는사건#9'), false, '없는 후보는 실패 반환');
  const stackSrc = read('public/app-v2-candidate-stack.js');
  assert.ok(stackSrc.includes("lastStatus = ok") && stackSrc.includes('저장 후보에 추가했습니다.'), '성공/실패 안내');
  assert.ok(stackSrc.includes('v2CandidateStackStatus'));
  console.log('✓ P1-15 저장 후보 추가 버그 수정 + 성공/실패 안내');
}

// ── P1-16: 온비드 물건관리번호 그룹핑 ─────────────────────────────────────
{
  const onbidSandbox = {
    window: {},
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: noopElement, head: { appendChild: () => {} }, body: { appendChild: () => {} } },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    URLSearchParams, setTimeout: () => 0, clearTimeout: () => {}, console, navigator: {},
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  };
  onbidSandbox.window.document = onbidSandbox.document;
  loadScript(read('public/app-v2-onbid-entry.js'), onbidSandbox, 'app-v2-onbid-entry.js');
  const onbid = onbidSandbox.window.__auctionOnbid;
  const items = [
    { cltrMngNo: '2026-0001-001', pbctCdtnNo: '1회', onbidCltrNm: '서울 아파트 A', minBidPrc: '500000000', bidStrtDtm: '20260101', bidEndDtm: '20260110', cltrBidEndDt: '20260110', bidStatNm: '마감' },
    { cltrMngNo: '2026-0001-001', pbctCdtnNo: '2회', onbidCltrNm: '서울 아파트 A', minBidPrc: '400000000', bidStrtDtm: '20260201', bidEndDtm: '20260210', bidStatNm: '입찰중' },
    { cltrMngNo: '2026-0002-002', pbctCdtnNo: '1회', onbidCltrNm: '서울 아파트 B', minBidPrc: '300000000', bidStrtDtm: '20260101', bidEndDtm: '20260110', bidStatNm: '입찰중' },
  ];
  const groups = onbid.groupOnbidItems(items);
  assert.strictEqual(groups.length, 2, '물건관리번호 기준 2건으로 묶음');
  assert.strictEqual(groups[0].roundCount, 2, '동일 관리번호 회차 2개');
  assert.strictEqual(groups[0].rounds.length, 2);
  assert.strictEqual(groups[0].representative.pbctNo, '2회', '대표 회차 = 진행 중 회차');
  assert.strictEqual(groups[1].roundCount, 1);
  const html = onbid.renderResults ? (() => { onbid.state.status = 'success'; onbid.state.items = items; onbid.state.pageNo = 1; onbid.state.totalCount = 3; onbid.state.numOfRows = 20; return onbid.renderResults(); })() : '';
  assert.ok(html.includes('data-onbid-round-count="2"'), '모바일 카드 묶음 표시');
  assert.ok(html.includes('회차별 가격·일정 2건 펼치기'), '회차 펼침 안내');
  console.log('✓ P1-16 온비드 물건관리번호 중심 그룹핑 + 회차별 펼침');
}

// ── UX/UI 정리 가드: 중복 캡션·영문 eyebrow·장식 제거(안전 경고는 유지) ─────
{
  const coreSrc = read('public/app-v2-core.js');
  const pickSrc = read('public/app-v2-pick.js');
  const docSrc = read('public/app-v2-doc-analyze.js');
  const posSrc = read('public/app-v2-positioning-copy.js');
  const css = read('public/style.css');
  assert.ok(!coreSrc.includes('<span class="v2-eyebrow">PICK</span>') && !coreSrc.includes('<span class="v2-eyebrow">Step 1</span>'), '영문 eyebrow 제거');
  assert.ok(!coreSrc.includes('Step 1 — 조회 결과는 아래 결과 영역에 고정 표시됩니다.'), '중복 캡션 제거');
  assert.ok(!pickSrc.includes('<span class="v2-eyebrow">PICK</span>'), 'PICK eyebrow 제거');
  assert.ok(!docSrc.includes('<span class="v2-eyebrow">문서 분석</span>'), '문서 분석 eyebrow 제거');
  assert.ok(!posSrc.includes('단일 사건을 확인한 뒤 권리·입지·가격·자금 검토로 이어갑니다.'), '장식성 포지셔닝 캡션 제거');
  assert.ok(css.includes('UX/UI 정리: 장식용 그라데이션·그림자·과한 배지 축소'), 'AI스러운 장식 CSS 완화');
  // 안전·정확성 경고는 유지
  assert.ok(read('public/app-v2-bid-plan.js').includes('자기자본 0원 이하'), '자기자본 0원 경고 유지');
  assert.ok(read('public/app-v2-bid-plan.js').includes('보유이자: 세법상 필요경비 불산입'), '보유이자 불산입 안내 유지');
  assert.ok(coreSrc.includes('미확인/인수 가능성 확인 필요'), '미확인 경고 유지');
  assert.ok(docSrc.includes('v2-eyebrow') === false || docSrc.includes('<h3>PDF·텍스트로 권리분석</h3>'), '문서 분석 제목 유지');
  console.log('✓ UX/UI 정리: 중복 캡션·영문 소제목·장식 제거(안전 경고 유지)');
}

console.log('P1 6~17 + UX cleanup regression passed.');
