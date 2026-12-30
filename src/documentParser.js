/**
 * 등기부등본·매각물건명세서·감정평가서 텍스트에서 권리분석 입력(raw)을 1차 추출한다.
 * 자동 추출값은 참고용이며, 원본 서류 확인을 전제로 한다.
 */

const { COURT_CODES, courtSupport } = require('./crawler');

const MALSO_KEYWORDS = ['근저당', '저당', '가압류', '압류', '담보가등기', '경매개시결정'];
const RIGHT_TYPE_KEYWORDS = [
  '근저당권', '담보가등기', '저당권', '가압류', '압류', '전세권', '예고등기',
  '가처분', '경매개시결정', '유치권', '법정지상권', '분묘기지권',
];
const ITEM_TYPES = [
  '아파트', '다세대주택', '다세대', '연립주택', '다가구주택', '다가구', '단독주택',
  '근린생활시설', '상가', '업무시설', '토지',
];
const DATE_TOKEN = '(?:19|20)\\d{2}\\s*(?:[.\\-/]|년)\\s*\\d{1,2}\\s*(?:[.\\-/]|월)\\s*\\d{1,2}\\s*일?';
const DATE_EXACT_RE = /(19|20)\d{2}\s*(?:[.\-/]|년)\s*\d{1,2}\s*(?:[.\-/]|월)\s*\d{1,2}/;

