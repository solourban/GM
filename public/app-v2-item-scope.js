(() => {
  // 물건 식별 키를 모든 모듈에서 같은 형식으로 쓰기 위한 공용 헬퍼.
  // 정본 키: `법원:사건번호#물건번호` (예: 천안지원:2026타경90001#1)
  const CASE_STATE_PREFIX = 'auction-note:v2.2:case:';
  const BID_PLAN_PREFIX = 'auction-note:v2.2:bid-plan:';
  const EXTERNAL_PREFIX = 'auction-note:v2:external-verification:';
  const ACTIVE_CASE_KEY = 'auction-note:v2:active-case-key';
  const SAMPLE_CASE_NO = '2026타경90001';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function normalizeCourt(value) {
    return clean(value).replace(/\s+/g, '').replace(/지방법원법원/g, '지방법원');
  }

  function normalizeCaseNo(value, yearHint = '') {
    const raw = clean(value).replace(/\s+/g, '');
    if (!raw) return '';
    const full = raw.match(/(20\d{2})타경(\d{1,10})/);
    if (full) return `${full[1]}타경${full[2]}`;
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    const year = clean(yearHint).match(/20\d{2}/)?.[0] || '';
    if (year && digitsOnly) return `${year}타경${digitsOnly}`;
    return raw;
  }

  function normalizeItemNo(value) {
    return clean(value).replace(/[^0-9]/g, '');
  }

  function fromSource(source = {}) {
    const court = normalizeCourt(source.court || source['법원'] || '');
    const caseNo = normalizeCaseNo(source.caseNo || source['사건번호'] || '', source.year || '');
    const itemNo = normalizeItemNo(source.itemNo || source.mokmulSer || source.maemulSer || source['물건번호'] || source.selectedItemNo || '');
    const key = court && caseNo ? `${court}:${caseNo}${itemNo ? `#${itemNo}` : ''}` : '';
    return { court, caseNo, itemNo, key };
  }

  function fromReport(report = {}) {
    const basic = report?.basic || {};
    const raw = report?.raw || {};
    const rawBasic = raw.basic || {};
    return fromSource({
      court: report?.court || raw.court || basic['법원'] || rawBasic['법원'] || '',
      caseNo: report?.case || report?.caseNo || raw.caseNo || basic['사건번호'] || rawBasic['사건번호'] || '',
      itemNo: report?.itemNo || raw.selectedItemNo || basic['물건번호'] || rawBasic['물건번호'] || '',
    });
  }

  function fromState(state = window.__auctionV2?.state) {
    if (!state?.raw) return { court: '', caseNo: '', itemNo: '', key: '' };
    const raw = state.raw;
    const basic = raw.basic || {};
    return fromSource({
      court: raw.court || basic['법원'] || '',
      caseNo: raw.caseNo || basic['사건번호'] || '',
      itemNo: raw.selectedItemNo || basic['물건번호'] || state.selectedItemNo || '',
    });
  }

  function activeKey() {
    try {
      const raw = clean(sessionStorage.getItem(ACTIVE_CASE_KEY));
      if (!raw) return '';
      // active-case-key에는 저장소 prefix가 붙은 키가 들어가므로 비교용 정본 키로 정규화한다.
      return canonicalKey(raw) || raw;
    } catch (_) { return ''; }
  }

  function parseStoredKey(key) {
    const text = clean(key)
      .replace(CASE_STATE_PREFIX, '')
      .replace(BID_PLAN_PREFIX, '')
      .replace(EXTERNAL_PREFIX, '');
    const hash = text.indexOf('#');
    const left = hash >= 0 ? text.slice(0, hash) : text;
    const itemPart = hash >= 0 ? text.slice(hash + 1) : '';
    const parts = left.split(':').filter(Boolean);
    let court = '';
    let caseNo = '';
    if (parts.length >= 3 && /^\d{4}$/.test(parts[1]) && /타경/.test(parts[2])) {
      // 구 키: 법원:연도:사건번호#물건번호
      court = parts[0];
      caseNo = parts[2];
    } else if (parts.length >= 2) {
      court = parts[0];
      caseNo = parts.slice(1).join(':');
    } else {
      caseNo = parts[0] || '';
    }
    const normalized = fromSource({ court, caseNo, itemNo: itemPart });
    return normalized;
  }

  function canonicalKey(key) {
    return parseStoredKey(key).key || '';
  }

  // 구 형식(법원:연도:사건번호#물건번호, 법원:연도:사건번호) 저장 키를 찾기 위한 후보.
  function legacyKeys(key) {
    const parsed = parseStoredKey(key);
    if (!parsed.key) return [];
    const year = parsed.caseNo.match(/20\d{2}/)?.[0] || 'no-year';
    const legacy = `${parsed.court}:${year}:${parsed.caseNo}${parsed.itemNo ? `#${parsed.itemNo}` : ''}`;
    return Array.from(new Set([legacy]));
  }

  function isSample(source = {}) {
    if (!source || typeof source !== 'object') return false;
    if (source.sample === true) return true;
    const caseNo = normalizeCaseNo(source.caseNo || source.case || source.basic?.['사건번호'] || source.raw?.caseNo || '');
    if (caseNo === SAMPLE_CASE_NO) return true;
    const court = normalizeCourt(source.court || source.basic?.['법원'] || source.raw?.court || '');
    return court === '천안지원' && caseNo === SAMPLE_CASE_NO;
  }

  function syncStatus(source = null) {
    const key = source ? (source.key ? canonicalKey(source.key) : fromReport(source).key) : fromState().key;
    const active = activeKey();
    return {
      key,
      active,
      synced: Boolean(key && active && key === active),
      mismatch: Boolean(key && active && key !== active),
    };
  }

  function currentKey() {
    return fromState().key;
  }

  window.__auctionItemScope = {
    SAMPLE_CASE_NO,
    CASE_STATE_PREFIX,
    BID_PLAN_PREFIX,
    EXTERNAL_PREFIX,
    ACTIVE_CASE_KEY,
    normalizeCourt,
    normalizeCaseNo,
    normalizeItemNo,
    fromSource,
    fromReport,
    fromState,
    activeKey,
    currentKey,
    parseStoredKey,
    canonicalKey,
    legacyKeys,
    isSample,
    syncStatus,
  };
})();
