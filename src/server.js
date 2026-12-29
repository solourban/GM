const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const packageJson = require('../package.json');
const molitActivity = require('./molitActivity');
const itemIdentity = require('./itemIdentity');

const app = express();
app.disable('x-powered-by');
// Railway가 TLS를 종료하는 단일 리버스 프록시 홉 뒤에서 동작한다.
// 조작 가능한 X-Forwarded-For 왼쪽 값이 아니라 프록시가 덧붙인 실제 클라이언트 주소를 신뢰한다.
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SERVICE_NAME = packageJson.name || 'auction-analyzer';
const SERVICE_VERSION = packageJson.version || 'unknown';
const startedAt = new Date();
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

if (allowedOrigins.length) {
  app.use(cors({
    origin(origin, cb) {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('허용되지 않은 출처입니다.'));
    },
  }));
}

function createRequestId() {
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function safeRequestId(value) {
  const candidate = Array.isArray(value) ? value[0] : value;
  const normalized = String(candidate || '').trim();
  return /^[A-Za-z0-9._:-]{1,100}$/.test(normalized) ? normalized : createRequestId();
}

function errorBody(req, message, extra = {}) {
  return {
    ok: false,
    error: message,
    requestId: req.requestId || null,
    ...extra,
  };
}

function logException(scope, req, error, extra = {}) {
  console.error(`[${scope}]`, {
    requestId: req.requestId || null,
    method: req.method,
    path: req.path,
    message: error?.message || String(error),
    stack: error?.stack || null,
    ...extra,
  });
}

function cloneWithoutInternalFields(value) {
  if (Array.isArray(value)) return value.map(cloneWithoutInternalFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['rawApis', 'debug', '_internalCsNo'].includes(key))
    .map(([key, item]) => [key, cloneWithoutInternalFields(item)]));
}

function sanitizeFetchCaseResult(result) {
  return cloneWithoutInternalFields(result || {});
}

app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  req.requestId = safeRequestId(req.headers['x-request-id']);
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function publicBuildId() {
  const raw = process.env.RAILWAY_GIT_COMMIT_SHA
    || process.env.GIT_COMMIT_SHA
    || process.env.COMMIT_SHA
    || process.env.SOURCE_VERSION
    || process.env.RENDER_GIT_COMMIT
    || process.env.VERCEL_GIT_COMMIT_SHA
    || process.env.HEROKU_SLUG_COMMIT
    || '';
  return String(raw || SERVICE_VERSION).trim().slice(0, 12) || SERVICE_VERSION;
}

function htmlAttribute(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function injectIndexRuntimeMarkers(html) {
  const tag = `<html lang="ko" data-app-version="${htmlAttribute(SERVICE_VERSION)}" data-app-build="${htmlAttribute(publicBuildId())}">`;
  return String(html || '').replace(/<html\s+lang=["']ko["'][^>]*>/i, tag);
}

function serveIndex(req, res, next) {
  fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8', (err, html) => {
    if (err) return next(err);
    res.type('html').send(injectIndexRuntimeMarkers(html));
  });
}

app.get(['/', '/index.html'], serveIndex);

function normalizeAdsensePublisherId(value) {
  const id = String(value || '').trim();
  return /^pub-\d{12,20}$/.test(id) ? id : '';
}

app.get('/ads.txt', (req, res) => {
  const publisherId = normalizeAdsensePublisherId(process.env.ADSENSE_PUBLISHER_ID);
  res.type('text/plain; charset=utf-8');
  if (!publisherId) {
    return res.status(404).send('# ADSENSE_PUBLISHER_ID is not configured.\n');
  }
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.send(`google.com, ${publisherId}, DIRECT, f08c47fec0942fa0\n`);
});

app.use(express.static(PUBLIC_DIR));

const { analyzeCase } = require('./analyzer');
const { fetchCase, courtSupport, listCourts } = require('./crawler');
const { fetchCaseDocuments } = require('./courtDocuments');
const { findAuctionsByDate } = require('./dateRecommendations');
const { listPublicDataSources, dataGovernanceSummary } = require('./dataGovernance');
const { extractPdfText, MAX_PDF_BYTES } = require('./pdfExtractor');
const { parseAuctionDocument } = require('./documentParser');

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX || 30);
const DATE_RATE_LIMIT_MAX = Number(process.env.DATE_RATE_LIMIT_MAX || 90);
// 설정·정적 조회는 넉넉하게, 문서분석은 조회와 분리된 버킷으로 센다.
const STATIC_RATE_LIMIT_MAX = Number(process.env.STATIC_RATE_LIMIT_MAX || 240);
const DOC_RATE_LIMIT_MAX = Number(process.env.DOC_RATE_LIMIT_MAX || 40);
const apiHits = new Map();

function clientIp(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function rateLimitBucket(req) {
  const p = String(req.path || '');
  if (['/config', '/version', '/readiness', '/data-sources', '/courts', '/health', '/kakao/maps-sdk.js'].includes(p)) return 'static';
  if (p === '/analyze/pdf' || p === '/analyze/text') return 'doc';
  if (p === '/analyze') return 'analyze';
  if (p === '/date/recommendations' || p === '/recommendations/by-date') return 'date';
  return 'lookup';
}

function rateLimitMax(bucket) {
  if (bucket === 'static') return STATIC_RATE_LIMIT_MAX;
  if (bucket === 'doc') return DOC_RATE_LIMIT_MAX;
  if (bucket === 'analyze') return Math.max(RATE_LIMIT_MAX, DOC_RATE_LIMIT_MAX);
  if (bucket === 'date') return Math.max(RATE_LIMIT_MAX, DATE_RATE_LIMIT_MAX);
  return RATE_LIMIT_MAX;
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = clientIp(req);
  const bucketName = rateLimitBucket(req);
  const key = `${ip}|${bucketName}`;
  const bucket = apiHits.get(key) || [];
  const recent = bucket.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  const max = rateLimitMax(bucketName);
  if (recent.length >= max) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    res.set('Retry-After', String(retryAfterSeconds));
    return res.status(429).json(errorBody(req, `요청이 너무 많습니다. 약 ${retryAfterSeconds}초 후 다시 시도해주세요.`, {
      reasonCode: 'RATE_LIMITED',
      retryAfterSeconds,
      bucket: bucketName,
    }));
  }
  recent.push(now);
  // 비정상 트래픽으로 IP·버킷이 무한히 커지지 않도록 상한을 둔다.
  if (apiHits.size < 10_000 || apiHits.has(key)) apiHits.set(key, recent);
  return next();
}

setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of apiHits.entries()) {
    const recent = hits.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (recent.length) apiHits.set(key, recent);
    else apiHits.delete(key);
  }
}, RATE_LIMIT_WINDOW_MS).unref?.();

function healthHandler(req, res) {
  res.json({
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    startedAt: startedAt.toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    requestId: req.requestId,
  });
}

app.get('/api/health', healthHandler);
app.get('/health', healthHandler);

app.use('/api', rateLimit);

function externalApiConfig() {
  return {
    kakaoRestKey: process.env.KAKAO_REST_API_KEY || process.env.KAKAO_LOCAL_API_KEY || '',
    kakaoMapKey: process.env.KAKAO_JS_KEY || process.env.KAKAO_MAP_KEY || '',
    molitKey: process.env.MOLIT_API_KEY || process.env.DATA_GO_KR_KEY || '',
    onbidKey: process.env.ONBID_API_KEY || '',
  };
}

app.get('/api/config', (req, res) => {
  const keys = externalApiConfig();
  res.json({
    ok: true,
    hasKakaoRest: Boolean(keys.kakaoRestKey),
    hasKakaoMap: Boolean(keys.kakaoMapKey),
    hasMolit: Boolean(keys.molitKey),
    hasOnbid: Boolean(keys.onbidKey),
    envNames: {
      kakaoRest: 'KAKAO_REST_API_KEY',
      kakaoMap: 'KAKAO_JS_KEY',
      molit: 'MOLIT_API_KEY',
      onbid: 'ONBID_API_KEY',
    },
    requestId: req.requestId,
  });
});

function boolEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(raw));
}

