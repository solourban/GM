const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const activity = require(path.join(ROOT, 'src', 'molitActivity.js'));
const fixture = require(path.join(__dirname, 'fixtures', 'mock-molit-activity.js'));
const serverSource = fs.readFileSync(path.join(ROOT, 'src', 'server.js'), 'utf8');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── 1. 순수 계산 모듈 ───────────────────────────────────────────────
assert.strictEqual(activity.parseDealAmountWon('12,500'), 125_000_000, 'dealAmount 만원 문자열을 원으로 변환');
assert.strictEqual(activity.parseDealAmountWon(' 8,200'), 82_000_000);
assert.strictEqual(activity.parseDealAmountWon(''), 0);

assert.deepStrictEqual(
  activity.recentMonths('202611', 4),
  ['202608', '202609', '202610', '202611'],
  'recentMonths는 기준월 포함 과거 N개월을 오래된 순으로 반환'
);
assert.strictEqual(activity.recentMonths('202611', 12).length, 12);
assert.strictEqual(activity.recentMonths('bad', 12).length, 0);
assert.strictEqual(activity.defaultEndYmd(Date.parse('2026-12-27T01:00:00Z')), '202611', 'KST 기준 직전 완료월');

// 극단값 제외
const cleanTrades = [];
for (let i = 0; i < 40; i += 1) {
  cleanTrades.push({ tradeType: 'rh', dealAmount: String(6000 + (i % 10) * 200), area: String(30 + (i % 15)) });
}
const withExtremes = cleanTrades.concat([
  { tradeType: 'rh', dealAmount: '820', area: '12.5' },
  { tradeType: 'rh', dealAmount: '110,000', area: '118.0' },
]);
const trimmed = activity.summarizeActivity(withExtremes, { months: 12 });
assert.strictEqual(trimmed.totalRaw, 42);
assert(trimmed.excludedCount >= 2, '가격·면적 극단값은 제외되어야 한다');
assert(!trimmed.filteredPrices.includes(8_200_000), '820만원 극단 거래는 표본에서 제외');
assert(!trimmed.filteredPrices.includes(1_100_000_000), '11억 극단 거래는 표본에서 제외');
assert(!trimmed.filteredAreas.includes(118), '118㎡ 극단 면적은 표본에서 제외');
assert(trimmed.validCount > 20 && trimmed.validCount < 42, '과도한 제외 없이 표본 대부분 유지');

// 연환산 · 기준선 · 활발/보통/저조
const identical = (n) => Array.from({ length: n }, () => ({ tradeType: 'rh', dealAmount: '8000', area: '35' }));
const active = activity.summarizeActivity(identical(300), { months: 12 });
assert.strictEqual(active.annualizedCount, 300);
assert.strictEqual(active.annualizedThresholdMet, true, '연 300건은 기준 통과');
assert.strictEqual(active.level, 'active');
assert.strictEqual(active.levelLabel, '활발');
const moderate = activity.summarizeActivity(identical(150), { months: 12 });
assert.strictEqual(moderate.level, 'moderate');
assert.strictEqual(moderate.annualizedThresholdMet, false);
const low = activity.summarizeActivity(identical(149), { months: 12 });
assert.strictEqual(low.level, 'low');
assert.strictEqual(low.levelLabel, '저조');
const halfYear = activity.summarizeActivity(identical(150), { months: 6 });
assert.strictEqual(halfYear.annualizedCount, 300, '6개월 150건은 연환산 300건');
assert.strictEqual(halfYear.level, 'active');

// 중간값 · 최빈 구간
const middle = activity.summarizeActivity(cleanTrades, { months: 12 });
assert(middle.medianPriceWon > 0, '가격 중간값');
assert(middle.medianArea > 0, '면적 중간값');
assert.strictEqual(middle.priceMode.label, '1억 미만');
assert.strictEqual(middle.areaMode.label, '30~40㎡');
assert.strictEqual(middle.priceBins.length, activity.PRICE_BINS.length);
assert.strictEqual(middle.areaBins.length, activity.AREA_BINS.length);
assert.strictEqual(
  middle.priceBins.reduce((sum, bin) => sum + bin.count, 0),
  middle.validCount,
  '가격대 분포 합은 유효 표본 수와 같아야 한다'
);

// 종류별 요약
const byType = activity.summarizeByType(fixture.generateTrades(), { months: 12 });
assert.strictEqual(byType.rh.validCount, 324);
assert.strictEqual(byType.rh.totalRaw, 362);
assert.strictEqual(byType.rh.excludedCount, 38);
assert.strictEqual(byType.rh.annualizedCount, 324);
assert.strictEqual(byType.rh.level, 'active');
assert.strictEqual(byType.rh.priceMode.label, '1억 미만');
assert.strictEqual(byType.rh.areaMode.label, '30~40㎡');
assert.strictEqual(byType.apt.validCount, 65);
assert.strictEqual(byType.apt.level, 'low');
assert.strictEqual(byType.officetel.validCount, 20);
assert.strictEqual(byType.all.validCount, 362, '전체 요약은 종류별 합(324+65+20=409 아님 — 교차 이상치 제외)에서 다시 계산');

