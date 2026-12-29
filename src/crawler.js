/**
 * 법원경매정보 크롤러 v3 — 직접 API 호출
 */

const BASE = 'https://www.courtauction.go.kr';
const {
  normalizeItemNo,
  minBidRatePct,
  discountRatePct,
} = require('./itemIdentity');

// 대법원 경매정보 selectCortOfcCdLst.on 공식 법원사무소 코드(60곳)와 1:1로 맞춘 표.
// 과거 코드(예: 천안지원 B000275, 대전 B000270, 울산 B000420)는 다른 법원을 가리켜 사건 조회가 404가 됐다.
const COURT_CODES = {
  '서울중앙지방법원': 'B000210',
  '서울동부지방법원': 'B000211',
  '서울서부지방법원': 'B000215',
  '서울남부지방법원': 'B000212',
  '서울북부지방법원': 'B000213',
  '의정부지방법원': 'B000214',
  '고양지원': 'B214807',
  '남양주지원': 'B214804',
  '인천지방법원': 'B000240',
  '부천지원': 'B000241',
  '수원지방법원': 'B000250',
  '성남지원': 'B000251',
  '여주지원': 'B000252',
  '평택지원': 'B000253',
  '안산지원': 'B250826',
  '안양지원': 'B000254',
  '춘천지방법원': 'B000260',
  '강릉지원': 'B000261',
  '원주지원': 'B000262',
  '속초지원': 'B000263',
  '영월지원': 'B000264',
  '청주지방법원': 'B000270',
  '충주지원': 'B000271',
  '제천지원': 'B000272',
  '영동지원': 'B000273',
  '대전지방법원': 'B000280',
  '홍성지원': 'B000281',
  '논산지원': 'B000282',
  '천안지원': 'B000283',
  '공주지원': 'B000284',
  '서산지원': 'B000285',
  '대구지방법원': 'B000310',
  '안동지원': 'B000311',
  '경주지원': 'B000312',
  '김천지원': 'B000313',
  '상주지원': 'B000314',
  '의성지원': 'B000315',
  '영덕지원': 'B000316',
  '포항지원': 'B000317',
  '대구서부지원': 'B000320',
  '부산지방법원': 'B000410',
  '부산지방법원 동부지원': 'B000412',
  '부산지방법원 서부지원': 'B000414',
  '울산지방법원': 'B000411',
  '창원지방법원': 'B000420',
  '마산지원': 'B000431',
  '진주지원': 'B000421',
  '통영지원': 'B000422',
  '밀양지원': 'B000423',
  '거창지원': 'B000424',
  '광주지방법원': 'B000510',
  '목포지원': 'B000511',
  '장흥지원': 'B000512',
  '순천지원': 'B000513',
  '해남지원': 'B000514',
  '전주지방법원': 'B000520',
  '군산지원': 'B000521',
  '정읍지원': 'B000522',
  '남원지원': 'B000523',
  '제주지방법원': 'B000530',
};

function compactCourtKey(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/지방법원/g, '')
    .replace(/법원/g, '')
    .replace(/지원/g, '지원');
}

const COURT_ALIASES = Object.fromEntries([
  ['서울중앙', '서울중앙지방법원'], ['중앙', '서울중앙지방법원'], ['서울중앙지법', '서울중앙지방법원'],
  ['서울동부', '서울동부지방법원'], ['동부', '서울동부지방법원'], ['서울동부지법', '서울동부지방법원'],
  ['서울서부', '서울서부지방법원'], ['서부', '서울서부지방법원'], ['서울서부지법', '서울서부지방법원'],
  ['서울남부', '서울남부지방법원'], ['남부', '서울남부지방법원'], ['서울남부지법', '서울남부지방법원'],
  ['서울북부', '서울북부지방법원'], ['북부', '서울북부지방법원'], ['서울북부지법', '서울북부지방법원'],
  ['의정부', '의정부지방법원'], ['인천', '인천지방법원'], ['수원', '수원지방법원'], ['춘천', '춘천지방법원'],
  ['대전', '대전지방법원'], ['청주', '청주지방법원'], ['대구', '대구지방법원'], ['부산', '부산지방법원'],
  ['울산', '울산지방법원'], ['창원', '창원지방법원'], ['광주', '광주지방법원'], ['전주', '전주지방법원'], ['제주', '제주지방법원'],
  ['대구서부', '대구서부지원'], ['대구서부지원', '대구서부지원'],
  ['부산동부', '부산지방법원 동부지원'], ['부산동부지원', '부산지방법원 동부지원'], ['동부지원', '부산지방법원 동부지원'],
  ['부산서부', '부산지방법원 서부지원'], ['부산서부지원', '부산지방법원 서부지원'], ['서부지원', '부산지방법원 서부지원'],
  ...Object.keys(COURT_CODES).flatMap((court) => {
    const compact = compactCourtKey(court);
    const short = compact.replace(/지원$/, '');
    return [[court, court], [compact, court], [short, court]];
  }),
]);

const HEADERS = {
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  'Content-Type': 'application/json;charset=UTF-8',
  'Origin': BASE,
  'Referer': `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml`,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'X-Requested-With': 'XMLHttpRequest',
};

const WARMUP_URL = `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml&pgjId=159M00`;
const WARMUP_HEADERS = {
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  'Referer': `${BASE}/`,
  'User-Agent': HEADERS['User-Agent'],
  'Upgrade-Insecure-Requests': '1',
};
const SESSION_TTL_MS = 5 * 60 * 1000;
const WARMUP_TIMEOUT_MS = 12_000;
const BLOCK_RETRY_AFTER_SECONDS = 3600;
const session = { cookies: new Map(), warmedAt: 0, lastError: '' };
let inflightWarmup = null;
const CALL_TIMEOUT_MS = 12_000;
const SESSION_EXPIRED_HTTP_STATUSES = [401, 403];

