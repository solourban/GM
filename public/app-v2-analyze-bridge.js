(() => {
  const originalFetch = window.fetch.bind(window);
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function isAnalyzeRequest(input) {
    const url = typeof input === 'string' ? input : input?.url;
    if (!url) return false;
    try {
      return new URL(url, window.location.origin).pathname === '/api/analyze';
    } catch (_) {
      return String(url).includes('/api/analyze');
    }
  }

  function hasAnyValue(obj, keys) {
    return keys.some((key) => clean(obj?.[key]));
  }

  function safeArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function bridgeRequestBody(body) {
    if (!body || typeof body !== 'object' || !body.raw) return body;
    // 기존 분석 파이프라인 계약({ raw, manual, region })을 그대로 보존한다.
    // manual·region을 평탄화해 버리면 과거 설정일 기준표·수동 입력이 서버에 전달되지 않는다.
    return {
      raw: body.raw && typeof body.raw === 'object' ? body.raw : {},
      manual: body.manual && typeof body.manual === 'object' ? body.manual : {},
      region: clean(body.region) || 'other',
      __analyzeBridge: true,
    };
  }

  async function bridgeResponse(response) {
    const data = await response.clone().json().catch(() => null);
    if (!data || data.report || !data.result) return response;
    const headers = new Headers(response.headers);
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify({ ...data, report: data.result }), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  window.fetch = async function patchedFetch(input, init = {}) {
    if (!isAnalyzeRequest(input)) return originalFetch(input, init);

    let nextInit = init;
    try {
      const parsed = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (parsed?.raw) {
        nextInit = {
          ...init,
          body: JSON.stringify(bridgeRequestBody(parsed)),
        };
      }
    } catch (_) {
      nextInit = init;
    }

    const response = await originalFetch(input, nextInit);
    return bridgeResponse(response);
  };
})();
