// 12/30 낙찰노트 검수 결과 P0 1~5 수정 회귀 테스트
// P0-1 샘플↔실물·물건 전환 시 권리·임차인·근저당·확인 완료·가정값 초기화(샘플 누출 차단)
// P0-2 문서 자동 연결 기준에 법원·사건번호·물건번호 포함(누락/불일치 차단)
// P0-3 자기자본 0원 이하에서 수익률·최대 응찰가 산출 차단
// P0-4 개인 양도소득세 필요경비에서 보유기간 대출 이자 제외(현금 지출에는 반영)
// P0-5 임차인 배당요구 여부·종기 충족·대항력 입력/추출과 인수금액 0원 확정 차단
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const analyzer = require('../src/analyzer');
const documentParser = require('../src/documentParser');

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

function emptyTenant() {
  return { name: '', moveIn: '', fixed: '', deposit: '', dividendClaim: '', claimDate: '', claimDeadlineMet: '', daehangDate: '' };
}

// ── P0-1: 샘플/실물/다른 물건 전환 시 완전 초기화와 저장 격리 ─────────────
function buildCaseSandbox(shared) {
  const state = {
    activeTab: 'search',
    status: 'idle',
    raw: null,
    selectedItemNo: '',
    pendingItemNo: '',
    itemPickerOpen: false,
    step2Visible: false,
    analyzing: false,
    analyzeError: '',
    report: null,
    reportAt: '',
    validationWarnings: [],
    documentMeta: null,
    region: 'other',
    manual: {
      malso: { date: '', type: '근저당권', holder: '', amount: '' },
      tenants: [emptyTenant()],
      specials: [],
      specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
      confirmations: { officialDocs: false, tenants: false, specials: false },
    },
  };
  const intervals = [];
  const win = {
    __auctionV2: { state, renderResults: () => {} },
  };
  const document = {
    addEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, remove() {}, querySelector: () => null, querySelectorAll: () => [] }),
    body: { appendChild() {} },
  };
  const sandbox = {
    window: win,
    document,
    localStorage: shared.local,
    sessionStorage: shared.session,
    console,
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    setTimeout: () => 0,
    clearTimeout: () => {},
    clearInterval: () => {},
  };
  win.document = document;
  win.localStorage = shared.local;
  win.sessionStorage = shared.session;
  win.setInterval = sandbox.setInterval;
  win.setTimeout = sandbox.setTimeout;
  vm.createContext(sandbox);
  loadScript(read('public/app-v2-item-scope.js'), sandbox, 'app-v2-item-scope.js');
  loadScript(read('public/app-v2-case-reset.js'), sandbox, 'app-v2-case-reset.js');
  const caseResetIntervals = intervals.slice();
  loadScript(read('public/app-v2-persist.js'), sandbox, 'app-v2-persist.js');
  const persistIntervals = intervals.slice(caseResetIntervals.length);
  loadScript(read('public/app-v2-sample.js'), sandbox, 'app-v2-sample.js');
  return { sandbox, win, state, document, caseResetIntervals, persistIntervals };
}

function realRaw(caseNo, court, itemNo) {
  return {
    status: 'ok',
    caseNo,
    court,
    selectedItemNo: itemNo,
    itemCount: 59,
    basic: { '사건번호': caseNo, '법원': court, '물건번호': itemNo, '감정평가액': '300,000,000원', '최저매각가격': '200,000,000원', '입찰보증금률': '10%' },
    rights: [],
    tenants: [],
  };
}

function isDefaultManual(manual) {
  const t = manual?.tenants?.[0] || {};
  return !manual.malso.date && !manual.malso.holder && !manual.malso.amount
    && manual.tenants.length === 1
    && ['name', 'moveIn', 'fixed', 'deposit', 'dividendClaim', 'claimDate', 'claimDeadlineMet', 'daehangDate'].every((k) => !t[k])
    && manual.specials.length === 0
    && manual.specReview.occupants.length === 0
    && manual.confirmations.officialDocs === false
    && manual.confirmations.tenants === false
    && manual.confirmations.specials === false;
}

