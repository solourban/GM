const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const preload = path.join(__dirname, 'fixtures', 'mock-court-114426.js');
const identity = require('../src/itemIdentity');
const crawler = require('../src/crawler');
const dateRec = require('../src/dateRecommendations');
const dateFixture = require('./fixtures/court-date-list-cheonan-20261229.json');
const caseFixture = require('./fixtures/court-2024-114426.json');

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

// ── 1. 공용 물건 동일성·비율 규칙 ────────────────────────────────────
assert.strictEqual(identity.normalizeItemNo('01'), '1');
assert.strictEqual(identity.normalizeItemNo(12), '12');
assert.strictEqual(identity.normalizeItemNo('abc'), '');
assert.strictEqual(identity.normalizeItemNo('0'), '');
assert.strictEqual(identity.normalizeCaseNo('2024 타경 114426'), '2024타경114426');
assert.strictEqual(identity.minBidRatePct(287000000, 200900000), 70);
assert.strictEqual(identity.discountRatePct(287000000, 200900000), 30, '최저가율 70%면 할인율은 30%');
assert.strictEqual(identity.failCountFromOfficialField(1), 1, '대법원 flbdNcnt/yuchalCnt/dnum 1은 유찰 1회');
assert.strictEqual(identity.failCountFromOfficialField(6), 6);
assert.strictEqual(identity.failCountFromOfficialField(0), 0);

const matched = identity.verifyItemIdentity(
  { court: '천안지원', caseNo: '2024타경114426', itemNo: '1' },
  { court: '천안지원', caseNo: '2024타경114426', selectedItemNo: '1', itemCount: 59, itemSelectionRequired: false },
);
assert.strictEqual(matched.status, 'matched');
const mismatch = identity.verifyItemIdentity(
  { court: '천안지원', caseNo: '2024타경114426', itemNo: '1' },
  { court: '천안지원', caseNo: '2024타경114426', selectedItemNo: '9', itemCount: 59, itemSelectionRequired: false },
);
assert.strictEqual(mismatch.status, 'mismatch', '다른 물건번호면 불일치');
const unconfirmed = identity.verifyItemIdentity(
  { court: '천안지원', caseNo: '2024타경114426', itemNo: '' },
  { court: '천안지원', caseNo: '2024타경114426', selectedItemNo: '', itemCount: 59, itemSelectionRequired: true },
);
assert.strictEqual(unconfirmed.status, 'unconfirmed', '다물건 사건에서 물건번호 미선택은 미확인');
console.log('✓ 물건 동일성·최저가율/할인율·유찰횟수 규칙');

// ── 2. 2024타경114426 실제 응답 축약본: 크롤러 동작 ─────────────────────────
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
  if (String(url).includes('/pgj/index.on')) {
    return { ok: true, status: 200, headers: { getSetCookie: () => ['WMONID=warm; Path=/'] }, async text() { return '<html>warm</html>'; } };
  }
  if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse(caseFixture.searchResponse);
  return jsonResponse({ status: 200, data: {} });
};

