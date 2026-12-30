/* 대법원 경매정보 응답을 2024타경114426·2024타경4291 실제 응답 축약본으로 대체하는 테스트 preload. */
const fixture = require('./court-2024-114426.json');
const fixture4291 = require('./court-2024-4291.json');
const dateListFixture = require('./court-date-list-cheonan-20261229.json');

function bodyOf(init) {
  try { return JSON.parse(String(init?.body || '{}')); } catch (_) { return {}; }
}

const originalFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target.includes('courtauction.go.kr')) {
    if (target.includes('/pgj/index.on')) {
      return {
        ok: true,
        status: 200,
        headers: { getSetCookie: () => ['WMONID=test-warm; Path=/'] },
        async text() { return '<html>warmup</html>'; },
        async json() { return {}; },
      };
    }
    if (target.includes('selectAuctnCsSrchRslt.on')) {
      const body = bodyOf(init);
      const csNo = body?.dma_srchCsDtlInf?.csNo || body?.dma_srchGdsDtlSrch?.csNo || '';
      if (String(csNo).includes('4291')) {
        if (body?.dma_srchGdsDtlSrch) {
          const gds = String(body.dma_srchGdsDtlSrch.dspslGdsSeq || '');
          const payload = gds === '1'
            ? fixture4291.detailResponse
            : { status: 200, data: {} };
          return {
            ok: true,
            status: 200,
            headers: { getSetCookie: () => [] },
            async json() { return payload; },
            async text() { return JSON.stringify(payload); },
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { getSetCookie: () => [] },
          async json() { return fixture4291.searchResponse; },
          async text() { return JSON.stringify(fixture4291.searchResponse); },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { getSetCookie: () => [] },
        async json() { return fixture.searchResponse; },
        async text() { return JSON.stringify(fixture.searchResponse); },
      };
    }
    if (target.includes('searchControllerMain.on')) {
      return {
        ok: true,
        status: 200,
        headers: { getSetCookie: () => [] },
        async json() { return dateListFixture.listResponse; },
        async text() { return JSON.stringify(dateListFixture.listResponse); },
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { getSetCookie: () => [] },
      async json() { return { status: 200, data: {} }; },
      async text() { return JSON.stringify({ status: 200, data: {} }); },
    };
  }
  return originalFetch(url, init);
};
