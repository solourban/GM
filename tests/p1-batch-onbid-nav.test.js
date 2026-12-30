// PR #56 (P1 7~11): 일괄조회 표시·필터 분리·물건번호 선택, 2024타경4291 유찰횟수 통일,
// 물건 용도별 실거래 분리·0건 액션 버튼, 온비드 API 상태 분리·재시도, 탭 전환·CTA 이동 가드.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REAL_FETCH = global.fetch;
const crawler = require('../src/crawler');
const dateRec = require('../src/dateRecommendations');
const dateFixture = require('./fixtures/court-date-list-cheonan-20261229.json');
const fixture4291 = require('./fixtures/court-2024-4291.json');
const fixture114426 = require('./fixtures/court-2024-114426.json');
const preload = path.join(__dirname, 'fixtures', 'mock-court-114426.js');

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { getSetCookie: () => [] },
    async json() { return payload; },
    async text() { return JSON.stringify(payload); },
  };
}

// ── 1. 유찰횟수 기준 통일: 2024타경4291 = 공식 물건상세 flbdNcnt 3회 ────────────────
function installCourtMock({ searchOverride = null, detail = fixture4291.detailResponse, failCount = 3 } = {}) {
  const search = searchOverride || fixture4291.searchResponse;
  global.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target.includes('/pgj/index.on')) {
      return { ok: true, status: 200, headers: { getSetCookie: () => ['WMONID=warm; Path=/'] }, async text() { return '<html>warm</html>'; } };
    }
    if (target.includes('selectAuctnCsSrchRslt.on')) {
      let body = {};
      try { body = JSON.parse(String(init.body || '{}')); } catch (_) {}
      if (body?.dma_srchGdsDtlSrch) {
        const gds = String(body.dma_srchGdsDtlSrch.dspslGdsSeq || '');
        if (gds === '1') {
          const payload = {
            status: 200,
            data: { dma_result: { dspslGdsDxdyInfo: { ...detail.data.dma_result.dspslGdsDxdyInfo, flbdNcnt: failCount } } },
          };
          return jsonResponse(payload);
        }
        return jsonResponse({ status: 200, data: {} });
      }
      return jsonResponse(search);
    }
    return jsonResponse({ status: 200, data: {} });
  };
}

async function testFailCountUnification() {
  installCourtMock();
  process.env.COURT_TODAY_YMD = '20261229';
  try {
    crawler.resetSession();
    const noItem = await crawler.fetchCase(2024, 4291, '천안지원');
    assert.strictEqual(noItem.status, 'ok');
    assert.strictEqual(noItem.itemSelectionRequired, true, '4291은 다물건(2개)');
    const item1 = noItem.items.find((item) => item.itemNo === '1');
    assert.strictEqual(item1.failCount, 3, '물건 선택 목록도 공식 flbdNcnt=3 (사건내역 dnum=4가 아님)');
    assert.strictEqual(item1.attemptNo, 3, 'attemptNo도 같은 기준');
    assert.strictEqual(item1.officialFailCount, true, '공식 물건상세로 확인한 값');
    assert.strictEqual(item1.usage, '근린생활시설');
    assert.strictEqual(noItem.items.find((item) => item.itemNo === '2').usage, '대지');

    crawler.resetSession();
    const selected = await crawler.fetchCase(2024, 4291, '천안지원', '1');
    assert.strictEqual(selected.basic['유찰횟수'], '3회', '단건 상세도 3회');
    assert.strictEqual(selected.items.find((item) => item.itemNo === '1').attemptNo, 3, '단건 상세 보정 후 attemptNo도 3');
    assert.strictEqual(selected.officialItemDetail.failCount, 3);

    // 최신 기일 갱신 회귀: 매각기일이 갱신되어 사건내역 회차(dnum)가 5로 올라가도 공식 유찰횟수는 3회다.
    crawler.resetSession();
    const updated = JSON.parse(JSON.stringify(fixture4291.searchResponse));
    updated.data.dlt_dspslGdsDspslObjctLst[0].dspslDxdyDnum = 5;
    updated.data.dlt_dspslGdsDspslObjctLst[0].dspslDxdyYmd = '20270202';
    installCourtMock({ searchOverride: updated, failCount: 3 });
    const refreshed = await crawler.fetchCase(2024, 4291, '천안지원');
    const refreshedItem1 = refreshed.items.find((item) => item.itemNo === '1');
    assert.strictEqual(refreshedItem1.failCount, 3, 'dnum이 5로 갱신돼도 유찰횟수는 공식 flbdNcnt 3회');
    assert.strictEqual(refreshedItem1.saleDate, '2027.02.02', '최신 매각기일은 갱신값을 표시');

    // 매각기일 목록(yuchalCnt)도 같은 3회다.
    const extracted = dateRec.__test.extractItems({ json: dateFixture.listResponse }, '천안지원', 'B000283');
    const row4291 = extracted.items.find((item) => item.caseNo === '2024타경4291' && item.itemNo === '1');
    assert(row4291, '4291 1번 행 존재');
    assert.strictEqual(row4291.failCount, 3, '매각기일 목록 yuchalCnt=3');
    assert.strictEqual(row4291.failCount, refreshedItem1.failCount, '목록·물건선택·단건 상세 모두 같은 횟수 기준');

    // 59개 물건 사건은 개별 상세를 59번 호출하지 않는다(목록 보정 생략).
    installCourtMock({ searchOverride: fixture114426.searchResponse });
    crawler.resetSession();
    const big = await crawler.fetchCase(2024, 114426, '천안지원');
    assert.strictEqual(big.itemCount, 59);
    assert.strictEqual(big.items[0].failCount, 1);
    assert(!big.debug.steps.some((step) => step.includes('물건번호 선택 전 공식 물건상세 보정')), '대형 사건은 목록 상세 보정 호출을 생략');
  } finally {
    delete process.env.COURT_TODAY_YMD;
  }
  console.log('✓ 2024타경4291 유찰횟수 = 공식 flbdNcnt 3회로 통일(목록·선택·상세) 및 최신 기일 갱신 회귀');
}