(function p0_1_sample_isolation() {
  const shared = { local: makeStorage(), session: makeStorage() };
  const env = buildCaseSandbox(shared);
  const { win, state, persistIntervals, caseResetIntervals } = env;
  const persistTick = () => persistIntervals[0].fn();
  const caseResetTick = () => caseResetIntervals[0].fn();

  // 1) 샘플 3번에 임차인 2명 + 확인 완료 체크 입력
  win.__auctionSample.load('3');
  assert.strictEqual(state.raw.sample, true, '샘플 로드');
  assert.strictEqual(state.__caseDataKey, 'auction-note:v2.2:case:천안지원:2026타경90001#3', '샘플 데이터 귀속 키');
  assert.strictEqual(state.__caseDataIsSample, true, '샘플 데이터 표시');
  state.manual.malso = { date: '2023-08-10', type: '근저당권', holder: '샘플은행', amount: '150,000,000' };
  state.manual.tenants = [
    { name: '누출임차인A', moveIn: '2023-01-05', fixed: '2023-01-06', deposit: '90,000,000', dividendClaim: '있음', claimDate: '', claimDeadlineMet: '충족', daehangDate: '' },
    { name: '누출임차인B', moveIn: '2023-02-05', fixed: '', deposit: '90,000,000', dividendClaim: '있음', claimDate: '', claimDeadlineMet: '충족', daehangDate: '' },
  ];
  state.manual.confirmations = { officialDocs: true, tenants: true, specials: true };
  persistTick();
  assert.strictEqual(shared.local.length, 0, '샘플 입력값은 localStorage에 저장되지 않는다');

  // 2) 샘플 화면에서 실제 사건 raw가 도착한 직후(저장 타이머가 먼저 돈 상황)에도 샘플 값이 실물 키로 저장되지 않는다
  state.raw = realRaw('2024타경114426', '천안지원', '6');
  state.selectedItemNo = '6';
  persistTick();
  assert.strictEqual(shared.local.length, 0, '전환 직후 저장 타이머가 먼저 돌아도 샘플 데이터를 실물 키에 저장하지 않는다(race 차단)');

  // 3) 동기 전환 처리(onRawReplaced): 샘플 권리·임차인·근저당·확인 완료 전부 초기화
  win.__auctionCaseScope.onRawReplaced();
  assert.ok(isDefaultManual(state.manual), '샘플 → 실물 전환 시 권리·임차인·근저당·확인 완료 전부 초기화');
  assert.strictEqual(state.__caseDataKey, 'auction-note:v2.2:case:천안지원:2024타경114426#6', '실물#6 귀속 키');
  assert.strictEqual(state.__caseDataIsSample, false, '샘플 플래그 해제');
  assert.strictEqual(shared.local.length, 0, '초기화 후 빈 데이터는 저장하지 않는다');
  caseResetTick();

  // 4) 실물 6번 입력값 저장 + 다른 물건(7번) 전환 시 초기화 + 복귀 시 6번만 복원
  state.manual.malso = { date: '2024-01-01', type: '근저당권', holder: '실물은행', amount: '100,000,000' };
  state.manual.tenants = [{ name: '실물임차인6', moveIn: '2023-03-01', fixed: '2023-03-02', deposit: '50,000,000', dividendClaim: '있음', claimDate: '2024-04-01', claimDeadlineMet: '충족', daehangDate: '' }];
  state.manual.confirmations = { officialDocs: true, tenants: true, specials: false };
  state.report = { case: '2024타경114426', court: '천안지원', itemNo: '6', marker: 'REPORT-6' };
  persistTick();
  const key6 = 'auction-note:v2.2:case:천안지원:2024타경114426#6';
  const key7 = 'auction-note:v2.2:case:천안지원:2024타경114426#7';
  assert.ok(shared.local.getItem(key6), '실물 6번 입력값 저장');
  assert.ok(!shared.local.getItem(key6).includes('누출임차인'), '샘플 데이터가 실물 6번 저장값에 없다');
  persistTick();

  state.raw = realRaw('2024타경114426', '천안지원', '7');
  state.selectedItemNo = '7';
  win.__auctionCaseScope.onRawReplaced();
  assert.ok(isDefaultManual(state.manual), '다른 물건(7번) 전환 시 6번 입력값 초기화');
  assert.strictEqual(state.report, null, '다른 물건 전환 시 이전 분석 결과 초기화');
  state.manual.tenants = [{ name: '실물임차인7', moveIn: '2022-05-01', fixed: '2022-05-02', deposit: '30,000,000', dividendClaim: '없음', claimDate: '', claimDeadlineMet: '', daehangDate: '' }];
  state.manual.confirmations = { officialDocs: true, tenants: true, specials: true };
  persistTick();
  assert.ok(shared.local.getItem(key7), '실물 7번 입력값 저장');
  assert.ok(shared.local.getItem(key7).includes('실물임차인7'));
  assert.ok(shared.local.getItem(key6).includes('실물임차인6'), '6번 저장값은 유지');

  state.raw = realRaw('2024타경114426', '천안지원', '6');
  state.selectedItemNo = '6';
  win.__auctionCaseScope.onRawReplaced();
  assert.strictEqual(state.manual.tenants[0].name, '실물임차인6', '기존 물건(6번) 복귀 시 6번 저장값만 복원');
  assert.strictEqual(state.manual.malso.holder, '실물은행', '말소기준권리 복원');
  assert.strictEqual(state.manual.confirmations.officialDocs, true, '확인 완료 상태 복원');
  assert.strictEqual(state.manual.confirmations.specials, false, '6번의 확인 상태만 복원');
  assert.strictEqual(state.report.marker, 'REPORT-6', '분석 결과 복원');

  // 5) 새로고침(새 샌드박스 + 같은 localStorage): 다시 6번을 열면 6번 저장값만 복원
  const reloaded = buildCaseSandbox(shared);
  reloaded.state.raw = realRaw('2024타경114426', '천안지원', '6');
  reloaded.state.selectedItemNo = '6';
  reloaded.win.__auctionCaseScope.syncCurrentCase();
  assert.strictEqual(reloaded.state.manual.tenants[0].name, '실물임차인6', '새로고침 후 6번 저장값 복원');
  assert.strictEqual(reloaded.state.report.marker, 'REPORT-6', '새로고침 후 6번 분석 결과 복원');
  assert.ok(isDefaultManual({ ...reloaded.state.manual, malso: { ...reloaded.state.manual.malso, date: '', holder: '', amount: '' }, tenants: [emptyTenant()], specReview: { occupants: [], specialRights: [], takeoverNotes: [] }, confirmations: { officialDocs: false, tenants: false, specials: false } }));

  // 6) 다시 샘플을 연 뒤 7번으로 가도 6번/7번 저장값은 섞이지 않고, 샘플 값이 새 사건으로 저장되지 않는다
  reloaded.win.__auctionSample.load('1');
  reloaded.state.manual.tenants = [{ ...emptyTenant(), name: '샘플전용임차인', deposit: '10,000,000' }];
  reloaded.persistIntervals[0].fn();
  reloaded.state.raw = realRaw('2024타경999999', '천안지원', '1');
  reloaded.state.selectedItemNo = '1';
  reloaded.win.__auctionCaseScope.onRawReplaced();
  assert.ok(isDefaultManual(reloaded.state.manual), '샘플 → 새 사건 전환 시 샘플 임차인 초기화');
  assert.strictEqual(shared.local.getItem('auction-note:v2.2:case:천안지원:2024타경999999#1'), null, '샘플 데이터가 새 사건 키로 저장되지 않는다');

  // 정적 가드: core가 새 raw 직후 onRawReplaced를 호출하고, persist가 귀속 키 불일치 저장을 막는다
  const core = read('public/app-v2-core.js');
  const persist = read('public/app-v2-persist.js');
  const caseReset = read('public/app-v2-case-reset.js');
  assert.ok(core.includes("window.__auctionCaseScope?.prepareForSearchCase?.(explicitItemNo);"), 'core: 조회 시작 전 이전 사건 초기화 호출');
  assert.ok(core.includes("window.__auctionCaseScope?.onRawReplaced?.();"), 'core: 새 raw 세팅 직후 동기 전환 처리 호출');
  assert.ok(persist.includes('if (!s.__caseDataKey || s.__caseDataKey !== identity.key) return;'), 'persist: 귀속 키 불일치 저장 차단');
  assert.ok(persist.includes('if (s.raw?.sample || s.__caseDataIsSample) return;'), 'persist: 샘플 저장 차단');
  assert.ok(caseReset.includes('function onRawReplaced()'), 'case-reset: onRawReplaced 제공');
  assert.ok(caseReset.includes('s.__caseDataKey = identity.key;') && caseReset.includes('s.__caseDataIsSample = false;'), 'case-reset: 전환 시 귀속 키/샘플 플래그 갱신');
  assert.ok(!caseReset.includes('if (!s || s.raw?.sample) return false;'), 'case-reset: 샘플에서 사건 초기화를 건너뛰던 구 가드 제거');
  console.log('✓ P0-1 샘플↔실물·물건 전환 완전 초기화·복원·샘플 누출 차단(저장 race 포함)');
})();

