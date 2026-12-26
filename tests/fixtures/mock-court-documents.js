/**
 * 테스트 전용 preload: 대법원 경매정보 공고문 3종 호출을 fixture로 응답한다.
 * (서버 코드에 테스트 훅을 넣지 않기 위해 -r 옵션으로만 사용)
 */
const fs = require('fs');
const path = require('path');

const originalFetch = global.fetch;
const dir = path.join(__dirname, 'court-documents');
const detail = fs.readFileSync(path.join(dir, 'detail.json'), 'utf8');
const survey = fs.readFileSync(path.join(dir, 'survey.json'), 'utf8');
const appraisal = fs.readFileSync(path.join(dir, 'appraisal.json'), 'utf8');

global.fetch = async (url, init) => {
  const target = String(url || '');
  if (target.startsWith('https://www.courtauction.go.kr')) {
    if (target.includes('/pgj/index.on')) {
      return new Response('<html><body>warmup</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': 'JSESSIONID=doc-api-test; Path=/; HttpOnly',
        },
      });
    }
    if (target.includes('/pgj15B/selectAuctnCsSrchRslt.on')) {
      return new Response(detail, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
    if (target.includes('/pgj15B/selectCurstExmndc.on')) {
      return new Response(survey, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
    if (target.includes('/pgj15B/selectAeeWevlInfo.on')) {
      return new Response(appraisal, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
    return new Response(JSON.stringify({ status: 200, message: '조회된 자료가 없습니다.', data: {} }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  return originalFetch(url, init);
};
