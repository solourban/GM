const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const analyzer = require(path.join(ROOT, 'src', 'analyzer.js'));

const propertyTypesSource = read('public/app-v2-property-types.js');
const bidPlanSource = read('public/app-v2-bid-plan.js');
const pickSource = read('public/app-v2-pick.js');
const coreSource = read('public/app-v2-core.js');
const savedSource = read('public/app-v2-saved-tab.js');
const bulkSource = read('public/app-v2-bulk-tab.js');
const styleSource = read('public/style.css');
const indexHtml = read('public/index.html');
const packageJson = JSON.parse(read('package.json'));

// ── 0. 저장소·DOM 목 ────────────────────────────────────────────────
function makeStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    clear: () => map.clear(),
    _dump: () => Object.fromEntries(map.entries()),
  };
}

const localStorage = makeStorage();
const sessionStorage = makeStorage();
const sandbox = {
  window: { __auctionV2: { state: { activeTab: 'pick', report: null, raw: null, reportAt: '' } } },
  document: {
    addEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({}),
    head: { appendChild: () => {} },
    dispatchEvent: () => {},
  },
  localStorage,
  sessionStorage,
  CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
  setInterval: () => 1,
  setTimeout: () => 0,
  console,
  URLSearchParams,
};
sandbox.window.document = sandbox.document;
sandbox.window.setInterval = () => 1;
sandbox.window.setTimeout = () => 0;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(propertyTypesSource, sandbox, { filename: 'app-v2-property-types.js' });
vm.runInContext(bidPlanSource, sandbox, { filename: 'app-v2-bid-plan.js' });
vm.runInContext(pickSource, sandbox, { filename: 'app-v2-pick.js' });

const bidApi = sandbox.window.__auctionBidPlan;
const pickApi = sandbox.window.__auctionPick;
const propertyTypes = sandbox.window.__auctionPropertyTypes;
assert(bidApi, 'bid plan API should be exposed');
assert(pickApi, 'pick API should be exposed');
assert.strictEqual(typeof bidApi.computeCoreSnapshot, 'function', 'bid plan should expose computeCoreSnapshot for reuse');

// ── 1. 권리클린 분류: 기존 권리분석 엔진 출력만 재사용 ───────────────────
const cleanRaw = {
  caseNo: '2025타경52054',
  court: '서울중앙지방법원',
  basic: {
    '물건종별': '다세대주택',
    '감정평가액': '700,000,000원',
    '최저매각가격': '500,000,000원',
    '매각기일': '2026-01-15',
    '소재지': '서울특별시 송파구 풍납동 123-4',
    '유찰횟수': '1',
    '입찰보증금률': '10%',
  },
  rights: [
    { '접수일자': '2023-05-01', '권리종류': '근저당권', '권리자': 'OO은행', '채권금액': '300,000,000원' },
    { '접수일자': '2024-06-01', '권리종류': '압류', '권리자': '국세청', '채권금액': '10,000,000원' },
  ],
  tenants: [],
};
const cleanReport = analyzer.analyzeCase({
  raw: cleanRaw,
  manual: { confirmations: { officialDocs: true, tenants: true, specials: true } },
}, 'seoul');
assert.strictEqual(cleanReport.risk.level, 'ok', 'clean fixture risk should be ok from analyzer');
assert.strictEqual(cleanReport.inherited.total, 0);
assert.strictEqual(cleanReport.confirmation.confirmed, true, 'clean fixture must have explicit confirmation');

const cleanClass = pickApi.classifyRights(cleanReport);
assert.strictEqual(cleanClass.status, 'clean');
assert.strictEqual(cleanClass.clean, true);
assert.strictEqual(cleanClass.label, '권리클린');
assert(cleanClass.reason.includes('선순위 인수 위험 없음'), 'clean reason should say no senior takeover risk');

