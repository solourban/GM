const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PRELOAD = path.join(__dirname, 'fixtures', 'mock-onbid-detail-retry.js');
const PORT = String(4800 + Math.floor(Math.random() * 300));
const BASE_URL = `http://127.0.0.1:${PORT}`;
const REQUEST_LOG = path.join(os.tmpdir(), `onbid-detail-retry-${process.pid}-${Date.now()}.jsonl`);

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

function readRequests() {
  if (!fs.existsSync(REQUEST_LOG)) return [];
  return fs.readFileSync(REQUEST_LOG, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function clearRequests() {
  fs.writeFileSync(REQUEST_LOG, '');
}

async function getJson(route) {
  const res = await fetch(`${BASE_URL}${route}`);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  fs.writeFileSync(REQUEST_LOG, '');
  const child = spawn(process.execPath, ['-r', PRELOAD, 'src/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT,
      RATE_LIMIT_MAX: '500',
      DATE_RATE_LIMIT_MAX: '500',
      ONBID_API_KEY: 'test-onbid-key',
      ONBID_REQUEST_LOG: REQUEST_LOG,
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer(child);

    // 1) 첫 호출 일시 네트워크 오류 → 자동 1회 재시도로 성공
    clearRequests();
    const retried = await getJson('/api/onbid/detail?cltrNo=RETRY-ONE&pbctNo=401');
    assert.strictEqual(retried.status, 200, JSON.stringify(retried.data));
    assert.strictEqual(retried.data.ok, true);
    assert.strictEqual(retried.data.item.cltrMngNo, 'RETRY-ONE');
    assert.strictEqual(readRequests().length, 2, '일시 오류는 자동으로 1회 재시도한다');
    console.log('✓ 온비드 상세 일시 오류 시 자동 1회 재시도 성공');

    // 2) 두 번 모두 실패 → 재시도 1회 후 502와 안전한 오류 메시지
    clearRequests();
    const failed = await getJson('/api/onbid/detail?cltrNo=FAIL-TWICE&pbctNo=401');
    assert.strictEqual(failed.status, 502);
    assert.strictEqual(failed.data.ok, false);
    assert.match(failed.data.error, /온비드 상세 조회 중 오류/);
    assert.ok(failed.data.requestId, '요청 ID 포함');
    assert.strictEqual(readRequests().length, 2, '재시도는 최대 1회만 한다');
    console.log('✓ 온비드 상세 연속 실패 시 최대 1회 재시도 후 502');

    // 3) 결과코드 오류는 재시도하지 않는다
    clearRequests();
    const badCode = await getJson('/api/onbid/detail?cltrNo=BAD-CODE&pbctNo=401');
    assert.strictEqual(badCode.status, 502);
    assert.strictEqual(readRequests().length, 1, '결과코드 오류는 재시도하지 않는다');
    console.log('✓ 온비드 상세 결과코드 오류는 재시도 없이 즉시 502');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    if (fs.existsSync(REQUEST_LOG)) fs.unlinkSync(REQUEST_LOG);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