function numberEnv(name, fallback, min, max) {
  const n = Number(process.env[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function publicRuntimeConfig(keys) {
  const updateMode = String(process.env.UPDATE_POLICY || 'soft').trim().toLowerCase();
  const safeUpdateMode = ['soft', 'force', 'silent'].includes(updateMode) ? updateMode : 'soft';
  return {
    releaseChannel: process.env.RELEASE_CHANNEL || 'production',
    updatePolicy: {
      mode: safeUpdateMode,
      latestVersion: SERVICE_VERSION,
      minimumClientVersion: process.env.MIN_CLIENT_VERSION || SERVICE_VERSION,
      checkIntervalSeconds: numberEnv('VERSION_CHECK_INTERVAL_SECONDS', 300, 60, 3600),
    },
    flags: {
      search: boolEnv('FEATURE_SEARCH', true),
      bulkLookup: boolEnv('FEATURE_BULK_LOOKUP', true),
      dateRecommendations: boolEnv('FEATURE_DATE_RECOMMENDATIONS', true),
      savedCandidates: boolEnv('FEATURE_SAVED_CANDIDATES', true),
      onbid: boolEnv('FEATURE_ONBID', Boolean(keys.onbidKey)),
      dataSourceNotice: boolEnv('FEATURE_DATA_SOURCE_NOTICE', true),
    },
  };
}

app.get('/api/version', (req, res) => {
  const keys = externalApiConfig();
  res.json({
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    buildId: publicBuildId(),
    startedAt: startedAt.toISOString(),
    timestamp: new Date().toISOString(),
    remoteConfig: publicRuntimeConfig(keys),
    requestId: req.requestId,
  });
});

function readinessCheck(id, label, ready, weight, note = '') {
  return { id, label, ready: Boolean(ready), weight, note };
}

function buildReadiness(keys) {
  const courts = listCourts();
  const governance = dataGovernanceSummary();
  const checks = [
    readinessCheck('server', 'Server process', true, 15, 'Express service is responding.'),
    readinessCheck('courts', 'Court list', courts.length >= 50, 15, `${courts.length} courts configured.`),
    readinessCheck('kakaoRest', 'Kakao address search', keys.kakaoRestKey, 12, 'Required for address to coordinate conversion.'),
    readinessCheck('kakaoMap', 'Kakao map rendering', keys.kakaoMapKey, 12, 'Required for in-card map rendering.'),
    readinessCheck('molit', 'MOLIT trade reference', keys.molitKey, 12, 'Required for trade reference data.'),
    readinessCheck('onbid', 'Onbid public sale search', keys.onbidKey, 12, 'Required for Onbid list and detail lookup.'),
    readinessCheck('dateRecommendations', 'Court date recommendations', true, 10, 'Empty court/date results are returned as valid empty states.'),
    readinessCheck('dataGovernance', 'Data source transparency', governance.sources >= 5, 8, `${governance.sources} source records are published.`),
    readinessCheck('security', 'Public key protection', true, 12, 'External API keys are used server-side and not returned by config routes.'),
  ];
  const totalWeight = checks.reduce((sum, check) => sum + check.weight, 0);
  const readyWeight = checks.reduce((sum, check) => sum + (check.ready ? check.weight : 0), 0);
  const score = Math.round((readyWeight / totalWeight) * 100);
  const missing = checks.filter((check) => !check.ready).map(({ id, label, note }) => ({ id, label, note }));
  const stage = score >= 95 ? 'release-candidate' : score >= 80 ? 'public-beta' : 'internal-beta';
  return {
    score,
    stage,
    checks,
    missing,
    coverage: {
      courtCount: courts.length,
      requiredExternalServicesReady: checks.filter((check) => ['kakaoRest', 'kakaoMap', 'molit', 'onbid'].includes(check.id) && check.ready).length,
      requiredExternalServicesTotal: 4,
      dataSources: governance.sources,
      dataGovernanceLastReviewed: governance.lastReviewed,
    },
    caveats: [
      'Legal and bidding decisions still require original court documents and field verification.',
      'Per-court single-case coverage depends on valid case-number samples.',
      'External provider terms and public data policies can change; source notices must stay reviewed.',
    ],
  };
}

app.get('/api/readiness', (req, res) => {
  const keys = externalApiConfig();
  res.json({
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    ...buildReadiness(keys),
    requestId: req.requestId,
  });
});

app.get('/api/data-sources', (req, res) => {
  res.json({
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    summary: dataGovernanceSummary(),
    sources: listPublicDataSources(),
    requestId: req.requestId,
  });
});

app.get('/api/kakao/maps-sdk.js', (req, res) => {
  const keys = externalApiConfig();
  if (!keys.kakaoMapKey) {
    return res.status(400).type('application/javascript').send('throw new Error("Kakao map SDK key is not configured.");');
  }

  const url = new URL('https://dapi.kakao.com/v2/maps/sdk.js');
  url.searchParams.set('appkey', keys.kakaoMapKey);
  url.searchParams.set('autoload', 'false');
  url.searchParams.set('libraries', 'services');
  const sdkUrl = JSON.stringify(url.toString());

  return res.type('application/javascript; charset=utf-8').send(`
    (() => {
      if (window.__kakaoMapsSdkLoader) return;
      window.__kakaoMapsSdkLoader = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = ${sdkUrl};
        script.async = true;
        script.onload = () => {
          if (window.kakao?.maps?.load) window.kakao.maps.load(resolve);
          else reject(new Error('Kakao map SDK is unavailable.'));
        };
        script.onerror = () => reject(new Error('Kakao map SDK load failed.'));
        document.head.appendChild(script);
      });
    })();
  `);
});

function validateAddressInput(address) {
  const value = String(address || '').trim();
  if (!value) return { error: '주소를 입력해주세요.' };
  if (value.length < 2) return { error: '주소는 2자 이상 입력해주세요.' };
  if (value.length > 120) return { error: '주소는 120자 이하로 입력해주세요.' };
  if (/[<>`{}]/.test(value)) return { error: '주소에 허용되지 않는 문자가 포함되어 있습니다.' };
  return { value };
}

function normalizeKakaoAddressDocument(doc) {
  const address = doc?.address || {};
  const road = doc?.road_address || {};
  return {
    addressName: address.address_name || '',
    x: doc?.x || '',
    y: doc?.y || '',
    type: doc?.address_type || '',
    region1: address.region_1depth_name || road.region_1depth_name || '',
    region2: address.region_2depth_name || road.region_2depth_name || '',
    region3: address.region_3depth_name || road.region_3depth_name || '',
    roadAddress: road.address_name || '',
    buildingName: road.building_name || '',
    zoneNo: road.zone_no || '',
    bCode: address.b_code || '',
    hCode: address.h_code || '',
  };
}

function safeKakaoDiagnostic(apiRes, data) {
  const status = Number(apiRes?.status || 0);
  const errorType = String(data?.errorType || data?.error || '').slice(0, 80);
  const message = String(data?.message || data?.msg || '').slice(0, 180);
  let hint = '카카오 REST 키 값, 앱 사용 상태, API 사용 가능 여부를 확인하세요.';
  if (status === 401 || status === 403) hint = 'REST API 키가 잘못되었거나 앱/API 권한 문제가 있을 수 있습니다.';
  if (status === 429) hint = '카카오 API 호출 한도를 초과했을 수 있습니다. 잠시 후 다시 시도하세요.';
  if (status >= 500) hint = '카카오 API 또는 네트워크 일시 오류일 수 있습니다.';
  return { status, errorType, message, hint };
}

app.get('/api/location/geocode', async (req, res) => {
  try {
    const keys = externalApiConfig();
    if (!keys.kakaoRestKey) return res.status(400).json(errorBody(req, '카카오 주소검색 환경설정이 필요합니다.'));

    const input = validateAddressInput(req.query.address);
    if (input.error) return res.status(400).json(errorBody(req, input.error));

    const url = new URL('https://dapi.kakao.com/v2/local/search/address.json');
    url.searchParams.set('query', input.value);
    url.searchParams.set('size', '5');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let apiRes;
    let requestFailed = false;
    try {
      apiRes = await fetch(url.toString(), {
        signal: controller.signal,
        headers: {
          Authorization: `KakaoAK ${keys.kakaoRestKey}`,
          Accept: 'application/json',
        },
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        return res.status(504).json(errorBody(req, '카카오 주소검색 API 응답 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.'));
      }
      requestFailed = true;
    } finally {
      clearTimeout(timer);
    }
    if (requestFailed || !apiRes) {
      return res.status(502).json(errorBody(req, '카카오 주소검색 API에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.'));
    }
    const data = await apiRes.json().catch(() => null);

    if (!apiRes.ok) {
      const upstream = safeKakaoDiagnostic(apiRes, data);
      logException('location/geocode:upstream', req, new Error('Kakao API response error'), { upstream });
      return res.status(apiRes.status).json(errorBody(req, '카카오 주소검색 API 응답 오류가 발생했습니다.', { upstream }));
    }

    const documents = Array.isArray(data?.documents) ? data.documents.map(normalizeKakaoAddressDocument) : [];
    return res.json({
      ok: true,
      query: input.value,
      count: documents.length,
      documents,
      meta: {
        totalCount: data?.meta?.total_count || 0,
        pageableCount: data?.meta?.pageable_count || 0,
        isEnd: Boolean(data?.meta?.is_end),
      },
      requestId: req.requestId,
    });
  } catch (e) {
    logException('location/geocode', req, e);
    return res.status(500).json(errorBody(req, '주소 좌표 변환 중 오류가 발생했습니다.'));
  }
});

app.get('/api/courts', (req, res) => {
  const courts = listCourts();
  const queryName = String(req.query.name || '').trim();
  res.json({
    ok: true,
    courts,
    count: courts.length,
    lookup: queryName ? courtSupport(queryName) : null,
    requestId: req.requestId,
  });
});

function publicDateRecommendationResult(result) {
  if (!result || typeof result !== 'object') return result;
  const { debug, ...publicResult } = result;
  return publicResult;
}

async function handleDateRecommendations(req, res, scope = 'recommendations/by-date') {
  try {
    const usage = ['all', '20104', '20100'].includes(String(req.query.usage || '')) ? String(req.query.usage) : 'all';
    const result = await findAuctionsByDate({
      court: req.query.court || '서울중앙',
      start: req.query.start || '',
      end: req.query.end || '',
      usage,
      maxBidRate: req.query.maxBidRate || 1,
      limit: req.query.limit || 20,
    });
    let status = 200;
    if (!result.ok) {
      if (result.blocked) status = 503;
      else if (['COURT_NOT_SUPPORTED', 'INVALID_DATE_RANGE'].includes(result.reasonCode)) status = 400;
      else status = 502;
    }
    return res.status(status).json({ ...publicDateRecommendationResult(result), requestId: req.requestId });
  } catch (e) {
    logException(scope, req, e);
    return res.status(500).json(errorBody(req, '매각기일 추천 조회 중 오류가 발생했습니다.'));
  }
}

app.get('/api/recommendations/by-date', (req, res) => handleDateRecommendations(req, res, 'recommendations/by-date'));
app.get('/api/date/recommendations', (req, res) => handleDateRecommendations(req, res, 'date/recommendations'));

function xmlText(xml, tag) {
  const m = String(xml || '').match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim() : '';
}

function pickXml(item, tags) {
  for (const tag of tags) {
    const value = xmlText(item, tag);
    if (value) return value;
  }
  return '';
}

const MOLIT_TYPES = {
  apt: {
    label: '아파트',
    url: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev',
    nameTags: ['aptNm', '아파트', '단지'],
  },
  officetel: {
    label: '오피스텔',
    url: 'https://apis.data.go.kr/1613000/RTMSDataSvcOffiTrade/getRTMSDataSvcOffiTrade',
    nameTags: ['offiNm', '단지', '건물명'],
  },
  rh: {
    label: '연립다세대',
    url: 'https://apis.data.go.kr/1613000/RTMSDataSvcRHTrade/getRTMSDataSvcRHTrade',
    nameTags: ['mhouseNm', '연립다세대', '주택명'],
  },
};
const MOLIT_FETCH_TIMEOUT_MS = 12_000;

function normalizeTradeItem(itemXml, tradeType, label) {
  const name = pickXml(itemXml, MOLIT_TYPES[tradeType]?.nameTags || []);
  return {
    tradeType,
    tradeTypeLabel: label,
    aptName: name,
    umdNm: pickXml(itemXml, ['umdNm', '법정동']),
    dealAmount: pickXml(itemXml, ['dealAmount', '거래금액']),
    dealYear: pickXml(itemXml, ['dealYear', '년']),
    dealMonth: pickXml(itemXml, ['dealMonth', '월']),
    dealDay: pickXml(itemXml, ['dealDay', '일']),
    area: pickXml(itemXml, ['excluUseAr', '전용면적', 'area']),
    floor: pickXml(itemXml, ['floor', '층']),
    buildYear: pickXml(itemXml, ['buildYear', '건축년도']),
    dealingGbn: pickXml(itemXml, ['dealingGbn', 'dealType', '거래유형']),
    cdealType: pickXml(itemXml, ['cdealType']),
    cdealDay: pickXml(itemXml, ['cdealDay']),
  };
}

function xmlItems(xml) {
  return [...String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
}

function normalizeMolitServiceKey(value) {
  const key = String(value || '').trim();
  if (!key) return '';
  try {
    return decodeURIComponent(key);
  } catch (_) {
    return key;
  }
}

function validLawdCd(value) {
  return /^\d{5}$/.test(String(value || ''));
}

function validDealYmd(value) {
  return /^\d{6}$/.test(String(value || ''));
}

async function fetchMolitType({ type, lawdCd, dealYmd, aptName, numOfRows }) {
  const config = MOLIT_TYPES[type];
  if (!config) throw new Error('지원하지 않는 실거래가 유형입니다.');

  const serviceKey = normalizeMolitServiceKey(externalApiConfig().molitKey);
  if (!serviceKey) throw new Error('국토부 실거래가 API 키가 없습니다.');

  const rows = Math.max(1, Math.min(1000, Number(numOfRows) || 50));
  const url = new URL(config.url);
  url.searchParams.set('LAWD_CD', lawdCd);
  url.searchParams.set('DEAL_YMD', dealYmd);
  url.searchParams.set('serviceKey', serviceKey);
  url.searchParams.set('numOfRows', String(rows));
  url.searchParams.set('pageNo', '1');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MOLIT_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url.toString(), { signal: controller.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`${config.label} 실거래가 API 응답 오류`);

    const items = xmlItems(text).map((xml) => normalizeTradeItem(xml, type, config.label));
    const filter = String(aptName || '').trim().replace(/\s+/g, '');
    const filtered = filter
      ? items.filter((item) => String(item.aptName || '').replace(/\s+/g, '').includes(filter) || filter.includes(String(item.aptName || '').replace(/\s+/g, '')))
      : items;

    return {
      type,
      label: config.label,
      rawCount: items.length,
      filteredCount: filtered.length,
      trades: filtered,
    };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`${config.label} 실거래가 API 응답 시간 초과`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function handleMolitTrades(req, res, options = {}) {
  const scope = options.scope || 'molit/trades';
  const fixedTradeType = options.fixedTradeType || '';
  try {
    const lawdCd = String(req.query.lawdCd || '').trim();
    const dealYmd = String(req.query.dealYmd || '').trim();
    const aptName = String(req.query.aptName || '').trim();
    const tradeType = fixedTradeType || String(req.query.tradeType || 'auto').trim();

    if (!validLawdCd(lawdCd)) return res.status(400).json(errorBody(req, '법정동코드 5자리가 필요합니다.'));
    if (!validDealYmd(dealYmd)) return res.status(400).json(errorBody(req, '계약월은 YYYYMM 형식이어야 합니다.'));

    const types = tradeType === 'auto' ? Object.keys(MOLIT_TYPES) : [tradeType];
    const results = [];

    for (const type of types) {
      try {
        results.push(await fetchMolitType({ type, lawdCd, dealYmd, aptName }));
      } catch (e) {
        logException(`${scope}:type`, req, e, { tradeType: type });
        results.push({ type, label: MOLIT_TYPES[type]?.label || type, error: '해당 유형 실거래가 조회 중 오류가 발생했습니다.', rawCount: 0, filteredCount: 0, trades: [] });
      }
    }

    const allTrades = results.flatMap((r) => r.trades || []);
    return res.json({
      ok: true,
      lawdCd,
      dealYmd,
      aptName,
      tradeTypes: results.map(({ type, label, rawCount, filteredCount, error }) => ({ type, label, rawCount, filteredCount, error })),
      rawCount: results.reduce((sum, r) => sum + Number(r.rawCount || 0), 0),
      count: allTrades.length,
      trades: allTrades,
      requestId: req.requestId,
    });
  } catch (e) {
    logException(scope, req, e);
    return res.status(500).json(errorBody(req, '국토부 실거래가 조회 중 오류가 발생했습니다.'));
  }
}

app.get('/api/molit/trades', (req, res) => handleMolitTrades(req, res, { scope: 'molit/trades' }));
app.get('/api/molit/apt-trades', (req, res) => handleMolitTrades(req, res, { scope: 'molit/apt-trades', fixedTradeType: 'apt' }));

// 동네 거래 활발도·주력 수요층: 법정동 단위 최근 N개월(기본 12개월) 실거래를 모아 요약한다.
const MOLIT_ACTIVITY_DEFAULT_MONTHS = 12;
const MOLIT_ACTIVITY_MAX_MONTHS = 12;
const MOLIT_ACTIVITY_CONCURRENCY = 9;
const MOLIT_ACTIVITY_ROWS_PER_CALL = 500;
const MOLIT_ACTIVITY_CACHE_TTL_MS = 10 * 60 * 1000;
const MOLIT_ACTIVITY_STALE_TTL_MS = 60 * 60 * 1000;
const MOLIT_ACTIVITY_CACHE_MAX = 60;
const molitActivityCache = new Map();

function readMolitActivityCache(key) {
  const hit = molitActivityCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > MOLIT_ACTIVITY_CACHE_TTL_MS) return null;
  return hit.payload;
}

// 신선 캐시가 만료됐거나 첫 조회가 실패했을 때, 1시간 이내 직전 성공값을 부분 실패 안내용으로 돌려준다.
function readStaleMolitActivityCache(key) {
  const hit = molitActivityCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > MOLIT_ACTIVITY_STALE_TTL_MS) {
    molitActivityCache.delete(key);
    return null;
  }
  return hit.payload;
}

function writeMolitActivityCache(key, payload) {
  if (molitActivityCache.size >= MOLIT_ACTIVITY_CACHE_MAX) {
    const oldest = molitActivityCache.keys().next().value;
    if (oldest !== undefined) molitActivityCache.delete(oldest);
  }
  molitActivityCache.set(key, { at: Date.now(), payload });
}

async function fetchMolitActivity({ lawdCd, months, endYmd, tradeType }) {
  const monthList = molitActivity.recentMonths(endYmd, months);
  const types = tradeType === 'auto' ? Object.keys(MOLIT_TYPES) : [tradeType];
  const tasks = [];
  monthList.forEach((dealYmd) => {
    types.forEach((type) => tasks.push({ dealYmd, type }));
  });

  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor];
      cursor += 1;
      try {
        const fetched = await fetchMolitType({
          type: task.type,
          lawdCd,
          dealYmd: task.dealYmd,
          aptName: '',
          numOfRows: MOLIT_ACTIVITY_ROWS_PER_CALL,
        });
        results.push({ ...task, ok: true, rawCount: Number(fetched.rawCount || 0), trades: fetched.trades || [] });
      } catch (_) {
        results.push({ ...task, ok: false, rawCount: 0, trades: [] });
      }
    }
  }
  const workers = Array.from({ length: Math.min(MOLIT_ACTIVITY_CONCURRENCY, tasks.length) }, () => worker());
  await Promise.all(workers);

  const trades = [];
  results.forEach((result) => {
    if (!result.ok) return;
    (result.trades || []).forEach((trade) => {
      trades.push({ ...trade, tradeType: trade.tradeType || result.type });
    });
  });
  const failedCalls = results.filter((result) => !result.ok).length;
  const tradeTypes = results.reduce((acc, result) => {
    const key = result.type;
    if (!acc[key]) acc[key] = { type: key, label: MOLIT_TYPES[key]?.label || key, rawCount: 0, failedCalls: 0, calls: 0 };
    acc[key].calls += 1;
    acc[key].rawCount += result.rawCount || 0;
    if (!result.ok) acc[key].failedCalls += 1;
    return acc;
  }, {});

  return {
    ok: true,
    lawdCd,
    months,
    endYmd,
    tradeType,
    monthList,
    totalCalls: tasks.length,
    failedCalls,
    partial: failedCalls > 0,
    tradeTypes,
    // 원자료는 서버 캐시에만 두고, 응답에 필요한 요약(법정동 필터·유사 거래 포함)은 요청 때마다 계산한다.
    trades,
  };
}

function buildMolitActivityPayload(raw, options = {}) {
  const monthsQueried = Array.isArray(raw.monthList) && raw.monthList.length ? raw.monthList.length : raw.months;
  const trades = Array.isArray(raw.trades) ? raw.trades : [];
  const umdNm = String(options.umdNm || '');
  const filteredTrades = molitActivity.filterByUmd(trades, umdNm);
  return {
    ok: true,
    lawdCd: raw.lawdCd,
    months: raw.months,
    endYmd: raw.endYmd,
    tradeType: raw.tradeType,
    monthList: raw.monthList,
    totalCalls: raw.totalCalls,
    failedCalls: raw.failedCalls,
    partial: raw.partial,
    tradeTypes: raw.tradeTypes,
    umdNm,
    summary: molitActivity.summarizeByType(filteredTrades, { months: monthsQueried }),
    umdList: molitActivity.summarizeUmdList(trades, { months: monthsQueried }),
    similar: options.similarSubject
      ? molitActivity.findSimilarTrades(trades, options.similarSubject, {
        tradeType: options.similarType,
        inferredBuildYear: Boolean(options.buildYearInferred),
      })
      : null,
  };
}

function parseMolitSimilarQuery(query) {
  const areaRaw = String(query.area ?? '').trim();
  const buildYearRaw = String(query.buildYear ?? '').trim();
  const floorRaw = String(query.floor ?? '').trim();
  const similarTypeRaw = String(query.similarType ?? '').trim();
  const result = {
    area: 0,
    buildYear: 0,
    floor: '',
    similarType: ['apt', 'officetel', 'rh'].includes(similarTypeRaw) ? similarTypeRaw : 'auto',
    aptName: String(query.aptName ?? '').replace(/[<>`{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80),
    hasSubject: false,
    error: '',
  };
  if (areaRaw) {
    const n = Number(areaRaw.replace(/,/g, ''));
    if (!Number.isFinite(n) || n <= 0 || n > 10000) result.error = '전용면적 값이 올바르지 않습니다.';
    else result.area = n;
  }
  if (!result.error && buildYearRaw) {
    const n = Math.round(Number(buildYearRaw));
    if (!Number.isFinite(n) || n < 1900 || n > 2100) result.error = '건축년도 값이 올바르지 않습니다.';
    else result.buildYear = n;
  }
  if (!result.error && floorRaw) {
    const n = Math.round(Number(floorRaw));
    if (!Number.isFinite(n) || n < -20 || n > 200) result.error = '층 값이 올바르지 않습니다.';
    else result.floor = String(n);
  }
  result.hasSubject = result.area > 0 || result.buildYear > 0 || result.floor !== '';
  return result;
}

async function handleMolitActivity(req, res) {
  try {
    const lawdCd = String(req.query.lawdCd || '').trim();
    if (!validLawdCd(lawdCd)) return res.status(400).json(errorBody(req, '법정동코드 5자리가 필요합니다.'));

    const umdNm = String(req.query.umdNm || '').replace(/[<>`{}]/g, '').replace(/\s+/g, ' ').trim();
    if (umdNm.length > 40) return res.status(400).json(errorBody(req, '법정동 이름 형식이 올바르지 않습니다.'));

    const similarQuery = parseMolitSimilarQuery(req.query);
    if (similarQuery.error) return res.status(400).json(errorBody(req, similarQuery.error));

    const monthsRaw = String(req.query.months || '').trim();
    const months = monthsRaw
      ? Math.max(1, Math.min(MOLIT_ACTIVITY_MAX_MONTHS, Math.round(Number(monthsRaw))))
      : MOLIT_ACTIVITY_DEFAULT_MONTHS;
    if (monthsRaw && !Number.isFinite(Number(monthsRaw))) {
      return res.status(400).json(errorBody(req, '조회 기간(개월) 값이 올바르지 않습니다.'));
    }

    const endYmdRaw = String(req.query.endYmd || '').trim();
    if (endYmdRaw && !validDealYmd(endYmdRaw)) {
      return res.status(400).json(errorBody(req, '기준 월은 YYYYMM 형식이어야 합니다.'));
    }
    const endYmd = endYmdRaw || molitActivity.defaultEndYmd();

    const tradeType = ['auto', 'apt', 'officetel', 'rh'].includes(String(req.query.tradeType || '').trim())
      ? String(req.query.tradeType).trim()
      : 'auto';

    const cacheKey = `${lawdCd}|${months}|${endYmd}|${tradeType}`;
    let raw = readMolitActivityCache(cacheKey);
    let cached = Boolean(raw);
    let stale = false;
    if (!raw) {
      const fetched = await fetchMolitActivity({ lawdCd, months, endYmd, tradeType });
      if (fetched.failedCalls >= fetched.totalCalls) {
        const staleRaw = readStaleMolitActivityCache(cacheKey);
        if (staleRaw) {
          raw = staleRaw;
          stale = true;
        } else {
          logException('molit/activity', req, new Error('모든 실거래가 호출 실패'), { lawdCd, months, endYmd });
          return res.status(502).json(errorBody(req, '국토부 실거래가 조회 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.'));
        }
      } else {
        writeMolitActivityCache(cacheKey, fetched);
        raw = fetched;
      }
    }

    let similarSubject = null;
    let buildYearInferred = false;
    if (similarQuery.hasSubject) {
      let buildYear = similarQuery.buildYear;
      if (!buildYear && similarQuery.aptName) {
        const inferred = molitActivity.inferBuildYearFromTrades(raw.trades || [], similarQuery.aptName, similarQuery.similarType);
        if (inferred > 0) {
          buildYear = inferred;
          buildYearInferred = true;
        }
      }
      similarSubject = {
        area: similarQuery.area,
        buildYear,
        floor: similarQuery.floor,
      };
    }

    const payload = buildMolitActivityPayload(raw, {
      umdNm,
      similarSubject,
      similarType: similarQuery.similarType,
      buildYearInferred,
    });
    if (stale) {
      return res.json({ ...payload, cached: true, stale: true, partial: true, requestId: req.requestId });
    }
    return res.json({ ...payload, cached, requestId: req.requestId });
  } catch (e) {
    logException('molit/activity', req, e);
    return res.status(500).json(errorBody(req, '국토부 실거래가 조회 중 오류가 발생했습니다.'));
  }
}

app.get('/api/molit/activity', handleMolitActivity);

const ONBID_LIST_BASE_URL = 'https://apis.data.go.kr/B010003/OnbidRlstListSrvc2';
const ONBID_DETAIL_BASE_URL = 'https://apis.data.go.kr/B010003/OnbidRlstDtlSrvc2';
const ONBID_LIST_ENDPOINT = `${ONBID_LIST_BASE_URL}/getRlstCltrList2`;
const ONBID_DETAIL_ENDPOINT = `${ONBID_DETAIL_BASE_URL}/getRlstDtlInf2`;
const ONBID_DEFAULT_PRPT_DIV_CD = '0007,0010,0005,0004,0002,0003,0006,0008,0011,0013';
const ONBID_PRPT_DIV_CD_ALLOWLIST = new Set(['0002', '0003', '0004', '0005', '0006', '0007', '0008', '0010', '0011', '0013']);
const ONBID_NUM_OF_ROWS_DEFAULT = 20;
const ONBID_NUM_OF_ROWS_MIN = 1;
const ONBID_NUM_OF_ROWS_MAX = 100;
const ONBID_PAGE_NO_MIN = 1;
const ONBID_PAGE_NO_MAX = 1000;
const ONBID_PVCT_TRGT_VALUES = new Set(['N', 'Y', 'ALL']);
const ONBID_SUCCESS_CODES = new Set(['00', '0000', 'NORMAL_CODE', 'INFO-00']);

function parseOnbidPrptDivCd(value) {
  const raw = sanitizeOnbidParam(value, 120);
  if (!raw || raw.toUpperCase() === 'ALL') return { value: ONBID_DEFAULT_PRPT_DIV_CD };
  const codes = [];
  for (const token of raw.split(',').map((part) => part.trim()).filter(Boolean)) {
    const code = token.padStart(4, '0');
    if (!ONBID_PRPT_DIV_CD_ALLOWLIST.has(code)) return { error: '허용되지 않은 재산유형 코드가 포함되어 있습니다.' };
    if (!codes.includes(code)) codes.push(code);
  }
  if (!codes.length) return { value: ONBID_DEFAULT_PRPT_DIV_CD };
  return { value: codes.join(',') };
}

function parseOnbidPvctTrgtYn(value) {
  const raw = sanitizeOnbidParam(value, 5).toUpperCase();
  return ONBID_PVCT_TRGT_VALUES.has(raw) ? raw : 'N';
}

function onbidItemKey(item) {
  const cltr = String(item?.cltrMngNo || item?.cltrNo || '').trim();
  const pbct = String(item?.pbctCdtnNo || item?.pbctNo || '').trim();
  if (!cltr && !pbct) return '';
  return `${cltr}::${pbct}`;
}

function normalizeOnbidDateText(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  // 온비드 API는 일정 미정을 2999... sentinel로 보낸다.
  if (text.replace(/[^0-9]/g, '').startsWith('2999')) return '';
  return text;
}

function composeOnbidAddress(parts, fallback = '') {
  const region = (parts || []).map((part) => String(part || '').trim()).filter(Boolean).join(' ');
  return region || fallback;
}

function sanitizeOnbidParam(value, max = 80) {
  return String(value || '')
    .replace(/[<>`{}]/g, '')
    .trim()
    .slice(0, max);
}

function requireOnbidKey(req, res) {
  const key = externalApiConfig().onbidKey;
  if (!key) {
    res.status(400).json(errorBody(req, '온비드 API 키가 없습니다. Railway Variables에 ONBID_API_KEY를 추가하세요.'));
    return '';
  }
  return key;
}

function xmlItemsByName(xml, name) {
  return [...String(xml || '').matchAll(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, 'gi'))].map((m) => m[1]);
}

function normalizeOnbidScalar(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') return '';
  return String(value).trim();
}

function pickOnbid(item, keys) {
  if (typeof item === 'string') return pickXml(item, keys);
  if (!item || typeof item !== 'object') return '';
  const entries = Object.entries(item);
  for (const key of keys) {
    const direct = normalizeOnbidScalar(item[key]);
    if (direct) return direct;
    const lowerKey = String(key).toLowerCase();
    const match = entries.find(([entryKey]) => entryKey.toLowerCase() === lowerKey);
    const indirect = normalizeOnbidScalar(match?.[1]);
    if (indirect) return indirect;
  }
  return '';
}

function onbidResponseBody(payload) {
  return payload?.response?.body || payload?.body || payload || {};
}

function onbidItemsFromResponse(payload) {
  if (payload?.rawXml) return xmlItemsByName(payload.rawXml, 'item');
  const body = onbidResponseBody(payload);
  const items = body?.items?.item || body?.items || body?.item || [];
  if (Array.isArray(items)) return items;
  if (items && typeof items === 'object') return [items];
  return [];
}

function onbidTotalCount(payload, fallback) {
  const total = Number(onbidResponseBody(payload)?.totalCount);
  return Number.isFinite(total) ? total : fallback;
}

function normalizeYmd(value) {
  return String(value || '').replace(/[^0-9]/g, '').slice(0, 8);
}

function onbidMatchesFilters(item, { query, sido, signgu, bidStart, bidEnd }) {
  const text = [
    item.cltrNm,
    item.onbidCltrNm,
    item.lctnFullAddr,
    item.rawAddress,
    item.ldnmAdrs,
    item.nmrdAdrs,
  ].filter(Boolean).join(' ');
  if (query && !text.includes(query)) return false;
  if (sido && !String(item.lctnSdnm || item.sido || '').includes(sido)) return false;
  if (signgu && !String(item.lctnSggnm || item.signgu || '').includes(signgu)) return false;

  const startsAt = normalizeYmd(item.pbctBegnDtm || item.bidStrtDtm || item.bidPrdYmdStart);
  const endsAt = normalizeYmd(item.pbctClsDtm || item.bidEndDtm || item.bidPrdYmdEnd);
  if (bidStart && endsAt && endsAt < bidStart) return false;
  if (bidEnd && startsAt && startsAt > bidEnd) return false;
  return true;
}

function normalizeOnbidListItem(itemXml) {
  const cltrNo = pickOnbid(itemXml, ['cltrMngNo', 'CLTR_MNG_NO', 'cltrNo', 'CLTR_NO']);
  const plnmNo = pickOnbid(itemXml, ['plnmNo', 'PLNM_NO']);
  const pbctNo = pickOnbid(itemXml, ['pbctCdtnNo', 'PBCT_CDTN_NO', 'pbctNo', 'PBCT_NO']);
  const sido = pickOnbid(itemXml, ['lctnSdnm', 'LCTN_SDNM', 'sido', 'SIDO']);
  const signgu = pickOnbid(itemXml, ['lctnSggnm', 'LCTN_SGGNM', 'signgu', 'SIGNGU']);
  const emd = pickOnbid(itemXml, ['lctnEmdNm', 'LCTN_EMD_NM', 'emdNm', 'EMD_NM']);
  const ldnmAdrs = pickOnbid(itemXml, ['ldnmAdrs', 'LDNM_ADRS']);
  const nmrdAdrs = pickOnbid(itemXml, ['nmrdAdrs', 'NMRD_ADRS']);
  // 차세대 온비드 목록 API는 도로명/지번 주소를 따로 주지 않고 lctnSdnm·lctnSggnm·lctnEmdNm로 내려준다.
  const rawAddress = pickOnbid(itemXml, ['lctnFullAddr', 'LCTN_FULL_ADDR', 'ldnmAdrs', 'LDNM_ADRS', 'nmrdAdrs', 'NMRD_ADRS'])
    || composeOnbidAddress([sido, signgu, emd]);
  const pbctBegnDtm = normalizeOnbidDateText(pickOnbid(itemXml, ['pbctBegnDtm', 'PBCT_BEGN_DTM', 'cltrBidBgngDt', 'CLTR_BID_BGNG_DT', 'bidStrtDtm', 'BID_STRT_DTM', 'bidPrdYmdStart']));
  const pbctClsDtm = normalizeOnbidDateText(pickOnbid(itemXml, ['pbctClsDtm', 'PBCT_CLS_DTM', 'cltrBidEndDt', 'CLTR_BID_END_DT', 'bidEndDtm', 'BID_END_DTM', 'bidPrdYmdEnd']));
  const statNm = pickOnbid(itemXml, ['pbctStatNm', 'PBCT_STAT_NM', 'statNm', 'STAT_NM', 'bidStatNm', 'BID_STAT_NM']);
  return {
    cltrNo,
    cltrMngNo: cltrNo,
    plnmNo,
    pbctNo,
    pbctCdtnNo: pbctNo,
    cltrNm: pickOnbid(itemXml, ['cltrNm', 'onbidCltrNm', 'CLTR_NM', 'ONBID_CLTR_NM']),
    onbidCltrNm: pickOnbid(itemXml, ['onbidCltrNm', 'cltrNm', 'ONBID_CLTR_NM', 'CLTR_NM']),
    onbidCltrno: pickOnbid(itemXml, ['onbidCltrno', 'onbidCltrNo', 'ONBID_CLTRNO', 'ONBID_CLTR_NO']),
    onbidPbancNo: pickOnbid(itemXml, ['onbidPbancNo', 'ONBID_PBANC_NO']),
    ctgrFullNm: pickOnbid(itemXml, ['ctgrFullNm', 'CTGR_FULL_NM', 'cltrUsgLclsCtgrNm', 'cltrUsgSclsCtgrNm', 'cltrUsgMclsCtgrNm']),
    prptDivCd: pickOnbid(itemXml, ['prptDivCd', 'PRPT_DIV_CD']),
    prptDivNm: pickOnbid(itemXml, ['prptDivNm', 'PRPT_DIV_NM']),
    pvctTrgtYn: pickOnbid(itemXml, ['pvctTrgtYn', 'PVCT_TRGT_YN']),
    pbctBegnDtm,
    pbctClsDtm,
    bidStrtDtm: pbctBegnDtm,
    bidEndDtm: pbctClsDtm,
    bidPrdYmdStart: pbctBegnDtm,
    bidPrdYmdEnd: pbctClsDtm,
    minBidPrc: pickOnbid(itemXml, ['minBidPrc', 'lowstBidPrc', 'lowstBidPrcIndctCont', 'LOWST_BID_PRC_INDCT_CONT', 'MIN_BID_PRC', 'LOWST_BID_PRC']),
    apslAsesAvgAmt: pickOnbid(itemXml, ['apslAsesAvgAmt', 'apslEvlAmt', 'APSL_ASES_AVG_AMT', 'APSL_EVL_AMT']),
    sido,
    signgu,
    lctnSdnm: sido,
    lctnSggnm: signgu,
    lctnEmdNm: emd,
    lot: pickOnbid(itemXml, ['lot', 'LOT']),
    rawAddress,
    ldnmAdrs,
    nmrdAdrs,
    lctnFullAddr: rawAddress,
    statNm,
    bidStatNm: statNm,
    dspsMthodNm: pickOnbid(itemXml, ['dspsMthodNm', 'DSPS_MTHOD_NM']),
    pbctOrgNm: pickOnbid(itemXml, ['pbctOrgNm', 'rqstOrgNm', 'orgNm', 'PBCT_ORG_NM', 'RQST_ORG_NM', 'ORG_NM']),
    usbdNft: pickOnbid(itemXml, ['usbdNft', 'USBD_NFT']),
  };
}

function normalizeOnbidDetailItem(itemXml) {
  const cltrNo = pickOnbid(itemXml, ['cltrMngNo', 'CLTR_MNG_NO', 'cltrNo', 'CLTR_NO']);
  const plnmNo = pickOnbid(itemXml, ['plnmNo', 'PLNM_NO']);
  const pbctNo = pickOnbid(itemXml, ['pbctCdtnNo', 'PBCT_CDTN_NO', 'pbctNo', 'PBCT_NO']);
  const sido = pickOnbid(itemXml, ['lctnSdnm', 'LCTN_SDNM', 'sido', 'SIDO']);
  const signgu = pickOnbid(itemXml, ['lctnSggnm', 'LCTN_SGGNM', 'signgu', 'SIGNGU']);
  const emd = pickOnbid(itemXml, ['lctnEmdNm', 'LCTN_EMD_NM', 'emdNm', 'EMD_NM']);
  const onbidCltrNm = pickOnbid(itemXml, ['onbidCltrNm', 'cltrNm', 'ONBID_CLTR_NM', 'CLTR_NM']);
  const ldnmAdrs = pickOnbid(itemXml, ['ldnmAdrs', 'LDNM_ADRS']);
  const nmrdAdrs = pickOnbid(itemXml, ['nmrdAdrs', 'NMRD_ADRS']);
  const lctnFullAddr = pickOnbid(itemXml, ['lctnFullAddr', 'LCTN_FULL_ADDR'])
    || ldnmAdrs || nmrdAdrs
    || composeOnbidAddress([sido, signgu, emd], onbidCltrNm);
  const pbctBegnDtm = normalizeOnbidDateText(pickOnbid(itemXml, ['pbctBegnDtm', 'PBCT_BEGN_DTM', 'cltrBidBgngDt', 'CLTR_BID_BGNG_DT', 'bidStrtDtm', 'BID_STRT_DTM']));
  const pbctClsDtm = normalizeOnbidDateText(pickOnbid(itemXml, ['pbctClsDtm', 'PBCT_CLS_DTM', 'cltrBidEndDt', 'CLTR_BID_END_DT', 'bidEndDtm', 'BID_END_DTM']));
  const statNm = pickOnbid(itemXml, ['pbctStatNm', 'PBCT_STAT_NM', 'statNm', 'STAT_NM', 'bidStatNm', 'BID_STAT_NM']);
  const landArea = pickOnbid(itemXml, ['landSqms', 'LAND_SQMS']);
  const bldArea = pickOnbid(itemXml, ['bldSqms', 'BLD_SQMS']);
  return {
    cltrNo,
    cltrMngNo: cltrNo,
    plnmNo,
    pbctNo,
    pbctCdtnNo: pbctNo,
    cltrNm: pickOnbid(itemXml, ['cltrNm', 'onbidCltrNm', 'CLTR_NM', 'ONBID_CLTR_NM']),
    onbidCltrNm,
    onbidCltrno: pickOnbid(itemXml, ['onbidCltrno', 'onbidCltrNo', 'ONBID_CLTRNO', 'ONBID_CLTR_NO']),
    onbidPbancNo: pickOnbid(itemXml, ['onbidPbancNo', 'ONBID_PBANC_NO']),
    ctgrFullNm: pickOnbid(itemXml, ['ctgrFullNm', 'CTGR_FULL_NM', 'cltrUsgLclsCtgrNm', 'cltrUsgSclsCtgrNm', 'cltrUsgMclsCtgrNm']),
    prptDivCd: pickOnbid(itemXml, ['prptDivCd', 'PRPT_DIV_CD']),
    pvctTrgtYn: pickOnbid(itemXml, ['pvctTrgtYn', 'PVCT_TRGT_YN']),
    goodsNm: pickOnbid(itemXml, ['goodsNm', 'GOODS_NM']),
    ldnmAdrs,
    nmrdAdrs,
    lctnFullAddr,
    sido,
    signgu,
    lctnSdnm: sido,
    lctnSggnm: signgu,
    lctnEmdNm: emd,
    minBidPrc: pickOnbid(itemXml, ['minBidPrc', 'lowstBidPrc', 'lowstBidPrcIndctCont', 'LOWST_BID_PRC_INDCT_CONT', 'MIN_BID_PRC', 'LOWST_BID_PRC']),
    apslAsesAvgAmt: pickOnbid(itemXml, ['apslAsesAvgAmt', 'apslEvlAmt', 'APSL_ASES_AVG_AMT', 'APSL_EVL_AMT']),
    landArea,
    bldArea,
    area: [landArea && `토지 ${landArea}㎡`, bldArea && `건물 ${bldArea}㎡`].filter(Boolean).join(' / '),
    pbctBegnDtm,
    pbctClsDtm,
    bidStrtDtm: pbctBegnDtm,
    bidEndDtm: pbctClsDtm,
    statNm,
    bidStatNm: statNm,
    dspsMthodNm: pickOnbid(itemXml, ['dspsMthodNm', 'DSPS_MTHOD_NM']),
    prptDivNm: pickOnbid(itemXml, ['prptDivNm', 'PRPT_DIV_NM']),
    pbctOrgNm: pickOnbid(itemXml, ['pbctOrgNm', 'rqstOrgNm', 'orgNm', 'PBCT_ORG_NM', 'RQST_ORG_NM', 'ORG_NM']),
    potoUrlList: pickOnbid(itemXml, ['potoUrlList', 'POTO_URL_LIST']),
  };
}

function createOnbidUpstreamError(message, upstream = {}) {
  const error = new Error(message);
  error.isOnbidUpstream = true;
  error.upstream = {
    status: Number(upstream.status || 0),
    resultCode: String(upstream.resultCode || '').trim().slice(0, 80),
    resultMsg: String(upstream.resultMsg || '').replace(/\s+/g, ' ').trim().slice(0, 180),
  };
  return error;
}

function safeOnbidDiagnostic(error) {
  const upstream = error?.upstream || {};
  const status = Number(upstream.status || 0);
  const resultCode = String(upstream.resultCode || '').trim().slice(0, 80);
  const resultMsg = String(upstream.resultMsg || '').replace(/\s+/g, ' ').trim().slice(0, 180);
  const message = String(error?.message || '');
  let hint = '온비드 OpenAPI 응답 상태와 조회 조건을 확인하세요.';
  if (status === 401 || status === 403 || /SERVICE|KEY|AUTH/i.test(`${resultCode} ${resultMsg}`)) {
    hint = 'ONBID_API_KEY 값 또는 공공데이터포털 활용 신청 상태를 확인하세요.';
  } else if (status === 429 || /LIMIT|TRAFFIC|QUOTA/i.test(`${resultCode} ${resultMsg}`)) {
    hint = '온비드 API 호출 한도 또는 일시 제한 가능성이 있습니다. 잠시 후 다시 조회하세요.';
  } else if (message.includes('시간 초과')) {
    hint = '온비드 API 응답이 늦습니다. 조건을 줄이거나 잠시 후 다시 조회하세요.';
  } else if (status >= 500) {
    hint = '온비드 또는 공공데이터포털 쪽 일시 오류일 수 있습니다.';
  }
  return { status, resultCode, resultMsg, hint };
}

function onbidQueryDiagnostic(filters, items, totalCount, meta = {}) {
  const numOfRows = Number(meta.numOfRows || filters.numOfRows || ONBID_NUM_OF_ROWS_DEFAULT);
  const pageNo = Number(meta.pageNo || filters.pageNo || ONBID_PAGE_NO_MIN);
  const rawCount = Number.isFinite(Number(meta.rawCount)) ? Number(meta.rawCount) : items.length;
  const filteredOutCount = Number.isFinite(Number(meta.filteredOutCount))
    ? Number(meta.filteredOutCount)
    : Math.max(0, rawCount - items.length);
  const total = Number(totalCount || 0);
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, numOfRows)));
  const pvctLabel = { N: '입찰가능(N)', Y: '수의계약가능(Y)', ALL: '전체(N+Y)' }[filters.pvctTrgtYn] || filters.pvctTrgtYn;
  const appliedFilters = [
    filters.sido && `지역:${filters.sido}`,
    filters.signgu && `시군구:${filters.signgu}`,
    filters.query && `키워드:${filters.query}`,
    filters.bidStart && `시작:${filters.bidStart}`,
    filters.bidEnd && `종료:${filters.bidEnd}`,
    filters.prptDivCd && `재산유형:${filters.prptDivCd}`,
    filters.pvctTrgtYn && `조회대상:${pvctLabel}`,
  ].filter(Boolean);
  let hint = '온비드 API 조회와 화면 표시가 정상입니다. 세부 조회 버튼으로 원문 상세를 확인하세요.';
  if (filteredOutCount > 0) {
    hint = `온비드 원본 응답 ${rawCount}건 중 서버 재검증에서 ${filteredOutCount}건을 제외했습니다. 필터를 넓히거나 다음 페이지에서 이어 확인하세요.`;
  }
  if (!items.length) {
    hint = rawCount > 0
      ? `온비드 원본 응답 ${rawCount}건이 모두 서버 재검증에서 제외되었습니다. 필터를 넓히거나 이전/다음 페이지를 확인하세요.`
      : '결과가 없으면 지역/시군구/키워드/입찰기간/재산유형 조건을 하나씩 줄여 다시 조회하세요.';
  }
  if (meta.partial) {
    hint = `수의계약 대상 일부 조회가 실패해 성공한 응답만 표시했습니다. 잠시 후 다시 조회하세요. ${hint}`;
  }
  return {
    appliedFilters,
    totalCount: total,
    pageNo,
    numOfRows,
    totalPages,
    rawCount,
    filteredOutCount,
    mergedSources: Array.isArray(meta.mergedSources) ? meta.mergedSources : [],
    sourceTotalCounts: meta.sourceTotalCounts || null,
    partial: Boolean(meta.partial),
    upstreamErrors: Array.isArray(meta.upstreamErrors) ? meta.upstreamErrors : [],
    hint,
  };
}

const ONBID_FETCH_TIMEOUT_MS = 15_000;
const ONBID_DETAIL_ATTEMPT_TIMEOUT_MS = 9_000;
const ONBID_DETAIL_RETRY_DELAY_MS = 400;

function isRetryableOnbidError(error) {
  if (!error) return false;
  const message = String(error.message || '');
  if (message.includes('시간 초과')) return true;
  if (error.isOnbidUpstream) {
    const status = Number(error?.upstream?.status || 0);
    const resultCode = String(error?.upstream?.resultCode || '').trim();
    return status >= 500 || (status === 0 && !resultCode);
  }
  // fetch 단계의 네트워크 오류(AbortError 외 TypeError 등)는 일시 장애일 수 있어 재시도한다.
  return true;
}

async function fetchOnbid(endpoint, params, serviceKey, options = {}) {
  const url = new URL(endpoint);
  url.searchParams.set('serviceKey', serviceKey);
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  });

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : ONBID_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    if (!res.ok) {
      throw createOnbidUpstreamError('온비드 API 응답 오류', {
        status: res.status,
        resultCode: `HTTP_${res.status}`,
        resultMsg: text,
      });
    }

    try {
      const payload = JSON.parse(text);
      const header = payload?.response?.header || payload?.header || {};
      const resultCode = String(header.resultCode || '').trim();
      const resultMsg = String(header.resultMsg || header.resultMessage || '').trim();
      if (resultCode && !ONBID_SUCCESS_CODES.has(resultCode)) {
        throw createOnbidUpstreamError('온비드 API 결과 코드 오류', {
          status: res.status,
          resultCode,
          resultMsg,
        });
      }
      return payload;
    } catch (parseError) {
      if (parseError?.isOnbidUpstream) throw parseError;
      const xmlResultCode = xmlText(text, 'resultCode') || xmlText(text, 'returnReasonCode');
      const xmlResultMsg = xmlText(text, 'resultMsg') || xmlText(text, 'returnAuthMsg') || xmlText(text, 'errMsg');
      if (xmlResultCode && !ONBID_SUCCESS_CODES.has(xmlResultCode)) {
        throw createOnbidUpstreamError('온비드 API XML 결과 코드 오류', {
          status: res.status,
          resultCode: xmlResultCode,
          resultMsg: xmlResultMsg,
        });
      }
      return { rawXml: text };
    }
  } catch (e) {
    if (e.name === 'AbortError') throw createOnbidUpstreamError('온비드 API 응답 시간 초과');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// 온비드가 간헐적으로 응답을 붙잡는 경우(15초 타임아웃)를 줄이기 위해 짧은 백오프로 1회 자동 재시도한다.
async function fetchOnbidWithRetry(endpoint, params, serviceKey, options = {}) {
  const attempts = Math.max(1, Math.min(2, Number(options.attempts) || 2));
  const retryDelayMs = Number(options.retryDelayMs) >= 0 ? Number(options.retryDelayMs) : ONBID_DETAIL_RETRY_DELAY_MS;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetchOnbid(endpoint, params, serviceKey, options);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryableOnbidError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
  throw lastError;
}

async function fetchOnbidListPages(endpoint, baseParams, pvctTrgtYn, serviceKey) {
  if (pvctTrgtYn !== 'ALL') {
    const payload = await fetchOnbid(endpoint, { ...baseParams, pvctTrgtYn }, serviceKey);
    return { payloads: [{ source: pvctTrgtYn, payload }], errors: [] };
  }
  // pvctTrgtYn은 단일 값만 받으므로 ALL은 N·Y 두 번 조회 후 중복을 제거해 합친다.
  const targets = ['N', 'Y'];
  const settled = await Promise.allSettled(targets.map((flag) => fetchOnbid(endpoint, { ...baseParams, pvctTrgtYn: flag }, serviceKey)));
  const payloads = [];
  const errors = [];
  settled.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled') payloads.push({ source: targets[index], payload: outcome.value });
    else errors.push({ source: targets[index], ...safeOnbidDiagnostic(outcome.reason) });
  });
  if (!payloads.length) throw settled.find((outcome) => outcome.status === 'rejected')?.reason || createOnbidUpstreamError('온비드 API 조회 실패');
  return { payloads, errors };
}

