/**
 * 테스트 전용 preload: 대법원 경매정보 호출만 모의 응답으로 바꾼다.
 * (서버 코드에 테스트 훅을 넣지 않기 위해 -r 옵션으로만 사용)
 */
const originalFetch = global.fetch;

global.fetch = async (url, init) => {
  const target = String(url || '');
  if (target.startsWith('https://www.courtauction.go.kr')) {
    if (target.includes('/pgj/index.on')) {
      return new Response('<html><body>warmup</body></html>', {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': 'WMONID=test-warm-cookie; Path=/; HttpOnly',
        },
      });
    }
    return new Response(JSON.stringify({
      status: 200,
      message: '과도한 접속으로 인해 차단되었습니다.',
      errors: null,
      data: { ipcheck: false },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  return originalFetch(url, init);
};