// 미스매치 판단
const far = activity.checkDemandMismatch(byType.rh, { priceWon: 300_000_000, area: 92, priceLabel: '감정가 3억원' });
assert.strictEqual(far.priceMismatch, true);
assert.strictEqual(far.areaMismatch, true);
assert(far.warnings.some((w) => w.includes('가격대 미스매치 주의')));
assert(far.warnings.some((w) => w.includes('전용면적 미스매치 주의')));
const near = activity.checkDemandMismatch(byType.rh, { priceWon: 72_000_000, area: 39, priceLabel: '감정가 7,200만원' });
assert.strictEqual(near.priceMismatch, false);
assert.strictEqual(near.areaMismatch, false);
assert.deepStrictEqual(near.warnings, []);

// ── 2. 서버 라우트 가드 ─────────────────────────────────────────────
assert(serverSource.includes("const molitActivity = require('./molitActivity')"), 'server should require molitActivity');
assert(serverSource.includes("app.get('/api/molit/activity', handleMolitActivity)"), 'activity route should be registered');
assert(serverSource.includes('MOLIT_ACTIVITY_CACHE_TTL_MS'), 'activity response cache should exist');
assert(serverSource.includes('numOfRows: MOLIT_ACTIVITY_ROWS_PER_CALL'), 'activity calls should raise rows per call');

// ── 3. 서버 통합(모의 upstream) ─────────────────────────────────────
async function waitForServer(child, baseUrl) {
  const deadline = Date.now() + 20_000;
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${output}`);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch (_) {
      // 기동 대기
    }
    await sleep(150);
  }
  throw new Error(`server did not start: ${output}`);
}

async function main() {
  const port = 4700 + Math.floor(Math.random() * 300);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'mock-molit-activity.js'), 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), RATE_LIMIT_MAX: '200', DATE_RATE_LIMIT_MAX: '200', MOLIT_API_KEY: 'test-key', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(child, baseUrl);

    const bad = await fetch(`${baseUrl}/api/molit/activity?lawdCd=1234`);
    assert.strictEqual(bad.status, 400, '잘못된 법정동코드는 400');
    const badMonths = await fetch(`${baseUrl}/api/molit/activity?lawdCd=11680&months=abc`);
    assert.strictEqual(badMonths.status, 400, '숫자가 아닌 months는 400');

    const res = await fetch(`${baseUrl}/api/molit/activity?lawdCd=11680&months=12&endYmd=${fixture.END_YMD}`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.ok, true);
    assert.strictEqual(data.lawdCd, '11680');
    assert.strictEqual(data.months, 12);
    assert.strictEqual(data.totalCalls, 36, '12개월 × 3유형 = 36회 호출');
    assert.strictEqual(data.failedCalls, 0);
    assert.strictEqual(data.cached, false);
    assert.strictEqual(data.summary.rh.validCount, 324);
    assert.strictEqual(data.summary.rh.level, 'active');
    assert.strictEqual(data.summary.rh.priceMode.label, '1억 미만');
    assert.strictEqual(data.summary.apt.validCount, 65);

    const again = await fetch(`${baseUrl}/api/molit/activity?lawdCd=11680&months=12&endYmd=${fixture.END_YMD}`);
    const cached = await again.json();
    assert.strictEqual(cached.cached, true, '같은 조건 재조회는 서버 캐시 사용');

    const onlyRh = await fetch(`${baseUrl}/api/molit/activity?lawdCd=11680&months=12&endYmd=${fixture.END_YMD}&tradeType=rh`);
    const rhData = await onlyRh.json();
    assert.strictEqual(rhData.totalCalls, 12, 'tradeType=rh는 12회만 호출');
    assert.strictEqual(rhData.summary.rh.validCount, 324);

    const small = await fetch(`${baseUrl}/api/molit/activity?lawdCd=11680&months=3&endYmd=${fixture.END_YMD}&tradeType=rh`);
    const smallData = await small.json();
    assert.strictEqual(smallData.months, 3);
    assert.strictEqual(smallData.monthList.length, 3);
    assert(smallData.summary.rh.annualizedCount > smallData.summary.rh.validCount, '3개월 표본은 연환산');
  } finally {
    child.kill('SIGKILL');
  }
  console.log('MOLIT activity summary + API guard passed.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