// ── P0-2: 문서 연결 기준에 물건번호 포함 ─────────────────────────────────
(function p0_2_document_item_scope() {
  const storage = makeStorage();
  const sandbox = {
    window: {}, console, localStorage: storage, sessionStorage: storage,
    setInterval: () => 1, setTimeout: () => 0,
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    CustomEvent: function () {},
  };
  sandbox.window = sandbox;
  sandbox.window.document = sandbox.document;
  sandbox.window.setInterval = () => 1;
  sandbox.window.setTimeout = () => 0;
  loadScript(read('public/app-v2-item-scope.js'), sandbox, 'app-v2-item-scope.js');
  loadScript(read('public/app-v2-core.js'), sandbox, 'app-v2-core.js');
  const hook = sandbox.window.__auctionDocumentPolicyTest;
  assert.ok(hook, '문서 연결 정책 테스트 훅');
  hook.setCurrentRaw({ court: '천안지원', caseNo: '2024타경114426', selectedItemNo: '6', basic: { '법원': '천안지원', '사건번호': '2024타경114426', '물건번호': '6' } });

  // (1) 물건번호 일치 → matched, 명시적 반영 허용
  const matchedPayload = { raw: { court: '천안지원', caseNo: '2024타경114426', basic: { '물건번호': '6' } } };
  const matched = hook.relation(matchedPayload);
  assert.strictEqual(matched.relation, 'matched', '법원·사건번호·물건번호 모두 일치 → matched');
  assert.strictEqual(hook.policy(matched, { relationConfirmed: true }).applyToCurrent, true, '일치 + 명시적 반영 시 현재 물건 반영');

  // (2) 같은 사건 다른 물건번호 → item_mismatch, 자동/수동 모두 연결 불가(별도 문서 사건)
  const mismatch = hook.relation({ raw: { court: '천안지원', caseNo: '2024타경114426', basic: { '물건번호': '7' } } });
  assert.strictEqual(mismatch.relation, 'item_mismatch', '같은 사건 다른 호실 문서 → item_mismatch');
  assert.strictEqual(hook.policy(mismatch, { relationConfirmed: false }).applyToCurrent, false, '불일치 문서 자동 연결 차단');
  assert.strictEqual(hook.policy(mismatch, { relationConfirmed: true, itemConfirmed: true }).applyToCurrent, false, '불일치 문서는 수동 확인으로도 현재 물건에 붙지 않는다');
  const mismatchMeta = hook.relation({ raw: { court: '천안지원', caseNo: '2024타경114426' }, document: { itemNo: '12' } });
  assert.strictEqual(mismatchMeta.relation, 'item_mismatch', 'meta.itemNo도 물건번호 판정에 사용');

  // (3) 문서에 물건번호 누락 → item_missing, 자동 연결 차단 + 사용자가 직접 확인한 경우에만 허용
  const missing = hook.relation({ raw: { court: '천안지원', caseNo: '2024타경114426', basic: {} } });
  assert.strictEqual(missing.relation, 'item_missing', '문서에 물건번호 누락 → item_missing');
  assert.strictEqual(missing.docItemNo, '', '문서 물건번호 없음');
  assert.strictEqual(hook.policy(missing, { relationConfirmed: true }).applyToCurrent, false, '물건번호 누락 문서 자동 연결 차단');
  assert.strictEqual(hook.policy(missing, { relationConfirmed: false, itemConfirmed: true }).applyToCurrent, false, '사용자 물건번호 확인만으로는 부족(명시적 반영 필요)');
  assert.strictEqual(hook.policy(missing, { relationConfirmed: true, itemConfirmed: true }).applyToCurrent, true, '물건번호 직접 확인 체크 + 반영 시에만 허용');

  // (4) 다른 사건 → mismatch 차단
  const otherCase = hook.relation({ raw: { court: '천안지원', caseNo: '2024타경4291', basic: { '물건번호': '6' } } });
  assert.strictEqual(otherCase.relation, 'mismatch');
  assert.strictEqual(hook.policy(otherCase, { relationConfirmed: true }).applyToCurrent, false);

  // (5) mokmulSer 표기와 현재 물건번호 미선택(다물건) 경계
  const mokmul = hook.relation({ raw: { court: '천안지원', caseNo: '2024타경114426', mokmulSer: '6' } });
  assert.strictEqual(mokmul.relation, 'matched', 'mokmulSer 물건번호도 일치 판정');
  hook.setCurrentRaw({ court: '천안지원', caseNo: '2024타경114426', selectedItemNo: '', basic: { '법원': '천안지원', '사건번호': '2024타경114426' } });
  const noCurrentItem = hook.relation(matchedPayload);
  assert.strictEqual(noCurrentItem.relation, 'item_missing', '현재 물건번호 미선택이면 자동 연결 차단');
  assert.strictEqual(hook.policy(noCurrentItem, { relationConfirmed: true, itemConfirmed: true }).applyToCurrent, false, '현재 물건번호가 없으면 수동 확인으로도 반영 불가');

  // (6) 서버 문서 파서: 물건번호 추출(있을 때/누락)
  const withItem = documentParser.parseAuctionDocument('천안지원 2024타경114426\n물건번호: 6\n감정평가액 3억원\n최저매각가격 2억원');
  assert.strictEqual(withItem.raw.basic['물건번호'], '6');
  assert.strictEqual(withItem.raw.selectedItemNo, '6');
  assert.strictEqual(withItem.meta.itemNo, '6');
  const withoutItem = documentParser.parseAuctionDocument('천안지원 2024타경114426\n감정평가액 3억원');
  assert.strictEqual(withoutItem.raw.basic['물건번호'], '', '물건번호가 없는 문서는 빈 값');
  assert.strictEqual(withoutItem.meta.itemNo, '');

  // (7) doc-analyze UI: 누락 시 수동 확인 체크박스·불일치 안내·자동 반영 버튼 없음
  const docAnalyze = read('public/app-v2-doc-analyze.js');
  assert.ok(docAnalyze.includes("relation === 'item_mismatch'"), '불일치 안내');
  assert.ok(docAnalyze.includes("relation === 'item_missing'"), '누락 안내');
  assert.ok(docAnalyze.includes('data-doc-item-confirm'), '물건번호 직접 확인 체크박스');
  assert.ok(docAnalyze.includes('물건번호 직접 확인 후 현재 물건에 반영'), '수동 확인 반영 버튼');
  assert.ok(docAnalyze.includes('itemConfirmed: matched && relation === \'item_missing\''), '수동 확인 시에만 itemConfirmed 전달');
  assert.ok(read('public/app-v2-core.js').includes('if (relation === \'item_missing\' && currentIsSample) relation = \'current_is_sample\';'), '샘플에는 누락 문서도 반영 금지');
  assert.ok(read('public/app-v2-core.js').includes("documentSeparated: true"), '별도 문서 사건은 실제 물건 저장 키와 분리(~doc)');
  console.log('✓ P0-2 문서 연결 물건번호 일치/불일치/누락 차단·수동 확인·문서 파서 물건번호 추출');
})();