const riskyRaw = {
  ...cleanRaw,
  caseNo: '2024타경110754',
  basic: { ...cleanRaw.basic, '소재지': '서울특별시 강동구 천호동 55-1', '감정평가액': '600,000,000원', '최저매각가격': '420,000,000원' },
  tenants: [
    { '임차인': '김OO', '전입신고일자': '2022.01.15', '확정일자': '2022.01.16', '보증금': '120,000,000' },
  ],
};
const riskyReport = analyzer.analyzeCase(riskyRaw, 'seoul');
assert.notStrictEqual(riskyReport.risk.level, 'ok', 'risky fixture should not be ok from analyzer');
const riskyClass = pickApi.classifyRights(riskyReport);
assert.strictEqual(riskyClass.status, 'review');
assert.strictEqual(riskyClass.clean, false);
assert.strictEqual(riskyClass.label, '주의/인수검토');
assert(riskyClass.reason.includes('대항력 임차인 1명'), `risky reason should mention daehang tenant: ${riskyClass.reason}`);
assert(riskyClass.reason.includes('보증금 인수 가능'));

const noMalsoRaw = { ...cleanRaw, caseNo: '2023타경12345', rights: [], tenants: [] };
const noMalsoReport = analyzer.analyzeCase(noMalsoRaw, 'seoul');
const noMalsoClass = pickApi.classifyRights(noMalsoReport);
assert.strictEqual(noMalsoClass.status, 'review', 'missing malso must not be clean');
assert(noMalsoClass.reason.includes('말소기준권리 확인 필요'), `missing malso reason: ${noMalsoClass.reason}`);

const specialRaw = {
  ...cleanRaw,
  caseNo: '2022타경7777',
  basic: { ...cleanRaw.basic, '소재지': '서울특별시 마포구 성산동 9-1' },
};
const specialReport = analyzer.analyzeCase({
  raw: specialRaw,
  manual: { specials: [{ type: '유치권', holder: '시공사', date: '2021.05.01', amount: '30,000,000' }] },
}, 'seoul');
const specialClass = pickApi.classifyRights(specialReport);
assert.strictEqual(specialClass.status, 'review');
assert(specialClass.reason.includes('특수권리') && specialClass.reason.includes('유치권'), `special right reason: ${specialClass.reason}`);

const unknownClass = pickApi.classifyRights(null);
assert.strictEqual(unknownClass.status, 'unknown');
assert.strictEqual(unknownClass.clean, false);
assert.strictEqual(unknownClass.label, '분석 전');
assert.strictEqual(pickApi.classifyEntry({ caseNo: '2024타경999', court: '서울중앙지방법원' }).status, 'unknown', 'candidate without report is not clean');

// ── 2. 투자대비 예상수익률: 기존 입찰가 계산 로직 재사용 + 기준 표기 ────────
function saveCaseState(report, identity) {
  const key = `${'auction-note:v2.2:case:'}${identity.court}:${identity.year}:${identity.caseNo}`;
  localStorage.setItem(key, JSON.stringify({
    schemaVersion: 3,
    savedAt: new Date().toISOString(),
    identity: { ...identity, key },
    manual: {},
    report,
  }));
}
function savePlan(court, caseNo, plan) {
  localStorage.setItem(`auction-note:v2.2:bid-plan:${court}:${caseNo}`, JSON.stringify({
    ...bidApi.FIELD_DEFAULTS,
    ...plan,
  }));
}

saveCaseState(cleanReport, { court: '서울중앙지방법원', year: '2025', caseNo: '2025타경52054' });
saveCaseState(riskyReport, { court: '서울중앙지방법원', year: '2024', caseNo: '2024타경110754' });

// ① 목표 매도가 기준 (clean case)
savePlan('서울중앙지방법원', '2025타경52054', { plannedBid: '520000000', targetSalePrice: '650000000' });
// ② 예상 매도가 기준 (expected only)
const expectedRaw = {
  ...cleanRaw,
  caseNo: '2025타경31001',
  court: '수원지방법원',
  basic: { ...cleanRaw.basic, '물건종별': '아파트', '감정평가액': '400,000,000원', '최저매각가격': '300,000,000원', '소재지': '경기도 수원시 영통구 100' },
  rights: [{ '접수일자': '2023-01-02', '권리종류': '근저당권', '권리자': 'OO은행', '채권금액': '200,000,000원' }],
  tenants: [],
};
const expectedReport = analyzer.analyzeCase({ raw: expectedRaw, manual: { confirmations: { officialDocs: true, tenants: true, specials: true } } }, 'overcrowded');
saveCaseState(expectedReport, { court: '수원지방법원', year: '2025', caseNo: '2025타경31001' });
savePlan('수원지방법원', '2025타경31001', { plannedBid: '310000000', expectedSalePrice: '420000000' });

