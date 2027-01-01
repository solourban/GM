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

// ── 1. 분석 엔진: 미확인(미입력) vs 확인 완료 구분 ─────────────────────────
const analyzer = require('../src/analyzer');
const baseRaw = {
  caseNo: '2026타경90001',
  court: '천안지원',
  selectedItemNo: '1',
  itemCount: 1,
  basic: { 감정평가액: '287,000,000원', 최저매각가격: '200,900,000원', 입찰보증금률: '10%' },
  rights: [],
  tenants: [],
};
const manualMalsoOnly = {
  malso: { date: '2023.05.02', type: '근저당권', holder: '샘플은행', amount: '180,000,000' },
  tenants: [{ name: '', moveIn: '', fixed: '', deposit: '' }],
  specials: [],
};

// 사용자 재현: 근저당권만 입력하고 임차인·특수권리·공식 서류를 확인하지 않은 경우
const unconfirmed = analyzer.analyzeCase({ raw: baseRaw, manual: manualMalsoOnly }, 'other');
assert.strictEqual(unconfirmed.confirmation.confirmed, false, '확인 체크가 없으면 미확인');
assert.deepStrictEqual(unconfirmed.confirmation.unconfirmed, [
  '공식 서류(등기부·매각물건명세서·현황조사서)',
  '임차인',
  '특수권리',
]);
assert.strictEqual(unconfirmed.judgment.status, 'pending');
assert.strictEqual(unconfirmed.judgment.label, '판단 보류 (미확인 항목 있음)');
assert.strictEqual(unconfirmed.judgment.verdict, '판단 보류 (미확인 항목 있음)');
assert.strictEqual(unconfirmed.inherited.status, 'unconfirmed');
assert.ok(unconfirmed.risk.flags.some((flag) => /미확인 항목이 있어 판단을 보류/.test(flag.msg)), '미확인 보류 플래그');
assert.ok(!unconfirmed.risk.flags.some((flag) => flag.sev === 'ok'), '미확인 상태에서 "큰 인수 위험 없음" ok 플래그를 남기지 않는다');
assert.ok(!unconfirmed.explanation.includes('큰 인수 위험은 보이지') && !unconfirmed.explanation.includes('권리가 뚜렷하게 보이지'), '미확인 설명에 안전 단정 문구가 없다');
assert.ok(unconfirmed.explanation.includes('총평 · 판단 보류'), '미확인 총평 라벨');

// 확인 완료 + 임차인 없음·특수권리 없음 체크 → 권리클린/0원 확정
const confirmed = analyzer.analyzeCase({
  raw: baseRaw,
  manual: { ...manualMalsoOnly, confirmations: { officialDocs: true, tenants: true, specials: true } },
}, 'other');
assert.strictEqual(confirmed.confirmation.confirmed, true);
assert.strictEqual(confirmed.judgment.status, 'confirmed');
assert.strictEqual(confirmed.judgment.verdict, '위험도 낮음');
assert.strictEqual(confirmed.inherited.total, 0);
assert.strictEqual(confirmed.inherited.status, 'confirmed');
assert.strictEqual(confirmed.risk.level, 'ok');

// 하나라도 미확인 남으면 여전히 판단 보류
const partial = analyzer.analyzeCase({
  raw: baseRaw,
  manual: { ...manualMalsoOnly, confirmations: { officialDocs: true, tenants: true, specials: false } },
}, 'other');
assert.strictEqual(partial.confirmation.confirmed, false);
assert.deepStrictEqual(partial.confirmation.unconfirmed, ['특수권리']);
assert.strictEqual(partial.judgment.status, 'pending');