function numberInRange(value, fallback, min, max) {
  const number = Number(String(value || '').replace(/[^0-9]/g, ''));
  if (!Number.isFinite(number) || number < min) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

app.get('/api/onbid/items', async (req, res) => {
  try {
    const key = requireOnbidKey(req, res);
    if (!key) return;

    const query = sanitizeOnbidParam(req.query.query || req.query.keyword, 60);
    const sido = sanitizeOnbidParam(req.query.sido || req.query.lctnSdnm, 30);
    const signgu = sanitizeOnbidParam(req.query.signgu || req.query.lctnSggnm, 30);
    const bidStart = sanitizeOnbidParam(req.query.bidPrdYmdStart, 8);
    const bidEnd = sanitizeOnbidParam(req.query.bidPrdYmdEnd, 8);
    const pageNo = String(numberInRange(req.query.pageNo, ONBID_PAGE_NO_MIN, ONBID_PAGE_NO_MIN, ONBID_PAGE_NO_MAX));
    const numOfRows = String(numberInRange(req.query.numOfRows, ONBID_NUM_OF_ROWS_DEFAULT, ONBID_NUM_OF_ROWS_MIN, ONBID_NUM_OF_ROWS_MAX));
    const prptDiv = parseOnbidPrptDivCd(req.query.prptDivCd);
    if (prptDiv.error) return res.status(400).json(errorBody(req, prptDiv.error));
    const prptDivCd = prptDiv.value;
    const pvctTrgtYn = parseOnbidPvctTrgtYn(req.query.pvctTrgtYn);

    const baseParams = {
      pageNo,
      numOfRows,
      resultType: 'json',
      prptDivCd,
      onbidCltrNm: query,
      lctnSdnm: sido,
      lctnSggnm: signgu,
      bidPrdYmdStart: bidStart,
      bidPrdYmdEnd: bidEnd,
    };
    const { payloads, errors: upstreamErrors } = await fetchOnbidListPages(ONBID_LIST_ENDPOINT, baseParams, pvctTrgtYn, key);

    const filters = { query, sido, signgu, bidStart, bidEnd, prptDivCd, pvctTrgtYn };
    const seenKeys = new Set();
    const rawItems = [];
    const sourceTotalCounts = {};
    let totalCount = 0;
    payloads.forEach(({ source, payload }) => {
      sourceTotalCounts[source] = onbidTotalCount(payload, 0);
      totalCount += sourceTotalCounts[source];
      onbidItemsFromResponse(payload).forEach((rawItem) => {
        const normalized = normalizeOnbidListItem(rawItem);
        const dedupeKey = onbidItemKey(normalized);
        if (dedupeKey) {
          if (seenKeys.has(dedupeKey)) return;
          seenKeys.add(dedupeKey);
        }
        rawItems.push(normalized);
      });
    });
    const rawCount = rawItems.length;
    const items = rawItems.filter((item) => onbidMatchesFilters(item, { query, sido, signgu, bidStart, bidEnd }));
    const filteredOutCount = Math.max(0, rawCount - items.length);
    const queryMeta = {
      rawCount,
      filteredOutCount,
      pageNo: Number(pageNo),
      numOfRows: Number(numOfRows),
      mergedSources: pvctTrgtYn === 'ALL' ? payloads.map(({ source }) => source) : [],
      sourceTotalCounts: pvctTrgtYn === 'ALL' ? sourceTotalCounts : null,
      partial: pvctTrgtYn === 'ALL' && upstreamErrors.length > 0,
      upstreamErrors,
    };
    const totalPages = Math.max(1, Math.ceil(totalCount / Math.max(1, Number(numOfRows))));
    return res.json({
      ok: true,
      count: items.length,
      rawCount,
      filteredOutCount,
      totalCount,
      totalPages,
      pageNo: Number(pageNo),
      numOfRows: Number(numOfRows),
      keyword: query,
      filters,
      diagnostic: onbidQueryDiagnostic(filters, items, totalCount, queryMeta),
      items,
      requestId: req.requestId,
    });
  } catch (e) {
    logException('onbid/items', req, e);
    return res.status(502).json(errorBody(req, '온비드 목록 조회 중 오류가 발생했습니다.', { upstream: safeOnbidDiagnostic(e) }));
  }
});

app.get('/api/onbid/detail', async (req, res) => {
  try {
    const key = requireOnbidKey(req, res);
    if (!key) return;

    const cltrNo = sanitizeOnbidParam(req.query.cltrNo || req.query.cltrMngNo, 40);
    const plnmNo = sanitizeOnbidParam(req.query.plnmNo, 40);
    const pbctNo = sanitizeOnbidParam(req.query.pbctNo || req.query.pbctCdtnNo, 40);
    if (!cltrNo && !plnmNo) return res.status(400).json(errorBody(req, '온비드 상세 조회에 필요한 물건번호가 없습니다.'));

    const detailParams = {
      pageNo: '1',
      numOfRows: '10',
      resultType: 'json',
      cltrMngNo: cltrNo || plnmNo,
      pbctCdtnNo: pbctNo,
    };
    const payload = await fetchOnbidWithRetry(ONBID_DETAIL_ENDPOINT, detailParams, key, {
      timeoutMs: ONBID_DETAIL_ATTEMPT_TIMEOUT_MS,
      attempts: 2,
    });

    const items = onbidItemsFromResponse(payload).map(normalizeOnbidDetailItem);
    return res.json({ ok: true, count: items.length, item: items[0] || null, detail: items[0] || null, items, requestId: req.requestId });
  } catch (e) {
    logException('onbid/detail', req, e);
    const diagnostic = safeOnbidDiagnostic(e);
    if (String(e?.message || '').includes('시간 초과')) {
      return res.status(502).json(errorBody(req, '온비드 상세 응답이 지연되어 자동 재시도 후에도 불러오지 못했습니다. 잠시 후 다시 시도하세요.', { upstream: diagnostic }));
    }
    return res.status(502).json(errorBody(req, '온비드 상세 조회 중 오류가 발생했습니다.', { upstream: safeOnbidDiagnostic(e) }));
  }
});

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validateFetchLookupInput(body = {}) {
  if (!isPlainObject(body)) return { error: '사건 조회 요청 형식이 올바르지 않습니다.' };
  const jiwonNm = typeof body.jiwonNm === 'string' ? body.jiwonNm.trim() : '';
  const saYear = ['string', 'number'].includes(typeof body.saYear) ? String(body.saYear).trim() : '';
  const saSer = ['string', 'number'].includes(typeof body.saSer) ? String(body.saSer).trim() : '';

  if (!jiwonNm || !saYear || !saSer) {
    return { error: '법원, 연도, 사건번호를 모두 입력하세요.' };
  }
  if (jiwonNm.length > 60) {
    return { error: '법원명을 올바르게 입력하세요.' };
  }
  const currentYear = new Date().getFullYear();
  if (!/^\d{4}$/.test(saYear)) {
    return { error: '사건연도는 4자리 숫자로 입력하세요.' };
  }
  if (Number(saYear) < 1900 || Number(saYear) > currentYear + 1) {
    return { error: '사건연도 범위를 확인해주세요.' };
  }
  if (!/^\d+$/.test(saSer)) {
    return { error: '사건번호는 숫자만 입력하세요.' };
  }
  if (saSer.length > 10 || Number(saSer) < 1) {
    return { error: '사건번호는 1~10자리 숫자로 입력하세요.' };
  }

  const court = courtSupport(jiwonNm);
  if (!court.supported) {
    return {
      error: '지원하지 않는 법원입니다. 법원 목록에서 다시 선택해주세요.',
      court,
    };
  }

  const itemNoRaw = body.itemNo ?? body.dspslGdsSeq ?? body.gdsSeq ?? body.maemulSer ?? '';
  const itemNoText = ['string', 'number'].includes(typeof itemNoRaw) ? String(itemNoRaw).trim() : '';
  if (itemNoText && !/^\d{1,3}$/.test(itemNoText)) {
    return { error: '물건번호는 1~3자리 숫자로 입력하세요.' };
  }
  const itemNo = itemNoText ? itemIdentity.normalizeItemNo(itemNoText) : '';
  if (itemNoText && !itemNo) return { error: '물건번호는 1~3자리 숫자로 입력하세요.' };

  return {
    value: { jiwonNm: court.normalized, saYear, saSer, itemNo },
    court,
  };
}

function fetchFailureStatus(result) {
  if (result?.status === 'blocked' || result?.reasonCode === 'IPCHECK_FALSE') return 503;
  if (result?.reasonCode === 'COURT_NOT_SUPPORTED') return 400;
  if (result?.reasonCode === 'CASE_NOT_FOUND_OR_EMPTY') return 404;
  return 502;
}

function documentFallback(reasonCode, message) {
  const textOnly = ['PDF_NO_TEXT', 'PDF_PASSWORD', 'PDF_INVALID', 'PDF_EXTRACT_FAILED', 'PDF_EXTRACT_TIMEOUT', 'PDF_TOO_LARGE', 'PDF_UNSUPPORTED_TYPE', 'TEXT_EMPTY', 'TEXT_TOO_SHORT'].includes(reasonCode);
  return {
    recommended: true,
    mode: textOnly ? 'text' : 'pdf_or_text',
    reasonCode,
    title: textOnly ? '텍스트 붙여넣기로 계속 분석' : 'PDF 업로드 또는 텍스트 붙여넣기로 분석',
    message: `${message} 등기부등본·매각물건명세서 원문을 텍스트로 붙여넣어 분석을 이어가세요.`,
    actions: textOnly
      ? [{ id: 'paste_text', label: '텍스트 붙여넣기로 분석' }]
      : [{ id: 'upload_pdf', label: 'PDF 업로드로 분석' }, { id: 'paste_text', label: '텍스트 붙여넣기로 분석' }],
  };
}

app.post('/api/fetch', async (req, res) => {
  try {
    const input = validateFetchLookupInput(req.body || {});
    if (input.error) {
      return res.status(400).json(errorBody(req, input.error, input.court ? { court: input.court } : {}));
    }
    const result = sanitizeFetchCaseResult(await fetchCase(input.value));
    if (result.status !== 'ok') {
      const reasonCode = result.reasonCode || 'LOOKUP_FAILED';
      return res.status(fetchFailureStatus(result)).json(errorBody(req, result.error || '사건 조회에 실패했습니다.', {
        reasonCode,
        blocked: result.status === 'blocked',
        retryAfterSeconds: result.retryAfterSeconds || null,
        diagnosis: result.diagnosis || null,
        fallback: result.fallback || null,
        raw: result,
        elapsed: result.elapsed,
        court: input.court,
      }));
    }
    const identity = itemIdentity.verifyItemIdentity(
      { court: result.court, caseNo: result.caseNo, itemNo: input.value.itemNo },
      {
        court: result.court,
        caseNo: result.caseNo,
        selectedItemNo: result.selectedItemNo,
        itemCount: result.itemCount,
        itemSelectionRequired: result.itemSelectionRequired,
      },
    );
    if (result.itemNotFound) {
      identity.status = 'mismatch';
      identity.matched = false;
      identity.reasons = [`요청한 물건번호 ${input.value.itemNo}이(가) 이 사건 물건 목록(${result.itemCount}개)에 없습니다.`];
    }
    result.itemIdentity = identity;
    return res.json({ ok: true, raw: result, identity, elapsed: result.elapsed, court: input.court, requestId: req.requestId });
  } catch (e) {
    logException('fetch', req, e);
    return res.status(500).json(errorBody(req, '사건 조회 중 오류가 발생했습니다.', {
      reasonCode: 'SERVER_ERROR',
      fallback: {
        recommended: true,
        mode: 'pdf_or_text',
        reasonCode: 'SERVER_ERROR',
        title: '사건번호 자동 조회를 계속할 수 없습니다',
        message: '조회 중 서버 오류가 발생했습니다. PDF 업로드 또는 텍스트 붙여넣기로 분석을 이어가세요.',
        actions: [
          { id: 'upload_pdf', label: 'PDF 업로드로 분석' },
          { id: 'paste_text', label: '텍스트 붙여넣기로 분석' },
        ],
      },
    }));
  }
});

function validateCaseDocumentsInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: '공고문 조회 요청 형식이 올바르지 않습니다.' };
  const court = typeof body.court === 'string' ? body.court.trim() : '';
  if (!court || court.length > 40) return { error: '법원명을 확인해주세요.' };
  const csNoRaw = typeof body.csNo === 'string' ? body.csNo.replace(/\s+/g, '') : '';
  const matched = csNoRaw.match(/^(\d{4})타경(\d{1,10})$/);
  if (!matched) return { error: '사건번호는 2024타경12345 형식으로 입력해주세요.' };
  const year = Number(matched[1]);
  if (year < 1980 || year > new Date().getFullYear() + 3) return { error: '사건 연도를 확인해주세요.' };
  const gdsSeqRaw = body.gdsSeq == null || body.gdsSeq === '' ? '1' : String(body.gdsSeq).trim();
  if (!/^\d{1,3}$/.test(gdsSeqRaw)) return { error: '물건 순번이 올바르지 않습니다.' };
  return { value: { court, csNo: `${matched[1]}타경${matched[2]}`, gdsSeq: gdsSeqRaw } };
}

