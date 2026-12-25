/**
 * 테스트 전용 preload: 온비드 목록·상세 OpenAPI 호출만 실제 응답과 같은 모양의 모의 응답으로 바꾼다.
 * (서버 코드에 테스트 훅을 넣지 않기 위해 -r 옵션으로만 사용)
 *
 * - ONBID_REQUEST_LOG 환경변수가 있으면 serviceKey를 뺀 요청 파라미터를 JSONL로 기록한다.
 * - onbidCltrNm 키워드로 시나리오를 고른다: merge / partial / allfail / mixed / fields
 */
const fs = require('fs');

const originalFetch = global.fetch;

function logRequest(path, params) {
  const logPath = process.env.ONBID_REQUEST_LOG;
  if (!logPath) return;
  const safe = { ...params };
  delete safe.serviceKey;
  fs.appendFileSync(logPath, `${JSON.stringify({ path, params: safe })}\n`);
}

function makeItem(overrides = {}) {
  const id = overrides.cltrMngNo || '2026-0001-001';
  const tag = overrides.tag ? ` ${overrides.tag}` : '';
  return {
    cltrMngNo: id,
    pbctCdtnNo: overrides.pbctCdtnNo || '111',
    onbidCltrno: '1000001',
    onbidPbancNo: '2000001',
    pbctNo: '3000001',
    onbidCltrNm: overrides.onbidCltrNm || `경기도 평택시 장당동 483-6${tag} 201호 근린생활시설`,
    prptDivCd: '0007',
    prptDivNm: '압류재산',
    pvctTrgtYn: overrides.pvctTrgtYn || 'N',
    lctnSdnm: '경기도',
    lctnSggnm: '평택시',
    lctnEmdNm: '장당동',
    lowstBidPrcIndctCont: '10000000',
    apslAsesAvgAmt: '20000000',
    cltrBidBgngDt: '202601010900',
    cltrBidEndDt: '202601021800',
    pbctStatCd: '0001',
    pbctStatNm: '입찰준비중',
    dspsMthodNm: '매각',
    orgNm: '테스트공고기관',
    landSqms: '62.45',
    bldSqms: '94.11',
    usbdNft: '0',
    ...overrides,
  };
}

function okBody(items, totalCount) {
  return {
    response: {
      header: { resultCode: '00', resultMsg: 'NORMAL_CODE' },
      body: {
        totalCount: String(totalCount),
        items: { item: items },
      },
    },
  };
}

function errorBody(resultCode = '99', resultMsg = 'SERVICE ERROR') {
  return { response: { header: { resultCode, resultMsg } } };
}

