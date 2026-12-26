/**
 * 대법원 경매정보 무료 공고문 3종 조회 (서버 전용).
 *
 * - 사용자가 화면에서 '무료 공고문 불러오기'를 눌렀을 때만 호출된다(사건 조회 직후 자동 호출 금지).
 * - 같은 세션(쿠키)에서 물건상세(매각물건명세서 요약) → 현황조사서 → 감정평가서 메타 순서로 호출한다.
 * - 호출 간 최소 1.5초 간격, 사건별 인메모리 TTL 캐시, ipcheck=false 차단 시 503 + 공식 링크 폴백.
 * - 물건상세 응답의 csPicLst(사진 base64)는 버리고 필요한 필드만 추린다.
 * - 매각물건명세서 PDF(임차인 표·배당요구·인수주의)와 감정평가서 PDF 원본은
 *   공식 뷰어 링크로 안내한다. reCAPTCHA 우회·자동 다운로드는 하지 않는다.
 */

const BASE = 'https://www.courtauction.go.kr';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SEED_URL = `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ151F00.xml&pgjId=151F00`;
const OFFICIAL_SEARCH_URL = SEED_URL;
const APPRAISAL_VIEWER_BASE = 'https://ca.kapanet.or.kr/view';

const CALL_INTERVAL_MS = 1500;
const CALL_TIMEOUT_MS = 20_000;
const WARMUP_TIMEOUT_MS = 12_000;
const SESSION_TTL_MS = 5 * 60 * 1000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const BLOCK_COOLDOWN_MS = 10 * 60 * 1000;

const { COURT_CODES, courtSupport, isIpBlockedPayload } = require('./crawler');

const STATUS_LABELS = {
  '00083001': '위치 및 주위환경',
  '00083003': '교통상황',
  '00083004': '인접 도로상태',
  '00083005': '인접 도로상태',
  '00083006': '이용상태',
  '00083008': '토지의 형상 및 이용상태',
  '00083009': '토지의 형상 및 이용상태',
  '00083011': '토지이용계획 및 제한상태',
  '00083013': '이용현황',
  '00083014': '공부와의 차이',
  '00083015': '건물의 구조',
  '00083017': '설비내역',
  '00083026': '기타참고사항(임대관계 등)',
};

