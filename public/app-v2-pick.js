(() => {
  // 미스고 PICK 참고 3기능: ① 권리클린 분류·배지·필터 ② 투자대비 예상수익률 ③ 오늘의 PICK 카드 뷰
  // 권리 판단은 서버 권리분석 엔진(src/analyzer.js)의 결과(report.risk / rights / tenants / inherited)만 재사용하고,
  // 수익률은 입찰가 계산(public/app-v2-bid-plan.js)의 세후 순수익·필요 현금 계산을 그대로 재사용한다.
  const SAVED_KEY = 'auction-note:v2:saved-candidates';
  const STACK_KEY = 'auction-note:v2:date-candidate-stack';
  const BULK_STATE_KEY = 'auction-note:v2:bulk-lookup-state';
  const CASE_STATE_PREFIX = 'auction-note:v2.2:case:';
  const TRADE_KEY = 'auction-note:v2:molit-trades';
  const FILTER_KEY = 'auction-note:v2:pick-filters';
  const BID_PLAN_PREFIX = 'auction-note:v2.2:bid-plan:';
  const MAX_PICKS = 5;
  const MIN_ROI_OPTIONS = [
    ['0', '전체'],
    ['10', '10% 이상'],
    ['20', '20% 이상'],
    ['30', '30% 이상'],
  ];
  const REGION_ORDER = ['서울', '경기', '인천', '부산', '대구', '광주', '대전', '울산', '세종', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
  const REGION_RULES = [
    ['서울', '서울'], ['부산', '부산'], ['대구', '대구'], ['인천', '인천'], ['광주', '광주'], ['대전', '대전'], ['울산', '울산'], ['세종', '세종'],
    ['경기', '경기'], ['강원', '강원'], ['충청북', '충북'], ['충북', '충북'], ['충청남', '충남'], ['충남', '충남'],
    ['전라북', '전북'], ['전북', '전북'], ['전라남', '전남'], ['전남', '전남'],
    ['경상북', '경북'], ['경북', '경북'], ['경상남', '경남'], ['경남', '경남'], ['제주', '제주'],
  ];
  const UNKNOWN_CLEAN = Object.freeze({
    status: 'unknown',
    clean: false,
    label: '분석 전',
    reason: '권리분석을 실행하면 권리클린 여부를 판단합니다.',
  });
  const DEFAULT_FILTERS = Object.freeze({ cleanOnly: false, minRoi: '0', region: 'all', propertyType: 'all' });

  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  let revision = 0;
  let filters = loadFilters();
  let cache = { sig: '', pool: [], enriched: [] };

  function appState() {
    return window.__auctionV2?.state || null;
  }

  function bidApi() {
    return window.__auctionBidPlan || null;
  }

  function propertyTypes() {
    return window.__auctionPropertyTypes || null;
  }

  function storageKeys(storage) {
    const keys = [];
    try {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key) keys.push(key);
      }
    } catch (_) {}
    return keys;
  }

  function readJson(storage, key) {
    try {
      const raw = storage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function readRaw(storage, key) {
    try {
      return storage.getItem(key) || '';
    } catch (_) {
      return '';
    }
  }

  function parseWon(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, value) : 0;
    const text = clean(value).replace(/\s+/g, '');
    if (!text) return 0;
    if (/억|만|천/.test(text)) {
      let total = 0;
      const eok = text.match(/([0-9,]+(?:\.[0-9]+)?)억/);
      const man = text.match(/([0-9,]+(?:\.[0-9]+)?)만/);
      const cheon = text.match(/([0-9,]+(?:\.[0-9]+)?)천/);
      if (eok) total += Math.round(Number(eok[1].replace(/,/g, '')) * 100_000_000);
      if (man) total += Math.round(Number(man[1].replace(/,/g, '')) * 10_000);
      if (!man && cheon) total += Math.round(Number(cheon[1].replace(/,/g, '')) * 10_000_000);
      if (total > 0) return total;
    }
    const digits = text.replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  }

  function formatKoreanMoney(value) {
    const n = Math.round(Number(value || 0));
    if (!Number.isFinite(n) || n === 0) return '0원';
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    const eok = Math.floor(abs / 100_000_000);
    const man = Math.round((abs % 100_000_000) / 10_000);
    if (eok > 0 && man > 0) return `${sign}${eok}억 ${man.toLocaleString('ko-KR')}만원`;
    if (eok > 0) return `${sign}${eok}억원`;
    if (man > 0) return `${sign}${man.toLocaleString('ko-KR')}만원`;
    return `${sign}${abs.toLocaleString('ko-KR')}원`;
  }

  function parseCaseNo(value) {
    const text = clean(value);
    const match = text.match(/((?:19|20)\d{2})\s*타경\s*(\d+)/);
    if (match) return { year: match[1], serial: match[2], normalized: `${match[1]}타경${match[2]}` };
    const year = text.match(/\b(20\d{2})\b/)?.[1] || '';
    const digits = text.replace(/\D/g, '');
    const serial = year && digits.startsWith(year) ? digits.slice(4) : '';
    if (year && serial) return { year, serial, normalized: `${year}타경${serial}` };
    return { year: '', serial: '', normalized: text.replace(/\s+/g, '') };
  }

  function normalizeCaseNo(value) {
    return parseCaseNo(value).normalized || '';
  }

  function normalizeCourt(value) {
    return clean(value).replace(/\s+/g, '').replace(/지방법원|법원/g, '');
  }

  function courtMatches(a, b) {
    const na = normalizeCourt(a);
    const nb = normalizeCourt(b);
    if (!na || !nb) return true;
    return na === nb || na.endsWith(nb) || nb.endsWith(na);
  }

  function sameCaseBase(a, b) {
    const ca = normalizeCaseNo(a?.caseNo);
    const cb = normalizeCaseNo(b?.caseNo);
    if (!ca || !cb || ca !== cb) return false;
    return courtMatches(a?.court, b?.court);
  }

  function itemNoOf(value) {
    return clean(value).replace(/[^0-9]/g, '');
  }

  // 가상 샘플은 실제 추천·지역 통계·저장 후보에서 항상 배제한다.
  function isSampleEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    if (entry.sample === true || entry.report?.sample === true) return true;
    return Boolean(window.__auctionItemScope?.isSample?.({ caseNo: entry.caseNo, court: entry.court }));
  }

  // 같은 사건이어도 물건번호가 다르면 다른 물건이다. 둘 다 물건번호가 있을 때만 일치 여부를 본다.
  function sameCaseIdentity(a, b) {
    if (!sameCaseBase(a, b)) return false;
    const ia = itemNoOf(a?.itemNo);
    const ib = itemNoOf(b?.itemNo);
    if (ia || ib) return ia === ib;
    return true;
  }

  // ── 필터 상태 ─────────────────────────────────────────────
  function loadFilters() {
    const saved = readJson(localStorage, FILTER_KEY) || {};
    return {
      cleanOnly: Boolean(saved.cleanOnly),
      minRoi: String(saved.minRoi ?? DEFAULT_FILTERS.minRoi),
      region: clean(saved.region) || 'all',
      propertyType: clean(saved.propertyType) || 'all',
    };
  }

  function saveFilters() {
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
    } catch (_) {}
  }

  function isCleanOnly() {
    return Boolean(filters.cleanOnly);
  }

  function setCleanOnly(value) {
    filters.cleanOnly = Boolean(value);
    revision += 1;
    saveFilters();
  }

  function toggleCleanOnly() {
    setCleanOnly(!filters.cleanOnly);
    return filters.cleanOnly;
  }

  function updateFilter(key, value) {
    if (!(key in DEFAULT_FILTERS)) return;
    filters[key] = clean(value) || DEFAULT_FILTERS[key];
    if (key === 'minRoi' && !MIN_ROI_OPTIONS.some(([v]) => v === filters[key])) filters[key] = '0';
    revision += 1;
    saveFilters();
  }

  function resetFilters() {
    filters = { ...DEFAULT_FILTERS };
    revision += 1;
    saveFilters();
  }

  // ── 권리클린 분류 (기존 권리분석 엔진 출력 재사용) ─────────────
  function classifyRights(report) {
    if (!report || typeof report !== 'object' || (!report.risk && !Array.isArray(report.rights) && !Array.isArray(report.tenants))) {
      return { ...UNKNOWN_CLEAN };
    }
    const rights = Array.isArray(report.rights) ? report.rights : [];
    const tenants = Array.isArray(report.tenants) ? report.tenants : [];
    const level = clean(report.risk?.level);
    const inheritedTotal = Math.max(0, Number(report.inherited?.total || 0));
    const inheritRights = rights.filter((r) => r?.status === '인수');
    const unknownRights = rights.filter((r) => r?.status !== '소멸' && r?.status !== '인수');
    const daehangTenants = tenants.filter((t) => t?.daehang === '있음');
    const unknownTenants = tenants.filter((t) => t?.daehang === '확인필요' || t?.daehang === '?');
    const unclearDividendTenants = tenants.filter((t) => t?.dividendUnclear === true || t?.inheritanceStatus === 'unclear' || t?.dividendStatus === '불명확');
    const specialRights = rights.filter((r) => /유치권|법정지상권|분묘기지권/.test(clean(r?.type)));
    const hasMalso = Boolean(report.malso);
    const zeroDepositTenants = tenants.filter((t) => !Number(t?.deposit || 0));
    // 공식 서류·임차인·특수권리 확인이 명시적으로 완료됐을 때만 '권리클린'을 허용한다.
    const confirmation = report.confirmation && typeof report.confirmation === 'object' ? report.confirmation : null;
    const confirmed = confirmation?.confirmed === true;
    const unconfirmed = confirmed
      ? []
      : (Array.isArray(confirmation?.unconfirmed) && confirmation.unconfirmed.length
        ? confirmation.unconfirmed.map(clean).filter(Boolean)
        : ['공식 서류(등기부·매각물건명세서·현황조사서)', '임차인', '특수권리']);

    const isClean = level === 'ok'
      && hasMalso
      && inheritedTotal === 0
      && inheritRights.length === 0
      && unknownRights.length === 0
      && daehangTenants.length === 0
      && unknownTenants.length === 0
      && unclearDividendTenants.length === 0
      && specialRights.length === 0
      && zeroDepositTenants.length === 0;
    if (isClean && confirmed) {
      return {
        status: 'clean',
        clean: true,
        label: '권리클린',
        reason: '선순위 인수 위험 없음 · 말소기준 이후 권리만 소멸',
      };
    }
    if (isClean && !confirmed) {
      return {
        status: 'pending',
        clean: false,
        label: '판단 보류 (미확인 항목 있음)',
        shortLabel: '판단 보류',
        reason: `미확인 항목 있음: ${unconfirmed.join(' · ')} — 확인 완료 후 다시 판단합니다.`,
      };
    }

    const parts = [];
    if (!confirmed) parts.push(`미확인 항목 있음: ${unconfirmed.join(' · ')}`);
    if (!hasMalso) parts.push('말소기준권리 확인 필요');
    if (specialRights.length) parts.push(`특수권리 ${specialRights.map((r) => clean(r.type)).filter(Boolean).join('·')} 인수 검토`);
    if (daehangTenants.length) parts.push(`대항력 임차인 ${daehangTenants.length}명 · 보증금 인수 가능`);
    if (inheritRights.length) parts.push(`선순위 인수 가능 권리 ${inheritRights.length}건`);
    if (unknownTenants.length) parts.push(`임차인 대항력 확인 필요 ${unknownTenants.length}명`);
    if (unclearDividendTenants.length) parts.push(`임차인 배당요구·종기·대항력 미확인 ${unclearDividendTenants.length}명 — 미확인/인수 가능성 확인 필요`);
    if (unknownRights.length) parts.push(`권리 판단 불가 ${unknownRights.length}건`);
    if (zeroDepositTenants.length && !daehangTenants.length) parts.push(`보증금 미입력 임차인 ${zeroDepositTenants.length}명`);
    if (inheritedTotal > 0 && !inheritRights.length && !daehangTenants.length) parts.push(`인수 추정 ${formatKoreanMoney(inheritedTotal)}`);
    if (!parts.length) {
      const flag = Array.isArray(report.risk?.flags) ? report.risk.flags.find((f) => clean(f?.msg)) : null;
      parts.push(flag ? clean(flag.msg) : '주의 항목 원본 확인 필요');
    }
    return { status: 'review', clean: false, label: '주의/인수검토', reason: parts.join(' · ') };
  }

  function classifyEntry(entry) {
    return entry?.report ? classifyRights(entry.report) : { ...UNKNOWN_CLEAN };
  }

  // ── 일괄매각 묶음·매각기일 상태 ─────────────────────────
  function bundleKeyOf(entry) {
    if (!entry || entry.batchGroup !== true) return '';
    const itemNos = Array.isArray(entry.batchGroupItemNos) ? entry.batchGroupItemNos.join('-') : '';
    return `bundle|${clean(entry.court)}|${clean(entry.caseNo)}|${clean(entry.maemulSer) || itemNos}`;
  }

  function parseSaleDateYmd(value) {
    const text = clean(value);
    if (!text) return '';
    const m = text.match(/(20\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/) || text.match(/(20\d{2})(\d{2})(\d{2})/);
    if (!m) return '';
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    return `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function todayYmdLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // 매각기일 경과·취하·변경·매각(종결) 여부를 구분한다. 경과·종결 물건은 추천·우선순위에서 제외한다.
  function saleStatusOf(entry, today = todayYmdLocal()) {
    const basic = entry?.basic || {};
    const statusText = [entry?.status, entry?.statusLabel, entry?.caseStatus, basic['진행상태'], basic['사건상태'], basic['상태']]
      .map(clean).filter(Boolean).join(' ');
    if (/취하/.test(statusText)) return { key: 'cancelled', label: '취하', excluded: true, reason: '취하된 사건입니다.' };
    if (/매각\s*완료|낙찰|종국|소유권\s*이전|매각\s*됨/.test(statusText)) return { key: 'sold', label: '매각·종결', excluded: true, reason: '매각·종결된 물건입니다.' };
    if (/기일\s*변경|변경/.test(statusText)) return { key: 'changed', label: '기일변경', excluded: true, reason: '매각기일이 변경된 물건입니다.' };
    if (/정지/.test(statusText)) return { key: 'suspended', label: '정지', excluded: true, reason: '정지된 사건입니다.' };
    const ymd = parseSaleDateYmd(entry?.saleDate);
    if (!ymd) return { key: 'unknown', label: '기일 미확인', excluded: false, reason: '' };
    if (ymd < today) return { key: 'past', label: '기일 경과', excluded: true, reason: `매각기일 ${clean(entry.saleDate)}이 지났습니다.` };
    if (ymd === today) return { key: 'today', label: '오늘 매각', excluded: false, reason: '' };
    const diff = Math.round((new Date(`${ymd}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
    return { key: 'upcoming', label: `D-${diff}`, excluded: false, reason: '', dday: diff };
  }

  // ── 풀 수집 (분석된 사건 + 저장 후보 + 매각기일 임시 후보 + 일괄조회) ──
  function basicFromReport(report, raw, identity) {
    const basic = report?.basic || raw?.basic || {};
    return {
      caseNo: clean(report?.case || report?.caseNo || raw?.caseNo || basic['사건번호'] || identity?.caseNo),
      court: clean(report?.court || raw?.court || basic['법원'] || identity?.court),
      itemNo: itemNoOf(report?.itemNo || raw?.selectedItemNo || basic['물건번호'] || identity?.itemNo),
      address: clean(basic['소재지'] || basic['주소'] || raw?.objects?.[0]?.address),
      usage: clean(basic['물건종별'] || basic['물건종류'] || raw?.usage),
      saleDate: clean(basic['매각기일'] || basic['기일']),
      failCount: clean(basic['유찰횟수']),
      minBidText: clean(basic['최저매각가격'] || basic['최저가']),
      appraisalText: clean(basic['감정평가액'] || basic['감정가']),
      itemCount: Number(raw?.itemCount || report?.itemCount || 0),
      basic,
    };
  }

  function makeEntry(partial) {
    const report = partial.report || null;
    const sources = Array.isArray(partial.sources) ? [...partial.sources] : (partial.source ? [partial.source] : []);
    const entry = {
      caseNo: clean(partial.caseNo),
      court: clean(partial.court),
      itemNo: itemNoOf(partial.itemNo),
      itemCount: Number(partial.itemCount || 0),
      itemSelectionRequired: Boolean(partial.itemSelectionRequired),
      origin: clean(partial.origin),
      address: clean(partial.address),
      usage: clean(partial.usage),
      saleDate: clean(partial.saleDate),
      failCount: clean(partial.failCount),
      minBidText: clean(partial.minBidText),
      appraisalText: clean(partial.appraisalText),
      basic: partial.basic && typeof partial.basic === 'object' ? { ...partial.basic } : {},
      maemulSer: clean(partial.maemulSer),
      batchGroup: partial.batchGroup === true,
      batchGroupCount: Number(partial.batchGroupCount || 0),
      batchGroupItemNos: Array.isArray(partial.batchGroupItemNos) ? partial.batchGroupItemNos.map(clean).filter(Boolean) : [],
      batchGroupLabel: clean(partial.batchGroupLabel),
      sample: Boolean(partial.sample === true || report?.sample === true),
      report,
      sources,
      savedAt: clean(partial.savedAt),
      riskLevel: report ? clean(report.risk?.level) : '',
      inheritedTotal: report ? Math.max(0, Number(report.inherited?.total || 0)) : 0,
      rightsCount: report && Array.isArray(report.rights) ? report.rights.length : 0,
      tenantCount: report && Array.isArray(report.tenants) ? report.tenants.length : 0,
      malsoDate: report ? clean(report.malso?.date) : '',
    };
    entry.bundleKey = bundleKeyOf(entry);
    return entry;
  }

  function mergeEntry(target, incoming) {
    const pick = (current, next) => clean(current) || clean(next);
    target.court = clean(incoming.court).length > clean(target.court).length ? clean(incoming.court) : target.court;
    target.caseNo = clean(target.caseNo) || clean(incoming.caseNo);
    target.itemNo = clean(target.itemNo) || clean(incoming.itemNo);
    if (!target.itemCount && incoming.itemCount) target.itemCount = incoming.itemCount;
    if (!target.origin && incoming.origin) target.origin = incoming.origin;
    target.address = pick(target.address, incoming.address);
    target.usage = pick(target.usage, incoming.usage);
    target.saleDate = pick(target.saleDate, incoming.saleDate);
    target.failCount = pick(target.failCount, incoming.failCount);
    target.minBidText = pick(target.minBidText, incoming.minBidText);
    target.appraisalText = pick(target.appraisalText, incoming.appraisalText);
    const mergedBasic = { ...(target.basic || {}) };
    Object.entries(incoming.basic || {}).forEach(([key, value]) => {
      if (!clean(mergedBasic[key]) && clean(value)) mergedBasic[key] = value;
    });
    target.basic = mergedBasic;
    if (incoming.batchGroup && !target.batchGroup) {
      target.batchGroup = true;
      target.batchGroupCount = incoming.batchGroupCount || target.batchGroupCount;
      target.batchGroupItemNos = incoming.batchGroupItemNos || target.batchGroupItemNos;
      target.batchGroupLabel = incoming.batchGroupLabel || target.batchGroupLabel;
      target.maemulSer = incoming.maemulSer || target.maemulSer;
    }
    if (incoming.bundleKey) {
      target.bundleKey = incoming.bundleKey;
      target.batchGroup = true;
      const mergedNos = Array.from(new Set([...(target.batchGroupItemNos || []), ...(incoming.batchGroupItemNos || [])]));
      if (mergedNos.length) target.batchGroupItemNos = mergedNos;
      target.batchGroupCount = Math.max(Number(target.batchGroupCount || 0), mergedNos.length ? mergedNos.length : Number(incoming.batchGroupCount || 0));
    }
    target.sources = Array.from(new Set([...(target.sources || []), ...(incoming.sources || [])]));
    if (incoming.savedAt && String(incoming.savedAt) > String(target.savedAt || '')) target.savedAt = incoming.savedAt;
    if (incoming.report) {
      target.report = incoming.report;
      target.riskLevel = incoming.riskLevel;
      target.inheritedTotal = incoming.inheritedTotal;
      target.rightsCount = incoming.rightsCount;
      target.tenantCount = incoming.tenantCount;
      target.malsoDate = incoming.malsoDate;
    }
  }

  function collectPool() {
    const list = [];
    const add = (partial) => {
      if (!partial) return;
      if (isSampleEntry(partial)) return;
      const caseNo = clean(partial.caseNo);
      if (!caseNo) return;
      const entry = makeEntry(partial);
      const existing = list.find((item) => (entry.bundleKey && item.bundleKey === entry.bundleKey) || sameCaseIdentity(item, entry));
      if (existing) mergeEntry(existing, entry);
      else list.push(entry);
    };

    // 1) 현재 화면에서 분석된 사건
    const state = appState();
    if (state?.report) {
      const info = basicFromReport(state.report, state.raw, null);
      add({ ...info, report: state.report, source: '권리분석', origin: 'analysis', savedAt: clean(state.reportAt) });
    }

    // 2) 브라우저에 저장된 과거 분석 사건
    storageKeys(localStorage).forEach((key) => {
      if (!key.startsWith(CASE_STATE_PREFIX)) return;
      const saved = readJson(localStorage, key);
      if (!saved || !saved.report) return;
      const info = basicFromReport(saved.report, null, saved.identity);
      add({ ...info, report: saved.report, source: '권리분석', origin: 'analysis', savedAt: clean(saved.savedAt) });
    });

    // 3) 저장 후보
    const savedList = readJson(localStorage, SAVED_KEY);
    (Array.isArray(savedList) ? savedList : []).forEach((item) => {
      if (!item || typeof item !== 'object') return;
      add({
        caseNo: item.caseNo,
        court: item.court,
        itemNo: item.itemNo,
        itemSelectionRequired: Boolean(item.itemSelectionRequired),
        address: item.address || item.소재지 || '',
        usage: item.usage || item.useType || item.propertyType || '',
        saleDate: item.saleDate,
        failCount: item.failCount,
        minBidText: item.minBid,
        appraisalText: item.appraisal,
        maemulSer: item.maemulSer,
        batchGroup: item.batchGroup === true,
        batchGroupCount: item.batchGroupCount,
        batchGroupItemNos: item.batchGroupItemNos,
        batchGroupLabel: item.batchGroupLabel,
        source: '저장 후보',
        origin: 'saved',
        savedAt: clean(item.savedAt || item.addedAt),
      });
    });

    // 4) 매각기일 추천에서 담은 임시 비교 후보
    const stack = readJson(sessionStorage, STACK_KEY);
    (Array.isArray(stack) ? stack : []).forEach((item) => {
      if (!item || typeof item !== 'object') return;
      add({
        caseNo: item.caseNo,
        court: item.court,
        itemNo: item.itemNo,
        address: item.address || '',
        usage: item.usage || '',
        saleDate: item.saleDate,
        failCount: item.failCount,
        minBidText: item.minBid,
        appraisalText: item.appraisal,
        maemulSer: item.maemulSer,
        batchGroup: item.batchGroup === true,
        batchGroupCount: item.batchGroupCount,
        batchGroupItemNos: item.batchGroupItemNos,
        batchGroupLabel: item.batchGroupLabel,
        source: '매각기일 후보',
        origin: 'date',
        savedAt: clean(item.addedAt),
      });
    });

    // 5) 여러 사건 일괄조회 결과
    const bulk = readJson(sessionStorage, BULK_STATE_KEY);
    const bulkRows = Array.isArray(bulk?.rows) ? bulk.rows : [];
    bulkRows.forEach((row) => {
      if (!row || !row.ok || !row.raw) return;
      const basic = row.raw.basic || {};
      const caseNo = clean(row.raw.caseNo || basic['사건번호'] || (row.year || row.serial ? `${row.year || ''}타경${row.serial || ''}` : ''));
      add({
        caseNo,
        court: row.court || basic['법원'] || row.raw.court || '',
        itemNo: row.raw.selectedItemNo || basic['물건번호'] || '',
        itemCount: Number(row.raw.itemCount || 0),
        itemSelectionRequired: Boolean(row.raw.itemSelectionRequired),
        address: basic['소재지'] || basic['주소'] || '',
        usage: basic['물건종별'] || '',
        saleDate: basic['매각기일'] || '',
        failCount: basic['유찰횟수'] || '',
        minBidText: basic['최저매각가격'] || basic['최저가'] || '',
        appraisalText: basic['감정평가액'] || basic['감정가'] || '',
        basic,
        source: '일괄조회',
        origin: 'bulk',
        savedAt: clean(bulk.savedAt),
      });
    });

    return list;
  }

  // ── 투자대비 예상수익률 (기존 입찰가 계산 로직 재사용) ──────────
  function basicReportFor(entry) {
    const basic = {
      ...(entry.basic || {}),
      '사건번호': entry.caseNo,
      '법원': entry.court,
      '물건종별': entry.usage || entry.basic?.['물건종별'] || '',
      '소재지': entry.address || entry.basic?.['소재지'] || '',
      '최저매각가격': entry.minBidText || entry.basic?.['최저매각가격'] || '',
      '감정평가액': entry.appraisalText || entry.basic?.['감정평가액'] || '',
    };
    return {
      court: entry.court,
      caseNo: entry.caseNo,
      basic,
      inherited: { total: 0 },
      bidRec: {},
      risk: { level: 'warn' },
    };
  }

  function storedPlanFor(entry, bid) {
    let matched = null;
    storageKeys(localStorage).forEach((key) => {
      if (matched || !key.startsWith(BID_PLAN_PREFIX)) return;
      const rest = key.slice(BID_PLAN_PREFIX.length);
      const idx = rest.indexOf(':');
      if (idx <= 0) return;
      const planCourt = rest.slice(0, idx);
      const rawCasePart = rest.slice(idx + 1);
      const hash = rawCasePart.indexOf('#');
      const planCaseNo = hash > 0 ? rawCasePart.slice(0, hash) : rawCasePart;
      const planItemNo = hash > 0 ? rawCasePart.slice(hash + 1) : '';
      if (sameCaseIdentity({ court: entry.court, caseNo: entry.caseNo, itemNo: entry.itemNo }, { court: planCourt, caseNo: planCaseNo, itemNo: planItemNo })) {
        matched = { court: planCourt, caseNo: planCaseNo, itemNo: planItemNo };
      }
    });
    if (matched) return bid.loadPlan(matched);
    return bid.loadPlan({ court: entry.court, caseNo: entry.caseNo, itemNo: entry.itemNo });
  }

  function tradeFor(entry) {
    const payload = readJson(sessionStorage, TRADE_KEY);
    if (!payload || typeof payload !== 'object') return null;
    const locKey = clean(payload.location?.caseKey);
    if (!locKey || locKey === 'unknown') return null;
    const idx = locKey.indexOf(':');
    const tradeCourt = idx > 0 ? locKey.slice(0, idx) : '';
    const rawCasePart = idx > 0 ? locKey.slice(idx + 1) : locKey;
    const hash = rawCasePart.indexOf('#');
    const tradeCaseNo = hash > 0 ? rawCasePart.slice(0, hash) : rawCasePart;
    const tradeItemNo = hash > 0 ? rawCasePart.slice(hash + 1) : '';
    if (!sameCaseBase({ court: entry.court, caseNo: entry.caseNo }, { court: tradeCourt, caseNo: tradeCaseNo })) return null;
    if (tradeItemNo && entry.itemNo && tradeItemNo !== entry.itemNo) return null;
    const comparable = Boolean(payload.tradeScope?.priceComparable || payload.comparison?.priceComparable);
    const avgWon = Number(payload.comparison?.avgTradeWon || (Number(payload.stats?.avgPrice || 0) * 10_000));
    if (!comparable || !(avgWon > 0)) return null;
    return {
      avgWon: Math.round(avgWon),
      label: clean(payload.tradeScope?.label || payload.comparison?.scopeLabel || '동일 단지·건물'),
    };
  }

  function roiUnavailable(extra = {}) {
    return {
      available: false,
      basis: 'none',
      basisLabel: '시세 입력 필요',
      referenceOnly: false,
      roi: 0,
      afterTaxProfit: 0,
      requiredCash: 0,
      salePrice: 0,
      plannedBid: 0,
      plannedBidSource: '',
      inheritanceAssumed: false,
      loanAmount: 0,
      ...extra,
    };
  }

  function roiForEntry(entry) {
    const bid = bidApi();
    if (!bid || typeof bid.computeCoreSnapshot !== 'function') return roiUnavailable();
    // 다물건 사건인데 물건번호가 확정되지 않았으면 수익률을 산출하지 않는다(가드).
    if (entry.itemSelectionRequired || (Number(entry.itemCount) > 1 && !entry.itemNo)) {
      return roiUnavailable({ basisLabel: '물건번호 선택 필요' });
    }
    const report = entry.report || basicReportFor(entry);
    const plan = storedPlanFor(entry, bid);
    const minBid = parseWon(entry.minBidText) || parseWon(entry.basic?.['최저매각가격'] || entry.basic?.['최저가']);
    const savedPlannedBid = parseWon(plan.plannedBid);
    const plannedBid = savedPlannedBid || minBid;
    const appraisal = parseWon(entry.appraisalText) || parseWon(entry.basic?.['감정평가액'] || entry.basic?.['감정가']);
    const target = parseWon(plan.targetSalePrice);
    const expected = parseWon(plan.expectedSalePrice);
    const trade = tradeFor(entry);
    // 최저가 미만 입찰가는 입찰 불가 — 수익률·추천에서 제외한다.
    if (savedPlannedBid && minBid && savedPlannedBid < minBid) {
      return roiUnavailable({
        plannedBid: Math.round(savedPlannedBid),
        appraisal,
        plannedBidSource: '입찰 예정가',
        bidInvalid: true,
        minBid: Math.round(minBid),
        basisLabel: `입찰 불가 · 최저가 ${formatKoreanMoney(minBid)} 미만`,
        inheritanceAssumed: !entry.report,
      });
    }

    let salePrice = 0;
    let basis = 'none';
    let basisLabel = '시세 입력 필요';
    let tradeLabel = '';
    // 추천에는 실제 예상 매도가를 먼저 적용한다(목표 매도가는 최대 응찰가 역산 목적).
    if (expected > 0) {
      salePrice = expected;
      basis = 'expected';
      basisLabel = '예상 매도가 기준';
    } else if (target > 0) {
      salePrice = target;
      basis = 'target';
      basisLabel = '목표 매도가 기준';
    } else if (trade?.avgWon > 0) {
      salePrice = trade.avgWon;
      basis = 'trade';
      basisLabel = '실거래 평균 기준';
      tradeLabel = trade.label;
    }
    // 감정가는 시세가 아니므로 목표·예상 매도가나 비교 가능한 실거래가 없으면 수익률을 산출하지 않는다.

    if (!plannedBid || !salePrice) {
      return roiUnavailable({
        plannedBid,
        appraisal,
        inheritanceAssumed: !entry.report,
      });
    }

    const calcPlan = {
      ...plan,
      plannedBid: String(Math.round(plannedBid)),
      expectedSalePrice: String(Math.round(salePrice)),
    };
    const snapshot = bid.computeCoreSnapshot(calcPlan, report);
    if (snapshot.belowMinBid) {
      return roiUnavailable({
        plannedBid: Math.round(plannedBid),
        appraisal,
        plannedBidSource: savedPlannedBid ? '입찰 예정가' : '최저매각가',
        bidInvalid: true,
        minBid: Math.round(minBid || 0),
        basisLabel: `입찰 불가 · 최저가 ${formatKoreanMoney(minBid)} 미만`,
        inheritanceAssumed: !entry.report,
      });
    }
    const requiredCash = Math.max(0, Number(snapshot.requiredCash || 0));
    const roi = Number(snapshot.roi || 0);
    if (!(requiredCash > 0) || !Number.isFinite(roi)) {
      return roiUnavailable({ plannedBid, appraisal, inheritanceAssumed: !entry.report });
    }
    return {
      available: true,
      roi,
      afterTaxProfit: Number(snapshot.afterTaxProfit || 0),
      requiredCash,
      salePrice: Math.round(salePrice),
      basis,
      basisLabel,
      referenceOnly: basis === 'appraisal',
      tradeLabel,
      targetSalePrice: Math.round(target || 0),
      salePurpose: basis === 'expected' ? '현재 입찰가 수익성' : '참고',
      plannedBid: Math.round(plannedBid),
      plannedBidSource: savedPlannedBid ? '입찰 예정가' : '최저매각가',
      inheritanceAssumed: !entry.report,
      loanAmount: Number(snapshot.loanAmount || 0),
    };
  }

  function formatRoiValue(roi) {
    const n = Number(roi) || 0;
    const abs = Math.abs(n);
    const rounded = abs >= 10 ? Math.round(abs) : Math.round(abs * 10) / 10;
    return `${n < 0 ? '-' : ''}${rounded}%`;
  }

  // ── 정렬·필터 (단위 테스트 대상 순수 함수) ───────────────────
  function regionOf(entry) {
    const address = clean(entry?.address);
    if (address) {
      const first = address.split(/\s+/)[0] || '';
      const rule = REGION_RULES.find(([prefix]) => first.startsWith(prefix));
      if (rule) return rule[1];
    }
    const court = clean(entry?.court);
    if (court) {
      const city = court.match(/^(서울|부산|대구|인천|광주|대전|울산|세종)/);
      if (city) return city[1];
    }
    return '';
  }

  function propertyTypeKeyOf(entry) {
    const types = propertyTypes();
    if (types && typeof types.classify === 'function') return types.classify(entry);
    return 'other';
  }

  function rightsTier(entry) {
    const status = entry?.cleanInfo?.status || classifyEntry(entry).status;
    if (status === 'clean') return 3;
    if (status === 'review') return 2;
    return 1;
  }

  function basisTier(roi) {
    if (!roi?.available) return 0;
    return roi.referenceOnly ? 1 : 2;
  }

  function discountRateOf(entry) {
    const minBid = parseWon(entry?.minBidText);
    const appraisal = parseWon(entry?.appraisalText);
    return minBid && appraisal ? minBid / appraisal : Number.POSITIVE_INFINITY;
  }

  function compareEntries(a, b) {
    const tierDiff = rightsTier(b) - rightsTier(a);
    if (tierDiff) return tierDiff;
    const roiA = a?.roiInfo || null;
    const roiB = b?.roiInfo || null;
    const basisDiff = basisTier(roiB) - basisTier(roiA);
    if (basisDiff) return basisDiff;
    if (roiA?.available && roiB?.available) {
      const diff = Number(roiB.roi || 0) - Number(roiA.roi || 0);
      if (diff) return diff;
    } else {
      const rateDiff = discountRateOf(a) - discountRateOf(b);
      if (Number.isFinite(rateDiff) && rateDiff !== 0) return rateDiff;
    }
    return clean(a?.caseNo).localeCompare(clean(b?.caseNo));
  }

  function filterPicks(entries, f = {}, limit = MAX_PICKS) {
    const list = Array.isArray(entries) ? entries.filter((entry) => Boolean(entry) && !isSampleEntry(entry)) : [];
    const cleanOnly = Boolean(f.cleanOnly);
    const minRoi = Number(f.minRoi) || 0;
    const region = clean(f.region) && f.region !== 'all' ? clean(f.region) : '';
    const type = clean(f.propertyType) && f.propertyType !== 'all' ? clean(f.propertyType) : '';
    const filtered = list.filter((entry) => {
      // 매각기일 경과·취하·변경·매각(종결) 물건은 신규 추천·우선순위에서 제외한다.
      if (saleStatusOf(entry).excluded) return false;
      const cleanInfo = entry.cleanInfo || classifyEntry(entry);
      if (cleanOnly && cleanInfo.status !== 'clean') return false;
      // 입찰 예정가가 최저가 미만인 후보는 추천에서 제외한다.
      const roiInfo = entry.roiInfo || null;
      if (roiInfo?.bidInvalid) return false;
      if (region && regionOf(entry) !== region) return false;
      if (type && propertyTypeKeyOf(entry) !== type) return false;
      if (minRoi > 0) {
        const roiInfo = entry.roiInfo || null;
        if (!roiInfo?.available || Number(roiInfo.roi || 0) < minRoi) return false;
      }
      return true;
    });
    filtered.sort(compareEntries);
    return Number(limit) > 0 ? filtered.slice(0, Number(limit)) : filtered;
  }

  function selectPicks(entries, f = {}, limit = MAX_PICKS) {
    return filterPicks(entries, f, limit);
  }

  // ── 캐시 ─────────────────────────────────────────────────
  function poolSignature(pool) {
    const parts = [`rev:${revision}`, JSON.stringify(filters)];
    pool.forEach((e) => {
      parts.push([
        e.caseNo, e.court, e.address, e.usage, e.saleDate, e.minBidText, e.appraisalText,
        e.report ? `R:${e.riskLevel}:${e.inheritedTotal}:${e.rightsCount}:${e.tenantCount}:${e.malsoDate}` : 'N',
      ].join('~'));
    });
    const bid = bidApi();
    const prefix = bid?.STORAGE_PREFIX || BID_PLAN_PREFIX;
    storageKeys(localStorage).forEach((key) => {
      if (key.startsWith(prefix)) {
        const raw = readRaw(localStorage, key);
        parts.push(`plan:${key}:${raw.length}:${raw}`);
      }
    });
    parts.push(`trade:${readRaw(sessionStorage, TRADE_KEY)}`);
    return parts.join('|');
  }

  function buildCache() {
    const pool = collectPool();
    const sig = poolSignature(pool);
    if (cache.sig === sig && Array.isArray(cache.enriched)) return cache;
    const enriched = pool.map((entry) => ({
      ...entry,
      cleanInfo: classifyEntry(entry),
      roiInfo: roiForEntry(entry),
    }));
    cache = { sig, pool, enriched };
    return cache;
  }

  function currentSignature() {
    buildCache();
    return cache.sig;
  }

  function classifyCase(caseNo, court, itemNo = '') {
    const data = buildCache();
    const target = { caseNo, court, itemNo };
    const found = data.pool.find((entry) => sameCaseIdentity(entry, target));
    return found ? classifyEntry(found) : { ...UNKNOWN_CLEAN };
  }

  function roiForCase(caseNo, court, itemNo = '') {
    const data = buildCache();
    const target = { caseNo, court, itemNo };
    const found = data.enriched.find((entry) => sameCaseIdentity(entry, target));
    if (found) return found.roiInfo;
    const fallback = makeEntry({
      caseNo, court, itemNo,
      minBidText: '',
      appraisalText: '',
    });
    return roiForEntry(fallback);
  }

  // ── 렌더링 ───────────────────────────────────────────────
  function activeTab() {
    return appState()?.activeTab || document.querySelector('.v2-tab.active')?.dataset?.tab || '';
  }

  function pickPanel() {
    return document.querySelector('.v2-panel[data-panel="pick"]');
  }

  function resultRoot() {
    return window.__auctionV2?.tabResultsRoot?.() || document.getElementById('v2TabResultsSection');
  }

  function renderCleanOnlyToggle(attribute = 'data-pick-clean-only') {
    const on = Boolean(filters.cleanOnly);
    return `<button type="button" class="v2-clean-toggle ${on ? 'active' : ''}" ${esc(attribute)} aria-pressed="${on ? 'true' : 'false'}"><span class="v2-clean-switch" aria-hidden="true"></span><span>권리클린만 보기</span></button>`;
  }

  function cleanBadgeHtml(info) {
    const status = info && ['clean', 'review', 'pending'].includes(info.status) ? info.status : 'unknown';
    const label = info?.label || (status === 'clean' ? '권리클린' : status === 'review' ? '주의/인수검토' : status === 'pending' ? '판단 보류 (미확인 항목 있음)' : '분석 전');
    return `<span class="v2-clean-badge ${esc(status)}" title="${esc(info?.reason || '')}">${esc(label)}</span>`;
  }

  function roiInlineHtml(roi) {
    if (!roi || !roi.available) {
      return '<span class="v2-roi-inline unavailable"><b>시세 입력 필요</b></span>';
    }
    const tone = roi.referenceOnly ? 'ref' : (Number(roi.roi) < 0 ? 'neg' : 'pos');
    const basis = roi.referenceOnly ? '감정가 기준 참고' : roi.basisLabel;
    return `<span class="v2-roi-inline ${tone}"><b>약 ${esc(formatRoiValue(roi.roi))}</b><small>${esc(basis)}</small></span>`;
  }

  function roiAssumptionText(roi) {
    if (!roi || !roi.available) return '';
    const parts = [`${roi.plannedBidSource || '최저매각가'} ${formatKoreanMoney(roi.plannedBid)} 낙찰 가정`];
    if (roi.basis === 'expected') parts.push('예상 매도가 기준(현재 입찰가 수익성)');
    if (roi.basis === 'expected' && roi.targetSalePrice > 0 && roi.targetSalePrice !== roi.salePrice) parts.push(`목표 매도가 ${formatKoreanMoney(roi.targetSalePrice)}는 최대 응찰가 역산용`);
    if (roi.loanAmount > 0) parts.push('기본 대출 한도 반영');
    if (roi.inheritanceAssumed) parts.push('인수금 0원 가정(권리분석 전)');
    return parts.join(' · ');
  }

  function roiHighlightHtml(roi) {
    if (!roi || !roi.available) {
      return `
        <div class="v2-pick-roi unavailable">
          <span class="v2-pick-roi-label">투자대비 예상수익률</span>
          <strong class="v2-pick-roi-value muted">시세 입력 필요</strong>
          <small class="v2-pick-roi-basis">목표 매도가를 입력하거나 실거래가를 조회하면 계산합니다.</small>
        </div>
      `;
    }
    const value = `약 ${esc(formatRoiValue(roi.roi))}`;
    if (roi.referenceOnly) {
      return `
        <div class="v2-pick-roi ref">
          <span class="v2-pick-roi-label">투자대비 예상수익률</span>
          <strong class="v2-pick-roi-value ref">${value}</strong>
          <small class="v2-pick-roi-basis ref">감정가 ${esc(formatKoreanMoney(roi.salePrice))} 기준 참고 · 실거래 아님</small>
          <small class="v2-pick-roi-assume">시세 입력 필요 · ${esc(roiAssumptionText(roi))}</small>
        </div>
      `;
    }
    const basisText = roi.basis === 'trade'
      ? `실거래 평균 ${formatKoreanMoney(roi.salePrice)} 기준${roi.tradeLabel ? ` (${roi.tradeLabel})` : ''}`
      : `${roi.basis === 'target' ? '목표' : '예상'} 매도가 ${formatKoreanMoney(roi.salePrice)} 기준`;
    return `
      <div class="v2-pick-roi">
        <span class="v2-pick-roi-label">투자대비 예상수익률</span>
        <strong class="v2-pick-roi-value ${Number(roi.roi) < 0 ? 'neg' : ''}">${value}</strong>
        <small class="v2-pick-roi-basis">${esc(basisText)}</small>
        <small class="v2-pick-roi-assume">${esc(roiAssumptionText(roi))}</small>
      </div>
    `;
  }

  function saleStatusTagHtml(entry) {
    const st = saleStatusOf(entry);
    if (st.key === 'unknown') return '';
    const danger = ['past', 'cancelled', 'changed', 'sold', 'suspended'].includes(st.key);
    const cls = danger ? ' danger' : (st.key === 'today' ? ' today' : ' muted');
    const text = st.key === 'past' ? `기일 경과 (${entry.saleDate})`
      : (st.key === 'today' ? `오늘 매각 (${entry.saleDate})`
        : (st.key === 'upcoming' ? `매각 ${entry.saleDate} · ${st.label}` : `${st.label} (${entry.saleDate})`));
    return `<span class="v2-pick-tag${cls}">${esc(text)}</span>`;
  }

  function bundleTagHtml(entry) {
    if (!entry?.batchGroup) return '';
    const nos = (entry.batchGroupItemNos || []).join('·');
    return `<span class="v2-pick-tag bundle">일괄매각 묶음 ${entry.batchGroupCount || (entry.batchGroupItemNos || []).length}개${nos ? ` · 물건 ${nos}번` : ''}</span>`;
  }

  function bundleMetaLabel(entry) {
    if (entry?.batchGroup) {
      const nos = (entry.batchGroupItemNos || []).join('·');
      return nos ? `물건 ${nos}번 묶음` : '일괄매각 묶음';
    }
    return entry?.itemNo ? `물건 ${entry.itemNo}번` : '';
  }

  function renderPickCard(entry, index) {
    const cls = entry.cleanInfo || classifyEntry(entry);
    const roi = entry.roiInfo || null;
    const bid = bidApi();
    const hint = bid?.parseCaseYearHint ? bid.parseCaseYearHint(entry.caseNo) : null;
    const yearPill = hint && hint.year ? `<span class="v2-pick-year ${esc(hint.tone)}">${esc(hint.badge)}</span>` : '';
    const yearNote = hint && hint.year && hint.tone && hint.tone !== 'muted'
      ? `<p class="v2-pick-year-note">${esc(hint.text)}</p>` : '';
    const parsed = parseCaseNo(entry.caseNo);
    const minBidNum = parseWon(entry.minBidText);
    const appraisalNum = parseWon(entry.appraisalText);
    const profitSub = roi?.available
      ? (roi.referenceOnly
        ? '감정가 기준 참고값'
        : (roi.basis === 'trade' ? '실거래 평균 기준' : (roi.basis === 'target' ? '목표 매도가 기준' : '예상 매도가 기준')))
      : '시세 입력 후 계산';
    // 미확인 항목이 있거나 권리분석 전 후보에는 추천 등급(우수·양호 등)을 붙이지 않는다.
    const gradeAllowed = !(entry.report?.confirmation && entry.report.confirmation.confirmed !== true);
    const profitGrade = gradeAllowed && roi?.available && bid?.profitGradeFor ? bid.profitGradeFor(roi.afterTaxProfit) : null;
    const profit = roi?.available
      ? `<strong class="${Number(roi.afterTaxProfit) < 0 ? 'neg' : ''}">${esc(formatKoreanMoney(roi.afterTaxProfit))}</strong>${profitGrade ? ` <span class="v2-profit-grade ${esc(profitGrade.key)}" title="${esc(profitGrade.range)}">${esc(profitGrade.label)}</span>` : ''}`
      : '<strong class="muted">-</strong>';
    const metaParts = [entry.court, bundleMetaLabel(entry), entry.address].filter(Boolean);
    const sourcesText = (entry.sources || []).join(' · ');
    return `
      <article class="v2-pick-card" data-pick-card="1" data-pick-rank="${index + 1}">
        <div class="v2-pick-head">
          <div class="v2-pick-title-wrap">
            <span class="v2-pick-rank">${index + 1}번 PICK</span>
            <h3 class="v2-pick-case">${esc(entry.caseNo || '사건번호 확인 필요')}${entry.batchGroup ? ` · 일괄매각 묶음` : (entry.itemNo ? ` · 물건 ${esc(entry.itemNo)}번` : '')}</h3>
          </div>
          ${cleanBadgeHtml(cls)}
        </div>
        <p class="v2-pick-meta">${esc(metaParts.join(' · ') || '법원·주소 확인 필요')}</p>
        <div class="v2-pick-tags">
          ${entry.usage ? `<span class="v2-pick-tag">${esc(entry.usage)}</span>` : ''}
          ${bundleTagHtml(entry)}
          ${yearPill}
          ${entry.saleDate ? `<span class="v2-pick-tag muted">매각 ${esc(entry.saleDate)}</span>` : ''}
          ${saleStatusTagHtml(entry)}
        </div>
        ${yearNote}
        <div class="v2-pick-metrics">
          ${roiHighlightHtml(roi)}
          <div class="v2-pick-stat">
            <span>세후 순수익</span>
            ${profit}
            <small>${profitSub}</small>
          </div>
          <div class="v2-pick-stat">
            <span>최저매각가</span>
            <strong>${minBidNum ? esc(formatKoreanMoney(minBidNum)) : '-'}</strong>
            <small>감정가 ${appraisalNum ? esc(formatKoreanMoney(appraisalNum)) : '-'}</small>
          </div>
        </div>
        <p class="v2-pick-reason ${esc(cls.status)}">${esc(cls.reason || '')}</p>
        <div class="v2-pick-actions">
          <button type="button" class="v2-btn v2-pick-open-btn" data-pick-open="${esc(entry.caseNo || '')}" data-pick-item="${esc(entry.itemNo || '')}" data-pick-court="${esc(entry.court || '')}" data-pick-year="${esc(parsed.year)}" data-pick-serial="${esc(parsed.serial)}">상세 분석·입찰가 보기</button>
          ${sourcesText ? `<span class="v2-pick-source">${esc(sourcesText)}</span>` : ''}
        </div>
      </article>
    `;
  }

  function freshRateText(entry) {
    const minBid = parseWon(entry.minBidText);
    const appraisal = parseWon(entry.appraisalText);
    if (!minBid || !appraisal) return { minBidRate: 0, discountRate: 0 };
    const minBidRate = (minBid / appraisal) * 100;
    return { minBidRate, discountRate: Math.max(0, 100 - minBidRate) };
  }

  function renderFreshCard(entry, index) {
    const parsed = parseCaseNo(entry.caseNo);
    const minBidNum = parseWon(entry.minBidText);
    const appraisalNum = parseWon(entry.appraisalText);
    const { minBidRate, discountRate } = freshRateText(entry);
    const metaParts = [entry.court, bundleMetaLabel(entry) || '물건번호 미확인', entry.address].filter(Boolean);
    return `
      <article class="v2-pick-card v2-pick-fresh-card" data-pick-fresh-card="1" data-pick-fresh-rank="${index + 1}">
        <div class="v2-pick-head">
          <div class="v2-pick-title-wrap">
            <span class="v2-pick-rank">신규 추천 ${index + 1}</span>
            <h3 class="v2-pick-case">${esc(entry.caseNo || '사건번호 확인 필요')}${entry.batchGroup ? ` · 일괄매각 묶음` : (entry.itemNo ? ` · 물건 ${esc(entry.itemNo)}번` : '')}</h3>
          </div>
          <span class="v2-clean-badge unknown">권리 미확인</span>
        </div>
        <p class="v2-pick-meta">${esc(metaParts.join(' · ') || '법원·주소 확인 필요')}</p>
        <div class="v2-pick-tags">
          ${entry.usage ? `<span class="v2-pick-tag">${esc(entry.usage)}</span>` : ''}
          ${bundleTagHtml(entry)}
          ${entry.saleDate ? `<span class="v2-pick-tag muted">매각 ${esc(entry.saleDate)}</span>` : ''}
          ${saleStatusTagHtml(entry)}
          ${entry.failCount ? `<span class="v2-pick-tag muted">유찰 ${esc(String(entry.failCount).replace(/[^0-9]/g, ''))}회</span>` : ''}
        </div>
        <div class="v2-pick-metrics">
          <div class="v2-pick-stat">
            <span>예상 수익률</span>
            <strong class="muted">산출 전</strong>
            <small>권리분석·시세 입력 필요</small>
          </div>
          <div class="v2-pick-stat">
            <span>최저가율 / 할인율</span>
            <strong>${minBidRate ? `${minBidRate.toFixed(1)}%` : '-'} <small style="font-weight:700;">/ ${discountRate ? `${discountRate.toFixed(1)}%` : '-'}</small></strong>
            <small>감정가 기준</small>
          </div>
          <div class="v2-pick-stat">
            <span>최저매각가</span>
            <strong>${minBidNum ? esc(formatKoreanMoney(minBidNum)) : '-'}</strong>
            <small>감정가 ${appraisalNum ? esc(formatKoreanMoney(appraisalNum)) : '-'}</small>
          </div>
        </div>
        <p class="v2-pick-reason unknown">권리분석 전 · 안전·수익 판정 아님</p>
        <div class="v2-pick-actions">
          <button type="button" class="v2-btn v2-pick-open-btn" data-pick-open="${esc(entry.caseNo || '')}" data-pick-item="${esc(entry.itemNo || '')}" data-pick-court="${esc(entry.court || '')}" data-pick-year="${esc(parsed.year)}" data-pick-serial="${esc(parsed.serial)}">기본정보 조회 후 검토</button>
          ${entry.sources?.length ? `<span class="v2-pick-source">${esc(entry.sources.join(' · '))}</span>` : ''}
        </div>
      </article>
    `;
  }

  function renderEmptyState() {
    return `
      <section class="v2-result-card v2-pick-empty" id="v2PickEmptyCard">
        <span class="v2-badge">오늘의 PICK</span>
        <h3>아직 PICK 후보가 없습니다</h3>
        <p class="v2-note">물건 검색에서 사건을 조회하고 권리분석을 실행하거나, 여러 사건 일괄조회·매각기일 추천에서 후보를 저장하면 권리클린과 예상 수익률을 기준으로 최대 5건을 여기에 골라 보여줍니다.</p>
        <ol class="v2-pick-steps">
          <li><strong>물건 검색</strong>에서 사건번호를 조회합니다.</li>
          <li><strong>내역입력</strong>에서 말소기준·임차인을 넣고 <strong>권리분석 실행</strong>을 누릅니다.</li>
          <li><strong>입찰가</strong> 단계에서 목표 매도가(또는 예상 매도가·실거래가)를 입력하면 예상 수익률이 계산됩니다.</li>
        </ol>
        <div class="v2-cta-row">
          <button type="button" class="v2-btn" data-pick-go="search">물건 검색으로 가기</button>
          <button type="button" class="v2-secondary-btn" data-pick-go="bulk">여러 사건 일괄조회</button>
        </div>
      </section>
    `;
  }

  function renderFilteredEmptyState(total) {
    return `
      <section class="v2-result-card v2-pick-empty" id="v2PickFilteredEmptyCard">
        <span class="v2-badge">오늘의 PICK</span>
        <h3>조건에 맞는 PICK 후보가 없습니다</h3>
        <p class="v2-note">현재 권리클린·최소 수익률·지역·물건종류 조건에 맞는 후보가 없습니다. 필터를 풀면 전체 ${total}건 중에서 다시 고릅니다.</p>
        <div class="v2-cta-row">
          <button type="button" class="v2-secondary-btn" data-pick-reset-filters>필터 초기화</button>
        </div>
      </section>
    `;
  }

  function regionCounts(entries) {
    const counts = {};
    entries.forEach((entry) => {
      const region = regionOf(entry);
      if (!region) return;
      counts[region] = (counts[region] || 0) + 1;
    });
    return counts;
  }

  function isRankedEntry(entry) {
    if (entry?.report) return true;
    const sources = Array.isArray(entry?.sources) ? entry.sources : [];
    if (sources.includes('권리분석') || sources.includes('저장 후보')) return true;
    return entry?.origin === 'analysis' || entry?.origin === 'saved';
  }

  function freshScore(entry) {
    const { discountRate } = freshRateText(entry);
    const fails = Number(clean(entry.failCount).replace(/[^0-9]/g, '')) || 0;
    const hasItem = entry.itemNo ? 10 : 0;
    return Math.round(discountRate * 0.5 + Math.min(20, fails * 4) + hasItem);
  }

  function freshCandidates(entries, active, limit = MAX_PICKS) {
    // 권리분석 전 신규 후보는 권리클린·최소 수익률 필터의 대상이 아니다.
    if (active.cleanOnly || Number(active.minRoi) > 0) return [];
    const seen = new Set();
    const list = (Array.isArray(entries) ? entries : []).filter((entry) => {
      if (!entry || entry.itemSelectionRequired) return false;
      if (saleStatusOf(entry).excluded) return false;
      // 일괄매각 묶음은 한 번만 추천한다.
      const bundleOrKey = entry.bundleKey || `${clean(entry.court)}|${clean(entry.caseNo)}|${clean(entry.itemNo)}`;
      if (seen.has(bundleOrKey)) return false;
      if (active.region && active.region !== 'all' && regionOf(entry) !== active.region) return false;
      if (active.propertyType && active.propertyType !== 'all' && propertyTypeKeyOf(entry) !== active.propertyType) return false;
      if (!(parseWon(entry.minBidText) && parseWon(entry.appraisalText))) return false;
      seen.add(bundleOrKey);
      return true;
    });
    list.sort((a, b) => freshScore(b) - freshScore(a) || clean(a.caseNo).localeCompare(clean(b.caseNo)));
    return list.slice(0, limit);
  }

  function computeView(data) {
    const entries = data.enriched || [];
    const regions = regionCounts(entries);
    const regionList = Object.keys(regions).sort((a, b) => {
      const ia = REGION_ORDER.indexOf(a);
      const ib = REGION_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
    });
    const types = propertyTypes();
    const typeCounts = types?.counts ? types.counts(entries) : { all: entries.length };
    const active = {
      cleanOnly: Boolean(filters.cleanOnly),
      minRoi: filters.minRoi,
      region: filters.region !== 'all' && regions[filters.region] ? filters.region : 'all',
      propertyType: filters.propertyType !== 'all' && (typeCounts[filters.propertyType] || 0) > 0 ? filters.propertyType : 'all',
    };
    const excludedEntries = entries.filter((entry) => saleStatusOf(entry).excluded);
    const activeEntries = entries.filter((entry) => !saleStatusOf(entry).excluded);
    const rankedEntries = activeEntries.filter(isRankedEntry);
    const freshEntries = activeEntries.filter((entry) => !isRankedEntry(entry));
    const filtered = filterPicks(rankedEntries, active, 0);
    const top = filtered.slice(0, MAX_PICKS);
    const fresh = freshCandidates(freshEntries, active, MAX_PICKS);
    return { entries, total: entries.length, rankedTotal: rankedEntries.length, freshTotal: freshEntries.length, filteredCount: filtered.length, top, fresh, excluded: excludedEntries, regions, regionList, typeCounts, active };
  }

  function renderControls(view) {
    const regionOptions = [`<option value="all" ${view.active.region === 'all' ? 'selected' : ''}>전체 지역</option>`]
      .concat(view.regionList.map((region) => `<option value="${esc(region)}" ${view.active.region === region ? 'selected' : ''}>${esc(region)} (${view.regions[region]})</option>`))
      .join('');
    const types = propertyTypes();
    const typeFilters = types?.FILTERS || [{ key: 'all', label: '전체' }];
    const typeOptions = typeFilters.map(({ key, label }) => {
      const count = key === 'all' ? view.total : (view.typeCounts[key] || 0);
      return `<option value="${esc(key)}" ${view.active.propertyType === key ? 'selected' : ''} ${key !== 'all' && !count ? 'disabled' : ''}>${esc(label)} (${count})</option>`;
    }).join('');
    const minRoiOptions = MIN_ROI_OPTIONS.map(([value, label]) => `<option value="${esc(value)}" ${String(view.active.minRoi) === value ? 'selected' : ''}>${esc(label)}</option>`).join('');
    const anyFilter = filters.cleanOnly || String(filters.minRoi) !== '0' || filters.region !== 'all' || filters.propertyType !== 'all';
    return `
      <div class="v2-card" id="v2PickControlsCard">
        <div class="v2-card-head">
          <div>
            <h3>오늘의 PICK</h3>
          </div>
        </div>
        <div class="v2-pick-filters">
          ${renderCleanOnlyToggle('data-pick-clean-only')}
          <label class="v2-pick-filter"><span>최소 수익률</span><select data-pick-min-roi>${minRoiOptions}</select></label>
          <label class="v2-pick-filter"><span>지역</span><select data-pick-region>${regionOptions}</select></label>
          <label class="v2-pick-filter"><span>물건종류</span><select data-pick-type>${typeOptions}</select></label>
          ${anyFilter ? '<button type="button" class="v2-small-btn v2-pick-reset-btn" data-pick-reset-filters>필터 초기화</button>' : ''}
        </div>
        <p class="v2-pick-summary" id="v2PickSummary">분석·저장 후보 ${view.rankedTotal}건 중 조건 충족 ${view.filteredCount}건 · 상위 ${view.top.length}건 / 신규 추천 ${view.fresh.length}건${view.excluded?.length ? ` · 기일 경과·종결 제외 ${view.excluded.length}건` : ''}</p>
        <p class="v2-note">수익률 = 세후 순수익 ÷ 투입 현금. 실거래·목표 매도가가 없으면 감정가 기준 참고값입니다.</p>
      </div>
    `;
  }

  function renderExcludedSection(entries) {
    if (!entries.length) return '';
    return `
      <section class="v2-pick-view" id="v2PickExcludedView">
        <div class="v2-pick-view-head">
          <div>
            <h3>기일 경과·종결 (추천 제외) <span class="v2-pick-count">${entries.length}건</span></h3>
            <p>매각기일이 지났거나 취하·변경·매각된 물건입니다. 신규 추천과 우선순위에서 제외했습니다.</p>
          </div>
        </div>
        <div class="v2-pick-list">
          ${entries.map((entry) => {
            const st = saleStatusOf(entry);
            const meta = [entry.court, bundleMetaLabel(entry), entry.address].filter(Boolean).join(' · ');
            return `<article class="v2-pick-card v2-pick-excluded-card" data-pick-excluded-card="1">
              <div class="v2-pick-head">
                <div class="v2-pick-title-wrap">
                  <span class="v2-pick-rank">${esc(st.label)}</span>
                  <h3 class="v2-pick-case">${esc(entry.caseNo || '사건번호 확인 필요')}${entry.batchGroup ? ' · 일괄매각 묶음' : (entry.itemNo ? ` · 물건 ${esc(entry.itemNo)}번` : '')}</h3>
                </div>
                <span class="v2-clean-badge review">추천 제외</span>
              </div>
              <p class="v2-pick-meta">${esc(meta || '법원·주소 확인 필요')}</p>
              <div class="v2-pick-tags">
                ${entry.saleDate ? `<span class="v2-pick-tag danger">매각 ${esc(entry.saleDate)}</span>` : ''}
                ${saleStatusTagHtml(entry)}
              </div>
              <p class="v2-pick-reason review">${esc(st.reason || '기일 경과·종결 물건은 추천에서 제외됩니다.')}</p>
            </article>`;
          }).join('')}
        </div>
      </section>`;
  }

  function renderResults(view) {
    const excludedHtml = renderExcludedSection(view.excluded || []);
    if (!view.total) return renderEmptyState();
    if (!view.top.length && !view.fresh.length) return `${renderFilteredEmptyState(view.total)}${excludedHtml}`;
    const rankedHtml = view.top.length ? `
      <section class="v2-pick-view" id="v2PickView">
        <div class="v2-pick-view-head">
          <div>
            <h3>내 저장 후보 순위 <span class="v2-pick-count">${view.top.length}건</span></h3>
            <p>권리클린 → 수익률 순 · 조건 충족 ${view.filteredCount}건 중 상위 ${view.top.length}건</p>
          </div>
        </div>
        <div class="v2-pick-list">
          ${view.top.map((entry, index) => renderPickCard(entry, index)).join('')}
        </div>
        <p class="v2-pick-footnote">권리클린은 입력값 기준 참고 표시입니다. 입찰 전 등기부·명세서 원문을 확인하세요.</p>
      </section>` : '';
    const freshHtml = view.fresh.length ? `
      <section class="v2-pick-view" id="v2PickFreshView">
        <div class="v2-pick-view-head">
          <div>
            <h3>신규 추천 <span class="v2-pick-count">${view.fresh.length}건</span></h3>
            <p>권리분석 전 후보 · 최저가율·할인율·유찰횟수 기준</p>
          </div>
        </div>
        <div class="v2-pick-list">
          ${view.fresh.map((entry, index) => renderFreshCard(entry, index)).join('')}
        </div>
        <p class="v2-pick-footnote">기본정보 조회 후 권리분석을 실행해야 검토 순위에 들어갑니다.</p>
      </section>` : '';
    return `${rankedHtml}${freshHtml}${excludedHtml}`;
  }

  function resultSignature(view) {
    return [
      revision, JSON.stringify(filters), view.total, view.filteredCount,
      view.top.map((e) => [e.caseNo, e.itemNo, e.court, e.cleanInfo?.status, e.cleanInfo?.reason, e.roiInfo?.available ? Math.round(Number(e.roiInfo.roi) * 10) : 'x', e.roiInfo?.basis, e.roiInfo?.salePrice, e.roiInfo?.plannedBid, e.address, e.usage, e.saleDate].join('~')).join('|'),
      'fresh',
      view.fresh.map((e) => [e.caseNo, e.itemNo, e.court, e.minBidText, e.appraisalText, e.failCount, e.address, e.usage, e.saleDate, e.bundleKey, saleStatusOf(e).key].join('~')).join('|'),
      'excluded',
      (view.excluded || []).map((e) => [e.caseNo, e.itemNo, e.court, e.saleDate, saleStatusOf(e).key].join('~')).join('|'),
    ].join('||');
  }

  function renderPick(force = false) {
    if (activeTab() !== 'pick') return;
    const panel = pickPanel();
    const root = resultRoot();
    if (!panel || !root) return;
    const data = buildCache();
    const view = computeView(data);
    const panelSig = [revision, JSON.stringify(filters), view.total, view.filteredCount, view.regionList.join(','), JSON.stringify(view.regions), JSON.stringify(view.typeCounts)].join('|');
    if (force || panel.dataset.pickSignature !== panelSig || !panel.querySelector('#v2PickControlsCard')) {
      panel.innerHTML = renderControls(view);
      panel.dataset.pickSignature = panelSig;
    }
    const resSig = resultSignature(view);
    if (force || root.dataset.pickSignature !== resSig || !root.querySelector('#v2PickView, #v2PickFreshView, #v2PickEmptyCard, #v2PickFilteredEmptyCard')) {
      root.innerHTML = renderResults(view);
      root.dataset.pickSignature = resSig;
    }
  }

  // PICK의 '상세 분석·입찰가 보기'는 직전 활성 단계와 관계없이 항상 입찰가 단계로 연다.
  function focusWorkflowStep(targetStep = 'bid', options = {}) {
    const expectedCaseNo = normalizeCaseNo(options.caseNo || '');
    const maxWaitMs = Number(options.maxWaitMs || 20000);
    const startedAt = Date.now();
    const tryMove = () => {
      const st = appState();
      const stepApi = window.__auctionWorkflowShell;
      if (!stepApi?.moveTo) return false;
      const step = targetStep || 'bid';
      const anchorsByStep = { bid: ['v2BiddingSummaryCard', 'v2BidRangeCard', 'v2FundingReviewCard', 'v2PreBidChecklistCard', 'v2BidPlanCard'], input: ['step2InputCard'] };
      const anchors = anchorsByStep[step] || [];
      const anchorReady = !anchors.length || anchors.some((id) => document.getElementById(id));
      const currentKey = clean(st?.raw?.caseNo || st?.raw?.basic?.['사건번호'] || st?.report?.case || st?.report?.caseNo || '');
      const caseReady = options.requireCase === false || !expectedCaseNo || normalizeCaseNo(currentKey) === expectedCaseNo;
      if (caseReady && anchorReady) {
        stepApi.moveTo(step);
        return true;
      }
      return false;
    };
    if (tryMove()) return;
    const timer = window.setInterval(() => {
      if (tryMove()) {
        window.clearInterval(timer);
        return;
      }
      const st = appState();
      if (Date.now() - startedAt >= maxWaitMs || st?.status === 'error') window.clearInterval(timer);
    }, 150);
  }

  function openCase(button) {
    const caseNo = clean(button.dataset.pickOpen || '');
    const court = clean(button.dataset.pickCourt || '');
    const itemNo = clean(button.dataset.pickItem || '');
    let year = clean(button.dataset.pickYear || '');
    let serial = clean(button.dataset.pickSerial || '');
    if (!year || !serial) {
      const parsed = parseCaseNo(caseNo);
      year = year || parsed.year;
      serial = serial || parsed.serial;
    }
    if (!window.__auctionV2?.fillSearchForm || !year || !serial) return;
    const state = appState();
    const currentKey = clean(state?.report?.case || state?.raw?.caseNo || '');
    const currentItem = clean(state?.raw?.selectedItemNo || state?.report?.itemNo || '');
    const sameItem = !itemNo || currentItem === itemNo;
    const alreadyLoaded = state?.report && normalizeCaseNo(currentKey) === normalizeCaseNo(caseNo) && courtMatches(state?.report?.court || state?.raw?.court, court) && sameItem;
    window.__auctionV2.fillSearchForm({
      court,
      year,
      serial,
      itemNo,
      message: alreadyLoaded
        ? '오늘의 PICK 물건의 상세 분석으로 이동했습니다.'
        : (itemNo ? `오늘의 PICK 물건(물건번호 ${itemNo}번)을 물건 검색 탭으로 옮겨 기본정보 조회를 시작합니다.` : '오늘의 PICK 물건을 물건 검색 탭으로 옮겨 기본정보 조회를 시작합니다.'),
    });
    if (alreadyLoaded) {
      window.setTimeout(() => focusWorkflowStep('bid', { caseNo, requireCase: false }), 0);
      return;
    }
    window.setTimeout(() => {
      const serialEl = document.getElementById('saSerV2');
      if (serialEl && clean(serialEl.value) === serial) document.getElementById('btnFetchV2')?.click();
      focusWorkflowStep('bid', { caseNo });
    }, 220);
  }

  function switchTab(tab) {
    const button = document.querySelector(`.v2-tab[data-tab="${tab}"]`);
    if (button) button.click();
  }

  function bindEvents() {
    document.addEventListener('click', (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const tab = target.closest('.v2-tab');
      if (tab?.dataset?.tab === 'pick') {
        window.setTimeout(() => renderPick(true), 0);
        window.setTimeout(() => renderPick(false), 120);
        return;
      }

      if (target.closest('[data-pick-clean-only]')) {
        toggleCleanOnly();
        renderPick(true);
        return;
      }
      if (target.closest('[data-pick-reset-filters]')) {
        resetFilters();
        renderPick(true);
        return;
      }
      const openBtn = target.closest('[data-pick-open]');
      if (openBtn) {
        openCase(openBtn);
        return;
      }
      const goBtn = target.closest('[data-pick-go]');
      if (goBtn) {
        switchTab(goBtn.dataset.pickGo === 'bulk' ? 'bulk' : 'search');
      }
    });

    document.addEventListener('change', (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.matches?.('[data-pick-min-roi]')) {
        updateFilter('minRoi', target.value);
        renderPick(true);
      } else if (target.matches?.('[data-pick-region]')) {
        updateFilter('region', target.value);
        renderPick(true);
      } else if (target.matches?.('[data-pick-type]')) {
        updateFilter('propertyType', target.value);
        renderPick(true);
      }
    });
  }

  function tick() {
    if (activeTab() !== 'pick') return;
    renderPick(false);
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => {
      bindEvents();
      renderPick(true);
    });
    if (document.readyState && document.readyState !== 'loading') {
      bindEvents();
      renderPick(true);
    }
    window.setInterval(tick, 800);
  }

  window.__auctionPick = {
    MAX_PICKS,
    DEFAULT_FILTERS,
    classifyRights,
    classifyReport: classifyRights,
    classifyEntry,
    classifyCase,
    regionOf,
    propertyTypeKeyOf,
    compareEntries,
    filterPicks,
    selectPicks,
    formatRoiValue,
    formatKoreanMoney,
    parseWon,
    parseCaseNo,
    normalizeCaseNo,
    sameCaseIdentity,
    freshCandidates,
    freshScore,
    saleStatusOf,
    parseSaleDateYmd,
    todayYmdLocal,
    bundleKeyOf,
    roiForEntry,
    roiForCase,
    collectPool,
    buildCache,
    currentSignature,
    getFilters: () => ({ ...filters }),
    isCleanOnly,
    setCleanOnly,
    toggleCleanOnly,
    updateFilter,
    resetFilters,
    renderCleanOnlyToggle,
    cleanBadgeHtml,
    roiInlineHtml,
    renderPick: () => renderPick(true),
  };
})();
