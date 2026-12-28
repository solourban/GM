(() => {
  const CARD_ID = 'v2MolitTradeCard';
  const LOCATION_STORAGE_KEY = 'auction-note:v2:location-geocode';
  const TRADE_STORAGE_KEY = 'auction-note:v2:molit-trades';
  const ACTIVITY_STORAGE_KEY = 'auction-note:v2:molit-activity';
  const ACTIVITY_AREA_PREFIX = 'auction-note:v2:molit-area:';
  const BID_PLAN_STORAGE_PREFIX = 'auction-note:v2.2:bid-plan:';
  const ACTIVITY_MONTHS = 12;
  const ACTIVITY_THRESHOLD = 300;
  const MISMATCH_PRICE_TOLERANCE = 0.2;
  const MISMATCH_AREA_TOLERANCE = 0.15;
  const MISMATCH_MIN_SHARE = 0.1;
  const TRADE_TYPE_LABELS = Object.freeze({ all: '전체 유형', apt: '아파트', officetel: '오피스텔', rh: '연립·다세대' });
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
          tradeTypes: Array.isArray(cached.tradeTypes) ? cached.tradeTypes : [],
          trades: Array.isArray(cached.trades) ? cached.trades : [],
        },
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

  async function findRecentTrades(location) {
    const lawdCd = lawdCdFromLocation(location);
    if (!lawdCd) throw new Error('법정동코드가 없어 실거래가 조회를 할 수 없습니다.');

    const aptName = candidateName(location);
    const months = monthCandidates(6);
    const attempts = [];

    for (const dealYmd of months) {
      try {
        const data = await fetchTrades({ lawdCd, dealYmd, aptName });
        attempts.push({ dealYmd, ok: true, count: Number(data.count || 0), rawCount: Number(data.rawCount || 0) });
        if (Number(data.count || 0) > 0) return { data, lawdCd, dealYmd, aptName, attempts };
      } catch (e) {
        attempts.push({ dealYmd, ok: false, error: e.message || String(e) });
        if (/환경변수|API/.test(e.message || '')) throw e;
      }
    }

    return { data: { ok: true, count: 0, trades: [], tradeTypes: [], errors: [] }, lawdCd, dealYmd: months[0], aptName, attempts };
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

  function tradeScope(result, trades) {
    const count = trades.length;
    const aptName = clean(result?.aptName || '');
    const rawCount = Number(result?.data?.rawCount || 0);
    const hasExactFilter = Boolean(aptName && aptName !== '-' && aptName !== '미적용');
    const veryBroad = count >= 80 || rawCount >= 80;

    if (!count) return {
      level: 'none',
      label: '표본 없음',
      priceComparable: false,
      judgment: '최근 조회 범위에서 표시 가능한 거래가 없어 단지명 필터 해제 또는 계약월 확대가 필요합니다.',
      comparison: '실거래 표본이 없어 가격 참고 메모를 만들지 않습니다.',
    };

    if (hasExactFilter && !veryBroad) return {
      level: 'specific',
      label: '동일 단지·건물 후보',
      priceComparable: true,
      judgment: count >= 5 ? '단지명·건물명 후보 기준 거래가 여러 건 확인되었습니다. 그래도 동·층·전용면적 매칭은 별도 확인해야 합니다.' : '단지명·건물명 후보 거래가 일부 확인되지만 표본 수가 적어 동·층·전용면적 재확인이 필요합니다.',
      comparison: '',
    };

    return {
      level: 'regional',
      label: '지역 참고시세',
      priceComparable: false,
      judgment: '동일 건물 확정값이 아니라 법정동·행정구역 단위 거래입니다. 후보를 좁히기 위한 참고지표로만 사용하세요.',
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

  function renderStatsSummary(trades, result) {
    const stats = tradeStats(trades);
    const scope = tradeScope(result, trades);
    const comparison = auctionTradeComparison(stats, scope);
    const avgRatioLabel = comparison.avgRatio ? `${comparison.avgRatio.toFixed(1)}%${comparison.priceComparable ? '' : ' · 참고'}` : '-';
    const minRatioLabel = comparison.minRatio ? `${comparison.minRatio.toFixed(1)}%${comparison.priceComparable ? '' : ' · 참고'}` : '-';
    return `
      ${renderTradeSummaryBand(scope, comparison, stats)}
      <div class="v2-grid compact">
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

  function renderTradeRows(trades) {
    if (!trades.length) return '<p class="v2-note">최근 6개월 기준 표시 가능한 실거래가가 없습니다. 단지명 필터를 빼거나 계약월을 넓히는 보완이 필요합니다.</p>';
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
    return { court, caseNo, caseKey: [court, caseNo].filter(Boolean).join(':') || 'unknown' };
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

  function preferredTradeType() {
    const basic = basicInfo();
    const text = clean([basic['물건종별'], basic['물건명']].filter(Boolean).join(' '));
    if (/오피스텔/.test(text)) return 'officetel';
    if (/아파트/.test(text)) return 'apt';
    if (/다세대|연립|빌라|단독|다가구|주택/.test(text)) return 'rh';
    return 'all';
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

  function readActivityCache(lawdCd) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(ACTIVITY_STORAGE_KEY) || 'null');
      if (!cached?.data || clean(cached.lawdCd) !== clean(lawdCd)) return null;
      return cached.data;
    } catch (_) {
      return null;
    }
  }

  function writeActivityCache(lawdCd, data) {
    try {
      sessionStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify({ lawdCd, savedAt: new Date().toISOString(), data }));
    } catch (_) {}
  }

  async function fetchActivity(lawdCd) {
    const params = new URLSearchParams({ lawdCd, months: String(ACTIVITY_MONTHS) });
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
    return { priceWon, priceLabel, area, areaSource, planArea, caseKey };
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
    if (context.planArea > 0) {
      return `<p class="v2-note">이 물건 전용면적: ${context.planArea}㎡ (입찰가 계산 입력값)</p>`;
    }
    const value = context.area > 0 ? String(context.area) : '';
    return `
      <label class="v2-field v2-molit-area-field">
        <span>이 물건 전용면적(㎡) — 미스매치 확인</span>
        <input id="v2MolitAreaInput" class="v2-input" inputmode="decimal" placeholder="예: 49.5" value="${esc(value)}">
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
    return `
      <section class="v2-activity-section">
        <h4>거래 활발도 · 주력 수요층</h4>
        <p class="v2-note">법정동 전체 최근 ${ACTIVITY_MONTHS}개월 국토부 실거래가를 모아 거래 활발도와 주력 가격대·전용면적대를 계산합니다.</p>
      </section>
    `;
  }

  function renderActivity(data) {
    const picked = pickActivitySummary(data);
    if (!picked) {
      return `
        <section class="v2-activity-section">
          <h4>거래 활발도 · 주력 수요층</h4>
          ${yearHintHtml()}
          <p class="v2-note">최근 ${esc(data.months || ACTIVITY_MONTHS)}개월 법정동 전체 실거래 표본이 부족해 거래 활발도·주력 수요층을 계산하지 못했습니다. 표본이 쌓이면 다시 확인하세요.</p>
        </section>
      `;
    }
    const summary = picked.summary;
    const tone = summary.level === 'active' ? 'ok' : (summary.level === 'moderate' ? 'warn' : 'danger');
    const thresholdLabel = summary.annualizedThresholdMet ? '연 300건 기준 통과' : '연 300건 기준 미달';
    const detail = `${picked.label} 기준 · 이상치 제외 ${esc(formatCount(summary.excludedCount))}건 · 원거래 ${esc(formatCount(summary.totalRaw))}건`;
    const note = summary.sufficient
      ? (summary.annualizedThresholdMet ? '단기 매도 관점에서 거래 기회가 충분한 편으로 볼 수 있는 표본입니다.' : '거래량이 적은 지역은 매도에 시간이 걸릴 수 있어 보유 기간·매도 계획을 함께 확인하세요.')
      : '표본이 10건 미만이면 참고용으로만 보세요.';
    const fallbackNote = picked.fallback ? `<p class="v2-note">물건 종별(${esc(TRADE_TYPE_LABELS[preferredTradeType()] || '')}) 표본이 적어 전체 유형 기준으로 대신 계산했습니다.</p>` : '';
    return `
      <section class="v2-activity-section">
        <h4>거래 활발도 · 주력 수요층</h4>
        <p class="v2-note">국토부 실거래가 최근 ${esc(data.months || ACTIVITY_MONTHS)}개월 · 법정동 전체 · ${esc(picked.label)} 기준 · 가격·면적 극단값(상하위 5%·IQR 1.5배) 제외</p>
        ${yearHintHtml()}
        <div class="v2-decision-strip ${tone}">
          <span>${esc(`${summary.levelLabel} · 연환산 ${formatCount(summary.annualizedCount)}건`)}</span>
          <strong>${esc(thresholdLabel)}</strong>
          <small>${esc(`${detail} · ${note}`)}</small>
        </div>
        <div class="v2-grid compact">
          ${info('최근 12개월 거래량(이상치 제외)', `${formatCount(summary.validCount)}건`)}
          ${info('연환산 거래량', `${formatCount(summary.annualizedCount)}건`)}
          ${info('연 300건 기준', summary.annualizedThresholdMet ? '통과 · 활발' : `${thresholdLabel} · ${summary.levelLabel}`)}
          ${info('가격대 중간값', formatKoreanMoney(summary.medianPriceWon))}
          ${info('주력 가격대(최빈 구간)', summary.priceMode ? `${summary.priceMode.label} (${summary.priceMode.share}%)` : '-')}
          ${info('면적 중간값', summary.medianArea > 0 ? `${summary.medianArea}㎡` : '-')}
          ${info('주력 면적대(최빈 구간)', summary.areaMode ? `${summary.areaMode.label} (${summary.areaMode.share}%)` : '-')}
        </div>
        ${fallbackNote}
        <div class="v2-activity-dists">
          ${renderActivityBins('가격대 분포', summary.priceBins || [], summary.priceMode?.key)}
          ${renderActivityBins('전용면적대 분포', summary.areaBins || [], summary.areaMode?.key)}
        </div>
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

  async function ensureActivity(location) {
    const lawdCd = lawdCdFromLocation(location);
    if (!lawdCd) return;
    const container = document.getElementById('v2MolitActivity');
    if (!container) return;
    const cached = readActivityCache(lawdCd);
    if (cached) {
      lastActivity = cached;
      container.innerHTML = renderActivity(cached);
      return;
    }
    if (activityPendingKey === lawdCd) return;
    activityPendingKey = lawdCd;
    try {
      const data = await fetchActivity(lawdCd);
      writeActivityCache(lawdCd, data);
      lastActivity = data;
      const fresh = document.getElementById('v2MolitActivity');
      if (fresh) fresh.innerHTML = renderActivity(data);
    } catch (e) {
      const fresh = document.getElementById('v2MolitActivity');
      if (fresh) fresh.innerHTML = renderActivityError(e.message || String(e));
    } finally {
      if (activityPendingKey === lawdCd) activityPendingKey = '';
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

  function renderSuccess(result, location) {
    const trades = Array.isArray(result.data?.trades) ? result.data.trades : [];
    const stats = tradeStats(trades);
    const scope = tradeScope(result, trades);
    const comparison = auctionTradeComparison(stats, scope);
    saveTradeResult({
      lawdCd: result.lawdCd,
      dealYmd: result.dealYmd,
      aptName: result.aptName,
      location,
      count: Number(result.data?.count || 0),
      rawCount: Number(result.data?.rawCount || 0),
      tradeTypes: result.data?.tradeTypes || [],
      stats,
      comparison,
      tradeScope: scope,
      judgment: scope.judgment,
      trades: trades.slice(0, 20),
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
        ${renderStatsSummary(trades, result)}
        <div class="v2-grid compact">
          ${info('LAWD_CD', result.lawdCd)}
          ${info('조회 계약월', result.dealYmd)}
          ${info('단지명 필터', result.aptName || '미적용')}
          ${info('표시 결과', `${trades.length}건`)}
          ${info('유형별 결과', renderTypeSummary(result.data?.tradeTypes), 'wide')}
        </div>
        ${renderTradeRows(trades)}
        <p class="v2-note">실거래가는 참고지표입니다. 수익 예측이나 적정가 확정값이 아닙니다. 동일 단지·동·층·전용면적, 계약해제 여부, 시점 차이를 별도 확인해야 합니다.</p>
        <div class="v2-molit-activity-wrap" id="v2MolitActivity">${renderActivityPending()}</div>
      </section>
    `;
  }

  let lastInsertedHtml = '';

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

  document.addEventListener('auction:bid-plan-change', () => refreshActivityMismatch(true));
  document.addEventListener('input', (event) => {
    if (event.target?.id !== 'v2MolitAreaInput') return;
    const { caseKey } = stateCaseIdentity();
    saveSessionArea(caseKey, event.target.value);
    refreshActivityMismatch(false);
  });

  window.__auctionMolitActivity = {
    ACTIVITY_STORAGE_KEY,
    ACTIVITY_THRESHOLD,
    evaluateMismatch,
    pickActivitySummary,
    formatKoreanMoney,
    parseCaseYearHintLocal,
  };

  setInterval(upsertMolitCard, 1600);
})();