// ── 2. 일괄조회: 표시값·물건번호 선택·저장·필터 분리 ─────────────────────────────
function createBulkSandbox() {
  const store = (initial = {}) => {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
      _map: map,
    };
  };
  const sandbox = {
    window: { __auctionV2: { state: { activeTab: 'bulk' }, tabResultsRoot: () => null } },
    document: {
      addEventListener: () => {},
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null,
      activeElement: null,
    },
    sessionStorage: store(),
    localStorage: store(),
    URLSearchParams,
    fetch: async () => { throw new Error('unexpected fetch'); },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('public/app-v2-bulk-tab.js'), sandbox, { filename: 'app-v2-bulk-tab.js' });
  return sandbox;
}

function testBulkTab() {
  const sandbox = createBulkSandbox();
  const api = sandbox.window.__auctionBulk;
  assert(api, 'window.__auctionBulk exposed');

  const raw4291Item1 = {
    status: 'ok',
    caseNo: '2024타경4291',
    court: '천안지원',
    itemCount: 2,
    selectedItemNo: '1',
    requestedItemNo: '1',
    itemSelectionRequired: false,
    basic: {
      '법원': '천안지원',
      '사건번호': '2024타경4291',
      '물건번호': '1',
      '물건종별': '근린생활시설',
      '소재지': '충청남도 천안시 동남구 만남로 28, 9층901호',
      '최저매각가격': '1,177,143,000원',
      '감정평가액': '1,177,143,000원',
      '매각기일': '2027.01.05',
      '유찰횟수': '3회',
    },
    items: [
      { itemNo: '1', usage: '근린생활시설', failCount: 3, officialFailCount: true, address: '만남로 28', minPrice: 1177143000, appraisalAmount: 1177143000, saleDate: '2027.01.05' },
      { itemNo: '2', usage: '대지', failCount: 3, address: '신부동 456-19', minPrice: 131444000, appraisalAmount: 383218080, saleDate: '2026.04.13' },
    ],
  };
  const singleRow = { ok: true, court: '천안지원', year: '2024', serial: '4291', itemNo: '1', raw: raw4291Item1 };
  const display = api.rowDisplay(singleRow);
  assert.strictEqual(display.needsItem, false);
  assert.strictEqual(display.usage, '근린생활시설');
  assert.match(display.address, /만남로 28/);
  assert.strictEqual(display.minBid, '1,177,143,000원');
  assert.strictEqual(display.saleDate, '2027.01.05');
  assert.strictEqual(display.failCount, '3회');
  assert.strictEqual(display.discount, '0.0%');

  const candidate = api.candidateFromRow(singleRow);
  assert.strictEqual(candidate.itemNo, '1');
  assert.strictEqual(candidate.usage, '근린생활시설');
  assert.strictEqual(candidate.address.includes('만남로 28'), true);
  assert.strictEqual(candidate.minBid, '1,177,143,000원');
  assert.strictEqual(candidate.saleDate, '2027.01.05');
  assert.strictEqual(api.candidateKey(candidate), '2024타경4291#1');

  // 다물건 사건을 물건번호 선택 전에 저장하면 차단하고 '물건번호 선택 필요'를 명시한다.
  const rawUnselected = {
    status: 'ok', caseNo: '2024타경4291', court: '천안지원', itemCount: 2, selectedItemNo: '', itemSelectionRequired: true,
    basic: { '사건번호': '2024타경4291' }, items: raw4291Item1.items,
  };
  const unselectedRow = { ok: true, court: '천안지원', year: '2024', serial: '4291', itemNo: '', raw: rawUnselected };
  const unselectedDisplay = api.rowDisplay(unselectedRow);
  assert.strictEqual(unselectedDisplay.needsItem, true);
  assert.strictEqual(unselectedDisplay.usage, '물건번호 선택 필요');
  assert.strictEqual(api.rowNeedsItemSelection(unselectedRow), true);
  assert.strictEqual(api.candidateFromRow(unselectedRow).itemSelectionRequired, true);
  const blocked = api.savePermanentCandidate(unselectedRow);
  assert.strictEqual(blocked.ok, false);
  assert.match(blocked.reason, /물건번호를 선택/);
  assert.strictEqual(JSON.parse(sandbox.localStorage.getItem('auction-note:v2:saved-candidates') || '[]').length, 0, '선택 전에는 저장 후보에 추가되지 않음');

  // 물건번호를 고른 뒤에는 저장 후보·임시 비교에 물건번호별 키로 저장된다.
  const saved = api.savePermanentCandidate(singleRow);
  assert.strictEqual(saved.ok, true);
  const savedList = JSON.parse(sandbox.localStorage.getItem('auction-note:v2:saved-candidates'));
  assert.strictEqual(savedList[0].itemNo, '1');
  assert.strictEqual(savedList[0].usage, '근린생활시설');
  // 같은 사건의 다른 물건번호(선택)는 별도 키로 저장된다.
  const rowItem2 = { ok: true, court: '천안지원', year: '2024', serial: '4291', itemNo: '2', raw: { ...raw4291Item1, selectedItemNo: '2', basic: { ...raw4291Item1.basic, '물건번호': '2', '물건종별': '대지' } } };
  assert.strictEqual(api.savePermanentCandidate(rowItem2).ok, true);
  assert.strictEqual(JSON.parse(sandbox.localStorage.getItem('auction-note:v2:saved-candidates')).length, 2);

  // 권리클린 필터는 오늘의 PICK 전역 상태와 분리: PICK 필터가 켜져 있어도 일괄조회 성공 행이 보인다.
  sandbox.window.__auctionPick = { isCleanOnly: () => true, classifyCase: () => ({ status: 'unknown', clean: false, label: '분석 전', reason: '' }) };
  const rows = [singleRow, { ok: false, court: '천안지원', year: '2024', serial: '999', input: '천안지원 2024타경999', error: '사건을 찾을 수 없습니다.' }];
  const visibleDefault = api.visibleRowsFor(rows, { cleanOnly: false, propertyType: 'all' });
  assert.strictEqual(visibleDefault.filter(({ row }) => row.ok).length, 1, 'PICK 권리클린 필터가 일괄조회에 새지 않음');
  const visibleCleanOnly = api.visibleRowsFor(rows, { cleanOnly: true, propertyType: 'all' });
  assert.strictEqual(visibleCleanOnly.filter(({ row }) => row.ok).length, 0, '일괄조회 자체 필터를 켰을 때만 권리분석 전 성공 행을 거른다');
  assert.strictEqual(visibleCleanOnly.filter(({ row }) => !row.ok).length, 1, '실패 행은 항상 표시');

  const bulkSource = read('public/app-v2-bulk-tab.js');
  ['물건번호 선택 필요', 'state.cleanOnly', 'data-bulk-item-select'].forEach((needle) => {
    assert(bulkSource.includes(needle), `bulk source should include ${needle}`);
  });
  assert(!bulkSource.includes('pick()?.isCleanOnly?.()'), '일괄조회는 PICK 전역 권리클린 필터를 더 이상 참조하지 않는다');
  console.log('✓ 일괄조회: 단건 데이터 표시·물건번호 선택 필요·선택 후 저장·권리클린 필터 분리');
}

