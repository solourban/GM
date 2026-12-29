const assert = require('assert');
const crawler = require('../src/crawler');

const originalFetch = global.fetch;

function setCookieHeaders(list) {
  return {
    getSetCookie() { return list; },
    get(name) { return name.toLowerCase() === 'set-cookie' ? list.join(', ') : null; },
  };
}

function jsonResponse(payload, options = {}) {
  return {
    ok: options.ok !== false,
    status: options.status || 200,
    headers: setCookieHeaders(options.setCookies || []),
    async json() { return payload; },
    async text() { return options.text || JSON.stringify(payload); },
  };
}

function warmupResponse(cookie = 'WMONID=warm; Path=/') {
  return {
    ok: true,
    status: 200,
    headers: setCookieHeaders([cookie]),
    async text() { return '<html>warmup</html>'; },
  };
}

function samplePayload(overrides = {}) {
  return {
    status: '200',
    message: '조회되었습니다.',
    data: {
      ipcheck: true,
      dma_csBasInf: {
        userCsNo: '2025타경12345',
        csNo: '2025013012345',
        csNm: '부동산강제경매',
        cortOfcNm: '부산지방법원',
        cortAuctnJdbnNm: '경매2계',
        csRcptYmd: '20250130',
        clmAmt: 123000000,
        cortSptNm: '부산지방법원 동부지원',
      },
      dlt_rletCsDspslObjctLst: [
        {
          adongSdNm: '부산광역시',
          adongSggNm: '해운대구',
          adongEmdNm: '우동',
          rprsLtnoAddr: '123-4',
          bldNm: 'A빌딩',
          dspslObjctSeq: 1,
        },
        {
          adongSdNm: '부산광역시',
          adongSggNm: '해운대구',
          adongEmdNm: '우동',
          rprsLtnoAddr: '123-4',
          bldNm: 'A빌딩',
          bldDtlDts: '2층 202호',
          dspslObjctSeq: 2,
        },
      ],
      dlt_dspslGdsDspslObjctLst: [
        { dspslDxdyYmd: '20260101', dspslDxdyDnum: 1, fstPbancLwsDspslPrc: 100000000, aeeEvlAmt: 200000000, dspslGdsSeq: 1 },
        {
          dspslDxdyYmd: '20260201', dspslDxdyDnum: 3, prchDposRate: 10,
          fothPbancLwsDspslPrc: 64000000, thrdPbancLwsDspslPrc: 80000000, fstPbancLwsDspslPrc: 100000000,
          aeeEvlAmt: 200000000, dspslGdsSeq: 2,
        },
      ],
      dlt_dstrtDemnLstprdDts: [{ userLstprdYmd: '20250601', dstrtDemnLstprdYmd: '20250501' }],
      dlt_rletCsIntrpsLst: [
        { auctnIntrpsDvsNm: '임차인', intrpsNm: '홍길동', intrpsSeq: 1 },
        { auctnIntrpsDvsNm: '근저당권자', intrpsNm: 'OO은행', intrpsSeq: 2 },
      ],
      dlt_rletCsGdsDtsDxdyInf: [
        { dxdyYmd: '20260201', dxdyHm: '1000', dxdyPlcNm: '경매법정', auctnDxdyKndCd: '01', auctnDxdyRsltCd: '002', lwsDspslPrc: 64000000 },
      ],
      ...overrides,
    },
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
  await run('세션 만료(HTTP 401) 시 세션을 재발급하고 한 번만 다시 조회한다', async () => {
    const calls = [];
    let warmCount = 0;
    let searchCount = 0;
    global.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), headers: init.headers || {} });
      if (String(url).includes('/pgj/index.on')) {
        warmCount += 1;
        return warmupResponse(`WMONID=warm-${warmCount}; Path=/`);
      }
      if (String(url).includes('selectAuctnCsSrchRslt.on')) {
        searchCount += 1;
        if (searchCount === 1) return jsonResponse({ status: 401, message: '세션이 만료되었습니다.' }, { ok: false, status: 401 });
        return jsonResponse(samplePayload());
      }
      return jsonResponse({ status: 200, data: {} });
    };

    const result = await crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '부산지방법원 동부지원' });
    assert.strictEqual(result.status, 'ok');
    assert.strictEqual(warmCount, 2, '세션 재발급을 한 번 수행한다');
    assert.strictEqual(searchCount, 2, '사건 조회를 한 번만 재시도한다');
    const retriedCall = calls.filter((call) => call.url.includes('selectAuctnCsSrchRslt.on'))[1];
    assert.ok(String(retriedCall.headers.Cookie).includes('WMONID=warm-2'), '재발급된 쿠키로 다시 조회한다');
    assert.ok(result.debug.steps.some((step) => /세션 만료 의심/.test(step)));
  });

  await run('세션이 계속 만료되어도 두 번만 시도하고 업스트림 오류로 마무리한다', async () => {
    let searchCount = 0;
    global.fetch = async (url) => {
      if (String(url).includes('/pgj/index.on')) return warmupResponse();
      if (String(url).includes('selectAuctnCsSrchRslt.on')) {
        searchCount += 1;
        return jsonResponse({ status: 403, message: 'forbidden' }, { ok: false, status: 403 });
      }
      return jsonResponse({ status: 200, data: {} });
    };
    const result = await crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '서울중앙' });
    assert.strictEqual(result.status, 'error');
    assert.strictEqual(result.reasonCode, 'UPSTREAM_HTTP_ERROR');
    assert.strictEqual(searchCount, 2, '세션 만료 재시도는 최대 1회');
    assert.ok(result.fallback && result.fallback.mode === 'pdf_or_text');
  });

  await run('문자열 status와 최신 회차 최저가·기일내역 병합 등 응답을 방어적으로 파싱한다', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/pgj/index.on')) return warmupResponse();
      if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse(samplePayload());
      if (String(url).includes('selectCsDtlDxdyDts.on')) {
        return jsonResponse({
          status: 200,
          data: {
            dlt_rletCsGdsDtsDxdyInf: [
              { dxdyYmd: '20260201', dxdyHm: '1000', dxdyPlcNm: '경매법정', auctnDxdyKndCd: '01', auctnDxdyRsltCd: '002', lwsDspslPrc: 64000000 },
              { dxdyYmd: '20260101', dxdyHm: '1000', dxdyPlcNm: '경매법정', auctnDxdyKndCd: '01', auctnDxdyRsltCd: '001', lwsDspslPrc: 80000000 },
            ],
          },
        });
      }
      return jsonResponse({ status: 200, data: {} });
    };

    const result = await crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '부산지방법원 동부지원', itemNo: '2' });
    assert.strictEqual(result.status, 'ok');
    assert.strictEqual(result.selectedItemNo, '2');
    assert.strictEqual(result.itemCount, 2);
    assert.strictEqual(result.basic['물건번호'], '2');
    assert.strictEqual(result.basic['사건번호'], '2025타경12345');
    assert.match(result.basic['법원'], /부산지방법원/);
    assert.strictEqual(result.basic['감정평가액'], '200,000,000원');
    assert.strictEqual(result.basic['최저매각가격'], '64,000,000원', '선택한 물건(2번)의 최저매각가격을 사용한다');
    assert.strictEqual(result.basic['매각기일'], '2026.02.01');
    assert.strictEqual(result.basic['유찰횟수'], '3회');
    assert.strictEqual(result.basic['입찰보증금률'], '10%');
    assert.strictEqual(result.basic['배당요구종기'], '2025.06.01', 'userLstprdYmd를 우선 사용한다');
    assert.match(result.basic['소재지'], /부산광역시 해운대구 우동 123-4 A빌딩/);
    assert.strictEqual(result.tenants.length, 1);
    assert.strictEqual(result.tenants[0]['임차인'], '홍길동');
    assert.strictEqual(result.schedule.length, 2, '사건내역 기일과 기일 API 결과를 중복 없이 합친다');
    assert.deepStrictEqual(result.schedule.map((row) => row[0]).sort(), ['2026.01.01', '2026.02.01']);
    assert.match(result.elapsed, /^\d+ms$/);
  });

  await run('다물건 사건은 물건번호를 선택하기 전까지 임의 물건을 고르지 않는다', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/pgj/index.on')) return warmupResponse();
      if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse(samplePayload());
      return jsonResponse({ status: 200, data: {} });
    };
    const result = await crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '부산지방법원 동부지원' });
    assert.strictEqual(result.status, 'ok');
    assert.strictEqual(result.itemSelectionRequired, true);
    assert.strictEqual(result.itemCount, 2);
    assert.strictEqual(result.selectedItemNo, '');
    assert.strictEqual(result.basic['감정평가액'], undefined, '물건번호 미선택 시 물건 금액을 단정하지 않는다');
    assert.strictEqual(result.items.length, 2);
    assert.strictEqual(result.items[0].itemNo, '1');
    assert.strictEqual(result.items[0].appraisalAmount, 200000000);
    assert.strictEqual(result.items[1].failCount, 3);
  });

  await run('data가 없거나 필드가 깨진 응답도 예외 없이 사유 코드로 처리한다', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('/pgj/index.on')) return warmupResponse();
      if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse({ status: 200, data: null });
      return jsonResponse({ status: 200, data: {} });
    };
    const notFound = await crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '서울중앙' });
    assert.strictEqual(notFound.status, 'error');
    assert.strictEqual(notFound.reasonCode, 'CASE_NOT_FOUND_OR_EMPTY');

    crawler.resetSession();
    global.fetch = async (url) => {
      if (String(url).includes('/pgj/index.on')) return warmupResponse();
      if (String(url).includes('selectAuctnCsSrchRslt.on')) {
        return jsonResponse({
          status: 200,
          data: {
            dma_csBasInf: 'oops',
            dlt_dspslGdsDspslObjctLst: 'oops',
            dlt_rletCsIntrpsLst: [null, 'x', { auctnIntrpsDvsNm: '임차인', intrpsNm: '김철수' }],
          },
        });
      }
      return jsonResponse({ status: 200, data: {} });
    };
    const broken = await crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '서울중앙' });
    assert.strictEqual(broken.status, 'ok');
    assert.strictEqual(broken.tenants.length, 1);
    assert.strictEqual(broken.tenants[0]['임차인'], '김철수');
  });

  await run('동시 조회가 들어와도 세션 워밍업은 한 번만 요청한다', async () => {
    let warmCount = 0;
    global.fetch = async (url) => {
      if (String(url).includes('/pgj/index.on')) {
        warmCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return warmupResponse();
      }
      if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse(samplePayload());
      return jsonResponse({ status: 200, data: {} });
    };
    const [a, b] = await Promise.all([
      crawler.fetchCase({ saYear: '2025', saSer: '12345', jiwonNm: '서울중앙' }),
      crawler.fetchCase({ saYear: '2025', saSer: '12346', jiwonNm: '서울중앙' }),
    ]);
    assert.strictEqual(warmCount, 1);
    assert.strictEqual(a.status, 'ok');
    assert.strictEqual(b.status, 'ok');
  });

  await run('보안정책 문구만 있는 차단 응답도 ipcheck 차단으로 판정한다', async () => {
    assert.strictEqual(crawler.isIpBlockedPayload({ message: '보안정책에 의해 접근이 제한되었습니다.', data: {} }), true);
    assert.strictEqual(crawler.isIpBlockedPayload({ data: { ipcheck: 'N' } }), true);
  });

  if (process.exitCode) process.exit(process.exitCode);
})();
