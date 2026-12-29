(() => {
  const CARD_ID = 'v2BulkRuntimeCard';
  const RESULT_ID = 'v2BulkResultCard';
  const STACK_KEY = 'auction-note:v2:date-candidate-stack';
  const SAVED_KEY = 'auction-note:v2:saved-candidates';
  const BULK_STATE_KEY = 'auction-note:v2:bulk-lookup-state';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = {
    rendered: false,
    courts: [],
    running: false,
    rows: [],
    message: '',
    inputText: '',
    selectedCourt: '',
    restored: false,
    propertyType: 'all',
    // 권리클린 필터는 오늘의 PICK 필터와 분리해 일괄조회 탭에서만 적용한다.
    cleanOnly: false,
    pendingItemKey: '',
  };

  function appState() {
    return window.__auctionV2?.state || null;
  }

  function activeTab() {
    return appState()?.activeTab || '';
  }

  function resultRoot() {
    return window.__auctionV2?.tabResultsRoot?.() || document.getElementById('v2TabResultsSection');
  }

  function compact(value) {
    return clean(value).replace(/\s+/g, '').replace(/[^0-9가-힣A-Za-z]/g, '');
  }

  function numberValue(value) {
    const digits = clean(value).replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  }

  function formatMoney(value) {
    const n = numberValue(value);
    return n ? `${n.toLocaleString('ko-KR')}원` : '';
  }

  // 0%는 실제 0%로 표시하고, 값이 없을 때만 '-'를 표시한다.
  function percent(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return '-';
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '-';
    return `${n.toFixed(1)}%`;
  }

  function discountRate(candidate) {
    const minBid = numberValue(candidate?.minBid);
    const appraisal = numberValue(candidate?.appraisal);
    return minBid && appraisal ? Math.max(0, 100 - (minBid / appraisal) * 100) : NaN;
  }

  function propertyTypes() {
    return window.__auctionPropertyTypes || null;
  }

  function pick() {
    return window.__auctionPick || null;
  }

  function rowCourt(row) {
    const basic = row?.raw?.basic || {};
    return clean(row?.court || basic['법원'] || row?.raw?.court || '');
  }

  function rowCaseNo(row) {
    const basic = row?.raw?.basic || {};
    const direct = clean(row?.raw?.caseNo || basic['사건번호']);
    if (direct) return direct;
    if (row?.year || row?.serial) return `${row?.year || ''}타경${row?.serial || ''}`;
    return clean(row?.input || row?.error || '사건번호 확인 필요');
  }

  function rowRawItems(row) {
    const items = row?.raw?.items;
    return Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
  }

  function rowSelectedItemNo(row) {
    const raw = row?.raw || {};
    const basic = raw.basic || {};
    return clean(row?.itemNo || raw.selectedItemNo || basic['물건번호']).replace(/[^0-9]/g, '');
  }

  function rowSelectedItem(row) {
    const itemNo = rowSelectedItemNo(row);
    if (!itemNo) return null;
    const items = rowRawItems(row);
    const found = items.find((item) => clean(item.itemNo) === itemNo);
    if (found) return found;
    const selected = row?.raw?.selectedItem;
    if (selected && clean(selected.itemNo) === itemNo) return selected;
    return null;
  }

  // 다물건 사건에서 물건번호를 아직 고르지 않은 상태인지 판별한다.
  function rowNeedsItemSelection(row) {
    if (!row?.ok) return false;
    const raw = row.raw || {};
    const itemNo = rowSelectedItemNo(row);
    if (itemNo) return false;
    return Boolean(raw.itemSelectionRequired || Number(raw.itemCount) > 1 || rowRawItems(row).length > 1);
  }

  // 목록·카드·저장 후보가 모두 같은 표시값을 쓰도록 행 하나를 해석한다.
  function rowDisplay(row) {
    if (!row?.ok) {
      return {
        ok: false, needsItem: false, itemNo: '', usage: '', address: row?.error || '', minBid: '', appraisal: '',
        saleDate: '', failCount: '', discount: '-', caseNo: rowCaseNo(row), court: rowCourt(row), itemCount: 0, loading: false,
      };
    }
    const raw = row.raw || {};
    const basic = raw.basic || {};
    const item = rowSelectedItem(row);
    const needsItem = rowNeedsItemSelection(row);
    const itemCount = Number(raw.itemCount || rowRawItems(row).length || 0);
    if (needsItem) {
      return {
        ok: true,
        needsItem: true,
        itemNo: '',
        itemCount,
        usage: '물건번호 선택 필요',
        address: `다물건 사건 · 물건 ${itemCount}개 — 물건번호를 선택해야 저장·조회할 수 있습니다.`,
        minBid: '-',
        appraisal: '-',
        saleDate: '-',
        failCount: '-',
        discount: '-',
        caseNo: rowCaseNo(row),
        court: rowCourt(row),
        loading: state.pendingItemKey === rowKey(row),
      };
    }
    const minBidText = clean(basic['최저매각가격'] || basic['최저가']) || formatMoney(item?.minPrice);
    const appraisalText = clean(basic['감정평가액'] || basic['감정가']) || formatMoney(item?.appraisalAmount);
    const candidate = { minBid: minBidText, appraisal: appraisalText };
    return {
      ok: true,
      needsItem: false,
      itemNo: rowSelectedItemNo(row) || clean(item?.itemNo),
      itemCount,
      usage: clean(basic['물건종별'] || item?.usage) || '-',
      address: clean(basic['소재지'] || basic['주소'] || item?.address) || '-',
      minBid: minBidText || '-',
      appraisal: appraisalText || '-',
      saleDate: clean(basic['매각기일'] || item?.saleDate) || '-',
      failCount: clean(basic['유찰횟수']) || (item && item.failCount !== undefined ? `${item.failCount}회` : '') || '-',
      discount: percent(discountRate(candidate)),
      caseNo: rowCaseNo(row),
      court: rowCourt(row),
      loading: state.pendingItemKey === rowKey(row),
    };
  }

  function rowKey(row) {
    return `${compact(row?.court || '')}|${compact(rowCaseNo(row))}|${row?.year || ''}|${row?.serial || ''}`;
  }

  function rowCleanInfo(row) {
    const display = rowDisplay(row);
    if (row?.ok && display.needsItem) {
      return { status: 'unknown', clean: false, label: '물건번호 선택 필요', reason: '다물건 사건은 물건번호를 선택한 뒤 권리클린 여부를 확인할 수 있습니다.' };
    }
    return pick()?.classifyCase?.(rowCaseNo(row), rowCourt(row), display.itemNo || '') || { status: 'unknown', clean: false, label: '분석 전', reason: '권리분석 결과가 없는 사건입니다.' };
  }

  function rowRoiInfo(row) {
    const display = rowDisplay(row);
    if (row?.ok && display.needsItem) return { available: false, unavailableReason: '물건번호 선택 필요' };
    return pick()?.roiForCase?.(rowCaseNo(row), rowCourt(row), display.itemNo || '') || { available: false };
  }

  function cleanBadgeHtml(info) {
    return pick()?.cleanBadgeHtml?.(info) || `<span class="v2-clean-badge unknown">${esc(info?.label || '분석 전')}</span>`;
  }

  function roiCellHtml(roi) {
    return pick()?.roiInlineHtml?.(roi) || '<span class="v2-roi-inline unavailable"><b>시세 입력 필요</b></span>';
  }

  function loadJsonList(storage, key) {
    try {
      const parsed = JSON.parse(storage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveJsonList(storage, key, items, limit) {
    try {
      storage.setItem(key, JSON.stringify(items.slice(0, limit)));
    } catch (_) {}
  }

  function loadBulkState() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(BULK_STATE_KEY) || '{}');
      if (!parsed || typeof parsed !== 'object') return;
      state.inputText = String(parsed.inputText || '').slice(0, 3000);
      state.selectedCourt = clean(parsed.selectedCourt);
      state.rows = Array.isArray(parsed.rows) ? parsed.rows.slice(0, 10) : [];
      state.message = clean(parsed.message);
      state.propertyType = propertyTypes()?.normalize(clean(parsed.propertyType)) || 'all';
      // 구버전 상태에는 cleanOnly가 없으므로 항상 false로 시작한다(오늘의 PICK 필터와 분리).
      state.cleanOnly = Boolean(parsed.cleanOnly);
      state.restored = Boolean(state.inputText || state.rows.length);
    } catch (_) {}
  }

  function persistBulkState() {
    try {
      sessionStorage.setItem(BULK_STATE_KEY, JSON.stringify({
        inputText: state.inputText,
        selectedCourt: state.selectedCourt,
        rows: state.rows.slice(0, 10),
        message: state.message,
        propertyType: state.propertyType,
        cleanOnly: state.cleanOnly,
        savedAt: new Date().toISOString(),
      }));
    } catch (_) {}
  }

  function clearBulkState() {
    try {
      sessionStorage.removeItem(BULK_STATE_KEY);
    } catch (_) {}
  }

  // 같은 사건이라도 물건번호가 다르면 다른 후보다. 물건번호가 없으면 사건번호까지만 키로 쓴다.
  function candidateKey(candidate) {
    const base = compact(candidate?.caseNo || 'unknown');
    const seq = clean(candidate?.itemNo).replace(/[^0-9]/g, '');
    return seq ? `${base}#${seq}` : base;
  }

  function findBulkPanel() {
    const panels = Array.from(document.querySelectorAll('.v2-panel'));
    return panels.find((panel) => panel.classList.contains('active') && panel.textContent.includes('여러 사건'))
      || panels.find((panel) => panel.textContent.includes('여러 사건'))
      || null;
  }

  async function loadCourts() {
    if (state.courts.length) return state.courts;
    const fallback = ['서울중앙지방법원', '서울동부지방법원', '서울서부지방법원', '서울남부지방법원', '서울북부지방법원', '수원지방법원', '인천지방법원', '대전지방법원', '천안지원', '청주지방법원', '부산지방법원', '대구지방법원', '광주지방법원', '전주지방법원', '제주지방법원'];
    try {
      const http = window.__auctionHttp;
      const data = http?.fetchCourts
        ? await http.fetchCourts()
        : await (await fetch('/api/courts', { headers: { Accept: 'application/json' } })).json();
      const courts = Array.isArray(data.courts) ? data.courts.map((item) => clean(item.name || item)).filter(Boolean) : [];
      state.courts = courts.length ? courts : fallback;
    } catch (_) {
      state.courts = fallback;
    }
    if (!state.selectedCourt) state.selectedCourt = state.courts.includes('서울중앙지방법원') ? '서울중앙지방법원' : state.courts[0] || '';
    return state.courts;
  }

  function parseLine(line, defaultCourt) {
    const text = clean(line);
    if (!text) return null;
    const match = text.match(/(\d{4})\s*타경\s*(\d+)/) || text.match(/(\d{4})\D+(\d{1,10})$/);
    if (!match) return { raw: text, error: '사건번호 형식을 확인하세요.' };
    const year = match[1];
    const serial = match[2];
    const prefix = clean(text.slice(0, match.index));
    return {
      raw: text,
      court: prefix || defaultCourt,
      year,
      serial,
      key: `${prefix || defaultCourt}-${year}-${serial}`,
    };
  }

  function readFormState() {
    state.selectedCourt = clean(document.getElementById('v2BulkCourt')?.value) || state.selectedCourt || '서울중앙지방법원';
    state.inputText = String(document.getElementById('v2BulkCases')?.value || state.inputText || '').slice(0, 3000);
  }

  function parseInput() {
    readFormState();
    const defaultCourt = state.selectedCourt || '서울중앙지방법원';
    const lines = state.inputText.split(/\n+/).map(clean).filter(Boolean);
    const parsed = lines.map((line) => parseLine(line, defaultCourt)).filter(Boolean);
    const seen = new Set();
    return parsed.filter((item) => {
      if (item.error) return true;
      const key = item.key;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 10);
  }

  function courtOptions() {
    const courts = state.courts.length ? state.courts : ['서울중앙지방법원', '천안지원'];
    const selected = state.selectedCourt || '서울중앙지방법원';
    return courts.map((court) => `<option value="${esc(court)}" ${court === selected ? 'selected' : ''}>${esc(court)}</option>`).join('');
  }

  function candidateFromRow(row) {
    const display = rowDisplay(row);
    const candidate = {
      caseNo: display.caseNo,
      itemNo: display.itemNo || '',
      itemCount: display.itemCount || 0,
      itemSelectionRequired: Boolean(row?.ok && display.needsItem),
      saleDate: display.saleDate === '-' ? '' : display.saleDate,
      usage: display.usage === '-' ? '' : display.usage,
      minBid: display.minBid === '-' ? '' : display.minBid,
      appraisal: display.appraisal === '-' ? '' : display.appraisal,
      discount: display.discount === '-' ? '' : display.discount,
      failCount: display.failCount === '-' ? '' : display.failCount,
      address: display.address === '-' ? '' : display.address,
      reason: '일괄조회 성공 건',
      court: display.court,
      source: '여러 사건 일괄조회',
    };
    if (!candidate.discount && candidate.minBid && candidate.appraisal) candidate.discount = percent(discountRate(candidate));
    return candidate;
  }

  function saveTempCandidate(row) {
    const candidate = candidateFromRow(row);
    if (candidate.itemSelectionRequired || !candidate.itemNo) return { ok: false, reason: '다물건 사건은 물건번호를 선택한 뒤 저장할 수 있습니다.' };
    const key = candidateKey(candidate);
    if (!key || key === 'unknown') return { ok: false, reason: '사건번호를 확인할 수 없어 저장하지 못했습니다.' };
    const stack = loadJsonList(sessionStorage, STACK_KEY).filter((item) => candidateKey(item) !== key);
    saveJsonList(sessionStorage, STACK_KEY, [{ ...candidate, addedAt: new Date().toISOString() }, ...stack], 20);
    return { ok: true };
  }

  function savePermanentCandidate(row) {
    const candidate = candidateFromRow(row);
    if (candidate.itemSelectionRequired || !candidate.itemNo) return { ok: false, reason: '다물건 사건은 물건번호를 선택한 뒤 저장할 수 있습니다.' };
    const key = candidateKey(candidate);
    if (!key || key === 'unknown') return { ok: false, reason: '사건번호를 확인할 수 없어 저장하지 못했습니다.' };
    const saved = loadJsonList(localStorage, SAVED_KEY).filter((item) => candidateKey(item) !== key);
    saveJsonList(localStorage, SAVED_KEY, [{ ...candidate, savedAt: new Date().toISOString() }, ...saved], 50);
    return { ok: true };
  }

  function findRowByIndex(index) {
    const row = state.rows[Number(index)];
    return row?.ok ? row : null;
  }

  // visibleRows는 일괄조회 자체 필터(물건종류·권리클린)만 사용한다.
  // 오늘의 PICK의 권리클린 전역 필터를 그대로 쓰면 성공 행이 통째로 숨고 실패 행만 남는다.
  function visibleRowsFor(rows, options = {}) {
    const propertyType = propertyTypes()?.normalize(options.propertyType ?? state.propertyType) || 'all';
    const cleanOnly = Boolean(options.cleanOnly ?? state.cleanOnly);
    return rows.map((row, index) => ({ row, index })).filter(({ row }) => {
      if (!row.ok) return true;
      if (propertyType !== 'all' && propertyTypes() && !propertyTypes().matches(row, propertyType)) return false;
      if (cleanOnly && !rowCleanInfo(row).clean) return false;
      return true;
    });
  }

  function visibleRows() {
    return visibleRowsFor(state.rows, { propertyType: state.propertyType, cleanOnly: state.cleanOnly });
  }

  function cleanToggleHtml() {
    const on = Boolean(state.cleanOnly);
    return `<button type="button" class="v2-clean-toggle ${on ? 'active' : ''}" data-bulk-clean-only aria-pressed="${on ? 'true' : 'false'}"><span class="v2-clean-switch" aria-hidden="true"></span><span>권리클린만 보기</span></button>`;
  }

  function itemOptionLabel(item) {
    const where = clean(item.buildingDetail) || clean(item.address) || '소재지 확인 필요';
    const shortWhere = where.length > 26 ? `${where.slice(0, 26)}…` : where;
    const parts = [
      `${item.itemNo}번`,
      item.usage || '용도 미확인',
      shortWhere,
      item.minPrice ? `최저 ${Number(item.minPrice).toLocaleString('ko-KR')}원` : '최저가 미확인',
      item.saleDate ? `매각 ${item.saleDate}` : '매각기일 없음',
      `유찰 ${Number(item.failCount || 0)}회${item.officialFailCount ? '' : '·확인 전'}`,
    ];
    return parts.join(' · ');
  }

  function itemSelectHtml(row, index) {
    const items = rowRawItems(row);
    const selected = rowSelectedItemNo(row);
    const loading = state.pendingItemKey === rowKey(row);
    return `
      <label class="v2-field v2-bulk-item-field">
        <span>물건번호 선택 (${items.length}개) — 선택하면 공식 상세로 다시 조회합니다</span>
        <select data-bulk-item-select data-index="${index}" ${loading ? 'disabled' : ''}>
          <option value="">물건번호를 선택하세요</option>
          ${items.map((item) => `<option value="${esc(item.itemNo)}" ${String(item.itemNo) === selected ? 'selected' : ''}>${esc(itemOptionLabel(item))}</option>`).join('')}
        </select>
      </label>
      ${loading ? '<p class="v2-note">선택한 물건번호의 공식 상세를 조회하고 있습니다…</p>' : ''}
    `;
  }

  function rowActionsHtml(row, index, display) {
    if (!row.ok) return '';
    const disabled = display.needsItem || display.loading;
    return `
      <div class="v2-mobile-actions v2-bulk-actions">
        <button type="button" class="v2-small-btn" data-bulk-action="open" data-index="${index}" data-court="${esc(row.court)}" data-year="${esc(row.year)}" data-serial="${esc(row.serial)}" data-item-no="${esc(display.itemNo || '')}" ${display.loading ? 'disabled' : ''}>단건조회</button>
        <button type="button" class="v2-small-btn" data-bulk-action="temp" data-index="${index}" ${disabled ? 'disabled' : ''}>임시비교</button>
        <button type="button" class="v2-small-btn" data-bulk-action="save" data-index="${index}" ${disabled ? 'disabled' : ''}>저장후보</button>
      </div>
      ${display.needsItem ? '<p class="v2-note v2-bulk-need-item">물건번호 선택 필요 — 물건번호를 고른 뒤 저장·단건조회할 수 있습니다.</p>' : ''}
    `;
  }

  function renderMobileRows(rows) {
    return `
      <div class="v2-mobile-card-list" id="v2BulkMobileCards">
        ${rows.map(({ row, index }) => {
          const display = rowDisplay(row);
          const cls = rowCleanInfo(row);
          const roi = rowRoiInfo(row);
          return `
            <article class="v2-mobile-item-card" data-bulk-row="${esc(display.caseNo)}" data-bulk-item="${esc(display.itemNo)}">
              <div class="v2-mobile-item-head">
                <div>
                  <span class="v2-pill ${row.ok ? 'no' : 'yes'}">${row.ok ? '성공' : '실패'}</span>
                  ${row.ok ? (display.needsItem ? '<span class="v2-pill unknown" data-bulk-needs-item>물건번호 선택 필요</span>' : cleanBadgeHtml(cls)) : ''}
                  <h4>${esc(display.caseNo || row.raw || '사건번호 확인 필요')}${display.itemNo ? ` · 물건 ${esc(display.itemNo)}번` : ''}</h4>
                </div>
                <strong>${esc(display.court || '-')}</strong>
              </div>
              <div class="v2-mobile-item-grid">
                <span><small>물건종별</small><b>${esc(display.usage || '-')}</b></span>
                <span><small>매각기일</small><b>${esc(display.saleDate || '-')}</b></span>
                <span><small>최저가</small><b>${esc(display.minBid || '-')}</b></span>
                <span><small>감정가</small><b>${esc(display.appraisal || '-')}</b></span>
                <span><small>유찰</small><b>${esc(display.failCount || '-')}</b></span>
                <span><small>할인율</small><b>${esc(display.discount || '-')}</b></span>
                <span><small>소재지</small><b>${esc(display.address || row.error || '-')}</b></span>
                ${row.ok && !display.needsItem ? `<span><small>권리클린</small><b>${esc(cls.label)}</b></span><span><small>예상 수익률</small><b>${roiCellHtml(roi)}</b></span>` : ''}
              </div>
              ${row.ok && display.needsItem ? itemSelectHtml(row, index) : ''}
              ${row.ok && !display.needsItem ? `<p class="v2-note v2-pick-reason-mini">${esc(cls.reason || '')}</p>` : ''}
              ${rowActionsHtml(row, index, display)}
              ${display.needsItem ? `<div class="v2-mobile-actions"><button type="button" class="v2-small-btn" data-bulk-action="open" data-index="${index}" data-court="${esc(row.court)}" data-year="${esc(row.year)}" data-serial="${esc(row.serial)}" data-item-no="">다물건 사건으로 열기</button></div>` : ''}
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderRows(rows) {
    if (!state.rows.length) return '<p class="v2-note">아직 일괄조회 결과가 없습니다.</p>';
    const okTotal = state.rows.filter((row) => row.ok).length;
    const okVisible = rows.filter(({ row }) => row.ok).length;
    const filterNote = (state.cleanOnly || state.propertyType !== 'all') && okTotal > okVisible
      ? `<p class="v2-note" data-bulk-filter-note>일괄조회 자체 필터 적용 중: 성공 ${okTotal}건 중 ${okVisible}건 표시 (실패 행은 항상 표시)</p>`
      : '';
    if (!rows.length) return `${filterNote}<p class="v2-note">선택한 물건종류·권리클린 조건에 해당하는 일괄조회 성공 건이 없습니다.</p>`;
    return `
      ${filterNote}
      ${renderMobileRows(rows)}
      <div class="v2-detail-table-wrap v2-bulk-table-wrap">
        <table class="v2-detail-table">
          <thead><tr><th>상태</th><th>법원</th><th>사건번호</th><th>물건종별</th><th>소재지</th><th>최저가</th><th>매각기일</th><th>유찰</th><th>권리클린</th><th>예상 수익률</th><th>관리</th></tr></thead>
          <tbody>
            ${rows.map(({ row, index }) => {
              const display = rowDisplay(row);
              const cls = rowCleanInfo(row);
              const roi = rowRoiInfo(row);
              return `
                <tr data-bulk-row="${esc(display.caseNo)}" data-bulk-item="${esc(display.itemNo)}">
                  <td><span class="v2-pill ${row.ok ? 'no' : 'yes'}">${row.ok ? '성공' : '실패'}</span>${row.ok && display.needsItem ? '<br><span class="v2-pill unknown" data-bulk-needs-item>물건번호 선택 필요</span>' : ''}</td>
                  <td>${esc(display.court || '-')}</td>
                  <td>${esc(display.caseNo)}${display.itemNo ? `<br><small>물건 ${esc(display.itemNo)}번</small>` : ''}</td>
                  <td>${esc(display.usage || '-')}</td>
                  <td>${esc(display.address || '-')}</td>
                  <td>${esc(display.minBid || '-')}${display.ok && !display.needsItem ? `<br><small>할인율 ${esc(display.discount || '-')}</small>` : ''}</td>
                  <td>${esc(display.saleDate || '-')}</td>
                  <td>${esc(display.failCount || '-')}</td>
                  <td>${row.ok ? (display.needsItem ? '-' : `${cleanBadgeHtml(cls)}<br><small>${esc(cls.reason || '')}</small>`) : '-'}</td>
                  <td>${row.ok && !display.needsItem ? roiCellHtml(roi) : '-'}</td>
                  <td>${row.ok ? `${display.needsItem ? itemSelectHtml(row, index) : ''}${rowActionsHtml(row, index, display)}` : '-'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderResults() {
    const okCount = state.rows.filter((row) => row.ok).length;
    const failCount = state.rows.filter((row) => !row.ok).length;
    const successfulRows = state.rows.filter((row) => row.ok);
    const displayRows = visibleRows();
    return `
      <section class="v2-result-card" id="${RESULT_ID}">
        <span class="v2-badge">일괄조회 결과</span>
        <h3>여러 사건 조회 결과</h3>
        <p class="v2-note">성공한 사건은 단건조회로 열거나 임시 비교 목록·저장 후보로 보낼 수 있습니다. 다물건 사건은 물건번호를 선택한 뒤 저장합니다.</p>
        <div class="v2-grid compact">
          <div class="v2-info"><div class="k">성공</div><div class="v">${okCount}건</div></div>
          <div class="v2-info"><div class="k">실패</div><div class="v">${failCount}건</div></div>
          <div class="v2-info"><div class="k">상태</div><div class="v">${esc(state.running ? '조회 중' : '대기')}</div></div>
          <div class="v2-info"><div class="k">보존</div><div class="v">세션 저장</div></div>
        </div>
        ${successfulRows.length ? propertyTypes()?.render(successfulRows, state.propertyType, 'data-bulk-property-type') || '' : ''}
        ${successfulRows.length ? `<div class="v2-pick-filter-row">${cleanToggleHtml()}</div>` : ''}
        ${renderRows(displayRows)}
      </section>
    `;
  }

  function renderCard() {
    return `
      <div class="v2-card" id="${CARD_ID}">
        <span class="v2-badge">일괄조회</span>
        <h3>여러 사건 일괄조회</h3>
        <p class="v2-note">한 줄에 하나씩 사건번호를 넣어 기본정보를 순차 조회합니다. 입력값과 결과는 현재 브라우저 세션에 보존됩니다.</p>
        <div class="v2-input-grid">
          <label class="v2-field"><span>기본 법원</span><select id="v2BulkCourt">${courtOptions()}</select></label>
          <label class="v2-field wide" style="grid-column:1/-1"><span>사건번호 목록</span><textarea id="v2BulkCases" rows="7" placeholder="예: 2024타경110754&#10;예: 천안지원 2024타경12345" style="width:100%; border:1px solid var(--line-2); border-radius:12px; padding:12px; font:inherit; resize:vertical;">${esc(state.inputText)}</textarea></label>
        </div>
        <div class="v2-cta-row">
          <button type="button" class="v2-btn" id="v2BulkRunBtn" ${state.running ? 'disabled' : ''}>${state.running ? '조회 중...' : '일괄조회 실행'}</button>
          <button type="button" class="v2-secondary-btn" id="v2BulkClearBtn" ${state.running ? 'disabled' : ''}>결과 초기화</button>
          <span class="v2-note">형식: 2024타경110754 또는 천안지원 2024타경12345</span>
        </div>
        ${state.restored ? '<p class="v2-note">이전 일괄조회 입력/결과를 복원했습니다.</p>' : ''}
        ${state.message ? `<div class="v2-form-message show warn">${esc(state.message)}</div>` : ''}
      </div>
    `;
  }

  let lastResultsHtml = '';

  function syncFormState() {
    const input = document.getElementById('v2BulkCases');
    const court = document.getElementById('v2BulkCourt');
    if (input) state.inputText = String(input.value || '').slice(0, 3000);
    if (court) state.selectedCourt = clean(court.value);
  }

  // 입력창이 포커스된 상태에서는 절대 패널 DOM을 교체하지 않는다. 내용이 실제로 바뀐 경우에만 렌더한다.
  function upsert() {
    if (activeTab() !== 'bulk') return;
    const panel = findBulkPanel();
    if (!panel) return;
    syncFormState();
    const active = document.activeElement;
    const editing = Boolean(active && panel.contains(active) && (active.id === 'v2BulkCases' || active.id === 'v2BulkCourt'));
    const cardSig = [state.running, state.message, state.restored, state.selectedCourt, state.inputText, state.courts.length].join('|');
    const hasCard = Boolean(panel.querySelector('#v2BulkCases'));
    let changed = false;
    if (!hasCard || (!editing && panel.dataset.bulkCardSignature !== cardSig)) {
      panel.innerHTML = renderCard();
      panel.dataset.bulkCardSignature = cardSig;
      changed = true;
    }
    const root = resultRoot();
    if (root) {
      const resultsHtml = renderResults();
      const rootHasResult = Boolean(root.querySelector(`#${RESULT_ID}`));
      if (!rootHasResult || resultsHtml !== lastResultsHtml) {
        lastResultsHtml = resultsHtml;
        root.innerHTML = renderResults();
        changed = true;
      }
    }
    if (changed) bindEvents();
    state.rendered = true;
  }

  async function runBulk() {
    if (state.running) return;
    const items = parseInput();
    if (!items.length) {
      state.message = '조회할 사건번호를 한 줄 이상 입력하세요.';
      persistBulkState();
      upsert();
      return;
    }
    state.running = true;
    state.message = '';
    state.rows = [];
    state.propertyType = 'all';
    state.cleanOnly = false;
    persistBulkState();
    upsert();

    for (const item of items) {
      if (item.error) {
        state.rows.push({ ok: false, court: item.court || '-', year: '', serial: '', input: item.raw || '', error: item.error });
        persistBulkState();
        upsert();
        continue;
      }
      try {
        const res = await fetch('/api/fetch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jiwonNm: item.court, saYear: item.year, saSer: item.serial }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || '조회 실패');
        state.rows.push({ ok: true, court: item.court, year: item.year, serial: item.serial, itemNo: '', raw: data.raw, elapsed: data.elapsed || '' });
      } catch (error) {
        state.rows.push({ ok: false, court: item.court, year: item.year, serial: item.serial, input: item.raw || '', error: clean(error.message || String(error)) });
      }
      persistBulkState();
      upsert();
    }

    state.running = false;
    state.restored = false;
    persistBulkState();
    upsert();
  }

  // 다물건 사건에서 물건번호를 고르면 그 물건번호로 다시 조회해 공식 상세(유찰횟수·감정가·최저가)를 채운다.
  async function selectRowItem(index, itemNo) {
    const row = state.rows[Number(index)];
    if (!row?.ok) return;
    const seq = clean(itemNo).replace(/[^0-9]/g, '');
    if (!seq) return;
    const key = rowKey(row);
    state.pendingItemKey = key;
    state.message = `${rowCaseNo(row)} 물건번호 ${seq}번을 조회하고 있습니다...`;
    persistBulkState();
    upsert();
    try {
      const res = await fetch('/api/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jiwonNm: row.court, saYear: row.year, saSer: row.serial, itemNo: seq }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || '물건 조회 실패');
      const next = { ...row, itemNo: seq, raw: data.raw, elapsed: data.elapsed || row.elapsed || '' };
      const at = state.rows.indexOf(row);
      if (at >= 0) state.rows[at] = next;
      state.message = `${rowCaseNo(row)} 물건번호 ${seq}번을 선택했습니다.`;
    } catch (error) {
      state.message = `물건번호 ${seq}번 조회 실패: ${clean(error.message || String(error))}`;
    } finally {
      if (state.pendingItemKey === key) state.pendingItemKey = '';
      persistBulkState();
      upsert();
    }
  }

  function openSingle(button) {
    const court = clean(button.dataset.court || '');
    const year = clean(button.dataset.year || '');
    const serial = clean(button.dataset.serial || '');
    const itemNo = clean(button.dataset.itemNo || '');
    const message = itemNo
      ? `일괄조회 사건(물건번호 ${itemNo}번)을 물건 검색 탭으로 옮겼습니다. 물건 기본정보 조회를 눌러 확인하세요.`
      : '일괄조회 사건을 물건 검색 탭으로 옮겼습니다. 다물건이면 조회 후 물건번호를 선택하세요.';
    if (window.__auctionV2?.fillSearchForm) {
      window.__auctionV2.fillSearchForm({ court, year, serial, itemNo, message });
      return;
    }
    document.querySelector('[data-tab="search"]')?.click?.();
    setTimeout(() => {
      const courtEl = document.getElementById('jiwonNmV2');
      const yearEl = document.getElementById('saYearV2');
      const serialEl = document.getElementById('saSerV2');
      if (courtEl && court) courtEl.value = court;
      if (yearEl) yearEl.value = year;
      if (serialEl) {
        serialEl.value = serial;
        serialEl.focus();
      }
    }, 80);
  }

  function handleCandidateAction(button) {
    const row = findRowByIndex(button.dataset.index);
    if (!row) return;
    const result = button.dataset.bulkAction === 'temp' ? saveTempCandidate(row) : savePermanentCandidate(row);
    if (button.dataset.bulkAction === 'temp') {
      state.message = result.ok ? '임시 비교 목록에 추가했습니다.' : result.reason;
    }
    if (button.dataset.bulkAction === 'save') {
      state.message = result.ok ? '저장 후보에 추가했습니다.' : result.reason;
    }
    persistBulkState();
    upsert();
  }

  function syncFormPersistence() {
    readFormState();
    state.message = '';
    state.restored = false;
    persistBulkState();
  }

  function bindEvents() {
    const run = document.getElementById('v2BulkRunBtn');
    const clear = document.getElementById('v2BulkClearBtn');
    const input = document.getElementById('v2BulkCases');
    const court = document.getElementById('v2BulkCourt');
    if (run && !run.dataset.bound) {
      run.dataset.bound = '1';
      run.addEventListener('click', runBulk);
    }
    if (clear && !clear.dataset.bound) {
      clear.dataset.bound = '1';
      clear.addEventListener('click', () => {
        // upsert()가 DOM textarea 값을 state로 다시 읽어오므로 DOM도 함께 비운다.
        const inputEl = document.getElementById('v2BulkCases');
        if (inputEl) inputEl.value = '';
        state.rows = [];
        state.message = '';
        state.inputText = '';
        state.restored = false;
        state.propertyType = 'all';
        state.cleanOnly = false;
        clearBulkState();
        upsert();
      });
    }
    if (input && !input.dataset.bound) {
      input.dataset.bound = '1';
      input.addEventListener('input', syncFormPersistence);
    }
    if (court && !court.dataset.bound) {
      court.dataset.bound = '1';
      court.addEventListener('change', syncFormPersistence);
    }
    document.querySelectorAll('[data-bulk-action]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        if (button.disabled) return;
        if (button.dataset.bulkAction === 'open') openSingle(button);
        if (button.dataset.bulkAction === 'temp' || button.dataset.bulkAction === 'save') handleCandidateAction(button);
      });
    });
    document.querySelectorAll('[data-bulk-item-select]').forEach((select) => {
      if (select.dataset.bound) return;
      select.dataset.bound = '1';
      select.addEventListener('change', () => {
        if (!select.value) return;
        selectRowItem(select.dataset.index, select.value);
      });
    });
    document.querySelectorAll('[data-bulk-property-type]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        state.propertyType = button.dataset.bulkPropertyType || 'all';
        persistBulkState();
        upsert();
      });
    });
    document.querySelectorAll('[data-bulk-clean-only]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        state.cleanOnly = !state.cleanOnly;
        persistBulkState();
        upsert();
      });
    });
  }

  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('.v2-tab')) return;
    window.setTimeout(upsert, 0);
    window.setTimeout(upsert, 120);
    window.setTimeout(upsert, 320);
  }, true);

  async function boot() {
    loadBulkState();
    await loadCourts();
    upsert();
    window.setTimeout(upsert, 250);
  }

  window.__auctionBulk = {
    parseLine,
    rowDisplay,
    rowNeedsItemSelection,
    candidateFromRow,
    candidateKey,
    visibleRowsFor,
    saveTempCandidate,
    savePermanentCandidate,
  };

  document.addEventListener('DOMContentLoaded', boot);
})();