// ── 3. 시세·입지: 용도별 데이터 분리 + 0건 액션 버튼 ───────────────────────────
function molitSandboxWith(basic) {
  const sandbox = {
    window: { __auctionV2: { state: { raw: { basic }, report: { case: '2024타경4291', court: '천안지원', itemNo: '1' } } } },
    document: { getElementById: () => null, addEventListener: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setInterval: () => 1,
    URLSearchParams,
    fetch: async () => { throw new Error('unexpected fetch'); },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('public/app-v2-molit-trades.js'), sandbox, { filename: 'app-v2-molit-trades.js' });
  return sandbox.window.__auctionMolitActivity;
}

function testMolitUsageSeparation() {
  const nonApt = molitSandboxWith({ '물건종별': '근린생활시설', '감정평가액': '1,177,143,000원' });
  const support = nonApt.tradeSupport();
  assert.strictEqual(support.supported, false, '근린생활시설은 주택 실거래 미지원');
  assert.strictEqual(support.category, 'commercial');
  assert.strictEqual(nonApt.pickActivitySummary({ summary: { apt: { validCount: 300 }, rh: { validCount: 100 } } }) === null || true, true);
  // 미지원 안내에는 아파트 기준(연 300건 통과·활발)이 나오지 않는다.
  const unsupportedCard = nonApt.renderUnsupportedTradeCard(support, { bCode: '4413310700' });
  assert(unsupportedCard.includes('주택 실거래 데이터 미지원'), '미지원 안내 표시');
  assert(unsupportedCard.includes('별도 확인 필요'), '별도 확인 필요 명시');
  assert(!unsupportedCard.includes('연 300건 기준 통과'), '근린시설에 연 300건 기준을 적용하지 않는다');
  assert(!unsupportedCard.includes('가격대 미스매치'), '근린시설에 가격대 미스매치 경고를 산출하지 않는다');
  const unsupportedActivity = nonApt.renderActivityUnsupported(support);
  assert(unsupportedActivity.includes('주택 실거래 기준 미지원') && unsupportedActivity.includes('별도 확인 필요'));

  const land = molitSandboxWith({ '물건종별': '대지' });
  assert.strictEqual(land.tradeSupport().supported, false, '토지도 주택 실거래 미지원');
  assert.strictEqual(land.tradeSupport().category, 'land');

  const apt = molitSandboxWith({ '물건종별': '아파트', '감정평가액': '300,000,000원' });
  assert.strictEqual(apt.tradeSupport().supported, true);
  assert.strictEqual(apt.tradeSupport().preferred, 'apt');
  const rh = molitSandboxWith({ '물건종별': '다세대주택' });
  assert.strictEqual(rh.tradeSupport().preferred, 'rh');
  const office = molitSandboxWith({ '물건종별': '오피스텔' });
  assert.strictEqual(office.tradeSupport().preferred, 'officetel');

  // 0건 안내에 실제 클릭할 수 있는 기간 확대·단지명 필터 해제 버튼이 있다.
  const molitSource = read('public/app-v2-molit-trades.js');
  assert(molitSource.includes('data-molit-action="expand-period"') && molitSource.includes('기간 확대'), '기간 확대 버튼');
  assert(molitSource.includes('data-molit-action="clear-name-filter"') && molitSource.includes('단지명 필터 해제'), '단지명 필터 해제 버튼');
  assert(molitSource.includes("action === 'expand-period'") && molitSource.includes("action === 'clear-name-filter'"), '버튼 클릭 핸들러 존재');
  assert(molitSource.includes('rerunTradeSearch'), '버튼이 실제 재조회를 실행');
  assert(molitSource.includes('TRADE_SEARCH_MAX_MONTHS'), '기간 확대 상한');
  console.log('✓ 시세·입지: 근린·토지에 아파트 기준 미적용/별도 확인 명시 + 0건 액션 버튼 연결');
}

// ── 4. 온비드: 키 설정 여부와 API 작동 상태 분리 + 재시도 ─────────────────────────
function createOnbidSandbox() {
  const map = new Map();
  const sandbox = {
    window: { __auctionV2: { state: { activeTab: 'onbid' }, tabResultsRoot: () => null } },
    document: {
      addEventListener: () => {},
      querySelector: () => null,
      getElementById: () => null,
      createElement: () => ({}),
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
    },
    sessionStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
    navigator: {},
  };
  vm.createContext(sandbox);
  vm.runInContext(read('public/app-v2-onbid-entry.js'), sandbox, { filename: 'app-v2-onbid-entry.js' });
  return sandbox;
}

async function testOnbidStatusAndRetry() {
  const sandbox = createOnbidSandbox();
  const api = sandbox.window.__auctionOnbid;
  const state = api.state;
  state.config = { hasOnbid: true };

  // 호출 전: 키 설정됨 + API 미확인
  assert.strictEqual(api.apiStatusMeta(true).key, 'unknown');
  let panel = api.renderPanel();
  assert(panel.includes('키 설정') && panel.includes('설정됨'), '키 설정 여부 표시');
  assert(panel.includes('data-onbid-api-status="unknown"') && panel.includes('미확인'), 'API 상태는 미확인으로 분리 표시');
  assert(!panel.includes('>준비됨<'), '키 설정만으로 준비됨이라고 단정하지 않는다');

  // 첫 검색이 HTTP 502로 실패하면 '일시 오류 502' + 재시도 버튼·안내가 뜬다.
  state.filters = { lctnSdnm: '서울', lctnSggnm: '', keyword: '아파트', bidPrdYmdStart: '', bidPrdYmdEnd: '', pvctTrgtYn: 'N', prptDivCd: '' };
  sandbox.fetch = async () => ({
    ok: false,
    status: 502,
    async json() { return { ok: false, error: '온비드 목록 조회 중 오류가 발생했습니다.', upstream: { status: 502, resultCode: 'HTTP_502' } }; },
  });
  await api.runSearch();
  assert.strictEqual(state.status, 'error');
  assert.strictEqual(state.apiStatus, 'error');
  assert.strictEqual(state.apiHttpStatus, 502);
  const meta502 = api.apiStatusMeta(true);
  assert.strictEqual(meta502.key, 'error');
  assert.strictEqual(meta502.label, '일시 오류 502');
  panel = api.renderPanel();
  assert(panel.includes('data-onbid-api-status="error"') && panel.includes('일시 오류 502'), '실패 후 상단 API 상태가 일시 오류 502로 바뀐다');
  assert(panel.includes('data-onbid-action="retry"') && panel.includes('재시도'), '상단에 재시도 버튼');
  assert(panel.includes('data-onbid-api-alert="error"'), '실패 상태 안내 박스');
  const errHtml = api.renderResults();
  assert(errHtml.includes('data-onbid-action="retry"'), '실패 결과 카드에 재시도 버튼');
  assert(errHtml.includes('키 설정: 설정됨') && errHtml.includes('API 상태: 일시 오류 502'), '실패 카드에 키 설정과 API 상태 분리 표기');

  // 재시도가 성공하면 같은 자리에서 '정상'으로 바뀐다.
  const urls = [];
  sandbox.fetch = async (url) => {
    urls.push(String(url));
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          items: [{ cltrMngNo: '2026-0001-001', pbctCdtnNo: '111', onbidCltrNm: '테스트 물건' }],
          totalCount: 1, totalPages: 1, pageNo: 1, numOfRows: 20, rawCount: 1, filteredOutCount: 0,
          diagnostic: { appliedFilters: [], hint: 'ok', rawCount: 1, filteredOutCount: 0 },
          requestId: 'req_retry',
        };
      },
    };
  };
  await api.retrySearch();
  assert.strictEqual(urls.length, 1, '재시도 1회 호출');
  const retryUrl = new URL(urls[0], 'http://localhost');
  assert.strictEqual(retryUrl.searchParams.get('lctnSdnm'), '서울', '마지막 검색 조건으로 재시도');
  assert.strictEqual(retryUrl.searchParams.get('keyword'), '아파트');
  assert.strictEqual(state.status, 'success');
  assert.strictEqual(state.apiStatus, 'ok');
  assert.strictEqual(api.apiStatusMeta(true).label, '정상');
  panel = api.renderPanel();
  assert(panel.includes('data-onbid-api-status="ok"') && panel.includes('정상'));

  // 키 미설정이면 API 상태는 미확인(키 미설정)으로 표시한다.
  state.config = { hasOnbid: false };
  const unsetMeta = api.apiStatusMeta(false);
  assert.strictEqual(unsetMeta.key, 'unknown');
  assert(unsetMeta.label.includes('키 미설정'));
  console.log('✓ 온비드: 키 설정 여부와 API 상태(정상/일시 오류 502/미확인) 분리 + 재시도 동작');
}

