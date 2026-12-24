const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-onbid-entry.js'), 'utf8');

function createSandbox() {
  const sandbox = {
    window: {
      __auctionV2: {
        state: { activeTab: 'onbid' },
        tabResultsRoot: () => null,
      },
    },
    document: {
      addEventListener: () => {},
      querySelector: () => null,
      getElementById: () => null,
      createElement: () => ({}),
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
    },
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
    navigator: {},
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: 'app-v2-onbid-entry.js' });
  return sandbox;
}

async function main() {
  const sandbox = createSandbox();
  const api = sandbox.window.__auctionOnbid;
  assert(api, 'window.__auctionOnbid test API should be exposed');
  const state = api.state;

  // 1) 상태 기본값
  assert.strictEqual(state.pageNo, 1);
  assert.strictEqual(state.numOfRows, 20, 'numOfRows 기본 20');
  assert.strictEqual(state.pvctTrgtYn, 'N');
  assert.strictEqual(state.prptDivCd, '');
  assert.strictEqual(state.filters.pvctTrgtYn, 'N');

  // 2) 정규화
  assert.strictEqual(api.normalizeNumOfRows('20'), 20);
  assert.strictEqual(api.normalizeNumOfRows('50'), 50);
  assert.strictEqual(api.normalizeNumOfRows('100'), 100);
  assert.strictEqual(api.normalizeNumOfRows('7'), 20, '허용되지 않은 건수는 기본 20');
  assert.strictEqual(api.normalizeNumOfRows(''), 20);
  assert.strictEqual(api.normalizePvctTrgt('all'), 'ALL');
  assert.strictEqual(api.normalizePvctTrgt('y'), 'Y');
  assert.strictEqual(api.normalizePvctTrgt('n'), 'N');
  assert.strictEqual(api.normalizePvctTrgt('nope'), 'N');
  assert.strictEqual(api.normalizePrptDiv('0007'), '0007');
  assert.strictEqual(api.normalizePrptDiv('0010'), '0010');
  assert.strictEqual(api.normalizePrptDiv('9999'), '', '화이트리스트 밖 코드는 전체로 처리');
  console.log('✓ 온비드 UI 상태 기본값과 필터·건수 정규화');

  // 3) 검색 파라미터: pageNo/numOfRows + 필터 전달
  const params = api.buildSearchParams(
    { lctnSdnm: '충청남도', keyword: '아파트', pvctTrgtYn: 'ALL', prptDivCd: '0007' },
    { pageNo: 2, numOfRows: 50 }
  );
  assert.strictEqual(params.get('pageNo'), '2');
  assert.strictEqual(params.get('numOfRows'), '50');
  assert.strictEqual(params.get('lctnSdnm'), '충청남도');
  assert.strictEqual(params.get('pvctTrgtYn'), 'ALL');
  assert.strictEqual(params.get('prptDivCd'), '0007');
  const defaultParams = api.buildSearchParams({}, {});
  assert.strictEqual(defaultParams.get('pageNo'), '1');
  assert.strictEqual(defaultParams.get('numOfRows'), '20', '기본 페이지 크기 20');
  const clampedParams = api.buildSearchParams({}, { pageNo: 5000, numOfRows: 999 });
  assert.strictEqual(clampedParams.get('pageNo'), '1000');
  assert.strictEqual(clampedParams.get('numOfRows'), '20');
  console.log('✓ buildSearchParams: pageNo·numOfRows·pvctTrgtYn·prptDivCd 전달');

  // 4) 검색 조건 폼: 재산유형/조회대상/조회건수 셀렉트와 옵션
  api.resetSearchState();
  state.config = { hasOnbid: true };
  const panelHtml = api.renderPanel();
  assert.ok(panelHtml.includes('data-onbid-field="prptDivCd"'), '재산유형 셀렉트');
  assert.ok(panelHtml.includes('data-onbid-field="pvctTrgtYn"'), '조회대상 셀렉트');
  assert.ok(panelHtml.includes('data-onbid-field="numOfRows"'), '조회건수 셀렉트');
  ['전체 재산유형', '압류재산', '국유재산', '공유재산', '금융권담보재산', '기타일반재산'].forEach((label) => {
    assert.ok(panelHtml.includes(label), `재산유형 옵션 ${label}`);
  });
  ['입찰가능 (수의계약 불가)', '수의계약 가능', '전체 (N+Y)'].forEach((label) => {
    assert.ok(panelHtml.includes(label), `조회대상 옵션 ${label}`);
  });
  ['20건씩', '50건씩', '100건씩'].forEach((label) => {
    assert.ok(panelHtml.includes(label), `조회건수 옵션 ${label}`);
  });
  assert.ok(panelHtml.includes('이전/다음 페이지로 이동합니다'), '페이지 이동 안내 문구');
  assert.ok(panelHtml.includes('페이지당 20건씩 조회하고'), '페이지당 건수 안내');
  console.log('✓ 검색 조건 폼에 재산유형·조회대상·조회건수 셀렉트 추가');

  // 5) 결과 상단/하단 페이지네이션과 버튼 상태
  state.status = 'success';
  state.items = [{ cltrMngNo: '2026-0001-001', pbctCdtnNo: '111', cltrNm: '테스트 물건' }];
  state.totalCount = 100;
  state.totalPages = 5;
  state.numOfRows = 20;
  state.pageNo = 2;
  state.rawCount = 1;
  state.filteredOutCount = 0;
  state.diagnostic = { appliedFilters: [], hint: 'ok', rawCount: 1, filteredOutCount: 0 };
  const midHtml = api.renderResults();
  assert.ok(midHtml.includes('총 100건 · 2 / 5 페이지'), '총 건수와 현재 페이지 표시');
  assert.ok(midHtml.includes('data-onbid-pagination="top"'), '결과 상단 페이지네이션');
  assert.ok(midHtml.includes('data-onbid-pagination="bottom"'), '결과 하단 페이지네이션');
  assert.ok(midHtml.includes('data-onbid-action="page" data-onbid-page="1"'), '이전 페이지 버튼');
  assert.ok(midHtml.includes('data-onbid-action="page" data-onbid-page="3"'), '다음 페이지 버튼');
  assert.ok(midHtml.includes('같은 소재지/물건이 몰릴 때는 시·도나 기간을 좁히거나 다음 페이지로 넘기세요'), '페이지네이션 안내 문구');
  assert.ok(!/data-onbid-page="1"[^>]*disabled/.test(midHtml), '2페이지에서는 이전 버튼 활성');
  assert.ok(!/data-onbid-page="3"[^>]*disabled/.test(midHtml), '2페이지에서는 다음 버튼 활성');

  state.pageNo = 1;
  const firstHtml = api.renderResults();
  assert.ok(/data-onbid-page="0"[^>]*disabled/.test(firstHtml), '첫 페이지에서는 이전 버튼 비활성');
  state.pageNo = 5;
  const lastHtml = api.renderResults();
  assert.ok(/data-onbid-page="6"[^>]*disabled/.test(lastHtml), '마지막 페이지에서는 다음 버튼 비활성');

  // 빈 페이지에서도 totalCount가 있으면 페이지네이션을 유지한다
  state.pageNo = 3;
  state.items = [];
  state.diagnostic = { appliedFilters: [], hint: '제외됨', rawCount: 20, filteredOutCount: 20 };
  const emptyHtml = api.renderResults();
  assert.ok(emptyHtml.includes('검색된 공매 물건이 없습니다.'), '빈 결과 안내');
  assert.ok(emptyHtml.includes('data-onbid-pagination="empty"'), '빈 페이지에서도 페이지네이션 유지');
  assert.ok(emptyHtml.includes('data-onbid-action="page" data-onbid-page="2"'), '빈 페이지에서 이전 페이지 버튼');
  assert.ok(emptyHtml.includes('업스트림 수신 20건 · 서버 재검증 제외 20건'), 'rawCount·filteredOutCount 안내');
  console.log('✓ 결과 상단/하단 페이지네이션·버튼 활성 상태·빈 페이지 처리');

  // 6) goToPage: 저장된 필터로 페이지 이동, 검색 버튼은 pageNo=1로 리셋
  state.config = { hasOnbid: true };
  state.filters = { lctnSdnm: '충청남도', lctnSggnm: '', keyword: '', bidPrdYmdStart: '', bidPrdYmdEnd: '', pvctTrgtYn: 'Y', prptDivCd: '0007' };
  state.pvctTrgtYn = 'Y';
  state.prptDivCd = '0007';
  state.numOfRows = 50;
  state.pageNo = 2;
  state.totalCount = 130;
  state.totalPages = 3;
  const urls = [];
  sandbox.fetch = async (url) => {
    urls.push(String(url));
    return {
      ok: true,
      json: async () => ({
        ok: true,
        items: [{ cltrMngNo: '2026-0001-001', pbctCdtnNo: '111' }],
        totalCount: 130,
        totalPages: 3,
        pageNo: Number(new URL(String(url), 'http://localhost').searchParams.get('pageNo')),
        numOfRows: 50,
        rawCount: 1,
        filteredOutCount: 0,
        diagnostic: { appliedFilters: ['지역:충청남도'], hint: 'ok', rawCount: 1, filteredOutCount: 0 },
        requestId: 'req_test',
      }),
    };
  };
  await api.goToPage(3);
  assert.strictEqual(urls.length, 1);
  const page3Url = new URL(urls[0], 'http://localhost');
  assert.strictEqual(page3Url.searchParams.get('pageNo'), '3');
  assert.strictEqual(page3Url.searchParams.get('numOfRows'), '50');
  assert.strictEqual(page3Url.searchParams.get('lctnSdnm'), '충청남도');
  assert.strictEqual(page3Url.searchParams.get('pvctTrgtYn'), 'Y');
  assert.strictEqual(page3Url.searchParams.get('prptDivCd'), '0007');
  assert.strictEqual(state.pageNo, 3);

  // 검색 버튼(옵션 없음): DOM 입력이 없으면 저장 상태 기준으로 읽고 pageNo=1로 리셋
  await api.runSearch();
  const searchUrl = new URL(urls[1], 'http://localhost');
  assert.strictEqual(searchUrl.searchParams.get('pageNo'), '1', '검색 시 pageNo=1로 리셋');
  assert.strictEqual(searchUrl.searchParams.get('numOfRows'), '50');
  assert.strictEqual(state.pageNo, 1);
  console.log('✓ goToPage는 저장된 필터로 페이지 이동, 검색 버튼은 pageNo=1 리셋');

  // 7) 범위 밖 페이지 이동은 경계로 제한
  state.pageNo = 3;
  await api.goToPage(99);
  assert.strictEqual(state.pageNo, 3, '마지막 페이지에서 다음 페이지로 이동하지 않는다');
  await api.goToPage(0);
  assert.strictEqual(state.pageNo, 1, '첫 페이지로 이동');
  console.log('✓ 페이지 이동 경계 처리');

  console.log('Onbid pagination UI test passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