app.post('/api/case-documents', async (req, res) => {
  try {
    const input = validateCaseDocumentsInput(req.body || {});
    if (input.error) {
      return res.status(400).json(errorBody(req, input.error, { reasonCode: 'INVALID_CASE_DOCUMENTS_INPUT' }));
    }
    const result = await fetchCaseDocuments(input.value);
    if (!result.ok) {
      const reasonCode = result.reasonCode || 'CASE_DOCUMENTS_FAILED';
      const status = result.blocked ? 503 : reasonCode === 'COURT_NOT_SUPPORTED' ? 400 : 502;
      return res.status(status).json(errorBody(req, result.error || '공고문 조회에 실패했습니다.', {
        reasonCode,
        blocked: Boolean(result.blocked),
        retryAfterSeconds: result.retryAfterSeconds || null,
        fallback: result.fallback || null,
        links: result.links || null,
        court: result.court || input.value.court,
        caseNo: result.caseNo || input.value.csNo,
      }));
    }
    return res.json({ ...result, requestId: req.requestId });
  } catch (e) {
    logException('case-documents', req, e);
    return res.status(500).json(errorBody(req, '공고문 조회 중 오류가 발생했습니다.'));
  }
});

function validateAnalyzeInput(body) {
  if (!isPlainObject(body)) return { error: '분석 요청 형식이 올바르지 않습니다.' };
  if ('raw' in body && !isPlainObject(body.raw)) return { error: '조회 원자료 형식이 올바르지 않습니다.' };
  if ('manual' in body && !isPlainObject(body.manual)) return { error: '직접 입력 자료 형식이 올바르지 않습니다.' };
  if ('region' in body && (typeof body.region !== 'string' || body.region.length > 40)) {
    return { error: '지역 구분 형식이 올바르지 않습니다.' };
  }
  if (body.raw && 'rights' in body.raw && !Array.isArray(body.raw.rights)) return { error: '권리 목록 형식이 올바르지 않습니다.' };
  if (body.raw && 'tenants' in body.raw && !Array.isArray(body.raw.tenants)) return { error: '임차인 목록 형식이 올바르지 않습니다.' };
  return { value: body };
}

