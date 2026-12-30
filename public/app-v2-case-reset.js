(() => {
  const STORAGE_PREFIX = 'auction-note:v2.2:case:';
  const BID_PLAN_STORAGE_PREFIX = 'auction-note:v2.2:bid-plan:';
  const SPEC_DRAFT_STORAGE_PREFIX = 'auction-note:v2:spec-extraction:';
  const SCHEMA_VERSION = 3;
  const ACTIVE_CASE_SESSION_KEY = 'auction-note:v2:active-case-key';
  const TRANSIENT_SESSION_KEYS = [
    'auction-note:v2:location-geocode',
    'auction-note:v2:molit-trades',
    'auction-note:v2:final-judgment',
  ];
  const ANALYSIS_SESSION_KEYS = [
    'auction-note:v2:final-judgment',
  ];
  const TRANSIENT_CARD_IDS = [
    'v2LocationCard',
    'v2MolitTradeCard',
    'v2FinalJudgmentCard',
    'v2DecisionConfidenceCard',
    'v2FinalCopyCard',
    'v2BiddingSummaryCard',
    'v2BidRangeCard',
    'v2FundingReviewCard',
    'v2PreBidChecklistCard',
    'v2RiskBriefCard',
    'v2CopySummaryCard',
    'v2BidPlanCard',
    'v2AllocationCard',
  ];
  const ANALYSIS_CARD_IDS = [
    'v2FinalJudgmentCard',
    'v2DecisionConfidenceCard',
    'v2FinalCopyCard',
    'v2BiddingSummaryCard',
    'v2BidRangeCard',
    'v2FundingReviewCard',
    'v2PreBidChecklistCard',
    'v2RiskBriefCard',
    'v2CopySummaryCard',
    'v2BidPlanCard',
    'v2AllocationCard',
    'v2CaseSyncStatusCard',
    'v2ExternalVerificationCard',
  ];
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

  function yearFromCaseNo(caseNo, fallback = '') {
    return clean(caseNo).match(/20\d{2}/)?.[0] || clean(fallback).match(/20\d{2}/)?.[0] || '';
  }

  function currentCaseIdentity() {
    const s = state();
    if (!s?.raw) return null;
    const basic = s.raw.basic || {};
    const rawCaseNo = s.raw.caseNo || basic['사건번호'] || s.caseNo || s.form?.caseNo || '';
    const rawYear = s.year || s.form?.year || '';
    const caseNo = normalizeCaseNo(rawCaseNo, rawYear);
    const year = yearFromCaseNo(caseNo, rawYear);
    const court = normalizeCourt(s.raw.court || basic['법원'] || s.court || s.form?.court || '');
    const itemNo = clean(s.raw.selectedItemNo || basic['물건번호'] || s.selectedItemNo || '').replace(/[^0-9]/g, '');
    if (!court || !caseNo) return null;
    const scope = window.__auctionItemScope;
    const canonicalBase = scope?.fromSource?.({ court, caseNo, itemNo })?.key || `${court}:${caseNo}${itemNo ? `#${itemNo}` : ''}`;
    const canonical = s.raw?.documentSeparated ? `${canonicalBase}~doc` : canonicalBase;
    return { court, year, caseNo, itemNo, key: `${STORAGE_PREFIX}${canonical}` };
  }

  function identityFromSearchForm(overrideItemNo = '') {
    const court = normalizeCourt(document.getElementById('jiwonNmV2')?.value || '');
    const rawYear = clean(document.getElementById('saYearV2')?.value || '');
    const caseNo = normalizeCaseNo(document.getElementById('saSerV2')?.value || '', rawYear);
    const year = yearFromCaseNo(caseNo, rawYear);
    if (!court || !caseNo) return null;
    const current = currentCaseIdentity();
    const pendingItemNo = clean(overrideItemNo || state()?.pendingItemNo || '').replace(/[^0-9]/g, '');
    const sameCase = current && current.court === court && current.caseNo === caseNo;
    const itemNo = pendingItemNo || (sameCase ? clean(current.itemNo) : '');
    const scope = window.__auctionItemScope;
    const canonical = scope?.fromSource?.({ court, caseNo, itemNo })?.key || `${court}:${caseNo}${itemNo ? `#${itemNo}` : ''}`;
    return { court, year, caseNo, itemNo, key: `${STORAGE_PREFIX}${canonical}` };
  }

  function currentCaseKey(identity = currentCaseIdentity()) {
    return identity?.key || '';
  }

  function currentCaseBidPlanKeys(identity) {
    const s = state();
    const report = s?.report || {};
    const raw = s?.raw || {};
    const basic = raw.basic || {};
    const itemNos = [
      identity?.itemNo,
      clean(raw.selectedItemNo || basic['물건번호'] || s?.selectedItemNo || '').replace(/[^0-9]/g, ''),
      clean(report.itemNo || report.raw?.selectedItemNo || '').replace(/[^0-9]/g, ''),
    ].filter(Boolean);
    const pairs = [
      [identity?.court, identity?.caseNo],
      [clean(raw.court || basic['법원']), clean(raw.caseNo || basic['사건번호'])],
      [clean(report.court || report.raw?.court), clean(report.case || report.caseNo)],
    ].filter(([court, caseNo]) => court && caseNo);
    const keys = [];
    pairs.forEach(([court, caseNo]) => {
      // 물건번호별 입찰표 키를 우선 지우고, 물건번호 없는 구 키도 함께 정리한다.
      keys.push(`${BID_PLAN_STORAGE_PREFIX}${court}:${caseNo}`);
      itemNos.forEach((itemNo) => keys.push(`${BID_PLAN_STORAGE_PREFIX}${court}:${caseNo}#${itemNo}`));
    });
    return Array.from(new Set(keys));
  }

  function resetCaseRuntimeState(s) {
    if (!s) return;
    s.manual = defaultManual();
    s.report = null;
    s.reportAt = '';
    s.analyzeError = '';
    s.analyzing = false;
    s.validationWarnings = [];
    s.documentMeta = null;
    s.__persistLastSavedKey = '';
    s.__persistLastSavedContent = '';
  }

  function clearTransientCaseData() {
    try {
      TRANSIENT_SESSION_KEYS.forEach((key) => sessionStorage.removeItem(key));
    } catch (_) {}
    TRANSIENT_CARD_IDS.forEach((id) => document.getElementById(id)?.remove());
  }

  function clearAnalysisDerivedData() {
    try {
      ANALYSIS_SESSION_KEYS.forEach((key) => sessionStorage.removeItem(key));
    } catch (_) {}
    ANALYSIS_CARD_IDS.forEach((id) => document.getElementById(id)?.remove());
  }

  function removeCurrentCaseStorage(identity) {
    const key = currentCaseKey(identity);
    if (!key) return;
    try {
      localStorage.removeItem(key);
      const scope = window.__auctionItemScope;
      const body = key.slice(STORAGE_PREFIX.length);
      (scope?.legacyKeys?.(body) || []).forEach((legacyKey) => localStorage.removeItem(`${STORAGE_PREFIX}${legacyKey}`));
      currentCaseBidPlanKeys(identity).forEach((bidKey) => localStorage.removeItem(bidKey));
    } catch (_) {}
  }

  function removeCurrentSpecDraft(identity) {
    const caseKey = currentCaseKey(identity);
    if (!caseKey) return;
    try {
      sessionStorage.removeItem(`${SPEC_DRAFT_STORAGE_PREFIX}${caseKey}`);
    } catch (_) {}
    window.__auctionSpecExtractor?.clearDraft?.(caseKey);
  }

  function syncActiveCaseSession(identity) {
    if (!identity?.key) return;
    try {
      const previous = sessionStorage.getItem(ACTIVE_CASE_SESSION_KEY) || '';
      if (previous && previous !== identity.key) clearTransientCaseData();
      sessionStorage.setItem(ACTIVE_CASE_SESSION_KEY, identity.key);
    } catch (_) {}
  }

  function safeManual(manual) {
    const src = manual || {};
    const tenants = Array.isArray(src.tenants) && src.tenants.length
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
        date: clean(src.malso?.date),
        type: clean(src.malso?.type) || '근저당권',
        holder: clean(src.malso?.holder),
        amount: clean(src.malso?.amount),
      },
      tenants,
      specials: Array.isArray(src.specials) ? src.specials.map((special) => ({
        type: clean(special?.type) || '유치권',
        holder: clean(special?.holder),
        date: clean(special?.date),
        amount: clean(special?.amount),
      })) : [],
      specReview: safeSpecReview(src.specReview),
      confirmations: {
        officialDocs: src?.confirmations?.officialDocs === true,
        tenants: src?.confirmations?.tenants === true,
        specials: src?.confirmations?.specials === true,
      },
    };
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
      })).filter((item) => Object.values(item).some(clean)) : [],
      specialRights: Array.isArray(src.specialRights) ? src.specialRights.map((item) => ({
        typeCandidate: clean(item?.typeCandidate),
        holder: clean(item?.holder),
        date: clean(item?.date),
        amount: clean(item?.amount),
        phrase: clean(item?.phrase),
        sourceId: clean(item?.sourceId),
        confirmedAt: clean(item?.confirmedAt),
      })).filter((item) => Object.values(item).some(clean)) : [],
      takeoverNotes: Array.isArray(src.takeoverNotes) ? src.takeoverNotes.map((item) => ({
        kind: clean(item?.kind),
        phrase: clean(item?.phrase),
        sourceId: clean(item?.sourceId),
        confirmedAt: clean(item?.confirmedAt),
      })).filter((item) => Object.values(item).some(clean)) : [],
    };
  }

  function loadSavedCase(key) {
    if (!key) return null;
    const scope = window.__auctionItemScope;
    const body = key.slice(STORAGE_PREFIX.length);
    const legacy = (scope?.legacyKeys?.(body) || []).map((legacyKey) => `${STORAGE_PREFIX}${legacyKey}`).filter((legacyKey) => legacyKey !== key);
    for (const candidate of [key, ...legacy]) {
      try {
        const raw = localStorage.getItem(candidate);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) continue;
        return parsed;
      } catch (_) {}
    }
    return null;
  }

  function applyCaseState(identity) {
    const s = state();
    const api = app();
    if (!s || !identity?.key) return;

    clearTransientCaseData();
    syncActiveCaseSession(identity);

    const saved = loadSavedCase(identity.key);
    s.__persistSwitchingCase = true;
    if (saved?.manual || saved?.report) {
      s.manual = saved?.manual ? safeManual(saved.manual) : defaultManual();
      s.report = saved?.report || null;
      s.validationWarnings = Array.isArray(saved?.validationWarnings) ? saved.validationWarnings.filter(clean) : [];
      s.analyzeError = '';
      s.analyzing = false;
    } else {
      resetCaseRuntimeState(s);
    }
    s.__caseDataKey = identity.key;
    s.__caseDataIsSample = false;
    s.__persistActiveCaseKey = identity.key;
    s.__persistRestoredKey = identity.key;
    s.__persistSwitchingCase = false;

    if (typeof api?.renderResults === 'function') {
      api.renderResults({ keepScroll: true });
    }
  }

  function resetCurrentCaseState() {
    const s = state();
    const api = app();
    const identity = currentCaseIdentity();
    if (!s || !identity?.key) return false;

    s.__persistSwitchingCase = true;
    removeCurrentCaseStorage(identity);
    removeCurrentSpecDraft(identity);
    resetCaseRuntimeState(s);
    clearAnalysisDerivedData();
    syncActiveCaseSession(identity);
    s.__caseDataKey = identity.key;
    s.__caseDataIsSample = false;
    s.__persistActiveCaseKey = identity.key;
    s.__persistRestoredKey = identity.key;
    s.__coreCaseResetActiveKey = identity.key;
    s.__persistSwitchingCase = false;

    if (typeof api?.renderResults === 'function') {
      api.renderResults({ keepScroll: true });
    }
    return true;
  }

  // 검색·일괄조회·물건 선택 등으로 조회를 시작할 때: 기존 사건(샘플 포함)의 입력값을
  // 먼저 완전히 비운다. 새 물건의 저장값은 실제 raw가 도착한 뒤 onRawReplaced에서 복원한다.
  function prepareForSearchCase(overrideItemNo = '') {
    const s = state();
    if (!s) return false;
    const nextIdentity = identityFromSearchForm(overrideItemNo);
    if (!nextIdentity?.key) return false;
    if (!s.__coreCaseResetActiveKey || s.__coreCaseResetActiveKey === nextIdentity.key) return false;

    s.__persistSwitchingCase = true;
    resetCaseRuntimeState(s);
    clearTransientCaseData();
    s.__caseDataKey = '';
    s.__caseDataIsSample = false;
    s.__persistActiveCaseKey = nextIdentity.key;
    s.__persistRestoredKey = '';
    s.__coreCaseResetActiveKey = nextIdentity.key;
    s.__persistSwitchingCase = false;
    return true;
  }

  // core.fetchCase가 새 raw를 state에 넣은 직후(렌더·저장 타이머 이전) 동기적으로 호출한다.
  // 새 물건(법원+사건번호+물건번호)의 키가 이전에 입력값이 귀속된 키와 다르면
  // 기존 권리·임차인·근저당·확인 완료·가정값을 완전히 초기화한 뒤, 새 물건의 저장값만 복원한다.
  function onRawReplaced() {
    const s = state();
    if (!s?.raw) return false;
    const identity = currentCaseIdentity();
    if (!identity?.key) return false;
    if (s.raw.sample) {
      syncActiveCaseSession(identity);
      s.__coreCaseResetActiveKey = identity.key;
      return false;
    }
    if (s.__caseDataKey === identity.key && !s.__caseDataIsSample) {
      // 같은 물건을 다시 조회한 경우에만 기존 입력값을 유지한다.
      s.__coreCaseResetActiveKey = identity.key;
      syncActiveCaseSession(identity);
      return false;
    }
    s.__coreCaseResetActiveKey = identity.key;
    applyCaseState(identity);
    return true;
  }

  // 문서 분석처럼 현재 화면에 새 물건(raw)을 직접 세팅한 직후 호출해,
  // 다음 syncCurrentCase 주기가 이를 '다른 사건으로 전환'으로 보고 초기화하지 않게 한다.
  function adoptCurrentCase() {
    const s = state();
    const identity = currentCaseIdentity();
    if (!s || !identity?.key) return false;
    syncActiveCaseSession(identity);
    s.__coreCaseResetActiveKey = identity.key;
    s.__persistActiveCaseKey = identity.key;
    s.__persistRestoredKey = '';
    s.__persistSwitchingCase = false;
    s.__caseDataKey = identity.key;
    s.__caseDataIsSample = false;
    return true;
  }

  function syncCurrentCase() {
    const s = state();
    if (!s?.raw) return false;
    // 체험용 샘플도 활성 키(active-case-key)를 현재 물건 번호 기준으로 맞춰 동기화 상태를 유지한다.
    if (s.raw.sample) {
      const identity = currentCaseIdentity();
      if (identity?.key) {
        try {
          const previous = sessionStorage.getItem(ACTIVE_CASE_SESSION_KEY) || '';
          if (previous && previous !== identity.key) clearTransientCaseData();
          sessionStorage.setItem(ACTIVE_CASE_SESSION_KEY, identity.key);
        } catch (_) {}
        s.__coreCaseResetActiveKey = identity.key;
        if (s.__caseDataKey !== identity.key) {
          s.__caseDataKey = identity.key;
          s.__caseDataIsSample = true;
        }
      }
      return false;
    }
    const identity = currentCaseIdentity();
    if (!identity?.key) return false;

    if (!s.__coreCaseResetActiveKey) {
      s.__coreCaseResetActiveKey = identity.key;
      if (s.__caseDataKey !== identity.key) {
        applyCaseState(identity);
        return true;
      }
      syncActiveCaseSession(identity);
      return false;
    }

    if (s.__coreCaseResetActiveKey === identity.key) {
      if (s.__caseDataKey === identity.key && !s.__caseDataIsSample) return false;
      applyCaseState(identity);
      return true;
    }
    s.__coreCaseResetActiveKey = identity.key;
    applyCaseState(identity);
    return true;
  }

  function renderCaseScopeNotice() {
    const identity = currentCaseIdentity();
    if (state()?.raw?.sample) {
      document.getElementById('v2CaseScopeNotice')?.remove();
      return;
    }
    const step2 = document.getElementById('step2InputCard');
    if (!step2 || !identity?.key) return;

    let notice = document.getElementById('v2CaseScopeNotice');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'v2CaseScopeNotice';
      notice.className = 'v2-cta-row';
      const title = step2.querySelector('h3');
      if (title?.parentNode && title.parentNode !== step2) title.parentNode.insertBefore(notice, title.nextSibling);
      else if (title?.nextSibling) step2.insertBefore(notice, title.nextSibling);
      else step2.prepend(notice);
    }
    if (notice.dataset.caseResetSignature === identity.key) return;
    notice.dataset.caseResetSignature = identity.key;
    notice.innerHTML = `
      <p class="v2-note" style="margin:0;flex:1 1 280px">입력값은 법원·연도·사건번호·물건번호 기준으로 자동 저장됩니다. 초기화하면 현재 물건의 Step 2·권리분석·입찰가만 지우고, 저장 후보·외부검증 메모·실거래가 결과는 유지합니다.</p>
      <button class="v2-danger-btn" type="button" data-action="reset-current-case">현재 사건 입력 초기화</button>
    `;
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('#btnFetchV2')) {
      const explicitItemNo = window.__auctionV2?.state?.itemPickerOpen
        ? clean(document.getElementById('v2ItemNoSelect')?.value || '')
        : '';
      prepareForSearchCase(explicitItemNo);
      return;
    }
    if (!event.target.closest('[data-action="reset-current-case"]')) return;
    event.preventDefault();
    event.stopPropagation();
    resetCurrentCaseState();
  }, true);

  setInterval(() => {
    syncCurrentCase();
    renderCaseScopeNotice();
  }, 250);

  window.__auctionCaseScope = {
    syncCurrentCase,
    adoptCurrentCase,
    onRawReplaced,
    resetCurrentCase: resetCurrentCaseState,
    prepareForSearchCase,
    currentCaseIdentity,
    currentCaseKey,
    clearAnalysisDerivedData,
  };
})();
