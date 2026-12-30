/**
 * 권리분석 엔진
 */

const MALSO_KEYWORDS = ['근저당', '저당', '가압류', '압류', '담보가등기', '경매개시결정'];
const ALWAYS_INHERIT = ['유치권', '법정지상권', '분묘기지권'];

// '미입력(미확인)'과 '확인 완료 · 해당 없음'을 구분하기 위한 명시적 확인 항목.
// 셋 중 하나라도 확인되지 않으면 위험도·권리클린·인수금액 0원을 확정으로 표시하지 않는다.
const CONFIRMATION_ITEMS = [
  { key: 'officialDocs', label: '공식 서류(등기부·매각물건명세서·현황조사서)' },
  { key: 'tenants', label: '임차인' },
  { key: 'specials', label: '특수권리' },
];
const PENDING_LABEL = '판단 보류 (미확인 항목 있음)';

function normalizeConfirmations(value) {
  const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out = {};
  CONFIRMATION_ITEMS.forEach(({ key }) => { out[key] = src[key] === true; });
  return out;
}

function buildConfirmation(value) {
  const flags = normalizeConfirmations(value);
  const items = CONFIRMATION_ITEMS.map(({ key, label }) => ({ key, label, confirmed: flags[key] }));
  const unconfirmed = items.filter((item) => !item.confirmed).map((item) => item.label);
  return { ...flags, confirmed: unconfirmed.length === 0, items, unconfirmed };
}

const SMALL_TENANT_REGION_KEYS = ['seoul', 'overcrowded', 'metro', 'other'];

const SMALL_TENANT_REGION_LABELS = {
  seoul: '서울특별시',
  overcrowded: '과밀억제권역(서울 제외)·세종·용인·화성·김포',
  metro: '광역시(과밀·군 제외)·안산·광주·파주·이천·평택',
  other: '그 밖의 지역',
};

const SMALL_TENANT_REGION_ALIASES = {
  seoul: 'seoul',
  '서울': 'seoul',
  '서울시': 'seoul',
  '서울특별시': 'seoul',
  overcrowded: 'overcrowded',
  overcrowded_area: 'overcrowded',
  '과밀억제권역': 'overcrowded',
  '과밀': 'overcrowded',
  metro: 'metro',
  metropolitan: 'metro',
  '광역시': 'metro',
  '기타지역': 'other',
  other: 'other',
  etc: 'other',
  '기타': 'other',
  '그밖의지역': 'other',
};

// 주택임대차보호법 시행령 별표의 지역 구분을 문자열만으로 받았을 때를 위한 보조 매칭.
// 시행령이 직접 나열한 세종·용인·화성·김포와 수도권정비계획법상 과밀억제권역 핵심 도시를 묶는다.
const OVERCROWDED_REGION_KEYWORDS = [
  '과밀억제권역', '과밀',
  '세종', '용인', '화성', '김포',
  '수원', '성남', '고양', '부천', '안양', '과천', '의왕', '군포', '시흥', '하남', '광명', '구리',
];
const METRO_REGION_KEYWORDS = [
  '광역시', '부산', '대구', '인천', '대전', '울산', '광주', '안산', '파주', '이천', '평택',
];

