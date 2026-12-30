(() => {
  const CARD_ID = 'v2MolitTradeCard';
  const LOCATION_STORAGE_KEY = 'auction-note:v2:location-geocode';
  const TRADE_STORAGE_KEY = 'auction-note:v2:molit-trades';
  const ACTIVITY_STORAGE_KEY = 'auction-note:v2:molit-activity';
  const ACTIVITY_AREA_PREFIX = 'auction-note:v2:molit-area:';
  const ACTIVITY_SUBJECT_PREFIX = 'auction-note:v2:molit-subject:';
  const ACTIVITY_UMD_PREFIX = 'auction-note:v2:molit-umd:';
  const BID_PLAN_STORAGE_PREFIX = 'auction-note:v2.2:bid-plan:';
  const DATE_CANDIDATE_KEY = 'auction-note:v2:selected-date-candidate';
  const SAVED_CANDIDATES_KEY = 'auction-note:v2:saved-candidates';
  const CANDIDATE_STACK_KEY = 'auction-note:v2:date-candidate-stack';
  const ACTIVITY_MONTHS = 12;
  const ACTIVITY_THRESHOLD = 300;
  const TRADE_SEARCH_DEFAULT_MONTHS = 6;
  const TRADE_SEARCH_MAX_MONTHS = 24;
  const MISMATCH_PRICE_TOLERANCE = 0.2;
  const MISMATCH_AREA_TOLERANCE = 0.15;
  const MISMATCH_MIN_SHARE = 0.1;
  // 국토부 주택 실거래 공개 데이터는 이 세 유형만 제공한다. 상업·근린·토지·공장은 별도 확인 대상이다.
  const TRADE_TYPE_LABELS = Object.freeze({ all: '전체 유형', apt: '아파트', officetel: '오피스텔', rh: '연립·다세대' });
  const UNSUPPORTED_USAGE_HINTS = Object.freeze({
    commercial: '상업·근린 물건은 국토부 주택 실거래(아파트·오피스텔·연립·다세대) 데이터를 적용하지 않습니다. 상권·임대료·상업용 부동산 시세로 별도 확인하세요.',
    land: '토지 물건은 국토부 주택 실거래 데이터를 적용하지 않습니다. 공시지가·표준지 공시지가·인근 토지 실거래로 별도 확인하세요.',
    industrial: '공장·창고 물건은 국토부 주택 실거래 데이터를 적용하지 않습니다. 산업용 부동산 시세로 별도 확인하세요.',
  });
  // 거래 표본 0건일 때 사용자가 화면에서 바로 실행하는 조회 옵션.
  let tradeSearchOptions = { caseKey: '', months: TRADE_SEARCH_DEFAULT_MONTHS, ignoreName: false };
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function appState() {
    return window.__auctionV2?.state || null;
  }

  function basicInfo() {
    return appState()?.raw?.basic || {};
  }

  function loadLocation() {
    try {
      const raw = sessionStorage.getItem(LOCATION_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveTradeResult(payload) {
    try {
      sessionStorage.setItem(TRADE_STORAGE_KEY, JSON.stringify({ ...payload, savedAt: new Date().toISOString() }));
    } catch (_) {}
  }

  function clearTradeResult() {
    try {
      sessionStorage.removeItem(TRADE_STORAGE_KEY);
    } catch (_) {}
  }

  function loadCachedTradeResult(location) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(TRADE_STORAGE_KEY) || 'null');
      if (!cached) return null;
      const currentKey = stateCaseIdentity().caseKey;
      const cachedKey = window.__auctionItemScope?.canonicalKey?.(cached.location?.caseKey) || clean(cached.location?.caseKey);
      if (!cachedKey || !currentKey || cachedKey !== currentKey) return null;
      if (cached.location?.caseKey && location?.caseKey && cached.location.caseKey !== location.caseKey) return null;
      if (clean(cached.lawdCd) !== lawdCdFromLocation(location)) return null;
      return {
        lawdCd: cached.lawdCd,
        dealYmd: cached.dealYmd,
        aptName: cached.aptName,
        attempts: Array.isArray(cached.attempts) ? cached.attempts : [],
        data: {
          count: Number(cached.count || 0),
          rawCount: Number(cached.rawCount || 0),
          lookupStatus: clean(cached.lookupStatus || 'found'),
          tradeTypes: Array.isArray(cached.tradeTypes) ? cached.tradeTypes : [],
          trades: Array.isArray(cached.trades) ? cached.trades : [],
        },
        lookupStatus: clean(cached.lookupStatus || 'found'),
        fetchedAt: clean(cached.fetchedAt || cached.savedAt || ''),
      };
    } catch (_) {
      return null;
    }
  }

  function lawdCdFromLocation(location) {
    const digits = clean(location?.bCode).replace(/[^0-9]/g, '');
    return digits.length >= 5 ? digits.slice(0, 5) : '';
  }

  function candidateName(location) {
    const basic = basicInfo();
    return clean(location?.buildingName || basic['건물명'] || basic['아파트명'] || basic['물건명'] || '');
  }

  function monthCandidates(count = 6) {
    const now = new Date();
    const months = [];
    for (let i = 1; i <= count; i += 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      months.push(`${y}${m}`);
    }
    return months;
  }

  async function fetchTrades({ lawdCd, dealYmd, aptName }) {
    const params = new URLSearchParams({ lawdCd, dealYmd, tradeType: 'auto' });
    if (aptName) params.set('aptName', aptName);
    const res = await fetch(`/api/molit/trades?${params.toString()}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || data.detail || '국토부 실거래가 조회에 실패했습니다.');
    return data;
  }

  async function findRecentTrades(location, options = {}) {
    const lawdCd = lawdCdFromLocation(location);
    if (!lawdCd) throw new Error('법정동코드가 없어 실거래가 조회를 할 수 없습니다.');

    const opts = { ...optionsForLocation(location), ...options };
    const aptName = opts.ignoreName ? '' : candidateName(location);
    const months = monthCandidates(Math.max(1, Math.min(TRADE_SEARCH_MAX_MONTHS, Number(opts.months) || TRADE_SEARCH_DEFAULT_MONTHS)));
    const attempts = [];
    let successCount = 0;
    let lastError = null;

    for (const dealYmd of months) {
      try {
        const data = await fetchTrades({ lawdCd, dealYmd, aptName });
        successCount += 1;
        attempts.push({ dealYmd, ok: true, count: Number(data.count || 0), rawCount: Number(data.rawCount || 0) });
        if (Number(data.count || 0) > 0) return { data: { ...data, lookupStatus: 'found' }, lawdCd, dealYmd, aptName, attempts, lookupStatus: 'found', fetchedAt: new Date().toISOString() };
      } catch (e) {
        lastError = e;
        attempts.push({ dealYmd, ok: false, error: e.message || String(e) });
        if (/환경변수|API/.test(e.message || '')) throw e;
      }
    }

    if (!successCount) {
      throw new Error(`최근 ${months.length}개월 실거래가 조회가 모두 실패해 거래 없음으로 확인하지 못했습니다(미확인). ${lastError?.message || ''}`.trim());
    }
    return { data: { ok: true, count: 0, trades: [], tradeTypes: [], errors: [], lookupStatus: 'empty' }, lawdCd, dealYmd: months[0], aptName, attempts, lookupStatus: 'empty', fetchedAt: new Date().toISOString() };
  }

  function findAnchor() {
    return document.getElementById('v2LocationCard')
      || Array.from(document.querySelectorAll('.v2-result-card')).find((card) => card.textContent.includes('물건 기본정보'))
      || null;
  }

  function info(k, v, extra = '') {
    return `<div class="v2-info ${extra}"><div class="k">${esc(k)}</div><div class="v">${esc(clean(v) || '-')}</div></div>`;
  }

  function moneyNumber(value) {
    const n = Number(clean(value).replace(/[^0-9]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  function formatManwon(value) {
    const n = Number(value || 0);
    return n ? `${Math.round(n).toLocaleString('ko-KR')}만원` : '-';
  }

  function formatWon(value) {
    const n = Number(value || 0);
    return n ? `${Math.round(n).toLocaleString('ko-KR')}원` : '-';
  }

  function areaNumber(value) {
    const n = Number(clean(value).replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  function auctionMinBidWon() {
    const basic = basicInfo();
    return moneyNumber(basic['최저매각가격'] || basic['최저가'] || basic['최저입찰가'] || '');
  }

  function tradeStats(trades) {
    const prices = trades.map((trade) => moneyNumber(trade.dealAmount)).filter((n) => n > 0);
    const areas = trades.map((trade) => areaNumber(trade.area)).filter((n) => n > 0);
    const minPrice = prices.length ? Math.min(...prices) : 0;
    const maxPrice = prices.length ? Math.max(...prices) : 0;
    const avgPrice = prices.length ? prices.reduce((sum, n) => sum + n, 0) / prices.length : 0;
    const minArea = areas.length ? Math.min(...areas) : 0;
    const maxArea = areas.length ? Math.max(...areas) : 0;
    return { count: trades.length, minPrice, maxPrice, avgPrice, minArea, maxArea };
  }

  function normalizeTradeType(trade) {
    const t = clean(trade?.tradeType || trade?.type).toLowerCase();
    const label = clean(trade?.tradeTypeLabel);
    if (t === 'apt' || /아파트/.test(label)) return 'apt';
    if (t === 'officetel' || /오피스텔/.test(label)) return 'officetel';
    if (t === 'rh' || /연립|다세대/.test(label)) return 'rh';
    return t;
  }

  function subjectTradeType() {
    const kind = clean(basicInfo()['물건종별']);
    const usage = kind || usageText();
    if (/아파트/.test(usage)) return 'apt';
    if (/오피스텔/.test(usage)) return 'officetel';
    if (/연립|다세대|빌라|주택|단독|다가구/.test(usage)) return 'rh';
    return '';
  }

  function regionLabels(location) {
    return {
      sido: clean(location?.region1 || ''),
      sgg: clean(location?.region2 || ''),
      umd: clean(location?.region3 || ''),
    };
  }

  // 동일 유형·전용면적(±10%)을 먼저 제한하고, 행정동 선택이 있으면 행정동 표본으로 좁힌다.
  function selectComparableTrades(trades, options = {}) {
    const list = Array.isArray(trades) ? trades : [];
    const type = clean(options.subjectType);
    const area = Number(options.area) > 0 ? Number(options.area) : 0;
    const umd = clean(options.umdNm);
    const typeLabel = TRADE_TYPE_LABELS[type] || '';
    let selected = list;
    let typeApplied = false;
    if (type) {
      const sameType = list.filter((trade) => normalizeTradeType(trade) === type);
      if (sameType.length) {
        selected = sameType;
        typeApplied = true;
      }
    }
    let areaApplied = false;
    if (area > 0 && selected.length) {
      const low = area * 0.9;
      const high = area * 1.1;
      const sameArea = selected.filter((trade) => {
        const a = areaNumber(trade.area);
        return a > 0 && a >= low && a <= high;
      });
      if (sameArea.length) {
        selected = sameArea;
        areaApplied = true;
      }
    }
    let umdApplied = false;
    if (umd && selected.length) {
      const inUmd = selected.filter((trade) => clean(trade.umdNm || trade.umd) === umd);
      if (inUmd.length) {
        selected = inUmd;
        umdApplied = true;
      }
    }
    const scopeLabel = [
      typeApplied ? `동일 유형(${typeLabel})` : '',
      areaApplied ? `전용 ${area}㎡ ±10%` : '',
      umdApplied ? `행정동(${umd})` : '',
    ].filter(Boolean).join(' · ');
    return { selected, total: list.length, typeApplied, areaApplied, umdApplied, typeLabel, umd, scopeLabel };
  }

  function tradeScope(result, trades, meta = {}) {
    const count = trades.length;
    const aptName = clean(result?.aptName || '');
    const rawCount = Number(result?.data?.rawCount || 0);
    const hasExactFilter = Boolean(aptName && aptName !== '-' && aptName !== '미적용');
    const veryBroad = count >= 80 || rawCount >= 80;
    const sampleText = clean(meta.scopeLabel);

    if (!count) {
      const lookupStatus = clean(result?.lookupStatus || result?.data?.lookupStatus);
      if (lookupStatus === 'empty') {
        return {
          level: 'none',
          label: '거래 없음(조회 완료)',
          priceComparable: false,
          judgment: '최근 6개월 계약월을 모두 조회했으나 표시 가능한 거래가 없습니다. 단지명 필터 해제 또는 기간 확대가 필요합니다.',
          comparison: '조회는 완료됐고 거래가 없으므로 가격 참고 메모를 만들지 않습니다.',
        };
      }
      return {
        level: 'unknown',
        label: '실거래가 미확인',
        priceComparable: false,
        judgment: '실거래가 조회 결과가 없어 거래 없음으로 단정할 수 없습니다(미확인).',
        comparison: '실거래가 미확인 상태로 가격 참고 메모를 만들지 않습니다.',
      };
    }

    if (hasExactFilter && !veryBroad) return {
      level: 'specific',
      label: `동일 단지·건물 후보${sampleText ? ` · ${sampleText}` : ''}`,
      priceComparable: true,
      judgment: count >= 5 ? '단지명·건물명 후보 기준 거래가 여러 건 확인되었습니다. 그래도 동·층·전용면적 매칭은 별도 확인해야 합니다.' : '단지명·건물명 후보 거래가 일부 확인되지만 표본 수가 적어 동·층·전용면적 재확인이 필요합니다.',
      comparison: '',
    };

    const regionText = meta.umdApplied
      ? `행정동(${meta.umd})`
      : (clean(meta.sgg) ? `시군구(${clean(meta.sgg)})` : '시군구/법정동');
    return {
      level: 'regional',
      label: `지역 참고시세 · ${regionText}${sampleText ? ` · ${sampleText}` : ''}`,
      priceComparable: false,
      judgment: meta.umdApplied
        ? `행정동(${meta.umd}) 단위 거래이며 동일 단지 확정값이 아닙니다${sampleText ? `(${sampleText} ${count}건)` : `(표본 ${count}건)`}.`
        : `${regionText} 단위 거래이며 동일 단지 확정값이 아닙니다${sampleText ? `(${sampleText} ${count}건)` : `(표본 ${count}건)`}.`,
      comparison: '지역 평균가 기준 참고값입니다. 동일 단지·동·층·전용면적 매칭 전까지 최종 입찰가 판단에는 직접 반영하지 마세요.',
    };
  }

  function auctionTradeComparison(stats, scope) {
    const minBidWon = auctionMinBidWon();
    const avgTradeWon = Number(stats.avgPrice || 0) * 10000;
    const minTradeWon = Number(stats.minPrice || 0) * 10000;
    const avgRatio = minBidWon && avgTradeWon ? (minBidWon / avgTradeWon) * 100 : 0;
    const minRatio = minBidWon && minTradeWon ? (minBidWon / minTradeWon) * 100 : 0;

    let judgment = scope?.comparison || '실거래 표본 또는 경매 최저가가 부족해 가격 참고 메모를 만들지 않습니다.';
    if (scope?.priceComparable && minBidWon && avgRatio > 0) {
      if (avgRatio <= 70) judgment = '경매 최저가가 동일 단지·건물 후보 평균 거래금액보다 낮게 표시됩니다. 권리·명도·수리비 확인 전에는 참고 비율로만 보세요.';
      else if (avgRatio <= 90) judgment = '경매 최저가가 동일 단지·건물 후보 평균 거래금액의 중간 범위에 있습니다. 비용 반영 후 별도 입찰가 검토가 필요합니다.';
      else judgment = '경매 최저가가 동일 단지·건물 후보 평균 거래금액에 근접하거나 높게 표시됩니다. 비용과 원본 조건을 먼저 재확인하세요.';
    }

    return {
      minBidWon,
      avgTradeWon,
      minTradeWon,
      avgRatio,
      minRatio,
      judgment,
      priceComparable: Boolean(scope?.priceComparable),
      scopeLabel: scope?.label || '-',
      scopeLevel: scope?.level || 'none',
    };
  }

  function areaReferenceText(stats) {
    if (stats.minArea && stats.maxArea) {
      return `${stats.minArea.toFixed(2)}㎡ ~ ${stats.maxArea.toFixed(2)}㎡ 표본입니다. 대상 물건 전용면적과 일치하는지 확인하세요.`;
    }
    return '전용면적 표본이 부족합니다. 대상 물건 면적과 직접 매칭하지 마세요.';
  }

  function complexReferenceText(scope) {
    if (scope.level === 'specific') return '단지명·건물명 후보 적용 · 동·층·전용면적 재확인 필요';
    if (scope.level === 'regional') return '동일 단지 여부 미확인 · 법정동/행정구역 단위 참고';
    return '동일 단지 여부 미확인';
  }

  function scopeTone(scope) {
    if (scope.level === 'specific') return 'ok';
    if (scope.level === 'regional') return 'warn';
    return 'danger';
  }

  function renderTradeSummaryBand(scope, comparison, stats) {
    const countText = stats.count ? `${stats.count}건 표본` : '표본 없음';
    return `
      <div class="v2-decision-strip ${scopeTone(scope)}">
        <span>${esc(`${scope.label} · ${countText}`)}</span>
        <strong>${esc(scope.judgment)}</strong>
        <small>${esc(comparison.judgment)}</small>
      </div>
    `;
  }

  function renderStatsSummary(trades, result, meta = {}) {
    const stats = tradeStats(trades);
    const scope = tradeScope(result, trades, meta);
    const comparison = auctionTradeComparison(stats, scope);
    const avgRatioLabel = comparison.avgRatio ? `${comparison.avgRatio.toFixed(1)}%${comparison.priceComparable ? '' : ' · 참고'}` : '-';
    const minRatioLabel = comparison.minRatio ? `${comparison.minRatio.toFixed(1)}%${comparison.priceComparable ? '' : ' · 참고'}` : '-';
    return `
      ${renderTradeSummaryBand(scope, comparison, stats)}
      <div class="v2-grid compact">
        ${info('비교 표본', meta.scopeLabel ? `${meta.scopeLabel} · ${stats.count}건 (원본 ${meta.total || stats.count}건)` : `${stats.count}건`, 'wide')}
        ${info('동일 단지 여부', complexReferenceText(scope), 'wide')}
        ${info('면적 매칭 주의', areaReferenceText(stats), 'wide')}
        ${info('경매 최저가', formatWon(comparison.minBidWon))}
        ${info('평균 거래금액', comparison.avgTradeWon ? formatWon(comparison.avgTradeWon) : '-')}
        ${info('최저가/평균가 참고비율', avgRatioLabel)}
        ${info('최저가/최저거래 참고비율', minRatioLabel)}
        ${info('표본 수', `${stats.count}건`)}
        ${info('최저 거래금액', formatManwon(stats.minPrice))}
        ${info('최고 거래금액', formatManwon(stats.maxPrice))}
        ${info('평균 거래금액(만원)', formatManwon(stats.avgPrice))}
        ${info('전용면적 범위', stats.minArea && stats.maxArea ? `${stats.minArea.toFixed(2)}㎡ ~ ${stats.maxArea.toFixed(2)}㎡` : '-')}
      </div>
    `;
  }

  function renderWaiting(reason, location = null) {
    return `
      <section class="v2-result-card" id="${CARD_ID}">
        <span class="v2-badge">실거래가 참고지표</span>
        <h3>국토부 실거래가 조회 대기</h3>
        <p class="v2-note">${esc(reason)}</p>
        <div class="v2-grid compact">
          ${info('현재 상태', '입지 기초정보 필요')}
          ${info('필요 데이터', '법정동코드 LAWD_CD')}
          ${info('조회 방식', '최근 계약월 순차 조회')}
          ${info('보안 구조', '서버 프록시 사용')}
          ${info('법정동코드', location?.bCode || '-', 'wide')}
        </div>
        <p class="v2-note">입지 기초정보 카드에서 주소 좌표와 법정동코드가 확인되면 이 카드가 자동으로 실거래가 결과 카드로 바뀝니다.</p>
      </section>
    `;
  }

  function renderLoading(location) {
    return `
      <section class="v2-result-card" id="${CARD_ID}">
        <div class="v2-loading"><span class="v2-spinner"></span><div><h3>실거래가 기초 조회 중</h3><p class="v2-note">법정동코드 기준으로 최근 계약월 실거래가를 확인하고 있습니다. API 키는 서버에서만 사용됩니다.</p></div></div>
        <p class="v2-note">법정동코드: ${esc(location?.bCode || '-')}</p>
      </section>
    `;
  }

  function renderError(message, location) {
    return `
      <section class="v2-result-card" id="${CARD_ID}">
        <span class="v2-badge">실거래가 참고지표</span>
        <h3>실거래가 조회 확인 필요</h3>
        <p class="v2-note">${esc(message)}</p>
        <div class="v2-grid compact">
          ${info('법정동코드', location?.bCode || '-')}
          ${info('LAWD_CD', lawdCdFromLocation(location) || '-')}
          ${info('보안 구조', '서버 프록시 사용')}
        </div>
      </section>
    `;
  }

  function tradeDate(trade) {
    const y = clean(trade.dealYear);
    const m = clean(trade.dealMonth).padStart(2, '0');
    const d = clean(trade.dealDay).padStart(2, '0');
    return [y, m, d].filter(Boolean).join('.');
  }

  function renderTradeRows(trades, months = TRADE_SEARCH_DEFAULT_MONTHS) {
    if (!trades.length) return `<p class="v2-note">최근 ${esc(String(months))}개월 기준 표시 가능한 실거래가가 없습니다. 아래 <b>기간 확대</b> 또는 <b>단지명 필터 해제</b> 버튼으로 다시 조회할 수 있습니다.</p>`;
    return `
      <div class="v2-detail-table-wrap">
        <table class="v2-detail-table">
          <thead><tr><th>유형</th><th>단지/건물</th><th>거래일</th><th>거래금액</th><th>전용면적</th><th>층</th></tr></thead>
          <tbody>
            ${trades.slice(0, 10).map((trade) => `
              <tr>
                <td>${esc(trade.tradeTypeLabel || trade.tradeType || '-')}</td>
                <td>${esc(trade.aptName || '-')}</td>
                <td>${esc(tradeDate(trade) || '-')}</td>
                <td>${esc(trade.dealAmount || '-')}</td>
                <td>${esc(trade.area || '-')}</td>
                <td>${esc(trade.floor || '-')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderTypeSummary(types = []) {
    if (!types.length) return '-';
    return types.map((t) => `${esc(t.label || t.type || '-')}: ${Number(t.filteredCount || 0)}건`).join(' / ');
  }

  // ── 거래 활발도 · 주력 수요층 · 사건번호 연도 힌트 ─────────────────────────
  function formatCount(value) {
    const n = Number(value || 0);
    return Number.isFinite(n) ? Math.round(n).toLocaleString('ko-KR') : '0';
  }

  function formatKoreanMoney(wonValue) {
    const n = Math.round(Number(wonValue || 0));
    if (!n || n <= 0) return '-';
    const eok = Math.floor(n / 100_000_000);
    const man = Math.round((n % 100_000_000) / 10_000);
    if (eok > 0) return man > 0 ? `${eok}억 ${man.toLocaleString('ko-KR')}만원` : `${eok}억원`;
    return `${man.toLocaleString('ko-KR')}만원`;
  }

  function stateCaseIdentity() {
    const state = appState();
    const report = state?.report || {};
    const raw = state?.raw || {};
    const basic = raw.basic || {};
    const court = clean(report.court || raw.court || '');
    const caseNo = clean(report.case || report.caseNo || raw.caseNo || basic['사건번호'] || '');
    const itemNo = clean(report.itemNo || raw.selectedItemNo || basic['물건번호'] || '').replace(/[^0-9]/g, '');
    const base = [court, caseNo].filter(Boolean).join(':') || 'unknown';
    const canonical = window.__auctionItemScope?.fromSource?.({ court, caseNo, itemNo })?.key || '';
    return { court, caseNo, itemNo, caseKey: canonical || (itemNo ? `${base}#${itemNo}` : base) };
  }

  function loadBidPlanValues() {
    try {
      const { caseKey } = stateCaseIdentity();
      const raw = localStorage.getItem(`${BID_PLAN_STORAGE_PREFIX}${caseKey}`);
      if (!raw || !raw.trim().startsWith('{')) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function readSessionArea(caseKey) {
    try {
      return sessionStorage.getItem(`${ACTIVITY_AREA_PREFIX}${caseKey}`) || '';
    } catch (_) {
      return '';
    }
  }

  function saveSessionArea(caseKey, value) {
    try {
      const cleaned = clean(value);
      if (cleaned) sessionStorage.setItem(`${ACTIVITY_AREA_PREFIX}${caseKey}`, cleaned);
      else sessionStorage.removeItem(`${ACTIVITY_AREA_PREFIX}${caseKey}`);
    } catch (_) {}
  }

  function readSessionSubject(caseKey) {
    try {
      const raw = sessionStorage.getItem(`${ACTIVITY_SUBJECT_PREFIX}${caseKey}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        buildYear: clean(parsed?.buildYear || ''),
        floor: clean(parsed?.floor || ''),
      };
    } catch (_) {
      return { buildYear: '', floor: '' };
    }
  }

  function saveSessionSubject(caseKey, patch) {
    try {
      const next = { ...readSessionSubject(caseKey), ...patch };
      const hasValue = clean(next.buildYear) || clean(next.floor);
      if (hasValue) sessionStorage.setItem(`${ACTIVITY_SUBJECT_PREFIX}${caseKey}`, JSON.stringify(next));
      else sessionStorage.removeItem(`${ACTIVITY_SUBJECT_PREFIX}${caseKey}`);
    } catch (_) {}
  }

  function readSessionUmd(lawdCd) {
    try {
      return sessionStorage.getItem(`${ACTIVITY_UMD_PREFIX}${lawdCd}`) || '';
    } catch (_) {
      return '';
    }
  }

  function saveSessionUmd(lawdCd, value) {
    try {
      const cleaned = clean(value);
      if (cleaned) sessionStorage.setItem(`${ACTIVITY_UMD_PREFIX}${lawdCd}`, cleaned);
      else sessionStorage.removeItem(`${ACTIVITY_UMD_PREFIX}${lawdCd}`);
    } catch (_) {}
  }

  function preferredTradeType() {
    const support = tradeSupport();
    return ['apt', 'officetel', 'rh'].includes(support.preferred) ? support.preferred : 'all';
  }

  // 물건 용도를 여러 저장 소스(기본정보·선택 물건·매각기일 후보·저장 후보)에서 모아 판단한다.
  // 단건 조회의 물건종별이 '부동산'처럼 뭉뚱그려져도 후보의 용도(예: 근린생활시설)가 있으면 함께 본다.
  function usageText() {
    const st = appState();
    const raw = st?.raw || {};
    const basic = raw.basic || {};
    const parts = [basic['물건종별'], basic['물건종류'], basic['용도'], basic['물건명']];
    const selected = raw.selectedItem || {};
    parts.push(selected.usage, selected.dspslUsgNm);
    if (Array.isArray(raw.items) && raw.selectedItemNo) {
      const hit = raw.items.find((item) => clean(item?.itemNo) === clean(raw.selectedItemNo));
      if (hit) parts.push(hit.usage, hit.dspslUsgNm);
    }
    const { court, caseNo, itemNo } = stateCaseIdentity();
    const pickApi = window.__auctionPick;
    const matches = (entry) => {
      if (!entry || typeof entry !== 'object') return false;
      if (pickApi?.sameCaseIdentity) return pickApi.sameCaseIdentity(entry, { court, caseNo, itemNo });
      return clean(entry.caseNo) === caseNo && (!itemNo || !entry.itemNo || clean(entry.itemNo) === itemNo);
    };
    try {
      const candidate = JSON.parse(sessionStorage.getItem(DATE_CANDIDATE_KEY) || 'null');
      if (matches(candidate)) parts.push(candidate.usage);
    } catch (_) {}
    try {
      const saved = JSON.parse(localStorage.getItem(SAVED_CANDIDATES_KEY) || '[]');
      if (Array.isArray(saved)) saved.filter(matches).forEach((entry) => parts.push(entry.usage));
    } catch (_) {}
    try {
      const stack = JSON.parse(sessionStorage.getItem(CANDIDATE_STACK_KEY) || '[]');
      if (Array.isArray(stack)) stack.filter(matches).forEach((entry) => parts.push(entry.usage));
    } catch (_) {}
    return parts.map(clean).filter(Boolean).join(' ');
  }

  // 물건 용도별로 실거래 데이터와 검토 기준을 분리한다.
  // apartment/officetel/villa/detached만 국토부 주택 실거래를 적용하고,
  // 상업·근린·토지·공장에는 아파트 기준(연 300건·가격대 미스매치)을 절대 적용하지 않는다.
  function tradeSupport() {
    const text = usageText();
    const joint = text.replace(/\s+/g, '');
    const basic = basicInfo();
    const usageLabel = clean(basic['물건종별']) || clean(basic['용도']) || clean(appState()?.raw?.selectedItem?.usage) || '해당 용도';
    // window.__auctionPropertyTypes가 없는 환경(단위 테스트)에서도 같은 기준으로 분류한다.
    let cls = window.__auctionPropertyTypes?.classify ? window.__auctionPropertyTypes.classify(text) : 'other';
    if (cls === 'other') {
      if (/아파트/.test(joint)) cls = 'apartment';
      else if (/오피스텔/.test(joint)) cls = 'officetel';
      else if (/다세대|빌라|연립|도시형생활주택|공동주택/.test(joint)) cls = 'villa';
      else if (/단독|다가구|전원주택/.test(joint) || joint === '주택') cls = 'detached';
      else if (/상가|근린|점포|판매|업무시설|사무실|숙박|생활시설/.test(joint)) cls = 'commercial';
      else if (/토지|대지|전답|임야|과수원|도로|잡종지|목장용지|농지/.test(joint) || joint === '전' || joint === '답') cls = 'land';
      else if (/공장|창고|산업|물류/.test(joint)) cls = 'industrial';
    }
    if (cls === 'apartment') return { supported: true, preferred: 'apt', category: 'apartment', label: '아파트', usageLabel };
    if (cls === 'officetel') return { supported: true, preferred: 'officetel', category: 'officetel', label: '오피스텔', usageLabel };
    if (cls === 'villa') return { supported: true, preferred: 'rh', category: 'villa', label: '연립·다세대', usageLabel };
    if (cls === 'detached') return { supported: true, preferred: 'rh', category: 'detached', label: '단독·다가구', usageLabel };
    if (cls === 'commercial' || cls === 'land' || cls === 'industrial') {
      return { supported: false, preferred: 'unsupported', category: cls, label: usageLabel, usageLabel, reason: UNSUPPORTED_USAGE_HINTS[cls] };
    }
    if (/주거용건물/.test(joint)) return { supported: true, preferred: 'rh', category: 'villa', label: '주거용건물', usageLabel };
    return { supported: null, preferred: 'unknown', category: 'other', label: '용도 미확인', usageLabel };
  }

  function pickActivitySummary(activity) {
    const summaries = activity?.summary || {};
    const preferred = preferredTradeType();
    if (preferred !== 'all' && summaries[preferred]?.validCount > 0) {
      return { key: preferred, label: TRADE_TYPE_LABELS[preferred], summary: summaries[preferred], fallback: false };
    }
    // 용도를 모를 때는 서로 다른 자산군을 섮지 않고, 거래가 가장 많은 유형을 고른다.
    const candidates = ['rh', 'apt', 'officetel']
      .filter((key) => summaries[key]?.validCount > 0)
      .sort((a, b) => (summaries[b].validCount || 0) - (summaries[a].validCount || 0));
    if (candidates.length) {
      const key = candidates[0];
      return { key, label: TRADE_TYPE_LABELS[key], summary: summaries[key], fallback: preferred !== 'all' && preferred !== key };
    }
    if (summaries.all?.validCount > 0) {
      return { key: 'all', label: TRADE_TYPE_LABELS.all, summary: summaries.all, fallback: preferred !== 'all' };
    }
    return null;
  }

  function readActivityCache(cacheKey) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(ACTIVITY_STORAGE_KEY) || 'null');
      if (!cached?.data) return null;
      if (clean(cached.cacheKey) !== clean(cacheKey)) return null;
      return cached.data;
    } catch (_) {
      return null;
    }
  }

  function writeActivityCache(cacheKey, data) {
    try {
      sessionStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify({ cacheKey, savedAt: new Date().toISOString(), data }));
    } catch (_) {}
  }

  function buildActivityQuery(lawdCd, subject = {}) {
    const params = new URLSearchParams({ lawdCd, months: String(ACTIVITY_MONTHS) });
    if (clean(subject.umdNm)) params.set('umdNm', clean(subject.umdNm));
    if (Number(subject.area) > 0) params.set('area', String(Number(subject.area)));
    if (Number(subject.buildYear) > 0) params.set('buildYear', String(Math.round(Number(subject.buildYear))));
    if (subject.floor !== '' && subject.floor !== null && subject.floor !== undefined && Number.isFinite(Number(subject.floor))) params.set('floor', String(Math.round(Number(subject.floor))));
    if (clean(subject.similarType)) params.set('similarType', clean(subject.similarType));
    if (clean(subject.aptName)) params.set('aptName', clean(subject.aptName));
    return params;
  }

  function activityCacheKey(lawdCd, subject = {}) {
    return buildActivityQuery(lawdCd, subject).toString();
  }

  async function fetchActivity(lawdCd, subject = {}) {
    const params = buildActivityQuery(lawdCd, subject);
    const res = await fetch(`/api/molit/activity?${params.toString()}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error || data.ok === false) throw new Error(data.error || data.detail || '거래 활발도 조회에 실패했습니다.');
    return data;
  }

  function parseCaseYearHintLocal(caseNo) {
    const match = clean(caseNo).match(/((?:19|20)\d{2})\s*타경/);
    if (!match) return { badge: '연도 미확인', tone: 'muted', text: '감정 시점 연도 확인' };
    const year = Number(match[1]);
    if (year === 2021 || year === 2022) return { badge: `${year}타경`, tone: 'warn', text: '폭등기 감정 시점 주의 — 현 시세 대조 필수' };
    if (year === 2023) return { badge: `${year}타경`, tone: 'info', text: '조정기 감정 시점' };
    if (year === 2025 || year === 2026) return { badge: `${year}타경`, tone: 'info', text: '최근 감정 시점 — 향후 시세 변동 유의' };
    return { badge: `${year}타경`, tone: 'muted', text: '감정 시점 연도 확인' };
  }

  function yearHintHtml() {
    const { caseNo } = stateCaseIdentity();
    const hint = window.__auctionBidPlan?.parseCaseYearHint?.(caseNo) || parseCaseYearHintLocal(caseNo);
    return `<div class="v2-year-hint ${esc(hint.tone)}" data-year-hint="molit"><strong>${esc(hint.badge)}</strong><span>${esc(hint.text)}</span></div>`;
  }

  function floorNumber(value) {
    const text = clean(value).replace(/층$/, '');
    if (!text) return '';
    const n = Number(text.replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) ? String(Math.round(n)) : '';
  }

  function subjectContext() {
    const basic = basicInfo();
    const plan = loadBidPlanValues();
    const planSale = moneyNumber(plan.expectedSalePrice);
    const appraisal = moneyNumber(basic['감정평가액'] || basic['감정가']);
    const priceWon = planSale > 0 ? planSale : appraisal;
    const priceLabel = planSale > 0
      ? `예상 매도가 ${formatKoreanMoney(planSale)}`
      : (appraisal > 0 ? `감정가 ${formatKoreanMoney(appraisal)}` : '기준가 미확인');
    const { caseKey } = stateCaseIdentity();
    const planArea = areaNumber(plan.exclusiveArea);
    const savedArea = areaNumber(readSessionArea(caseKey));
    const area = planArea > 0 ? planArea : savedArea;
    const areaSource = planArea > 0 ? '입찰가 계산 입력값' : (savedArea > 0 ? '직접 입력' : '');
    // 건축년도·층: 기본정보에 있으면 우선 쓰고, 없으면 직접 입력값(세션 저장)을 쓴다.
    const extra = readSessionSubject(caseKey);
    const basicYearText = clean(basic['건축년도'] || basic['사용승인일'] || basic['사용년도'] || '');
    const basicYearMatch = basicYearText.match(/(?:19|20)\d{2}/);
    const basicYear = basicYearMatch ? basicYearMatch[0] : '';
    const basicFloor = floorNumber(basic['층'] || basic['해당층'] || '');
    const buildYear = basicYear || extra.buildYear;
    const buildYearSource = basicYear ? '기본정보' : (extra.buildYear ? '직접 입력' : '');
    const floor = basicFloor !== '' ? basicFloor : extra.floor;
    const floorSource = basicFloor !== '' ? '기본정보' : (extra.floor !== '' ? '직접 입력' : '');
    return {
      priceWon, priceLabel, area, areaSource, planArea, caseKey,
      buildYear, buildYearSource, floor, floorSource,
    };
  }

  function activitySubjectParams(context) {
    const preferred = preferredTradeType();
    return {
      umdNm: readSessionUmd(lawdCdFromLocation(loadLocation())),
      area: context.area > 0 ? context.area : '',
      buildYear: context.buildYear || '',
      floor: context.floor !== '' ? context.floor : '',
      similarType: preferred !== 'all' ? preferred : '',
      aptName: candidateName(loadLocation()),
    };
  }

  function nearShare(values, center, tolerance) {
    if (!Array.isArray(values) || !values.length || !(center > 0)) return null;
    const low = center * (1 - tolerance);
    const high = center * (1 + tolerance);
    return values.filter((value) => value >= low && value <= high).length / values.length;
  }

  function evaluateMismatch(summary, subject) {
    const warnings = [];
    if (!summary || !summary.validCount) return { priceMismatch: false, areaMismatch: false, warnings };
    const priceShare = subject.priceWon > 0 ? nearShare(summary.filteredPrices, subject.priceWon, MISMATCH_PRICE_TOLERANCE) : null;
    const areaShare = subject.area > 0 ? nearShare(summary.filteredAreas, subject.area, MISMATCH_AREA_TOLERANCE) : null;
    if (summary.sufficient && priceShare !== null && priceShare < MISMATCH_MIN_SHARE) {
      warnings.push(`가격대 미스매치 주의: 이 물건의 ${subject.priceLabel} 기준 최근 거래 표본의 10% 미만 구간입니다(주력 ${summary.priceMode?.label || '-'} · 중간값 ${formatKoreanMoney(summary.medianPriceWon)}).`);
    }
    if (summary.sufficient && areaShare !== null && areaShare < MISMATCH_MIN_SHARE) {
      warnings.push(`전용면적 미스매치 주의: ${subject.area}㎡는 이 동네 주력 면적대(${summary.areaMode?.label || '-'})와 거리가 있습니다.`);
    }
    return { priceShare, areaShare, priceMismatch: warnings.some((w) => w.startsWith('가격대')), areaMismatch: warnings.some((w) => w.startsWith('전용면적')), warnings };
  }

  function renderMismatchLines(summary) {
    const context = subjectContext();
    const mismatch = evaluateMismatch(summary, context);
    const basis = `비교 기준: ${context.priceLabel}${context.area > 0 ? ` · ${context.area}㎡${context.areaSource ? ` (${context.areaSource})` : ''}` : ' · 전용면적 미입력'}`;
    let body;
    if (mismatch.warnings.length) {
      body = mismatch.warnings.map((warning) => `<div class="v2-mismatch-warning">⚠ ${esc(warning)}</div>`).join('');
    } else if (summary.sufficient && context.priceWon > 0 && context.area > 0) {
      body = '<p class="v2-note">현재 물건의 가격·전용면적이 동네 주력 거래 분포 안에 있습니다.</p>';
    } else if (!context.area) {
      body = '<p class="v2-note">이 물건의 전용면적을 입력하면 동네 주력 면적대와의 미스매치 여부를 안내합니다.</p>';
    } else {
      body = '<p class="v2-note">가격·전용면적을 확인하면 동네 주력 수요층과의 미스매치 여부를 안내합니다.</p>';
    }
    return `<p class="v2-note">${esc(basis)}</p>${body}`;
  }

  function renderMismatchControls() {
    const context = subjectContext();
    const areaPart = context.planArea > 0
      ? `<p class="v2-note">이 물건 전용면적: ${esc(context.planArea)}㎡ (입찰가 계산 입력값)</p>`
      : `
      <label class="v2-field v2-molit-area-field">
        <span>이 물건 전용면적(㎡) — 미스매치 확인</span>
        <input id="v2MolitAreaInput" class="v2-input" inputmode="decimal" placeholder="예: 49.5" value="${esc(context.area > 0 ? String(context.area) : '')}">
      </label>
    `;
    const yearPlaceholder = context.buildYearSource === '기본정보' ? '기본정보 값 사용 중' : '예: 2016 (비우면 연식 조건 제외)';
    const floorPlaceholder = context.floorSource === '기본정보' ? '기본정보 값 사용 중' : '예: 3 (비우면 층 조건 제외)';
    return `${areaPart}
      <label class="v2-field v2-molit-subject-field">
        <span>이 물건 건축년도 — 유사 거래 연식 ±5년</span>
        <input id="v2MolitBuildYearInput" class="v2-input" inputmode="numeric" placeholder="${esc(yearPlaceholder)}" value="${esc(context.buildYearSource === '기본정보' ? '' : context.buildYear || '')}" ${context.buildYearSource === '기본정보' ? 'disabled' : ''}>
      </label>
      <label class="v2-field v2-molit-subject-field">
        <span>이 물건 층 — 유사 거래 층 ±1</span>
        <input id="v2MolitFloorInput" class="v2-input" inputmode="numeric" placeholder="${esc(floorPlaceholder)}" value="${esc(context.floorSource === '기본정보' ? '' : context.floor || '')}" ${context.floorSource === '기본정보' ? 'disabled' : ''}>
      </label>
    `;
  }

  function renderMismatchBlock(summary) {
    return `
      <div id="v2MolitMismatch" class="v2-mismatch-box">
        <div id="v2MolitMismatchLines">${renderMismatchLines(summary)}</div>
        <div id="v2MolitMismatchControls">${renderMismatchControls()}</div>
      </div>
    `;
  }

  function renderActivityBins(title, bins, modeKey) {
    const max = Math.max(1, ...bins.map((bin) => Number(bin.count || 0)));
    return `
      <div class="v2-activity-dist">
        <h5>${esc(title)}</h5>
        <ul>
          ${bins.map((bin) => {
            const width = Math.round((Number(bin.count || 0) / max) * 100);
            return `<li class="${bin.key === modeKey ? 'is-mode' : ''}">
              <span class="v2-activity-bin-label">${esc(bin.label)}</span>
              <span class="v2-activity-bar"><i style="width:${width}%"></i></span>
              <span class="v2-activity-bin-count">${esc(formatCount(bin.count))}건 (${esc(bin.share)}%)</span>
            </li>`;
          }).join('')}
        </ul>
      </div>
    `;
  }

  function renderActivityPending() {
    const support = tradeSupport();
    if (support.supported === false) return renderActivityUnsupported(support);
    return `
      <section class="v2-activity-section">
        <h4>거래 활발도 · 주력 수요층</h4>
        <p class="v2-note">법정동 전체 최근 ${ACTIVITY_MONTHS}개월 국토부 실거래가를 모아 거래 활발도와 주력 가격대·전용면적대를 계산합니다.</p>
      </section>
    `;
  }

  function renderActivityUnsupported(support) {
    return `
      <section class="v2-activity-section" id="v2MolitActivityUnsupported">
        <h4>거래 활발도 · 주력 수요층</h4>
        <div class="v2-decision-strip warn">
          <span>${esc(`${support.usageLabel} · 주택 실거래 기준 미지원`)}</span>
          <strong>별도 확인 필요</strong>
          <small>${esc(support.reason || '국토부 주택 실거래 데이터를 이 물건 용도에 적용하지 않습니다.')} 거래 활발도(연 300건 기준)·가격대/면적대 미스매치 판정도 산출하지 않습니다.</small>
        </div>
      </section>
    `;
  }

  function renderUnsupportedTradeCard(support, location) {
    return `
      <section class="v2-result-card" id="${CARD_ID}" data-molit-unsupported="${esc(support.category)}">
        <span class="v2-badge">실거래가 참고지표</span>
        <h3>주택 실거래 데이터 미지원</h3>
        <div class="v2-decision-strip warn">
          <span>${esc(`${support.usageLabel} · 아파트·오피스텔·연립·다세대 기준 미지원`)}</span>
          <strong>별도 확인 필요</strong>
          <small>${esc(support.reason || '')} 국토부 주택 실거래 데이터를 이 물건에 적용해 거래량·가격 분포를 판단하지 않습니다.</small>
        </div>
        <div class="v2-grid compact">
          ${info('물건 용도', support.usageLabel)}
          ${info('지원 데이터', '아파트 · 오피스텔 · 연립·다세대')}
          ${info('법정동코드', location?.bCode || '-')}
        </div>
        <p class="v2-note">상업·근린·토지·공장 물건의 시세는 상권·임대료·공시지가 등 별도 자료로 확인해야 합니다. (별도 확인 필요)</p>
        <div class="v2-molit-activity-wrap" id="v2MolitActivity">${renderActivityUnsupported(support)}</div>
      </section>
    `;
  }

  function renderSampleNotice() {
    return `
      <section class="v2-result-card" id="${CARD_ID}" data-molit-sample="1">
        <span class="v2-badge">실거래가 참고지표</span>
        <h3>체험용 샘플 — 실거래가 API를 호출하지 않습니다</h3>
        <p class="v2-note">샘플은 실제 주소가 아니어서 국토부 실거래가·거래 활발도 API를 호출하지 않습니다. 실제 물건을 조회하면 법정동코드 기준으로 자동으로 실거래가를 확인합니다.</p>
        <div class="v2-molit-activity-wrap" id="v2MolitActivity"><p class="v2-note">샘플 모드에서는 거래 활발도 조회를 생략합니다.</p></div>
      </section>
    `;
  }

  function renderUmdFilter(data) {
    const list = Array.isArray(data?.umdList) ? data.umdList : [];
    if (list.length < 2) return '';
    const selected = clean(data?.umdNm || '');
    const totalCount = list.reduce((sum, row) => sum + Number(row.count || 0), 0);
    return `
      <label class="v2-field v2-molit-umd-field">
        <span>법정동 선택 — 선택한 동만 집계 (동별 분해·필터)</span>
        <select id="v2MolitUmdSelect" class="v2-input">
          <option value="" ${selected === '' ? 'selected' : ''}>법정동 전체 (${esc(formatCount(totalCount))}건)</option>
          ${list.map((row) => `<option value="${esc(row.umdNm)}" ${clean(row.umdNm) === selected ? 'selected' : ''}>${esc(row.umdNm)} (${esc(formatCount(row.count))}건)</option>`).join('')}
        </select>
      </label>
    `;
  }

  function renderUmdBreakdown(data) {
    const list = Array.isArray(data?.umdList) ? data.umdList : [];
    if (!list.length) return '';
    const selected = clean(data?.umdNm || '');
    const rows = list.slice(0, 12).map((row) => {
      const active = clean(row.umdNm) === selected;
      const meta = [
        `${formatCount(row.count)}건`,
        `중간값 ${formatKoreanMoney(row.medianPriceWon)}`,
        row.priceMode ? `주력 ${row.priceMode.label}` : '',
        row.ageMode ? `연식 ${row.ageMode.label}` : '',
      ].filter(Boolean).join(' · ');
      return `<li class="${active ? 'is-active' : ''}" data-umd-row="${esc(row.umdNm)}">
        <span class="v2-umd-name">${esc(row.umdNm)}${active ? ' · 선택' : ''}</span>
        <span class="v2-umd-meta">${esc(meta)}</span>
      </li>`;
    }).join('');
    const more = list.length > 12 ? `<p class="v2-note">상위 12개 법정동만 표시합니다(전체 ${esc(formatCount(list.length))}개).</p>` : '';
    return `
      <div class="v2-umd-breakdown">
        <h5>법정동별 거래 분해</h5>
        <ul class="v2-umd-breakdown-list">${rows}</ul>
        ${more}
      </div>
    `;
  }

  function renderSimilarBlock(data) {
    const sim = data?.similar;
    if (!sim) return '';
    if (!sim.available) {
      return `
        <div class="v2-similar-box" id="v2MolitSimilar">
          <h5>유사 거래 기반 예상 매도가</h5>
          <p class="v2-note">${esc(sim.reason || '물건 전용면적·건축연도·층을 입력하면 유사 거래를 찾아 예상 매도가를 제안합니다.')}</p>
        </div>
      `;
    }
    const tag = sim.relaxed ? '<em class="v2-similar-relaxed">완화 조건</em>' : '<em>엄격 조건</em>';
    const median = formatKoreanMoney(sim.medianWon);
    const avg = formatKoreanMoney(sim.avgWon);
    const range = `${formatKoreanMoney(sim.minWon)} ~ ${formatKoreanMoney(sim.maxWon)}`;
    return `
      <div class="v2-similar-box" id="v2MolitSimilar">
        <h5>유사 거래 기반 예상 매도가 ${tag}</h5>
        <div class="v2-similar-values">
          <span><small>유사 거래</small><b>${esc(formatCount(sim.count))}건</b></span>
          <span><small>중앙값(제안)</small><b>${esc(median)}</b></span>
          <span><small>평균</small><b>${esc(avg)}</b></span>
          <span><small>범위</small><b>${esc(range)}</b></span>
        </div>
        <p class="v2-note">${esc(sim.note || '')}</p>
        <div class="v2-cta-row">
          <button type="button" class="v2-secondary-btn" data-molit-suggest="similar">목표 매도가에 중앙값 ${esc(median)} 반영</button>
        </div>
        <p class="v2-note" id="v2MolitSimilarApplyNote">입찰가 단계의 '유사 거래 반영' 버튼과 같은 값입니다.</p>
      </div>
    `;
  }

  function renderActivity(data) {
    const support = tradeSupport();
    if (support.supported === false) return renderActivityUnsupported(support);
    const picked = pickActivitySummary(data);
    if (!picked) {
      return `
        <section class="v2-activity-section">
          <h4>거래 활발도 · 주력 수요층</h4>
          ${yearHintHtml()}
          ${renderUmdFilter(data)}
          <p class="v2-note">최근 ${esc(data.months || ACTIVITY_MONTHS)}개월 법정동 전체 실거래 표본이 부족해 거래 활발도·주력 수요층을 계산하지 못했습니다. 표본이 쌓이면 다시 확인하세요.</p>
          ${renderUmdBreakdown(data)}
          ${renderSimilarBlock(data)}
        </section>
      `;
    }
    const summary = picked.summary;
    const tone = summary.level === 'active' ? 'ok' : (summary.level === 'moderate' ? 'warn' : 'danger');
    const thresholdLabel = summary.annualizedThresholdMet ? '연 300건 기준 통과' : '연 300건 기준 미달';
    const canceledCount = Number(summary.canceledCount || 0);
    const outlierCount = Math.max(0, Number(summary.excludedCount || 0) - canceledCount);
    const detail = `${picked.label} 기준 · 해제거래 제외 ${esc(formatCount(canceledCount))}건 · 이상치 제외 ${esc(formatCount(outlierCount))}건 · 원거래 ${esc(formatCount(summary.totalRaw))}건`;
    const note = summary.sufficient
      ? (summary.annualizedThresholdMet ? '단기 매도 관점에서 거래 기회가 충분한 편으로 볼 수 있는 표본입니다.' : '거래량이 적은 지역은 매도에 시간이 걸릴 수 있어 보유 기간·매도 계획을 함께 확인하세요.')
      : '표본이 10건 미만이면 참고용으로만 보세요.';
    const fallbackNote = picked.fallback ? `<p class="v2-note">물건 종별(${esc(TRADE_TYPE_LABELS[preferredTradeType()] || '')}) 표본이 적어 전체 유형 기준으로 대신 계산했습니다.</p>` : '';
    const umdNote = clean(data?.umdNm)
      ? `<p class="v2-note">법정동 필터: ${esc(data.umdNm)}만 집계한 결과입니다.</p>`
      : '';
    const dealing = summary.dealing || { directCount: 0, brokeredCount: 0 };
    const ageModeLabel = summary.ageMode ? `${summary.ageMode.label} (${summary.ageMode.share}%)` : '-';
    const ageKnownLabel = `${formatCount(summary.ageKnownCount || 0)}건${Number(summary.ageUnknownCount || 0) > 0 ? ` · 연식 미상 ${formatCount(summary.ageUnknownCount)}건` : ''}`;
    return `
      <section class="v2-activity-section">
        <h4>거래 활발도 · 주력 수요층</h4>
        <p class="v2-note">국토부 실거래가 최근 ${esc(data.months || ACTIVITY_MONTHS)}개월 · ${clean(data?.umdNm) ? esc(data.umdNm) : '법정동 전체'} · ${esc(picked.label)} 기준 · 계약해제 거래 제외 · 가격·면적 극단값(상하위 5%·IQR 1.5배) 제외</p>
        ${yearHintHtml()}
        ${renderUmdFilter(data)}
        ${umdNote}
        <div class="v2-decision-strip ${tone}">
          <span>${esc(`${summary.levelLabel} · 연환산 ${formatCount(summary.annualizedCount)}건`)}</span>
          <strong>${esc(thresholdLabel)}</strong>
          <small>${esc(`${detail} · ${note}`)}</small>
        </div>
        <div class="v2-grid compact">
          ${info('최근 12개월 거래량(해제·이상치 제외)', `${formatCount(summary.validCount)}건`)}
          ${info('연환산 거래량', `${formatCount(summary.annualizedCount)}건`)}
          ${info('연 300건 기준', summary.annualizedThresholdMet ? '통과 · 활발' : `${thresholdLabel} · ${summary.levelLabel}`)}
          ${info('가격대 중간값', formatKoreanMoney(summary.medianPriceWon))}
          ${info('주력 가격대(최빈 구간)', summary.priceMode ? `${summary.priceMode.label} (${summary.priceMode.share}%)` : '-')}
          ${info('면적 중간값', summary.medianArea > 0 ? `${summary.medianArea}㎡` : '-')}
          ${info('주력 면적대(최빈 구간)', summary.areaMode ? `${summary.areaMode.label} (${summary.areaMode.share}%)` : '-')}
          ${info('주력 건축연식(최빈 구간)', summary.ageMode ? `${ageModeLabel} · ${summary.referenceYear || ''}` : '-')}
          ${info('건축연식 확인 거래', ageKnownLabel)}
          ${info('거래유형(중개/직거래)', `${formatCount(dealing.brokeredCount)}건 / ${formatCount(dealing.directCount)}건`)}
        </div>
        ${fallbackNote}
        <div class="v2-activity-dists v2-activity-dists-3">
          ${renderActivityBins('가격대 분포', summary.priceBins || [], summary.priceMode?.key)}
          ${renderActivityBins('전용면적대 분포', summary.areaBins || [], summary.areaMode?.key)}
          ${renderActivityBins('건축연식 분포', summary.ageBins || [], summary.ageMode?.key)}
        </div>
        ${renderUmdBreakdown(data)}
        ${renderSimilarBlock(data)}
        ${renderMismatchBlock(summary)}
        ${data.partial ? `<p class="v2-note">일부 월·유형 조회가 실패해 표본이 실제보다 적을 수 있습니다.${Number(data.totalCalls) > 0 ? ` (${esc(Number(data.failedCalls || 0))}/${esc(Number(data.totalCalls))}회 실패)` : ''}${data.stale ? ' 직전 조회 성공값을 표시합니다.' : ''}</p>` : ''}
      </section>
    `;
  }

  function renderActivityError(message) {
    return `
      <section class="v2-activity-section">
        <h4>거래 활발도 · 주력 수요층</h4>
        ${yearHintHtml()}
        <p class="v2-note">${esc(message || '거래 활발도 조회 중 오류가 발생했습니다.')}</p>
      </section>
    `;
  }

  let lastActivity = null;
  let activityPendingKey = '';
  let activityRequestSeq = 0;
  let lastRenderedActivityKey = '';

  // 유사 거래 제안을 실거래 저장값(TRADE_STORAGE_KEY)에 실어 입찰가 계산이 readTradeSuggestion으로 읽게 한다.
  function persistSimilarSuggestion(lawdCd, data) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(TRADE_STORAGE_KEY) || 'null');
      if (!cached || clean(cached.lawdCd) !== clean(lawdCd)) return;
      const nextSimilar = data?.similar || null;
      if (JSON.stringify(cached.similar || null) === JSON.stringify(nextSimilar)) return;
      cached.similar = nextSimilar;
      sessionStorage.setItem(TRADE_STORAGE_KEY, JSON.stringify(cached));
    } catch (_) {}
  }

  async function ensureActivity(location) {
    const lawdCd = lawdCdFromLocation(location);
    if (!lawdCd) return;
    const container = document.getElementById('v2MolitActivity');
    if (!container) return;
    const support = tradeSupport();
    if (support.supported === false) {
      // 비주택 용도에는 국토부 주택 실거래 집계를 호출·표시하지 않는다.
      lastActivity = null;
      lastRenderedActivityKey = '';
      if (!container.querySelector('#v2MolitActivityUnsupported')) container.innerHTML = renderActivityUnsupported(support);
      return;
    }
    const subject = activitySubjectParams(subjectContext());
    const cacheKey = activityCacheKey(lawdCd, subject);
    const cached = readActivityCache(cacheKey);
    if (cached) {
      lastActivity = cached;
      if (lastRenderedActivityKey !== cacheKey || !container.firstElementChild) {
        container.innerHTML = renderActivity(cached);
        lastRenderedActivityKey = cacheKey;
      }
      persistSimilarSuggestion(lawdCd, cached);
      return;
    }
    if (activityPendingKey === cacheKey) return;
    activityPendingKey = cacheKey;
    const seq = ++activityRequestSeq;
    try {
      const data = await fetchActivity(lawdCd, subject);
      if (seq !== activityRequestSeq) return;
      writeActivityCache(cacheKey, data);
      lastActivity = data;
      persistSimilarSuggestion(lawdCd, data);
      const fresh = document.getElementById('v2MolitActivity');
      if (fresh) {
        fresh.innerHTML = renderActivity(data);
        lastRenderedActivityKey = cacheKey;
      }
    } catch (e) {
      if (seq !== activityRequestSeq) return;
      const fresh = document.getElementById('v2MolitActivity');
      if (fresh) {
        fresh.innerHTML = renderActivityError(e.message || String(e));
        lastRenderedActivityKey = '';
      }
    } finally {
      if (activityPendingKey === cacheKey) activityPendingKey = '';
    }
  }

  function refreshActivityMismatch(includeControls = false) {
    if (!lastActivity) return;
    const picked = pickActivitySummary(lastActivity);
    if (!picked) return;
    const lines = document.getElementById('v2MolitMismatchLines');
    if (lines) lines.innerHTML = renderMismatchLines(picked.summary);
    if (includeControls) {
      const controls = document.getElementById('v2MolitMismatchControls');
      if (controls) controls.innerHTML = renderMismatchControls();
    }
  }

  function formatFetchedAt(iso) {
    if (!iso) return '조회 시점 미기록';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return clean(iso);
    return d.toLocaleString('ko-KR');
  }

  function renderSuccess(result, location) {
    const trades = Array.isArray(result.data?.trades) ? result.data.trades : [];
    const lawdCd = result.lawdCd || lawdCdFromLocation(location);
    const region = regionLabels(location);
    const sessionUmd = readSessionUmd(lawdCd);
    const selection = selectComparableTrades(trades, {
      subjectType: subjectTradeType(),
      area: subjectContext().area,
      umdNm: sessionUmd || region.umd,
    });
    const comparableTrades = selection.selected;
    const meta = {
      ...region,
      umd: selection.umdApplied ? (sessionUmd || region.umd) : region.umd,
      umdApplied: selection.umdApplied,
      scopeLabel: selection.scopeLabel,
      total: selection.total,
    };
    const stats = tradeStats(comparableTrades);
    const scope = tradeScope(result, comparableTrades, meta);
    const comparison = auctionTradeComparison(stats, scope);
    const searchOpts = optionsForLocation(location);
    const nextMonths = Math.min(TRADE_SEARCH_MAX_MONTHS, Math.max(TRADE_SEARCH_DEFAULT_MONTHS, searchOpts.months) * 2);
    const hasNameFilter = Boolean(clean(result.aptName));
    saveTradeResult({
      lawdCd: result.lawdCd,
      dealYmd: result.dealYmd,
      aptName: result.aptName,
      location,
      count: Number(result.data?.count || 0),
      rawCount: Number(result.data?.rawCount || 0),
      comparableCount: comparableTrades.length,
      lookupStatus: result.lookupStatus || result.data?.lookupStatus || 'found',
      fetchedAt: result.fetchedAt || new Date().toISOString(),
      tradeTypes: result.data?.tradeTypes || [],
      stats,
      comparison,
      tradeScope: scope,
      scopeMeta: meta,
      judgment: scope.judgment,
      trades: comparableTrades.slice(0, 20),
      attempts: result.attempts || [],
    });

    return `
      <section class="v2-result-card" id="${CARD_ID}">
        <div class="v2-result-head">
          <div>
            <span class="v2-badge">실거래가 참고지표</span>
            <h3>국토부 실거래가 참고지표</h3>
            <p class="v2-note">법정동코드 기준 최근 계약월을 순차 조회했습니다. API 키는 브라우저에 노출되지 않습니다.</p>
          </div>
        </div>
        ${renderStatsSummary(comparableTrades, result, meta)}
        <div class="v2-grid compact">
          ${info('LAWD_CD', result.lawdCd)}
          ${info('지역 구분', selection.umdApplied ? `행정동(${meta.umd})` : `시군구(${region.sgg || '-'})`, 'wide')}
          ${info('비교 표본', selection.scopeLabel ? `${selection.scopeLabel} ${comparableTrades.length}건 / 전체 ${selection.total}건` : `전체 ${selection.total}건`, 'wide')}
          ${info('조회 계약월', result.dealYmd)}
          ${info('조회 기간', `최근 ${searchOpts.months}개월`)}
          ${info('단지명 필터', result.aptName || (searchOpts.ignoreName ? '해제됨(미적용)' : '미적용'))}
          ${info('표시 결과', `${comparableTrades.length}건`)}
          ${info('조회 상태', trades.length ? '거래 확인됨' : '조회 완료 · 거래 없음')}
          ${info('출처 / 조회 시점', `국토교통부 실거래가 · ${formatFetchedAt(result.fetchedAt)}`)}
          ${info('유형별 결과', renderTypeSummary(result.data?.tradeTypes), 'wide')}
        </div>
        ${trades.length ? '' : `
          <div class="v2-cta-row" data-molit-empty-actions="1">
            ${searchOpts.months < TRADE_SEARCH_MAX_MONTHS ? `<button type="button" class="v2-btn" data-molit-action="expand-period">기간 확대 (최근 ${nextMonths}개월)</button>` : '<span class="v2-note">최대 조회 기간(24개월)까지 확인했습니다.</span>'}
            ${hasNameFilter ? '<button type="button" class="v2-secondary-btn" data-molit-action="clear-name-filter">단지명 필터 해제</button>' : '<span class="v2-note">단지명 필터는 이미 해제되어 있습니다.</span>'}
          </div>
        `}
        ${renderTradeRows(comparableTrades, searchOpts.months)}
        <p class="v2-note">실거래가는 참고지표입니다. 수익 예측이나 적정가 확정값이 아닙니다. 동일 단지·동·층·전용면적, 계약해제 여부, 시점 차이를 별도 확인해야 합니다.</p>
        <div class="v2-molit-activity-wrap" id="v2MolitActivity">${renderActivityPending()}</div>
      </section>
    `;
  }

  let lastInsertedHtml = '';

  function optionsForLocation(location) {
    const { caseKey } = stateCaseIdentity();
    if (tradeSearchOptions.caseKey !== caseKey) {
      tradeSearchOptions = { caseKey, months: TRADE_SEARCH_DEFAULT_MONTHS, ignoreName: false };
    }
    return tradeSearchOptions;
  }

  // 거래 표본 0건일 때 '기간 확대'·'단지명 필터 해제' 버튼이 실제로 다시 조회한다.
  async function rerunTradeSearch(location, patch = {}) {
    const opts = optionsForLocation(location);
    Object.assign(opts, patch);
    const key = `${appState()?.raw?.caseNo || 'unknown'}::${lawdCdFromLocation(location)}::${candidateName(location)}`;
    pendingKey = '';
    lastKey = '';
    clearTradeResult();
    insertAfterAnchor(renderLoading(location));
    pendingKey = key;
    try {
      const result = await findRecentTrades(location, { months: opts.months, ignoreName: opts.ignoreName });
      insertAfterAnchor(renderSuccess(result, location));
      lastKey = key;
      ensureActivity(location);
    } catch (e) {
      clearTradeResult();
      insertAfterAnchor(renderError(e.message || String(e), location));
      lastKey = key;
    } finally {
      if (pendingKey === key) pendingKey = '';
    }
  }

  function insertAfterAnchor(html) {
    const anchor = findAnchor();
    if (!anchor) return;
    const existing = document.getElementById(CARD_ID);
    if (existing) {
      if (html === lastInsertedHtml) return;
      lastInsertedHtml = html;
      existing.outerHTML = html;
    } else {
      lastInsertedHtml = html;
      anchor.insertAdjacentHTML('afterend', html);
    }
  }

  let lastKey = '';
  let pendingKey = '';

  async function upsertMolitCard() {
    const state = appState();
    const location = loadLocation();
    const lawdCd = lawdCdFromLocation(location);
    const key = `${state?.raw?.caseNo || 'unknown'}::${lawdCd}::${candidateName(location)}`;
    const existing = document.getElementById(CARD_ID);

    if (!state?.raw) {
      existing?.remove();
      clearTradeResult();
      lastKey = '';
      lastInsertedHtml = '';
      lastActivity = null;
      activityPendingKey = '';
      return;
    }

    // 체험용 샘플은 외부 실거래가 API를 호출하지 않는다.
    if (state.raw.sample === true) {
      const sampleKey = `sample::${key}`;
      if (existing && lastKey === sampleKey) return;
      clearTradeResult();
      lastActivity = null;
      activityPendingKey = '';
      insertAfterAnchor(renderSampleNotice());
      lastKey = sampleKey;
      return;
    }

    // 상업·근린·토지·공장 등 비주택 용도는 주택 실거래(아파트·오피스텔·연립·다세대)와 기준을 분리한다.
    const support = tradeSupport();
    if (support.supported === false) {
      clearTradeResult();
      lastKey = '';
      lastActivity = null;
      activityPendingKey = '';
      insertAfterAnchor(renderUnsupportedTradeCard(support, loadLocation()));
      return;
    }

    if (!location?.queryAddress) {
      clearTradeResult();
      lastKey = '';
      insertAfterAnchor(renderWaiting('주소 좌표 변환이 완료되면 법정동코드 기준으로 국토부 실거래가를 자동 조회합니다.'));
      return;
    }

    if (!lawdCd) {
      clearTradeResult();
      insertAfterAnchor(renderWaiting('입지 기초정보는 있으나 법정동코드가 없어 실거래가 조회를 아직 시작할 수 없습니다.', location));
      return;
    }

    if (!existing) {
      const cached = loadCachedTradeResult(location);
      if (cached) {
        insertAfterAnchor(renderSuccess(cached, location));
        lastKey = key;
        ensureActivity(location);
        return;
      }
    }

    if ((existing && key === lastKey) || key === pendingKey) return;
    pendingKey = key;
    insertAfterAnchor(renderLoading(location));

    try {
      const result = await findRecentTrades(location);
      if (pendingKey !== key) return;
      insertAfterAnchor(renderSuccess(result, location));
      lastKey = key;
      ensureActivity(location);
    } catch (e) {
      if (pendingKey !== key) return;
      clearTradeResult();
      insertAfterAnchor(renderError(e.message || String(e), location));
      lastKey = key;
    } finally {
      if (pendingKey === key) pendingKey = '';
    }
  }

  document.addEventListener('auction:bid-plan-change', () => {
    refreshActivityMismatch(true);
    // 전용면적 등 입찰가 입력이 바뀌면 주제 조건도 바뀐다 — 활동 카드가 떠 있을 때만 같은 키면 재렌더 없이 통과.
    const location = loadLocation();
    if (location && lawdCdFromLocation(location) && document.getElementById('v2MolitActivity')) ensureActivity(location);
  });
  document.addEventListener('input', (event) => {
    const id = event.target?.id;
    if (id === 'v2MolitAreaInput') {
      const { caseKey } = stateCaseIdentity();
      saveSessionArea(caseKey, event.target.value);
      refreshActivityMismatch(false);
      return;
    }
    if (id === 'v2MolitBuildYearInput' || id === 'v2MolitFloorInput') {
      const { caseKey } = stateCaseIdentity();
      const key = id === 'v2MolitBuildYearInput' ? 'buildYear' : 'floor';
      saveSessionSubject(caseKey, { [key]: event.target.value });
      refreshActivityMismatch(false);
    }
  });
  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!target) return;
    if (target.id === 'v2MolitUmdSelect') {
      const location = loadLocation();
      const lawdCd = lawdCdFromLocation(location);
      if (!lawdCd) return;
      saveSessionUmd(lawdCd, target.value);
      ensureActivity(location);
      return;
    }
    if (['v2MolitAreaInput', 'v2MolitBuildYearInput', 'v2MolitFloorInput'].includes(target.id)) {
      const { caseKey } = stateCaseIdentity();
      if (target.id === 'v2MolitAreaInput') saveSessionArea(caseKey, target.value);
      if (target.id === 'v2MolitBuildYearInput') saveSessionSubject(caseKey, { buildYear: target.value });
      if (target.id === 'v2MolitFloorInput') saveSessionSubject(caseKey, { floor: target.value });
      const location = loadLocation();
      if (location && lawdCdFromLocation(location)) ensureActivity(location);
    }
  });
  document.addEventListener('click', (event) => {
    const actionBtn = event.target?.closest?.('[data-molit-action]');
    if (actionBtn) {
      const location = loadLocation();
      if (!location) return;
      const action = actionBtn.dataset.molitAction;
      if (action === 'expand-period') {
        const opts = optionsForLocation(location);
        rerunTradeSearch(location, { months: Math.min(TRADE_SEARCH_MAX_MONTHS, Math.max(TRADE_SEARCH_DEFAULT_MONTHS, opts.months) * 2) });
        return;
      }
      if (action === 'clear-name-filter') {
        rerunTradeSearch(location, { ignoreName: true });
        return;
      }
    }
    const applyBtn = event.target?.closest?.('[data-molit-suggest="similar"]');
    if (!applyBtn) return;
    const sim = lastActivity?.similar;
    const note = document.getElementById('v2MolitSimilarApplyNote');
    if (!sim?.available) return;
    const value = String(Math.round(Number(sim.medianWon || sim.avgWon || 0)));
    const targetInput = document.getElementById('v2BidPlan_targetSalePrice');
    if (!targetInput) {
      if (note) note.textContent = '입찰가 단계가 열린 뒤 유사 거래 반영 버튼을 누르세요.';
      return;
    }
    targetInput.value = value;
    if (typeof Event === 'function' && typeof targetInput.dispatchEvent === 'function') {
      targetInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (note) note.textContent = `목표 매도가 입력란에 ${formatKoreanMoney(Number(value))}을 반영했습니다.`;
  });

  window.__auctionMolitActivity = {
    ACTIVITY_STORAGE_KEY,
    ACTIVITY_THRESHOLD,
    TRADE_SEARCH_DEFAULT_MONTHS,
    TRADE_SEARCH_MAX_MONTHS,
    tradeStats,
    tradeScope,
    auctionTradeComparison,
    normalizeTradeType,
    selectComparableTrades,
    subjectTradeType,
    regionLabels,
    evaluateMismatch,
    pickActivitySummary,
    tradeSupport,
    usageText,
    renderActivityUnsupported,
    renderUnsupportedTradeCard,
    formatKoreanMoney,
    formatCount,
    parseCaseYearHintLocal,
    buildActivityQuery,
    activityCacheKey,
    renderActivity,
    renderUmdFilter,
    renderUmdBreakdown,
    renderSimilarBlock,
  };

  setInterval(upsertMolitCard, 1600);
})();
