(() => {
  const STORAGE_PREFIX = 'auction-note:v2.2:case:';
  const SCHEMA_VERSION = 3;
  const MAX_SAVED_CASES = 40;
  const MAX_AGE_DAYS = 90;
  const MAX_SPEC_REVIEW_ITEMS = 80;
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function app() {
    return window.__auctionV2 || null;
  }

  function state() {
    return app()?.state || null;
  }

  function emptyTenant() {
    return { name: '', moveIn: '', fixed: '', deposit: '', dividendClaim: '', claimDate: '', claimDeadlineMet: '', daehangDate: '' };
  }

  function defaultManual() {
    return {
      malso: { date: '', type: '근저당권', holder: '', amount: '' },
      tenants: [emptyTenant()],
      specials: [],
      specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
      confirmations: { officialDocs: false, tenants: false, specials: false },
    };
  }

  function normalizeCourt(value) {
    return clean(value)
      .replace(/\s+/g, '')
      .replace(/지방법원법원/g, '지방법원');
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

  function yearFromCaseNo(caseNo, fallback = '') {
    return clean(caseNo).match(/20\d{2}/)?.[0] || clean(fallback).match(/20\d{2}/)?.[0] || '';
  }

  function caseIdentityFromState() {
    const s = state();
    if (!s) return null;

    const basic = s.raw?.basic || {};
    const rawCaseNo = s.raw?.caseNo || basic['사건번호'] || s.report?.case || s.caseNo || s.form?.caseNo || s.caseData?.caseNo || s.caseData?.case;
    const rawYear = s.year || s.form?.year || s.caseData?.year;
    const caseNo = normalizeCaseNo(rawCaseNo, rawYear);
    const year = yearFromCaseNo(caseNo, rawYear);
    const court = normalizeCourt(s.raw?.court || basic['법원'] || s.report?.court || s.court || s.form?.court || s.caseData?.court);
    const itemNo = clean(s.raw?.selectedItemNo || basic['물건번호'] || s.report?.itemNo || '').replace(/[^0-9]/g, '');

    if (!court || !caseNo) return null;
    const scope = window.__auctionItemScope;
    const canonicalBase = scope?.fromSource?.({ court, caseNo, itemNo })?.key || `${court}:${caseNo}${itemNo ? `#${itemNo}` : ''}`;
    const canonical = s.raw?.documentSeparated ? `${canonicalBase}~doc` : canonicalBase;
    return { court, year, caseNo, itemNo, key: `${STORAGE_PREFIX}${canonical}` };
  }

  function caseKeyFromState() {
    return caseIdentityFromState()?.key || '';
  }

  function safeSpecReview(value) {
    const src = value && typeof value === 'object' ? value : {};
    return {
      occupants: Array.isArray(src.occupants) ? src.occupants.map((item) => ({
        tenantName: clean(item?.tenantName),
        occupantName: clean(item?.occupantName),
        moveIn: clean(item?.moveIn),
        fixed: clean(item?.fixed),
        claimDate: clean(item?.claimDate),
        claimDeadline: clean(item?.claimDeadline),
        claimDeadlineMet: clean(item?.claimDeadlineMet),
        dividendClaim: clean(item?.dividendClaim),
        daehangDate: clean(item?.daehangDate),
        occupancyDate: clean(item?.occupancyDate),
        deposit: clean(item?.deposit),
        rent: clean(item?.rent),
        occupiedPart: clean(item?.occupiedPart),
        sourceId: clean(item?.sourceId),
        confirmedAt: clean(item?.confirmedAt),
      })).filter((item) => Object.values(item).some(clean)).slice(-MAX_SPEC_REVIEW_ITEMS) : [],
      specialRights: Array.isArray(src.specialRights) ? src.specialRights.map((item) => ({
        typeCandidate: clean(item?.typeCandidate),
        holder: clean(item?.holder),
        date: clean(item?.date),
        amount: clean(item?.amount),
        phrase: clean(item?.phrase),
        sourceId: clean(item?.sourceId),
        confirmedAt: clean(item?.confirmedAt),
      })).filter((item) => Object.values(item).some(clean)).slice(-MAX_SPEC_REVIEW_ITEMS) : [],
      takeoverNotes: Array.isArray(src.takeoverNotes) ? src.takeoverNotes.map((item) => ({
        kind: clean(item?.kind),
        phrase: clean(item?.phrase),
        sourceId: clean(item?.sourceId),
        confirmedAt: clean(item?.confirmedAt),
      })).filter((item) => Object.values(item).some(clean)).slice(-MAX_SPEC_REVIEW_ITEMS) : [],
    };
  }

  function safeManual(manual) {
    const src = manual || {};
    const tenants = Array.isArray(src?.tenants) && src.tenants.length
      ? src.tenants.map((tenant) => ({
        name: clean(tenant?.name),
        moveIn: clean(tenant?.moveIn),
        fixed: clean(tenant?.fixed),
        deposit: clean(tenant?.deposit),
        dividendClaim: clean(tenant?.dividendClaim),
        claimDate: clean(tenant?.claimDate),
        claimDeadlineMet: clean(tenant?.claimDeadlineMet),
        daehangDate: clean(tenant?.daehangDate),
      }))
      : [emptyTenant()];

    return {
      malso: {
        date: clean(src?.malso?.date),
        type: clean(src?.malso?.type) || '근저당권',
        holder: clean(src?.malso?.holder),
        amount: clean(src?.malso?.amount),
      },
      tenants,
      specials: Array.isArray(src?.specials) ? src.specials.map((special) => ({
        type: clean(special?.type) || '유치권',
        holder: clean(special?.holder),
        date: clean(special?.date),
        amount: clean(special?.amount),
      })) : [],
      specReview: safeSpecReview(src?.specReview),
      confirmations: {
        officialDocs: src?.confirmations?.officialDocs === true,
        tenants: src?.confirmations?.tenants === true,
        specials: src?.confirmations?.specials === true,
      },
    };
  }

  function hasManualValue(manual) {
    const safe = safeManual(manual);
    const malsoHas = [safe.malso.date, safe.malso.holder, safe.malso.amount].some(clean);
    const tenantHas = safe.tenants.some((tenant) => [tenant.name, tenant.moveIn, tenant.fixed, tenant.deposit, tenant.dividendClaim, tenant.claimDate, tenant.claimDeadlineMet, tenant.daehangDate].some(clean));
    const specialHas = safe.specials.some((special) => [special.holder, special.date, special.amount].some(clean));
    const specReviewHas = safe.specReview.occupants.length || safe.specReview.specialRights.length || safe.specReview.takeoverNotes.length;
    const confirmHas = safe.confirmations.officialDocs || safe.confirmations.tenants || safe.confirmations.specials;
    return malsoHas || tenantHas || specialHas || specReviewHas || confirmHas;
  }

  function legacyCaseKeys(key) {
    const scope = window.__auctionItemScope;
    if (!key || !scope?.legacyKeys) return [];
    const body = key.slice(STORAGE_PREFIX.length);
    return scope.legacyKeys(body).map((legacy) => `${STORAGE_PREFIX}${legacy}`).filter((legacyKey) => legacyKey !== key);
  }

  function loadCaseState(key) {
    if (!key) return null;
    const candidates = [key, ...legacyCaseKeys(key)];
    for (const candidate of candidates) {
      try {
        const raw = localStorage.getItem(candidate);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') continue;
        if (parsed.schemaVersion !== SCHEMA_VERSION) continue;
        return parsed;
      } catch (_) {
        try { localStorage.removeItem(candidate); } catch (__) {}
      }
    }
    return null;
  }

  function saveCaseState() {
    const s = state();
    const identity = caseIdentityFromState();
    if (!s || !identity?.key) return;
    // 체험용 샘플은 실제 사건 저장 영역을 건드리지 않는다.
    if (s.raw?.sample || s.__caseDataIsSample) return;
    if (s.__persistSwitchingCase) return;
    // 입력값의 귀속 키가 현재 물건 키와 다르면(전환 직후 등) 절대 저장하지 않는다.
    if (!s.__caseDataKey || s.__caseDataKey !== identity.key) return;
    if (s.__persistActiveCaseKey && s.__persistActiveCaseKey !== identity.key) return;

    const manual = safeManual(s.manual);
    const hasUsefulData = hasManualValue(manual) || Boolean(s.report);
    if (!hasUsefulData) return;

    const contentKey = JSON.stringify({ identity, manual, report: s.report || null, validationWarnings: Array.isArray(s.validationWarnings) ? s.validationWarnings.filter(clean) : [] });
    if (s.__persistLastSavedKey === identity.key && s.__persistLastSavedContent === contentKey) return;

    const payload = {
      schemaVersion: SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      identity,
      manual,
      report: s.report || null,
      validationWarnings: Array.isArray(s.validationWarnings) ? s.validationWarnings.filter(clean) : [],
    };

    try {
      localStorage.setItem(identity.key, JSON.stringify(payload));
      legacyCaseKeys(identity.key).forEach((legacyKey) => { try { localStorage.removeItem(legacyKey); } catch (_) {} });
      s.__persistLastSavedKey = identity.key;
      s.__persistLastSavedContent = contentKey;
    } catch (_) {
      // 저장 실패는 화면 기능을 막지 않는다.
    }
  }

  function applySavedOrBlankForCurrentCase(key) {
    const s = state();
    if (!s || !key) return false;

    const saved = loadCaseState(key);
    s.__persistSwitchingCase = true;
    if (saved?.manual) {
      s.manual = safeManual(saved.manual);
      s.report = saved.report || null;
      s.validationWarnings = Array.isArray(saved.validationWarnings) ? saved.validationWarnings.filter(clean) : [];
    } else {
      s.manual = defaultManual();
      s.report = null;
      s.validationWarnings = [];
    }
    s.__persistRestoredKey = key;
    s.__persistSwitchingCase = false;
    s.__caseDataKey = key;
    s.__caseDataIsSample = false;
    return Boolean(saved);
  }

  function handleCaseSwitch() {
    const s = state();
    const api = app();
    const key = caseKeyFromState();
    if (!s || !api || !key) return false;

    if (!s.__persistActiveCaseKey) {
      s.__persistActiveCaseKey = key;
      return false;
    }

    if (s.__persistActiveCaseKey === key) return false;

    s.__persistActiveCaseKey = key;
    applySavedOrBlankForCurrentCase(key);

    if (typeof api.renderResults === 'function') {
      api.renderResults({ keepScroll: true });
    }
    return true;
  }

  function restoreCaseState() {
    const s = state();
    const api = app();
    const key = caseKeyFromState();
    if (!s || !api || !key) return false;
    if (s.__persistRestoredKey === key) return false;

    const saved = loadCaseState(key);
    s.__persistRestoredKey = key;
    s.__persistActiveCaseKey = key;
    s.__caseDataKey = key;
    s.__caseDataIsSample = false;
    if (!saved) return false;

    const currentHasManual = hasManualValue(s.manual);
    if (!currentHasManual && saved.manual) {
      s.manual = safeManual(saved.manual);
    }

    if (!s.report && saved.report) {
      s.report = saved.report;
    }

    if (!Array.isArray(s.validationWarnings) && Array.isArray(saved.validationWarnings)) {
      s.validationWarnings = saved.validationWarnings.filter(clean);
    }

    if (typeof api.renderResults === 'function') {
      api.renderResults({ keepScroll: true });
    }
    return true;
  }

  function injectStatus() {
    const s = state();
    const key = caseKeyFromState();
    if (!s || !key) return;

    const step2 = document.getElementById('step2InputCard');
    if (!step2) return;

    let status = document.getElementById('v2PersistStatus');
    if (!status) {
      status = document.createElement('p');
      status.id = 'v2PersistStatus';
      status.className = 'v2-note';
      const title = step2.querySelector('h3');
      if (title?.parentNode && title.parentNode !== step2) title.parentNode.insertBefore(status, title.nextSibling);
      else if (title?.nextSibling) step2.insertBefore(status, title.nextSibling);
      else step2.prepend(status);
    }

    const saved = loadCaseState(key);
    let nextText = '입력값은 법원·연도·사건번호·물건번호 기준으로 자동 저장됩니다. 다른 사건·물건 입력값은 표시하지 않습니다.';
    if (saved?.savedAt) {
      const date = new Date(saved.savedAt);
      const label = Number.isNaN(date.getTime()) ? '이전 입력값 저장됨' : `${date.toLocaleString('ko-KR')} 저장됨`;
      nextText = `입력값은 법원·연도·사건번호·물건번호 기준으로 자동 저장됩니다. 다른 사건·물건 입력값은 표시하지 않습니다. 최근 저장: ${label}`;
    }
    if (status.textContent !== nextText) status.textContent = nextText;
  }

  function removeResetButtonIfExists() {
    document.getElementById('v2PersistResetBtn')?.remove();
  }

  function pruneOldSavedCases() {
    try {
      const now = Date.now();
      const maxAgeMs = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
      const entries = [];

      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
        const saved = loadCaseState(key);
        const savedTime = saved?.savedAt ? new Date(saved.savedAt).getTime() : 0;
        if (!saved || !savedTime || now - savedTime > maxAgeMs) {
          localStorage.removeItem(key);
          continue;
        }
        entries.push({ key, savedTime });
      }

      entries
        .sort((a, b) => b.savedTime - a.savedTime)
        .slice(MAX_SAVED_CASES)
        .forEach((entry) => localStorage.removeItem(entry.key));
    } catch (_) {}
  }

  function run() {
    removeResetButtonIfExists();
    // 체험용 샘플에서는 사건 전환·복원을 실행하지 않는다(샘플 1~3 전환을 로컬에서 즉시 처리).
    const s = state();
    if (s?.raw?.sample || s?.__caseDataIsSample) return;
    const key = caseKeyFromState();
    if (!key) return;
    // 데이터 귀속 키가 다르거나 아직 귀속 전이면 onRawReplaced의 초기화·복원을 기다린다.
    if (!s.__caseDataKey || s.__caseDataKey !== key) return;
    if (handleCaseSwitch()) return;
    restoreCaseState();
    injectStatus();
  }

  document.addEventListener('input', (event) => {
    if (!event.target.closest('[data-manual-path]')) return;
    setTimeout(saveCaseState, 0);
  }, true);

  document.addEventListener('change', (event) => {
    if (!event.target.closest('[data-manual-path]') && !event.target.closest('[data-confirm-key]')) return;
    setTimeout(saveCaseState, 0);
  }, true);

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-action="analyze"]')) return;
    setTimeout(() => { run(); saveCaseState(); }, 500);
    setTimeout(() => { run(); saveCaseState(); }, 1500);
  }, true);

  setInterval(() => {
    run();
    saveCaseState();
  }, 1000);

  setInterval(pruneOldSavedCases, 60_000);
})();
