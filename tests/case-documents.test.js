const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures', 'court-documents');
const doc = require(path.join(ROOT, 'src', 'courtDocuments.js'));

const detailFixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'detail.json'), 'utf8'));
const surveyFixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'survey.json'), 'utf8'));
const appraisalFixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'appraisal.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

const originalFetch = global.fetch;

function htmlResponse(html, cookies = []) {
  return {
    ok: true,
    status: 200,
    headers: {
      getSetCookie: () => cookies,
      get: (name) => (String(name).toLowerCase() === 'set-cookie' ? cookies.join(', ') : null),
    },
    async text() { return html; },
    async json() { return {}; },
  };
}

function jsonResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { getSetCookie: () => [], get: () => null },
    async text() { return JSON.stringify(payload); },
    async json() { return payload; },
  };
}

function installCourtMock(overrides = {}) {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    const target = String(url || '');
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const entry = { url: target, method: init.method || 'GET', headers: init.headers || {}, body, at: Date.now() };
    calls.push(entry);
    if (target.includes('/pgj/index.on')) {
      return htmlResponse('<html>warmup</html>', ['JSESSIONID=doc-session-1; Path=/; HttpOnly']);
    }
    if (overrides.blocked) {
      return jsonResponse({ status: 200, message: '과도한 접속으로 인해 차단되었습니다.', data: { ipcheck: false } });
    }
    if (target.includes('/pgj15B/selectAuctnCsSrchRslt.on')) return jsonResponse(overrides.detail || detailFixture);
    if (target.includes('/pgj15B/selectCurstExmndc.on')) return jsonResponse(overrides.survey || surveyFixture);
    if (target.includes('/pgj15B/selectAeeWevlInfo.on')) return jsonResponse(overrides.appraisal || appraisalFixture);
    throw new Error(`unexpected upstream url: ${target}`);
  };
  return calls;
}

async function run(name, fn) {
  doc.__test.resetState();
  doc.__test.setCallIntervalMs(0);
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(error);
    process.exitCode = 1;
  } finally {
    global.fetch = originalFetch;
  }
}

