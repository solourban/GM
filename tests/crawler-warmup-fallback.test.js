const assert = require('assert');
const crawler = require('../src/crawler');

const originalFetch = global.fetch;

function setCookieHeaders(list) {
  return {
    getSetCookie() {
      return list;
    },
    get(name) {
      return name.toLowerCase() === 'set-cookie' ? list.join(', ') : null;
    },
  };
}

function jsonResponse(payload, options = {}) {
  return {
    ok: options.ok !== false,
    status: options.status || 200,
    headers: setCookieHeaders(options.setCookies || []),
    async json() {
      return payload;
    },
    async text() {
      return options.text || JSON.stringify(payload);
    },
  };
}

function sampleSearchPayload() {
  return {
    status: 200,
    message: '조회되었습니다.',
    data: {
      ipcheck: true,
      dma_csBasInf: {
        userCsNo: '2024타경110754',
        csNo: '20240130110754',
        csNm: '부동산강제경매',
        cortOfcNm: '서울중앙지방법원',
        cortAuctnJdbnNm: '경매8계',
        csRcptYmd: '20240529',
        csCmdcYmd: '20240530',
        clmAmt: 267163400,
        ultmtDvsCd: '000',
        jdbnTelno: '530-1818',
        execrCsTelno: '02-533-6852',
      },
      dlt_dspslGdsDspslObjctLst: [
        {
          lclDspslGdsLstUsgCd: '20000',
          mclDspslGdsLstUsgCd: '20106',
          userSt: '서울특별시 종로구 관철동',
          aeeEvlAmt: 242000000,
          fstPbancLwsDspslPrc: 8514000,
          dspslDxdyYmd: '20241029',
          prchDposRate: 10,
          dspslDxdyDnum: 2,
        },
      ],
      dlt_dstrtDemnLstprdDts: [{ dstrtDemnLstprdYmd: '20240820' }],
      dlt_rletCsIntrpsLst: [{ auctnIntrpsDvsNm: '임차인', intrpsNm: '김예슬', intrpsSeq: 1 }],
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
  await run('세션 워밍업 쿠키를 받아 사건 API 호출에 Cookie 헤더로 전달한다', async () => {
    const calls = [];
    global.fetch = async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', headers: init.headers || {} });
      if (calls.length === 1) {
        return {
          ok: true,
          status: 200,
          headers: setCookieHeaders([
            'WMONID=warm-123; Expires=Tue, 21-Dec-2027 15:44:22 GMT; Path=/',
            'SID=; path=/; HttpOnly',
            'cortAuctnLgnMbr=; path=/',
            'JSESSIONID=session-xyz!644694067; path=/; SameSite=LAX; secure; HttpOnly',
          ]),
          async text() {
            return '<html>warmup</html>';
          },
        };
      }
      if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse(sampleSearchPayload(), { setCookies: ['wcCookieV2=keep; path=/'] });
      if (String(url).includes('selectCsDtlDxdyDts.on')) return jsonResponse({ status: 200, data: { dlt_rletCsGdsDtsDxdyInf: [] } });
      return jsonResponse({ status: 200, data: {} });
    };

    const result = await crawler.fetchCase({ saYear: '2024', saSer: '110754', jiwonNm: '서울중앙' });

    assert.strictEqual(result.status, 'ok');
    assert.strictEqual(result.reasonCode, '');
    assert.strictEqual(result.basic['사건번호'], '2024타경110754');
    assert.strictEqual(result.basic['감정평가액'], '242,000,000원');
    assert.strictEqual(result.basic['최저매각가격'], '8,514,000원');
    assert.strictEqual(result.basic['매각기일'], '2024.10.29');
    assert.strictEqual(result.basic['배당요구종기'], '2024.08.20');
    assert.strictEqual(result.tenants.length, 1);

    assert.strictEqual(calls.length, 4, 'warmup + search + schedule + delivery');
    assert.strictEqual(calls[0].method, 'GET');
    assert.strictEqual(calls[0].url, crawler.WARMUP_URL);
    assert.ok(!calls[0].headers.Cookie, 'warmup request itself has no cookie');

    const apiCall = calls[1];
    assert.ok(String(apiCall.url).includes('selectAuctnCsSrchRslt.on'));
    const cookie = apiCall.headers.Cookie || '';
    assert.ok(cookie.includes('WMONID=warm-123'), 'WMONID cookie forwarded');
    assert.ok(cookie.includes('JSESSIONID=session-xyz!644694067'), 'JSESSIONID cookie forwarded');
    assert.ok(!cookie.includes('SID='), 'empty cookie must be dropped');
    assert.ok(!cookie.includes('cortAuctnLgnMbr='), 'empty cookie must be dropped');

    const scheduleCookie = calls[2].headers.Cookie || '';
    assert.ok(scheduleCookie.includes('wcCookieV2=keep'), 'cookies set by API response are kept');
  });

  await run('ipcheck=false 차단 응답은 자동 재시도 없이 blocked 상태와 PDF·텍스트 폴백을 반환한다', async () => {
    const calls = [];
    global.fetch = async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', headers: init.headers || {} });
      if (calls.length === 1) {
        return {
          ok: true,
          status: 200,
          headers: setCookieHeaders(['WMONID=warm-123; Path=/', 'JSESSIONID=session-xyz; Path=/']),
          async text() {
            return '<html>warmup</html>';
          },
        };
      }
      return jsonResponse({
        status: 200,
        message: '과도한 접속으로 인해 차단되었습니다.',
        data: { ipcheck: false },
      });
    };

    const result = await crawler.fetchCase({ saYear: '2024', saSer: '110754', jiwonNm: '서울중앙' });

    assert.strictEqual(result.status, 'blocked');
    assert.strictEqual(result.reasonCode, 'IPCHECK_FALSE');
    assert.match(result.error, /차단/);
    assert.strictEqual(result.retryAfterSeconds, 3600);
    assert.ok(result.fallback, 'fallback payload is present');
    assert.strictEqual(result.fallback.recommended, true);
    assert.strictEqual(result.fallback.mode, 'pdf_or_text');
    assert.strictEqual(result.fallback.reasonCode, 'IPCHECK_FALSE');
    assert.ok(result.fallback.title.includes('차단'));
    assert.ok(result.fallback.message.includes('PDF'));
    assert.ok(result.fallback.message.includes('텍스트'));
    assert.deepStrictEqual(result.fallback.actions.map((action) => action.id), ['upload_pdf', 'paste_text']);
    assert.ok(result.diagnosis.hints.some((hint) => /ipcheck=false/.test(hint)));
    assert.strictEqual(calls.length, 2, 'block must stop after the first API call without retry');
    assert.strictEqual(result.schedule.length, 0);
    assert.strictEqual(result.rawApis.schedule, undefined);
  });

  await run('세션 워밍업이 실패해도 API 조회를 계속 시도한다', async () => {
    const calls = [];
    global.fetch = async (url) => {
      calls.push(url);
      if (calls.length === 1) throw new Error('warmup down');
      if (String(url).includes('selectAuctnCsSrchRslt.on')) return jsonResponse(sampleSearchPayload());
      return jsonResponse({ status: 200, data: {} });
    };

    const result = await crawler.fetchCase({ saYear: '2024', saSer: '110754', jiwonNm: '서울중앙' });
    assert.strictEqual(result.status, 'ok');
    assert.ok(calls.length >= 2);
  });

  await run('업스트림 HTTP 오류와 타임아웃은 명확한 사유 코드와 폴백을 반환한다', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('index.on')) {
        return {
          ok: true,
          status: 200,
          headers: setCookieHeaders(['WMONID=w; Path=/']),
          async text() {
            return '<html>warmup</html>';
          },
        };
      }
      return jsonResponse({}, { ok: false, status: 503, text: 'upstream error' });
    };

    const result = await crawler.fetchCase({ saYear: '2024', saSer: '110754', jiwonNm: '서울중앙' });
    assert.strictEqual(result.status, 'error');
    assert.strictEqual(result.reasonCode, 'UPSTREAM_HTTP_ERROR');
    assert.strictEqual(result.fallback.mode, 'pdf_or_text');
    assert.ok(result.error.length > 0);

    crawler.resetSession();
    global.fetch = async (url) => {
      if (String(url).includes('index.on')) {
        return {
          ok: true,
          status: 200,
          headers: setCookieHeaders(['WMONID=w; Path=/']),
          async text() {
            return '<html>warmup</html>';
          },
        };
      }
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    };

    const timeoutResult = await crawler.fetchCase({ saYear: '2024', saSer: '110754', jiwonNm: '서울중앙' });
    assert.strictEqual(timeoutResult.status, 'error');
    assert.strictEqual(timeoutResult.reasonCode, 'UPSTREAM_TIMEOUT');
    assert.strictEqual(timeoutResult.fallback.mode, 'pdf_or_text');
  });

  await run('isIpBlockedPayload는 ipcheck=false와 차단 메시지만 차단으로 판정한다', async () => {
    assert.strictEqual(crawler.isIpBlockedPayload({ data: { ipcheck: false } }), true);
    assert.strictEqual(crawler.isIpBlockedPayload({ data: { ipcheck: 'false' } }), true);
    assert.strictEqual(crawler.isIpBlockedPayload({ message: '과도한 접속으로 차단되었습니다.', data: {} }), true);
    assert.strictEqual(crawler.isIpBlockedPayload({ data: { ipcheck: true }, message: '조회되었습니다.' }), false);
    assert.strictEqual(crawler.isIpBlockedPayload(null), false);
  });

  if (process.exitCode) process.exit(process.exitCode);
})();
