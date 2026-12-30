(() => {
  const STACK_KEY = 'auction-note:v2:date-candidate-stack';
  const SAVED_KEY = 'auction-note:v2:saved-candidates';
  const MEMO_PREFIX = 'auction-note:v2:date-candidate-memo:';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function compact(value) {
    return clean(value).replace(/\s+/g, '').replace(/[^0-9가-힣A-Za-z]/g, '');
  }

  function numberValue(value) {
    const digits = clean(value).replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  }

  function formatWon(value) {
    const n = numberValue(value);
    return n ? `${n.toLocaleString('ko-KR')}원` : '-';
  }

  function activeTab() {
    return window.__auctionV2?.state?.activeTab || document.querySelector('.v2-tab.active')?.dataset?.tab || 'search';
  }

  function resultRoot() {
    return window.__auctionV2?.tabResultsRoot?.() || document.getElementById('v2TabResultsSection');
  }

  function stackKey(caseNo, itemNo = '') {
    const base = compact(caseNo || 'unknown');
    const seq = clean(itemNo).replace(/[^0-9]/g, '');
    return seq ? `${base}#${seq}` : base;
  }

  function memeKeyLegacy(caseNo) {
    return compact(caseNo || 'unknown');
  }

  function memoKey(caseNo, itemNo = '') {
    return `${MEMO_PREFIX}${stackKey(caseNo, itemNo)}`;
  }

  // 일괄매각 묶음은 추천·저장·통계에서 한 단위로 처리한다.
  function bundleKeyOf(item) {
    if (!item || item.batchGroup !== true) return '';
    const itemNos = Array.isArray(item.batchGroupItemNos) ? item.batchGroupItemNos.join('-') : '';
    return `bundle|${compact(item.caseNo)}|${compact(item.maemulSer || itemNos)}`;
  }

  function batchFieldsFromButton(button) {
    const batchGroup = button?.dataset?.dateSearchBatch === '1';
    const itemNos = clean(button?.dataset?.dateSearchBatchItems || '').split(',').map(clean).filter(Boolean);
    return {
      maemulSer: clean(button?.dataset?.dateSearchMaemul || ''),
      batchGroup,
      batchGroupCount: batchGroup ? Number(button?.dataset?.dateSearchBatchCount || itemNos.length || 0) : 0,
      batchGroupItemNos: batchGroup ? itemNos : [],
      batchGroupLabel: batchGroup ? clean(button?.dataset?.dateSearchBatchLabel || '') : '',
    };
  }

  function itemKeyOf(item) {
    return bundleKeyOf(item) || stackKey(item?.caseNo, item?.itemNo);
  }

  function loadJsonList(storage, key) {
    try {
      const raw = storage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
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

  function isSampleItem(item) {
    if (!item || typeof item !== 'object') return false;
    if (item.sample === true) return true;
    return Boolean(window.__auctionItemScope?.isSample?.({ caseNo: item.caseNo, court: item.court }));
  }

  function loadStack() {
    return loadJsonList(sessionStorage, STACK_KEY).filter((item) => !isSampleItem(item));
  }

  function saveStack(items) {
    saveJsonList(sessionStorage, STACK_KEY, items, 20);
  }

  function loadSavedCandidates() {
    return loadJsonList(localStorage, SAVED_KEY).filter((item) => !isSampleItem(item));
  }

  function saveSavedCandidates(items) {
    saveJsonList(localStorage, SAVED_KEY, items, 50);
  }

  function loadMemo(caseNo, itemNo = '') {
    try {
      return sessionStorage.getItem(memoKey(caseNo, itemNo))
        || localStorage.getItem(memoKey(caseNo, itemNo))
        || sessionStorage.getItem(memoKey(caseNo))
        || localStorage.getItem(memoKey(caseNo))
        || '';
    } catch (_) {
      return '';
    }
  }

  function saveCandidate(candidate) {
    if (isSampleItem(candidate)) return;
    const key = itemKeyOf(candidate);
    if (!key || key === 'unknown') return;

    const stack = loadStack();
    const filtered = stack.filter((item) => itemKeyOf(item) !== key);
    const next = [{ ...candidate, addedAt: new Date().toISOString() }, ...filtered];
    saveStack(next);
  }

  function promoteCandidate(keyOrCase, itemNo = '') {
    const rawKey = clean(keyOrCase);
    const key = itemNo ? stackKey(keyOrCase, itemNo) : rawKey;
    if (!key || key === 'unknown') return false;

    const stack = loadStack();
    // 정본 키는 `사건번호#물건번호`다. compact는 '#'을 지우므로 클릭한 버튼의 키를 그대로 먼저 비교한다.
    const compacted = compact(rawKey);
    const stackItem = stack.find((item) => itemKeyOf(item) === key
      || itemKeyOf(item) === compacted
      || compact(itemKeyOf(item)) === compacted
      || stackKey(item.caseNo, item.itemNo) === rawKey
      || stackKey(item.caseNo) === rawKey);
    if (!stackItem) return false;

    const memo = clean(loadMemo(stackItem.caseNo, stackItem.itemNo));
    const saved = loadSavedCandidates();
    const filtered = saved.filter((item) => itemKeyOf(item) !== itemKeyOf(stackItem));
    const next = [{ ...stackItem, memo, savedAt: new Date().toISOString(), source: stackItem.source || '임시 비교 목록' }, ...filtered];
    saveSavedCandidates(next);
    return true;
  }

  function removeCandidate(keyOrCase, itemNo = '') {
    const key = itemNo ? stackKey(keyOrCase, itemNo) : compact(keyOrCase);
    saveStack(loadStack().filter((item) => itemKeyOf(item) !== key));
  }

  function clearStack() {
    try {
      sessionStorage.removeItem(STACK_KEY);
    } catch (_) {}
  }

  function candidateFromButton(button) {
    const court = clean(button.dataset.dateSearchCourt || '');
    const address = clean(button.dataset.dateSearchAddress || '');
    const itemNo = clean(button.dataset.dateSearchItem || '');
    const row = button.closest('tr');
    if (!row) {
      const card = button.closest('.v2-date-item-card');
      if (!card) return null;
      const grid = Array.from(card.querySelectorAll('.v2-date-item-grid b')).map((el) => clean(el.textContent));
      return {
        caseNo: clean(button.dataset.dateSearchCase || card.querySelector('h4')?.textContent || ''),
        itemNo,
        court,
        address,
        saleDate: clean(card.querySelector('.v2-date-item-head strong')?.textContent || ''),
        usage: grid[0] || '',
        minBid: grid[1] || '',
        appraisal: grid[2] || '',
        minBidRate: grid[3] || '',
        discount: grid[4] || '',
        failCount: clean(grid[5] || '').replace(/[^0-9]/g, ''),
        reason: clean(card.querySelector('.v2-date-item-reasons')?.textContent || ''),
        ...batchFieldsFromButton(button),
        source: '매각기일 추천',
      };
    }
    const cells = Array.from(row.children).map((cell) => clean(cell.textContent));
    return {
      caseNo: clean(button.dataset.dateSearchCase || cells[2]),
      itemNo,
      court,
      address,
      saleDate: cells[3] || '',
      usage: cells[4] || '',
      minBid: cells[5] || '',
      appraisal: cells[6] || '',
      rateDiscount: cells[7] || '',
      failCount: cells[8] || '',
      reason: cells[9] || '',
      ...batchFieldsFromButton(button),
      source: '매각기일 추천',
    };
  }

  function minBidRate(item) {
    const minBid = numberValue(item?.minBid);
    const appraisal = numberValue(item?.appraisal);
    return minBid && appraisal ? (minBid / appraisal) * 100 : NaN;
  }

  // 감정가 대비 최저가율이 70%면 할인율은 30%다.
  function discountRate(item) {
    const rate = minBidRate(item);
    return Number.isFinite(rate) ? Math.max(0, 100 - rate) : NaN;
  }

  // 0%는 실제 0%로 표시하고, 값이 없을 때만 '-'를 표시한다.
  function percent(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return '-';
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return '-';
    return `${n.toFixed(1)}%`;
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

  function isHousing(item) {
    return /주거|아파트|다세대|단독|연립|다가구|주택/i.test(clean(item?.usage));
  }

  function candidateScore(item) {
    let score = 0;
    const minBid = numberValue(item.minBid);
    const appraisal = numberValue(item.appraisal);
    const failCount = Number(item.failCount || 0);
    const hasMemo = clean(item.memo || loadMemo(item.caseNo, item.itemNo)).length > 0;

    if (minBid > 0) score += 20;
    if (appraisal > 0 && minBid > 0) score += Math.max(0, Math.min(40, Math.round(discountRate(item) * 0.4)));
    if (failCount > 0) score += Math.min(20, failCount * 2);
    if (isHousing(item)) score += 10;
    if (hasMemo) score += 10;
    return score;
  }

  function oneLineDecision(item, score) {
    const minBid = numberValue(item.minBid);
    const appraisal = numberValue(item.appraisal);
    const failCount = Number(item.failCount || 0);
    const hasMemo = clean(item.memo || loadMemo(item.caseNo, item.itemNo)).length > 0;
    const rate = minBidRate(item);

    if (score >= 70 && hasMemo) return '가격 조건과 검토 흔적이 모두 있어 우선 확인할 만한 후보입니다.';
    if (appraisal > 0 && minBid > 0 && rate <= 60) return '감정가 대비 최저가율이 낮아 가격 관점에서 먼저 볼 만합니다. (권리분석 전)';
    if (failCount >= 5) return '유찰 이력이 많아 가격 변동성과 사유 확인이 필요한 후보입니다.';
    if (isHousing(item)) return '주거형 후보로 권리관계와 점유자를 확인해볼 만합니다.';
    if (score >= 50) return '기초 조건이 비교 목록 안에서 상대적으로 양호한 후보입니다.';
    return '정보가 제한적이므로 원본 조회 후 판단해야 합니다.';
  }

  function topCandidates(items, limit = 3) {
    return [...items]
      .map((item) => ({ item, score: candidateScore(item), decision: oneLineDecision(item, candidateScore(item)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  function isSaved(caseNo, itemNo = '') {
    const key = stackKey(caseNo, itemNo);
    return loadSavedCandidates().some((item) => itemKeyOf(item) === key || itemKeyOf(item) === stackKey(item.caseNo, item.itemNo));
  }

  function isSavedItem(item) {
    const key = itemKeyOf(item);
    return loadSavedCandidates().some((saved) => itemKeyOf(saved) === key);
  }

  function parseCaseNo(value) {
    const text = clean(value);
    const match = text.match(/(\d{4})\s*타경\s*(\d+)/);
    if (match) return { year: match[1], serial: match[2] };
    const year = text.match(/\b(20\d{2})\b/)?.[1] || '';
    const digits = text.replace(/\D/g, '');
    const serial = year && digits.startsWith(year) ? digits.slice(4) : digits;
    return { year, serial };
  }

  function candidateForKey(keyOrCase) {
    const key = compact(keyOrCase);
    return loadStack().find((item) => itemKeyOf(item) === key || stackKey(item.caseNo) === key) || null;
  }

  function candidateCourtFor(keyOrCase) {
    const found = candidateForKey(keyOrCase);
    return clean(found?.court || '');
  }

  function fillSearchFromCandidate(keyOrCase) {
    const candidate = candidateForKey(keyOrCase);
    const caseNo = clean(candidate?.caseNo || keyOrCase);
    const parsed = parseCaseNo(caseNo);
    const court = clean(candidate?.court || '');
    const itemNo = clean(candidate?.itemNo || '');
    if (window.__auctionV2?.fillSearchForm) {
      window.__auctionV2.fillSearchForm({
        court,
        year: parsed.year,
        serial: parsed.serial,
        itemNo,
        message: itemNo
          ? `임시 비교 목록의 사건번호와 물건번호(${itemNo}번)를 물건 검색 탭에 입력했습니다. 물건 기본정보 조회를 눌러 확인하세요.`
          : '임시 비교 목록의 사건번호를 물건 검색 탭에 입력했습니다. 물건 기본정보 조회를 눌러 확인하세요.',
      });
      return;
    }
    document.querySelector('[data-tab="search"]')?.click?.();
    window.setTimeout(() => {
      const courtEl = document.getElementById('jiwonNmV2');
      const year = document.getElementById('saYearV2');
      const serial = document.getElementById('saSerV2');
      if (courtEl && court) courtEl.value = court;
      if (year && parsed.year) year.value = parsed.year;
      if (serial && parsed.serial) {
        serial.value = parsed.serial;
        serial.focus();
      }
      if (window.__auctionV2?.state) window.__auctionV2.state.pendingItemNo = itemNo;
    }, 80);
  }

  function renderRanking(items) {
    if (!items.length) return '';

    const lowestMinBid = pickLowest(items, (item) => numberValue(item.minBid));
    const bestDiscount = pickHighest(items, discountRate);
    const mostFailed = pickHighest(items, (item) => Number(item.failCount || 0));
    const memoCount = items.filter((item) => clean(loadMemo(item.caseNo, item.itemNo))).length;
    const top = topCandidates(items, 3);

    return `
      <section class="v2-result-card" id="v2CandidateRankingCard">
        <span class="v2-badge">임시 후보 랭킹</span>
        <h3>우선 검토 후보 요약</h3>
        <p class="v2-note">현재 임시 비교 목록 기준의 단순 랭킹입니다. 실제 입찰 판단은 권리분석과 원본 서류 확인 후 결정해야 합니다.</p>
        <div class="v2-grid four">
          <div class="v2-info"><div class="k">최저가 최저</div><div class="v">${esc(lowestMinBid?.item?.caseNo || '-')}${lowestMinBid?.item?.itemNo ? ` · ${esc(lowestMinBid.item.itemNo)}번` : ''}</div><small>${formatWon(lowestMinBid?.item?.minBid)}</small></div>
          <div class="v2-info"><div class="k">할인율 최대</div><div class="v">${esc(bestDiscount?.item?.caseNo || '-')}${bestDiscount?.item?.itemNo ? ` · ${esc(bestDiscount.item.itemNo)}번` : ''}</div><small>최저가율 ${percent(minBidRate(bestDiscount?.item))} · 할인율 ${percent(bestDiscount?.value)}</small></div>
          <div class="v2-info"><div class="k">유찰 최다</div><div class="v">${esc(mostFailed?.item?.caseNo || '-')}${mostFailed?.item?.itemNo ? ` · ${esc(mostFailed.item.itemNo)}번` : ''}</div><small>${esc(mostFailed?.item?.failCount ?? '-')}회</small></div>
          <div class="v2-info"><div class="k">메모 있는 후보</div><div class="v">${memoCount}건</div><small>전체 ${items.length}건 중</small></div>
        </div>
        <h4>우선 검토 후보 1~3순위</h4>
        <ol class="v2-list">
          ${top.map(({ item, score, decision }) => `<li>${esc(item.caseNo || '-')}${item.itemNo ? ` · 물건 ${esc(item.itemNo)}번` : ''} · 점수 ${score} · ${esc(decision)}</li>`).join('')}
        </ol>
      </section>
    `;
  }

  function renderRows(items) {
    if (!items.length) {
      return '<p class="v2-note">아직 임시 비교 목록에 담긴 후보가 없습니다. 매각기일 추천에서 “이 물건 조회”를 누르면 여기에 쌓입니다.</p>';
    }

    return `
      <div class="v2-detail-table-wrap">
        <table class="v2-detail-table">
          <thead>
            <tr><th>사건번호 / 물건번호</th><th>매각기일</th><th>용도</th><th>최저가</th><th>감정가</th><th>최저가율 / 할인율</th><th>유찰</th><th>메모</th><th>관리</th></tr>
          </thead>
          <tbody>
            ${items.map((item) => {
              const key = itemKeyOf(item);
              const memo = clean(loadMemo(item.caseNo, item.itemNo));
              const saved = isSavedItem(item);
              return `
                <tr>
                  <td>${esc(item.caseNo || '-')}${item.itemNo ? `<br><small>물건 ${esc(item.itemNo)}번</small>` : ''}</td>
                  <td>${esc(item.saleDate || '-')}</td>
                  <td>${esc(item.usage || '-')}</td>
                  <td>${esc(formatWon(item.minBid))}</td>
                  <td>${esc(formatWon(item.appraisal))}</td>
                  <td>${percent(minBidRate(item))}<br><small>할인 ${percent(discountRate(item))}</small></td>
                  <td>${esc(item.failCount || '-')}</td>
                  <td>${esc(memo || '-')}</td>
                  <td>
                    <button type="button" class="v2-small-btn" data-search-candidate="${esc(key)}">조회하기</button>
                    <button type="button" class="v2-small-btn" data-save-candidate="${esc(key)}" ${saved ? 'disabled' : ''}>${saved ? '저장됨' : '저장 후보 추가'}</button>
                    <button type="button" class="v2-small-btn" data-remove-candidate="${esc(key)}">삭제</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  let lastStatus = '';

  function renderCard() {
    const items = loadStack();
    const savedCount = loadSavedCandidates().length;
    return `
      <section class="v2-result-card" id="v2CandidateStackCard">
        <div class="v2-result-head">
          <div>
            <span class="v2-badge">임시 비교 목록</span>
            <h3>매각기일 검토 후보</h3>
            <p class="v2-note">매각기일 추천 탭에서 눌러본 후보만 모아 비교합니다. 저장 후보로 승격할 수 있습니다.</p>
          </div>
          <button type="button" class="v2-small-btn" id="v2ClearCandidateStackBtn" ${items.length ? '' : 'disabled'}>매각기일 후보 초기화</button>
        </div>
        <p class="v2-note" id="v2CandidateStackStatus" role="status">${esc(lastStatus)}</p>
        <div class="v2-grid four">
          <div class="v2-info"><div class="k">임시 후보 수</div><div class="v">${items.length}건</div></div>
          <div class="v2-info"><div class="k">저장 후보 수</div><div class="v">${savedCount}건</div></div>
          <div class="v2-info"><div class="k">최근 후보</div><div class="v">${esc(items[0]?.caseNo || '-')}</div></div>
          <div class="v2-info"><div class="k">보관 범위</div><div class="v">임시/브라우저</div></div>
        </div>
        ${renderRows(items)}
      </section>
      ${renderRanking(items)}
    `;
  }

  function removeRenderedCards() {
    document.getElementById('v2CandidateStackCard')?.remove();
    document.getElementById('v2CandidateRankingCard')?.remove();
    document.getElementById('v2SavedCandidateCard')?.remove();
    document.getElementById('v2SavedTopFiveCard')?.remove();
  }

  let lastStackHtml = '';

  function upsertCard() {
    if (activeTab() !== 'date') {
      lastStackHtml = '';
      removeRenderedCards();
      return;
    }

    const root = resultRoot();
    if (!root) return;

    const existing = root.querySelector('#v2CandidateStackCard');
    ['v2CandidateRankingCard', 'v2SavedCandidateCard', 'v2SavedTopFiveCard'].forEach((id) => {
      document.getElementById(id)?.remove();
    });

    const html = renderCard();
    if (existing && html === lastStackHtml) return;
    lastStackHtml = html;
    if (!existing) {
      root.insertAdjacentHTML('beforeend', renderCard());
    } else {
      existing.outerHTML = html;
    }

    bindCardEvents();
  }

  function bindCardEvents() {
    const clearButton = document.getElementById('v2ClearCandidateStackBtn');
    if (clearButton && !clearButton.dataset.bound) {
      clearButton.dataset.bound = '1';
      clearButton.addEventListener('click', () => {
        clearStack();
        upsertCard();
      });
    }

    document.querySelectorAll('[data-search-candidate]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        fillSearchFromCandidate(button.dataset.searchCandidate);
      });
    });

    document.querySelectorAll('[data-save-candidate]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        const ok = promoteCandidate(button.dataset.saveCandidate);
        lastStatus = ok
          ? '저장 후보에 추가했습니다.'
          : '저장하지 못했습니다 — 임시 비교 목록에서 해당 후보를 찾을 수 없습니다.';
        upsertCard();
      });
    });

    document.querySelectorAll('[data-remove-candidate]').forEach((button) => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        removeCandidate(button.dataset.removeCandidate);
        upsertCard();
      });
    });
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-date-search-case]');
    if (!button) return;
    const candidate = candidateFromButton(button);
    if (candidate?.caseNo) saveCandidate(candidate);
    window.setTimeout(upsertCard, 250);
  }, true);

  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('.v2-tab, [data-tab], .brand')) return;
    window.setTimeout(upsertCard, 0);
    window.setTimeout(upsertCard, 120);
  }, true);

  setInterval(upsertCard, 1000);
  window.__auctionCandidateStack = { upsertCard, removeRenderedCards, loadStack, loadSavedCandidates, promoteCandidate, saveCandidate };
})();
