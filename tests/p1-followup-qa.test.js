// PR #56 추가 QA(12/29 20:10) 회귀 테스트
// P0 1 샘플3 미확인 추천 표현 숨김, P0 2 인수 가정 문구·산식 통일 + 입찰가 연동, P0 3 신뢰도 지표 분리,
// P1 5 샘플1 임차인 수 통일·상단 요약 물건번호, P1 6 429 완화(버킷 분리·Retry-After·설정 캐시·샘플 외부 호출 생략)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const analyzer = require('../src/analyzer');

function makeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}

function loadScript(source, sandbox, filename) {
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  // ── 공통: 샘플 스크립트 로드 ───────────────────────────────────────────
  const sampleSandbox = {
    window: {},
    document: { addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
    sessionStorage: makeStorage(),
    localStorage: makeStorage(),
    setTimeout: () => 0,
    setInterval: () => 0,
    console,
  };
  sampleSandbox.window = sampleSandbox;
  loadScript(read('public/app-v2-sample.js'), sampleSandbox, 'app-v2-sample.js');
  const sampleApi = sampleSandbox.__auctionSample;
  assert.ok(sampleApi?.buildSampleRaw && sampleApi?.sampleManual, '샘플 API 로드');

  // ── P1 5: 샘플 1번 임차인 수 통일 ──────────────────────────────────────
  const raw1 = sampleApi.buildSampleRaw('1');
  const raw2 = sampleApi.buildSampleRaw('2');
  const raw3 = sampleApi.buildSampleRaw('3');
  const tenantCount = (raw) => (raw.interested || []).filter((x) => x.type === '임차인').length;
  assert.strictEqual(tenantCount(raw1), 0, '샘플 1번 기본정보 임차인 0명');
  assert.strictEqual(tenantCount(raw2), 1, '샘플 2번 기본정보 임차인 1명');
  assert.strictEqual(tenantCount(raw3), 0, '샘플 3번 기본정보 임차인 0명');

  const report1 = analyzer.analyzeCase({ raw: raw1, manual: sampleApi.sampleManual('1') }, 'other');
  const report2Confirmed = analyzer.analyzeCase({ raw: raw2, manual: sampleApi.sampleManual('2') }, 'other');
  const report2Unconfirmed = analyzer.analyzeCase({
    raw: raw2,
    manual: { ...sampleApi.sampleManual('2'), confirmations: { officialDocs: false, tenants: true, specials: true } },
  }, 'other');
  const report3 = analyzer.analyzeCase({ raw: raw3, manual: sampleApi.sampleManual('3') }, 'other');
  assert.strictEqual(report1.tenants.length, tenantCount(raw1), '샘플 1번: 기본정보 임차인 수 = 권리분석 임차인 수 (0명)');
  assert.strictEqual(report2Confirmed.tenants.length, tenantCount(raw2), '샘플 2번: 기본정보·권리분석 모두 1명');
  assert.strictEqual(report3.confirmation.confirmed, false, '샘플 3번은 미확인 상태');
  assert.strictEqual(report1.confirmation.confirmed, true, '샘플 1번은 확인 완료');
  assert.strictEqual(report2Unconfirmed.confirmation.confirmed, false, '샘플 2번 공식서류 확인 해제 → 미확인');
  assert.strictEqual(report2Unconfirmed.inherited.total, report2Confirmed.inherited.total, '확인 체크 해제 후에도 인수 추정액 46,115,000원 유지');
  assert.strictEqual(report2Unconfirmed.inherited.total, 46_115_000, '샘플 2번 인수 추정액 = 46,115,000원');

  // 상단 요약 물건번호 소스 가드
  const workflowShell = read('public/app-v2-workflow-shell.js');
  assert.ok(workflowShell.includes('function itemNoSummary()'), '상단 요약 물건번호 헬퍼');
  assert.ok(workflowShell.includes("{ label: '물건번호', value: itemNoSummary() }"), '상단 요약에 물건번호 항목');
  assert.ok(workflowShell.includes('`#${selected}'), '선택 물건번호는 #N 형식으로 표시');
  console.log('✓ P1 5: 샘플 1번 임차인 수 통일(0명) + 상단 요약 물건번호(#N) 가드');

  // ── 입찰가 플랜 스크립트 로드(샌드박스) ────────────────────────────────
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
  const D = bidApi.FIELD_DEFAULTS;

  // ── P0 1: 샘플 3번(미확인) 추천 등급·표현 숨김, 가정 시뮬레이션은 유지 ──
  const plan3 = bidApi.computePlan({ ...D, plannedBid: '239400000', expectedSalePrice: '400000000' }, report3);
  assert.ok(plan3.afterTaxProfit > 0, '가정 시뮬레이션의 세후수익 계산 자체는 유지');
  assert.ok(Number.isFinite(plan3.roi), '수익률 수치 계산은 유지');
  assert.ok(plan3.maxBid && Number.isFinite(plan3.maxBid.amount), '최대 응찰가 숫자 계산은 유지');
  assert.strictEqual(plan3.profitGrade, null, '미확인 항목이 있으면 수익 등급(우수·양호 등) 없음');
  assert.strictEqual(plan3.maxBid.amount, 295_450_049, '샘플 3번 최대 응찰가 숫자(가정 시뮬레이션 · 보유이자 필요경비 불산입 반영)');
  assert.ok(plan3.message.includes('가정 시뮬레이션'), '가정 시뮬레이션 안내 유지');
  assert.ok(plan3.message.includes('추천 등급 아님'), '추천 등급 아님 명시');
  assert.ok(plan3.message.includes('인수금액을 0원으로 가정'), '인수 0원 가정 명시');
  const highlight3 = bidApi.roiHighlightOf(plan3, plan3.plan, report3);
  assert.strictEqual(highlight3.grade, null, '투자대비 예상수익률 강조에도 등급 없음');
  assert.ok(!/우수/.test(highlight3.note), '강조 문구에 우수 등급 없음');
  const confirmedPlan1 = bidApi.computePlan({ ...D, plannedBid: '200900000', expectedSalePrice: '350000000' }, report1);
  assert.ok(confirmedPlan1.profitGrade, '확인 완료(샘플 1번)는 수익 등급 표시 유지');
  const bidSource = read('public/app-v2-bid-plan.js');
  assert.ok(bidSource.includes('data-bid-plan="maxBidLabel"'), '최대 응찰가 라벨 동적 바인딩');
  assert.ok(bidSource.includes("'최대 응찰가(참고값 · 가정 시뮬레이션)'"), '미확인 시 진입 가능 라벨 숨김');
  assert.ok(bidSource.includes("'최대 응찰가(진입 가능)'"), '확인 완료 시에만 진입 가능 라벨');
  assert.ok(bidSource.includes('hideRecommendation: snapshot.inheritedUnconfirmed'), '시뮬레이터 목표 충족 태그 숨김');
  console.log('✓ P0 1: 샘플 3번 미확인 — 수익 등급(우수)·진입 가능 숨김, 가정 시뮬레이션 수치 유지');

  // ── P0 2: 샘플 2번 인수 가정 문구 ↔ 산식 통일 + 입찰가 연동 ────────────
  const minBid2 = 220_500_000;
  const plan2 = bidApi.computePlan({ ...D, plannedBid: String(minBid2), expectedSalePrice: '400000000' }, report2Unconfirmed);
  assert.strictEqual(plan2.inheritedTotal, 46_115_000, '계산에 쓰는 인수금액 = 46,115,000원');
  assert.strictEqual(plan2.totalBurden, plan2.totalAcquisitionCost + 46_115_000, '실질부담 = 입찰가+취득비용+인수 46,115,000');
  assert.strictEqual(plan2.capitalGainAcquisitionPrice, minBid2 + 46_115_000, '양도세 취득가액에도 인수 46,115,000 포함');
  assert.ok(plan2.message.includes('46,115,000원'), '문구가 실제 인수금액 값(46,115,000원)을 명시');
  assert.ok(!plan2.message.includes('0원으로 가정'), '미확인 문구와 실제 산식 불일치(인수 0원 가정) 제거');
  assert.strictEqual(plan2.inheritedUnconfirmed, true);
  const displayFix = read('public/app-v2-display-fix.js');
  assert.ok(displayFix.includes('function assumedInheritedPhrase(inheritedTotal)'), '자금·범위 카드도 실제 인수금액 문구 사용');
  assert.ok(displayFix.includes('입력 기준 인수 추정액 ${money(total)}을(를) 가정'), '인수금액 > 0이면 입력 기준 인수 추정액 명시');
  assert.ok(displayFix.includes('fundingMessage(report, minTotal, upperTotal, inheritedTotal)'), '자금 카드 문구에 인수금액 전달');
  assert.ok(read('public/app-v2-bid-plan.js').includes('입력 기준 인수 추정액 ${won(total)}'), '입찰가 카드 경고 문구도 실제 인수금액 표시');

  // 입찰가 연동: 입찰 예정가가 오르면 배당이 늘어 미배당 인수금액이 줄어든다
  const bids = [minBid2, 240_000_000, 260_000_000, 280_000_000, 300_000_000];
  const inheritedByBid = bids.map((bid) => bidApi.recomputeAllocationAtBid(report2Unconfirmed, bid).inherited.total);
  assert.strictEqual(inheritedByBid[0], report2Unconfirmed.inherited.total, '최저가 기준 재계산 = 권리분석 인수 추정액');
  for (let i = 1; i < inheritedByBid.length; i += 1) {
    assert.ok(inheritedByBid[i] <= inheritedByBid[i - 1], `입찰가 상승 시 인수금액 비증가 (${bids[i - 1]}→${bids[i]})`);
  }
  assert.ok(inheritedByBid[inheritedByBid.length - 1] < inheritedByBid[0], '입찰가 상승 시 인수금액 감소');
  const allocAtMin = bidApi.recomputeAllocationAtBid(report2Unconfirmed, minBid2);
  const allocAt300 = bidApi.recomputeAllocationAtBid(report2Unconfirmed, 300_000_000);
  const tenantRowMin = allocAtMin.allocations.find((a) => a.label.includes('임차인 우선변제'));
  const tenantRow300 = allocAt300.allocations.find((a) => a.label.includes('임차인 우선변제'));
  assert.ok(tenantRowMin && tenantRowMin.amount === 213_885_000, '최저가(220,500,000원) 배당에서 임차인 우선변제 213,885,000원 반영');
  assert.ok(tenantRowMin.amount < 260_000_000, '최저가에서는 임차인 보증금 전액 배당 못 함');
  assert.strictEqual(tenantRow300.amount, 260_000_000, '300,000,000원 입찰 시 임차인 우선변제 전액 배당');
  assert.strictEqual(allocAt300.inherited.total, 0, '300,000,000원 입찰 시 미배당 인수금액 0원');
  const planAt300 = bidApi.computePlan({ ...D, plannedBid: '300000000', expectedSalePrice: '400000000' }, report2Unconfirmed);
  assert.strictEqual(planAt300.inheritedTotal, 0, '입찰가 300,000,000원이면 인수금액 0원');
  assert.strictEqual(planAt300.totalBurden, planAt300.totalAcquisitionCost, '인수 0원이므로 실질부담 = 입찰가+취득비용');
  assert.ok(planAt300.inheritedBidPrice === 300_000_000, '재계산 기준 입찰가 기록');
  assert.ok(planAt300.allocationAtBid && planAt300.allocationAtBid.bidPrice === 300_000_000, '배당 시뮬레이션 기준금액 = 입찰 예정가');
  assert.ok(plan2.totalBurden > planAt300.inheritedTotal + minBid2, '입찰가가 바뀌면 배당·인수·실질부담이 함께 바뀐다');
  console.log('✓ P0 2: 인수 가정 문구 = 실제 산식(46,115,000원), 입찰가 변경 시 배당·인수금액 연동');

  // ── P0 3: 신뢰도 카드 — 분석 실행 완료 / 자료 검증 완료 분리 ───────────
  const confSandbox = {
    window: {},
    document: { getElementById: () => null, querySelectorAll: () => [], addEventListener: () => {} },
    sessionStorage: makeStorage(),
    localStorage: makeStorage(),
    setInterval: () => 1,
    console,
  };
  confSandbox.window = confSandbox;
  confSandbox.window.__auctionV2 = { state: { raw: sampleApi.buildSampleRaw('3'), report: report3 } };
  confSandbox.window.document = confSandbox.document;
  confSandbox.window.setInterval = () => 1;
  loadScript(read('public/app-v2-confidence.js'), confSandbox, 'app-v2-confidence.js');
  const qualitySnapshot = confSandbox.window.__auctionConfidence.qualitySnapshot;
  const q3 = qualitySnapshot();
  const checkByKey = (snapshot, key) => snapshot.checks.find((c) => c.key === key);
  assert.ok(checkByKey(q3, 'analysis') && checkByKey(q3, 'analysis').label === '분석 실행 완료' && checkByKey(q3, 'analysis').ok === true, '미확인 샘플3도 분석 실행 완료 = 완료');
  assert.ok(checkByKey(q3, 'verification') && checkByKey(q3, 'verification').label === '자료 검증 완료' && checkByKey(q3, 'verification').ok === false, '미확인 샘플3 자료 검증 완료 = 미완료');
  assert.strictEqual(checkByKey(q3, 'rights'), undefined, "미확인 상태에서 '권리분석 확인' 체크 없음");
  assert.notStrictEqual(q3.label, '높음', '자료 검증 미완료면 신뢰도 높음 금지');
  assert.ok(q3.message.includes('자료 검증'), '미검증 사유 메시지');
  assert.strictEqual(q3.verificationDone, false);
  assert.strictEqual(q3.verificationText, '미확인(미완료)');
  const confSource = read('public/app-v2-confidence.js');
  assert.ok(confSource.includes('분석 실행 완료') && confSource.includes('자료 검증 완료'), '신뢰도 카드 지표 분리 라벨');
  assert.ok(!confSource.includes("label: '권리분석'"), "'권리분석' 확인 지표 제거");

  confSandbox.window.__auctionV2.state.report = report1;
  confSandbox.window.__auctionV2.state.raw = raw1;
  confSandbox.sessionStorage.setItem('auction-note:v2:final-judgment', JSON.stringify({ decision: { label: '우선검토' } }));
  const q1 = qualitySnapshot();
  assert.strictEqual(checkByKey(q1, 'verification').ok, true, '확인 완료(샘플 1번)은 자료 검증 완료');
  assert.strictEqual(q1.verificationText, '완료');
  console.log('✓ P0 3: 신뢰도 카드 — 분석 실행 완료 / 자료 검증 완료 분리, 미확인 시 권리분석 확인 표기 제거');

  // ── P1 6: 클라이언트 설정 캐시·샘플 외부 호출 생략·429 안내 가드 ──────
  const core = read('public/app-v2-core.js');
  assert.ok(core.includes('CONFIG_CACHE_TTL_MS = 5 * 60 * 1000'), '설정 캐시 TTL 5분');
  assert.ok(core.includes("const CONFIG_CACHE_KEY = 'auction-note:v2:config-cache'"), '설정 세션 캐시 키');
  assert.ok(core.includes('function fetchConfigCached'), '설정 캐시 fetch');
  assert.ok(core.includes('function fetchCourtsCached'), '법원 목록 캐시 fetch');
  assert.ok(core.includes('window.__auctionHttp = {'), '공통 캐시·429 헬퍼 노출');
  assert.ok(core.includes('retryAfterSecondsFrom'), 'Retry-After 헤더 파싱');
  assert.ok(core.includes('약 ${sec}초 후 다시 시도해주세요'), '429 재시도 시간 안내 문구');
  assert.ok(read('public/app-v2-onbid-entry.js').includes('http.fetchConfig()'), '온비드 설정은 공통 캐시 사용');
  assert.ok(read('public/app-v2-service-status.js').includes('window.__auctionHttp.fetchConfig()'), '서비스 상태 설정도 공통 캐시 사용');
  assert.ok(read('public/app-v2-location.js').includes('http?.fetchConfig'), '지도 설정도 공통 캐시 사용');
  assert.ok(read('public/app-v2-bulk-tab.js').includes('http.fetchCourts()'), '일괄조회 법원 목록도 공통 캐시 사용');

  const locationSource = read('public/app-v2-location.js');
  assert.ok(locationSource.includes('state.raw.sample === true'), '샘플 모드 위치 조회 생략 분기');
  assert.ok(locationSource.includes('function renderSampleNotice()'), '샘플 위치 안내 카드');
  const molitSource = read('public/app-v2-molit-trades.js');
  assert.ok(molitSource.includes('state.raw.sample === true'), '샘플 모드 실거래가 조회 생략 분기');
  assert.ok(molitSource.includes('renderSampleNotice()'), '샘플 실거래 안내 카드');
  const docAnalyze = read('public/app-v2-doc-analyze.js');
  assert.ok(docAnalyze.includes('function documentErrorMessage(res, data, fallback)'), '문서 분석 429 메시지 헬퍼');
  assert.ok(docAnalyze.includes('Retry-After'), '문서 분석 Retry-After 헤더 사용');
  assert.ok(docAnalyze.includes('약 ${sec}초 후 다시 시도해 주세요'), '문서 분석 재시도 시간 안내');

  // 서버: 버킷 분리 + Retry-After 실동작 확인
  const PORT = String(4800 + Math.floor(Math.random() * 150));
  const BASE = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT,
      RATE_LIMIT_MAX: '4',
      STATIC_RATE_LIMIT_MAX: '12',
      DOC_RATE_LIMIT_MAX: '2',
      DATE_RATE_LIMIT_MAX: '4',
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    let up = false;
    for (let i = 0; i < 80; i += 1) {
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) { up = true; break; }
      } catch (_) {}
      await sleep(150);
    }
    assert.ok(up, '서버 기동');

    // lookup 버킷: 잘못된 /api/fetch 요청 4회까지는 400(제한 내), 5번째부터 429 + Retry-After
    const fetchStatuses = [];
    let limited = null;
    for (let i = 0; i < 6; i += 1) {
      const res = await fetch(`${BASE}/api/fetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jiwonNm: '', saYear: '', saSer: '' }),
      });
      const data = await res.json().catch(() => ({}));
      fetchStatuses.push(res.status);
      if (res.status === 429) { limited = { res, data }; break; }
    }
    assert.deepStrictEqual(fetchStatuses.slice(0, 4), [400, 400, 400, 400], 'lookup 버킷 한도(4)까지는 정상 처리');
    assert.ok(limited, '한도 초과 시 429');
    assert.strictEqual(limited.data.reasonCode, 'RATE_LIMITED');
    assert.ok(Number(limited.data.retryAfterSeconds) > 0, 'retryAfterSeconds 제공');
    assert.ok(Number(limited.res.headers.get('retry-after')) > 0, 'Retry-After 헤더 제공');
    assert.ok(/약 \d+초 후 다시 시도/.test(limited.data.error), '재시도 가능 시간 안내 문구');
    assert.strictEqual(limited.data.bucket, 'lookup');

    // 같은 IP라도 /api/config(정적 버킷)와 /api/analyze/text(문서 버킷)는 따로 센다
    const configRes = await fetch(`${BASE}/api/config`);
    assert.strictEqual(configRes.status, 200, 'lookup 제한 중에도 /api/config는 정상');
    assert.strictEqual((await configRes.json()).ok, true);

    const docStatuses = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await fetch(`${BASE}/api/analyze/text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '짧음' }),
      });
      docStatuses.push(res.status);
      if (res.status === 429) break;
    }
    assert.deepStrictEqual(docStatuses.slice(0, 2), [400, 400], '문서 버킷 한도(2)까지 정상 검증 응답');
    assert.strictEqual(docStatuses[2], 429, '문서 버킷 초과 시 429 (lookup과 분리)');
    const configAfterDoc = await fetch(`${BASE}/api/config`);
    assert.strictEqual(configAfterDoc.status, 200, '문서 버킷 429 후에도 정적 버킷은 정상');
    console.log('✓ P1 6: 서버 rate limit 버킷 분리 + 429 Retry-After/재시도 시간 안내');
  } finally {
    child.kill('SIGTERM');
  }

  console.log('✓ P1 6: 클라이언트 설정 캐시·샘플 외부 호출 생략·429 안내 가드');
  console.log('P1 follow-up QA (P0 1~3, P1 4~6) test passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