// ③ 감정가 기준 참고 (시세 입력 없음) — clean, no plan
const appraisalRaw = {
  ...cleanRaw,
  caseNo: '2024타경44004',
  court: '대전지방법원 천안지원',
  basic: { ...cleanRaw.basic, '물건종별': '다세대주택', '감정평가액': '300,000,000원', '최저매각가격': '210,000,000원', '소재지': '충청남도 천안시 서북구 20' },
  rights: [{ '접수일자': '2023-03-03', '권리종류': '근저당권', '권리자': 'OO은행', '채권금액': '120,000,000원' }],
  tenants: [],
};
const appraisalReport = analyzer.analyzeCase({ raw: appraisalRaw, manual: { confirmations: { officialDocs: true, tenants: true, specials: true } } }, 'other');
saveCaseState(appraisalReport, { court: '대전지방법원 천안지원', year: '2024', caseNo: '2024타경44004' });

// ④ 일괄조회 성공 행 (권리분석 없음 + 감정가·최저가 없음 → 시세 입력 필요)
sessionStorage.setItem('auction-note:v2:bulk-lookup-state', JSON.stringify({
  inputText: '2023타경88008',
  selectedCourt: '서울동부지방법원',
  rows: [{
    ok: true,
    court: '서울동부지방법원',
    year: '2023',
    serial: '88008',
    raw: {
      caseNo: '2023타경88008',
      basic: {
        '사건번호': '2023타경88008',
        '법원': '서울동부지방법원',
        '물건종별': '근린생활시설',
        '소재지': '서울특별시 광진구 자양동 7-8',
        '매각기일': '2026-02-03',
      },
    },
  }],
}));

// ⑤ 저장 후보 (유리한 감정가 비율이지만 권리분석 전)
localStorage.setItem('auction-note:v2:saved-candidates', JSON.stringify([
  {
    caseNo: '2023타경55005',
    court: '부산지방법원',
    usage: '아파트',
    address: '부산광역시 해운대구 우동 1-1',
    minBid: '250,000,000원',
    appraisal: '400,000,000원',
    saleDate: '2026-03-02',
    savedAt: '2026-12-27T09:00:00.000Z',
  },
]));

const cache = pickApi.buildCache();
assert.strictEqual(cache.pool.length, 6, `pool should merge 4 analyzed + bulk + saved: ${cache.pool.length}`);
const findBy = (caseNo) => cache.enriched.find((entry) => entry.caseNo === caseNo);
assert(findBy('2025타경52054'), 'analyzed clean case should be in pool');

const targetEntry = findBy('2025타경52054');
assert.strictEqual(targetEntry.cleanInfo.status, 'clean');
assert.strictEqual(targetEntry.roiInfo.available, true);
assert.strictEqual(targetEntry.roiInfo.basis, 'target');
assert.strictEqual(targetEntry.roiInfo.basisLabel, '목표 매도가 기준');
assert.strictEqual(targetEntry.roiInfo.referenceOnly, false);
assert.strictEqual(targetEntry.roiInfo.salePrice, 650_000_000);
assert.strictEqual(targetEntry.roiInfo.plannedBid, 520_000_000);
assert.strictEqual(targetEntry.roiInfo.plannedBidSource, '입찰 예정가');
const expectedSnapshot = bidApi.computeCoreSnapshot({
  ...bidApi.FIELD_DEFAULTS,
  plannedBid: '520000000',
  targetSalePrice: '650000000',
  expectedSalePrice: '650000000',
}, cleanReport);
assert.strictEqual(targetEntry.roiInfo.roi, expectedSnapshot.roi, 'pick ROI must reuse bid-plan core snapshot');
assert.strictEqual(targetEntry.roiInfo.afterTaxProfit, expectedSnapshot.afterTaxProfit);
assert.strictEqual(targetEntry.roiInfo.requiredCash, expectedSnapshot.requiredCash);

const expectedEntry = findBy('2025타경31001');
assert.strictEqual(expectedEntry.roiInfo.basis, 'expected');
assert.strictEqual(expectedEntry.roiInfo.basisLabel, '예상 매도가 기준');
assert.strictEqual(expectedEntry.roiInfo.salePrice, 420_000_000);

