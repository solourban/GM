(() => {
  const DEFAULT_COURT = '서울중앙';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function todayInput() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function addDaysInput(days) {
    const d = new Date();
    d.setDate(d.getDate() + Number(days || 0));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function normalizeCourt(value) {
    return clean(value).replace(/\s+/g, '').replace(/지방법원|법원|지원/g, '');
  }

  function sameCourt(left, right) {
    return normalizeCourt(left) === normalizeCourt(right);
  }

  const state = {
    mounted: false,
    loading: false,
    message: '',
    messageType: 'info',
    items: [],
    meta: null,
    empty: false,
    emptyReason: '',
    handoff: null,
    selectedCandidate: null,
    sortMode: 'score',
    propertyType: 'all',
    form: {
      court: DEFAULT_COURT,
      start: todayInput(),
      end: addDaysInput(7),
      usage: 'all',
    },
  };

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function compactDate(value) {
    return clean(value).replace(/[^0-9]/g, '');
  }

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
    const digits = clean(value).replace(/[^0-9]/g, '');
    return digits ? Math.max(0, Number(digits)) : 0;
  }

  function displayDate(value) {
    const digits = compactDate(value);
    if (/^\d{8}$/.test(digits)) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
    return clean(value);
  }

  function formatWon(value) {
    const n = Number(value || 0);
    return Number.isFinite(n) && n > 0 ? `${n.toLocaleString('ko-KR')}원` : '-';
  }

  // 0%는 실제 0%로 표시하고, 값이 없거나 계산할 수 없을 때만 '-'를 표시한다.
  function percent(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return '-';
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '-';
    return `${n.toFixed(1)}%`;
  }

  function parseCaseNo(value) {
    const raw = clean(value).replace(/\s+/g, '');
    const match = raw.match(/(20\d{2})\s*타경\s*(\d{1,10})/);
    if (!match) return null;
    return { year: match[1], serial: match[2] };
  }

  function sameCase(left, right) {
    return clean(left).replace(/\s+/g, '') === clean(right).replace(/\s+/g, '');
  }

  function isHousing(item) {
    return /주거|아파트|다세대|단독|연립|다가구|주택/i.test(clean(item?.usage));
  }

  function propertyTypes() {
    return window.__auctionPropertyTypes || null;
  }

  function resultRoot() {
    return window.__auctionV2?.tabResultsRoot?.() || document.getElementById('v2TabResultsSection');
  }

  function candidateMinBidRate(item) {
    const minBid = numberValue(item?.minBid);
    const appraisal = numberValue(item?.appraisal);
    return minBid && appraisal ? (minBid / appraisal) * 100 : NaN;
  }

  // 감정가 대비 최저가 비율이 70%면 할인율은 30%다.
  function candidateDiscountRate(item) {
    const rate = candidateMinBidRate(item);
    return Number.isFinite(rate) ? Math.max(0, 100 - rate) : NaN;
  }

  function totalMatchedCount() {
    const matched = Number(state.meta?.matchedCount || 0);
    return matched > 0 ? matched : state.items.length;
  }

  // 일괄매각 묶음(같은 사건·같은 maemulSer)은 추천 목록에서 한 건으로 묶고, 묶음 전체 가격은 한 번만 보여준다.
  function collapseBundleItems(items) {
    const out = [];
    const seen = new Map();
    (Array.isArray(items) ? items : []).forEach((item) => {
      if (!item || item.batchGroup !== true) {
        out.push(item);
        return;
      }
      const key = `${item.boCd || item.court || ''}|${clean(item.caseNo)}|${clean(item.maemulSer) || clean(item.itemNo)}`;
      if (seen.has(key)) return;
      const clone = { ...item, batchGroupItemNos: Array.isArray(item.batchGroupItemNos) ? [...item.batchGroupItemNos] : [] };
      seen.set(key, clone);
      out.push(clone);
    });
    return out;
  }

  function visibleItems() {
    const filtered = propertyTypes()?.filter(state.items, state.propertyType) || [...state.items];
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (state.sortMode === 'minBid') return numberValue(a.minBid) - numberValue(b.minBid);
      if (state.sortMode === 'discount') return candidateDiscountRate(b) - candidateDiscountRate(a);
      if (state.sortMode === 'failCount') return Number(b.failCount || 0) - Number(a.failCount || 0);
      return Number(b.score || 0) - Number(a.score || 0);
    });
    return collapseBundleItems(sorted);
  }

  function findDatePanel() {
    const panels = Array.from(document.querySelectorAll('.v2-panel'));
    return panels.find((panel) => panel.querySelector('h3')?.textContent?.includes('매각기일 추천')) || null;
  }

  function userMessageFromError(errorText) {
    const text = clean(errorText);
    if (!text) return '매각기일 목록을 불러오지 못했습니다. 법원명과 기간을 확인해 주세요.';
    if (/일시 차단|ipcheck=false|ipcheck/i.test(text)) {
      return '대법원 경매정보 사이트가 자동 조회를 일시 차단했습니다(ipcheck=false). 약 1시간 후 다시 시도하거나, 물건검색 탭의 PDF·텍스트 분석으로 이어가세요.';
    }
    if (/시간 초과|timeout/i.test(text)) return '매각기일 목록 응답이 늦습니다. 잠시 후 다시 조회하세요.';
    if (text.includes('현재 지원 범위')) return text;
    if (text.includes('지원하지 않는 법원명')) return '선택한 법원의 매각기일 목록을 조회하지 못했습니다. 법원명과 기간을 확인해 주세요.';
    if (text.includes('검증 가능한 매각기일 목록 데이터가 없습니다')) return '해당 조건에서 검증 가능한 매각기일 목록을 찾지 못했습니다. 기간을 넓히거나 조건을 바꿔 주세요.';
    if (text.includes('응답 법원 불일치')) return '조회 결과의 법원 정보가 요청값과 일치하지 않아 결과를 표시하지 않았습니다.';
    return '매각기일 목록을 불러오지 못했습니다. 조건을 바꿔 다시 조회해 주세요.';
  }

  function selected(value, target) {
    return String(value) === String(target) ? 'selected' : '';
  }

  function courtEntries() {
    return window.__auctionDateCourts?.COURTS || [[DEFAULT_COURT, DEFAULT_COURT]];
  }

  function renderCourtOptions() {
    const current = state.form.court || DEFAULT_COURT;
    const normalizedCurrent = normalizeCourt(current);
    const entries = courtEntries();
    const hasCurrent = entries.some(([value, label]) => sameCourt(value, current) || sameCourt(label, current));
    const options = hasCurrent ? entries : [[current, current], ...entries];
    return options.map(([value, label]) => {
      const active = sameCourt(value, normalizedCurrent) || sameCourt(label, normalizedCurrent) || sameCourt(value, current);
      return `<option value="${esc(value)}" ${active ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
  }

  function captureForm() {
    state.form.court = clean(document.getElementById('dateCourtV2')?.value) || state.form.court;
    state.form.start = document.getElementById('dateStartV2')?.value || state.form.start;
    state.form.end = document.getElementById('dateEndV2')?.value || state.form.end;
    state.form.usage = document.getElementById('dateUsageV2')?.value || state.form.usage;
  }

  function average(values) {
    const nums = values.map(numberValue).filter((n) => n > 0);
    if (!nums.length) return 0;
    return Math.round(nums.reduce((sum, n) => sum + n, 0) / nums.length);
  }

  function pickLowest(items, getter) {
    return items.reduce((best, item) => {
      const value = getter(item);
      if (!value) return best;
      if (!best || value < best.value) return { item, value };
      return best;
    }, null);
  }

  function pickHighest(items, getter) {
    return items.reduce((best, item) => {
      const value = getter(item);
      if (!Number.isFinite(value)) return best;
      if (!best || value > best.value) return { item, value };
      return best;
    }, null);
  }

  function selectedComparisonText(avgMinBid) {
    const selectedItem = state.selectedCandidate;
    if (!selectedItem || !avgMinBid) return '후보를 선택하면 목록 평균과 비교해 보여줍니다.';
    const minBid = numberValue(selectedItem.minBid);
    if (!minBid) return '선택 후보의 최저가 정보가 부족합니다.';
    if (minBid < avgMinBid) return `선택 후보 최저가는 목록 평균보다 ${(avgMinBid - minBid).toLocaleString('ko-KR')}원 낮습니다.`;
    if (minBid > avgMinBid) return `선택 후보 최저가는 목록 평균보다 ${(minBid - avgMinBid).toLocaleString('ko-KR')}원 높습니다.`;
    return '선택 후보 최저가는 목록 평균과 같습니다.';
  }

  function renderCandidateComparison() {
    const items = visibleItems();
    if (!items.length) return '';

    const lowestMinBid = pickLowest(items, (item) => numberValue(item.minBid));
    const lowestRate = pickHighest(items, candidateDiscountRate);
    const mostFailed = pickHighest(items, (item) => Number(item.failCount || 0));
    const housingCount = items.filter(isHousing).length;
    const avgMinBid = average(items.map((item) => item.minBid));

    return `
      <section class="v2-result-card">
        <span class="v2-badge">후보 비교</span>
        <h3>매각기일 후보 비교 요약</h3>
        <p class="v2-note">조회된 후보 목록 안에서 먼저 볼 만한 기준을 단순 비교한 값입니다. 실제 입찰 판단은 단일 사건 조회 후 권리분석으로 확인하세요.</p>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>최저가 최저 후보</span><strong>${esc(lowestMinBid?.item?.caseNo || '-')}${lowestMinBid?.item?.itemNo ? ` · ${esc(lowestMinBid.item.itemNo)}번` : ''}</strong><small>${formatWon(lowestMinBid?.item?.minBid)}</small></div>
          <div class="v2-info-box"><span>할인율 큰 후보</span><strong>${esc(lowestRate?.item?.caseNo || '-')}${lowestRate?.item?.itemNo ? ` · ${esc(lowestRate.item.itemNo)}번` : ''}</strong><small>최저가율 ${percent(candidateMinBidRate(lowestRate?.item))} · 할인율 ${percent(lowestRate?.value)}</small></div>
          <div class="v2-info-box"><span>유찰 최다 후보</span><strong>${esc(mostFailed?.item?.caseNo || '-')}</strong><small>${esc(mostFailed?.item?.failCount ?? '-')}회</small></div>
          <div class="v2-info-box"><span>주거형 후보</span><strong>${housingCount}건</strong><small>표시 ${items.length}건 중</small></div>
        </div>
        <ul class="v2-list">
          <li>전체 후보 평균 최저가: ${formatWon(avgMinBid)}</li>
          <li>현재 표시 후보: ${items.length}건 / 전체 ${totalMatchedCount()}개 물건 중</li>
          <li>${esc(selectedComparisonText(avgMinBid))}</li>
        </ul>
      </section>
    `;
  }

  function renderSelectedCandidate() {
    const item = state.selectedCandidate;
    if (!item) return '';
    return `
      <section class="v2-result-card">
        <span class="v2-badge">최근 선택 후보</span>
        <h3>${esc(item.caseNo || '사건번호 미확인')}${item.itemNo ? ` · 물건번호 ${esc(item.itemNo)}` : ''}</h3>
        <p class="v2-note">선택한 매각기일 후보입니다. 물건검색에서 기본정보 조회 후 권리분석을 진행하세요.</p>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>매각기일</span><strong>${esc(item.saleDate || '-')}</strong></div>
          <div class="v2-info-box"><span>용도</span><strong>${esc(item.usage || '-')}</strong></div>
          <div class="v2-info-box"><span>최저가</span><strong>${formatWon(item.minBid)}</strong></div>
          <div class="v2-info-box"><span>감정가</span><strong>${formatWon(item.appraisal)}</strong></div>
          <div class="v2-info-box"><span>최저가율</span><strong>${percent(candidateMinBidRate(item))}</strong></div>
          <div class="v2-info-box"><span>할인율</span><strong>${percent(candidateDiscountRate(item))}</strong></div>
          <div class="v2-info-box" style="grid-column:1/-1;"><span>소재지</span><strong>${esc(item.address || '-')}</strong></div>
        </div>
      </section>
    `;
  }

  function renderSortControls(items) {
    if (!items.length) return '';
    return `
      <div class="v2-step-section" id="v2DateSortControls">
        <span class="v2-badge">목록 정렬</span>
        <h3>후보 정렬·필터</h3>
        <div class="v2-form" style="grid-template-columns:minmax(180px,1fr);">
          <label class="v2-field"><span>정렬 기준</span><select id="dateSortModeV2">
            <option value="score" ${selected(state.sortMode, 'score')}>기본 추천순</option>
            <option value="minBid" ${selected(state.sortMode, 'minBid')}>최저가 낮은순</option>
            <option value="discount" ${selected(state.sortMode, 'discount')}>할인율 높은순</option>
            <option value="failCount" ${selected(state.sortMode, 'failCount')}>유찰 많은순</option>
          </select></label>
        </div>
        ${propertyTypes()?.render(items, state.propertyType, 'data-date-property-type') || ''}
      </div>
    `;
  }

  function sameCandidate(left, right) {
    if (!left || !right) return false;
    if (!sameCase(left.caseNo, right.caseNo)) return false;
    const leftItem = clean(left.itemNo);
    const rightItem = clean(right.itemNo);
    if (leftItem || rightItem) return leftItem === rightItem;
    return true;
  }

  function renderMobileCards(items) {
    return `
      <div class="v2-date-card-list">
        ${items.map((item) => {
          const parsed = parseCaseNo(item.caseNo || '');
          const disabled = parsed ? '' : 'disabled';
          const isSelected = sameCandidate(state.selectedCandidate, item);
          const reasons = Array.isArray(item.reasons) ? item.reasons.join(', ') : '';
          return `
            <article class="v2-date-item-card" data-selected-candidate="${isSelected ? '1' : '0'}">
              <div class="v2-date-item-head">
                <div>
                  <span class="v2-badge">${isSelected ? '선택됨' : `점수 ${esc(item.score ?? '-')}`}</span>
                  <h4>${esc(item.caseNo || '사건번호 확인 필요')}${item.itemNo ? ` · 물건 ${esc(item.itemNo)}번` : ''}</h4>
                  <p class="v2-note" style="margin:2px 0 0;">${esc(item.address || '주소 확인 필요')}</p>
                </div>
                <strong>${esc(item.saleDate || '-')}</strong>
              </div>
              <div class="v2-date-item-grid">
                <span><small>용도</small><b>${esc(item.usage || '-')}</b></span>
                <span><small>최저가</small><b>${formatWon(item.minBid)}</b></span>
                <span><small>감정가</small><b>${formatWon(item.appraisal)}</b></span>
                <span><small>최저가율</small><b>${percent(candidateMinBidRate(item))}</b></span>
                <span><small>할인율</small><b>${percent(candidateDiscountRate(item))}</b></span>
                <span><small>유찰</small><b>${esc(item.failCount ?? '-')}회</b></span>
              </div>
              ${item.batchGroup ? `<p class="v2-note" style="margin:6px 0 0;">${esc(item.batchGroupLabel || `일괄매각 묶음 ${item.batchGroupCount}건`)}</p>` : ''}
              <p class="v2-date-item-reasons">${esc(reasons || '추가 확인 필요')}</p>
              <button type="button" class="v2-small-btn" data-date-search-case="${esc(item.caseNo || '')}" data-date-search-item="${esc(item.itemNo || '')}" data-date-search-court="${esc(item.court || state.meta?.court || state.form.court || '')}" data-date-search-address="${esc(item.address || '')}" data-date-search-maemul="${esc(item.maemulSer || '')}" data-date-search-batch="${item.batchGroup ? '1' : '0'}" data-date-search-batch-count="${esc(item.batchGroupCount || '')}" data-date-search-batch-items="${esc((item.batchGroupItemNos || []).join(','))}" data-date-search-batch-label="${esc(item.batchGroupLabel || '')}" ${disabled}>이 물건 조회</button>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderRows(items) {
    if (!items.length) return '<p class="v2-note">현재 정렬/필터 조건에 맞는 매각기일 후보가 없습니다.</p>';
    return `
      ${renderMobileCards(items)}
      <div class="v2-detail-table-wrap v2-date-table-wrap">
        <table class="v2-detail-table">
          <thead>
            <tr><th>상태</th><th>점수</th><th>사건번호 / 물건번호</th><th>매각기일</th><th>용도</th><th>최저가</th><th>감정가</th><th>최저가율 / 할인율</th><th>유찰</th><th>사유</th><th>연결</th></tr>
          </thead>
          <tbody>
            ${items.map((item) => {
              const parsed = parseCaseNo(item.caseNo || '');
              const disabled = parsed ? '' : 'disabled';
              const isSelected = sameCandidate(state.selectedCandidate, item);
              return `
                <tr data-selected-candidate="${isSelected ? '1' : '0'}">
                  <td>${isSelected ? '<span class="v2-badge">선택됨</span>' : '-'}</td>
                  <td>${esc(item.score ?? '-')}</td>
                  <td>${esc(item.caseNo || '-')}${item.itemNo ? `<br><small>물건 ${esc(item.itemNo)}번</small>` : ''}${item.batchGroup ? `<br><small>일괄매각 묶음 ${esc(item.batchGroupCount)}건</small>` : ''}<br><small>${esc(item.address || '')}</small></td>
                  <td>${esc(item.saleDate || '-')}</td>
                  <td>${esc(item.usage || '-')}</td>
                  <td>${formatWon(item.minBid)}</td>
                  <td>${formatWon(item.appraisal)}</td>
                  <td>${percent(candidateMinBidRate(item))}<br><small>할인 ${percent(candidateDiscountRate(item))}</small></td>
                  <td>${esc(item.failCount ?? '-')}</td>
                  <td>${esc(Array.isArray(item.reasons) ? item.reasons.join(', ') : '')}</td>
                  <td><button type="button" class="v2-small-btn" data-date-search-case="${esc(item.caseNo || '')}" data-date-search-item="${esc(item.itemNo || '')}" data-date-search-court="${esc(item.court || state.meta?.court || state.form.court || '')}" data-date-search-address="${esc(item.address || '')}" data-date-search-maemul="${esc(item.maemulSer || '')}" data-date-search-batch="${item.batchGroup ? '1' : '0'}" data-date-search-batch-count="${esc(item.batchGroupCount || '')}" data-date-search-batch-items="${esc((item.batchGroupItemNos || []).join(','))}" data-date-search-batch-label="${esc(item.batchGroupLabel || '')}" ${disabled}>이 물건 조회</button></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderEmptyState() {
    return `
      <section class="v2-result-card" id="v2DateEmptyStateCard">
        <h3>아직 조회된 후보가 없습니다.</h3>
        <p class="v2-note">조건을 선택한 뒤 매각기일 조회를 눌러주세요.</p>
      </section>
    `;
  }

  function emptyReasonMessage(reason) {
    const key = clean(reason);
    if (key === 'no_items_for_selected_court_and_period') return '선택한 법원·기간에 표시할 매각기일 후보가 없습니다.';
    if (key === 'court_response_empty') return '선택한 법원 응답은 정상이나 표시할 후보가 없습니다.';
    if (key === 'filtered_out') return '조회는 완료됐지만 현재 조건에 맞는 후보가 없습니다.';
    return '선택한 조건에서 표시할 매각기일 후보가 없습니다.';
  }

  function renderQueriedEmptyState() {
    const reason = emptyReasonMessage(state.emptyReason);
    return `
      <div class="v2-step-section" id="v2DateQueriedEmptyState">
        <span class="v2-badge">정상 조회 완료</span>
        <h3>조건에 맞는 후보가 없습니다.</h3>
        <p class="v2-note">${esc(reason)}</p>
        <p class="v2-note">기간을 넓히거나 용도 필터를 전체로 바꿔 다시 조회해보세요.</p>
      </div>
    `;
  }

  function renderResultsArea() {
    const displayItems = visibleItems();
    const hasResult = state.meta || state.items.length;
    const queriedEmpty = state.meta && !state.items.length && state.empty;
    return `
      ${state.loading ? `<section class="v2-result-card"><div class="v2-loading"><span class="v2-spinner"></span><div><h3>매각기일 목록을 조회 중입니다.</h3><p class="v2-note">조회 결과는 이 영역에 표시됩니다.</p></div></div></section>` : ''}
      ${hasResult ? `
        <section class="v2-result-card" id="v2DateResultCard">
          <span class="v2-badge">매각기일</span>
          <h3>조회 결과</h3>
          <p class="v2-note" data-date-count-line>${esc(state.meta?.court || state.form.court)} ${displayDate(state.meta?.start || '')} ~ ${displayDate(state.meta?.end || '')} / 전체 ${totalMatchedCount()}개 물건 중 ${displayItems.length}건 표시${state.meta?.maxItemsPerCase ? ` (사건당 최대 ${esc(state.meta.maxItemsPerCase)}건)` : ''}${state.items.length > displayItems.length ? ` · 일괄매각 묶음 ${state.items.length - displayItems.length}건 접음` : ''}</p>
          <p class="v2-note" data-date-source-line>출처: ${esc(state.meta?.source?.provider || '대법원 법원경매정보 매각기일 목록')} · 조회 시점: ${esc(formatFetchedAt(state.meta?.fetchedAt))}${state.meta?.extractedCount && state.meta.extractedCount !== state.meta.matchedCount ? ` · 응답 물건 ${esc(state.meta.extractedCount)}개 중 조건 충족 ${esc(state.meta.matchedCount)}개` : ''}</p>
          <p class="v2-note">검증 상태: 요청 법원과 응답 법원이 다르면 결과를 표시하지 않습니다. 목록의 유찰횟수는 회차-1 기준(기본정보와 동일)이며, 할인율 = 1 − 최저가율입니다.</p>
          ${renderSortControls(state.items)}
          ${queriedEmpty ? renderQueriedEmptyState() : renderRows(displayItems)}
          <p class="v2-note">관심 물건은 “이 물건 조회”로 물건검색 탭에 사건번호·물건번호를 옮긴 뒤, 기본정보 조회 버튼을 눌러 권리분석을 진행하세요.</p>
        </section>
        ${renderCandidateComparison()}
        ${renderSelectedCandidate()}
      ` : (state.loading ? '' : renderEmptyState())}
    `;
  }

  function render(panel) {
    if (!panel) return;
    const messageClass = state.message ? `v2-form-message show ${state.messageType}` : 'v2-form-message';
    panel.innerHTML = `
      <div class="v2-card">
        <h3>매각기일 추천</h3>
        <p>법원과 기간을 선택해 매각기일 후보를 조회합니다.</p>
        <div class="v2-form v2-date-search-form">
          <label class="v2-field"><span>법원</span><select id="dateCourtV2">${renderCourtOptions()}</select></label>
          <label class="v2-field"><span>시작일</span><input id="dateStartV2" type="date" value="${esc(state.form.start)}"></label>
          <label class="v2-field"><span>종료일</span><input id="dateEndV2" type="date" value="${esc(state.form.end)}"></label>
          <label class="v2-field"><span>용도</span><select id="dateUsageV2"><option value="all" ${selected(state.form.usage, 'all')}>전체</option><option value="20100" ${selected(state.form.usage, '20100')}>주거형</option><option value="20104" ${selected(state.form.usage, '20104')}>아파트</option></select></label>
          <button id="dateFetchV2" class="v2-btn" ${state.loading ? 'disabled' : ''}>${state.loading ? '조회 중...' : '매각기일 조회'}</button>
        </div>
        <div id="dateMessageV2" class="${messageClass}">${esc(state.message)}</div>
        <p class="v2-note">조회 결과는 단일 사건 조회로 다시 확인하세요. 기존 물건검색·권리분석 결과는 변경하지 않습니다.</p>
      </div>
    `;
    const root = resultRoot();
    if (root && panel.classList.contains('active')) {
      root.innerHTML = renderResultsArea();
      window.setTimeout(() => window.__auctionCandidateStack?.upsertCard?.(), 0);
    }
    bind(panel);
  }

  function validate() {
    captureForm();
    const court = clean(state.form.court);
    const start = compactDate(state.form.start);
    const end = compactDate(state.form.end);
    if (!court) return '법원을 입력해주세요.';
    if (!/^\d{8}$/.test(start)) return '시작일을 선택해주세요.';
    if (!/^\d{8}$/.test(end)) return '종료일을 선택해주세요.';
    if (start > end) return '종료일은 시작일 이후여야 합니다.';
    return '';
  }

  async function fetchDateRecommendations(panel) {
    const error = validate();
    if (error) {
      state.items = [];
      state.meta = null;
      state.empty = false;
      state.emptyReason = '';
      state.message = error;
      state.messageType = 'error';
      render(panel);
      return;
    }

    const court = clean(state.form.court) || DEFAULT_COURT;
    const start = compactDate(state.form.start);
    const end = compactDate(state.form.end);
    const usage = clean(state.form.usage) || 'all';
    const params = new URLSearchParams({ court, start, end, usage, maxBidRate: '1', limit: '20' });

    state.loading = true;
    state.items = [];
    state.meta = null;
    state.empty = false;
    state.emptyReason = '';
    state.message = '매각기일 목록을 조회하고 있습니다.';
    state.messageType = 'info';
    render(panel);

    try {
      const res = await fetch(`/api/recommendations/by-date?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || '조회 실패');
      if (!sameCourt(data.court || court, court)) throw new Error('응답 법원 불일치');
      state.items = Array.isArray(data.items) ? data.items : [];
      state.meta = { court: data.court || court, start: data.start || start, end: data.end || end, fetchedAt: clean(data.fetchedAt || ''), source: data.source || null, maxItemsPerCase: Number(data.maxItemsPerCase || 0), matchedCount: Number(data.matchedCount || (state.items.length && data.count === state.items.length ? data.count : 0)), extractedCount: Number(data.extractedCount || 0), limit: Number(data.limit || 0) };
      state.empty = Boolean(data.empty) || !state.items.length;
      state.emptyReason = clean(data.emptyReason || '');
      state.message = state.items.length ? '매각기일 조회가 완료되었습니다.' : '정상 조회됐지만 조건에 맞는 후보가 없습니다. 기간이나 조건을 바꿔 다시 조회해 주세요.';
      state.messageType = state.items.length ? 'info' : 'warn';
    } catch (error) {
      state.items = [];
      state.meta = null;
      state.empty = false;
      state.emptyReason = '';
      state.message = userMessageFromError(error.message);
      state.messageType = 'error';
    } finally {
      state.loading = false;
      render(panel);
    }
  }

  function showSearchMessage(message, type = 'info') {
    const msg = document.getElementById('v2FormMessage');
    if (!msg) return false;
    msg.className = `v2-form-message show ${type}`;
    msg.textContent = message;
    return true;
  }

  function setSearchCourt(courtSelect, targetCourt = DEFAULT_COURT) {
    if (!courtSelect) return false;
    const options = Array.from(courtSelect.options || []);
    const option = options.find((opt) => clean(opt.value || opt.textContent) === targetCourt);
    if (option) {
      courtSelect.value = option.value;
    } else if (options.length) {
      const normalizedTarget = normalizeCourt(targetCourt);
      const looseOption = options.find((opt) => normalizeCourt(opt.value || opt.textContent) === normalizedTarget);
      if (looseOption) courtSelect.value = looseOption.value;
      else return false;
    } else {
      return false;
    }
    courtSelect.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function formatFetchedAt(iso) {
    if (!iso) return '조회 시점 미기록';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return clean(iso);
    return d.toLocaleString('ko-KR');
  }

  function applySearchHandoff(attempt = 0) {
    const handoff = state.handoff;
    if (!handoff) return;

    if (window.__auctionV2?.fillSearchForm) {
      window.__auctionV2.fillSearchForm({
        court: handoff.court,
        year: handoff.year,
        serial: handoff.serial,
        itemNo: handoff.itemNo || '',
        focusSerial: false,
        message: handoff.itemNo
          ? `매각기일 후보의 사건번호와 물건번호(${handoff.itemNo}번)를 입력했습니다. 물건 기본정보 조회를 눌러 같은 물건으로 확인하세요.`
          : '매각기일 후보의 사건번호를 입력했습니다. 물건 기본정보 조회를 눌러 확인하세요.',
      });
      state.handoff = null;
      return;
    }

    const court = document.getElementById('jiwonNmV2');
    const year = document.getElementById('saYearV2');
    const serial = document.getElementById('saSerV2');
    const ready = court && year && serial && setSearchCourt(court, handoff.court);

    if (!ready) {
      if (attempt < 12) {
        window.setTimeout(() => applySearchHandoff(attempt + 1), 120);
      } else {
        showSearchMessage('사건번호 자동 입력에 실패했습니다. 물건검색에서 직접 입력해 주세요.', 'error');
        state.handoff = null;
      }
      return;
    }

    year.value = handoff.year;
    year.dispatchEvent(new Event('input', { bubbles: true }));
    serial.value = handoff.serial;
    serial.dispatchEvent(new Event('input', { bubbles: true }));
    if (window.__auctionV2?.state) window.__auctionV2.state.pendingItemNo = clean(handoff.itemNo || '');
    serial.focus();
    showSearchMessage(handoff.itemNo
      ? `매각기일 후보의 사건번호와 물건번호(${handoff.itemNo}번)를 입력했습니다. 물건 기본정보 조회를 눌러 같은 물건으로 확인하세요.`
      : '매각기일 후보의 사건번호를 입력했습니다. 물건 기본정보 조회를 눌러 확인하세요.', 'info');
    state.handoff = null;
  }

  function selectCandidate(caseNo, itemNo = '') {
    const item = state.items.find((candidate) => sameCase(candidate.caseNo, caseNo) && (!clean(itemNo) || clean(candidate.itemNo) === clean(itemNo)));
    state.selectedCandidate = item ? { ...item } : { caseNo: clean(caseNo), itemNo: clean(itemNo) };
  }

  function openSearchTabWithCase(caseNo, itemNo = '') {
    const parsed = parseCaseNo(caseNo);
    if (!parsed) {
      state.message = '사건번호 형식을 읽지 못했습니다. 물건검색에서 직접 입력해 주세요.';
      state.messageType = 'error';
      render(findDatePanel());
      return;
    }

    selectCandidate(caseNo, itemNo);
    const court = state.selectedCandidate?.court || state.meta?.court || state.form.court || DEFAULT_COURT;
    state.handoff = { ...parsed, caseNo: clean(caseNo), itemNo: clean(itemNo), court };
    const searchTab = document.querySelector('.v2-tab[data-tab="search"]');
    searchTab?.click();
    render(findDatePanel());
    window.setTimeout(() => applySearchHandoff(0), 80);
  }

  function bind(panel) {
    ['dateCourtV2', 'dateStartV2', 'dateEndV2', 'dateUsageV2'].forEach((id) => {
      const el = panel.querySelector(`#${id}`);
      if (!el || el.dataset.bound) return;
      el.dataset.bound = '1';
      el.addEventListener('input', captureForm);
      el.addEventListener('change', captureForm);
    });

    const root = resultRoot() || panel;
    const sort = root.querySelector('#dateSortModeV2');
    if (sort && !sort.dataset.bound) {
      sort.dataset.bound = '1';
      sort.addEventListener('change', () => {
        state.sortMode = sort.value;
        render(panel);
      });
    }

    root.querySelectorAll('[data-date-property-type]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        state.propertyType = button.dataset.datePropertyType || 'all';
        render(panel);
      });
    });

    const btn = panel.querySelector('#dateFetchV2');
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => fetchDateRecommendations(panel));
    }

    root.querySelectorAll('[data-date-search-case]').forEach((caseButton) => {
      if (caseButton.dataset.bound) return;
      caseButton.dataset.bound = '1';
      caseButton.addEventListener('click', () => openSearchTabWithCase(caseButton.dataset.dateSearchCase, caseButton.dataset.dateSearchItem || ''));
    });
  }

  function mount() {
    const panel = findDatePanel();
    if (!panel) return;
    if (!panel.classList.contains('active')) return;
    if (panel.dataset.dateEnhanced === '1') return;
    panel.dataset.dateEnhanced = '1';
    render(panel);
  }

  window.__auctionDate = { collapseBundleItems, visibleItems };
  setInterval(mount, 500);
})();