app.post('/api/analyze', (req, res) => {
  try {
    const input = validateAnalyzeInput(req.body || {});
    if (input.error) return res.status(400).json(errorBody(req, input.error, { reasonCode: 'INVALID_ANALYZE_INPUT' }));
    const raw = input.value.raw || {};
    // 동일 물건임을 확인하지 못한 조회 결과로는 권리분석·수익률 산출을 진행하지 않는다.
    if (raw.itemSelectionRequired || raw.itemNotFound) {
      return res.status(409).json(errorBody(req, '다물건 사건입니다. 물건번호를 선택해 개별 물건을 확인한 뒤 권리분석을 실행하세요.', {
        reasonCode: 'ITEM_SELECTION_REQUIRED',
        itemCount: raw.itemCount || 0,
      }));
    }
    if (raw.itemIdentity?.status === 'mismatch' || (raw.requestedItemNo && raw.selectedItemNo && String(raw.requestedItemNo) !== String(raw.selectedItemNo))) {
      return res.status(409).json(errorBody(req, '선택한 물건번호와 조회 결과가 일치하지 않아 권리분석을 실행할 수 없습니다. 물건을 다시 조회하세요.', {
        reasonCode: 'ITEM_IDENTITY_MISMATCH',
      }));
    }
    const result = analyzeCase(input.value);
    result.integrity = {
      status: raw.itemIdentity?.status || (raw.itemCount ? (raw.selectedItemNo ? 'matched' : 'unconfirmed') : 'unverified'),
      itemNo: raw.selectedItemNo || '',
      itemCount: raw.itemCount || 0,
      source: raw.source || null,
      fetchedAt: raw.fetchedAt || null,
      rightsStatus: Array.isArray(raw.rights) && raw.rights.length ? 'provided' : 'unconfirmed',
      rightsNote: '등기부 권리 목록은 자동 조회되지 않습니다. 입력한 말소기준·특수권리만 반영했습니다.',
    };
    res.json({ ok: true, result, report: result, requestId: req.requestId });
  } catch (e) {
    logException('analyze', req, e);
    res.status(500).json(errorBody(req, '분석 중 오류가 발생했습니다.'));
  }
});