const appraisalEntry = findBy('2024타경44004');
assert.strictEqual(appraisalEntry.cleanInfo.status, 'clean');
assert.strictEqual(appraisalEntry.roiInfo.available, false, '감정가를 시세로 간주해 수익률을 산출하지 않는다');
assert.strictEqual(appraisalEntry.roiInfo.basisLabel, '시세 입력 필요');

const bulkEntry = findBy('2023타경88008');
assert.strictEqual(bulkEntry.cleanInfo.status, 'unknown', 'bulk row without analysis is not clean');
assert.strictEqual(bulkEntry.roiInfo.available, false, 'no sale price and no appraisal → ROI unavailable');
assert.strictEqual(bulkEntry.roiInfo.basisLabel, '시세 입력 필요');
assert.strictEqual(bulkEntry.region, undefined);
assert.strictEqual(pickApi.regionOf(bulkEntry), '서울');

const savedEntry = findBy('2023타경55005');
assert.strictEqual(savedEntry.cleanInfo.status, 'unknown');
assert.strictEqual(savedEntry.roiInfo.available, false, '저장 후보도 감정가만으로 수익률을 산출하지 않는다');
assert.strictEqual(savedEntry.roiInfo.basisLabel, '시세 입력 필요');
assert.strictEqual(pickApi.regionOf(savedEntry), '부산');
assert.strictEqual(pickApi.propertyTypeKeyOf(savedEntry), 'apartment');

// 실거래 평균 기준: 같은 사건 키의 sessionStorage 실거래 캐시만 인정
const tradeRaw = {
  ...cleanRaw,
  caseNo: '2023타경12345',
  basic: { ...cleanRaw.basic, '감정평가액': '500,000,000원', '최저매각가격': '350,000,000원', '소재지': '서울특별시 강남구 역삼동 1' },
  rights: [{ '접수일자': '2023-02-01', '권리종류': '근저당권', '권리자': 'OO은행', '채권금액': '200,000,000원' }],
  tenants: [],
};
const tradeReport = analyzer.analyzeCase(tradeRaw, 'seoul');
saveCaseState(tradeReport, { court: '서울중앙지방법원', year: '2023', caseNo: '2023타경12345' });
const tradeEntry = {
  caseNo: '2023타경12345',
  court: '서울중앙지방법원',
  address: '서울특별시 강남구 역삼동 1',
  usage: '다세대주택',
  minBidText: '350,000,000원',
  appraisalText: '500,000,000원',
  basic: tradeReport.basic,
  report: tradeReport,
};
// 다른 사건의 실거래 캐시는 쓰지 않는다
sessionStorage.setItem('auction-note:v2:molit-trades', JSON.stringify({
  location: { caseKey: '서울중앙지방법원:2025타경99999' },
  tradeScope: { priceComparable: true, label: '동일 단지' },
  comparison: { avgTradeWon: 520_000_000, priceComparable: true },
}));
assert.strictEqual(pickApi.roiForEntry(tradeEntry).basis, 'none', 'trade price from another case must not be applied');
assert.strictEqual(pickApi.roiForEntry(tradeEntry).available, false);
// 같은 사건 + 비교 가능 + 실거래 평균 있음 → 실거래 평균 기준
sessionStorage.setItem('auction-note:v2:molit-trades', JSON.stringify({
  location: { caseKey: '서울중앙지방법원:2023타경12345' },
  tradeScope: { priceComparable: true, label: '동일 단지·건물 후보' },
  comparison: { avgTradeWon: 520_000_000, priceComparable: true },
}));
const tradeRoi = pickApi.roiForEntry(tradeEntry);
assert.strictEqual(tradeRoi.basis, 'trade');
assert.strictEqual(tradeRoi.basisLabel, '실거래 평균 기준');
assert.strictEqual(tradeRoi.referenceOnly, false);
assert.strictEqual(tradeRoi.salePrice, 520_000_000);
// 비교 불가(priceComparable=false) 실거래는 시세로 쓰지 않는다
sessionStorage.setItem('auction-note:v2:molit-trades', JSON.stringify({
  location: { caseKey: '서울중앙지방법원:2023타경12345' },
  tradeScope: { priceComparable: false, label: '법정동 전체' },
  comparison: { avgTradeWon: 520_000_000, priceComparable: false },
}));
assert.strictEqual(pickApi.roiForEntry(tradeEntry).basis, 'none', 'non-comparable trade price must not be used as market price');
assert.strictEqual(pickApi.roiForEntry(tradeEntry).available, false);
sessionStorage.removeItem('auction-note:v2:molit-trades');

