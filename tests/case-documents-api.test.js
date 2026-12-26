const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PRELOAD_DOCS = path.join(__dirname, 'fixtures', 'mock-court-documents.js');
const PRELOAD_BLOCK = path.join(__dirname, 'fixtures', 'mock-court-block.js');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

async function withServer(preload, port, fn) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['-r', preload, 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), RATE_LIMIT_MAX: '200', DATE_RATE_LIMIT_MAX: '200', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(child, baseUrl);
    await fn(baseUrl);
  } finally {
    child.kill('SIGKILL');
  }
}

async function postJson(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  const port = 4800 + Math.floor(Math.random() * 300);
  await withServer(PRELOAD_DOCS, port, async (baseUrl) => {
    const bad = await postJson(baseUrl, '/api/case-documents', { court: '서울중앙', csNo: '2023-104875' });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual(bad.data.reasonCode, 'INVALID_CASE_DOCUMENTS_INPUT');

    const missingCourt = await postJson(baseUrl, '/api/case-documents', { csNo: '2023타경104875' });
    assert.strictEqual(missingCourt.status, 400);

    const badSeq = await postJson(baseUrl, '/api/case-documents', { court: '서울중앙', csNo: '2023타경104875', gdsSeq: 'abc' });
    assert.strictEqual(badSeq.status, 400);

    const unsupported = await postJson(baseUrl, '/api/case-documents', { court: '없는법원', csNo: '2023타경104875' });
    assert.strictEqual(unsupported.status, 400);
    assert.strictEqual(unsupported.data.reasonCode, 'COURT_NOT_SUPPORTED');

    const ok = await postJson(baseUrl, '/api/case-documents', { court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.data.ok, true);
    assert.strictEqual(ok.data.courtCode, 'B000210');
    assert.deepStrictEqual(ok.data.availability, { saleSpec: 'open', siteReport: 'open', appraisal: 'open' });
    assert.strictEqual(ok.data.saleSpec.firstPriority.date, '2023-05-22');
    assert.strictEqual(ok.data.appraisal.viewerUrl, 'https://ca.kapanet.or.kr/view/000210/20230130104875/1/sw23-052501/20230607');
    assert(!JSON.stringify(ok.data).includes('csPicLst'), 'route response should be trimmed');
    assert(ok.data.requestId, 'requestId should be present');

    const cached = await postJson(baseUrl, '/api/case-documents', { court: 'B000210', csNo: '2023타경104875' });
    assert.strictEqual(cached.status, 200);
    assert.strictEqual(cached.data.cached, true);

    // 천안지원 공식 코드(B000283)가 요청 payload에 전달되는지 mock에서 court 코드를 확인할 수는 없지만
    // 입력 검증을 통과해 200을 받는지 확인한다(같은 fixture를 B000283 코드로 요청).
    const cheonan = await postJson(baseUrl, '/api/case-documents', { court: '천안지원', csNo: '2023타경104875' });
    assert.strictEqual(cheonan.status, 200);
    assert.strictEqual(cheonan.data.courtCode, 'B000283');
    assert.strictEqual(cheonan.data.court, '천안지원');
    console.log('✓ POST /api/case-documents 검증·정상 응답·캐시·법원 코드 해석');
  });

  const blockPort = port + 1;
  await withServer(PRELOAD_BLOCK, blockPort, async (baseUrl) => {
    const blocked = await postJson(baseUrl, '/api/case-documents', { court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(blocked.status, 503);
    assert.strictEqual(blocked.data.ok, false);
    assert.strictEqual(blocked.data.reasonCode, 'IPCHECK_FALSE');
    assert.strictEqual(blocked.data.blocked, true);
    assert(blocked.data.retryAfterSeconds > 0);
    assert(blocked.data.fallback && Array.isArray(blocked.data.fallback.links));
    assert(blocked.data.fallback.links[0].url.includes('courtauction.go.kr'));
    assert(blocked.data.links && blocked.data.links.officialSearch.includes('courtauction.go.kr'));
    console.log('✓ POST /api/case-documents ipcheck=false 차단 시 503 링크 폴백');
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
