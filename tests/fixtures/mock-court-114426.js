/* 대법원 경매정보 응답을 2024타경114426 실제 응답 축약본으로 대체하는 테스트 preload. */
const fixture = require('./court-2024-114426.json');
const dateListFixture = require('./court-date-list-cheonan-20261229.json');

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