function buildListResponse(params) {
  const keyword = String(params.onbidCltrNm || '');
  const flag = String(params.pvctTrgtYn || 'N');

  if (keyword.includes('allfail')) return errorBody('99', 'ALL SOURCES DOWN');

  if (keyword.includes('partial')) {
    if (flag === 'Y') return errorBody('99', 'Y SOURCE DOWN');
    return okBody([
      makeItem({ cltrMngNo: '2026-0002-001', pbctCdtnNo: '201', tag: 'partial' }),
      makeItem({ cltrMngNo: '2026-0002-002', pbctCdtnNo: '202', tag: 'partial' }),
    ], 10);
  }

  if (keyword.includes('merge')) {
    if (flag === 'Y') {
      return okBody([
        makeItem({ cltrMngNo: '2026-0001-001', pbctCdtnNo: '111', pvctTrgtYn: 'Y', tag: 'merge' }),
        makeItem({ cltrMngNo: '2026-0001-004', pbctCdtnNo: '444', pvctTrgtYn: 'Y', tag: 'merge' }),
      ], 12);
    }
    return okBody([
      makeItem({ cltrMngNo: '2026-0001-001', pbctCdtnNo: '111', tag: 'merge' }),
      makeItem({ cltrMngNo: '2026-0001-002', pbctCdtnNo: '222', tag: 'merge' }),
      makeItem({ cltrMngNo: '2026-0001-003', pbctCdtnNo: '333', tag: 'merge' }),
    ], 30);
  }

  if (keyword.includes('mixed')) {
    return okBody([
      makeItem({ cltrMngNo: '2026-0003-001', pbctCdtnNo: '301', tag: 'mixed' }),
      makeItem({
        cltrMngNo: '2026-0003-002',
        pbctCdtnNo: '302',
        tag: 'mixed',
        lctnSdnm: '서울특별시',
        lctnSggnm: '종로구',
        lctnEmdNm: '관철동',
        onbidCltrNm: '서울특별시 종로구 관철동 mixed 1-1 상가',
      }),
    ], 2);
  }

  if (keyword.includes('fields')) {
    return okBody([
      makeItem({
        cltrMngNo: '2026-0004-001',
        pbctCdtnNo: '401',
        onbidCltrNm: '충청남도 천안시 신부동 fields 100-1 근린생활시설',
        lctnSdnm: '충청남도',
        lctnSggnm: '천안시',
        lctnEmdNm: '신부동',
        lowstBidPrcIndctCont: '12345000',
        cltrBidBgngDt: '202612301400',
        cltrBidEndDt: '202612311600',
        pbctStatNm: '입찰진행중',
        orgNm: '천안시청',
      }),
      makeItem({
        cltrMngNo: '2026-0004-002',
        pbctCdtnNo: '402',
        onbidCltrNm: '충청남도 천안시 fields 일정미정 물건',
        lctnSdnm: '충청남도',
        lctnSggnm: '천안시',
        lctnEmdNm: '',
        cltrBidBgngDt: '299901021000',
        cltrBidEndDt: '299901021000',
        orgNm: '',
      }),
    ], 2);
  }

  return okBody([
    makeItem({ cltrMngNo: '2026-0000-001', pbctCdtnNo: '001' }),
    makeItem({ cltrMngNo: '2026-0000-002', pbctCdtnNo: '002' }),
    makeItem({ cltrMngNo: '2026-0000-003', pbctCdtnNo: '003' }),
  ], 3);
}

function buildDetailResponse(params) {
  const cltrNo = String(params.cltrMngNo || '');
  if (cltrNo.endsWith('NOSIDO')) {
    return okBody([
      {
        cltrMngNo: cltrNo,
        pbctCdtnNo: String(params.pbctCdtnNo || '111'),
        onbidCltrNm: '충청남도 천안시 신부동 100-1 근린생활시설',
        prptDivCd: '0007',
        prptDivNm: '압류재산',
        lowstBidPrcIndctCont: '12345000',
        apslAsesAvgAmt: '20000000',
        cltrBidBgngDt: '202601010900',
        cltrBidEndDt: '202601021800',
        landSqms: '62.45',
        bldSqms: '94.11',
        pbctStatCd: '0001',
        pbctStatNm: '0001',
        dspsMthodNm: '매각',
        orgNm: '천안시청',
      },
    ], 1);
  }
  return okBody([
    {
      cltrMngNo: cltrNo,
      pbctCdtnNo: String(params.pbctCdtnNo || '111'),
      onbidCltrNm: '충청남도 천안시 신부동 100-1 근린생활시설',
      prptDivCd: '0007',
      prptDivNm: '압류재산',
      lctnSdnm: '충청남도',
      lctnSggnm: '천안시',
      lctnEmdNm: '신부동',
      lowstBidPrcIndctCont: '12345000',
      apslAsesAvgAmt: '20000000',
      cltrBidBgngDt: '202601010900',
      cltrBidEndDt: '202601021800',
      landSqms: '62.45',
      bldSqms: '94.11',
      pbctStatCd: '0001',
      pbctStatNm: '0001',
      dspsMthodNm: '매각',
      orgNm: '천안시청',
    },
  ], 1);
}

global.fetch = async (url, init) => {
  const target = new URL(String(url || ''));
  if (target.hostname === 'apis.data.go.kr' && target.pathname.includes('/OnbidRlstListSrvc2/getRlstCltrList2')) {
    const params = Object.fromEntries(target.searchParams.entries());
    logRequest(target.pathname, params);
    return new Response(JSON.stringify(buildListResponse(params)), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  if (target.hostname === 'apis.data.go.kr' && target.pathname.includes('/OnbidRlstDtlSrvc2/getRlstDtlInf2')) {
    const params = Object.fromEntries(target.searchParams.entries());
    logRequest(target.pathname, params);
    return new Response(JSON.stringify(buildDetailResponse(params)), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  return originalFetch(url, init);
};