// ── P0-3/P0-4: 입찰가 계산 — 자기자본 0 차단 · 보유이자 필요경비 불산입 ────────
(function p0_3_p0_4_bid_plan() {
  const bidStorage = new Map();
  const bidSandbox = {
    window: { __auctionV2: { state: { report: null } } },
    document: { getElementById: () => null, dispatchEvent: () => {} },
    localStorage: {
      getItem: (k) => bidStorage.get(k) || null,
      setItem: (k, v) => bidStorage.set(k, String(v)),
      removeItem: (k) => bidStorage.delete(k),
    },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    setInterval: () => 1,
    console,
  };
  loadScript(read('public/app-v2-bid-plan.js'), bidSandbox, 'app-v2-bid-plan.js');
  const bidApi = bidSandbox.window.__auctionBidPlan;
  const D = bidApi.FIELD_DEFAULTS;

  const sampleSandbox = {
    window: {}, document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
    sessionStorage: makeStorage(), setTimeout: () => 0, console,
  };
  sampleSandbox.window = sampleSandbox;
  loadScript(read('public/app-v2-sample.js'), sampleSandbox, 'app-v2-sample.js');
  const sampleApi = sampleSandbox.__auctionSample;
  const report1 = analyzer.analyzeCase({ raw: sampleApi.buildSampleRaw('1'), manual: sampleApi.sampleManual('1') }, 'other');

  // P0-3 재현: 샘플 1번 입찰 200,900,000 / 매도 300,000,000 / 대출 300,000,000
  const collapsedPlan = {
    ...D, plannedBid: '200900000', expectedSalePrice: '300000000', loanAmount: '300000000',
    exclusiveArea: '59.93', targetRoi: '20',
  };
  const collapsed = bidApi.computePlan(collapsedPlan, report1);
  assert.strictEqual(collapsed.bidDeposit, 20_090_000, '입찰보증금 = 최저매각가격 200,900,000 × 10%');
  assert.strictEqual(collapsed.requiredCash, 0, '대출 ≥ 총투입자금이면 필요 현금 0원');
  assert.strictEqual(collapsed.equityCollapsed, true, '자기자본 0원 이하 상태 표시');
  assert.strictEqual(collapsed.roiAvailable, false, '수익률 계산 차단');
  assert.strictEqual(collapsed.roi, 0, '수익률은 0%로 확정하지 않고 산출 불가 상태');
  assert.strictEqual(collapsed.profitGrade, null, '자기자본 0원 이하에서 수익 등급 없음');
  assert.strictEqual(collapsed.maxBid.blocked, true, '최대 응찰가 추천 차단');
  assert.strictEqual(collapsed.maxBid.feasible, false);
  assert.strictEqual(collapsed.maxBid.amount, 0, '차단 시 최대 응찰가 0원(추천 금액 없음)');
  assert.ok(collapsed.maxBid.message.includes('자기자본 0원 이하'), '최대 응찰가 차단 안내');
  assert.ok(collapsed.message.includes('자기자본 0원 이하') && collapsed.message.includes('수익률·최대 응찰가를 산출할 수 없습니다'), '명확한 차단 안내');
  assert.ok(collapsed.message.includes('20,090,000원') && collapsed.message.includes('입찰보증금') && collapsed.message.includes('별도 현금'), '보증금 현금 필요 구분 안내');
  assert.strictEqual(collapsed.breakEvenBid, null, '자기자본 0원 이하면 손익분기 응찰가 역산도 중단');
  const highlight = bidApi.roiHighlightOf(collapsed, collapsed.plan, report1);
  assert.strictEqual(highlight.available, false);
  assert.strictEqual(highlight.value, '산출 불가');
  assert.ok(highlight.basis.includes('자기자본 0원 이하') && highlight.note.includes('입찰보증금 20,090,000원'), '수익률 강조 카드 차단 안내');

  // 경계: 이자 0·보유 0개월·중도상환 0이면 대출 = 총투입자금에서 자기자본 0(차단), 1원 적으면 정상 산출
  const zeroCost = { ...D, plannedBid: '200900000', expectedSalePrice: '300000000', annualInterestRate: '0', holdingMonths: '0', prepaymentPenaltyRate: '0', exclusiveArea: '59.93' };
  const zeroBase = bidApi.computePlan(zeroCost, report1);
  const totalBurden = zeroBase.totalBurden;
  assert.ok(totalBurden > 0);
  const atLimit = bidApi.computePlan({ ...zeroCost, loanAmount: String(totalBurden) }, report1);
  assert.strictEqual(atLimit.requiredCash, 0);
  assert.strictEqual(atLimit.equityCollapsed, true, '대출 = 총투입자금(자기자본 0) → 차단');
  assert.strictEqual(atLimit.maxBid.blocked, true);
  const belowLimit = bidApi.computePlan({ ...zeroCost, loanAmount: String(totalBurden - 1) }, report1);
  assert.strictEqual(belowLimit.requiredCash, 1);
  assert.strictEqual(belowLimit.equityCollapsed, false, '대출 < 총투입자금(자기자본 1원) → 정상');
  assert.strictEqual(belowLimit.roiAvailable, true);
  assert.strictEqual(belowLimit.maxBid.blocked, undefined, '정상 상태에서는 최대 응찰가 차단 아님');
  assert.ok(belowLimit.maxBid.feasible && belowLimit.maxBid.amount > 0, '자기자본 양수이면 최대 응찰가 산출');

  // UI 문구·바인딩 가드
  const bidSrc = read('public/app-v2-bid-plan.js');
  assert.ok(bidSrc.includes('data-bid-plan="equityConflictWarning"'), '자기자본 0 이하 충돌 경고 바인딩');
  assert.ok(bidSrc.includes('자기자본 0원 이하 — 대출 반영액'), '충돌 경고 문구');
  assert.ok(bidSrc.includes('최대 응찰가(산출 불가)'), '차단 시 최대 응찰가 라벨');
  assert.ok(bidSrc.includes('산출 불가 — 자기자본 0원 이하'), '목표 기준 산출 불가 표기');
  assert.ok(bidSrc.includes('data-bid-plan="holdingInterestNote"'), '보유이자 필요경비 불산입 안내 바인딩');
  assert.ok(bidSrc.includes('세법상 필요경비 불산입(현금 지출에만 반영)'), '보유이자 세법상 필요경비 불산입 UI 안내');
  console.log('✓ P0-3 자기자본 0원 이하(대출 ≥ 총투입자금)에서 수익률·최대 응찰가 산출 차단 + 보증금 현금 필요 안내');

  // P0-4: 개인 양도세 — 보유기간 이자 4,018,002원(샘플 1번 기준) 필요경비 불산입, 현금 지출에는 반영
  const interestPlan = {
    ...D, plannedBid: '200900000', expectedSalePrice: '300000000', loanAmount: '200900000',
    exclusiveArea: '59.93', annualInterestRate: '4', holdingMonths: '6', targetRoi: '20',
  };
  const withInterest = bidApi.computePlan(interestPlan, report1);
  const noInterest = bidApi.computePlan({ ...interestPlan, annualInterestRate: '0' }, report1);
  assert.strictEqual(withInterest.holdingInterest, 4_018_002, '보유기간 이자 4,018,002원 재현');
  assert.strictEqual(withInterest.tradeSuggestion?.isDealerMode, undefined);
  assert.strictEqual(withInterest.isDealerMode, false, '개인 양도세 모드');
  assert.strictEqual(withInterest.nonDeductibleHoldingInterest, 4_018_002, '개인 모드 비공제 보유이자');
  assert.strictEqual(withInterest.taxDeductibleHoldingInterest, 0, '개인 모드 필요경비 공제 이자 0원');
  assert.strictEqual(withInterest.deductibleCost, noInterest.deductibleCost, '이자 유무와 무관하게 양도세 필요경비 동일(이자 미공제)');
  assert.strictEqual(withInterest.taxableBase, noInterest.taxableBase, '과세표준에 이자 영향 없음');
  assert.strictEqual(withInterest.totalTax, noInterest.totalTax, '양도세에 이자 영향 없음');
  assert.strictEqual(withInterest.totalCost - noInterest.totalCost, 4_018_002, '총비용(현금 지출)에는 보유이자 반영');
  assert.strictEqual(withInterest.afterTaxProfit - noInterest.afterTaxProfit, -4_018_002, '세후 순수익에도 보유이자 현금 지출 반영');
  assert.ok(withInterest.totalAcquisitionCost - noInterest.totalAcquisitionCost === 4_018_002, '총 취득비용(현금)에도 이자 포함');
  // 기존(잘못된) 계산식과의 세금 차이 ≈ 309만 원 (주택 1년 미만 70% + 지방세 10%)
  const oldGain = withInterest.gainBeforeDeduction - withInterest.holdingInterest;
  const oldTaxable = Math.max(0, oldGain - withInterest.basicDeduction);
  const oldIncomeTax = Math.round(oldTaxable * 0.7);
  const oldTotalTax = oldIncomeTax + Math.round(oldIncomeTax * 0.1);
  const taxDiff = withInterest.totalTax - oldTotalTax;
  assert.strictEqual(withInterest.incomeTaxRate, 70, '주택 6개월 보유 단기세율 70%');
  assert.strictEqual(taxDiff, 3_093_861, '주담대 이자 공제 제거로 세금 약 309만 원 차이');
  assert.ok(taxDiff > 3_090_000 && taxDiff < 3_100_000, '세금 차이 약 309만 원');
  assert.ok(withInterest.taxAssumptionNotes.some((n) => n.includes('보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)')), '세금 가정 노트에 불산입 명시');
  // 매매사업자 모드는 차입금 이자를 사업소득 필요경비로 반영(기존 동작 유지)
  const dealerWith = bidApi.computePlan({ ...interestPlan, traderMode: 'dealer', exclusiveArea: '59.93' }, report1);
  const dealerNo = bidApi.computePlan({ ...interestPlan, traderMode: 'dealer', annualInterestRate: '0', exclusiveArea: '59.93' }, report1);
  assert.strictEqual(dealerWith.taxDeductibleHoldingInterest, 4_018_002, '매매사업자 모드는 보유이자 필요경비 반영');
  assert.strictEqual(dealerWith.deductibleCost - dealerNo.deductibleCost, 4_018_002, '매매사업자 필요경비에 이자 포함');
  console.log('✓ P0-4 개인 양도세 보유이자 필요경비 불산입(세금 차이 3,093,861원) + 현금 지출·세후수익에는 반영');
})();