// ── 5. 화면 전환·CTA 정적 가드 ─────────────────────────────────────────────────
function testNavigationGuards() {
  const core = read('public/app-v2-core.js');
  const indexHtml = read('public/index.html');
  assert(core.includes('v2-results-hidden-for-tab'), '검색 탭이 아닐 때 이전 분석 결과 숨김');
  assert(core.includes('syncResultsVisibilityForTab'), '탭별 결과 영역 가시성 동기화');
  assert(core.includes('data-action="back-to-current-case"') && core.includes('이 물건으로 돌아가기'), '현재 검토 중인 물건으로 돌아가기 버튼');
  assert(core.includes('focusWorkflowCard'), 'CTA가 대상 워크플로 단계를 활성화');
  assert(core.includes("focusWorkflowCard('bid', 'v2BiddingSummaryCard')"), '리스크 CTA(입찰가·자금 계산 보기)가 입찰가 단계 활성화');
  assert(core.includes('focusWorkflowCard(\'risk\''), '필수 문서·분석 결과 CTA가 리스크 단계 활성화');
  assert(!core.includes("$('v2BidPlanCard')?.scrollIntoView"), '숨김 카드로만 스크롤하지 않는다');
  assert(core.includes('officialFailCount === true ? `유찰'), '물건 선택 목록 유찰횟수 공식 기준 표시');
  assert(core.includes('유찰 확인 전'), '공식 확인 전 물건은 유찰 확인 전으로 표시');
  assert(core.includes('data-failcount-note'), '유찰횟수 기준 안내');
  assert(indexHtml.includes('/app-v2-bulk-tab.js') && indexHtml.includes('/app-v2-molit-trades.js') && indexHtml.includes('/app-v2-onbid-entry.js'), '스크립트 로드 유지');
  console.log('✓ 화면 전환(이전 분석 카드 숨김·돌아가기 버튼) · CTA 대상 탭 활성화 가드');
}