const PDF_ANALYZE_TEXT_LIMIT = 120_000;
const rawPdfBody = express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: MAX_PDF_BYTES });

function sanitizeUploadFilename(req) {
  const header = req.headers?.['x-file-name'];
  const rawValue = Array.isArray(header) ? header[0] : (header || req.query?.filename || '');
  let decoded = String(rawValue || '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch (_) {
    // 이미 디코딩된 파일명은 그대로 사용한다.
  }
  const base = decoded.split(/[\\/]/).pop().replace(/[<>`{}\u0000-\u001f]/g, '').trim();
  return base.slice(0, 120) || 'document.pdf';
}

function textDocumentPayload(text, { filename, source }, req) {
  const parsed = parseAuctionDocument(text, { filename, source });
  const truncated = text.length > PDF_ANALYZE_TEXT_LIMIT;
  const publicText = truncated ? text.slice(0, PDF_ANALYZE_TEXT_LIMIT) : text;
  return {
    ok: true,
    extraction: {
      filename,
      source,
      pages: null,
      totalPages: null,
      truncatedPages: false,
      textLength: text.length,
      text: publicText,
      truncated,
    },
    document: parsed.meta,
    warnings: parsed.warnings,
    raw: parsed.raw,
    requestId: req.requestId,
  };
}

app.post('/api/analyze/pdf', rawPdfBody, async (req, res) => {
  const filename = sanitizeUploadFilename(req);
  try {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const acceptedType = ['application/pdf', 'application/octet-stream'].includes(contentType);
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      const message = acceptedType
        ? 'PDF 파일 본문이 비어 있습니다. PDF 형식의 파일을 올려주세요.'
        : 'PDF 형식(application/pdf)의 파일 본문을 읽지 못했습니다. PDF 파일을 다시 선택해주세요.';
      return res.status(400).json(errorBody(req, message, { reasonCode: 'PDF_EMPTY', fallback: documentFallback('PDF_EMPTY', message) }));
    }
    const extracted = await extractPdfText(req.body);
    if (!extracted.ok) {
      logException('analyze/pdf:extract', req, new Error(extracted.code || 'PDF_EXTRACT_FAILED'));
      const status = extracted.code === 'PDF_TOO_LARGE' ? 413 : extracted.code === 'PDF_ENGINE_UNAVAILABLE' ? 500 : 422;
      return res.status(status).json(errorBody(req, extracted.error, {
        reasonCode: extracted.code,
        fallback: documentFallback(extracted.code, extracted.error),
      }));
    }
    if (!extracted.text || extracted.text.length < 10) {
      const message = 'PDF에서 분석할 수 있는 텍스트를 찾지 못했습니다. 스캔 이미지 PDF는 OCR을 지원하지 않으니 텍스트를 직접 붙여넣어 주세요.';
      return res.status(422).json(errorBody(req, message, { reasonCode: 'PDF_NO_TEXT', fallback: documentFallback('PDF_NO_TEXT', message) }));
    }
    const payload = textDocumentPayload(extracted.text, { filename, source: 'pdf' }, req);
    payload.extraction.pages = extracted.pages;
    payload.extraction.totalPages = extracted.totalPages;
    payload.extraction.truncatedPages = extracted.truncatedPages;
    if (extracted.truncatedPages) {
      payload.warnings.push(`전체 ${extracted.totalPages}쪽 중 앞부분 ${extracted.pages}쪽만 텍스트를 추출했습니다.`);
    }
    return res.json(payload);
  } catch (e) {
    logException('analyze/pdf', req, e);
    const message = 'PDF 분석 중 오류가 발생했습니다. 텍스트 붙여넣기로 분석을 이어가세요.';
    return res.status(500).json(errorBody(req, message, { reasonCode: 'PDF_EXTRACT_FAILED', fallback: documentFallback('PDF_EXTRACT_FAILED', message) }));
  }
});

app.post('/api/analyze/text', (req, res) => {
  try {
    const body = req.body || {};
    const text = String(body.text || '').replace(/\r\n?/g, '\n').trim();
    if (!text) {
      return res.status(400).json(errorBody(req, '분석할 문서 텍스트를 입력해주세요.', { reasonCode: 'TEXT_EMPTY', fallback: documentFallback('TEXT_EMPTY', '텍스트가 비어 있습니다.') }));
    }
    if (text.length < 10) {
      return res.status(400).json(errorBody(req, '분석할 수 있는 텍스트가 너무 짧습니다. 문서 원문을 더 붙여넣어 주세요.', { reasonCode: 'TEXT_TOO_SHORT', fallback: documentFallback('TEXT_TOO_SHORT', '텍스트가 너무 짧습니다.') }));
    }
    const filename = String(body.filename || '붙여넣은 텍스트').replace(/[<>`{}]/g, '').trim().slice(0, 80) || '붙여넣은 텍스트';
    return res.json(textDocumentPayload(text, { filename, source: 'text' }, req));
  } catch (e) {
    logException('analyze/text', req, e);
    return res.status(500).json(errorBody(req, '텍스트 분석 중 오류가 발생했습니다.'));
  }
});

app.use((req, res) => {
  res.status(404).json(errorBody(req, '찾을 수 없는 경로입니다.'));
});

app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    logException('unhandled:too_large', req, err);
    const message = '업로드 가능한 크기를 초과했습니다. PDF는 20MB 이하, 텍스트는 2MB 이하로 올려주세요.';
    const isPdfRoute = String(req.path || '').startsWith('/api/analyze/pdf');
    return res.status(413).json(errorBody(req, message, {
      reasonCode: isPdfRoute ? 'PDF_TOO_LARGE' : 'PAYLOAD_TOO_LARGE',
      ...(isPdfRoute ? { fallback: documentFallback('PDF_TOO_LARGE', message) } : {}),
    }));
  }
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json(errorBody(req, '요청 본문 형식이 올바르지 않습니다.', { reasonCode: 'INVALID_JSON' }));
  }
  logException('unhandled', req, err);
  res.status(500).json(errorBody(req, '서버 오류가 발생했습니다.'));
});

app.listen(PORT, () => {
  console.log(`${SERVICE_NAME} server listening on ${PORT}`);
});