// 표기 형식
assert.strictEqual(pickApi.formatRoiValue(34.2), '34%');
assert.strictEqual(pickApi.formatRoiValue(3.56), '3.6%');
assert.strictEqual(pickApi.formatRoiValue(-12.4), '-12%');
assert.strictEqual(pickApi.formatKoreanMoney(650_000_000), '6억 5,000만원');
assert.strictEqual(pickApi.formatKoreanMoney(52_000_000), '5,200만원');
assert.strictEqual(pickApi.formatKoreanMoney(100_000_000), '1억원');
assert.strictEqual(pickApi.formatKoreanMoney(-12_000_000), '-1,200만원');

// ── 3. 오늘의 PICK 정렬·필터 ───────────────────────────────────────
const mk = (caseNo, { status = 'clean', roi = null, basis = 'target', referenceOnly = false, address = '서울특별시 강남구', usage = '다세대주택', minBid = '300,000,000원', appraisal = '400,000,000원' } = {}) => ({
  caseNo,
  court: '서울중앙지방법원',
  address,
  usage,
  minBidText: minBid,
  appraisalText: appraisal,
  cleanInfo: { status, clean: status === 'clean', label: status === 'clean' ? '권리클린' : (status === 'review' ? '주의/인수검토' : '분석 전'), reason: '' },
  roiInfo: roi == null
    ? { available: false, basis: 'none', basisLabel: '시세 입력 필요', referenceOnly: false, roi: 0 }
    : { available: true, roi, basis, basisLabel: referenceOnly ? '감정가 기준 참고' : '목표 매도가 기준', referenceOnly, salePrice: 500_000_000 },
});
const list = [
  mk('A', { roi: 25 }),
  mk('B', { roi: 8 }),
  mk('C', { status: 'review', roi: 40 }),
  mk('D', { status: 'unknown', roi: null }),
  mk('E', { roi: 30, basis: 'appraisal', referenceOnly: true }),
  mk('F', { status: 'clean', roi: 15, address: '부산광역시 해운대구', usage: '아파트' }),
];

const all = pickApi.selectPicks(list, {}, 10).map((e) => e.caseNo);
assert.deepStrictEqual(all, ['A', 'F', 'B', 'E', 'C', 'D'], `default order: ${all.join(',')}`);
const cleanOnly = pickApi.selectPicks(list, { cleanOnly: true }, 10).map((e) => e.caseNo);
assert.deepStrictEqual(cleanOnly, ['A', 'F', 'B', 'E'], `clean only: ${cleanOnly.join(',')}`);
const minRoi20 = pickApi.selectPicks(list, { minRoi: '20' }, 10).map((e) => e.caseNo);
assert.deepStrictEqual(minRoi20, ['A', 'E', 'C'], `min ROI 20: ${minRoi20.join(',')}`);
const regionSeoul = pickApi.selectPicks(list, { region: '서울' }, 10).map((e) => e.caseNo);
assert.deepStrictEqual(regionSeoul, ['A', 'B', 'E', 'C', 'D'], `region filter: ${regionSeoul.join(',')}`);
const typeApt = pickApi.selectPicks(list, { propertyType: 'apartment' }, 10).map((e) => e.caseNo);
assert.deepStrictEqual(typeApt, ['F'], `property type filter: ${typeApt.join(',')}`);
assert.strictEqual(pickApi.selectPicks(list, {}, 5).length, 5, 'top 5 limit');
assert.strictEqual(pickApi.selectPicks(list, { cleanOnly: true, minRoi: '30' }, 5).map((e) => e.caseNo)[0], 'E', 'clean only + min ROI');