const FAILURE_MESSAGES = {
  IPCHECK_FALSE: '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false).',
  UPSTREAM_TIMEOUT: '대법원 경매정보 조회 응답이 시간 초과되었습니다.',
  UPSTREAM_HTTP_ERROR: '대법원 경매정보 API가 오류 응답을 반환했습니다.',
  INVALID_RESPONSE: '대법원 경매정보 API 응답을 해석할 수 없습니다.',
  NETWORK_ERROR: '대법원 경매정보 서버에 연결하지 못했습니다.',
  CASE_NOT_FOUND_OR_EMPTY: '해당 법원·사건번호의 사건을 찾지 못했거나 물건 정보가 비어 있습니다.',
  COURT_NOT_SUPPORTED: '지원하지 않는 법원명입니다.',
  API_EXCEPTION: '사건 조회 중 예기치 않은 오류가 발생했습니다.',
};

const FALLBACK_GUIDANCE = '등기부등본·매각물건명세서·감정평가서 PDF 파일을 업로드하거나 문서 텍스트를 붙여넣으면 사건번호 조회 없이도 같은 권리분석으로 바로 이어갈 수 있습니다.';

function crawlerError(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function parseSetCookieHeaders(response) {
  const headers = response?.headers;
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    const list = headers.getSetCookie();
    if (Array.isArray(list) && list.length) return list;
  }
  if (typeof headers.get === 'function') {
    const single = headers.get('set-cookie');
    if (single) return [single];
  }
  if (Array.isArray(headers['set-cookie'])) return headers['set-cookie'];
  if (typeof headers['set-cookie'] === 'string') return [headers['set-cookie']];
  return [];
}

function storeCookies(setCookieLines) {
  setCookieLines.forEach((line) => {
    const first = String(line || '').split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) return;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) return;
    if (!value) session.cookies.delete(name);
    else session.cookies.set(name, value);
  });
}

