/**
 * 테스트 전용 preload: 온비드 상세 OpenAPI 호출(getRlstDtlInf2)만 모의 응답으로 바꾼다.
 * (서버 코드에 테스트 훅을 넣지 않기 위해 -r 옵션으로만 사용)
 *
 * - ONBID_REQUEST_LOG 환경변수가 있으면 요청 파라미터를 JSONL로 기록한다.
 * - cltrMngNo 값으로 시나리오를 고른다:
 *   RETRY-ONE  : 첫 호출은 네트워크 오류, 두 번째 호출은 성공 (자동 재시도 확인)
 *   FAIL-TWICE : 두 번 모두 네트워크 오류 (재시도 후 502 확인)
 *   BAD-CODE   : 결과코드 99 오류 (재시도하지 않고 즉시 502 확인)
 */
const fs = require('fs');

const originalFetch = global.fetch;
const callCounts = new Map();

function logRequest(path, params) {
  const logPath = process.env.ONBID_REQUEST_LOG;
  if (!logPath) return;
  const safe = { ...params };
  delete safe.serviceKey;
  fs.appendFileSync(logPath, `${JSON.stringify({ path, params: safe })}\n`);
}

function okBody(item) {
  return {
    response: {
      header: { resultCode: '00', resultMsg: 'NORMAL_CODE' },
      body: { totalCount: '1', items: { item: [item] } },
    },
  };
}

function makeDetailItem(id) {
  return {
    cltrMngNo: id,
    pbctCdtnNo: '401',
    onbidCltrno: '1000401',
    onbidPbancNo: '2000401',
    pbctNo: '3000401',
    onbidCltrNm: '충청남도 천안시 서북구 신부동 100-1 근린생활시설',
    prptDivCd: '0007',
    prptDivNm: '압류재산',
    pvctTrgtYn: 'N',
    lctnSdnm: '충청남도',
    lctnSggnm: '천안시',
    lctnEmdNm: '신부동',
    lowstBidPrcIndctCont: '12345000',
    apslAsesAvgAmt: '20000000',
    cltrBidBgngDt: '202601010900',
    cltrBidEndDt: '202601021800',
    pbctStatNm: '입찰진행중',
    orgNm: '천안시청',
    landSqms: '62.45',
    bldSqms: '94.11',
  };
}

function makeResponse(payload) {
  return {
    ok: true,
    status: 200,
    async text() { return JSON.stringify(payload); },
    async json() { return payload; },
  };
}

global.fetch = async (url, options) => {
  const text = String(url || '');
  if (text.includes('OnbidRlstDtlSrvc2/getRlstDtlInf2')) {
    let params = {};
    try {
      const parsed = new URL(text);
      params = Object.fromEntries(parsed.searchParams.entries());
      logRequest('detail', params);
      const id = String(parsed.searchParams.get('cltrMngNo') || '');
      const count = (callCounts.get(id) || 0) + 1;
      callCounts.set(id, count);
      if (id === 'RETRY-ONE') {
        if (count === 1) throw new TypeError('mock upstream network error');
        return makeResponse(okBody(makeDetailItem(id)));
      }
      if (id === 'FAIL-TWICE') {
        throw new TypeError('mock upstream network error');
      }
      if (id === 'BAD-CODE') {
        return makeResponse({ response: { header: { resultCode: '99', resultMsg: 'SERVICE ERROR' } } });
      }
      return makeResponse(okBody(makeDetailItem(id)));
    } catch (error) {
      if (error instanceof TypeError) throw error;
      throw error;
    }
  }
  return originalFetch(url, options);
};