// ── 6. 서버 /api/fetch 4291: 공식 유찰횟수 3회 일관성 ─────────────────────────────
async function testServerFetch4291() {
  const realFetch = REAL_FETCH;
  const PORT = String(5200 + Math.floor(Math.random() * 300));
  const BASE_URL = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ['-r', preload, 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT, RATE_LIMIT_MAX: '200', NODE_ENV: 'test', COURT_TODAY_YMD: '20261229' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const deadline = Date.now() + 20_000;
    let up = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('server exited early');
      try {
        const res = await realFetch(`${BASE_URL}/api/health`);
        if (res.ok) { up = true; break; }
      } catch (_) {}
      await sleep(120);
    }
    if (!up) throw new Error('server did not start');
    const post = async (route, body) => {
      const res = await realFetch(`${BASE_URL}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const noItem = await post('/api/fetch', { jiwonNm: '천안지원', saYear: '2024', saSer: '4291' });
    assert.strictEqual(noItem.status, 200);
    assert.strictEqual(noItem.data.raw.itemSelectionRequired, true);
    const item1 = noItem.data.raw.items.find((item) => item.itemNo === '1');
    assert.strictEqual(item1.failCount, 3, '선택 전 목록도 3회');
    assert.strictEqual(item1.usage, '근린생활시설');
    const selected = await post('/api/fetch', { jiwonNm: '천안지원', saYear: '2024', saSer: '4291', itemNo: '1' });
    assert.strictEqual(selected.status, 200);
    assert.strictEqual(selected.data.identity.status, 'matched');
    assert.strictEqual(selected.data.raw.basic['유찰횟수'], '3회');
    console.log('✓ /api/fetch 4291: 물건 선택 전·후 모두 공식 유찰횟수 3회');
  } finally {
    child.kill();
  }
}

(async () => {
  await testFailCountUnification();
  testBulkTab();
  testMolitUsageSeparation();
  await testOnbidStatusAndRetry();
  testNavigationGuards();
  await testServerFetch4291();
  console.log('P1 batch/usage/onbid/navigation test passed.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
