const BASE = 'https://www.courtauction.go.kr';
const {
  COURT_CODES,
  normalizeCourtName,
  warmupSession,
  getSessionCookie,
  isIpBlockedPayload,
  buildFallback,
} = require('./crawler');
const {
  normalizeItemNo,
  minBidRatePct,
  discountRatePct,
  failCountFromOfficialField,
} = require('./itemIdentity');

const MAX_ITEMS_PER_CASE = 3;
const SOURCE = {
  provider: '대법원 법원경매정보 매각기일 목록',
  url: `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ151F00.xml`,
};

const HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  'Content-Type': 'application/json;charset=UTF-8',
  Origin: BASE,
  Referer: `${BASE}/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ151F00.xml`,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'X-Requested-With': 'XMLHttpRequest',
};

function digits(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function compactDate(value) {
  const s = digits(value);
  if (!/^\d{8}$/.test(s)) return '';
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(4, 6));
  const day = Number(s.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return s;
}

function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function addDaysYmd(days) {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function formatYmd(value) {
  const s = compactDate(value);
  if (!s) return String(value || '');
  return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
}

function clean(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function money(value) {
  const n = Number(String(value || '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function pick(obj, keys) {
  for (const key of keys) {
    if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
  }
  return '';
}

function caseNoFrom(...values) {
  const s = values.map(clean).filter(Boolean).join(' ');
  const m = s.match(/(20\d{2})\s*타경\s*(\d{1,10})/);
  return m ? `${m[1]}타경${m[2]}` : '';
}

function courtStem(value) {
  return clean(value)
    .replace(/지방법원|지원|법원|본원|대한민국|특별시|광역시|특별자치도|특별자치시|경기도|강원도|충청남도|충청북도|전라남도|전라북도|경상남도|경상북도/g, '')
    .replace(/\s+/g, '')
    .trim();
}

function hasJsonFragment(value) {
  const s = String(value || '');
  return /\"?[a-zA-Z0-9_]+\"?\s*:\s*\"?/.test(s) || /jpDeptCd|jinstatCd|mulStatcd|maemulUtilCd/.test(s);
}

async function postCourt(path, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const headers = { ...HEADERS };
    try {
      const warm = await warmupSession();
      if (warm?.warmed) {
        const cookie = getSessionCookie();
        if (cookie) headers.Cookie = cookie;
      }
    } catch (_) {
      // 세션 워밍업 실패는 조회 자체를 막지 않는다.
    }
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: res.status, text, json, blocked: isIpBlockedPayload(json) };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`${path} timeout`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function findArrays(value, path = 'root', out = []) {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    if (value.some((x) => x && typeof x === 'object')) out.push({ path, items: value });
    value.forEach((v, i) => findArrays(v, `${path}[${i}]`, out));
    return out;
  }
  Object.entries(value).forEach(([key, val]) => findArrays(val, `${path}.${key}`, out));
  return out;
}

function itemCourtCode(item) {
  return clean(pick(item, ['boCd', 'cortOfcCd', 'jibunCortCd', 'cortCd'])) || String(item?.docid || '').slice(0, 7);
}

function itemCourtName(item) {
  return clean(pick(item, ['jibunCortNm', 'cortOfcNm', 'courtNm', 'cortNm', 'jdbnNm', 'bubwonNm']));
}

function itemCourtMatches(item, requestedCourt, requestedCourtCode) {
  const rawCourt = itemCourtName(item);
  const req = courtStem(requestedCourt);
  const got = courtStem(rawCourt);

  if (rawCourt && req && got) {
    return got.includes(req) || req.includes(got);
  }

  const code = itemCourtCode(item);
  if (code && requestedCourtCode && code === requestedCourtCode) return true;

  // 법원명도 코드도 검증되지 않은 매각기일 목록은 표시하지 않는다.
  // 잘못된 법원 결과를 보여주는 것보다 '검증 실패'가 안전하다.
  return false;
}

function scoreCandidate({ appraisal, minBid, bidRate, usage, failCount }) {
  let score = 0;
  const reasons = [];

  if (appraisal && minBid) {
    if (bidRate <= 0.55) { score += 38; reasons.push('최저가율 55% 이하'); }
    else if (bidRate <= 0.7) { score += 28; reasons.push('최저가율 70% 이하'); }
    else if (bidRate <= 0.85) { score += 14; reasons.push('최저가율 85% 이하'); }
    else { score -= 8; reasons.push('할인폭 작음'); }
  } else {
    score -= 10;
    reasons.push('가격정보 확인 필요');
  }

  if (failCount >= 3) { score += 18; reasons.push('유찰 3회 이상'); }
  else if (failCount >= 2) { score += 12; reasons.push('유찰 2회'); }
  else if (failCount === 0) { score -= 5; reasons.push('신건/유찰 적음'); }

  if (/아파트/.test(usage)) { score += 16; reasons.push('아파트'); }
  else if (/다세대|연립|주거|오피스텔|단독|다가구/.test(usage)) { score += 10; reasons.push('주거형'); }
  else if (usage) { score -= 4; reasons.push('용도 추가확인'); }

  if (!appraisal || !minBid) score = Math.min(score, 15);
  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  return { score: finalScore, decision: finalScore >= 52 ? '상위후보' : finalScore >= 30 ? '검토' : '보류', reasons };
}

function addressFromObject(item) {
  const direct = pick(item, [
    'printSt', 'bgPlaceRdAllAddr', 'maemulSidoSigu', 'maemulAddr', 'userSt', 'st', 'addr', 'addrFull', '소재지'
  ]);
  if (direct && clean(direct) && !hasJsonFragment(direct)) return clean(direct);
  const composed = [item.hjguSido, item.hjguSigu, item.hjguDong, item.hjguRd, item.daepyoLotno, item.buldNm, item.buldList]
    .filter(Boolean).join(' ');
  const address = clean(composed);
  if (!address || hasJsonFragment(address)) return '주소 확인 필요';
  return address;
}

function usageName(item) {
  const direct = clean(pick(item, ['dspslUsgNm', 'lclDspslGdsLstUsgNm', 'mclDspslGdsLstUsgNm', 'gdsUsgNm', '물건종별', 'usgNm']));
  if (direct) return direct;
  const code = clean(item.maemulUtilCd);
  const map = { '01': '아파트', '02': '연립/다세대', '03': '단독/다가구', '04': '오피스텔', '13': '다가구' };
  return map[code] || '용도 확인 필요';
}

function objectToItem(item, requestedCourt, requestedCourtCode) {
  const rawCase = pick(item, ['srnSaNo', 'printCsNo', 'userCsNo', 'csNo', 'userCsNoVal', '사건번호']);
  const caseNo = caseNoFrom(rawCase, item.csNo, item.userCsNo, item.srnSaNo);
  const courtOk = itemCourtMatches(item, requestedCourt, requestedCourtCode);
  const usage = usageName(item);
  const appraisal = money(pick(item, ['gamevalAmt', 'aeeEvlAmt', 'aprsAmt', '감정평가액', '감정가']));
  const minBid = money(pick(item, ['notifyMinmaePrice1', 'fstPbancLwsDspslPrc', 'lwsDspslPrc', '최저매각가격', '최저가']));
  const rateRaw = money(pick(item, ['notifyMinmaePriceRate1', 'lwsDspslPrcRate', '최저가율']));
  const bidRate = rateRaw ? (rateRaw > 1 ? rateRaw / 100 : rateRaw) : (appraisal && minBid ? minBid / appraisal : 1);
  // 목록의 개별 물건 번호는 mokmulSer다(일괄매각 사건은 maemulSer가 같은 묶음 번호로 반복되고 mokmulSer가 1..N로 나뉜다).
  const itemNo = normalizeItemNo(pick(item, ['mokmulSer', 'maemulSer', 'dspslGdsSeq', 'dspslObjctSeq']));
  const attemptRaw = pick(item, ['yuchalCnt', 'maeGiilCnt', 'dspslDxdyDnum']);
  const attemptNo = Number.isFinite(Number(attemptRaw)) && Number(attemptRaw) > 0 ? Number(attemptRaw) : 0;
  // 대법원 목록의 yuchalCnt는 유찰횟수(=물건상세 flbdNcnt)다. 예: 114426 물건1은 1회.
  const failCount = failCountFromOfficialField(attemptNo);
  const saleDateRaw = clean(pick(item, ['maeGiil', 'dspslDxdyYmd', 'dxdyYmd', '매각기일']));
  const score = scoreCandidate({ appraisal, minBid, bidRate, usage, failCount });
  const rawCourt = itemCourtName(item);

  return {
    court: requestedCourt,
    rawCourt,
    boCd: itemCourtCode(item),
    caseNo,
    itemNo,
    mokmulSer: normalizeItemNo(pick(item, ['mokmulSer'])),
    maemulSer: normalizeItemNo(pick(item, ['maemulSer'])),
    docid: clean(item.docid),
    address: addressFromObject(item),
    buildingDetail: clean(pick(item, ['buldList', 'pjbBuldList'])),
    area: clean(pick(item, ['areaList', 'pjbBuldList'])),
    usage,
    appraisal,
    minBid,
    saleDate: /^\d{8}$/.test(saleDateRaw) ? formatYmd(saleDateRaw) : saleDateRaw,
    attemptNo,
    failCount,
    margin: appraisal && minBid ? appraisal - minBid : 0,
    bidRate,
    minBidRatePct: minBidRatePct(appraisal, minBid) || Math.round(bidRate * 1000) / 10,
    discountRatePct: discountRatePct(appraisal, minBid),
    score: score.score,
    decision: score.decision,
    reasons: score.reasons,
    invalid: !caseNo || !courtOk,
    invalidReason: !caseNo
      ? '사건번호 인식 실패'
      : (courtOk ? '' : `법원 검증 실패(rawCourt=${rawCourt || '-'}, code=${itemCourtCode(item) || '-'}, requested=${requestedCourtCode || '-'})`),
    source: 'json',
  };
}

function parseHtmlItems(text, requestedCourt) {
  const visible = clean(text);
  if (!/(20\d{2})\s*타경/.test(visible)) return [];
  const rows = String(text || '').match(/<tr[\s\S]*?<\/tr>/gi) || [];
  if (!rows.length) return [];
  const out = [];
  for (const row of rows) {
    const s = clean(row);
    const caseNo = caseNoFrom(s);
    if (!caseNo) continue;
    const amounts = [...s.matchAll(/([0-9,]{5,})\s*원/g)].map((m) => money(m[1]));
    const appraisal = amounts[0] || 0;
    const minBid = amounts[1] || 0;
    const usage = (s.match(/아파트|다세대|연립|오피스텔|단독|다가구|상가|토지/) || [''])[0] || '용도 확인 필요';
    const rate = (s.match(/(\d{1,3})\s*%/) || [])[1];
    const bidRate = rate ? Number(rate) / 100 : (appraisal && minBid ? minBid / appraisal : 1);
    const failCount = Number((s.match(/유찰\s*(\d+)/) || [])[1] || 0);
    const date = (s.match(/20\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}|20\d{6}/) || [''])[0];
    const score = scoreCandidate({ appraisal, minBid, bidRate, usage, failCount });
    out.push({ court: requestedCourt, caseNo, address: '주소 확인 필요', usage, appraisal, minBid, saleDate: date ? formatYmd(date) : '', failCount, margin: appraisal && minBid ? appraisal - minBid : 0, bidRate, score: score.score, decision: score.decision, reasons: score.reasons, source: 'html' });
  }
  return out;
}

function canonicalDateItemKey(item) {
  const court = clean(item?.boCd || item?.court || item?.rawCourt);
  const caseNo = clean(item?.caseNo).replace(/\s+/g, '');
  const itemNo = normalizeItemNo(item?.itemNo);
  if (caseNo) return `${court}|${caseNo}${itemNo ? `|${itemNo}` : ''}`;
  return `${court}|${clean(item?.saleDate)}|${clean(item?.usage)}|${clean(item?.address)}`;
}

function itemCompletenessScore(item) {
  let score = 0;
  if (clean(item?.address) && clean(item.address) !== '주소 확인 필요') score += 5;
  if (money(item?.appraisal)) score += 4;
  if (money(item?.minBid)) score += 4;
  if (clean(item?.saleDate)) score += 3;
  if (clean(item?.usage) && clean(item.usage) !== '용도 확인 필요') score += 3;
  if (Array.isArray(item?.reasons) && item.reasons.length) score += 1;
  score += Math.max(0, Number(item?.score || 0)) / 100;
  return score;
}

function betterDateItem(left, right) {
  if (!left) return right;
  if (!right) return left;
  return itemCompletenessScore(right) > itemCompletenessScore(left) ? right : left;
}

function extractItems(response, requestedCourt, requestedCourtCode) {
  const items = [];
  const rejected = [];
  const courtCodeMismatches = {};
  const rawCourtNames = {};
  let duplicateCount = 0;

  if (response.json) {
    const direct = response.json?.data?.dlt_srchResult;
    if (Array.isArray(direct)) items.push(...direct.map((x) => objectToItem(x, requestedCourt, requestedCourtCode)));

    if (!items.length) {
      for (const arr of findArrays(response.json)) items.push(...arr.items.map((x) => objectToItem(x, requestedCourt, requestedCourtCode)));
    }
  } else {
    items.push(...parseHtmlItems(response.text, requestedCourt));
  }

  const seen = new Map();
  for (const item of items) {
    if (item.rawCourt) rawCourtNames[item.rawCourt] = (rawCourtNames[item.rawCourt] || 0) + 1;
    if (item.invalid) {
      rejected.push(item.invalidReason);
      if (item.boCd) courtCodeMismatches[item.boCd] = (courtCodeMismatches[item.boCd] || 0) + 1;
      continue;
    }
    const key = canonicalDateItemKey(item);
    if (seen.has(key)) {
      duplicateCount += 1;
      seen.set(key, betterDateItem(seen.get(key), item));
      continue;
    }
    seen.set(key, item);
  }

  return { items: annotateDateBatchGroups([...seen.values()]), rawCount: items.length, duplicateCount, rejected: rejected.slice(0, 10), courtCodeMismatches, rawCourtNames };
}

// 매각기일 목록에서 일괄매각은 같은 사건·같은 maemulSer(평가 묶음 번호)에 mokmulSer(물건번호)만
// 1..N으로 나뉘고 감정가·최저가가 동일하게 반복되어 내려온다(예: 2024타경1780 maemulSer=1, mokmulSer 1~6).
function annotateDateBatchGroups(items) {
  const groups = new Map();
  items.forEach((item) => {
    if (!item?.maemulSer) return;
    const key = `${item.boCd || item.court}|${item.caseNo}|${item.maemulSer}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  items.forEach((item) => {
    const members = item?.maemulSer ? (groups.get(`${item.boCd || item.court}|${item.caseNo}|${item.maemulSer}`) || [item]) : [item];
    const itemNos = members.map((m) => m.itemNo).filter(Boolean);
    item.batchGroup = members.length > 1;
    item.batchGroupCount = members.length;
    item.batchGroupItemNos = itemNos;
    item.batchGroupLabel = item.batchGroup ? `일괄매각 묶음 ${members.length}개(물건 ${itemNos[0] || '-'}~${itemNos[itemNos.length - 1] || '-'})` : '';
  });
  return items;
}

function usageCodes(usage) {
  if (usage === '20104') return { lclDspslGdsLstUsgCd: '20000', mclDspslGdsLstUsgCd: '20100', sclDspslGdsLstUsgCd: '20104' };
  if (usage === '20100') return { lclDspslGdsLstUsgCd: '20000', mclDspslGdsLstUsgCd: '20100', sclDspslGdsLstUsgCd: '' };
  return { lclDspslGdsLstUsgCd: '', mclDspslGdsLstUsgCd: '', sclDspslGdsLstUsgCd: '' };
}

function buildPayload({ cortOfcCd, startYmd, endYmd, usage, maxBidRate, useUsage, useRate, pageNo = 1 }) {
  const codes = useUsage ? usageCodes(usage) : usageCodes('all');
  const rateMax = useRate && Number(maxBidRate || 1) < 1 ? String(Math.round(Number(maxBidRate) * 100)) : '';
  return {
    dma_pageInfo: { pageNo, pageSize: 40, bfPageNo: '', startRowNo: '', totalCnt: '', totalYn: 'Y', groupTotalCount: '' },
    dma_srchGdsDtlSrchInfo: {
      rletDspslSpcCondCd: '', bidDvsCd: '000331', mvprpRletDvsCd: '00031R', cortAuctnSrchCondCd: '0004601',
      cortOfcCd, boCd: cortOfcCd, cortCd: cortOfcCd, jibunCortCd: cortOfcCd,
      rprsAdongSdCd: '', rprsAdongSggCd: '', rprsAdongEmdCd: '', rdnmSdCd: '', rdnmSggCd: '', rdnmNo: '',
      mvprpDspslPlcAdongSdCd: '', mvprpDspslPlcAdongSggCd: '', mvprpDspslPlcAdongEmdCd: '', rdDspslPlcAdongSdCd: '', rdDspslPlcAdongSggCd: '', rdDspslPlcAdongEmdCd: '',
      jdbnCd: '', execrOfcDvsCd: '', ...codes, cortAuctnMbrsId: '', aeeEvlAmtMin: '', aeeEvlAmtMax: '', lwsDspslPrcRateMin: '', lwsDspslPrcRateMax: rateMax,
      flbdNcntMin: '', flbdNcntMax: '', objctArDtsMin: '', objctArDtsMax: '', mvprpArtclKndCd: '', mvprpArtclNm: '', mvprpAtchmPlcTypCd: '', notifyLoc: 'on', lafjOrderBy: '',
      pgmId: 'PGJ151F01', csNo: '', cortStDvs: '1', statNum: 1, bidBgngYmd: startYmd, bidEndYmd: endYmd,
      dspslDxdyYmd: '', fstDspslHm: '', scndDspslHm: '', thrdDspslHm: '', fothDspslHm: '', dspslPlcNm: '', lwsDspslPrcMin: '', lwsDspslPrcMax: '',
      grbxTypCd: '', gdsVendNm: '', fuelKndCd: '', carMdyrMax: '', carMdyrMin: '', carMdlNm: '',
    },
  };
}

function matchesUsage(item, usage) {
  if (!usage || usage === 'all') return true;
  if (usage === '20104') return /아파트/.test(item.usage || '');
  if (usage === '20100') return /아파트|다세대|연립|주거|오피스텔|단독|다가구/.test(item.usage || '');
  return true;
}

function applyFiltersWithMeta(items, options) {
  const parsedRate = Number(options.maxBidRate);
  const maxRate = Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : 1;
  const parsedLimit = Number(options.limit);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(100, Math.floor(parsedLimit)) : 20;
  const sorted = items
    .filter((x) => matchesUsage(x, options.usage))
    .filter((x) => maxRate >= 1 || !x.bidRate || x.bidRate <= maxRate)
    .sort((a, b) => b.score - a.score || b.margin - a.margin || String(a.itemNo || '').localeCompare(String(b.itemNo || '')));
  // 한 사건에 물건이 수십 개씩 있는 경우 한 사건이 목록을 독점하지 않도록 사건당 물건 수를 제한한다.
  const perCase = new Map();
  const limited = [];
  for (const item of sorted) {
    const key = `${item.boCd || item.court}|${item.caseNo}`;
    const count = perCase.get(key) || 0;
    if (count >= MAX_ITEMS_PER_CASE) continue;
    perCase.set(key, count + 1);
    limited.push(item);
    if (limited.length >= limit) break;
  }
  return {
    items: limited,
    matchedCount: sorted.length,
    extractedCount: items.length,
    limit,
    maxItemsPerCase: MAX_ITEMS_PER_CASE,
  };
}

function applyFilters(items, options) {
  return applyFiltersWithMeta(items, options).items;
}

function hasReachableEmptyDateResult(debug) {
  const attempts = Array.isArray(debug?.attempts) ? debug.attempts : [];
  return attempts.some((attempt) => {
    const status = Number(attempt.status || 0);
    const rawCount = Number(attempt.rawCount || attempt.rawResultCount || 0);
    const itemCount = Number(attempt.count || 0);
    return attempt.ok && status >= 200 && status < 300 && rawCount === 0 && itemCount === 0 && !attempt.rawHasCaseNo;
  });
}

async function findAuctionsByDate(options = {}) {
  const hasStartInput = Boolean(String(options.start || '').trim());
  const hasEndInput = Boolean(String(options.end || '').trim());
  const parsedStart = compactDate(options.start);
  const parsedEnd = compactDate(options.end);
  if (hasStartInput && !parsedStart) {
    return { ok: false, verified: false, reasonCode: 'INVALID_DATE_RANGE', error: '시작일은 YYYY-MM-DD 또는 YYYYMMDD 형식이어야 합니다.', debug: { attempts: [] }, items: [] };
  }
  if (hasEndInput && !parsedEnd) {
    return { ok: false, verified: false, reasonCode: 'INVALID_DATE_RANGE', error: '종료일은 YYYY-MM-DD 또는 YYYYMMDD 형식이어야 합니다.', debug: { attempts: [] }, items: [] };
  }
  const startYmd = parsedStart || todayYmd();
  const endYmd = parsedEnd || addDaysYmd(7);
  if (startYmd > endYmd) {
    return { ok: false, verified: false, reasonCode: 'INVALID_DATE_RANGE', error: '시작일이 종료일보다 늦습니다. 조회 기간을 다시 확인하세요.', debug: { attempts: [] }, items: [] };
  }
  const courtName = normalizeCourtName(options.court || '서울중앙');
  const cortOfcCd = COURT_CODES[courtName];
  const debug = { engine: 'date-recommendations-v6-empty-result-ok', courtName, cortOfcCd, startYmd, endYmd, attempts: [] };

  if (!cortOfcCd) return { ok: false, verified: false, reasonCode: 'COURT_NOT_SUPPORTED', error: `지원하지 않는 법원명입니다: ${options.court}`, debug, items: [] };

  const modes = [
    { useUsage: false, useRate: false },
    { useUsage: true, useRate: false },
    { useUsage: true, useRate: true },
  ];

  for (const mode of modes) {
    for (let pageNo = 1; pageNo <= 3; pageNo += 1) {
      const payload = buildPayload({ cortOfcCd, startYmd, endYmd, usage: options.usage, maxBidRate: options.maxBidRate, pageNo, ...mode });
      const attempt = { endpoint: '/pgj/pgjsearch/searchControllerMain.on', pageNo, mode, ok: false };
      try {
        const response = await postCourt('/pgj/pgjsearch/searchControllerMain.on', payload);
        if (response.blocked) {
          attempt.blocked = true;
          debug.attempts.push(attempt);
          const message = '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false). 잠시 후 다시 시도하거나 PDF·텍스트 분석을 이용하세요.';
          return {
            ok: false,
            verified: false,
            blocked: true,
            reasonCode: 'IPCHECK_FALSE',
            error: message,
            fallback: buildFallback('IPCHECK_FALSE', message),
            court: courtName,
            start: formatYmd(startYmd),
            end: formatYmd(endYmd),
            count: 0,
            items: [],
            debug,
          };
        }
        const extracted = extractItems(response, courtName, cortOfcCd);
        attempt.ok = true;
        attempt.status = response.status;
        attempt.json = Boolean(response.json);
        attempt.textLength = response.text.length;
        attempt.rawHasCaseNo = /(20\d{2})\s*타경/.test(clean(response.text));
        attempt.rawCount = extracted.rawCount;
        attempt.duplicateCount = extracted.duplicateCount;
        attempt.count = extracted.items.length;
        attempt.rejected = extracted.rejected;
        attempt.rawCourtNames = extracted.rawCourtNames;
        attempt.courtCodeMismatches = extracted.courtCodeMismatches;
        if (response.json?.data) attempt.dataKeys = Object.keys(response.json.data).slice(0, 20);
        const direct = response.json?.data?.dlt_srchResult;
        if (Array.isArray(direct)) {
          attempt.rawResultCount = direct.length;
          attempt.rawCourtCodes = [...new Set(direct.map(itemCourtCode).filter(Boolean))].slice(0, 10);
        }
        attempt.sampleText = clean(response.text).slice(0, 500);
        debug.attempts.push(attempt);

        if (extracted.items.length) {
          const filtered = applyFiltersWithMeta(extracted.items, options);
          return {
            ok: true,
            verified: true,
            court: courtName,
            start: formatYmd(startYmd),
            end: formatYmd(endYmd),
            count: filtered.items.length,
            matchedCount: filtered.matchedCount,
            extractedCount: filtered.extractedCount,
            limit: filtered.limit,
            items: filtered.items,
            fetchedAt: new Date().toISOString(),
            source: SOURCE,
            maxItemsPerCase: MAX_ITEMS_PER_CASE,
            debug,
          };
        }
      } catch (e) {
        attempt.error = e.message || String(e);
        debug.attempts.push(attempt);
      }
    }
  }

  const sawRawItems = debug.attempts.some((a) => Number(a.rawCount || a.rawResultCount || 0) > 0 || a.rawHasCaseNo);
  if (!sawRawItems && hasReachableEmptyDateResult(debug)) {
    return {
      ok: true,
      verified: true,
      empty: true,
      emptyReason: 'no_items_for_selected_court_and_period',
      court: courtName,
      start: formatYmd(startYmd),
      end: formatYmd(endYmd),
      count: 0,
      items: [],
      fetchedAt: new Date().toISOString(),
      source: SOURCE,
      debug,
    };
  }

  return {
    ok: false,
    verified: false,
    error: sawRawItems
      ? '선택한 법원의 매각기일 목록인지 검증하지 못해 결과를 표시하지 않았습니다. 단일 사건번호 조회로 확인해 주세요.'
      : '해당 법원·기간에서 확인 가능한 매각기일 목록 데이터가 없습니다.',
    court: courtName,
    start: formatYmd(startYmd),
    end: formatYmd(endYmd),
    items: [],
    debug,
  };
}

module.exports = {
  findAuctionsByDate,
  MAX_ITEMS_PER_CASE,
  __test: { buildPayload, extractItems, annotateDateBatchGroups, canonicalDateItemKey, hasReachableEmptyDateResult, applyFilters, applyFiltersWithMeta, objectToItem },
};