function cookieHeader() {
  return [...session.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function resetSession() {
  session.cookies.clear();
  session.warmedAt = 0;
  session.lastError = '';
  inflightWarmup = null;
  ITEM_DETAIL_CACHE.clear();
}

async function warmupSession({ force = false } = {}) {
  if (!force && session.warmedAt && session.cookies.size && Date.now() - session.warmedAt < SESSION_TTL_MS) {
    return { warmed: true, cached: true, cookieCount: session.cookies.size };
  }
  // 동시에 들어온 조회가 각자 워밍업을 때리지 않도록 진행 중인 워밍업을 공유한다.
  if (inflightWarmup) return inflightWarmup;
  inflightWarmup = (async () => {
    const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WARMUP_TIMEOUT_MS);
  try {
    const res = await fetch(WARMUP_URL, { method: 'GET', headers: WARMUP_HEADERS, signal: controller.signal });
    storeCookies(parseSetCookieHeaders(res));
    await res.text().catch(() => '');
    if (!res.ok) {
      session.lastError = `세션 초기화 응답 오류 (HTTP ${res.status})`;
      return { warmed: false, status: res.status, cookieCount: session.cookies.size, error: session.lastError };
    }
    session.warmedAt = Date.now();
    session.lastError = '';
    return { warmed: true, cached: false, status: res.status, cookieCount: session.cookies.size };
    } catch (e) {
      session.lastError = e.name === 'AbortError' ? '세션 초기화 시간 초과' : '세션 초기화 네트워크 오류';
      return { warmed: false, cookieCount: session.cookies.size, error: session.lastError };
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inflightWarmup = null;
  });
  return inflightWarmup;
}

function isIpBlockedPayload(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const data = payload.data;
  if (data && typeof data === 'object') {
    if (data.ipcheck === false || data.ipcheck === 'false' || data.ipcheck === 'N' || data.ipcheck === 0) return true;
    if (data.ipcheck === true || data.ipcheck === 'true') return false;
  }
  const message = String(payload.message || payload.error || payload.msg || '');
  return /ipcheck|ip\s*차단|접속\s*차단|과도한\s*접속|비정상적\s*접속|보안정책|차단되었|차단\s*되었/.test(message.toLowerCase());
}

function buildFallback(reasonCode, errorMessage) {
  const blocked = reasonCode === 'IPCHECK_FALSE';
  const extra = blocked ? {
    retryAfterSeconds: BLOCK_RETRY_AFTER_SECONDS,
    retryHint: '같은 IP에서 반복 호출하면 차단이 연장될 수 있어 자동으로 재시도하지 않습니다. 약 1시간 후 다시 시도하세요.',
  } : {};
  return {
    recommended: true,
    mode: 'pdf_or_text',
    reasonCode,
    title: blocked ? '대법원 자동 조회 일시 차단' : '사건번호 자동 조회를 계속할 수 없습니다',
    message: `${errorMessage} ${FALLBACK_GUIDANCE}`,
    actions: [
      { id: 'upload_pdf', label: 'PDF 업로드로 분석' },
      { id: 'paste_text', label: '텍스트 붙여넣기로 분석' },
    ],
    ...extra,
  };
}

function normalizeCourtName(name) {
  const raw = String(name || '').trim();
  if (!raw) return '';
  if (COURT_CODES[raw]) return raw;
  const compact = compactCourtKey(raw);
  if (COURT_ALIASES[raw]) return COURT_ALIASES[raw];
  if (COURT_ALIASES[compact]) return COURT_ALIASES[compact];
  if (COURT_CODES[`${raw}지방법원`]) return `${raw}지방법원`;
  if (COURT_CODES[`${raw}지원`]) return `${raw}지원`;
  const found = compact
    ? Object.keys(COURT_CODES).find((court) => court.includes(raw) || compactCourtKey(court).includes(compact))
    : '';
  return found || raw;
}

function courtSupport(name) {
  const input = String(name || '').trim();
  const normalized = normalizeCourtName(input);
  const code = COURT_CODES[normalized] || '';
  return {
    input,
    normalized,
    supported: Boolean(code),
    code,
  };
}

function buildFailureHints(reason, { courtName, csNo, cortOfcCd }) {
  let hints = [
    '법원명, 사건연도, 사건번호가 맞는지 먼저 확인하세요.',
    '대법원 사이트에서 취하·정지·종국·매각완료 사건은 조회 구조가 다를 수 있습니다.',
    '일부 사건은 물건번호 또는 내부 사건번호 매칭이 필요해 자동 조회가 실패할 수 있습니다.',
  ];
  if (reason === 'IPCHECK_FALSE') {
    hints = [
      '대법원 경매정보 사이트가 같은 IP의 자동 호출을 일시 차단했습니다(ipcheck=false).',
      '차단 중 반복 호출하면 차단이 연장될 수 있어 자동으로 재시도하지 않습니다. 약 1시간 후 다시 시도하세요.',
      '지금은 PDF 업로드 또는 텍스트 붙여넣기 분석으로 바로 전환하세요.',
    ];
  } else if (reason === 'UPSTREAM_TIMEOUT' || reason === 'NETWORK_ERROR' || reason === 'UPSTREAM_HTTP_ERROR' || reason === 'INVALID_RESPONSE') {
    hints.push('대법원 경매정보 사이트 응답 지연/차단이면 잠시 후 다시 시도하거나 PDF 업로드·텍스트 붙여넣기로 전환하세요.');
  } else {
    hints.push('대법원 경매정보 사이트에서 찾을 수 없으면 PDF 업로드 또는 텍스트 붙여넣기로 분석하세요.');
  }
  return { reason, courtName, csNo, cortOfcCd, hints };
}

async function callApi(path, payload) {
  const url = `${BASE}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    const headers = { ...HEADERS };
    const cookie = cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal });
    storeCookies(parseSetCookieHeaders(res));
    if (!res.ok) {
      throw crawlerError('UPSTREAM_HTTP_ERROR', `법원경매정보 API 응답 오류 (HTTP ${res.status})`, { httpStatus: res.status, apiPath: path });
    }
    let data;
    try {
      data = await res.json();
    } catch (_) {
      throw crawlerError('INVALID_RESPONSE', '법원경매정보 API 응답을 해석할 수 없습니다.', { apiPath: path });
    }
    if (isIpBlockedPayload(data)) {
      throw crawlerError('IPCHECK_FALSE', FAILURE_MESSAGES.IPCHECK_FALSE, { retryAfterSeconds: BLOCK_RETRY_AFTER_SECONDS, apiPath: path });
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') {
      throw crawlerError('UPSTREAM_TIMEOUT', `법원경매정보 API 응답 시간 초과 (${path})`, { apiPath: path });
    }
    if (e.code) throw e;
    throw crawlerError('NETWORK_ERROR', `법원경매정보 API 호출 실패: ${e.message || e}`, { apiPath: path });
  } finally {
    clearTimeout(timer);
  }
}

function markFailure(result, reasonCode, { courtName, csNo, cortOfcCd, detail = '' } = {}) {
  const message = FAILURE_MESSAGES[reasonCode] || FAILURE_MESSAGES.API_EXCEPTION;
  result.status = reasonCode === 'IPCHECK_FALSE' ? 'blocked' : 'error';
  result.reasonCode = reasonCode;
  result.error = message;
  result.diagnosis = buildFailureHints(reasonCode, { courtName, csNo, cortOfcCd });
  result.fallback = buildFallback(reasonCode, message);
  if (reasonCode === 'IPCHECK_FALSE') result.retryAfterSeconds = BLOCK_RETRY_AFTER_SECONDS;
  if (detail) result.diagnosis.detail = detail;
  return result;
}

function pickLatestGoods(goods) {
  const list = Array.isArray(goods) ? goods.filter((item) => item && typeof item === 'object') : [];
  if (!list.length) return null;
  return [...list].sort((a, b) => String(a.dspslDxdyYmd || '').localeCompare(String(b.dspslDxdyYmd || '')))[list.length - 1] || list[0];
}

// 회차별 최저매각가격 필드 중 현재 유효한 가장 낮은 회차의 금액을 고른다.
function pickLowestPrice(obj) {
  if (!obj || typeof obj !== 'object') return 0;
  for (const key of ['fothPbancLwsDspslPrc', 'thrdPbancLwsDspslPrc', 'scndPbancLwsDspslPrc', 'fstPbancLwsDspslPrc', 'dspslAmt']) {
    const n = Number(obj[key]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function joinCourtObjectAddress(obj) {
  if (!obj || typeof obj !== 'object') return '';
  if (obj.userSt) return String(obj.userSt).trim();
  return [obj.adongSdNm, obj.adongSggNm, obj.adongEmdNm, obj.adongRiNm, obj.rprsLtnoAddr, obj.bldNm]
    .filter(Boolean)
    .join(' ')
    .trim();
}

function pushScheduleRow(result, item) {
  if (!item || typeof item !== 'object') return;
  const itemNo = normalizeItemNo(item.dspslGdsSeq ?? item.dspslObjctSeq ?? item.maemulSer);
  const row = [
    formatYmd(item.dxdyYmd),
    item.dxdyHm ? `${String(item.dxdyHm).substring(0, 2)}:${String(item.dxdyHm).substring(2)}` : '',
    item.dxdyPlcNm || '',
    getDxdyKndName(item.auctnDxdyKndCd),
    getDxdyRsltName(item.auctnDxdyRsltCd),
    formatMoney(item.fstPbancLwsDspslPrc || item.lwsDspslPrc),
    itemNo,
  ];
  const key = row.join('|');
  if (result._scheduleKeys.has(key)) return;
  result._scheduleKeys.add(key);
  result.schedule.push(row);
}

function toAmount(value) {
  const n = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

// 사건 조회 응답의 물건 목록(dlt_dspslGdsDspslObjctLst)과 물건 개체 목록(dlt_rletCsDspslObjctLst)을
// 물건번호(dspslGdsSeq ↔ dspslObjctSeq)로 1:1 결합한다. 사건 단위 응답에서 임의의 물건 하나를
// '최신 회차'로 골라 쓰면 감정가·최저가·유찰횟수가 다른 물건의 값과 섞이므로 물건별로 분리한다.
function buildCaseItems({ goodsList = [], objectsList = [], deadlines = [] } = {}) {
  // 물건 상세의 물건번호는 목록(maemulSer)과 같은 dspslObjctSeq 기준이다.
  // 감정평가 그룹(dlt_dspslGdsDspslObjctLst)은 일괄매각에서 여러 개체가 같은 평가를 공유하므로
  // 개체번호(dspslObjctSeq)로 맞춰야 목록의 물건번호와 1:1이 된다.
  const goodsBySeq = new Map();
  goodsList.filter((item) => item && typeof item === 'object').forEach((goods, index) => {
    // 물건번호 필드가 빠진 단일 물건 응답은 1번으로 보정한다(실제 응답에는 dspslObjctSeq가 있다).
    const seq = normalizeItemNo(goods.dspslObjctSeq ?? goods.dspslGdsSeq) || String(index + 1);
    const prev = goodsBySeq.get(seq);
    if (!prev || String(goods.dspslDxdyYmd || '') >= String(prev.dspslDxdyYmd || '')) goodsBySeq.set(seq, goods);
  });
  const objectsBySeq = new Map();
  objectsList.filter((item) => item && typeof item === 'object').forEach((obj, index) => {
    const seq = normalizeItemNo(obj.dspslObjctSeq ?? obj.dspslGdsSeq) || String(index + 1);
    if (!objectsBySeq.has(seq)) objectsBySeq.set(seq, obj);
  });
  const deadlinesBySeq = new Map();
  deadlines.filter((item) => item && typeof item === 'object').forEach((deadline) => {
    const seq = normalizeItemNo(deadline.dspslObjctSeq ?? deadline.dspslGdsSeq);
    const ymd = deadline.userLstprdYmd || deadline.dstrtDemnLstprdYmd;
    if (seq && ymd && !deadlinesBySeq.has(seq)) deadlinesBySeq.set(seq, ymd);
  });

  const seqs = [];
  goodsList.forEach((goods, index) => {
    if (!goods || typeof goods !== 'object') return;
    const seq = normalizeItemNo(goods.dspslObjctSeq ?? goods.dspslGdsSeq) || String(index + 1);
    if (seq && !seqs.includes(seq)) seqs.push(seq);
  });
  objectsList.forEach((obj, index) => {
    if (!obj || typeof obj !== 'object') return;
    const seq = normalizeItemNo(obj.dspslObjctSeq ?? obj.dspslGdsSeq) || String(index + 1);
    if (seq && !seqs.includes(seq)) seqs.push(seq);
  });
  seqs.sort((a, b) => Number(a) - Number(b));

  const items = seqs.map((seq) => {
    const gd = goodsBySeq.get(seq) || {};
    const obj = objectsBySeq.get(seq) || {};
    const appraisalAmount = toAmount(gd.aeeEvlAmt) || toAmount(obj.aeeEvlAmt);
    const minPrice = pickLowestPrice(gd) || pickLowestPrice(obj);
    const saleDateRaw = String(gd.dspslDxdyYmd || obj.dspslDxdyYmd || '');
    const dnumRaw = Number(gd.dspslDxdyDnum || obj.dspslDxdyDnum || 0);
    // dspslDxdyDnum은 대법원 물건상세 flbdNcnt와 같은 유찰횟수다(회차-1이 아니다).
    const failCount = Number.isFinite(dnumRaw) && dnumRaw > 0 ? Math.floor(dnumRaw) : 0;
    const depositRate = gd.prchDposRate ?? obj.prchDposRate ?? '';
    const deadlineYmd = deadlinesBySeq.get(seq) || '';
    return {
      itemNo: seq,
      dspslGdsSeq: seq,
      dspslObjctSeq: seq,
      // 대법원 응답의 dspslGdsSeq는 평가그룹(일괄매각 묶음) 번호다. 일괄매각이면 여러 물건번호가
      // 같은 gdsGroupSeq·감정가(묶음 전체 기준)를 공유하고 dspslGdsRmk에 '일괄매각' 문구가 내려온다.
      gdsGroupSeq: normalizeItemNo(gd.dspslGdsSeq) || '',
      maemulSer: seq,
      objectSeq: seq,
      remark: String(gd.dspslGdsRmk || obj.dspslGdsRmk || '').trim(),
      saleScheduled: Boolean(saleDateRaw),
      appraisalAmount,
      minPrice,
      minBidRatePct: minBidRatePct(appraisalAmount, minPrice),
      discountRatePct: discountRatePct(appraisalAmount, minPrice),
      saleDate: formatYmd(saleDateRaw),
      saleDateRaw,
      attemptNo: failCount,
      failCount,
      depositRate: depositRate === '' ? '' : `${depositRate}%`,
      usage: getUsageName(
        gd.lclDspslGdsLstUsgCd || obj.lclDspslGdsLstUsgCd,
        gd.mclDspslGdsLstUsgCd || obj.mclDspslGdsLstUsgCd,
        gd.sclDspslGdsLstUsgCd || obj.sclDspslGdsLstUsgCd,
      ),
      address: joinCourtObjectAddress(obj) || joinCourtObjectAddress(gd),
      buildingName: obj.bldNm || gd.bldNm || '',
      buildingDetail: obj.bldDtlDts || gd.bldDtlDts || '',
      landCategory: gd.jimokList || '',
      area: obj.areaList || gd.areaList || '',
      status: obj.ultmtNm || '',
      dividendDeadline: formatYmd(deadlineYmd),
      dividendDeadlineRaw: deadlineYmd,
      lclDspslGdsLstUsgCd: gd.lclDspslGdsLstUsgCd || obj.lclDspslGdsLstUsgCd || '',
      mclDspslGdsLstUsgCd: gd.mclDspslGdsLstUsgCd || obj.mclDspslGdsLstUsgCd || '',
      sclDspslGdsLstUsgCd: gd.sclDspslGdsLstUsgCd || obj.sclDspslGdsLstUsgCd || '',
      dspslUsgNm: gd.auctnGdsUsgCd ? getUsageName(gd.lclDspslGdsLstUsgCd, gd.mclDspslGdsLstUsgCd) : (obj.auctnLstNm || ''),
    };
  });

  // 일괄매각 표시: 같은 평가그룹(gdsGroupSeq)을 공유하는 물건번호 묶음과 일괄매각 문구를 대조한다.
  const groups = new Map();
  items.forEach((item) => {
    if (!item.gdsGroupSeq) return;
    if (!groups.has(item.gdsGroupSeq)) groups.set(item.gdsGroupSeq, []);
    groups.get(item.gdsGroupSeq).push(item);
  });
  items.forEach((item) => {
    const members = item.gdsGroupSeq ? (groups.get(item.gdsGroupSeq) || [item]) : [item];
    const sharedGroup = members.length > 1;
    const sameAppraisal = sharedGroup && new Set(members.map((m) => m.appraisalAmount)).size === 1;
    const remarked = members.some((m) => /일괄매각/.test(m.remark || ''));
    item.groupItemCount = members.length;
    item.groupItemNos = members.map((m) => m.itemNo);
    item.batchSale = sharedGroup && (remarked || sameAppraisal);
    item.batchSaleBasis = item.batchSale
      ? [remarked ? '일괄매각 문구' : '', sameAppraisal ? '공유 감정가' : ''].filter(Boolean).join(' · ')
      : '';
  });
  return items;
}

async function populateCase(result, { courtName, cortOfcCd, csNo, itemNo = '' }) {
  result.basic = {};
  result.rights = [];
  result.tenants = [];
  result.schedule = [];
  result.interested = [];
  result.objects = [];
  result.items = [];
  result.rawApis = {};
  result._scheduleKeys = new Set();
  delete result._internalCsNo;

  result.debug.steps.push(`[1/3] 사건내역 조회: ${courtName} ${csNo}`);
  const searchData = await callApi('/pgj/pgj15A/selectAuctnCsSrchRslt.on', { dma_srchCsDtlInf: { cortOfcCd, csNo } });
  result.rawApis.search = searchData;

  const searchStatus = Number(searchData?.status);
  if (!searchData || typeof searchData !== 'object' || searchStatus !== 200 || !searchData.data || typeof searchData.data !== 'object') {
    markFailure(result, 'CASE_NOT_FOUND_OR_EMPTY', { courtName, csNo, cortOfcCd });
    if (searchData?.message) result.diagnosis.upstreamMessage = String(searchData.message).slice(0, 120);
    result.debug.steps.push(`사건내역 없음: status=${searchData?.status ?? '-'}, message=${searchData?.message || '-'}`);
    return;
  }

  const d = searchData.data;
  const bas = d.dma_csBasInf && typeof d.dma_csBasInf === 'object' ? d.dma_csBasInf : null;
  if (bas) {
    result.basic = {
      '사건번호': bas.userCsNo || bas.csNo || csNo,
      '사건명': bas.csNm || '',
      '법원': [bas.cortOfcNm, bas.cortSptNm && bas.cortSptNm !== bas.cortOfcNm ? bas.cortSptNm : ''].filter(Boolean).join(' ') || courtName,
      '담당계': bas.cortAuctnJdbnNm || '',
      '접수일자': formatYmd(bas.csRcptYmd),
      '경매개시일': formatYmd(bas.csCmdcYmd),
      '청구금액': formatMoney(bas.clmAmt),
      '종국결과': bas.ultmtDvsCd === '000' ? '미종국' : (bas.ultmtDvsCd || ''),
      '담당계전화': bas.jdbnTelno || '',
      '집행관실전화': bas.execrCsTelno || '',
    };
    if (bas.csProgStatCd === '0002100001') result.basic['진행상태'] = '진행 중';
    result._internalCsNo = bas.csNo || '';
  }

  const goodsList = Array.isArray(d.dlt_dspslGdsDspslObjctLst)
    ? d.dlt_dspslGdsDspslObjctLst.filter((item) => item && typeof item === 'object')
    : [];
  const objectsList = Array.isArray(d.dlt_rletCsDspslObjctLst)
    ? d.dlt_rletCsDspslObjctLst.filter((item) => item && typeof item === 'object')
    : [];
  const deadlines = Array.isArray(d.dlt_dstrtDemnLstprdDts) ? d.dlt_dstrtDemnLstprdDts : [];
  const items = buildCaseItems({ goodsList, objectsList, deadlines });
  const requestedItemNo = normalizeItemNo(itemNo);
  const selected = requestedItemNo
    ? (items.find((item) => item.itemNo === requestedItemNo) || null)
    : (items.length === 1 ? items[0] : null);
  const itemSelectionRequired = !selected && items.length > 1;

  result.items = items;
  result.itemCount = items.length;
  result.selectedItemNo = selected ? selected.itemNo : '';
  result.requestedItemNo = requestedItemNo;
  result.itemSelectionRequired = itemSelectionRequired;
  result.itemNotFound = Boolean(requestedItemNo && !selected);
  result.dataNotes = {
    rights: '대법원 사건내역 조회는 등기부 권리 목록을 제공하지 않습니다. 권리 항목은 미확인 상태이며 등기부등본·매각물건명세서로 입력해야 합니다.',
    tenants: '이해관계인·임차인 목록은 사건 단위 응답이라 물건별 구분이 제공되지 않습니다.',
    items: '감정가·최저가·유찰횟수는 물건번호별 사건내역 응답 기준입니다. 일괄매각 물건은 여러 물건번호가 같은 평가그룹(dspslGdsSeq)과 묶음 전체 감정가를 공유합니다.',
  };

  if (selected) {
    result.basic['물건번호'] = selected.itemNo;
    result.basic['물건 수'] = `${items.length}개`;
    result.basic['물건종별'] = selected.usage;
    result.basic['소재지'] = selected.address;
    result.basic['감정평가액'] = formatMoney(selected.appraisalAmount);
    result.basic['최저매각가격'] = formatMoney(selected.minPrice);
    result.basic['매각기일'] = selected.saleDate;
    result.basic['입찰보증금률'] = selected.depositRate;
    result.basic['유찰횟수'] = `${selected.failCount}회`;
    if (selected.dividendDeadline) result.basic['배당요구종기'] = selected.dividendDeadline;
    result.objects = items;
    result.selectedItem = selected;
    result.debug.steps.push(`물건 선택: 물건번호 ${selected.itemNo} / 전체 ${items.length}개`);
  } else if (items.length > 1) {
    result.basic['물건 수'] = `${items.length}개`;
    result.objects = items;
    result.debug.steps.push(`다물건 사건: 물건 ${items.length}개 — 물건번호 선택 필요`);
  } else {
    result.objects = items;
    result.debug.steps.push('물건목록 없음: 사건은 있으나 물건 데이터가 비어 있음');
  }

  if (!result.basic['배당요구종기'] && deadlines.length && deadlines[0]) {
    const deadline = deadlines[0].userLstprdYmd || deadlines[0].dstrtDemnLstprdYmd;
    if (deadline) result.basic['배당요구종기'] = formatYmd(deadline);
  }

  if (Array.isArray(d.dlt_rletCsIntrpsLst)) {
    result.interested = d.dlt_rletCsIntrpsLst
      .filter((p) => p && typeof p === 'object')
      .map((p) => ({ type: p.auctnIntrpsDvsNm || '', name: p.intrpsNm || '', seq: p.intrpsSeq }));
    result.tenants = result.interested
      .filter((p) => String(p.type).includes('임차'))
      .map((p) => ({ '임차인': p.name }));
  }

  // 사건내역 응답에 포함된 기일내역을 먼저 반영해 별도 기일 API 실패 시에도 일정이 비지 않게 한다.
  if (Array.isArray(d.dlt_rletCsGdsDtsDxdyInf)) {
    d.dlt_rletCsGdsDtsDxdyInf.forEach((item) => pushScheduleRow(result, item));
  }

  result.debug.steps.push(`[2/3] 기일내역 조회`);
  try {
    const dxdyData = await callApi('/pgj/pgj15A/selectCsDtlDxdyDts.on', { dma_srchDlvrOfdocDts: { cortOfcCd, csNo: result._internalCsNo || csNo, srchFlag: 'F' } });
    result.rawApis.schedule = dxdyData;
    if (dxdyData?.data && typeof dxdyData.data === 'object') {
      const lists = [dxdyData.data.dlt_rletCsGdsDtsDxdyInf, dxdyData.data.dlt_csDtlDxdyDts, dxdyData.data.dlt_dxdyInf].filter(Array.isArray);
      for (const lst of lists) lst.forEach((item) => pushScheduleRow(result, item));
    }
  } catch (e) {
    if (e.code === 'IPCHECK_FALSE') throw e;
    result.debug.steps.push(`기일내역 조회 실패: ${e.message} (무시하고 계속)`);
  }

  result.debug.steps.push(`[3/3] 문건/송달내역 조회`);
  try {
    const delvData = await callApi('/pgj/pgj15A/selectDlvrOfdocDtsDtl.on', { dma_srchDlvrOfdocDts: { cortOfcCd, csNo: result._internalCsNo || csNo, srchFlag: 'F' } });
    result.rawApis.delivery = delvData;
  } catch (e) {
    if (e.code === 'IPCHECK_FALSE') throw e;
    result.debug.steps.push(`송달내역 조회 실패: ${e.message} (무시)`);
  }

  // 선택한 물건이 있으면 그 물건의 기일 행만 남긴다(물건번호가 없는 행은 공통 행으로 유지).
  if (selected) {
    result.schedule = result.schedule.filter((row) => !row[6] || row[6] === selected.itemNo);
  }
  result.debug.steps.push(`✓ 완료`);
}

// 대법원 물건상세(PGJ15B)의 flbdNcnt·감정가·최저가는 해당 물건번호의 공식 값이다.
// 사건내역의 dspslDxdyDnum은 재매각 이력 등으로 공식 유찰횟수와 어긋나는 사건이 있어
// (예: 천안지원 2024타경4291 1번은 dnum=4지만 공식 flbdNcnt=3, 매각기일 목록 yuchalCnt=3),
// 물건상세 flbdNcnt를 유찰횟수의 유일한 기준으로 삼는다. 물건상세 결과는 짧게 캐시해
// 물건번호 선택 전 목록 보정과 선택 후 상세 보정이 같은 값을 쓰도록 한다.
const ITEM_DETAIL_CACHE_TTL_MS = 10 * 60 * 1000;
const ITEM_DETAIL_CACHE = new Map();
const ITEM_LIST_ENRICH_MAX_ITEMS = 10;
const ITEM_LIST_ENRICH_CONCURRENCY = 3;

function todayYmdKst() {
  if (/^\d{8}$/.test(String(process.env.COURT_TODAY_YMD || ''))) return String(process.env.COURT_TODAY_YMD);
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
}

async function fetchItemDetail({ cortOfcCd, csNo, itemNo }) {
  const cacheKey = `${cortOfcCd}|${csNo}|${itemNo}`;
  const cached = ITEM_DETAIL_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < ITEM_DETAIL_CACHE_TTL_MS) return cached.value;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  let value = null;
  try {
    const headers = {
      ...HEADERS,
      Referer: `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ151F00.xml&pgjId=151F00`,
      'sc-userid': 'SYSTEM',
    };
    const cookie = cookieHeader();
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(`${BASE}/pgj/pgj15B/selectAuctnCsSrchRslt.on`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dma_srchGdsDtlSrch: { csNo, cortOfcCd, dspslGdsSeq: itemNo, pgmId: 'PGJ151F01', srchInfo: {} } }),
      signal: controller.signal,
    });
    if (res.ok) {
      const payload = await res.json().catch(() => null);
      const dx = payload?.data?.dma_result?.dspslGdsDxdyInfo;
      if (dx && typeof dx === 'object' && Object.keys(dx).length) value = dx;
    }
  } catch (_) {
    value = null;
  } finally {
    clearTimeout(timer);
  }
  ITEM_DETAIL_CACHE.set(cacheKey, { at: Date.now(), value });
  return value;
}

// 물건상세의 공식 값(유찰횟수 flbdNcnt·감정가·최저가)을 물건 항목에 반영하고
// 선택된 물건이면 기본정보(basic)에도 함께 반영한다.
function applyOfficialItemDetail(result, item, dx) {
  if (!item || !dx) return {};
  const detail = {};
  if (Number.isFinite(Number(dx.flbdNcnt)) && Number(dx.flbdNcnt) >= 0) {
    const officialFail = Math.floor(Number(dx.flbdNcnt));
    item.failCount = officialFail;
    item.attemptNo = officialFail;
    item.officialFailCount = true;
    detail.failCount = officialFail;
  }
  const officialAppraisal = toAmount(dx.aeeEvlAmt);
  if (officialAppraisal > 0) {
    item.appraisalAmount = officialAppraisal;
    detail.appraisalAmount = officialAppraisal;
  }
  const officialMin = pickLowestPrice(dx);
  if (officialMin > 0) {
    item.minPrice = officialMin;
    detail.minPrice = officialMin;
  }
  if (officialAppraisal > 0 || officialMin > 0) {
    item.minBidRatePct = minBidRatePct(item.appraisalAmount, item.minPrice);
    item.discountRatePct = discountRatePct(item.appraisalAmount, item.minPrice);
  }
  const selected = normalizeItemNo(result.selectedItemNo) === normalizeItemNo(item.itemNo);
  if (selected) {
    if (detail.failCount !== undefined) result.basic['유찰횟수'] = `${detail.failCount}회`;
    if (detail.appraisalAmount !== undefined) result.basic['감정평가액'] = formatMoney(detail.appraisalAmount);
    if (detail.minPrice !== undefined) result.basic['최저매각가격'] = formatMoney(detail.minPrice);
  }
  return detail;
}

async function enrichSelectedItemFromDetail(result, { cortOfcCd, csNo }) {
  const itemNo = normalizeItemNo(result.selectedItemNo);
  const selected = Array.isArray(result.items) ? result.items.find((item) => item.itemNo === itemNo) : null;
  if (!itemNo || !selected) return;
  const internalCsNo = result._internalCsNo || csNo;
  const dx = await fetchItemDetail({ cortOfcCd, csNo: internalCsNo, itemNo });
  if (!dx) return;
  const detail = applyOfficialItemDetail(result, selected, dx);
  if (Object.keys(detail).length) {
    result.officialItemDetail = { ...detail, source: '대법원 물건상세(PGJ15B)' };
    result.debug.steps.push(`공식 물건상세 보정: ${Object.entries(detail).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  // 같은 사건의 다른 물건도 상세 캐시에 있으면 함께 맞춘다(물건번호 선택 목록과 단건 상세의 유찰횟수 통일).
  for (const item of Array.isArray(result.items) ? result.items : []) {
    if (item === selected) continue;
    const cached = ITEM_DETAIL_CACHE.get(`${cortOfcCd}|${internalCsNo}|${item.itemNo}`);
    if (cached?.value) applyOfficialItemDetail(result, item, cached.value);
  }
}

// 물건번호를 아직 고르지 않은 다물건 사건에서, 현재 매각기일이 남아 있는 물건 수가 적으면(10개 이하)
// 물건상세를 병렬로 제한 조회해 목록의 유찰횟수·금액도 공식 값으로 맞춘다.
// 59개 물건처럼 큰 사건은 호출을 늘리지 않고, 선택한 물건만 상세로 보정한다.
async function enrichItemListFromDetail(result, { cortOfcCd, csNo }) {
  const items = Array.isArray(result.items) ? result.items : [];
  if (items.length <= 1 || items.length > ITEM_LIST_ENRICH_MAX_ITEMS) return;
  const internalCsNo = result._internalCsNo || csNo;
  const today = todayYmdKst();
  const targets = items.filter((item) => item.saleScheduled && String(item.saleDateRaw || '') >= today);
  if (!targets.length) return;
  let cursor = 0;
  let enriched = 0;
  async function worker() {
    while (cursor < targets.length) {
      const item = targets[cursor++];
      const dx = await fetchItemDetail({ cortOfcCd, csNo: internalCsNo, itemNo: item.itemNo });
      if (!dx) continue;
      if (Object.keys(applyOfficialItemDetail(result, item, dx)).length) enriched += 1;
    }
  }
  await Promise.all(Array.from({ length: Math.min(ITEM_LIST_ENRICH_CONCURRENCY, targets.length) }, worker));
  if (enriched) result.debug.steps.push(`물건번호 선택 전 공식 물건상세 보정: ${enriched}/${targets.length}개`);
}

async function fetchCase(saYear, saSer, jiwonNm, itemNo = '') {
  if (saYear && typeof saYear === 'object') {
    const payload = saYear;
    saYear = payload.saYear;
    saSer = payload.saSer;
    jiwonNm = payload.jiwonNm;
    itemNo = payload.itemNo ?? payload.dspslGdsSeq ?? payload.gdsSeq ?? payload.maemulSer ?? itemNo;
  }

  const startedAt = Date.now();
  const courtName = normalizeCourtName(jiwonNm);
  const cortOfcCd = COURT_CODES[courtName];
  const csNo = `${saYear}타경${saSer}`;
  const result = {
    caseNo: csNo,
    court: courtName,
    requestedCourt: jiwonNm,
    cortOfcCd,
    fetchedAt: new Date().toISOString(),
    status: 'ok',
    reasonCode: '',
    error: '',
    fallback: null,
    basic: {},
    rights: [],
    tenants: [],
    schedule: [],
    interested: [],
    objects: [],
    items: [],
    itemCount: 0,
    selectedItemNo: '',
    requestedItemNo: normalizeItemNo(itemNo),
    itemSelectionRequired: false,
    itemNotFound: false,
    source: {
      provider: '대법원 법원경매정보',
      url: WARMUP_URL,
      fetchedAt: new Date().toISOString(),
    },
    rawApis: {},
    debug: { steps: [] },
  };

  if (!cortOfcCd) {
    markFailure(result, 'COURT_NOT_SUPPORTED', { courtName, csNo, cortOfcCd });
    result.error = `지원하지 않는 법원명입니다: ${jiwonNm}`;
    result.debug.steps.push(`법원 코드 없음: ${jiwonNm}`);
    result.elapsed = `${Date.now() - startedAt}ms`;
    return result;
  }

  try {
    const warm = await warmupSession();
    result.debug.steps.push(warm.warmed
      ? `세션 워밍업 완료 (쿠키 ${warm.cookieCount || 0}개${warm.cached ? ', 캐시' : ''})`
      : `세션 워밍업 실패: ${warm.error || '알 수 없음'} (조회 계속 시도)`);

    try {
      await populateCase(result, { courtName, cortOfcCd, csNo, itemNo });
    } catch (e) {
      const expired = e.code === 'UPSTREAM_HTTP_ERROR' && SESSION_EXPIRED_HTTP_STATUSES.includes(Number(e.httpStatus));
      if (!expired) throw e;
      // 세션 쿠키가 만료돼 401/403이 오면 세션을 강제로 재발급하고 한 번만 다시 시도한다.
      result.debug.steps.push(`세션 만료 의심(HTTP ${e.httpStatus}): 세션 재발급 후 1회 재시도`);
      const rewarm = await warmupSession({ force: true });
      result.debug.steps.push(rewarm.warmed ? '세션 재발급 완료' : `세션 재발급 실패: ${rewarm.error || '알 수 없음'}`);
      await populateCase(result, { courtName, cortOfcCd, csNo, itemNo });
    }
    // 단일 물건 사건은 dnum이 공식 flbdNcnt와 일치(실제 사례 확인)하므로, 물건번호 선택이 필요한
    // 다물건 사건에서만 물건상세를 1회 추가 확인해 선택 물건 값을 공식 값으로 보정한다.
    if (result.status === 'ok' && result.selectedItemNo && result.itemCount > 1) {
      await enrichSelectedItemFromDetail(result, { cortOfcCd, csNo });
    } else if (result.status === 'ok' && result.itemCount > 1) {
      await enrichItemListFromDetail(result, { cortOfcCd, csNo });
    }
  } catch (e) {
    const reasonCode = e.code || 'API_EXCEPTION';
    markFailure(result, reasonCode, { courtName, csNo, cortOfcCd });
    if (reasonCode === 'IPCHECK_FALSE') {
      resetSession();
      result.debug.steps.push('IPCHECK_FALSE 차단 감지: 자동 재시도 중단, 세션 초기화');
    } else {
      result.debug.steps.push(`EXCEPTION[${reasonCode}]: ${e.message}`);
    }
    console.error('[crawler] error:', reasonCode, e.message);
  }
  delete result._scheduleKeys;
  result.source = { ...(result.source || {}), fetchedAt: result.fetchedAt };
  result.elapsed = `${Date.now() - startedAt}ms`;
  return result;
}

function formatYmd(ymd) {
  if (!ymd) return '';
  const s = String(ymd);
  if (s.length === 8) return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
  return s;
}

function formatMoney(n) {
  if (n == null || n === '') return '';
  const num = Number(n);
  if (isNaN(num) || num === 0) return '0원';
  return num.toLocaleString('ko-KR') + '원';
}

function getUsageName(lcl, mcl, scl) {
  // 대법원 경매 물건종별 코드표(대/중/소분류). 확인된 코드만 매핑하고 나머지는 '부동산'으로 둔다.
  const sclCodes = { '20104': '아파트', '20105': '연립주택', '20106': '다세대주택', '21101': '근린생활시설' };
  const mclCodes = { '10100': '대지', '20100': '주거용건물', '20200': '상업용건물', '21100': '근린생활시설' };
  const lclCodes = { '10000': '토지', '20000': '건물', '30000': '차량및운송장비', '40000': '기타' };
  return sclCodes[String(scl || '').trim()]
    || mclCodes[String(mcl || '').trim()]
    || lclCodes[String(lcl || '').trim()]
    || '부동산';
}

function getDxdyKndName(cd) {
  const codes = { '01': '매각기일', '02': '매각결정기일', '03': '심문기일', '04': '낙찰허가결정' };
  return codes[cd] || cd || '';
}

function getDxdyRsltName(cd) {
  const codes = { '002': '유찰', '003': '매각', '004': '변경', '005': '연기', '006': '취하', '007': '정지', '008': '속행', '009': '기각' };
  return codes[cd] || cd || '';
}

function listCourts() {
  return Object.entries(COURT_CODES).map(([name, code]) => ({ name, code }));
}

module.exports = {
  fetchCase,
  COURT_CODES,
  normalizeCourtName,
  courtSupport,
  listCourts,
  warmupSession,
  resetSession,
  isIpBlockedPayload,
  buildFallback,
  WARMUP_URL,
  getSessionCookie: cookieHeader,
};