// 실제 풀 기준: 권리클린(수익률 있음)이 1번 PICK, 주의 건은 그 뒤
const realPicks = pickApi.selectPicks(pickApi.buildCache().enriched, {}, 5);
assert.strictEqual(realPicks.length, 5, 'pool yields up to 5 picks');
assert.strictEqual(realPicks[0].cleanInfo.status, 'clean', 'first pick must be clean');
assert(realPicks[0].roiInfo.available && !realPicks[0].roiInfo.referenceOnly, 'first pick should have real sale-price basis');
assert(realPicks.findIndex((e) => e.cleanInfo.status === 'review') > realPicks.findIndex((e) => e.cleanInfo.status === 'clean') || !realPicks.some((e) => e.cleanInfo.status === 'review'), 'clean ranks before review');
const cleanOnlyReal = pickApi.selectPicks(pickApi.buildCache().enriched, { cleanOnly: true }, 5);
assert(cleanOnlyReal.every((e) => e.cleanInfo.status === 'clean'), 'cleanOnly excludes review/unknown');
assert.strictEqual(pickApi.classifyCase('2025타경52054', '서울중앙지방법원').clean, true);
assert.strictEqual(pickApi.classifyCase('2024타경110754', '서울중앙지방법원').clean, false);
assert.strictEqual(pickApi.classifyCase('2030타경1', '서울중앙지방법원').status, 'unknown');

// 필터 상태 공유(권리클린만 보기 ON/OFF)
assert.strictEqual(pickApi.isCleanOnly(), false);
pickApi.setCleanOnly(true);
assert.strictEqual(pickApi.isCleanOnly(), true);
const savedFilters = JSON.parse(localStorage.getItem('auction-note:v2:pick-filters'));
assert.strictEqual(savedFilters.cleanOnly, true);
pickApi.setCleanOnly(false);
pickApi.resetFilters();
assert.strictEqual(JSON.stringify(pickApi.getFilters()), JSON.stringify({ cleanOnly: false, minRoi: '0', region: 'all', propertyType: 'all' }));

// ── 4. 화면 연결 고리 가드 ─────────────────────────────────────────
assert(coreSource.includes("['pick', '오늘의 PICK'],"), 'core header should include 오늘의 PICK tab');
assert(coreSource.includes('data-panel="pick"'), 'core should render pick panel');
assert(coreSource.includes('data-analysis-clean-badge'), 'analysis card should show 권리클린 badge');
assert(indexHtml.includes('<script src="/app-v2-pick.js"></script>'), 'index should load app-v2-pick.js');
assert(indexHtml.indexOf('/app-v2-bid-plan.js') < indexHtml.indexOf('/app-v2-pick.js'), 'pick must load after bid plan');
assert(indexHtml.indexOf('/app-v2-bulk-tab.js') < indexHtml.indexOf('/app-v2-pick.js'), 'pick must load after bulk tab');
assert(packageJson.scripts['test:public'].includes('node --check public/app-v2-pick.js'), 'test:public should syntax check pick module');
assert(packageJson.scripts.test.includes('test:missgo-pick'), 'npm test should include missgo-pick test');

[
  '권리클린만 보기', '투자대비 예상수익률', '시세 입력 필요', '감정가 기준 참고', '실거래 평균 기준', '목표 매도가 기준',
  '오늘의 PICK', '번 PICK', 'data-pick-open', 'data-pick-clean-only', 'v2PickControlsCard', 'v2PickEmptyCard', 'v2PickFilteredEmptyCard',
].forEach((needle) => assert(pickSource.includes(needle), `pick module should include ${needle}`));

[
  'data-saved-clean-only', 'cleanBadgeHtml', 'roiCellHtml',
].forEach((needle) => assert(savedSource.includes(needle), `saved tab should include ${needle}`));
[
  'data-bulk-clean-only', 'rowCleanInfo', 'rowRoiInfo', "address: clean(basic['소재지']",
].forEach((needle) => assert(bulkSource.includes(needle), `bulk tab should include ${needle}`));

assert(bidPlanSource.includes('data-bid-roi-highlight'), 'bid plan card should include ROI highlight block');
assert(bidPlanSource.includes('computeCoreSnapshot,'), 'bid plan should export computeCoreSnapshot');
assert(bidPlanSource.includes('roiHighlightOf'), 'bid plan should compute ROI highlight');

[
  '.v2-clean-badge.clean', '.v2-clean-toggle', '.v2-pick-card', '.v2-pick-roi-value', '.v2-roi-highlight', '.v2-pick-filters',
].forEach((needle) => assert(styleSource.includes(needle), `style.css should include ${needle}`));

console.log('Missgo PICK 3기능 guard passed (권리클린 · 예상 수익률 · 오늘의 PICK).');