// 주택임대차보호법 시행령 제10조·제11조 소액임차인 최우선변제 기준표 개정 연혁.
// 부칙에 따라 임차주택에 대한 담보물권(근저당 등) 취득 시점의 시행령을 적용한다.
// 각 항목: [보증금 상한, 최우선변제 한도] (원 단위)
const SMALL_TENANT_SCHEDULE = [
  {
    effectiveFrom: '1984-06-14',
    amendedAt: '1984-06-14',
    decree: '대통령령 제11441호',
    tiers: {
      metropolitan: [3_000_000, 3_000_000],
      other: [2_000_000, 2_000_000],
    },
    regionTier: { seoul: 'metropolitan', metro: 'metropolitan', overcrowded: 'other', other: 'other' },
    tierLabels: { metropolitan: '특별시·직할시', other: '그 밖의 지역' },
  },
  {
    effectiveFrom: '1987-12-01',
    amendedAt: '1987-12-01',
    decree: '대통령령 제12283호',
    tiers: {
      metropolitan: [5_000_000, 5_000_000],
      other: [4_000_000, 4_000_000],
    },
    regionTier: { seoul: 'metropolitan', metro: 'metropolitan', overcrowded: 'other', other: 'other' },
    tierLabels: { metropolitan: '특별시·직할시', other: '그 밖의 지역' },
  },
  {
    effectiveFrom: '1990-02-19',
    amendedAt: '1990-02-19',
    decree: '대통령령 제12930호',
    tiers: {
      metropolitan: [20_000_000, 7_000_000],
      other: [15_000_000, 5_000_000],
    },
    regionTier: { seoul: 'metropolitan', metro: 'metropolitan', overcrowded: 'other', other: 'other' },
    tierLabels: { metropolitan: '특별시·직할시', other: '그 밖의 지역' },
  },
  {
    effectiveFrom: '1995-10-19',
    amendedAt: '1995-10-19',
    decree: '대통령령 제14785호',
    tiers: {
      metropolitan: [30_000_000, 12_000_000],
      other: [20_000_000, 8_000_000],
    },
    regionTier: { seoul: 'metropolitan', metro: 'metropolitan', overcrowded: 'other', other: 'other' },
    tierLabels: { metropolitan: '특별시·광역시(군지역 제외)', other: '그 밖의 지역' },
  },
  {
    effectiveFrom: '2001-09-15',
    amendedAt: '2001-09-15',
    decree: '대통령령 제17360호',
    tiers: {
      overcrowdedArea: [40_000_000, 16_000_000],
      metro: [35_000_000, 14_000_000],
      other: [30_000_000, 12_000_000],
    },
    regionTier: { seoul: 'overcrowdedArea', overcrowded: 'overcrowdedArea', metro: 'metro', other: 'other' },
    tierLabels: {
      overcrowdedArea: '수도권 과밀억제권역(서울 포함)',
      metro: '광역시(군지역·인천광역시 제외)',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2008-08-21',
    amendedAt: '2008-08-21',
    decree: '대통령령 제20971호',
    tiers: {
      overcrowdedArea: [60_000_000, 20_000_000],
      metro: [50_000_000, 17_000_000],
      other: [40_000_000, 14_000_000],
    },
    regionTier: { seoul: 'overcrowdedArea', overcrowded: 'overcrowdedArea', metro: 'metro', other: 'other' },
    tierLabels: {
      overcrowdedArea: '수도권 과밀억제권역(서울 포함)',
      metro: '광역시(군지역·인천광역시 제외)',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2010-07-26',
    amendedAt: '2010-07-21',
    decree: '대통령령 제22284호',
    tiers: {
      seoul: [75_000_000, 25_000_000],
      overcrowded: [65_000_000, 22_000_000],
      metro: [55_000_000, 19_000_000],
      other: [40_000_000, 14_000_000],
    },
    regionTier: { seoul: 'seoul', overcrowded: 'overcrowded', metro: 'metro', other: 'other' },
    tierLabels: {
      seoul: '서울특별시',
      overcrowded: '과밀억제권역(서울 제외)',
      metro: '광역시(과밀억제권역·군지역 제외)·안산·용인·김포·광주시',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2014-01-01',
    amendedAt: '2013-12-30',
    decree: '대통령령 제25035호',
    tiers: {
      seoul: [95_000_000, 32_000_000],
      overcrowded: [80_000_000, 27_000_000],
      metro: [60_000_000, 20_000_000],
      other: [45_000_000, 15_000_000],
    },
    regionTier: { seoul: 'seoul', overcrowded: 'overcrowded', metro: 'metro', other: 'other' },
    tierLabels: {
      seoul: '서울특별시',
      overcrowded: '과밀억제권역(서울 제외)',
      metro: '광역시(과밀억제권역·군지역 제외)·안산·용인·김포·광주시',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2016-03-31',
    amendedAt: '2016-03-31',
    decree: '대통령령 제27078호',
    tiers: {
      seoul: [100_000_000, 34_000_000],
      overcrowded: [80_000_000, 27_000_000],
      metro: [60_000_000, 20_000_000],
      other: [50_000_000, 17_000_000],
    },
    regionTier: { seoul: 'seoul', overcrowded: 'overcrowded', metro: 'metro', other: 'other' },
    tierLabels: {
      seoul: '서울특별시',
      overcrowded: '과밀억제권역(서울 제외)',
      metro: '광역시(과밀억제권역·군지역 제외)·세종·안산·용인·김포·광주시',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2018-09-18',
    amendedAt: '2018-09-18',
    decree: '대통령령 제29162호',
    tiers: {
      seoul: [110_000_000, 37_000_000],
      overcrowded: [100_000_000, 34_000_000],
      metro: [60_000_000, 20_000_000],
      other: [50_000_000, 17_000_000],
    },
    regionTier: { seoul: 'seoul', overcrowded: 'overcrowded', metro: 'metro', other: 'other' },
    tierLabels: {
      seoul: '서울특별시',
      overcrowded: '과밀억제권역(서울 제외)·세종·용인·화성시',
      metro: '광역시(과밀억제권역·군지역 제외)·안산·김포·광주·파주시',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2021-05-11',
    amendedAt: '2021-05-11',
    decree: '대통령령 제31673호',
    tiers: {
      seoul: [150_000_000, 50_000_000],
      overcrowded: [130_000_000, 43_000_000],
      metro: [70_000_000, 23_000_000],
      other: [60_000_000, 20_000_000],
    },
    regionTier: { seoul: 'seoul', overcrowded: 'overcrowded', metro: 'metro', other: 'other' },
    tierLabels: {
      seoul: '서울특별시',
      overcrowded: '과밀억제권역(서울 제외)·세종·용인·화성·김포시',
      metro: '광역시(과밀억제권역·군지역 제외)·안산·광주·파주·이천·평택시',
      other: '그 밖의 지역',
    },
  },
  {
    effectiveFrom: '2023-02-21',
    amendedAt: '2023-02-21',
    decree: '대통령령 제33254호',
    tiers: {
      seoul: [165_000_000, 55_000_000],
      overcrowded: [145_000_000, 48_000_000],
      metro: [85_000_000, 28_000_000],
      other: [75_000_000, 25_000_000],
    },
    regionTier: { seoul: 'seoul', overcrowded: 'overcrowded', metro: 'metro', other: 'other' },
    tierLabels: {
      seoul: '서울특별시',
      overcrowded: '과밀억제권역(서울 제외)·세종·용인·화성·김포시',
      metro: '광역시(과밀억제권역·군지역 제외)·안산·광주·파주·이천·평택시',
      other: '그 밖의 지역',
    },
  },
];

// 하위 호환용 최신(2023.2.21. 시행) 표
const CHOI_U_SEON = SMALL_TENANT_SCHEDULE[SMALL_TENANT_SCHEDULE.length - 1].tiers;

function normalizeRegionKey(region) {
  const key = String(region || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!key) return 'other';
  if (SMALL_TENANT_REGION_ALIASES[key]) return SMALL_TENANT_REGION_ALIASES[key];
  if (SMALL_TENANT_REGION_KEYS.includes(key)) return key;
  if (key.includes('서울')) return 'seoul';
  if (OVERCROWDED_REGION_KEYWORDS.some((keyword) => key.includes(keyword))) return 'overcrowded';
  if (METRO_REGION_KEYWORDS.some((keyword) => key.includes(keyword))) return 'metro';
  return 'other';
}

function formatIsoDateKorean(iso) {
  if (!isValidDateString(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}.${m}.${d}.`;
}

function resolveSmallTenantCriteria({ date = '', region = 'other' } = {}) {
  const regionKey = normalizeRegionKey(region);
  const latest = SMALL_TENANT_SCHEDULE[SMALL_TENANT_SCHEDULE.length - 1];
  const basisDate = normalizeDate(date || '');
  const hasValidDate = isValidDateString(basisDate);
  const hasDateInput = Boolean(String(date || '').trim());

  if (hasValidDate && basisDate < SMALL_TENANT_SCHEDULE[0].effectiveFrom) {
    return {
      region: regionKey,
      regionGroup: regionKey,
      regionLabel: SMALL_TENANT_REGION_LABELS[regionKey],
      basisDate,
      basisSource: 'malso',
      beforeFirstEffective: true,
      tier: '',
      tierLabel: SMALL_TENANT_REGION_LABELS[regionKey],
      effectiveFrom: '',
      amendedAt: '',
      decree: '',
      depositLimit: 0,
      priorityLimit: 0,
      note: `${formatIsoDateKorean(basisDate)} 설정 담보물권은 소액임차인 최우선변제 기준이 처음 시행된 1984.6.14. 이전이어서 최우선변제금을 0원으로 계산했습니다.`,
    };
  }

  let entry = latest;
  let basisSource = 'fallback';
  if (hasValidDate) {
    basisSource = 'malso';
    for (const candidate of SMALL_TENANT_SCHEDULE) {
      if (candidate.effectiveFrom <= basisDate) entry = candidate;
      else break;
    }
  }

  const tierKey = entry.regionTier[regionKey] || entry.regionTier.other;
  const [depositLimit, priorityLimit] = entry.tiers[tierKey] || entry.tiers.other;
  const tierLabel = entry.tierLabels[tierKey] || SMALL_TENANT_REGION_LABELS[regionKey] || '그 밖의 지역';
  const effectiveLabel = formatIsoDateKorean(entry.effectiveFrom);
  const decreeLabel = entry.decree ? ` (${entry.decree})` : '';
  const amountText = depositLimit > 0
    ? `보증금 ${formatMoney(depositLimit)} 이하, 최우선변제 ${formatMoney(priorityLimit)} (${tierLabel})`
    : `소액임차인 기준 없음 (${tierLabel})`;
  let note = '';
  if (basisSource === 'malso') {
    note = `${formatIsoDateKorean(basisDate)} 설정 담보물권 기준 ${effectiveLabel} 시행령${decreeLabel} 적용 — ${amountText}`;
  } else if (hasDateInput) {
    note = `말소기준권리 설정일(${cleanText(date)})을 날짜로 확인할 수 없어 최신 ${effectiveLabel} 시행령${decreeLabel} 기준표를 적용했습니다 — ${amountText}`;
  } else {
    note = `말소기준권리 설정일이 없어 최신 ${effectiveLabel} 시행령${decreeLabel} 기준표를 적용했습니다 — ${amountText}`;
  }

  return {
    region: regionKey,
    regionGroup: regionKey,
    regionLabel: SMALL_TENANT_REGION_LABELS[regionKey],
    tier: tierKey,
    tierLabel,
    basisDate: hasValidDate ? basisDate : null,
    basisSource,
    beforeFirstEffective: false,
    effectiveFrom: entry.effectiveFrom,
    amendedAt: entry.amendedAt,
    decree: entry.decree,
    depositLimit,
    priorityLimit,
    note,
  };
}

function parseMoney(s) {
  if (!s) return 0;
  const text = String(s).replace(/\s+/g, '').trim();
  if (/^-/.test(text)) return 0;

  if (/[억만천]/.test(text)) {
    let total = 0;
    const eok = text.match(/([0-9,]+(?:\.\d+)?)억/);
    const man = text.match(/([0-9,]+(?:\.\d+)?)만/);
    const cheon = text.match(/([0-9,]+(?:\.\d+)?)천/);
    if (eok) total += Math.round(Number(eok[1].replace(/,/g, '')) * 100_000_000);
    if (man) total += Math.round(Number(man[1].replace(/,/g, '')) * 10_000);
    if (!man && cheon) total += Math.round(Number(cheon[1].replace(/,/g, '')) * 10_000_000);
    if (Number.isFinite(total) && total > 0) return total;
  }

  const digits = text.replace(/[^0-9]/g, '');
  const parsed = digits ? parseInt(digits, 10) : 0;
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function normalizeDate(s) {
  if (!s) return '';
  const text = String(s).trim().replace(/\s+/g, '');

  const compact = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    const [, y, mo, d] = compact;
    return `${y}-${mo}-${d}`;
  }

  const separated = text.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\.?/);
  if (separated) {
    const [, y, mo, d] = separated;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  const korean = text.match(/(\d{4})년(\d{1,2})월(\d{1,2})일?/);
  if (korean) {
    const [, y, mo, d] = korean;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  return text;
}

function isValidDateString(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function compareDate(a, b) {
  if (!isValidDateString(a) || !isValidDateString(b)) return null;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function formatMoney(n) {
  const safe = Math.max(0, Number(n || 0));
  if (!safe) return '-';
  const 억 = Math.floor(safe / 100_000_000);
  const 만 = Math.floor((safe % 100_000_000) / 10_000);
  const parts = [];
  if (억) parts.push(`${억}억`);
  if (만) parts.push(`${만.toLocaleString('ko-KR')}만`);
  return (parts.join(' ') || '0') + '원';
}

function normalizeRights(raw = []) {
  return safeArray(raw)
    .filter((r) => r && typeof r === 'object')
    .map((r) => {
      const date = normalizeDate(r['접수일자'] || r['접수일'] || r['접수'] || r.date || '');
      return {
        date,
        dateValid: !date || isValidDateString(date),
        type: cleanText(r['권리종류'] || r['등기'] || r.type || r['권리'] || ''),
        holder: cleanText(r['권리자'] || r['등기명의인'] || r.holder || ''),
        amount: parseMoney(r['채권금액'] || r['채권최고액'] || r['금액'] || r.amount || ''),
        _userMalso: Boolean(r._userMalso),
      };
    })
    .filter((r) => r.date || r.type || r.holder || r.amount);
}

function normalizeTenants(raw = []) {
  return safeArray(raw)
    .filter((t) => t && typeof t === 'object')
    .map((t) => {
      const moveIn = normalizeDate(t['전입신고일자'] || t['전입일'] || t['전입'] || t.moveIn || '');
      const fixed = normalizeDate(t['확정일자'] || t.fixed || '');
      const daehangDate = normalizeDate(t['대항력발생일'] || t['대항력 발생일'] || t['대항력취득일'] || t.daehangDate || '');
      const claimDate = normalizeDate(t['배당요구일'] || t['배당요구일자'] || t.claimDate || '');
      return {
        name: cleanText(t['임차인'] || t['성명'] || t.name || ''),
        moveIn,
        moveInValid: !moveIn || isValidDateString(moveIn),
        fixed,
        fixedValid: !fixed || isValidDateString(fixed),
        daehangDate,
        daehangDateValid: !daehangDate || isValidDateString(daehangDate),
        claimDate,
        claimDateValid: !claimDate || isValidDateString(claimDate),
        dividendClaim: normalizeDividendClaim(t['배당요구여부'] || t['배당요구 여부'] || t['배당요구'] || t.dividendClaim || ''),
        claimDeadlineMet: normalizeClaimDeadlineMet(t['배당요구종기충족'] || t['배당요구종기 충족'] || t['종기충족'] || t.claimDeadlineMet || ''),
        deposit: parseMoney(t['보증금'] || t['임차보증금'] || t.deposit || ''),
      };
    })
    .filter((t) => t.name || t.moveIn || t.fixed || t.deposit || t.claimDate || t.daehangDate || t.dividendClaim !== '미확인' || t.claimDeadlineMet !== '미확인');
}

function normalizeDividendClaim(value) {
  const text = cleanText(value);
  if (!text) return '미확인';
  if (/^(?:없음|미신청|아니오|아니요|무|no|n|false|0)$/i.test(text) || /배당요구[^.\n]{0,12}(?:없음|하지\s*않|미신청|안\s*함)/.test(text)) return '없음';
  if (/^(?:있음|신청|완료|유|예|yes|y|true|1)$/i.test(text) || /배당요구[^.\n]{0,12}(?:있음|신청|완료|함)/.test(text)) return '있음';
  return '미확인';
}

function normalizeClaimDeadlineMet(value) {
  const text = cleanText(value);
  if (!text) return '미확인';
  if (/미충족|경과|지남|넘김|종기\s*후|기한\s*후|기한\s*경과/.test(text)) return '미충족';
  if (/충족|이내|기한\s*내|종기\s*내|기한\s*준수/.test(text)) return '충족';
  return '미확인';
}

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function hasAnyValue(obj, keys) {
  return keys.some((key) => cleanText(obj?.[key]));
}

function manualMalsoRight(manual = {}) {
  const malso = manual?.malso || {};
  if (!hasAnyValue(malso, ['date', 'type', 'holder', 'amount', '접수일자', '권리종류', '권리자', '채권금액'])) return null;
  return {
    date: cleanText(malso.date || malso['접수일자'] || malso['접수일']),
    type: cleanText(malso.type || malso['권리종류']) || '근저당권',
    holder: cleanText(malso.holder || malso['권리자']),
    amount: cleanText(malso.amount || malso['채권금액'] || malso['채권최고액']),
    _userMalso: true,
  };
}

function manualSpecialRights(manual = {}) {
  return safeArray(manual?.specials)
    .filter((special) => hasAnyValue(special, ['date', 'type', 'holder', 'amount', '접수일자', '권리종류', '권리자', '채권금액']))
    .map((special) => ({
      date: cleanText(special.date || special['접수일자'] || special['접수일']),
      type: cleanText(special.type || special['권리종류']) || '유치권',
      holder: cleanText(special.holder || special['권리자']),
      amount: cleanText(special.amount || special['채권금액'] || special['채권최고액']),
    }));
}

function manualTenantRows(manual = {}) {
  return safeArray(manual?.tenants)
    .map((tenant) => ({
      name: cleanText(tenant?.name || tenant?.['임차인'] || tenant?.['성명']),
      moveIn: cleanText(tenant?.moveIn || tenant?.['전입일'] || tenant?.['전입신고일자']),
      fixed: cleanText(tenant?.fixed || tenant?.['확정일자']),
      deposit: cleanText(tenant?.deposit || tenant?.['보증금'] || tenant?.['임차보증금']),
      dividendClaim: cleanText(tenant?.dividendClaim || tenant?.['배당요구여부'] || tenant?.['배당요구 여부'] || tenant?.['배당요구']),
      claimDate: cleanText(tenant?.claimDate || tenant?.['배당요구일'] || tenant?.['배당요구일자']),
      claimDeadlineMet: cleanText(tenant?.claimDeadlineMet || tenant?.['배당요구종기충족'] || tenant?.['배당요구종기 충족'] || tenant?.['종기충족']),
      daehangDate: cleanText(tenant?.daehangDate || tenant?.['대항력발생일'] || tenant?.['대항력 발생일'] || tenant?.['대항력취득일']),
    }))
    .filter((tenant) => hasAnyValue(tenant, ['name', 'moveIn', 'fixed', 'deposit', 'claimDate', 'daehangDate', 'dividendClaim', 'claimDeadlineMet']));
}

function normalizeAnalyzePayload(input, fallbackRegion = 'other') {
  if (!input || typeof input !== 'object' || !input.raw || typeof input.raw !== 'object') {
    return { raw: input || {}, region: fallbackRegion || 'other', confirmations: input?.confirmations };
  }

  const raw = input.raw || {};
  const manual = input.manual && typeof input.manual === 'object' ? input.manual : {};
  const rights = [...safeArray(raw.rights)];
  const malso = manualMalsoRight(manual);
  if (malso) rights.push(malso);
  rights.push(...manualSpecialRights(manual));

  const manualTenants = manualTenantRows(manual);
  const tenants = manualTenants.length ? manualTenants : safeArray(raw.tenants);

  return {
    raw: {
      ...raw,
      rights,
      tenants,
    },
    region: input.region || fallbackRegion || 'other',
    confirmations: manual.confirmations,
  };
}

function findMalso(rights) {
  const userSelected = rights.find((r) => r._userMalso && r.dateValid);
  if (userSelected) return userSelected;

  const candidates = rights.filter((r) => r.dateValid && MALSO_KEYWORDS.some((k) => r.type.includes(k)));
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  return candidates[0];
}

function analyzeRights(rights, malso) {
  const sorted = [...rights].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  return sorted.map((r) => {
    const out = { ...r };
    if (!r.dateValid) {
      out.status = '?';
      out.reason = '접수일자 형식이 올바르지 않아 권리 순위를 판단할 수 없습니다.';
    } else if (ALWAYS_INHERIT.some((k) => r.type.includes(k))) {
      out.status = '인수';
      out.reason = `${r.type}은(는) 경매로 소멸되지 않을 수 있는 특수권리입니다. 원본 서류 확인이 필요합니다.`;
    } else if (!malso) {
      out.status = '?';
      out.reason = '말소기준권리를 확정할 수 없습니다.';
    } else if (r._userMalso || r === malso) {
      out.status = '소멸';
      out.isMalso = true;
      out.reason = r._userMalso
        ? '사용자가 입력한 말소기준권리입니다.'
        : '등기부에서 자동으로 찾은 최선순위 말소기준권리입니다.';
    } else {
      const cmp = compareDate(r.date, malso.date);
      if (cmp === null) {
        out.status = '?';
        out.reason = '날짜 비교가 불가능해 인수·소멸 여부를 판단할 수 없습니다.';
      } else if (cmp < 0) {
        out.status = '인수';
        out.reason = '말소기준보다 선순위로 보입니다. 인수 여부 원본 확인이 필요합니다.';
      } else {
        out.status = '소멸';
        out.reason = '말소기준 이후 권리로 추정됩니다.';
      }
    }
    return out;
  });
}

function analyzeTenants(tenants, malso) {
  return tenants.map((t) => {
    const out = { ...t };
    const basisDate = t.daehangDate || t.moveIn;
    const basisValid = t.daehangDate ? t.daehangDateValid !== false : t.moveInValid !== false;
    if (!basisDate) {
      out.daehang = '확인필요';
      out.reason = t.daehangDate ? '대항력 발생일 형식이 올바르지 않아 대항력 판단이 불가능합니다.' : '전입신고일(또는 대항력 발생일)이 없어 대항력 판단이 불가능합니다.';
    } else if (!basisValid) {
      out.daehang = '확인필요';
      out.reason = t.daehangDate ? '대항력 발생일 형식이 올바르지 않아 대항력 판단이 불가능합니다.' : '전입신고일 형식이 올바르지 않아 대항력 판단이 불가능합니다.';
    } else if (t.fixed && !t.fixedValid) {
      out.daehang = '확인필요';
      out.reason = '확정일자 형식이 올바르지 않아 배당순위 판단이 불안정합니다.';
    } else if (!malso) {
      out.daehang = '?';
      out.reason = '말소기준권리를 확정할 수 없습니다.';
    } else {
      const cmp = compareDate(basisDate, malso.date);
      if (cmp === null) {
        out.daehang = '확인필요';
        out.reason = '대항력 발생일과 말소기준일 비교가 불가능합니다.';
      } else if (cmp < 0) {
        out.daehang = '있음';
        out.reason = `대항력 발생일(${basisDate})이 말소기준권리(${malso.date})보다 빠릅니다. 배당에서 보증금 전액을 받지 못하면 매수인 인수 가능성이 있습니다.`;
      } else {
        out.daehang = '없음';
        out.reason = `대항력 발생일(${basisDate}) ≥ 말소기준(${malso.date}) → 대항력 없음으로 추정`;
      }
    }

    // 배당요구 여부·종기 충족 여부로 배당 참여 가능성과 인수 위험을 구분한다.
    const claim = t.dividendClaim || '미확인';
    const met = t.claimDeadlineMet || '미확인';
    let dividendStatus = '불명확';
    if (claim === '없음') dividendStatus = '없음';
    else if (claim === '있음') {
      if (met === '충족') dividendStatus = '있음';
      else if (met === '미충족') dividendStatus = '없음';
      else dividendStatus = '불명확';
    }
    out.dividendClaim = claim;
    out.claimDeadlineMet = met;
    out.dividendStatus = dividendStatus;
    out.dividendUnclear = false;
    out.inheritanceStatus = 'none';
    if (out.daehang === '있음') {
      if (dividendStatus === '없음') {
        out.inheritanceStatus = 'inherited';
        out.reason += claim === '없음'
          ? ' 배당요구가 없어 배당으로 소멸하지 않고 보증금 전액이 매수인 인수로 남습니다.'
          : ' 배당요구종기를 충족하지 못해 배당으로 소멸하지 않고 보증금 전액이 매수인 인수로 남습니다.';
      } else if (dividendStatus === '불명확') {
        out.inheritanceStatus = 'unclear';
        out.dividendUnclear = true;
        out.reason += ' 배당요구 여부·종기 충족을 확인할 수 없어 인수금액 0원으로 확정할 수 없고 미확인/인수 가능성 확인이 필요합니다.';
      } else {
        out.inheritanceStatus = 'claimed';
        out.reason += ' 배당요구가 확인되어 배당에 참여하며, 배당 후 미배당 보증금만 인수될 수 있습니다.';
      }
    } else if ((out.daehang === '확인필요' || out.daehang === '?') && Number(t.deposit || 0) > 0) {
      out.inheritanceStatus = 'unclear';
      out.dividendUnclear = true;
      out.reason += ' 대항력이 불명확해 미확인/인수 가능성 확인이 필요합니다(인수금액 0원 확정 금지).';
    }

    if (!t.deposit) {
      out.depositWarning = '보증금이 0원이거나 입력되지 않아 인수금액 계산이 제한됩니다.';
    }
    return out;
  });
}

function simulateBaedang(bidPrice, rights, tenants, region, criteria) {
  const rawBid = Number(bidPrice);
  const safeBid = Number.isFinite(rawBid) ? Math.max(0, rawBid) : 0;
  let remain = safeBid;
  const allocations = [];
  // 같은 임차인·권리 객체로 재계산할 때 이전 배당 누적이 남지 않도록 초기화한다.
  safeArray(rights).forEach((r) => { r._baedang = 0; });
  safeArray(tenants).forEach((t) => { t._choi = 0; t._baedang = 0; });

  const cost = Math.round(safeBid * 0.03);
  allocations.push({ order: 1, label: '경매집행비용(임의 추정 3%)', amount: cost });
  remain = Math.max(0, remain - cost);

  const resolved = criteria || resolveSmallTenantCriteria({ date: '', region });
  const limit = Number.isFinite(Number(resolved.depositLimit)) ? Math.max(0, Number(resolved.depositLimit)) : 0;
  const maxAmt = Number.isFinite(Number(resolved.priorityLimit)) ? Math.max(0, Number(resolved.priorityLimit)) : 0;
  const half = Math.floor(safeBid / 2);
  let choiTotal = 0;
  // 배당요구가 없거나(종기 미충족 포함) 배당요구 여부가 불명확한 임차인은 배당으로 소멸하지 않는다.
  // (직접 simulateBaedang을 호출하는 구버전 임차인 객체는 dividendClaim이 없으므로 기존대로 참여시킨다.)
  const dividendEligible = (t) => !(t.dividendClaim === '없음' || t.dividendClaim === '미확인' || t.dividendStatus === '없음' || t.dividendStatus === '불명확');
  tenants.forEach((t) => {
    // 소액임차인 최우선변제는 대항요건(전입신고)과 배당요구를 갖춘 임차인에게만 적용한다.
    const hasDaehangRequirement = Boolean((t.daehangDate || t.moveIn) && (t.daehangDate ? t.daehangDateValid !== false : t.moveInValid));
    if (hasDaehangRequirement && dividendEligible(t) && limit > 0 && maxAmt > 0 && t.deposit > 0 && t.deposit <= limit) {
      const allow = Math.max(0, Math.min(t.deposit, maxAmt, half - choiTotal));
      if (allow > 0) {
        allocations.push({ order: 2, label: `소액임차인 최우선변제 (${t.name || '임차인'})`, amount: allow });
        t._choi = allow;
        choiTotal += allow;
      } else {
        t._choi = 0;
      }
    } else {
      t._choi = 0;
    }
  });
  remain = Math.max(0, remain - choiTotal);

  const priority = [];
  rights.forEach((r) => {
    if (r.dateValid && /근저당|저당|전세권|담보가등기/.test(r.type) && r.status === '소멸') {
      priority.push({ kind: 'right', date: r.date, label: `${r.type} (${r.holder})`, amount: r.amount, ref: r });
    }
  });
  tenants.forEach((t) => {
    if (dividendEligible(t) && t.deposit > 0 && t.fixed && t.fixedValid && t.moveInValid) {
      const choi = Number.isFinite(Number(t._choi)) ? Math.max(0, Number(t._choi)) : 0;
      const remainDep = Math.max(0, t.deposit - choi);
      if (remainDep > 0) {
        const wuseon = t.fixed > t.moveIn ? t.fixed : t.moveIn;
        priority.push({ kind: 'tenant', date: wuseon, label: `임차인 우선변제 (${t.name || '임차인'})`, amount: remainDep, ref: t });
      }
    }
  });
  priority.sort((a, b) => a.date.localeCompare(b.date));

  priority.forEach((p) => {
    if (remain <= 0) return;
    const claim = Number.isFinite(Number(p.amount)) ? Math.max(0, Number(p.amount)) : 0;
    const pay = Math.max(0, Math.min(claim, remain));
    if (!pay) return;
    allocations.push({ order: 3, label: `${p.label} — ${p.date}`, amount: pay });
    p.ref._baedang = Math.max(0, (p.ref._baedang || 0) + pay);
    remain = Math.max(0, remain - pay);
  });

  return { bidPrice: safeBid, allocations, surplus: remain };
}

function calculateInherited(rights, tenants) {
  const items = [];
  let total = 0;
  let unclear = false;
  rights.forEach((r) => {
    if (r.status === '인수') {
      const amount = Math.max(0, Number(r.amount || 0));
      const note = ALWAYS_INHERIT.some((k) => r.type.includes(k)) ? '특수권리 확인 필요' : '선순위 권리 인수 가능성';
      items.push({ label: `${r.type} (${r.holder})`, amount, note });
      total += amount;
    }
  });
  tenants.forEach((t) => {
    const deposit = Math.max(0, Number(t.deposit || 0));
    if (t.daehang === '있음') {
      if (t.dividendStatus === '없음') {
        // 배당요구 없음(또는 종기 미충족) → 배당으로 소멸하지 않아 보증금 전액이 인수금액으로 남는다.
        if (deposit > 0) {
          const label = t.dividendClaim === '있음'
            ? `배당요구종기 미충족 임차인 인수 보증금 (${t.name || '임차인'})`
            : `배당요구 없는 대항력 임차인 인수 보증금 (${t.name || '임차인'})`;
          items.push({
            label,
            amount: deposit,
            note: '배당요구 없음 — 배당으로 소멸하지 않고 보증금 전액이 인수됩니다.',
          });
          total += deposit;
        }
      } else if (t.dividendStatus === '불명확' || t.dividendUnclear) {
        // 불명확 → 0원으로 확정하지 않고 미확인/인수 가능성 확인 필요로 차단(보수적으로 전액 반영).
        if (deposit > 0) {
          items.push({
            label: `미확인 대항력 임차인 인수 가능 보증금 (${t.name || '임차인'})`,
            amount: deposit,
            note: '미확인/인수 가능성 확인 필요 — 배당요구·종기 충족·대항력 확인 필요',
            unclear: true,
          });
          total += deposit;
        }
        unclear = true;
      } else {
        const received = Math.max(0, (t._choi || 0) + (t._baedang || 0));
        const unpaid = Math.max(0, deposit - received);
        if (unpaid > 0) {
          items.push({
            label: `대항력 임차인 미배당 보증금 추정 (${t.name || '임차인'})`,
            amount: unpaid,
            note: '배당 후 미배당 보증금 추정액입니다. 실제 배당 결과에 따라 보증금 전액 인수 가능성도 확인해야 합니다.',
          });
          total += unpaid;
        }
      }
    } else if ((t.daehang === '확인필요' || t.daehang === '?') && deposit > 0) {
      const received = Math.max(0, (t._choi || 0) + (t._baedang || 0));
      const potential = Math.max(0, deposit - received);
      if (potential > 0) {
        items.push({
          label: `대항력 미확인 임차인 인수 가능 보증금 (${t.name || '임차인'})`,
          amount: potential,
          note: '미확인/인수 가능성 확인 필요 — 대항력 확인 필요',
          unclear: true,
        });
        total += potential;
      }
      unclear = true;
    }
  });
  return { total: Math.max(0, total), items, unclear };
}

function assessRisk(rights, tenants, inherited, minBid, malso) {
  const flags = [];
  let level = 'ok';

  if (!malso) {
    flags.push({ sev: 'warn', msg: '말소기준권리를 확정할 수 없습니다.' });
    level = 'warn';
  }

  const invalidRights = rights.filter((r) => r.date && !r.dateValid);
  if (invalidRights.length) {
    flags.push({ sev: 'warn', msg: `접수일자 형식 확인이 필요한 권리 ${invalidRights.length}건` });
    level = 'warn';
  }

  const invalidTenantDates = tenants.filter((t) => (t.moveIn && !t.moveInValid) || (t.fixed && !t.fixedValid));
  if (invalidTenantDates.length) {
    flags.push({ sev: 'warn', msg: `날짜 형식 확인이 필요한 임차인 ${invalidTenantDates.length}명` });
    level = 'warn';
  }

  const zeroDepositTenants = tenants.filter((t) => !t.deposit);
  if (zeroDepositTenants.length) {
    flags.push({ sev: 'warn', msg: `보증금 확인이 필요한 임차인 ${zeroDepositTenants.length}명` });
    level = 'warn';
  }

  const unknownTenants = tenants.filter((t) => t.daehang === '확인필요' || t.daehang === '?');
  if (unknownTenants.length) {
    flags.push({ sev: 'warn', msg: `대항력 판단 불가 임차인 ${unknownTenants.length}명` });
    level = 'warn';
  }

  const unclearDividendTenants = tenants.filter((t) => t.dividendUnclear || t.inheritanceStatus === 'unclear');
  if (unclearDividendTenants.length) {
    flags.push({ sev: 'warn', msg: `임차인 배당요구·종기·대항력 미확인 ${unclearDividendTenants.length}명 — 미확인/인수 가능성 확인 필요(인수금액 0원 확정 금지)` });
    if (level === 'ok') level = 'warn';
  }

  const noClaimTenants = tenants.filter((t) => t.daehang === '있음' && t.dividendStatus === '없음' && Number(t.deposit || 0) > 0);
  if (noClaimTenants.length) {
    flags.push({ sev: 'danger', msg: `배당요구 없는 대항력 임차인 ${noClaimTenants.length}명 — 배당으로 소멸하지 않고 보증금 전액 인수 가능` });
    level = 'danger';
  }

  const special = rights.filter((r) => ALWAYS_INHERIT.some((k) => r.type.includes(k)));
  if (special.length) {
    flags.push({ sev: 'danger', msg: `특수권리 ${special.length}건 (${special.map((r) => r.type).join(', ')})` });
    level = 'danger';
  }

  const daehang = tenants.filter((t) => t.daehang === '있음');
  if (daehang.length) {
    const depositSum = daehang.reduce((sum, t) => sum + Math.max(0, Number(t.deposit || 0)), 0);
    flags.push({
      sev: depositSum > 0 ? 'danger' : 'warn',
      msg: `대항력 있는 것으로 보이는 임차인 ${daehang.length}명. 배당 부족 시 보증금 인수 가능성이 있습니다.`,
    });
    if (depositSum > 0 || inherited.total > 0) level = 'danger';
    else if (level === 'ok') level = 'warn';
  }

  const safeMinBid = Math.max(0, Number(minBid || 0));
  if (inherited.total > 0 && safeMinBid) {
    const ratio = inherited.total / safeMinBid;
    if (ratio >= 0.3) {
      flags.push({ sev: 'danger', msg: `배당 후 미배당 추정액이 최저가의 ${(ratio * 100).toFixed(0)}%입니다.` });
      level = 'danger';
    } else if (ratio >= 0.05) {
      flags.push({ sev: 'warn', msg: `배당 후 미배당 추정액이 최저가의 ${(ratio * 100).toFixed(0)}%입니다.` });
      if (level === 'ok') level = 'warn';
    }
  }

  if (!flags.length) flags.push({ sev: 'ok', msg: '입력값 기준으로 큰 인수 위험은 보이지 않습니다. 원본 서류 재확인은 필요합니다.' });
  return { level, flags };
}

function applyConfirmationToRisk(risk, confirmation) {
  if (confirmation.confirmed) return risk;
  const pendingMsg = `미확인 항목이 있어 판단을 보류했습니다: ${confirmation.unconfirmed.join(' · ')}`;
  const concrete = risk.flags.filter((flag) => flag.sev !== 'ok');
  return {
    level: risk.level,
    flags: [{ sev: 'warn', msg: pendingMsg }, ...concrete],
  };
}

function recommendBid(appraisal, minBid, inheritedTotal) {
  const safeAppraisal = Math.max(0, Number(appraisal || 0));
  const safeMinBid = Math.max(0, Number(minBid || 0));
  const safeInherited = Math.max(0, Number(inheritedTotal || 0));
  if (!safeAppraisal || !safeMinBid) return null;
  const taxAndOther = safeAppraisal * 0.056;
  const rawUpper = Math.floor(Math.min(safeAppraisal * 0.85, safeAppraisal - safeInherited - taxAndOther));
  const upper = Math.max(safeMinBid, rawUpper, 0);
  return { lower: safeMinBid, upper, base: safeAppraisal };
}

function generateExplanation(rep) {
  const lines = [];
  const confirmed = Boolean(rep.confirmation?.confirmed);
  if (rep.malso) {
    lines.push(
      `<p><b>1. 말소기준권리</b><br>` +
      `${rep.malso.date}에 ${rep.malso.holder || '-'}가 설정한 <b>${rep.malso.type}</b>을 말소기준권리로 보고 분석했습니다. ` +
      `이 날짜 이후의 권리는 소멸되는 것으로 추정하고, 이전 권리는 인수 가능성이 있는 것으로 표시했습니다.</p>`
    );
  } else {
    lines.push(`<p><b>1. 말소기준권리</b><br>말소기준권리를 확정할 수 없어 권리분석 신뢰도가 낮습니다. 등기부상 최선순위 권리를 다시 확인하세요.</p>`);
  }
  const inheritList = rep.rights.filter((r) => r.status === '인수');
  if (inheritList.length) {
    lines.push(
      `<p><b>2. 인수 가능 권리</b><br>` +
      `${inheritList.map((r) => r.type).join(', ')}는 낙찰자 인수 가능성이 있습니다. ` +
      `입력값 기준 인수 추정금액은 ${formatMoney(rep.inherited.total)}입니다.</p>`
    );
  } else if (!confirmed) {
    lines.push(`<p><b>2. 인수 권리</b><br>미확인 항목(${rep.confirmation?.unconfirmed?.join(', ') || '-'})이 있어 낙찰자가 인수할 선순위 권리가 없다고 단정할 수 없습니다.</p>`);
  } else {
    lines.push(`<p><b>2. 인수 권리</b><br>확인 완료된 입력값 기준으로는 낙찰자가 인수할 선순위 권리가 없습니다.</p>`);
  }
  if (rep.tenants.length) {
    const daehang = rep.tenants.filter((t) => t.daehang === '있음');
    const noClaim = daehang.filter((t) => t.dividendStatus === '없음');
    const unclear = rep.tenants.filter((t) => t.dividendUnclear || t.inheritanceStatus === 'unclear');
    if (daehang.length) {
      const depositSum = daehang.reduce((sum, t) => sum + Math.max(0, Number(t.deposit || 0)), 0);
      lines.push(
        `<p><b>3. 임차인</b><br>${daehang.length}명이 대항력 있는 임차인으로 추정됩니다. ` +
        `입력 보증금 합계는 ${formatMoney(depositSum)}이며, 배당에서 보증금 전액을 받지 못하면 미배당 잔액이 매수인에게 인수될 수 있습니다.</p>`
      );
    } else {
      lines.push(`<p><b>3. 임차인</b><br>입력값 기준으로는 후순위 임차인으로 보입니다. 전입일·확정일자·배당요구 여부를 원본에서 재확인하세요.</p>`);
    }
    if (noClaim.length) {
      lines.push(`<p><b>3-1. 배당요구 없음</b><br>${noClaim.map((t) => t.name || '임차인').join(', ')}은(는) 배당요구가 없어(또는 종기 미충족) 배당으로 소멸하지 않고 보증금 전액이 매수인 인수로 남습니다.</p>`);
    }
    if (unclear.length) {
      lines.push(`<p><b>3-2. 미확인/인수 가능성 확인 필요</b><br>${unclear.map((t) => t.name || '임차인').join(', ')}의 배당요구·종기 충족·대항력이 불명확해 인수금액을 0원으로 확정하지 않았습니다. 원본 명세서로 확인이 필요합니다.</p>`);
    }
  } else if (!confirmed) {
    lines.push('<p><b>3. 임차인</b><br>임차인 확인이 완료되지 않아 임차인이 없다고 단정할 수 없습니다.</p>');
  }
  const total = !confirmed
    ? `${PENDING_LABEL}: ${(rep.confirmation?.unconfirmed || []).join(', ')} 확인이 필요해 위험도·인수금액을 확정하지 않았습니다.`
    : ({
      ok: '확인 완료된 입력값 기준으로 큰 인수 위험은 보이지 않습니다. 다만 원본 서류와 등기부 확인은 필수입니다.',
      warn: `인수 추정금액 ${formatMoney(rep.inherited.total)}을 실질 투자비에 반영해 판단하세요.`,
      danger: `대항력 임차인 또는 인수 가능 권리가 있습니다. 표시된 인수 추정금액은 배당 후 미배당액 기준의 1차 추정이며, 실제 배당 결과에 따라 보증금 전액 인수 가능성까지 확인해야 합니다.`,
    }[rep.risk.level] || '원본 서류 재확인이 필요합니다.');
  lines.push(`<p><b>4. 총평 · ${confirmed ? rep.risk.level.toUpperCase() : '판단 보류'}</b><br>${total}</p>`);
  if (rep.smallTenantCriteria?.note) {
    lines.push(`<p><b>5. 소액임차인 기준</b><br>${rep.smallTenantCriteria.note}</p>`);
  }
  return lines.join('');
}

function analyzeCase(raw, region = 'other') {
  const safeInput = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const normalized = normalizeAnalyzePayload(safeInput, region);
  const safeRaw = normalized.raw && typeof normalized.raw === 'object' && !Array.isArray(normalized.raw) ? normalized.raw : {};
  const effectiveRegion = cleanText(normalized.region || region || 'other') || 'other';
  let confirmation = buildConfirmation(normalized.confirmations);
  const rights = normalizeRights(safeRaw.rights);
  const tenantsRaw = normalizeTenants(safeRaw.tenants);
  const malso = findMalso(rights);
  const analyzedRights = analyzeRights(rights, malso);
  const tenants = analyzeTenants(tenantsRaw, malso);

  const basic = safeRaw.basic && typeof safeRaw.basic === 'object' && !Array.isArray(safeRaw.basic) ? safeRaw.basic : {};
  const minBid = parseMoney(basic['최저매각가격'] || basic['최저가']);
  const appraisal = parseMoney(basic['감정평가액'] || basic['감정가']);

  const smallTenantCriteria = resolveSmallTenantCriteria({ date: malso?.date || '', region: effectiveRegion });
  const baedang = simulateBaedang(minBid || appraisal || 100_000_000, analyzedRights, tenants, effectiveRegion, smallTenantCriteria);
  const inheritedBase = calculateInherited(analyzedRights, tenants);
  // 임차인의 배당요구·종기 충족·대항력이 하나라도 불명확하면 확인 체크만으로 인수금액 0원을 확정하지 않는다.
  if (inheritedBase.unclear) {
    const unclearNote = '임차인 배당요구·배당요구종기·대항력(미확인/인수 가능성 확인 필요)';
    const unconfirmed = Array.isArray(confirmation.unconfirmed) ? [...confirmation.unconfirmed] : [];
    if (!unconfirmed.includes(unclearNote)) unconfirmed.push(unclearNote);
    confirmation = { ...confirmation, confirmed: false, unconfirmed };
  }
  const inherited = {
    ...inheritedBase,
    confirmed: confirmation.confirmed,
    status: inheritedBase.unclear ? 'unclear' : (confirmation.confirmed ? 'confirmed' : 'unconfirmed'),
  };
  const risk = applyConfirmationToRisk(assessRisk(analyzedRights, tenants, inherited, minBid, malso), confirmation);
  const bidRec = recommendBid(appraisal, minBid, inherited.total);
  const judgment = confirmation.confirmed
    ? {
      status: 'confirmed',
      label: '확인 완료',
      verdict: risk.level === 'danger' ? '위험도 높음' : risk.level === 'warn' ? '위험도 주의' : '위험도 낮음',
      inheritedStatus: 'confirmed',
    }
    : {
      status: 'pending',
      label: PENDING_LABEL,
      verdict: PENDING_LABEL,
      inheritedStatus: 'unconfirmed',
    };

  const pre = {
    case: safeRaw.caseNo,
    court: safeRaw.court,
    sample: safeRaw.sample === true,
    priceAssumed: !(Number(minBid) > 0) && !(Number(appraisal) > 0),
    itemNo: cleanText(safeRaw.selectedItemNo || basic['물건번호'] || ''),
    itemCount: Number(safeRaw.itemCount || 0),
    basic,
    malso,
    rights: analyzedRights,
    tenants,
    smallTenantCriteria,
    baedang,
    inherited,
    confirmation,
    judgment,
    risk,
    bidRec,
    url: safeRaw.url,
    source: safeRaw.source || null,
    fetchedAt: safeRaw.fetchedAt || null,
  };
  return { ...pre, explanation: generateExplanation(pre) };
}

module.exports = {
  analyzeCase,
  formatMoney,
  resolveSmallTenantCriteria,
  normalizeRegionKey,
  CONFIRMATION_ITEMS,
  PENDING_LABEL,
  buildConfirmation,
  SMALL_TENANT_SCHEDULE,
  CHOI_U_SEON,
  __test: {
    normalizeDate,
    parseMoney,
    normalizeRights,
    normalizeTenants,
    normalizeDividendClaim,
    normalizeClaimDeadlineMet,
    findMalso,
    analyzeRights,
    analyzeTenants,
    simulateBaedang,
    calculateInherited,
    assessRisk,
    recommendBid,
  },
};
