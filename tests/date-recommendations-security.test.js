const assert = require('assert');
const crawler = require('../src/crawler');
const { findAuctionsByDate } = require('../src/dateRecommendations');

const originalFetch = global.fetch;

function setCookieHeaders(list) {
  return {
    getSetCookie() { return list; },
    get(name) { return name.toLowerCase() === 'set-cookie' ? list.join(', ') : null; },
  };
}

async function run(name, fn) {
  crawler.resetSession();
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(error);
    process.exitCode = 1;
  } finally {
    crawler.resetSession();
    global.fetch = originalFetch;
  }
}

(async () => {
  await run('기간 형식이 틀리거나 달력에 없는 날짜·역전된 기간은 외부 호출 없이 거절한다', async () => {
    let fetched = 0;
    global.fetch = async () => { fetched += 1; return new Response('{}', { status: 200 }); };

    const badStart = await findAuctionsByDate({ court: '서울중앙', start: '2026-1X-01', end: '2026-12-07' });
    assert.strictEqual(badStart.ok, false);
    assert.strictEqual(badStart.reasonCode, 'INVALID_DATE_RANGE');

    const impossible = await findAuctionsByDate({ court: '서울중앙', start: '2026-02-30', end: '2026-03-05' });
    assert.strictEqual(impossible.ok, false);
    assert.strictEqual(impossible.reasonCode, 'INVALID_DATE_RANGE');

    const reversed = await findAuctionsByDate({ court: '서울중앙', start: '2026-12-10', end: '2026-12-01' });
    assert.strictEqual(reversed.ok, false);
    assert.strictEqual(reversed.reasonCode, 'INVALID_DATE_RANGE');

    const unsupported = await findAuctionsByDate({ court: '없는법원', start: '2026-12-01', end: '2026-12-07' });
    assert.strictEqual(unsupported.ok, false);
    assert.strictEqual(unsupported.reasonCode, 'COURT_NOT_SUPPORTED');
    assert.strictEqual(fetched, 0, '입력 검증 실패 시 대법원 사이트를 호출하지 않는다');
  });

  await run('ipcheck=false 차단 응답은 빈 결과가 아니라 차단 상태와 폴백으로 반환한다', async () => {
    const calls = [];
    global.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), headers: init.headers || {} });
      if (String(url).includes('/pgj/index.on')) {
        return new Response('<html>warmup</html>', {
          status: 200,
          headers: { 'content-type': 'text/html', 'set-cookie': 'WMONID=warm-cookie; Path=/' },
        });
      }
      return new Response(JSON.stringify({
        status: 200,
        message: '과도한 접속으로 인해 차단되었습니다.',
        data: { ipcheck: false },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const result = await findAuctionsByDate({ court: '서울중앙', start: '2026-12-01', end: '2026-12-07' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.blocked, true);
    assert.strictEqual(result.reasonCode, 'IPCHECK_FALSE');
    assert.strictEqual(result.fallback.mode, 'pdf_or_text');
    assert.strictEqual(result.items.length, 0);
    assert.strictEqual(result.debug.attempts.length, 1, '차단 시 반복 재시도하지 않는다');
    assert.strictEqual(calls.length, 2, '세션 워밍업 1회 + 목록 조회 1회');
    assert.ok(String(calls[1].headers.Cookie || '').includes('WMONID=warm-cookie'), '목록 조회에도 세션 쿠키를 전달한다');
  });

  await run('지원 법원이 아니면 차단·빈 결과와 구분되는 사유 코드를 남긴다', async () => {
    const result = await findAuctionsByDate({ court: '없는법원' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reasonCode, 'COURT_NOT_SUPPORTED');
  });

  if (process.exitCode) process.exit(process.exitCode);
})();