function clean(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toIsoDate(raw) {
  const match = String(raw || '').match(DATE_EXACT_RE);
  if (!match) return '';
  const nums = match[0].match(/\d+/g);
  if (!nums || nums.length < 3) return '';
  const year = Number(nums[0]);
  const month = Number(nums[1]);
  const day = Number(nums[2]);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return '';
  return iso;
}

function parseMoneyToken(value) {
  const text = clean(value).replace(/원/g, '');
  if (!text) return 0;
  if (/[억만천]/.test(text)) {
    let total = 0;
    const eok = text.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*억/);
    const man = text.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*만/);
    const cheon = text.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*천/);
    if (eok) total += Math.round(Number(eok[1].replace(/,/g, '')) * 100_000_000);
    if (man) total += Math.round(Number(man[1].replace(/,/g, '')) * 10_000);
    if (!man && cheon) total += Math.round(Number(cheon[1].replace(/,/g, '')) * 10_000_000);
    if (total > 0) return total;
  }
  const digits = text.match(/\d[\d,]*/);
  if (!digits) return 0;
  const parsed = parseInt(digits[0].replace(/,/g, ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function extractLabeledMoney(text, labels) {
  for (const label of labels) {
    const pattern = new RegExp(
      `${escapeRegExp(label)}\\s*[:：]?\\s*(?:금\\s*)?((?:[0-9][0-9,]{2,}(?:\\.[0-9]+)?|[0-9]+(?:\\.[0-9]+)?\\s*[억만천](?:\\s*[0-9][0-9,]*\\s*[만천]?)*)\\s*원?)`
    );
    const match = String(text || '').match(pattern);
    if (match) {
      const amount = parseMoneyToken(match[1]);
      if (amount > 0) return amount;
    }
  }
  return 0;
}

function extractLabeledDate(text, labels) {
  for (const label of labels) {
    const pattern = new RegExp(`${escapeRegExp(label)}\\s*[:：]?\\s*(${DATE_TOKEN})`);
    const match = String(text || '').match(pattern);
    if (match) {
      const iso = toIsoDate(match[1]);
      if (iso) return iso;
    }
  }
  return '';
}

function detectCourt(text) {
  const source = String(text || '');
  const known = Object.keys(COURT_CODES).sort((a, b) => b.length - a.length);
  for (const court of known) {
    if (source.includes(court)) return courtSupport(court).normalized || court;
  }
  const match = source.match(/([가-힣]{2,12}\s*지방법원(?:\s*[가-힣]{2,8}지원)?)/);
  if (match) {
    const support = courtSupport(match[1].replace(/\s+/g, ' ').trim());
    return support.normalized || match[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}

function detectDocType(text) {
  const source = String(text || '');
  if (/등기사항\s*전부\s*증명서|등기부등본|등기부\s*등본/.test(source) || (/갑구/.test(source) && /을구/.test(source))) return '등기부등본';
  if (/매각\s*물건\s*명세서|매각물건명세서/.test(source)) return '매각물건명세서';
  if (/감정\s*평가서|감정평가액|감정평가\s*결과/.test(source)) return '감정평가서';
  return '기타 문서';
}

function findEarliestKeyword(block, keywords) {
  let found = '';
  let foundIndex = Number.POSITIVE_INFINITY;
  for (const keyword of keywords) {
    const index = block.indexOf(keyword);
    if (index >= 0 && index < foundIndex) {
      found = keyword;
      foundIndex = index;
    }
  }
  return found;
}

function cleanHolder(value) {
  return clean(value)
    .split(/채권최고액|채권금액|청구금액|피담보채권액|공동담보|공유자|순위번호|접수|등기원인|주소|법인등록번호|주민등록번호|금\s?[0-9]|[,;]/)[0]
    .replace(/[:：]\s*$/, '')
    .trim()
    .slice(0, 40);
}

function extractAmountFromBlock(block) {
  const labeled = block.match(/(?:채권최고액|채권금액|청구금액|피담보채권액|금액)\s*[:：]?\s*(?:금\s*)?([0-9][0-9,]{2,}(?:\s*원)?)/);
  if (labeled) return parseMoneyToken(labeled[1]);
  const bare = block.match(/금\s*([0-9][0-9,]{3,})\s*원/);
  if (bare) return parseMoneyToken(bare[1]);
  return 0;
}

function parseRights(text) {
  const source = String(text || '');
  const dateRegex = new RegExp(DATE_TOKEN, 'g');
  const dates = [...source.matchAll(dateRegex)];
  const rights = [];
  const seen = new Set();

  dates.forEach((match, index) => {
    const date = toIsoDate(match[0]);
    if (!date) return;
    const start = match.index;
    const nextStart = index + 1 < dates.length ? dates[index + 1].index : source.length;
    const after = source.slice(start + match[0].length, Math.min(nextStart, start + match[0].length + 240));
    const before = source.slice(Math.max(0, start - 28), start);
    if (/매각기일|배당요구|접수일|작성일|발급일|열람일/.test(before)) return;
    if (/말소/.test(after) && !/말소기준/.test(after)) return;

    const type = findEarliestKeyword(after, RIGHT_TYPE_KEYWORDS) || findEarliestKeyword(before, RIGHT_TYPE_KEYWORDS);
    if (!type) return;

    const windowText = `${before} ${after}`;
    const holderMatch = windowText.match(/(?:근저당권자|저당권자|가압류권자|압류권자|전세권자|권리자|채권자|등기명의인|채무자)\s*[:：]?\s*([^\n]{1,50})/);
    const holder = holderMatch ? cleanHolder(holderMatch[1]) : '';
    const amount = extractAmountFromBlock(after);

    const right = { date, type, holder, amount };
    const key = `${right.date}|${right.type}|${right.holder}|${right.amount}`;
    if (seen.has(key)) return;
    seen.add(key);
    rights.push(right);
  });

  rights.sort((a, b) => a.date.localeCompare(b.date));
  return rights;
}

function parseTenantBlock(block, fallbackName = '') {
  const segment = clean(block);
  if (!segment) return null;
  const dates = [...segment.matchAll(new RegExp(DATE_TOKEN, 'g'))].map((match) => toIsoDate(match[0])).filter(Boolean);

  let moveIn = extractLabeledDate(segment, ['전입신고일자', '전입신고일', '전입일자', '전입일']);
  let fixed = extractLabeledDate(segment, ['확정일자', '확정일']);
  if (!moveIn && dates.length) moveIn = dates[0];
  if (!fixed && dates.length > 1) fixed = dates[1];

  const deposit = extractLabeledMoney(segment, ['임차보증금', '보증금']);
  const nameMatch = segment.match(/(?:임차인|점유자|성명|성함)\s*[:：]?\s*([가-힣A-Za-z]{2,10})/);
  let name = nameMatch ? clean(nameMatch[1]) : fallbackName;
  if (['있음', '없음', '미상', '점유', '현황', '확인'].includes(name)) name = '';
  if (!name && !moveIn && !fixed && !deposit) return null;
  return { name, moveIn, fixed, deposit };
}

function parseTenants(text) {
  const source = String(text || '');
  const tenants = [];
  const seen = new Set();

  function pushTenant(tenant) {
    if (!tenant) return;
    if (!tenant.name && !tenant.moveIn && !tenant.fixed && !tenant.deposit) return;
    const key = `${tenant.name}|${tenant.moveIn}|${tenant.fixed}|${tenant.deposit}`;
    if (seen.has(key)) return;
    seen.add(key);
    tenants.push(tenant);
  }

  const labelRegex = /(?:임차인|점유자)\s*[:：]?\s*([가-힣A-Za-z]{2,10})(?=\s|$|[,:：])/g;
  const labels = [...source.matchAll(labelRegex)];
  labels.forEach((match, index) => {
    const start = match.index;
    const end = index + 1 < labels.length ? labels[index + 1].index : Math.min(source.length, start + 260);
    const block = source.slice(start, Math.min(end, start + 260));
    pushTenant(parseTenantBlock(block, clean(match[1])));
  });

  const rowRegex = new RegExp(
    `([가-힣]{2,5})\\s+(${DATE_TOKEN})\\s+(${DATE_TOKEN})\\s+(?:금\\s*)?([0-9][0-9,]{2,}\\s*원?)`,
    'g'
  );
  for (const match of source.matchAll(rowRegex)) {
    pushTenant({
      name: clean(match[1]),
      moveIn: toIsoDate(match[2]),
      fixed: toIsoDate(match[3]),
      deposit: parseMoneyToken(match[4]),
    });
  }

  // 보증금만 있고 임차인/전입일 라벨이 있는 짧은 표 형태 보강
  if (!tenants.length) {
    const compactRegex = new RegExp(
      `(?:임차인|점유자)[\\s\\S]{0,60}?(${DATE_TOKEN})[\\s\\S]{0,40}?(${DATE_TOKEN})[\\s\\S]{0,30}?(?:보증금)?\\s*(?:금\\s*)?([0-9][0-9,]{2,}\\s*원?)`
    );
    const compact = source.match(compactRegex);
    if (compact) {
      pushTenant({
        name: '',
        moveIn: toIsoDate(compact[1]),
        fixed: toIsoDate(compact[2]),
        deposit: parseMoneyToken(compact[3]),
      });
    }
  }

  return tenants;
}

function extractAddress(text) {
  const match = String(text || '').match(/(?:소재지|물건의\s*표시|부동산의\s*표시|주소)\s*[:：]?\s*([^\n]{4,120})/);
  return match ? clean(match[1]).replace(/^[:：\s]+/, '') : '';
}

function extractItemType(text) {
  const source = String(text || '');
  const labeled = source.match(/(?:물건종별|물건의\s*종류|용도)\s*[:：]?\s*([가-힣]{2,12})/);
  if (labeled) {
    const found = ITEM_TYPES.find((type) => labeled[1].includes(type));
    if (found) return found;
  }
  return ITEM_TYPES.find((type) => source.includes(type)) || '';
}

// 물건번호(문서의 물건번호 / mokmulSer·maemulSer)는 같은 사건 다물건에서 문서가 어느 호실인지
// 구분하는 핵심 식별자다. 문서에 없으면 ''를 돌려주고 자동 연결을 막는다.
function extractItemNo(text) {
  const source = String(text || '');
  const match = source.match(/(?:물건\s*번호|mokmulSer|maemulSer)\s*[:：]?\s*제?\s*(\d{1,3})\s*번?/i);
  if (!match) return '';
  const normalized = String(Number(match[1]));
  return /^\d{1,3}$/.test(normalized) ? normalized : '';
}

function parseAuctionDocument(text, options = {}) {
  const source = clean(String(text || ''));
  const filename = clean(options.filename || '').slice(0, 120);
  const docType = detectDocType(source);
  const caseNoMatch = source.match(/(20\d{2})\s*타\s*경\s*(\d{1,8})/);
  const caseNo = caseNoMatch ? `${caseNoMatch[1]}타경${caseNoMatch[2]}` : '';
  const court = detectCourt(source);
  const address = extractAddress(source);
  const itemType = extractItemType(source);
  const itemNo = extractItemNo(source);
  const appraisal = extractLabeledMoney(source, ['감정평가액', '감정가액', '감정가']);
  const minBid = extractLabeledMoney(source, ['최저매각가격', '최저매각가', '최저가']);
  const saleDate = extractLabeledDate(source, ['매각기일', '매각 기일']);
  const claimDeadline = extractLabeledDate(source, ['배당요구의 종기', '배당요구종기', '배당요구의종기', '배당요구 종기']);
  const rights = parseRights(source);
  const tenants = parseTenants(source);

  const warnings = ['자동 추출한 값은 참고용입니다. 등기부등본·매각물건명세서·감정평가서 원본과 반드시 대조하세요.'];
  if (!rights.length) warnings.push('권리(을구) 항목을 자동으로 찾지 못했습니다. 등기부 원문을 확인해 Step 2에서 직접 입력하세요.');
  if (rights.length && !rights.some((right) => MALSO_KEYWORDS.some((keyword) => right.type.includes(keyword)))) {
    warnings.push('말소기준권리 후보(근저당·압류 등)를 찾지 못했습니다. Step 2에서 최선순위 권리를 확인해 주세요.');
  }
  if (!tenants.length) warnings.push('임차인 점유 정보를 자동으로 찾지 못했습니다. 매각물건명세서 원문에서 직접 확인해 주세요.');
  if (!caseNo) warnings.push('문서에서 사건번호를 찾지 못했습니다. 문서 기준 임시 사건으로 분석합니다.');
  if (!court) warnings.push('문서에서 법원명을 찾지 못했습니다. 문서 기준 임시 법원으로 분석합니다.');

  const raw = {
    status: 'ok',
    source: options.source || 'document',
    caseNo,
    court,
    selectedItemNo: itemNo,
    basic: {
      '사건번호': caseNo,
      '법원': court,
      '물건번호': itemNo,
      '소재지': address,
      '물건종별': itemType,
      '감정평가액': appraisal ? String(appraisal) : '',
      '최저매각가격': minBid ? String(minBid) : '',
      '매각기일': saleDate,
      '배당요구종기': claimDeadline,
      '문서유형': docType,
      ...(filename ? { '원본파일명': filename } : {}),
    },
    rights: rights.map((right) => ({
      '접수일자': right.date,
      '권리종류': right.type,
      '권리자': right.holder,
      '채권금액': right.amount || '',
    })),
    tenants: tenants.map((tenant) => ({
      '임차인': tenant.name,
      '전입신고일자': tenant.moveIn,
      '확정일자': tenant.fixed,
      '보증금': tenant.deposit || '',
    })),
    schedule: [],
    interested: [],
    objects: [],
  };

  return {
    raw,
    meta: {
      docType,
      filename,
      caseNo,
      court,
      itemNo,
      address,
      itemType,
      appraisal,
      minBid,
      saleDate,
      claimDeadline,
      counts: { rights: rights.length, tenants: tenants.length },
    },
    warnings,
  };
}

module.exports = {
  parseAuctionDocument,
  parseRights,
  parseTenants,
  parseMoneyToken,
  toIsoDate,
  detectDocType,
};