// ── P0-5: 배당요구 여부 추출·입력·시뮬레이션 차단 ─────────────────────────
(function p0_5_dividend_claim() {
  // (1) 명세서 후보 추출: 배당요구 여부/배당요구일/배당요구종기/종기 충족/대항력 발생일/점유개시일
  const parserSandbox = { window: {}, console };
  parserSandbox.window = parserSandbox;
  loadScript(read('public/app-v2-spec-extractor-parser.js'), parserSandbox, 'app-v2-spec-extractor-parser.js');
  const parser = parserSandbox.__auctionSpecParser;
  const text = [
    '매각물건명세서',
    '법원: 천안지원 2024타경114426',
    '물건번호: 6',
    '배당요구종기: 2026.08.20',
    '임차인: 김예슬 전입일 2022.02.05 확정일자 2022.02.06 보증금 90,000,000 배당요구 없음',
    '점유자: 이철수 전입일 2020.03.01 확정일자 2020.03.02 배당요구 여부: 있음 배당요구일: 2024.04.10 대항력 발생일: 2020.03.01 점유개시일: 2020.02.28 보증금 50,000,000',
  ].join('\n');
  const parsed = parser.parse(text);
  assert.strictEqual(parsed.context.claimDeadline, '2026-08-20', '문서 배당요구종기 추출');
  const [c1, c2] = parsed.candidates.occupants;
  assert.strictEqual(c1.values.dividendClaim, '없음', '문장형 "배당요구 없음" 추출(UNKNOWN으로 버려지지 않음)');
  assert.strictEqual(c1.values.moveIn, '2022-02-05');
  assert.strictEqual(c1.values.fixed, '2022-02-06');
  assert.strictEqual(c1.values.deposit, 90_000_000);
  assert.strictEqual(c2.values.dividendClaim, '있음', '배당요구 여부 있음 추출');
  assert.strictEqual(c2.values.claimDate, '2024-04-10', '배당요구일 추출');
  assert.strictEqual(c2.values.claimDeadline, '2026-08-20', '후보에 배당요구종기 포함');
  assert.strictEqual(c2.values.claimDeadlineMet, '충족', '배당요구일 ≤ 종기 → 충족 자동 판정');
  assert.strictEqual(c2.values.daehangDate, '2020-03-01', '대항력 발생일 추출');
  assert.strictEqual(c2.values.occupancyDate, '2020-02-28', '점유개시일 추출');
  const late = parser.parse('임차인: 박영희 전입일 2021-01-01 보증금 5천만원 배당요구 여부 있음 배당요구일 2026-09-01\n배당요구종기 2026-08-20');
  assert.strictEqual(late.candidates.occupants[0].values.claimDeadlineMet, '미충족', '종기 경과 배당요구일 → 미충족 자동 판정');
  const explicitMet = parser.parse('임차인: 최민수 전입일 2021-01-01 보증금 5천만원 배당요구 여부 있음 배당요구종기 충족 여부: 미충족');
  assert.strictEqual(explicitMet.candidates.occupants[0].values.claimDeadlineMet, '미충족', '종기 충족 여부 명시값 추출');

  // (2) 수동 입력 UI·저장 경로에 배당요구 필드 포함
  const core = read('public/app-v2-core.js');
  for (const needle of ['배당요구 여부', '배당요구일', '배당요구종기 충족 여부', '대항력 발생일', 'tenants.${index}.dividendClaim', 'tenants.${index}.claimDate', 'tenants.${index}.claimDeadlineMet', 'tenants.${index}.daehangDate']) {
    assert.ok(core.includes(needle), `core 수동 입력 필드: ${needle}`);
  }
  assert.ok(core.includes('배당요구 여부가 미확인이면 인수금액을 0원으로 확정하지 않습니다'), '임차인 입력 안내');
  const persistSrc = read('public/app-v2-persist.js');
  const caseResetSrc = read('public/app-v2-case-reset.js');
  const validateSrc = read('public/app-v2-validate.js');
  for (const src of [persistSrc, caseResetSrc]) {
    assert.ok(src.includes('dividendClaim: clean(tenant?.dividendClaim)') && src.includes('claimDate: clean(tenant?.claimDate)') && src.includes('claimDeadlineMet: clean(tenant?.claimDeadlineMet)') && src.includes('daehangDate: clean(tenant?.daehangDate)'), '저장·복원 시 배당요구 필드 보존');
  }
  assert.ok(validateSrc.includes('dividendClaim: clean(tenant?.dividendClaim)') && validateSrc.includes('claimDate: normalizeDate(tenant?.claimDate)'), '분석 전 정규화가 배당요구 필드를 보존');
  const specSrc = read('public/app-v2-spec-extractor.js');
  assert.ok(specSrc.includes('dividendClaim: clean(values.dividendClaim)') && specSrc.includes('claimDeadlineMet: clean(values.claimDeadlineMet)') && specSrc.includes('daehangDate: clean(values.daehangDate || values.occupancyDate)'), '명세서 후보 → Step 2 반영에 배당요구 필드 포함');
  assert.ok(specSrc.includes('문서 배당요구종기'), '명세서 배당요구종기 안내');
  assert.ok(read('public/app-v2-sample.js').includes("dividendClaim: '있음', claimDate: '2024.04.10', claimDeadlineMet: '충족'"), '샘플 2번 시나리오에 배당요구 필드');

  // (3) 분석 엔진: 배당요구 없음 → 배당으로 소멸하지 않고 전액 인수
  const baseRaw = {
    court: '천안지원',
    caseNo: '2024타경110754',
    basic: { '물건종별': '아파트', '감정평가액': '300,000,000원', '최저매각가격': '200,000,000원', '입찰보증금률': '10%' },
    rights: [{ date: '2020-05-01', dateValid: true, type: '근저당권', holder: 'OO은행', amount: 120_000_000, status: '소멸' }],
    tenants: [],
  };
  const allConfirmed = { officialDocs: true, tenants: true, specials: true };
  const analyzeTenant = (tenant, bidPrice = '200000000') => analyzer.analyzeCase({
    raw: { ...baseRaw, basic: { ...baseRaw.basic, '최저매각가격': bidPrice }, tenants: [tenant] },
    manual: { confirmations: allConfirmed },
  }, 'other');

  const tenantNoClaim = { name: '김예슬', moveIn: '2019-01-01', fixed: '2019-01-02', deposit: '90000000', dividendClaim: '없음' };
  const noClaimReport = analyzeTenant(tenantNoClaim, '300000000');
  assert.strictEqual(noClaimReport.tenants[0].daehang, '있음');
  assert.strictEqual(noClaimReport.tenants[0].dividendStatus, '없음');
  assert.strictEqual(noClaimReport.inherited.total, 90_000_000, '배당요구 없음 → 배당으로 소멸하지 않고 보증금 전액 인수');
  assert.strictEqual(noClaimReport.inherited.status, 'confirmed', '배당요구 없음은 확인된 인수 위험');
  assert.ok(noClaimReport.inherited.items.some((i) => i.label.includes('배당요구 없는 대항력 임차인 인수 보증금')), '인수 항목 라벨');
  assert.ok(!noClaimReport.baedang.allocations.some((a) => a.label.includes('임차인 우선변제')), '배당요구 없으면 배당 시뮬레이션에서 제외');
  assert.strictEqual(noClaimReport.tenants[0]._baedang, 0, '배당액 0');
  assert.strictEqual(noClaimReport.risk.level, 'danger', '전액 인수 위험');
  assert.ok(noClaimReport.tenants[0].reason.includes('배당요구가 없어'), '판단 사유에 배당요구 없음 명시');

  // 종기 미충족도 배당요구 없음과 동일하게 전액 인수
  const lateClaim = analyzeTenant({ name: '김예슬', moveIn: '2019-01-01', fixed: '2019-01-02', deposit: '90000000', dividendClaim: '있음', claimDeadlineMet: '미충족' }, '300000000');
  assert.strictEqual(lateClaim.tenants[0].dividendStatus, '없음');
  assert.strictEqual(lateClaim.inherited.total, 90_000_000, '배당요구종기 미충족 → 전액 인수');
  assert.ok(lateClaim.inherited.items.some((i) => i.label.includes('배당요구종기 미충족 임차인 인수 보증금')));

  // 배당요구 있음 + 종기 충족 + 배당으로 전액 충당 → 인수금액 0원(확정)
  const claimed = analyzeTenant({ name: '김예슬', moveIn: '2019-01-01', fixed: '2019-01-02', deposit: '90000000', dividendClaim: '있음', claimDeadlineMet: '충족' }, '300000000');
  assert.strictEqual(claimed.tenants[0].dividendStatus, '있음');
  assert.strictEqual(claimed.inherited.total, 0, '배당요구·종기 충족·배당 충당 시 미배당 0원');
  assert.strictEqual(claimed.inherited.status, 'confirmed');
  assert.strictEqual(claimed.confirmation.confirmed, true);

  // 배당요구 미확인 / 종기 미확인 / 대항력 불명확 → 인수금액 0원 확정 금지(미확인/인수 가능성 확인 필요)
  const unclearCases = [
    ['배당요구 미확인', { name: '김예슬', moveIn: '2019-01-01', fixed: '2019-01-02', deposit: '90000000' }],
    ['배당요구 있음·종기 미확인', { name: '김예슬', moveIn: '2019-01-01', fixed: '2019-01-02', deposit: '90000000', dividendClaim: '있음', claimDeadlineMet: '미확인' }],
    ['대항력 불명확(전입일 없음)', { name: '김예슬', fixed: '2019-01-02', deposit: '90000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
  ];
  for (const [label, tenant] of unclearCases) {
    const r = analyzeTenant(tenant, '300000000');
    assert.strictEqual(r.inherited.status, 'unclear', `${label}: 인수금액 상태 unclear`);
    assert.strictEqual(r.inherited.unclear, true, `${label}: unclear 플래그`);
    assert.strictEqual(r.confirmation.confirmed, false, `${label}: 확인 체크가 있어도 확정 금지`);
    assert.ok(r.confirmation.unconfirmed.some((x) => x.includes('배당요구') && x.includes('미확인/인수 가능성 확인 필요')), `${label}: 미확인 항목 안내`);
    assert.strictEqual(r.judgment.status, 'pending', `${label}: 판단 보류`);
    assert.strictEqual(r.judgment.label, '판단 보류 (미확인 항목 있음)');
    if (label.includes('대항력 불명확')) {
      assert.ok(r.inherited.total >= 0 && r.inherited.status === 'unclear', `${label}: 숫자 0이어도 확정이 아니라 unclear로 차단`);
    } else {
      assert.ok(r.inherited.total > 0, `${label}: 0원으로 확정하지 않고 인수 가능성을 보수적으로 표시`);
    }
    assert.ok(r.risk.flags.some((f) => f.msg.includes('미확인/인수 가능성 확인 필요')), `${label}: 위험 플래그 차단`);
    assert.ok(r.explanation.includes('미확인/인수 가능성 확인 필요'), `${label}: 설명에 차단 문구`);
  }

  // (4) PICK 분류: 배당요구 미확인은 권리클린·확정 금지
  const pickSandbox = {
    window: { __auctionV2: { state: { activeTab: 'pick', report: null, raw: null } } },
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}), head: { appendChild: () => {} }, dispatchEvent: () => {} },
    localStorage: makeStorage(), sessionStorage: makeStorage(),
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    setInterval: () => 1, setTimeout: () => 0, console,
  };
  pickSandbox.window.document = pickSandbox.document;
  pickSandbox.window.setInterval = () => 1;
  pickSandbox.window.setTimeout = () => 0;
  pickSandbox.globalThis = pickSandbox;
  loadScript(read('public/app-v2-pick.js'), pickSandbox, 'app-v2-pick.js');
  const pickApi = pickSandbox.window.__auctionPick;
  const unclearReport = analyzeTenant({ name: '김예슬', moveIn: '2019-01-01', fixed: '2019-01-02', deposit: '90000000' }, '300000000');
  const unclearClass = pickApi.classifyRights(unclearReport);
  assert.notStrictEqual(unclearClass.status, 'clean', '배당요구 미확인은 권리클린 금지');
  assert.ok(unclearClass.status === 'pending' || unclearClass.status === 'review');
  const coreSrc = read('public/app-v2-core.js');
  assert.ok(coreSrc.includes('미확인/인수 가능성 확인 필요'), '분석 화면 인수금액 차단 문구');
  assert.ok(coreSrc.includes('임차인 배당요구 여부·배당요구종기 충족·대항력이 미확인이라 인수금액을 0원으로 확정하지 않았습니다'), '분석 목록 안내');
  assert.ok(coreSrc.includes('배당요구'), '임차인 상세에 배당요구 표시');
  assert.ok(read('public/app-v2-allocation.js').includes('미확인/인수 가능성 확인 필요'), '배당·인수금액 계산 근거 카드 차단 문구');
  console.log('✓ P0-5 배당요구 여부 명세서 추출·수동 입력·배당 시뮬레이션(없음→전액 인수, 불명확→0원 확정 차단)');
})();

console.log('P0 1~5 isolation/tax/dividend regression passed.');