(async () => {
  await run('같은 세션에서 물건상세→현황조사서→감정평가서 순서로 호출하고 csPicLst·사진 base64를 버린다', async () => {
    assert.strictEqual(doc.CALL_INTERVAL_MS, 1500, 'default call interval should be 1.5s');
    const calls = installCourtMock();
    const result = await doc.fetchCaseDocuments({ court: '서울중앙', csNo: '2023타경104875', gdsSeq: '1' });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.court, '서울중앙지방법원');
    assert.strictEqual(result.courtCode, 'B000210');
    assert.strictEqual(result.cached, false);
    assert.deepStrictEqual(result.availability, { saleSpec: 'open', siteReport: 'open', appraisal: 'open' });

    assert.strictEqual(calls.length, 4, 'warmup + detail + survey + appraisal');
    assert(calls[0].url.includes('/pgj/index.on'), 'first call should warm up the session');
    assert(calls[1].url.includes('selectAuctnCsSrchRslt.on'));
    assert(calls[2].url.includes('selectCurstExmndc.on'));
    assert(calls[3].url.includes('selectAeeWevlInfo.on'));
    [1, 2, 3].forEach((index) => {
      assert(String(calls[index].headers.Cookie || '').includes('JSESSIONID=doc-session-1'), 'same session cookie should be reused');
    });
    assert.deepStrictEqual(calls[1].body, {
      dma_srchGdsDtlSrch: { csNo: '2023타경104875', cortOfcCd: 'B000210', dspslGdsSeq: '1', pgmId: 'PGJ151F01', srchInfo: {} },
    });
    assert.deepStrictEqual(calls[2].body, {
      dma_srchCurstExmn: { cortOfcCd: 'B000210', csNo: '2023타경104875', auctnInfOriginDvsCd: '2', ordTsCnt: '' },
    });
    assert.deepStrictEqual(calls[3].body, {
      dma_srchAeeWevl: { cortOfcCd: 'B000210', csNo: '2023타경104875', ordTsCnt: '1', pgmId: 'PGJ15BP03', srchInfo: {} },
    });

    const serialized = JSON.stringify(result);
    assert(!serialized.includes('csPicLst'), 'csPicLst should be stripped');
    assert(!serialized.includes('data:image/jpeg;base64'), 'photo base64 should never reach the client');

    const sale = result.saleSpec;
    assert.deepStrictEqual(sale.firstPriority, { date: '2023-05-22', type: '경매개시결정', manualType: '기타', raw: '2023.5.22.경매개시결정' });
    assert.strictEqual(sale.writtenDate, '2026-12-23');
    assert.strictEqual(sale.saleDate, '2027-01-07');
    assert.strictEqual(sale.appraisalAmount, 783360000);
    assert.strictEqual(sale.minPrice, 501350000);
    assert.strictEqual(sale.failCount, 2);
    assert.strictEqual(sale.dividendDeadline, '2023-08-03');
    assert.strictEqual(sale.nonExtinguishedRights, '');
    assert.strictEqual(sale.objects.length, 1);
    assert.strictEqual(sale.objects[0].area, '96㎡');
    assert.strictEqual(sale.objects[0].landCategory, '대');
    assert.strictEqual(sale.statusItems.length, 8);
    assert.strictEqual(sale.statusItems[0].label, '위치 및 주위환경');
    assert.strictEqual(sale.viewerUrl, doc.OFFICIAL_SEARCH_URL);

    const survey = result.siteReport;
    assert.strictEqual(survey.surveyDateTime, '2023년05월30일15시15분');
    assert.strictEqual(survey.receivedDate, '2023-06-11');
    assert.strictEqual(survey.sentDate, '2023-06-01');
    assert.strictEqual(survey.occupancy.length, 2);
    assert(survey.occupancy[0].possession.includes('점유자 미상'));
    assert.strictEqual(survey.occupancy[1].note, '건축물은 철거공사중임.');
    assert.strictEqual(survey.tenantCount, 0);

    const appraisal = result.appraisal;
    assert.strictEqual(appraisal.priceBaseDate, '2023-06-07');
    assert.strictEqual(appraisal.surveyDate, '2023-06-01');
    assert.strictEqual(appraisal.writtenDate, '2023-06-07');
    assert.strictEqual(appraisal.reportNo, 'sw23-052501');
    assert.strictEqual(appraisal.priceBaseMonthsElapsed, 43);
    assert.strictEqual(appraisal.priceBaseStale, true);
    assert.strictEqual(appraisal.viewerUrl, 'https://ca.kapanet.or.kr/view/000210/20230130104875/1/sw23-052501/20230607');
    assert.strictEqual(appraisal.statusItems.length, 8);
    assert.strictEqual(result.links.appraisalViewer, appraisal.viewerUrl);
    assert.strictEqual(result.links.saleSpecViewer, doc.OFFICIAL_SEARCH_URL);
  });

  await run('같은 사건 재요청은 TTL 캐시로 업스트림 호출 없이 응답한다', async () => {
    const calls = installCourtMock();
    const first = await doc.fetchCaseDocuments({ court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(first.cached, false);
    assert.strictEqual(calls.length, 4);
    const second = await doc.fetchCaseDocuments({ court: 'B000210', csNo: '2023타경104875', gdsSeq: '1' });
    assert.strictEqual(second.ok, true);
    assert.strictEqual(second.cached, true, 'second call should be served from cache');
    assert.strictEqual(calls.length, 4, 'cache hit must not call upstream');
  });

  await run('공개 전(orvParam 없음·현황조사 없음·감정평가 없음)은 not_yet으로 구분한다', async () => {
    const detail = clone(detailFixture);
    detail.data.dma_result.dspslGdsDxdyInfo.orvParam = '';
    detail.data.dma_result.dspslGdsDxdyInfo.dspslGdsSpcfcEcdocId = '';
    detail.data.dma_result.dspslGdsDxdyInfo.gdsSpcfcWrtYmd = null;
    installCourtMock({
      detail,
      survey: { status: 200, message: '조회된 자료가 없습니다.', data: {} },
      appraisal: { status: 200, message: '조회된 자료가 없습니다.', data: {} },
    });
    const result = await doc.fetchCaseDocuments({ court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(result.ok, true);
    assert.deepStrictEqual(result.availability, { saleSpec: 'not_yet', siteReport: 'not_yet', appraisal: 'not_yet' });
    assert.strictEqual(result.siteReport, null);
    assert.strictEqual(result.appraisal, null);
    assert.strictEqual(result.saleSpec.hasViewerParams, false);
  });

  await run('ipcheck=false 차단 시 503용 링크 폴백을 반환하고 추가 호출·쿨다운 중 재호출을 막는다', async () => {
    const calls = installCourtMock({ blocked: true });
    const result = await doc.fetchCaseDocuments({ court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.blocked, true);
    assert.strictEqual(result.reasonCode, 'IPCHECK_FALSE');
    assert(result.retryAfterSeconds > 0);
    assert(result.fallback && Array.isArray(result.fallback.links));
    assert(result.fallback.links[0].url.includes('courtauction.go.kr'));
    assert.strictEqual(calls.filter((call) => call.method === 'POST').length, 1, 'blocked response should stop remaining document calls');

    const again = await doc.fetchCaseDocuments({ court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(again.ok, false);
    assert.strictEqual(again.blocked, true);
    assert.strictEqual(calls.length, 2, 'cooldown should answer without a new upstream call (warmup + first POST only)');
  });

  await run('지원하지 않는 법원은 업스트림 호출 없이 COURT_NOT_SUPPORTED를 반환한다', async () => {
    const calls = installCourtMock();
    const result = await doc.fetchCaseDocuments({ court: '없는법원', csNo: '2023타경104875' });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reasonCode, 'COURT_NOT_SUPPORTED');
    assert.strictEqual(calls.length, 0);
  });

  await run('호출 간 실제 최소 간격(테스트 30ms)을 지킨다', async () => {
    doc.__test.setCallIntervalMs(30);
    const calls = installCourtMock();
    const result = await doc.fetchCaseDocuments({ court: '서울중앙', csNo: '2023타경104875' });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(calls.length, 4);
    for (let i = 1; i < calls.length; i += 1) {
      assert(calls[i].at - calls[i - 1].at >= 25, `calls ${i - 1}->${i} should be paced (got ${calls[i].at - calls[i - 1].at}ms)`);
    }
  });

  await run('최선순위 문자열·개월 수 파서 검증', async () => {
    assert.strictEqual(doc.parseFirstPriority(''), null);
    assert.deepStrictEqual(doc.parseFirstPriority('2020.05.01.근저당권'), { date: '2020-05-01', type: '근저당권', manualType: '근저당권', raw: '2020.05.01.근저당권' });
    assert.strictEqual(doc.parseFirstPriority('2019.3.4.가압류결정').manualType, '가압류');
    assert.strictEqual(doc.monthsBetween('2023-06-07', '2027-01-07'), 43);
    assert.strictEqual(doc.monthsBetween('2023-06-08', '2027-01-07'), 42);
    assert.strictEqual(doc.monthsBetween('', '2027-01-07'), null);
  });
})();
