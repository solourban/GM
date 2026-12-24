const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PRELOAD = path.join(__dirname, 'fixtures', 'mock-onbid-list.js');
const PORT = String(4800 + Math.floor(Math.random() * 300));
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DEFAULT_PRPT_DIV_CD = '0007,0010,0005,0004,0002,0003,0006,0008,0011,0013';
const REQUEST_LOG = path.join(os.tmpdir(), `onbid-requests-${process.pid}-${Date.now()}.jsonl`);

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
  if (fs.existsSync(REQUEST_LOG)) fs.writeFileSync(REQUEST_LOG, '');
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

    // 1) 기본값: pageNo=1, numOfRows=20, pvctTrgtYn=N, prptDivCd 기본(0013 포함)
    clearRequests();
    const base = await getJson('/api/onbid/items');
    assert.strictEqual(base.status, 200, JSON.stringify(base.data));
    assert.strictEqual(base.data.ok, true);
    assert.strictEqual(base.data.pageNo, 1);
    assert.strictEqual(base.data.numOfRows, 20);
    assert.strictEqual(base.data.count, 3);
    assert.strictEqual(base.data.totalCount, 3);
    assert.strictEqual(base.data.totalPages, 1);
    assert.strictEqual(base.data.rawCount, 3);
    assert.strictEqual(base.data.filteredOutCount, 0);
    assert.strictEqual(base.data.filters.pvctTrgtYn, 'N');
    assert.strictEqual(base.data.filters.prptDivCd, DEFAULT_PRPT_DIV_CD);
    assert.ok(base.data.filters.prptDivCd.includes('0013'), '기본 재산유형에 0013 파산재산 포함');
    let requests = readRequests();
    assert.strictEqual(requests.length, 1, '기본 조회는 업스트림 1회 호출');
    assert.strictEqual(requests[0].params.pageNo, '1');
    assert.strictEqual(requests[0].params.numOfRows, '20');
    assert.strictEqual(requests[0].params.pvctTrgtYn, 'N');
    assert.strictEqual(requests[0].params.prptDivCd, DEFAULT_PRPT_DIV_CD);
    assert.ok(!Object.prototype.hasOwnProperty.call(requests[0].params, 'serviceKey'), '로그에 serviceKey 미기록');
    console.log('✓ 온비드 목록 기본값: pageNo=1, numOfRows=20, pvctTrgtYn=N, 0013 포함 재산유형');

    // 2) numOfRows=50, pageNo=2 전달과 상한/하한
    clearRequests();
    const paged = await getJson('/api/onbid/items?pageNo=2&numOfRows=50');
    assert.strictEqual(paged.status, 200);
    assert.strictEqual(paged.data.pageNo, 2);
    assert.strictEqual(paged.data.numOfRows, 50);
    requests = readRequests();
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(requests[0].params.pageNo, '2');
    assert.strictEqual(requests[0].params.numOfRows, '50');

    clearRequests();
    const clamped = await getJson('/api/onbid/items?pageNo=9999&numOfRows=500');
    assert.strictEqual(clamped.status, 200);
    assert.strictEqual(clamped.data.pageNo, 1000, 'pageNo 상한 1000');
    assert.strictEqual(clamped.data.numOfRows, 100, 'numOfRows 상한 100');
    requests = readRequests();
    assert.strictEqual(requests[0].params.pageNo, '1000');
    assert.strictEqual(requests[0].params.numOfRows, '100');

    clearRequests();
    const fallback = await getJson('/api/onbid/items?pageNo=abc&numOfRows=0');
    assert.strictEqual(fallback.status, 200);
    assert.strictEqual(fallback.data.pageNo, 1);
    assert.strictEqual(fallback.data.numOfRows, 20);
    requests = readRequests();
    assert.strictEqual(requests[0].params.pageNo, '1');
    assert.strictEqual(requests[0].params.numOfRows, '20');
    console.log('✓ numOfRows=50 / pageNo=2 전달과 pageNo 1~1000·numOfRows 1~100 범위 보정');

    // 3) prptDivCd 화이트리스트와 중복 제거, 빈 값·ALL은 기본값
    clearRequests();
    const picked = await getJson('/api/onbid/items?prptDivCd=0007,0013,0007');
    assert.strictEqual(picked.status, 200);
    assert.strictEqual(picked.data.filters.prptDivCd, '0007,0013');
    requests = readRequests();
    assert.strictEqual(requests[0].params.prptDivCd, '0007,0013');

    clearRequests();
    const invalid = await getJson('/api/onbid/items?prptDivCd=0007,9999');
    assert.strictEqual(invalid.status, 400);
    assert.strictEqual(invalid.data.ok, false);
    assert.match(invalid.data.error, /재산유형/);
    assert.strictEqual(readRequests().length, 0, '허용되지 않은 코드는 업스트림으로 전달하지 않는다');

    clearRequests();
    const emptyCd = await getJson('/api/onbid/items?prptDivCd=');
    assert.strictEqual(emptyCd.status, 200);
    assert.strictEqual(emptyCd.data.filters.prptDivCd, DEFAULT_PRPT_DIV_CD);
    requests = readRequests();
    assert.strictEqual(requests[0].params.prptDivCd, DEFAULT_PRPT_DIV_CD);

    clearRequests();
    const allCd = await getJson('/api/onbid/items?prptDivCd=ALL');
    assert.strictEqual(allCd.status, 200);
    assert.strictEqual(allCd.data.filters.prptDivCd, DEFAULT_PRPT_DIV_CD);
    console.log('✓ prptDivCd 화이트리스트: 허용 코드만 통과, 중복 제거, 빈 값/ALL 기본값, 잘못된 코드 400');

    // 4) pvctTrgtYn=Y 단일 조회
    clearRequests();
    const yOnly = await getJson('/api/onbid/items?pvctTrgtYn=Y');
    assert.strictEqual(yOnly.status, 200);
    assert.strictEqual(yOnly.data.filters.pvctTrgtYn, 'Y');
    requests = readRequests();
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(requests[0].params.pvctTrgtYn, 'Y');
    console.log('✓ pvctTrgtYn=Y 업스트림 전달');

    // 5) pvctTrgtYn=ALL: N·Y 2회 조회 + cltrMngNo+pbctCdtnNo 중복 제거 + totalCount 합산
    clearRequests();
    const merged = await getJson('/api/onbid/items?pvctTrgtYn=ALL&query=merge');
    assert.strictEqual(merged.status, 200, JSON.stringify(merged.data));
    assert.strictEqual(merged.data.ok, true);
    assert.strictEqual(merged.data.count, 4, '중복 1건 제거 후 4건');
    assert.strictEqual(merged.data.rawCount, 4);
    assert.strictEqual(merged.data.totalCount, 42, 'N 30 + Y 12 합산');
    assert.strictEqual(merged.data.totalPages, 3, '42건 / 20건 = 3페이지');
    const mergedIds = merged.data.items.map((item) => `${item.cltrMngNo}::${item.pbctCdtnNo}`);
    assert.strictEqual(new Set(mergedIds).size, 4, '병합 결과에 중복 키가 없다');
    assert.deepStrictEqual(merged.data.diagnostic.mergedSources, ['N', 'Y']);
    assert.deepStrictEqual(merged.data.diagnostic.sourceTotalCounts, { N: 30, Y: 12 });
    assert.strictEqual(merged.data.diagnostic.partial, false);
    requests = readRequests();
    assert.strictEqual(requests.length, 2);
    assert.deepStrictEqual(requests.map((r) => r.params.pvctTrgtYn).sort(), ['N', 'Y']);
    assert.ok(requests.every((r) => r.params.numOfRows === '20' && r.params.pageNo === '1'));
    console.log('✓ pvctTrgtYn=ALL: N·Y 2회 조회 후 중복 제거 병합과 합산 totalCount');

    // 6) pvctTrgtYn=ALL 한쪽 소스 오류 시 성공 응답만 반환하고 partial 표기
    clearRequests();
    const partial = await getJson('/api/onbid/items?pvctTrgtYn=ALL&query=partial');
    assert.strictEqual(partial.status, 200, JSON.stringify(partial.data));
    assert.strictEqual(partial.data.ok, true);
    assert.strictEqual(partial.data.count, 2);
    assert.strictEqual(partial.data.totalCount, 10, '성공한 N 소스 totalCount만 합산');
    assert.strictEqual(partial.data.diagnostic.partial, true);
    assert.strictEqual(partial.data.diagnostic.upstreamErrors.length, 1);
    assert.strictEqual(partial.data.diagnostic.upstreamErrors[0].source, 'Y');
    assert.deepStrictEqual(partial.data.diagnostic.mergedSources, ['N']);
    assert.match(partial.data.diagnostic.hint, /일부 조회가 실패/);

    clearRequests();
    const allFail = await getJson('/api/onbid/items?pvctTrgtYn=ALL&query=allfail');
    assert.strictEqual(allFail.status, 502);
    assert.strictEqual(allFail.data.ok, false);
    assert.ok(allFail.data.upstream, '업스트림 진단 정보를 반환');
    console.log('✓ pvctTrgtYn=ALL 일부·전체 업스트림 오류 안전 처리');

    // 7) 서버 재검증으로 제외된 건수를 rawCount/filteredOutCount에 정직하게 표기
    clearRequests();
    const mixed = await getJson('/api/onbid/items?query=mixed&sido=' + encodeURIComponent('경기도'));
    assert.strictEqual(mixed.status, 200);
    assert.strictEqual(mixed.data.rawCount, 2, '업스트림 수신 2건');
    assert.strictEqual(mixed.data.count, 1, '서버 재검증 후 1건');
    assert.strictEqual(mixed.data.filteredOutCount, 1);
    assert.strictEqual(mixed.data.diagnostic.rawCount, 2);
    assert.strictEqual(mixed.data.diagnostic.filteredOutCount, 1);
    assert.match(mixed.data.diagnostic.hint, /2건 중 서버 재검증에서 1건을 제외/);
    console.log('✓ rawCount·filteredOutCount·diagnostic 정직 표기');

    // 8) 실제 온비드 응답 필드명(lowstBidPrcIndctCont·cltrBidBgngDt·lctnEmdNm·orgNm) 매핑과 2999 sentinel
    clearRequests();
    const fields = await getJson('/api/onbid/items?query=fields');
    assert.strictEqual(fields.status, 200);
    assert.strictEqual(fields.data.count, 2);
    const [first, second] = fields.data.items;
    assert.strictEqual(first.minBidPrc, '12345000', '최저입찰가 lowstBidPrcIndctCont 매핑');
    assert.strictEqual(first.pbctBegnDtm, '202612301400', '입찰시작 cltrBidBgngDt 매핑');
    assert.strictEqual(first.pbctClsDtm, '202612311600', '입찰종료 cltrBidEndDt 매핑');
    assert.strictEqual(first.lctnFullAddr, '충청남도 천안시 신부동', '시·도/시·군·구/읍면동 주소 조합');
    assert.strictEqual(first.lctnEmdNm, '신부동');
    assert.strictEqual(first.pbctOrgNm, '천안시청', '공고기관 orgNm 매핑');
    assert.strictEqual(first.statNm, '입찰진행중');
    assert.strictEqual(second.pbctBegnDtm, '', '2999 sentinel 날짜는 빈 값 처리');
    assert.strictEqual(second.pbctClsDtm, '');
    assert.strictEqual(second.lctnFullAddr, '충청남도 천안시');
    console.log('✓ 실응답 필드명 매핑(최저입찰가·입찰기간·읍면동 주소·공고기관)과 2999 일정미정 sentinel');

    // 9) 상세 응답 주소·최저입찰가·기간·공고기관 매핑과 시·도 정보가 없을 때 물건명 폴백
    clearRequests();
    const detail = await getJson('/api/onbid/detail?cltrNo=2026-0004-001&pbctNo=401');
    assert.strictEqual(detail.status, 200, JSON.stringify(detail.data));
    assert.strictEqual(detail.data.item.lctnFullAddr, '충청남도 천안시 신부동');
    assert.strictEqual(detail.data.item.minBidPrc, '12345000');
    assert.strictEqual(detail.data.item.pbctBegnDtm, '202601010900');
    assert.strictEqual(detail.data.item.pbctClsDtm, '202601021800');
    assert.strictEqual(detail.data.item.pbctOrgNm, '천안시청');
    assert.strictEqual(detail.data.item.area, '토지 62.45㎡ / 건물 94.11㎡');

    clearRequests();
    const detailNoSido = await getJson('/api/onbid/detail?cltrNo=2026-0004-NOSIDO&pbctNo=401');
    assert.strictEqual(detailNoSido.status, 200);
    assert.strictEqual(detailNoSido.data.item.lctnFullAddr, '충청남도 천안시 신부동 100-1 근린생활시설', '지역 정보가 없으면 물건명으로 폴백');
    console.log('✓ 상세 응답 매핑과 주소 폴백');

    console.log('Onbid pagination/filter behavior test passed.');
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