(async () => {
  crawler.resetSession();
  const noItem = await crawler.fetchCase({ saYear: '2024', saSer: '114426', jiwonNm: '천안지원' });
  assert.strictEqual(noItem.status, 'ok');
  assert.strictEqual(noItem.itemCount, 59, '물건 59개');
  assert.strictEqual(noItem.itemSelectionRequired, true, '물건번호를 선택하기 전에는 금액을 단정하지 않는다');
  assert.strictEqual(noItem.selectedItemNo, '');
  assert.strictEqual(noItem.basic['감정평가액'], undefined);
  assert.strictEqual(noItem.items[0].itemNo, '1');
  assert.strictEqual(noItem.items[0].appraisalAmount, 287000000);
  assert.strictEqual(noItem.items[0].minPrice, 200900000);
  assert.strictEqual(noItem.items[0].failCount, 1);
  assert.strictEqual(noItem.items[0].buildingDetail, '101동 3층301호');
  assert.strictEqual(noItem.items[8].itemNo, '9');
  assert.strictEqual(noItem.items[8].appraisalAmount, 444000000);
  assert.strictEqual(noItem.items[8].minPrice, 310800000);
  assert.strictEqual(noItem.items[8].buildingDetail, '102동 2층205호');
  assert.ok(noItem.dataNotes && /권리 목록을 제공하지 않습니다/.test(noItem.dataNotes.rights), '권리 미확인 안내');
  assert.strictEqual(noItem.source.provider, '대법원 법원경매정보');
  assert.ok(noItem.fetchedAt && noItem.source.fetchedAt, '조회 시점 기록');

  crawler.resetSession();
  const item1 = await crawler.fetchCase({ saYear: '2024', saSer: '114426', jiwonNm: '천안지원', itemNo: '1' });
  assert.strictEqual(item1.selectedItemNo, '1');
  assert.strictEqual(item1.basic['물건번호'], '1');
  assert.strictEqual(item1.basic['감정평가액'], '287,000,000원');
  assert.strictEqual(item1.basic['최저매각가격'], '200,900,000원');
  assert.strictEqual(item1.basic['유찰횟수'], '1회', '공식 물건상세 flbdNcnt=1과 일치(기존 dnum-1=0 오류 수정)');
  assert.match(item1.basic['소재지'], /101동 3층301호/);
  assert.match(item1.basic['소재지'], /천안쌍용역코오롱하늘채/);

  crawler.resetSession();
  const item9 = await crawler.fetchCase({ saYear: '2024', saSer: '114426', jiwonNm: '천안지원', itemNo: '9' });
  assert.strictEqual(item9.basic['감정평가액'], '444,000,000원');
  assert.strictEqual(item9.basic['최저매각가격'], '310,800,000원');
  assert.match(item9.basic['소재지'], /102동 2층205호/);

  crawler.resetSession();
  const missing = await crawler.fetchCase({ saYear: '2024', saSer: '114426', jiwonNm: '천안지원', itemNo: '999' });
  assert.strictEqual(missing.itemNotFound, true);
  assert.strictEqual(missing.selectedItemNo, '');
  assert.strictEqual(missing.itemSelectionRequired, true);
  // 공식 물건상세(PGJ15B)의 flbdNcnt가 오면 사건내역 dnum보다 우선한다.
  global.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/pgj/index.on')) {
      return { ok: true, status: 200, headers: { getSetCookie: () => ['WMONID=warm; Path=/'] }, async text() { return '<html>warm</html>'; } };
    }
    if (target.includes('/pgj/pgj15B/selectAuctnCsSrchRslt.on')) {
      return jsonResponse({ status: 200, data: { dma_result: { dspslGdsDxdyInfo: { flbdNcnt: 133, aeeEvlAmt: 444000000, fstPbancLwsDspslPrc: 310800000 } } } });
    }
    if (target.includes('selectAuctnCsSrchRslt.on')) return jsonResponse(caseFixture.searchResponse);
    return jsonResponse({ status: 200, data: {} });
  };
  crawler.resetSession();
  const overridden = await crawler.fetchCase({ saYear: '2024', saSer: '114426', jiwonNm: '천안지원', itemNo: '9' });
  assert.strictEqual(overridden.basic['유찰횟수'], '133회', '공식 물건상세 flbdNcnt 우선');
  assert.strictEqual(overridden.basic['감정평가액'], '444,000,000원');
  assert.strictEqual(overridden.officialItemDetail.source, '대법원 물건상세(PGJ15B)');
  console.log('✓ 2024타경114426 다물건 분리·물건번호 선택·동일 물건 금액 일치·공식 물건상세 보정');

  // ── 3. 매각기일 목록: 물건번호 보존·유찰횟수·최저가율/할인율·사건당 상한 ──
  const extracted = dateRec.__test.extractItems({ json: dateFixture.listResponse }, '천안지원', 'B000283');
  assert.strictEqual(extracted.rawCount, 40);
  assert.strictEqual(extracted.items.length, 40, '물건번호가 다르면 같은 사건이라도 별개 후보');
  const targetRow = extracted.items.find((item) => item.caseNo === '2024타경114426' && item.itemNo === '1');
  assert(targetRow, '2024타경114426 1번 물건 추출');
  assert.strictEqual(targetRow.appraisal, 287000000);
  assert.strictEqual(targetRow.minBid, 200900000);
  assert.strictEqual(targetRow.failCount, 1, '목록 yuchalCnt 1 = 물건상세 flbdNcnt 1 = 유찰 1회');
  assert.strictEqual(targetRow.minBidRatePct, 70);
  assert.strictEqual(targetRow.discountRatePct, 30);
  assert.match(targetRow.address, /101동 3층301호/);
  const target9 = extracted.items.find((item) => item.caseNo === '2024타경114426' && item.itemNo === '9');
  assert.strictEqual(target9.appraisal, 444000000);
  assert.strictEqual(target9.minBid, 310800000);
  assert.strictEqual(dateRec.__test.canonicalDateItemKey(targetRow), 'B000283|2024타경114426|1');

  const filtered = dateRec.__test.applyFilters(extracted.items, { usage: 'all', maxBidRate: 1, limit: 20 });
  const perCase = {};
  filtered.forEach((item) => { perCase[item.caseNo] = (perCase[item.caseNo] || 0) + 1; });
  assert(Object.values(perCase).every((count) => count <= dateRec.MAX_ITEMS_PER_CASE), '사건당 물건 수 최대 3건');
  assert.strictEqual(filtered.length, 10, '114426(3) + 1780(3) + 5560(3) + 4291(1) = 10건');
  console.log('✓ 매각기일 목록 물건번호·유찰횟수·할인율 산식·사건당 상한');

  // ── 4. 서버 /api/fetch·/api/analyze 가드 ─────────────────────────────────
  const PORT = String(4800 + Math.floor(Math.random() * 300));
  const BASE_URL = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ['-r', preload, 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT, RATE_LIMIT_MAX: '200', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function waitForServer() {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('server exited early');
      try {
        const res = await realFetch(`${BASE_URL}/api/health`);
        if (res.ok) return;
      } catch (_) {}
      await sleep(120);
    }
    throw new Error('server did not start');
  }
  async function postJson(route, body) {
    const res = await realFetch(`${BASE_URL}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }

  try {
    await waitForServer();
    const noItemRes = await postJson('/api/fetch', { jiwonNm: '천안지원', saYear: '2024', saSer: '114426' });
    assert.strictEqual(noItemRes.status, 200);
    assert.strictEqual(noItemRes.data.raw.itemSelectionRequired, true);
    assert.strictEqual(noItemRes.data.identity.status, 'unconfirmed');
    assert.strictEqual(noItemRes.data.raw.itemCount, 59);

    const item1Res = await postJson('/api/fetch', { jiwonNm: '천안지원', saYear: '2024', saSer: '114426', itemNo: '1' });
    assert.strictEqual(item1Res.status, 200);
    assert.strictEqual(item1Res.data.identity.status, 'matched');
    assert.strictEqual(item1Res.data.raw.selectedItemNo, '1');
    assert.strictEqual(item1Res.data.raw.basic['감정평가액'], '287,000,000원');
    assert.strictEqual(item1Res.data.raw.basic['최저매각가격'], '200,900,000원');
    assert.strictEqual(item1Res.data.raw.basic['유찰횟수'], '1회');

    const badItem = await postJson('/api/fetch', { jiwonNm: '천안지원', saYear: '2024', saSer: '114426', itemNo: 'abc' });
    assert.strictEqual(badItem.status, 400, '물건번호 형식 검증');

    const missingItem = await postJson('/api/fetch', { jiwonNm: '천안지원', saYear: '2024', saSer: '114426', itemNo: '999' });
    assert.strictEqual(missingItem.status, 200);
    assert.strictEqual(missingItem.data.raw.itemNotFound, true);
    assert.strictEqual(missingItem.data.identity.status, 'mismatch');

    const manual = {
      malso: { date: '2023.05.02', type: '근저당권', holder: '샘플은행', amount: '180,000,000' },
      tenants: [],
      specials: [],
    };
    const blockedAnalyze = await postJson('/api/analyze', { raw: noItemRes.data.raw, manual, region: 'other' });
    assert.strictEqual(blockedAnalyze.status, 409, '물건번호 미선택 다물건은 분석 차단');
    assert.strictEqual(blockedAnalyze.data.reasonCode, 'ITEM_SELECTION_REQUIRED');

    const okAnalyze = await postJson('/api/analyze', { raw: item1Res.data.raw, manual, region: 'other' });
    assert.strictEqual(okAnalyze.status, 200);
    assert.strictEqual(okAnalyze.data.result.itemNo, '1');
    assert.strictEqual(okAnalyze.data.result.integrity.status, 'matched');
    assert.strictEqual(okAnalyze.data.result.integrity.rightsStatus, 'unconfirmed');
    console.log('✓ /api/fetch 물건번호 검증·/api/analyze 동일 물건 가드');
  } finally {
    child.kill();
  }

  // ── 5. 화면 연결 가드(문자열) ─────────────────────────────────────────
  const core = read('public/app-v2-core.js');
  const date = read('public/app-v2-date.js');
  const pick = read('public/app-v2-pick.js');
  const stack = read('public/app-v2-candidate-stack.js');
  const indexHtml = read('public/index.html');
  [
    'v2EntryGrid', '지역·조건으로 찾기', '사건번호로 검토하기', '샘플 물건 체험',
    'v2ItemPickerCard', 'data-action="pick-item"', 'v2ItemGuardBanner', 'itemGuardState',
    '출처', '조회 시점', '권리 자동조회',
  ].forEach((needle) => assert(core.includes(needle), `core should include ${needle}`));
  assert(indexHtml.includes('/app-v2-sample.js'), 'index should load sample module');
  assert(date.includes('candidateMinBidRate') && date.includes('candidateDiscountRate'), 'date should separate 최저가율/할인율');
  assert(date.includes('data-date-search-item') && date.includes('물건번호'), 'date should carry item number');
  assert(stack.includes('stackKey(caseNo, itemNo'), 'candidate stack keyed by item no');
  assert(pick.includes('신규 추천') && pick.includes('내 저장 후보 순위'), 'pick should split new recommendation vs saved ranking');
  assert(pick.includes('freshCandidates') && pick.includes('isRankedEntry'), 'pick should have fresh/saved split helpers');
  assert(pick.includes('물건번호 선택 필요'), 'pick should guard unselected multi-item ROI');
  console.log('✓ 화면 연결 가드(진입 경로·물건번호 선택·가드·PICK 분리·출처/시점)');

  console.log('Item integrity & trust verification passed.');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
