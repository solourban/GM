const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PRELOAD = path.join(__dirname, 'fixtures', 'mock-court-block.js');
const PORT = String(4500 + Math.floor(Math.random() * 300));
const BASE_URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(child) {
  const deadline = Date.now() + 20_000;
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${output}`);
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch (_) {
      // 기동 대기
    }
    await sleep(150);
  }
  throw new Error(`server did not start: ${output}`);
}

async function postJson(route, body, headers = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

async function main() {
  const child = spawn(process.execPath, ['-r', PRELOAD, 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT, RATE_LIMIT_MAX: '25', DATE_RATE_LIMIT_MAX: '25', STATIC_RATE_LIMIT_MAX: '25', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer(child);

    // 1) 보안 헤더·요청 ID 위생
    const home = await fetch(`${BASE_URL}/`);
    assert.strictEqual(home.status, 200);
    assert.strictEqual(home.headers.get('x-powered-by'), null, 'Express 서명 헤더를 숨긴다');
    assert.strictEqual(home.headers.get('x-content-type-options'), 'nosniff');

    const hugeId = 'a'.repeat(250);
    const idRes = await fetch(`${BASE_URL}/api/courts`, { headers: { 'X-Request-Id': hugeId } });
    const safeId = idRes.headers.get('x-request-id');
    assert.notStrictEqual(safeId, hugeId);
    assert.match(safeId, /^req_/);

    const validId = 'client-id.v1:test';
    const echoRes = await fetch(`${BASE_URL}/api/courts`, { headers: { 'X-Request-Id': validId } });
    assert.strictEqual(echoRes.headers.get('x-request-id'), validId, '허용 문자·길이의 요청 ID는 유지');

    const health = await fetch(`${BASE_URL}/health`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual((await health.json()).ok, true, '헬스 체크 별칭 경로');
    console.log('✓ 보안 헤더·요청 ID 새니타이즈·헬스 체크 별칭');

    // 2) /api/fetch 입력 타입·범위 검증
    const badTypes = await postJson('/api/fetch', { jiwonNm: ['서울중앙'], saYear: { a: 1 }, saSer: [] });
    assert.strictEqual(badTypes.status, 400);
    assert.strictEqual(badTypes.data.ok, false);

    const oldYear = await postJson('/api/fetch', { jiwonNm: '서울중앙', saYear: '1800', saSer: '12345' });
    assert.strictEqual(oldYear.status, 400);

    const futureYear = await postJson('/api/fetch', { jiwonNm: '서울중앙', saYear: String(new Date().getFullYear() + 5), saSer: '12345' });
    assert.strictEqual(futureYear.status, 400);

    const longSerial = await postJson('/api/fetch', { jiwonNm: '서울중앙', saYear: '2025', saSer: '123456789012' });
    assert.strictEqual(longSerial.status, 400);

    const unsupportedCourt = await postJson('/api/fetch', { jiwonNm: '없는법원', saYear: '2025', saSer: '12345' });
    assert.strictEqual(unsupportedCourt.status, 400);
    assert.ok(unsupportedCourt.data.court, '지원 진단 정보를 함께 반환');

    const validFetch = await postJson('/api/fetch', { jiwonNm: '서울중앙', saYear: '2024', saSer: '110754' });
    assert.strictEqual(validFetch.status, 503, '유효 입력은 기존 크롤러 차단 응답 경로로 진행');
    assert.strictEqual(validFetch.data.reasonCode, 'IPCHECK_FALSE');
    console.log('✓ /api/fetch 입력 타입·연도·사건번호 검증과 차단 폴백 계약 유지');

    // 3) /api/analyze 입력 형식 검증 + 전체 지역명 매칭
    const rawArray = await postJson('/api/analyze', { raw: [], manual: {} });
    assert.strictEqual(rawArray.status, 400);

    const regionNumber = await postJson('/api/analyze', { raw: {}, manual: {}, region: 123 });
    assert.strictEqual(regionNumber.status, 400);

    const manualArray = await postJson('/api/analyze', { raw: {}, manual: [] });
    assert.strictEqual(manualArray.status, 400);

    const rightsObject = await postJson('/api/analyze', { raw: { rights: {} }, manual: {} });
    assert.strictEqual(rightsObject.status, 400);

    const analyzed = await postJson('/api/analyze', {
      raw: {
        basic: { 최저매각가격: '200000000', 감정평가액: '300000000' },
        rights: [{ date: '2023-05-01', type: '근저당권', holder: 'OO은행', amount: '100000000', _userMalso: true }],
        tenants: [],
      },
      manual: {},
      region: '부산광역시 해운대구',
    });
    assert.strictEqual(analyzed.status, 200);
    assert.strictEqual(analyzed.data.ok, true);
    assert.strictEqual(analyzed.data.result.smallTenantCriteria.region, 'metro', '전체 행정구역명도 서버에서 지역 키로 매칭');
    assert.strictEqual(analyzed.data.result.smallTenantCriteria.priorityLimit, 28_000_000);
    assert.deepStrictEqual(analyzed.data.report, analyzed.data.result, 'report alias 계약 유지');
    console.log('✓ /api/analyze 형식 검증과 지역 매칭·report alias');

    // 4) 텍스트·PDF 업로드 오류 계약
    const shortText = await postJson('/api/analyze/text', { text: '짧음' });
    assert.strictEqual(shortText.status, 400);
    assert.strictEqual(shortText.data.reasonCode, 'TEXT_TOO_SHORT');

    const wrongPdf = await fetch(`${BASE_URL}/api/analyze/pdf?filename=hello.txt`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'hello.txt' },
      body: 'hello',
    });
    assert.strictEqual(wrongPdf.status, 400);
    assert.strictEqual((await wrongPdf.json()).reasonCode, 'PDF_EMPTY');
    console.log('✓ 텍스트·PDF 업로드 오류 계약 유지');

    // 5) 매각기일 추천 입력 검증
    const invalidRange = await fetch(`${BASE_URL}/api/recommendations/by-date?court=${encodeURIComponent('서울중앙')}&start=abc&end=2026-12-07`);
    assert.strictEqual(invalidRange.status, 400);
    const invalidBody = await invalidRange.json();
    assert.strictEqual(invalidBody.reasonCode, 'INVALID_DATE_RANGE');
    assert.ok(!Object.prototype.hasOwnProperty.call(invalidBody, 'debug'), 'debug 필드 미노출');
    console.log('✓ 매각기일 추천 기간 검증 400 응답');

    // 6) X-Forwarded-For 왼쪽 값을 조작해도 요청 제한을 우회하지 못한다
    let rateLimited = false;
    let limitedAt = 0;
    for (let index = 0; index < 40; index += 1) {
      const res = await fetch(`${BASE_URL}/api/courts`, {
        headers: { 'X-Forwarded-For': `198.51.100.${index + 1}, 203.0.113.50` },
      });
      if (res.status === 429) {
        rateLimited = true;
        limitedAt = index;
        break;
      }
      assert.strictEqual(res.status, 200);
    }
    assert.strictEqual(rateLimited, true, '같은 프록시 뒤 클라이언트는 조작한 XFF와 무관하게 제한된다');
    assert.ok(limitedAt >= 5);

    const otherClient = await fetch(`${BASE_URL}/api/courts`, {
      headers: { 'X-Forwarded-For': '198.51.100.1, 203.0.113.51' },
    });
    assert.strictEqual(otherClient.status, 200, '프록시가 붙인 실제 클라이언트 주소가 다르면 별도로 센다');
    console.log('✓ 신뢰 프록시 1홉 기준 클라이언트 IP 요청 제한');

    const missing = await fetch(`${BASE_URL}/api/does-not-exist`);
    assert.strictEqual(missing.status, 404);
    assert.strictEqual((await missing.json()).ok, false);
    console.log('✓ 알 수 없는 API 경로 404 JSON');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