// 확인 완료 상태에서 실제 대항력 임차인은 인수금액·위험도 확정
const dangerConfirmed = analyzer.analyzeCase({
  raw: {
    ...baseRaw,
    selectedItemNo: '2',
    basic: { 감정평가액: '315,000,000원', 최저매각가격: '220,500,000원', 입찰보증금률: '10%' },
  },
  manual: {
    malso: { date: '2024.03.15', type: '근저당권', holder: '샘플은행', amount: '120,000,000' },
    tenants: [{ name: '샘플 임차인', moveIn: '2022.11.20', fixed: '2022.11.21', deposit: '260,000,000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
    specials: [],
    confirmations: { officialDocs: true, tenants: true, specials: true },
  },
}, 'other');
assert.strictEqual(dangerConfirmed.confirmation.confirmed, true);
assert.strictEqual(dangerConfirmed.risk.level, 'danger');
assert.ok(dangerConfirmed.inherited.total > 0, '대항력 임차인 미배당 보증금이 인수금액으로 계산된다');
console.log('✓ 분석 엔진: 미확인 → 판단 보류 / 확인 완료 → 확정');

// ── 2. pick 분류: 미확인 건은 권리클린 금지 ──────────────────────────────
const sandbox = {
  window: { __auctionV2: { state: { activeTab: 'pick', report: null, raw: null } } },
  document: {
    addEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({}),
    head: { appendChild: () => {} },
    dispatchEvent: () => {},
  },
  localStorage: makeStorage(),
  sessionStorage: makeStorage(),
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
loadScript(read('public/app-v2-pick.js'), sandbox, 'app-v2-pick.js');
const pickApi = sandbox.window.__auctionPick;

const pendingClass = pickApi.classifyRights(unconfirmed);
assert.strictEqual(pendingClass.status, 'pending');
assert.strictEqual(pendingClass.clean, false);
assert.strictEqual(pendingClass.label, '판단 보류 (미확인 항목 있음)');
assert.ok(pendingClass.reason.includes('미확인 항목 있음'));
assert.ok(!pendingClass.reason.includes('선순위 인수 위험 없음'));

const cleanClass = pickApi.classifyRights(confirmed);
assert.strictEqual(cleanClass.status, 'clean');
assert.strictEqual(cleanClass.clean, true);
assert.strictEqual(cleanClass.label, '권리클린');

const dangerClass = pickApi.classifyRights(dangerConfirmed);
assert.strictEqual(dangerClass.status, 'review');
assert.strictEqual(dangerClass.clean, false);
assert.ok(dangerClass.reason.includes('대항력 임차인 1명'));

const legacyReport = { ...confirmed };
delete legacyReport.confirmation;
const legacyClass = pickApi.classifyRights(legacyReport);
assert.strictEqual(legacyClass.status, 'pending', '확인 정보가 없는 이전 보고서도 권리클린으로 표시하지 않는다');
console.log('✓ 권리클린 분류: 미확인 → 판단 보류, 확인 완료 → 권리클린');

// ── 3. 샘플 3건: 시나리오·유찰/할인 정합성·확인 상태 ──────────────────────
const sampleSandbox = {
  window: {},
  document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
  sessionStorage: makeStorage(),
  console,
  setTimeout: () => 0,
};
sampleSandbox.window.document = sampleSandbox.document;
sampleSandbox.window.setTimeout = () => 0;
loadScript(read('public/app-v2-sample.js'), sampleSandbox, 'app-v2-sample.js');
const sampleApi = sampleSandbox.window.__auctionSample;
assert.strictEqual(sampleApi.SAMPLE_ITEMS.length, 3);
sampleApi.SAMPLE_ITEMS.forEach((item) => {
  assert.strictEqual(item.failCount, 1, `샘플 ${item.itemNo}번 유찰 횟수`);
  assert.strictEqual(item.minBidRatePct, 70, `샘플 ${item.itemNo}번 최저가율`);
  assert.strictEqual(item.discountRatePct, 30, `샘플 ${item.itemNo}번 할인율`);
  assert.strictEqual(Math.round((item.minPrice / item.appraisalAmount) * 100), 70, `샘플 ${item.itemNo}번 최저가/감정가 정합성`);
  assert.ok(item.sampleScenario, `샘플 ${item.itemNo}번 시나리오 문구`);
});
const plain = (value) => JSON.parse(JSON.stringify(value));
const sample1Raw = plain(sampleApi.buildSampleRaw('1'));
const sample2Raw = plain(sampleApi.buildSampleRaw('2'));
const sample3Raw = plain(sampleApi.buildSampleRaw('3'));
assert.strictEqual(sample1Raw.sample, true);
assert.strictEqual(sample1Raw.selectedItemNo, '1');
assert.strictEqual(sample2Raw.selectedItemNo, '2');
assert.strictEqual(sample2Raw.basic['물건번호'], '2');
assert.match(sample3Raw.sampleScenario, /판단 보류/);
assert.strictEqual(sample1Raw.basic['유찰횟수'], '1회');
assert.strictEqual(sample2Raw.basic['유찰횟수'], '1회');

const m1 = plain(sampleApi.sampleManual('1'));
const m2 = plain(sampleApi.sampleManual('2'));
const m3 = plain(sampleApi.sampleManual('3'));
assert.deepStrictEqual(m1.confirmations, { officialDocs: true, tenants: true, specials: true });
assert.deepStrictEqual(m2.confirmations, { officialDocs: true, tenants: true, specials: true });
assert.deepStrictEqual(m3.confirmations, { officialDocs: false, tenants: false, specials: false });
assert.ok(!m1.tenants.some((t) => t.name || t.moveIn || t.deposit), '1번은 임차인 없음');
assert.ok(m2.tenants[0].deposit && Number(m2.tenants[0].deposit.replace(/[^0-9]/g, '')) > 0, '2번은 임차인 보증금 있음');

const r1 = analyzer.analyzeCase({ raw: sample1Raw, manual: m1 }, 'other');
const r2 = analyzer.analyzeCase({ raw: sample2Raw, manual: m2 }, 'other');
const r3 = analyzer.analyzeCase({ raw: sample3Raw, manual: m3 }, 'other');
assert.strictEqual(pickApi.classifyRights(r1).status, 'clean', '샘플 1번 = 확인 완료·권리클린');
assert.strictEqual(r1.inherited.total, 0);
assert.strictEqual(r2.risk.level, 'danger', '샘플 2번 = 대항력 임차인 위험');
assert.ok(r2.inherited.total > 0, '샘플 2번 = 인수금액 있음');
assert.strictEqual(pickApi.classifyRights(r3).status, 'pending', '샘플 3번 = 미확인 → 판단 보류');
assert.strictEqual(r3.judgment.label, '판단 보류 (미확인 항목 있음)');

// 샘플 로드/전환 코드 가드: 탭 전환 후 폼 채우기, 샘플 물건 선택 시 외부 조회 대신 샘플 재로드
const coreSource = read('public/app-v2-core.js');
const sampleSource = read('public/app-v2-sample.js');
assert.ok(coreSource.includes("if (state.raw?.sample && window.__auctionSample?.load) {\n            window.__auctionSample.load(picked);"), 'core: 샘플 모드 pick-item은 샘플 모듈로 직접 전환');
assert.ok(coreSource.includes('sampleFormMatch || sampleLoadedWithEmptyForm'), 'core: 샘플 사건은 /api/fetch로 보내지 않는다');
assert.ok(sampleSource.includes('const searchTab = document.querySelector') && sampleSource.indexOf('searchTab.click()') < sampleSource.indexOf("fillForm('천안지원', '2026', '90001')"), 'sample: 탭 재렌더 후 폼을 채운다');
assert.ok(sampleSource.includes("window.setTimeout(() => fillForm('천안지원', '2026', '90001'), 250)"), 'sample: 비동기 법원 목록 이후에도 폼 값 유지');
assert.ok(coreSource.includes('data-confirm-key') && coreSource.includes('renderConfirmationSection'), 'core: 확인 완료 체크 UI');
assert.ok(coreSource.includes("'판단 보류 (미확인 항목 있음)'"), 'core: 판단 보류 표시');
console.log('✓ 샘플 3건 시나리오·유찰/할인 정합성·확인 상태·전환 가드');

// ── 4. 물건번호별 저장 키 분리·안내 문구 ────────────────────────────────
const persistSource = read('public/app-v2-persist.js');
const caseResetSource = read('public/app-v2-case-reset.js');
const externalChecklistSource = read('public/app-v2-external-checklist.js');
const locationSource = read('public/app-v2-location.js');
const copySummarySource = read('public/app-v2-copy-summary.js');
assert.ok(persistSource.includes('법원·연도·사건번호·물건번호 기준으로 자동 저장됩니다'), 'persist 안내 문구');
assert.ok(caseResetSource.includes('법원·연도·사건번호·물건번호 기준으로 자동 저장됩니다'), 'case-reset 안내 문구');
assert.ok(!persistSource.includes('법원·연도·사건번호 기준으로 자동 저장됩니다'), 'persist 구 문구 제거');
assert.ok(caseResetSource.includes('scope?.fromSource?.({ court, caseNo, itemNo })?.key'), 'case-reset: 공용 물건 키(법원:사건번호#물건번호) 사용');
assert.ok(!caseResetSource.includes('`${STORAGE_PREFIX}${court}:${year || \'no-year\'}:${caseNo}${suffix}`'), 'case-reset: 구 연도 포함 키 제거');
assert.ok(persistSource.includes('scope?.fromSource?.({ court, caseNo, itemNo })?.key'), 'persist: 공용 물건 키 사용');
assert.ok(caseResetSource.includes('`${BID_PLAN_STORAGE_PREFIX}${court}:${caseNo}#${itemNo}`'), 'case-reset: 입찰표 키 물건번호 분리');
assert.ok(externalChecklistSource.includes("return itemNo ? `${base}#${itemNo}` : base;"), '외부검증 저장 키 물건번호 분리');
assert.ok(locationSource.includes("return itemNo ? `${base}#${itemNo}` : base;"), '입지 캐시 키 물건번호 분리');
assert.ok(copySummarySource.includes("+ (itemNo ? `#${itemNo}` : '')"), '복사요약 입찰표 키 물건번호 분리');
assert.ok(copySummarySource.includes("`${DATE_CANDIDATE_MEMO_PREFIX}${itemNo ? `${base}#${itemNo}` : base}`"), '복사요약 메모 키 물건번호 분리');
assert.ok(persistSource.includes('if (s.raw?.sample || s.__caseDataIsSample) return;'), 'persist: 샘플은 저장하지 않는다');
assert.ok(caseResetSource.includes('if (s.raw.sample) {') && caseResetSource.includes('sessionStorage.setItem(ACTIVE_CASE_SESSION_KEY, identity.key);'), 'case-reset: 샘플은 저장 전환을 건너뛰면서 active-case-key는 현재 물건(#N) 키로 맞춘다');
console.log('✓ 저장 키 물건번호 분리·안내 문구·샘플 저장 분리');

// ── 5. 일괄매각(동일 금액 반복) 응답 대조: 2024타경114426 fixture ──────────
const caseFixture = require('./fixtures/court-2024-114426.json');
const dateFixture = require('./fixtures/court-date-list-cheonan-20261229.json');
const crawler = require('../src/crawler');
const dateRec = require('../src/dateRecommendations');
const realFetch = global.fetch;
function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { getSetCookie: () => [] },
    async json() { return payload; },
    async text() { return JSON.stringify(payload); },
  };
}
global.fetch = async (url) => {
  const target = String(url);
  if (target.includes('/pgj/index.on')) {
    return { ok: true, status: 200, headers: { getSetCookie: () => ['WMONID=warm; Path=/'] }, async text() { return '<html>warm</html>'; } };
  }
  if (target.includes('selectAuctnCsSrchRslt.on')) return jsonResponse(caseFixture.searchResponse);
  return jsonResponse({ status: 200, data: {} });
};

(async () => {
  try {
    crawler.resetSession();
    const multi = await crawler.fetchCase({ saYear: '2024', saSer: '114426', jiwonNm: '천안지원', itemNo: '35' });
    assert.strictEqual(multi.status, 'ok');
    const item35 = multi.items.find((item) => item.itemNo === '35');
    const item37 = multi.items.find((item) => item.itemNo === '37');
    const item1 = multi.items.find((item) => item.itemNo === '1');
    assert.strictEqual(item1.batchSale, false);
    assert.strictEqual(item1.groupItemCount, 1);
    assert.strictEqual(item35.batchSale, true, '일괄매각 문구+공유 감정가 묶음');
    assert.strictEqual(item35.gdsGroupSeq, '34');
    assert.strictEqual(item35.groupItemCount, 13, '물건 35~47 13개가 같은 평가그룹');
    assert.strictEqual(item35.groupItemNos[0], '35');
    assert.strictEqual(item35.groupItemNos[item35.groupItemNos.length - 1], '47');
    assert.strictEqual(item37.batchSale, true);
    assert.strictEqual(item37.remark, item35.remark);
    assert.ok(/일괄매각/.test(item35.remark));
    assert.match(multi.dataNotes.items, /일괄매각/);
    // 공유 감정가 묶음(예: 물건 32·33)도 같은 그룹으로 묶인다
    const item32 = multi.items.find((item) => item.itemNo === '32');
    const item33 = multi.items.find((item) => item.itemNo === '33');
    assert.strictEqual(item32.batchSale, true);
    assert.deepStrictEqual(item32.groupItemNos, ['32', '33']);
    assert.deepStrictEqual(item33.groupItemNos, ['32', '33']);
    console.log('✓ 일괄매각 응답: 공유 평가그룹(dspslGdsSeq)·물건번호·일괄매각 문구 표시');

    // 매각기일 목록: 전체 40개 중 10건 표시(사건당 최대 3건)·일괄매각 묶음·할인율 0%
    const extracted = dateRec.__test.extractItems({ json: dateFixture.listResponse }, '천안지원', 'B000283');
    assert.strictEqual(extracted.items.length, 40, '응답 물건 40개');
    const stats = dateRec.__test.applyFiltersWithMeta(extracted.items, { usage: 'all', maxBidRate: 1, limit: 20 });
    assert.strictEqual(stats.extractedCount, 40);
    assert.strictEqual(stats.matchedCount, 40, '조건 충족 전체 물건 40개');
    assert.strictEqual(stats.items.length, 10, '사건당 최대 3건 → 10건 표시');
    assert.strictEqual(stats.maxItemsPerCase, 3);

    const case1780 = extracted.items.filter((item) => item.caseNo === '2024타경1780');
    assert.strictEqual(case1780.length, 6);
    assert.ok(case1780.every((item) => item.batchGroup === true && item.batchGroupCount === 6), '1780: maemulSer=1 공유 → 일괄매각 묶음 6개');
    assert.ok(case1780.every((item) => item.batchGroupLabel.includes('물건 1~6')));
    const case114426 = extracted.items.filter((item) => item.caseNo === '2024타경114426');
    assert.ok(case114426.every((item) => item.batchGroup === false), '114426 목록 응답은 물건별 maemulSer가 달라 묶음 아님');
    const case4291 = extracted.items.find((item) => item.caseNo === '2024타경4291');
    assert.strictEqual(case4291.minBidRatePct, 100);
    assert.strictEqual(case4291.discountRatePct, 0, '감정가=최저가 → 할인율 0%');
    console.log('✓ 매각기일 목록: 전체 40개 중 10건 표시·일괄매각 묶음·할인율 0% 데이터');

    // 0%를 '-'로 바꾸지 않는 프론트 percent 구현 가드
    const dateSource = read('public/app-v2-date.js');
    const stackSource = read('public/app-v2-candidate-stack.js');
    const savedSource = read('public/app-v2-saved-tab.js');
    const bulkSource = read('public/app-v2-bulk-tab.js');
    [dateSource, stackSource, savedSource, bulkSource].forEach((source) => {
      assert.ok(source.includes('if (!Number.isFinite(n) || n < 0) return \'-\';'), '0%는 0.0%로 표시하고 미확인만 -');
      assert.ok(!source.includes('n > 0 ? `${n.toFixed(1)}%` : \'-\''), '0%를 -로 바꾸는 구 구현 제거');
    });
    assert.ok(dateSource.includes('전체 ${totalMatchedCount()}개 물건 중 ${displayItems.length}건 표시'), '전체 물건 수와 표시 건수 구분');
    assert.ok(dateSource.includes('(사건당 최대 ${esc(state.meta.maxItemsPerCase)}건)'), '사건당 최대 표시 안내');
    assert.ok(!dateSource.includes('같은 사건은 물건번호별 최대'), '잘못된 "물건번호별 최대" 문구 제거');
    console.log('✓ 할인율 0% 표시·전체/표시 건수 문구 가드');
  } finally {
    global.fetch = realFetch;
  }

  // ── 6. 입찰가 계산: 미확인 시 가정 시뮬레이션 경고 ─────────────────────
  const bidSandbox = {
    window: { __auctionV2: { state: { report: null } } },
    document: { getElementById: () => null, dispatchEvent: () => {} },
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    setInterval: () => 1,
    console,
  };
  loadScript(read('public/app-v2-bid-plan.js'), bidSandbox, 'app-v2-bid-plan.js');
  const bidApi = bidSandbox.window.__auctionBidPlan;
  const pendingSnap = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '300000000' }, { ...unconfirmed, basic: baseRaw.basic });
  assert.strictEqual(pendingSnap.inheritedUnconfirmed, true);
  assert.ok(pendingSnap.message.includes('가정 시뮬레이션'));
  const confirmedSnap = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '300000000' }, { ...confirmed, basic: baseRaw.basic });
  assert.strictEqual(confirmedSnap.inheritedUnconfirmed, false);
  assert.ok(!confirmedSnap.message.includes('가정 시뮬레이션'));
  const bidSource = read('public/app-v2-bid-plan.js');
  assert.ok(bidSource.includes('data-bid-plan="confirmationWarning"'));
  assert.ok(bidSource.includes('인수금액을 0원으로 가정한 가정 시뮬레이션'));
  console.log('✓ 입찰가 계산: 미확인 → 가정 시뮬레이션 경고');

  // ── 7. 화면 모듈 가드: 위험도 낮음/0원 확정 문구 차단 ───────────────
  const riskBrief = read('public/app-v2-risk-brief.js');
  const finalJudgment = read('public/app-v2-final-judgment.js');
  const displayFix = read('public/app-v2-display-fix.js');
  const finalCopy = read('public/app-v2-final-copy-bridge.js');
  const copySummary = read('public/app-v2-copy-summary.js');
  [riskBrief, finalJudgment, displayFix, finalCopy, copySummary].forEach((source) => {
    assert.ok(source.includes('confirmation?.confirmed !== true') || source.includes('confirmation?.confirmed === true'), '확인 상태 확인');
    assert.ok(source.includes('판단 보류 (미확인 항목 있음)'), '판단 보류 문구');
  });
  assert.ok(displayFix.includes('미확인 항목이 있어 인수금액을 0원으로 가정한 참고 자금 추정입니다'));
  assert.ok(finalJudgment.includes("inheritedTotalText: confirmed"));
  assert.ok(copySummary.includes("'미확인'"));
  console.log('✓ 화면 모듈: 미확인 시 판단 보류·미확인 표시');

  // ── 8. P0-1 물건 기준 키 통일·동기화 mismatch 차단 ─────────────────
  const scopeSandbox = { window: {}, sessionStorage: makeStorage(), console };
  loadScript(read('public/app-v2-item-scope.js'), scopeSandbox, 'app-v2-item-scope.js');
  const scopeApi = scopeSandbox.window.__auctionItemScope;
  const canonicalSample = '천안지원:2026타경90001#1';
  assert.strictEqual(scopeApi.fromReport({ court: '천안지원', case: '2026타경90001', itemNo: '1' }).key, canonicalSample);
  assert.strictEqual(scopeApi.canonicalKey('auction-note:v2.2:case:천안지원:2026:2026타경90001#1'), canonicalSample, '구 연도 포함 키도 같은 물건 키로 정규화');
  assert.strictEqual(scopeApi.canonicalKey('auction-note:v2.2:bid-plan:천안지원:2026타경90001#1'), canonicalSample);
  assert.strictEqual(scopeApi.legacyKeys(canonicalSample)[0], '천안지원:2026:2026타경90001#1');
  assert.strictEqual(scopeApi.isSample({ court: '천안지원', caseNo: '2026타경90001' }), true);
  assert.strictEqual(scopeApi.isSample({ court: '천안지원', caseNo: '2024타경114426' }), false);
  scopeSandbox.sessionStorage.setItem('auction-note:v2:active-case-key', canonicalSample);
  assert.strictEqual(scopeApi.syncStatus({ court: '천안지원', case: '2026타경90001', itemNo: '1' }).synced, true);
  scopeSandbox.sessionStorage.setItem('auction-note:v2:active-case-key', '천안지원:2026타경90001#2');
  assert.strictEqual(scopeApi.syncStatus({ court: '천안지원', case: '2026타경90001', itemNo: '1' }).mismatch, true, '물건번호가 다르면 동기화 불일치');
  assert.ok(read('public/app-v2-case-sync-status.js').includes('scope?.fromSource?.({ court, caseNo, itemNo })?.key'), '동기화 카드도 같은 정본 키 사용');
  assert.ok(read('public/app-v2-case-reset.js').includes('sessionStorage.setItem(ACTIVE_CASE_SESSION_KEY, identity.key);\n        } catch (_) {}\n        s.__coreCaseResetActiveKey = identity.key;'), '샘플 모드도 active-case-key를 현재 물건 키로 갱신');
  assert.ok(finalJudgment.includes('if (syncInfo?.mismatch)') && finalJudgment.includes('불일치(이전 결과 사용 차단)'), '최종판단: key 불일치 시 이전 결과 차단');
  assert.ok(finalJudgment.includes("if (location && (!currentKey || locationKey !== currentKey)) location = null;"), '최종판단: 다른 물건 입지 데이터 차단');
  assert.ok(finalJudgment.includes("if (trades && (!currentKey || tradesKey !== currentKey)) trades = null;"), '최종판단: 다른 물건 실거래 데이터 차단');
  assert.ok(read('public/app-v2-molit-trades.js').includes('if (!cachedKey || !currentKey || cachedKey !== currentKey) return null;'), '실거래 캐시도 현재 물건 키 불일치 시 차단');
  console.log('✓ P0-1 물건 기준 키 통일·동기화 불일치 차단');

  // ── 9. P0-2/P0-3 입찰 가능 범위·계산 가정 일관성·입찰가 공란 ────────
  const minBidRaw = {
    ...baseRaw,
    basic: { 감정평가액: '287,000,000원', 최저매각가격: '200,900,000원', 입찰보증금률: '10%' },
  };
  const belowPlan = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '100000000', expectedSalePrice: '300000000' }, { ...confirmed, basic: minBidRaw.basic });
  assert.strictEqual(belowPlan.belowMinBid, true, '최저가 미만 입찰 예정가');
  assert.strictEqual(belowPlan.bidEligible, false);
  assert.match(belowPlan.message, /입찰 불가/);
  assert.strictEqual(belowPlan.profitGrade, null, '최저가 미만이면 수익 등급 없음');
  const abovePlan = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '300000000' }, { ...confirmed, basic: minBidRaw.basic });
  assert.strictEqual(abovePlan.belowMinBid, false);
  assert.ok(abovePlan.profitGrade, '최저가 이상이면 수익 등급 계산');
  // 목표 매도가 역산가 < 최저가 → 가능한 입찰 구간 없음
  const noRangePlan = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', targetSalePrice: '150000000' }, { ...confirmed, basic: minBidRaw.basic });
  assert.strictEqual(noRangePlan.maxBid.feasible, false);
  assert.strictEqual(noRangePlan.maxBid.belowMinBid, true, '역산 최대 응찰가가 최저가 미만');
  assert.match(noRangePlan.maxBid.message, /입찰할 수 있는 구간이 없습니다/);
  // 입찰가 공란: 대출·필요 현금을 계산하지 않는다
  const emptyBidPlan = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '', expectedSalePrice: '300000000' }, { ...confirmed, basic: minBidRaw.basic });
  assert.strictEqual(emptyBidPlan.hasPlannedBid, false);
  assert.strictEqual(emptyBidPlan.suggestedLoan, 0, '입찰가 공란 시 감정가 기준 대출 자동 표시 금지');
  assert.strictEqual(emptyBidPlan.loanAmount, 0);
  assert.strictEqual(emptyBidPlan.requiredCash, 0);
  // 예상 매도가와 목표 매도가 동시 입력: 핵심 수익성은 예상 매도가 기준, 목표는 역산용
  const bothPlan = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '300000000', targetSalePrice: '150000000' }, { ...confirmed, basic: minBidRaw.basic });
  const expectedOnlyPlan = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '300000000' }, { ...confirmed, basic: minBidRaw.basic });
  assert.strictEqual(bothPlan.expectedSalePrice, 300_000_000, '핵심 계산은 예상 매도가 사용');
  assert.strictEqual(bothPlan.afterTaxProfit, expectedOnlyPlan.afterTaxProfit, '목표 매도가가 핵심 수익성을 바꾸지 않는다');
  assert.strictEqual(bothPlan.targetSalePrice, 150_000_000, '목표 매도가는 최대 응찰가 역산에만 사용');
  assert.notStrictEqual(bothPlan.maxBid?.amount, expectedOnlyPlan.maxBid?.amount, '최대 응찰가는 목표 매도가 기준으로 달라짐');
  const bidSrcP0 = read('public/app-v2-bid-plan.js');
  assert.ok(bidSrcP0.includes('data-bid-plan="profitSaleBasis"') && bidSrcP0.includes('현재 입찰가 수익성 계산용'), '적용 매도가·계산 목적 표시');
  assert.ok(bidSrcP0.includes('목표 매도가 ${won(snapshot.targetSalePrice)}는 최대 응찰가 역산에만 사용'));
  assert.ok(bidSrcP0.includes("'가능한 입찰 구간 없음'"), '최저가 미만 역산가 표시');
  assert.ok(bidSrcP0.includes("snapshot.belowMinBid ? '입찰 불가'"), '최저가 미만 입찰 불가 표시');
  // PICK: 최저가 미만 입찰 예정가는 입찰 불가 + 추천 제외
  const badPlanCase = { court: '서울중앙지방법원', caseNo: '2025타경52054', itemNo: '1' };
  bidSandbox.localStorage.setItem(bidApi.storageKey(badPlanCase), JSON.stringify({ ...bidApi.FIELD_DEFAULTS, plannedBid: '100000000', expectedSalePrice: '300000000' }));
  sandbox.window.__auctionBidPlan = bidApi;
  const badRoi = pickApi.roiForEntry({
    caseNo: badPlanCase.caseNo,
    court: badPlanCase.court,
    itemNo: '1',
    report: { ...confirmed, court: badPlanCase.court, case: badPlanCase.caseNo, itemNo: '1', basic: { ...minBidRaw.basic } },
    minBidText: '200,900,000원',
    appraisalText: '287,000,000원',
    basic: { ...minBidRaw.basic },
  });
  assert.strictEqual(badRoi.bidInvalid, true, 'PICK에서 최저가 미만 입찰 불가');
  assert.strictEqual(badRoi.available, false);
  assert.match(badRoi.basisLabel, /입찰 불가/);
  const pickFiltered = pickApi.filterPicks([{
    caseNo: badPlanCase.caseNo, court: badPlanCase.court, itemNo: '1', report: confirmed,
    cleanInfo: cleanClass, roiInfo: badRoi,
  }], { cleanOnly: false, minRoi: 0 }, 5);
  assert.strictEqual(pickFiltered.length, 0, '최저가 미만 입찰 후보는 PICK 추천에서 제외');
  console.log('✓ P0-2/3 입찰 가능 범위·가정 일관성·입찰가 공란·PICK 제외');

  // ── 10. P0-4 소득세법 제104조 주택/비주택 단기세율 ────────────────
  assert.strictEqual(bidApi.holdingTaxRule(6, 'housing').rate, 70, '주택 1년 미만 70%');
  assert.strictEqual(bidApi.holdingTaxRule(12, 'housing').rate, 60, '주택 1~2년 60%');
  assert.strictEqual(bidApi.holdingTaxRule(23, 'housing').rate, 60);
  assert.strictEqual(bidApi.holdingTaxRule(24, 'housing').isShortTerm, false);
  assert.strictEqual(bidApi.holdingTaxRule(6, 'non_housing').rate, 50, '비주택 1년 미만 50%');
  assert.strictEqual(bidApi.holdingTaxRule(12, 'non_housing').rate, 40, '비주택 1~2년 40%');
  assert.strictEqual(bidApi.holdingTaxRule(6, 'unknown').rate, 50, '물건종별 미확인은 비주택 기준 + 라벨 표시');
  assert.match(bidApi.holdingTaxRule(6, 'unknown').label, /물건종별 미확인/);
  const housingSnap = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '360000000', holdingMonths: '6' }, { ...confirmed, basic: { ...minBidRaw.basic, 물건종별: '아파트' } });
  assert.strictEqual(housingSnap.propertyKind, 'housing');
  assert.strictEqual(housingSnap.incomeTaxRate, 70);
  assert.match(housingSnap.holdingRuleLabel, /주택 단기 1년 미만 70%/);
  const nonHousingSnap = bidApi.computePlan({ ...bidApi.FIELD_DEFAULTS, plannedBid: '205000000', expectedSalePrice: '360000000', holdingMonths: '6' }, { ...confirmed, basic: { ...minBidRaw.basic, 물건종별: '근린생활시설' } });
  assert.strictEqual(nonHousingSnap.propertyKind, 'non_housing');
  assert.strictEqual(nonHousingSnap.incomeTaxRate, 50);
  assert.ok(bidSrcP0.includes('소득세법 제104조'));
  assert.ok(bidSrcP0.includes('양도세 자동 계산(소득세법 제104조, 단기세율·기본공제 250만 원)'));
  console.log('✓ P0-4 소득세법 제104조 주택 70/60%·비주택 50/40% 분기');

  // ── 11. P0-5 문서 분석과 현재 물건 분리 ──────────────────────────
  const coreP0 = read('public/app-v2-core.js');
  const docAnalyzeP0 = read('public/app-v2-doc-analyze.js');
  assert.ok(coreP0.includes('function documentRelation(payload)') && coreP0.includes("if (relation === 'matched' && currentIsSample) relation = 'current_is_sample';"), '문서 연결 확인 로직');
  assert.ok(coreP0.includes("const manualItemConfirmed = relation.relation === 'item_missing'") && coreP0.includes("const applyToCurrent = (relation.relation === 'matched' || manualItemConfirmed)"), '일치(또는 물건번호 누락 시 사용자 직접 확인)+명시적 반영일 때만 현재 물건 적용');
  assert.ok(coreP0.includes('function resetManualForDocument()') && coreP0.includes('resetManualForDocument();\n      normalizeManual();\n      prefillManualFromDocument(parsedRaw, { onlyEmpty: false });'), '별도 문서 사건은 현재 입력값을 비우고 문서 추출값만 사용');
  assert.ok(coreP0.includes('sample: false,') && coreP0.includes('selectedItemNo: docItemNo,'), '문서 사건은 샘플 플래그 제거·물건번호 기본 1');
  assert.ok(coreP0.includes('priceAssumed: !(Number(minBid) > 0) && !(Number(appraisal) > 0)') || read('src/analyzer.js').includes('priceAssumed:'), '가격 미확인 문서는 가정치 사용 표시');
  assert.ok(docAnalyzeP0.includes('state.pending = data;') && !docAnalyzeP0.includes('applyDocumentResult?.(data, { analyze: true })'), '문서 분석은 자동 반영하지 않고 검토 후 명시적 반영');
  assert.ok(docAnalyzeP0.includes('data-doc-apply="matched"') && docAnalyzeP0.includes('data-doc-apply="separate"') && docAnalyzeP0.includes('relationConfirmed: matched') && docAnalyzeP0.includes('forceSeparate: !matched'));
  assert.ok(docAnalyzeP0.includes('문서에서 법원·사건번호를 확인할 수 없습니다. 현재 물건의 금액·입력값을 사용하지 않고 별도 문서 사건으로 분리해 분석합니다.'));
  assert.strictEqual(analyzer.analyzeCase({ raw: { caseNo: '문서-1', court: '문서분석', basic: {}, rights: [], tenants: [] }, manual: {} }, 'other').priceAssumed, true);
  assert.strictEqual(confirmed.priceAssumed, false);
  console.log('✓ P0-5 문서 연결 확인·명시적 반영·식별정보 없는 문서 분리');

  // ── 12. P0-6 샘플을 실제 추천·저장·통계에서 배제 + 요약 표시 ─────────
  sandbox.window.__auctionV2.state = { report: r1, raw: sample1Raw, activeTab: 'pick' };
  const sampleCache = pickApi.buildCache();
  assert.ok(sampleCache.pool.every((entry) => entry.caseNo !== '2026타경90001'), '현재 화면의 샘플 분석은 PICK 풀에서 제외');
  assert.ok(pickApi.filterPicks([
    { caseNo: '2026타경90001', court: '천안지원', itemNo: '1', report: r1, cleanInfo: cleanClass, roiInfo: { available: true, roi: 50, requiredCash: 1 } },
    { caseNo: '2024타경114426', court: '천안지원', itemNo: '1', report: r1, cleanInfo: cleanClass, roiInfo: { available: true, roi: 50, requiredCash: 1 } },
  ], { cleanOnly: false, minRoi: 0 }, 5).every((entry) => entry.caseNo !== '2026타경90001'), '샘플 항목은 filterPicks에서도 제외');
  const savedTabP0 = read('public/app-v2-saved-tab.js');
  const stackP0 = read('public/app-v2-candidate-stack.js');
  assert.ok(savedTabP0.includes('Array.isArray(parsed) ? parsed.filter((item) => !isSampleItem(item)) : []'), '저장 후보 목록에서 샘플 제외');
  assert.ok(stackP0.includes('if (isSampleItem(candidate)) return;'), '샘플은 저장 후보로 저장 금지');
  const copyP0 = read('public/app-v2-copy-summary.js');
  const finalCopyP0 = read('public/app-v2-final-copy-bridge.js');
  [copyP0, finalCopyP0].forEach((source) => {
    assert.ok(source.includes('물건번호: ${identity.itemNo ? `${identity.itemNo}번` : \'미확인\'}'), '요약 복사에 물건번호 포함');
    assert.ok(source.includes('샘플: 체험용 가상 데이터 — 실제 경매 물건 아님'), '요약 복사에 샘플 표시');
    assert.ok(source.includes('동기화: 현재 key '), '요약 복사에 동기화 key/경고 포함');
    assert.ok(source.includes('판단 근거: '), '요약 복사에 판단 근거 포함');
  });
  console.log('✓ P0-6 샘플 PICK·저장·지역 통계 배제 + 두 요약 복사 표시');

  console.log('Unconfirmed rights & sample verification passed.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