const rdg = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function textBlock(value) {
  return String(value ?? '')
    .replace(/\r/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function unwrapList(value) {
  if (!Array.isArray(value) || !value.length) return [];
  if (Array.isArray(value[0])) return unwrapList(value[0]);
  return value.filter((item) => item && typeof item === 'object');
}

function formatYmdHyphen(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (digits.length !== 8) return '';
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

function formatLooseDate(value) {
  const s = rdg(value);
  if (!s) return '';
  const digits = s.replace(/[^0-9]/g, '');
  if (digits.length === 8) return formatYmdHyphen(digits);
  const m = s.match(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  return s;
}

function toAmount(value) {
  const n = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function pickLowestPrice(dx) {
  for (const key of ['fothPbancLwsDspslPrc', 'thrdPbancLwsDspslPrc', 'scndPbancLwsDspslPrc', 'fstPbancLwsDspslPrc', 'aeeEvlAmt']) {
    const n = toAmount(dx?.[key]);
    if (n > 0) return n;
  }
  return 0;
}

function monthsBetween(startDate, endDate) {
  if (!startDate || !endDate) return null;
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  if (![sy, sm, sd, ey, em, ed].every((n) => Number.isFinite(n))) return null;
  let months = (ey - sy) * 12 + (em - sm);
  if (ed < sd) months -= 1;
  return months;
}

// "2023.5.22.경매개시결정" → { date: '2023-05-22', type: '경매개시결정', manualType: '기타' }
function parseFirstPriority(raw) {
  const s = rdg(raw);
  if (!s) return null;
  const m = s.match(/(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*\.?\s*(.*)$/);
  if (!m) return { date: '', type: s, manualType: '기타', raw: s };
  const date = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  const type = rdg(m[4]).replace(/^[-·:]\s*/, '') || '기타';
  let manualType = '기타';
  if (/근저당/.test(type)) manualType = '근저당권';
  else if (/저당/.test(type)) manualType = '저당권';
  else if (/가압류/.test(type)) manualType = '가압류';
  else if (/압류/.test(type)) manualType = '압류';
  else if (/담보가등기/.test(type)) manualType = '담보가등기';
  else if (/전세권/.test(type)) manualType = '전세권';
  return { date, type, manualType, raw: s };
}

function statusItemsFrom(detailResult) {
  const items = unwrapList(detailResult?.aeeWevlMnpntLst);
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const code = rdg(item.aeeWevlMnpntItmCd);
    const content = textBlock(item.aeeWevlMnpntCtt);
    if (!content) continue;
    out.push({ code, label: STATUS_LABELS[code] || code || '감정 요항', text: content });
    seen.add(code);
  }
  // 같은 코드가 여러 행이면 라벨 순서를 유지한 채 원래 순서를 그대로 둔다.
  return out;
}

function objectsFrom(detailResult) {
  return unwrapList(detailResult?.gdsDspslObjctLst).map((obj) => ({
    seq: obj.dspslObjctSeq ?? null,
    kind: obj.auctnLstDvsCd === '02' ? '건물' : obj.auctnLstDvsCd === '01' ? '토지' : '',
    address: rdg(obj.userPrintSt) || [obj.adongSdNm, obj.adongSggNm, obj.adongEmdNm, obj.rprsLtnoAddr].filter(Boolean).join(' '),
    landCategory: rdg(obj.ldcgDts),
    area: rdg(obj.objctArDts),
    buildingName: rdg(obj.bldNm),
    buildingDetail: rdg(obj.bldDtlDts),
    appraisalAmount: toAmount(obj.aeeEvlAmt),
  }));
}

function presentedOutsideFrom(detailResult) {
  return unwrapList(detailResult?.gdsNotSugtBldLsstAll)
    .map((item) => ({
      usage: rdg(item.etcUsgCtt),
      structure: rdg(item.bldStrcDts),
      area: rdg(item.bldArDts),
      appraisalAmount: toAmount(item.evlAmt),
      note: rdg(item.sugtBsdsBldRmk),
    }))
    .filter((item) => item.usage || item.structure || item.area || item.appraisalAmount || item.note);
}

function normalizeDetail(json, ctx) {
  const data = json && typeof json === 'object' ? json.data : null;
  const result = data && typeof data === 'object' ? data.dma_result : null;
  if (!result || typeof result !== 'object') {
    return { availability: 'error', error: '물건상세 응답이 비어 있습니다.' };
  }
  const dx = result.dspslGdsDxdyInfo && typeof result.dspslGdsDxdyInfo === 'object' ? result.dspslGdsDxdyInfo : {};
  const base = result.csBaseInfo && typeof result.csBaseInfo === 'object' ? result.csBaseInfo : {};
  const hasViewerParams = Boolean(rdg(dx.orvParam) && rdg(dx.dspslGdsSpcfcEcdocId));
  const availability = hasViewerParams ? 'open' : 'not_yet';
  const saleDate = formatYmdHyphen(dx.dspslDxdyYmd);
  const firstPriority = parseFirstPriority(dx.tprtyRnkHypthcStngDts);
  const statusItems = statusItemsFrom(result);
  const objects = objectsFrom(result);
  const presentedOutside = presentedOutsideFrom(result);
  const bidHistory = unwrapList(result.gdsDspslDxdyLst).map((row) => ({
    date: formatYmdHyphen(row.dxdyYmd),
    result: row.auctnDxdyRsltCd === '002' ? '유찰' : row.auctnDxdyRsltCd === '003' ? '매각' : rdg(row.auctnDxdyRsltCd),
    price: toAmount(row.tsLwsDspslPrc || row.dspslAmt || row.lwsDspslPrc),
  })).filter((row) => row.date);
  const dividendDeadline = formatYmdHyphen(unwrapList(result.dstrtDemnInfo)[0]?.dstrtDemnLstprdYmd);

  return {
    availability,
    summary: {
      caseNo: rdg(base.userCsNo) || ctx.csNo,
      courtName: rdg(base.cortOfcNm) || rdg(dx.cortOfcNm) || ctx.courtName,
      internalCsNo: rdg(base.csNo) || rdg(dx.csNo),
      firstPriority,
      firstPriorityRaw: rdg(dx.tprtyRnkHypthcStngDts),
      nonExtinguishedRights: textBlock(dx.ndstrcRghCtt),
      statutorySuperficies: textBlock(dx.sprfcExstcDts),
      note: textBlock(dx.gdsSpcfcRmk),
      specialSaleCondition: textBlock(dx.dspslGdsRmk),
      writtenDate: formatYmdHyphen(dx.gdsSpcfcWrtYmd),
      saleDate,
      appraisalAmount: toAmount(dx.aeeEvlAmt),
      minPrice: pickLowestPrice(dx),
      failCount: Number.isFinite(Number(dx.flbdNcnt)) ? Number(dx.flbdNcnt) : 0,
      dividendDeadline,
      hasViewerParams,
      statusItems,
      objects,
      presentedOutside,
      bidHistory,
      viewerUrl: OFFICIAL_SEARCH_URL,
      viewerNote: '매각물건명세서 임차인 표(보증금·배당요구·인수주의)는 공식 사이트에서 이 사건을 검색해 매각물건명세서 버튼으로 원문(PDF)을 확인하세요.',
    },
  };
}

function normalizeSurvey(json) {
  const data = json && typeof json === 'object' ? json.data : null;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { availability: 'not_yet', summary: null };
  }
  const mng = data.dma_curstExmnMngInf && typeof data.dma_curstExmnMngInf === 'object' ? data.dma_curstExmnMngInf : {};
  const rlets = unwrapList(data.dlt_ordTsRlet);
  const tenantsRaw = unwrapList(data.dlt_ordTsLserLtn);
  const hasSurvey = Boolean(rdg(mng.exmnDtDts) || rdg(mng.exmndcRcptnYmd) || rlets.length || tenantsRaw.length);
  if (!hasSurvey) return { availability: 'not_yet', summary: null };

  const occupancy = rlets.map((row) => ({
    address: rdg(row.printSt) || [row.adongSdNm, row.adongSggNm, row.adongEmdNm, row.rprsLtnoAddr].filter(Boolean).join(' '),
    possession: textBlock(row.gdsPossCtt),
    tenantCount: Number.isFinite(Number(row.lesCnt)) ? Number(row.lesCnt) : 0,
    note: textBlock(row.rletLstRmk),
  }));

  const tenants = tenantsRaw.map((row) => ({
    name: rdg(row.lserNm || row.lesNm || row.hrmNm || row.ordTsLserNm || row.tenantNm || row.leseeNm),
    moveIn: formatLooseDate(row.mvinDtlCtt || row.mvinYmd || row.mvinDtDts),
    fixed: formatLooseDate(row.rgstryCrtcpCfmtnCtt || row.crtcpCfmtnCtt || row.fixedYmd),
    deposit: rdg(row.lesDposDts || row.lesDposAmt || row.deposit),
    rent: rdg(row.mmrntAmtDts || row.mmrntAmt || row.rent),
    part: textBlock(row.lesPartCtt || row.lesPart),
    note: textBlock(row.lesDtsRmk || row.rmk),
  }));

  return {
    availability: 'open',
    summary: {
      surveyDateTime: rdg(mng.exmnDtDts),
      receivedDate: formatYmdHyphen(mng.exmndcRcptnYmd),
      sentDate: formatYmdHyphen(mng.exmndcSndngYmd),
      occupancyNote: textBlock(mng.printRltnDts || mng.lstPossRltnDts),
      occupancy,
      tenantCount: tenants.length,
      tenants,
    },
  };
}

function buildAppraisalViewerUrl({ courtCode, internalCsNo, round, reportNo, writtenDateRaw }) {
  const courtNo = String(courtCode || '').replace(/^B/, '');
  const written = String(writtenDateRaw || '').replace(/[^0-9]/g, '');
  if (!courtNo || !internalCsNo || !reportNo || written.length !== 8) return '';
  return `${APPRAISAL_VIEWER_BASE}/${encodeURIComponent(courtNo)}/${encodeURIComponent(internalCsNo)}/${encodeURIComponent(String(round || 1))}/${encodeURIComponent(reportNo)}/${written}`;
}

function normalizeAppraisal(json, ctx, detailSummary) {
  const data = json && typeof json === 'object' ? json.data : null;
  const inf = data && typeof data === 'object' && data.dma_ordTsIndvdAeeWevlInf && typeof data.dma_ordTsIndvdAeeWevlInf === 'object'
    ? data.dma_ordTsIndvdAeeWevlInf
    : null;
  const hasAppraisal = Boolean(inf && (rdg(inf.dspslPrcCrtrYmd) || rdg(inf.aeeWevlNo) || rdg(inf.wrtYmd)));
  if (!hasAppraisal) return { availability: 'not_yet', summary: null };

  const priceBaseDate = formatYmdHyphen(inf.dspslPrcCrtrYmd);
  const saleDate = detailSummary?.saleDate || '';
  const priceBaseMonthsElapsed = monthsBetween(priceBaseDate, saleDate);
  const round = Number(inf.ordTsCnt) || 1;

  return {
    availability: 'open',
    summary: {
      priceBaseDate,
      surveyDate: formatYmdHyphen(inf.exmnYmd),
      writtenDate: formatYmdHyphen(inf.wrtYmd),
      reportNo: rdg(inf.aeeWevlNo),
      round,
      saleDate,
      priceBaseMonthsElapsed,
      priceBaseStale: priceBaseMonthsElapsed !== null && priceBaseMonthsElapsed >= 12,
      objects: detailSummary?.objects || [],
      statusItems: detailSummary?.statusItems || [],
      presentedOutside: detailSummary?.presentedOutside || [],
      viewerUrl: buildAppraisalViewerUrl({
        courtCode: ctx.courtCode,
        internalCsNo: detailSummary?.internalCsNo || '',
        round,
        reportNo: rdg(inf.aeeWevlNo),
        writtenDateRaw: inf.wrtYmd,
      }),
      viewerNote: '감정평가서 뷰어가 reCAPTCHA를 요구하면 자동으로 우회하지 않습니다. 공식 사이트에서 직접 열람하거나 PDF를 업로드해 주세요.',
    },
  };
}

// ── 세션·레이트리밋 ───────────────────────────────────────────────────────────
const session = { cookies: new Map(), warmedAt: 0, blockedUntil: 0 };
const cache = new Map();
let callIntervalMs = CALL_INTERVAL_MS;
let cacheTtlMs = CACHE_TTL_MS;
let lastCallAt = 0;
let callChain = Promise.resolve();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function docError(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function storeCookies(res) {
  const headers = res?.headers;
  let list = [];
  if (headers && typeof headers.getSetCookie === 'function') {
    const value = headers.getSetCookie();
    if (Array.isArray(value)) list = value;
  }
  if (!list.length && headers && typeof headers.get === 'function') {
    const single = headers.get('set-cookie');
    if (single) list = [single];
  }
  list.forEach((line) => {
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
}

// 모든 대법원 호출을 한 줄로 세워 최소 callIntervalMs 간격을 보장한다.
function scheduleUpstream(fn) {
  const run = callChain.then(async () => {
    const wait = lastCallAt ? Math.max(0, callIntervalMs - (Date.now() - lastCallAt)) : 0;
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    return fn();
  });
  callChain = run.then(() => undefined, () => undefined);
  return run;
}

async function warmupSession(force = false) {
  if (!force && session.warmedAt && Date.now() - session.warmedAt < SESSION_TTL_MS && session.cookies.size) return;
  await scheduleUpstream(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WARMUP_TIMEOUT_MS);
    try {
      const res = await fetch(SEED_URL, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ko-KR,ko;q=0.9',
          Referer: `${BASE}/`,
          'User-Agent': UA,
        },
        signal: controller.signal,
      });
      storeCookies(res);
      await res.text().catch(() => '');
      if (!res.ok) throw docError('UPSTREAM_HTTP_ERROR', `대법원 경매정보 세션 초기화 오류 (HTTP ${res.status})`);
      session.warmedAt = Date.now();
    } catch (e) {
      if (e.code) throw e;
      if (e.name === 'AbortError') throw docError('UPSTREAM_TIMEOUT', '대법원 경매정보 세션 초기화 시간 초과');
      throw docError('NETWORK_ERROR', `대법원 경매정보 세션 초기화 실패: ${e.message || e}`);
    } finally {
      clearTimeout(timer);
    }
  });
}

async function postCourt(path, payload, extraHeaders = {}, referer = SEED_URL) {
  if (Date.now() < session.blockedUntil) {
    throw docError('IPCHECK_FALSE', '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false).', { blocked: true });
  }
  return scheduleUpstream(async () => {
    if (Date.now() < session.blockedUntil) {
      throw docError('IPCHECK_FALSE', '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false).', { blocked: true });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
    try {
      const headers = {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        'Content-Type': 'application/json;charset=UTF-8',
        Origin: BASE,
        Referer: referer,
        'User-Agent': UA,
        'X-Requested-With': 'XMLHttpRequest',
        ...extraHeaders,
      };
      const cookie = cookieHeader();
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      storeCookies(res);
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch (_) {}
      if (isIpBlockedPayload(json)) {
        session.blockedUntil = Date.now() + BLOCK_COOLDOWN_MS;
        resetSession();
        throw docError('IPCHECK_FALSE', '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false).', { blocked: true });
      }
      if (!res.ok) throw docError('UPSTREAM_HTTP_ERROR', `법원경매정보 API 응답 오류 (HTTP ${res.status})`, { httpStatus: res.status, apiPath: path });
      if (!json || typeof json !== 'object') throw docError('INVALID_RESPONSE', '법원경매정보 API 응답을 해석할 수 없습니다.', { apiPath: path });
      return json;
    } catch (e) {
      if (e.code) throw e;
      if (e.name === 'AbortError') throw docError('UPSTREAM_TIMEOUT', `법원경매정보 API 응답 시간 초과 (${path})`, { apiPath: path });
      throw docError('NETWORK_ERROR', `법원경매정보 API 호출 실패: ${e.message || e}`, { apiPath: path });
    } finally {
      clearTimeout(timer);
    }
  });
}

function courtCodeFromValue(value) {
  const target = rdg(value).toUpperCase();
  if (!target) return '';
  if (/^B[0-9A-Z]{6}$/.test(target)) {
    return Object.values(COURT_CODES).includes(target) ? target : '';
  }
  return courtSupport(value).code || '';
}

function courtNameFromCode(code) {
  const found = Object.entries(COURT_CODES).find(([, value]) => value === code);
  return found ? found[0] : '';
}

function linkFallback() {
  return {
    title: '대법원 자동 조회 일시 차단',
    message: '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false). 공식 사이트에서 사건을 검색해 공고문을 확인하세요.',
    links: [{ label: '법원경매정보에서 사건 검색', url: OFFICIAL_SEARCH_URL }],
  };
}

function blockedResult(court, caseNo) {
  const retryAfterSeconds = Math.max(1, Math.ceil((session.blockedUntil - Date.now()) / 1000));
  return {
    ok: false,
    blocked: true,
    reasonCode: 'IPCHECK_FALSE',
    error: '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false). 잠시 후 다시 시도하거나 공식 사이트에서 문서를 확인하세요.',
    retryAfterSeconds,
    court,
    caseNo,
    fallback: linkFallback(),
    links: { officialSearch: OFFICIAL_SEARCH_URL, saleSpecViewer: OFFICIAL_SEARCH_URL, appraisalViewer: '' },
  };
}

/**
 * @param {{court: string, csNo: string, gdsSeq?: string}} input court는 법원명(천안지원·서울중앙 등) 또는 법원 코드(B000283)
 */
async function fetchCaseDocuments(input = {}) {
  const courtInput = rdg(input.court);
  const courtCode = courtCodeFromValue(courtInput);
  const caseNo = rdg(input.csNo).replace(/\s+/g, '');
  const gdsSeq = /^\d{1,3}$/.test(rdg(input.gdsSeq)) ? rdg(input.gdsSeq) : '1';

  if (!courtCode) {
    return {
      ok: false,
      reasonCode: 'COURT_NOT_SUPPORTED',
      error: `지원하지 않는 법원명입니다: ${courtInput}`,
      court: courtInput,
      caseNo,
      links: { officialSearch: OFFICIAL_SEARCH_URL, saleSpecViewer: OFFICIAL_SEARCH_URL, appraisalViewer: '' },
    };
  }
  const courtName = courtNameFromCode(courtCode);
  if (Date.now() < session.blockedUntil) {
    return blockedResult(courtName, caseNo);
  }

  const cacheKey = `${courtCode}|${caseNo}|${gdsSeq}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < cacheTtlMs) {
    return { ...cached.value, cached: true };
  }

  const ctx = { courtCode, courtName, court: courtInput, csNo: caseNo, gdsSeq };
  const availability = { saleSpec: 'error', siteReport: 'error', appraisal: 'error' };
  const errors = {};
  let saleSpec = null;
  let siteReport = null;
  let appraisal = null;
  let blocked = false;

  const handleBlocked = (e) => {
    if (e && e.code === 'IPCHECK_FALSE') {
      blocked = true;
      if (!session.blockedUntil) session.blockedUntil = Date.now() + BLOCK_COOLDOWN_MS;
      return true;
    }
    return false;
  };

  try {
    await warmupSession();
  } catch (e) {
    if (handleBlocked(e)) return blockedResult(courtName, caseNo);
    errors.warmup = e.message || String(e);
  }

  // 1) 물건상세 → 매각물건명세서 요약
  if (!blocked) {
    try {
      const detailJson = await postCourt(
        '/pgj/pgj15B/selectAuctnCsSrchRslt.on',
        { dma_srchGdsDtlSrch: { csNo: caseNo, cortOfcCd: courtCode, dspslGdsSeq: gdsSeq, pgmId: 'PGJ151F01', srchInfo: {} } },
        { 'sc-userid': 'SYSTEM' },
        SEED_URL,
      );
      const normalized = normalizeDetail(detailJson, ctx);
      if (normalized.availability === 'error') {
        availability.saleSpec = 'error';
        errors.saleSpec = normalized.error || '물건상세 응답을 해석하지 못했습니다.';
      } else {
        availability.saleSpec = normalized.availability;
        saleSpec = normalized.summary;
      }
    } catch (e) {
      if (handleBlocked(e)) return blockedResult(courtName, caseNo);
      availability.saleSpec = 'error';
      errors.saleSpec = e.message || String(e);
    }
  }

  // 2) 현황조사서
  if (!blocked) {
    try {
      const surveyJson = await postCourt(
        '/pgj/pgj15B/selectCurstExmndc.on',
        { dma_srchCurstExmn: { cortOfcCd: courtCode, csNo: caseNo, auctnInfOriginDvsCd: '2', ordTsCnt: '' } },
        {
          'sc-userid': 'NONUSER',
          'SC-Pgmid': 'PGJ15BP01',
          submissionid: 'mf_wfm_mainFrame_curstExmndcPopUp_wframe_sbm_selectCurstExmn',
        },
        SEED_URL,
      );
      const normalized = normalizeSurvey(surveyJson);
      availability.siteReport = normalized.availability;
      siteReport = normalized.summary;
    } catch (e) {
      if (handleBlocked(e)) return blockedResult(courtName, caseNo);
      availability.siteReport = 'error';
      errors.siteReport = e.message || String(e);
    }
  }

  // 3) 감정평가서 메타
  if (!blocked) {
    try {
      const appraisalJson = await postCourt(
        '/pgj/pgj15B/selectAeeWevlInfo.on',
        { dma_srchAeeWevl: { cortOfcCd: courtCode, csNo: caseNo, ordTsCnt: '1', pgmId: 'PGJ15BP03', srchInfo: {} } },
        {
          'SC-Userid': 'SYSTEM',
          'SC-Pgmid': 'PGJ15BP03',
        },
        `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ15BP03.xml`,
      );
      const normalized = normalizeAppraisal(appraisalJson, ctx, saleSpec);
      availability.appraisal = normalized.availability;
      appraisal = normalized.summary;
    } catch (e) {
      if (handleBlocked(e)) return blockedResult(courtName, caseNo);
      availability.appraisal = 'error';
      errors.appraisal = e.message || String(e);
    }
  }

  if (blocked) return blockedResult(courtName, caseNo);

  const links = {
    officialSearch: OFFICIAL_SEARCH_URL,
    saleSpecViewer: OFFICIAL_SEARCH_URL,
    appraisalViewer: appraisal?.viewerUrl || '',
  };

  const payload = {
    ok: true,
    court: courtName,
    courtCode,
    caseNo,
    gdsSeq,
    fetchedAt: new Date().toISOString(),
    cached: false,
    availability,
    saleSpec,
    siteReport,
    appraisal,
    links,
    errors: Object.keys(errors).length ? errors : null,
    notices: [
      '매각물건명세서 임차인 표(보증금·배당요구·인수주의)와 감정평가서 PDF 원본은 공식 사이트에서 원문을 확인하세요.',
      '현황조사서·감정평가서는 매각기일 2주 전, 매각물건명세서는 7일 전부터 공개되는 사건이 많아 아직 공개 전일 수 있습니다.',
      '이 화면의 요약은 자동 추출한 참고값입니다. 실제 입찰 전 원문과 대조하세요.',
    ],
  };

  // 적어도 하나의 문서라도 정상 응답(open/not_yet)이면 TTL 캐시에 보관한다.
  if (Object.values(availability).some((value) => value === 'open' || value === 'not_yet')) {
    cache.set(cacheKey, { at: Date.now(), value: payload });
  }
  return payload;
}

module.exports = {
  fetchCaseDocuments,
  CALL_INTERVAL_MS,
  CACHE_TTL_MS,
  OFFICIAL_SEARCH_URL,
  buildAppraisalViewerUrl,
  normalizeDetail,
  normalizeSurvey,
  normalizeAppraisal,
  parseFirstPriority,
  monthsBetween,
  __test: {
    setCallIntervalMs(ms) { callIntervalMs = Math.max(0, Number(ms) || 0); },
    setCacheTtlMs(ms) { cacheTtlMs = Math.max(0, Number(ms) || 0); },
    resetState() {
      cache.clear();
      resetSession();
      session.blockedUntil = 0;
      lastCallAt = 0;
      callChain = Promise.resolve();
      callIntervalMs = CALL_INTERVAL_MS;
      cacheTtlMs = CACHE_TTL_MS;
    },
    getCacheSize() { return cache.size; },
  },
};
