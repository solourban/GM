(() => {
  const CARD_ID = 'v2FinalJudgmentCard';
  const LOCATION_STORAGE_KEY = 'auction-note:v2:location-geocode';
  const TRADE_STORAGE_KEY = 'auction-note:v2:molit-trades';
  const FINAL_JUDGMENT_STORAGE_KEY = 'auction-note:v2:final-judgment';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function appState() {
    return window.__auctionV2?.state || null;
  }

  function report() {
    return appState()?.report || null;
  }

  function loadJson(key) {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveFinalJudgment(payload) {
    try {
      sessionStorage.setItem(FINAL_JUDGMENT_STORAGE_KEY, JSON.stringify({
        ...payload,
        savedAt: new Date().toISOString(),
      }));
    } catch (_) {}
  }

  function clearFinalJudgment() {
    try {
      sessionStorage.removeItem(FINAL_JUDGMENT_STORAGE_KEY);
    } catch (_) {}
  }

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
    const digits = clean(value).replace(/[^0-9]/g, '');
    return digits ? Math.max(0, Number(digits)) : 0;
  }

  function money(value) {
    const n = Number(value || 0);
    return n ? `${Math.round(n).toLocaleString('ko-KR')}원` : '-';
  }

  function ratioText(value) {
    const n = Number(value || 0);
    return Number.isFinite(n) && n ? `${n.toFixed(1)}%` : '-';
  }

  function bidPlanSnapshot(currentReport) {
    try {
      const snapshot = window.__auctionBidPlan?.currentSnapshot?.(currentReport);
      return snapshot?.plannedBid ? snapshot : null;
    } catch (_) {
      return null;
    }
  }

  function reportMinBid(currentReport) {
    return numberValue(currentReport?.basic?.['최저매각가격'] || currentReport?.basic?.['최저가']);
  }

  function riskText(level, currentReport = null) {
    if (currentReport && currentReport.confirmation?.confirmed !== true) return '판단 보류 (미확인 항목 있음)';
    if (level === 'danger') return '높음';
    if (level === 'warn') return '주의';
    return '낮음';
  }

  function isConfirmed(currentReport) {
    return currentReport?.confirmation?.confirmed === true;
  }

  // 미확인 항목이 있으면 수익 등급(우수·양호 등)을 붙이지 않는다.
  function confirmedForGrade(currentReport) {
    return !(currentReport?.confirmation && currentReport.confirmation.confirmed !== true);
  }

  function unconfirmedLabels(currentReport) {
    return Array.isArray(currentReport?.confirmation?.unconfirmed) && currentReport.confirmation.unconfirmed.length
      ? currentReport.confirmation.unconfirmed
      : ['공식 서류', '임차인', '특수권리'];
  }

  function tradeCount(trades) {
    return Number(trades?.count || trades?.stats?.count || 0);
  }

  function tradeScope(trades) {
    const count = tradeCount(trades);
    const aptName = clean(trades?.aptName || '');
    const rawCount = Number(trades?.rawCount || 0);
    const hasExactFilter = Boolean(aptName && aptName !== '-' && aptName !== '미적용');
    const veryBroad = count >= 80 || rawCount >= 80;

    if (!count) {
      if (clean(trades?.lookupStatus) === 'empty') {
        return {
          level: 'none',
          label: '거래 없음(조회 완료)',
          priceComparable: false,
          text: '최근 6개월 실거래가 조회는 완료됐으나 표시 가능한 거래가 없습니다.',
        };
      }
      return {
        level: 'unknown',
        label: '실거래가 미확인',
        priceComparable: false,
        text: '실거래가 조회 전이거나 조회에 실패해 거래 없음으로 단정할 수 없습니다(미확인).',
      };
    }

    if (hasExactFilter && !veryBroad) {
      return {
        level: 'specific',
        label: '동일 단지·건물 후보',
        priceComparable: true,
        text: '단지명 또는 건물명 후보가 적용된 실거래가입니다. 그래도 동·층·전용면적은 원본으로 재확인해야 합니다.',
      };
    }

    return {
      level: 'regional',
      label: '지역 참고시세',
      priceComparable: false,
      text: '동일 건물 확정값이 아니라 법정동·행정구역 단위 참고시세입니다. 최종 입찰가 산정에는 직접 반영하지 마세요.',
    };
  }

  function priceScore(comparison, trades) {
    const scope = tradeScope(trades);
    const ratio = Number(comparison?.avgRatio || 0);
    if (!scope.priceComparable || !ratio) return 0;
    if (ratio <= 70) return 2;
    if (ratio <= 90) return 1;
    return -1;
  }

  function riskScore(currentReport) {
    const level = currentReport?.risk?.level || 'ok';
    const inheritedTotal = numberValue(currentReport?.inherited?.total);
    if (level === 'danger') return -3;
    if (!isConfirmed(currentReport)) return 0;
    if (level === 'warn') return -1;
    if (inheritedTotal > 0) return -1;
    return 1;
  }

  function evidenceScore(location, trades) {
    let score = 0;
    if (location?.x && location?.y) score += 1;
    const scope = tradeScope(trades);
    if (scope.level === 'specific') score += 1;
    else if (scope.level === 'regional') score += 0.25;
    else score -= 1;
    return score;
  }

  function distanceText(value) {
    const meters = Number(value || 0);
    if (!Number.isFinite(meters) || meters <= 0) return '-';
    if (meters < 1000) return `${Math.round(meters)}m`;
    return `${(meters / 1000).toFixed(1)}km`;
  }

  function nearbySummary(location) {
    const categories = Array.isArray(location?.nearby?.categories) ? location.nearby.categories : [];
    if (!categories.length) return '';
    return categories.map((category) => {
      if (category.error) return `${clean(category.label)} 확인 실패`;
      const nearest = Number(category.nearestDistance || 0);
      const count = Number(category.count || 0);
      return `${clean(category.label)} ${count}곳${nearest ? `·최근접 ${distanceText(nearest)}` : ''}`;
    }).join(' / ');
  }

  function finalDecision(currentReport, location, trades) {
    const comparison = trades?.comparison || {};
    const total = riskScore(currentReport) + priceScore(comparison, trades) + evidenceScore(location, trades);
    const riskLevel = currentReport?.risk?.level || 'ok';
    const scope = tradeScope(trades);
    const bidPlanCheck = bidPlanSnapshot(currentReport);

    if (bidPlanCheck?.belowMinBid) {
      return { label: '입찰 불가', tone: 'danger', score: total, text: `입찰 예정가 ${money(bidPlanCheck.plannedBid)}가 최저매각가격 ${money(bidPlanCheck.minBid)}보다 낮아 입찰할 수 없습니다. 최저가 이상으로 다시 입력하세요.` };
    }
    if (riskLevel === 'danger') {
      return { label: '보류', tone: 'danger', score: total, text: '권리 위험이 높아 가격 조건보다 원본 서류 확인이 우선입니다.' };
    }
    if (!isConfirmed(currentReport)) {
      return { label: '판단 보류', tone: 'warn', score: total, text: `미확인 항목(${unconfirmedLabels(currentReport).join(', ')})이 있어 입찰 판단을 보류합니다. 공식 서류·임차인·특수권리를 확인한 뒤 다시 판단하세요.` };
    }
    if (scope.level !== 'specific' && total >= 2) {
      return { label: '조건부검토', tone: 'warn', score: total, text: '권리와 입지 기초조건은 양호하지만, 실거래가는 지역 참고시세라 가격 판단은 보수적으로 봐야 합니다.' };
    }
    if (total >= 3) {
      return { label: '우선검토', tone: 'ok', score: total, text: '현재 입력값 기준 검토 우선순위를 높일 수 있습니다. 가격은 실거래가 참고지표와 원본 확인을 함께 봐야 합니다.' };
    }
    if (total >= 0) {
      return { label: '조건부검토', tone: 'warn', score: total, text: '추가 비용과 원본 서류 확인을 전제로 검토할 수 있습니다.' };
    }
    return { label: '보류', tone: 'danger', score: total, text: '가격 참고 근거 또는 검토 근거가 부족해 현재 기준으로는 보수적 접근이 필요합니다.' };
  }

  function reasons(currentReport, location, trades) {
    const list = [];
    const riskLevel = currentReport?.risk?.level || 'ok';
    const comparison = trades?.comparison || {};
    const count = tradeCount(trades);
    const scope = tradeScope(trades);
    const bidPlan = bidPlanSnapshot(currentReport);
    const inheritedTotal = bidPlan && Number.isFinite(Number(bidPlan.inheritedTotal))
      ? Number(bidPlan.inheritedTotal)
      : numberValue(currentReport?.inherited?.total);

    const confirmed = isConfirmed(currentReport);
    list.push(`권리 위험도: ${riskText(riskLevel, currentReport)}`);
    const bidBasis = bidPlan?.inheritedBidPrice ? ' · 입찰 예정가 기준 재계산' : '';
    if (inheritedTotal > 0) list.push(`인수 추정금액: ${money(inheritedTotal)}${confirmed ? ' 확인 필요' : ` (입력 기준 · 미확인 항목 있음${bidBasis})`}`);
    else if (confirmed) list.push('인수 추정금액: 확인 완료된 입력값 기준 0원');
    else list.push('인수 추정금액: 미확인 (미확인 항목 있음)');
    if (!confirmed) list.push(`미확인 항목: ${unconfirmedLabels(currentReport).join(' · ')}`);
    if (bidPlan?.belowMinBid) {
      list.push(`입찰 불가: 입찰 예정가 ${money(bidPlan.plannedBid)} < 최저매각가격 ${money(bidPlan.minBid)} — 수익·수익률 계산 제외`);
    } else if (bidPlan) {
      const saleBasis = bidPlan.expectedSalePrice ? `예상 매도가 ${money(bidPlan.expectedSalePrice)} 기준` : '매도가 미입력';
      const targetBasis = bidPlan.targetSalePrice > 0 && bidPlan.targetSalePrice !== bidPlan.expectedSalePrice ? ` · 목표 매도가 ${money(bidPlan.targetSalePrice)}는 최대 응찰가 역산용` : '';
      list.push(`입찰가 산정(${saleBasis}): 필요 현금 ${money(bidPlan.requiredCash)} / 세후수익 ${money(bidPlan.afterTaxProfit)}${targetBasis}`);
    }

    if (scope.priceComparable && comparison.judgment) list.push(`가격 참고: ${clean(comparison.judgment)}`);
    else if (count > 0) list.push('가격 참고: 지역 참고시세라 최종 입찰가 판단에는 직접 반영하지 않음');
    else list.push('가격 참고: 실거래가 표본 정보 부족');

    const nearby = nearbySummary(location);
    if (location?.x && location?.y) list.push(`입지 확인: 주소 좌표 변환 완료${nearby ? ` · ${nearby}` : ''}`);
    else list.push('입지 확인: 좌표 변환 정보 없음');

    if (count > 0) list.push(`실거래가 표본 수: ${count}건 · ${scope.label}`);
    else list.push(`실거래가 표본: ${clean(trades?.lookupStatus) === 'empty' ? '조회 완료 · 거래 없음' : '미확인(조회 전 또는 실패)'}`);

    if (scope.level === 'regional') list.push('주의: 동일 단지·동·층·전용면적 매칭 전까지 평균가 비율은 참고값으로만 사용');
    if (scope.level === 'specific') list.push('주의: 동일 단지 후보라도 동·층·전용면적 매칭 필요');

    return list.slice(0, 7);
  }

  function nextChecks(currentReport, location, trades, bidPlan) {
    const list = [];
    const riskLevel = currentReport?.risk?.level || 'ok';
    const inheritedTotal = numberValue(currentReport?.inherited?.total);
    const scope = tradeScope(trades);

    if (!isConfirmed(currentReport)) list.unshift(`미확인 항목 확인: ${unconfirmedLabels(currentReport).join(', ')}`);
    if (riskLevel === 'danger') list.push('권리 원본 재확인: 등기부, 매각물건명세서, 전입세대열람을 먼저 대조');
    if (inheritedTotal > 0) list.push('인수금액 검증: 미배당 보증금·특수권리 금액을 실질 부담액에 포함');
    if (!bidPlan) list.push('입찰가 산정 입력: 입찰 예정가, 대출, 보유비용, 예상 매도가 입력');
    else if (bidPlan.belowMinBid) list.push('입찰가 재입력: 최저매각가격 이상으로 입찰 예정가를 수정해야 입찰 가능');
    else if (bidPlan.afterTaxProfit < 0) list.push('수익성 재검토: 세후수익이 음수라 입찰가·비용·매도가 조정 필요');
    if (!location?.x || !location?.y) list.push('입지 확인: 주소 좌표 변환 후 주변시설·현장성 확인');
    if (scope.level !== 'specific') list.push('시세 검증: 동일 단지·전용면적·층 매칭 거래로 재확인');
    list.push('최종 전 점검: 현장 점유자, 명도 가능성, 대출 가능액, 세금 전문가 확인');

    return Array.from(new Set(list)).slice(0, 6);
  }

  function buildSnapshot(currentReport, location, trades, syncInfo = {}) {
    let decision = finalDecision(currentReport, location, trades);
    if (syncInfo?.mismatch) {
      decision = { label: '판단 보류', tone: 'danger', score: decision.score, text: `현재 물건 key(${syncInfo.key})와 임시 데이터 key(${syncInfo.active || '없음'})가 일치하지 않아 이전 입지·실거래·판단 결과를 사용하지 않았습니다. 새로고침 후 다시 분석하세요.` };
    }
    const comparison = trades?.comparison || {};
    const bidPlan = bidPlanSnapshot(currentReport);
    const bidAdjustedInherited = bidPlan && Number.isFinite(Number(bidPlan.inheritedTotal));
    const inheritedTotal = bidAdjustedInherited ? Number(bidPlan.inheritedTotal) : numberValue(currentReport?.inherited?.total);
    const minBid = reportMinBid(currentReport);
    const count = tradeCount(trades);
    const scope = tradeScope(trades);
    const avgRatio = scope.priceComparable ? Number(comparison.avgRatio || 0) : 0;
    const confirmed = isConfirmed(currentReport);
    const bidBasis = bidAdjustedInherited && bidPlan.inheritedBidPrice ? ' · 입찰 예정가 기준 재계산' : '';
    return {
      decision,
      reasons: reasons(currentReport, location, trades),
      riskLevel: currentReport?.risk?.level || 'ok',
      riskText: riskText(currentReport?.risk?.level || 'ok', currentReport),
      minBid,
      minBidText: money(minBid),
      inheritedTotal,
      inheritedTotalText: confirmed
        ? (inheritedTotal > 0 ? money(inheritedTotal) : '0원')
        : (inheritedTotal > 0 ? `${money(inheritedTotal)} (입력 기준 · 미확인 항목 있음${bidBasis})` : '미확인'),
      minBidBurden: minBid + inheritedTotal,
      minBidBurdenText: confirmed ? money(minBid + inheritedTotal) : (inheritedTotal > 0 ? money(minBid + inheritedTotal) : '미확인'),
      tradeCount: count,
      tradeScope: scope.label,
      tradeScopeLevel: scope.level,
      tradeScopeNote: scope.text,
      priceComparable: scope.priceComparable,
      avgRatio,
      comparisonJudgment: scope.priceComparable ? clean(comparison.judgment || '') : '지역 참고시세라 평균가 비율은 최종 판단에 직접 반영하지 않습니다.',
      hasLocation: Boolean(location?.x && location?.y),
      nearbyComplete: Boolean(location?.nearby?.complete),
      nearbySummary: nearbySummary(location) || '미확인',
      sync: {
        key: clean(syncInfo.key || ''),
        active: clean(syncInfo.active || ''),
        synced: Boolean(syncInfo.synced),
        mismatch: Boolean(syncInfo.mismatch),
      },
      bidPlan: bidPlan ? {
        plannedBid: bidPlan.plannedBid,
        minBid: bidPlan.minBid,
        belowMinBid: Boolean(bidPlan.belowMinBid),
        expectedSalePrice: bidPlan.expectedSalePrice,
        targetSalePrice: bidPlan.targetSalePrice,
        expectedSalePriceSource: clean(bidPlan.expectedSalePriceSource || ''),
        loanAmount: bidPlan.loanAmount,
        totalBurden: bidPlan.totalBurden,
        totalCost: bidPlan.totalCost,
        requiredCash: bidPlan.requiredCash,
        breakEvenSalePrice: bidPlan.breakEvenSalePrice,
        holdingMonthlyCost: bidPlan.holdingMonthlyCost,
        afterTaxProfit: bidPlan.afterTaxProfit,
        roi: bidPlan.roi,
        inheritedTotal: bidPlan.inheritedTotal,
        inheritedBidPrice: bidPlan.inheritedBidPrice || 0,
        inheritedUnconfirmed: Boolean(bidPlan.inheritedUnconfirmed),
        profitGrade: !bidPlan.belowMinBid && bidPlan.expectedSalePrice && confirmedForGrade(currentReport)
          ? (window.__auctionBidPlan?.profitGradeFor?.(bidPlan.afterTaxProfit) || null)
          : null,
        message: clean(bidPlan.message || ''),
      } : null,
      nextChecks: nextChecks(currentReport, location, trades, bidPlan),
    };
  }

  function findAnchor() {
    return document.getElementById('v2MolitTradeCard')
      || document.getElementById('v2LocationCard')
      || document.getElementById('v2BiddingSummaryCard')
      || document.getElementById('v2PreBidChecklistCard')
      || null;
  }

  function pillClass(tone) {
    if (tone === 'ok') return 'ok';
    if (tone === 'danger') return 'danger';
    return 'warn';
  }

  function bidPlanSummaryHtml(snapshot) {
    const plan = snapshot.bidPlan;
    if (!plan) return '';
    const grade = plan.profitGrade || null;
    const saleBasis = plan.belowMinBid
      ? '입찰 불가'
      : (plan.expectedSalePrice ? `예상 매도가 ${money(plan.expectedSalePrice)} (현재 입찰가 수익성 계산용)` : '예상 매도가 미입력');
    const targetNote = plan.targetSalePrice > 0 && plan.targetSalePrice !== plan.expectedSalePrice
      ? ` · 목표 매도가 ${money(plan.targetSalePrice)}는 최대 응찰가 역산용`
      : '';
    return `
      <div class="v2-info wide"><div class="k">적용 매도가</div><div class="v">${esc(saleBasis + targetNote)}</div></div>
      <div class="v2-info"><div class="k">입찰 예정가</div><div class="v">${esc(money(plan.plannedBid))}</div></div>
      <div class="v2-info"><div class="k">입찰가 기준 실질부담</div><div class="v">${esc(money(plan.totalBurden))}</div></div>
      <div class="v2-info"><div class="k">입찰가 기준 인수 추정${plan.inheritedBidPrice ? ` (입찰가 ${money(plan.inheritedBidPrice)} 기준)` : ''}</div><div class="v">${esc(plan.inheritedUnconfirmed ? (plan.inheritedTotal > 0 ? `${money(plan.inheritedTotal)} (미확인 · 입력 기준)` : '0원 가정(미확인)') : money(plan.inheritedTotal || 0))}</div></div>
      <div class="v2-info"><div class="k">필요 현금</div><div class="v">${esc(plan.requiredCash > 0 ? money(plan.requiredCash) : '-')}</div></div>
      <div class="v2-info"><div class="k">세후수익</div><div class="v">${esc(plan.belowMinBid ? '입찰 불가' : money(plan.afterTaxProfit))}${grade ? ` <span class="v2-profit-grade ${esc(grade.key)}" title="${esc(grade.range)}">${esc(grade.label)}</span>` : ''}</div></div>
      <div class="v2-info"><div class="k">수익률</div><div class="v">${esc(plan.belowMinBid ? '입찰 불가' : (plan.expectedSalePrice ? ratioText(plan.roi) : '-'))}</div></div>
      <div class="v2-info"><div class="k">손익분기 매도가</div><div class="v">${esc(plan.belowMinBid ? '입찰 불가' : money(plan.breakEvenSalePrice))}</div></div>
    `;
  }

  function renderCard(currentReport, location, trades, syncInfo = {}) {
    const snapshot = buildSnapshot(currentReport, location, trades, syncInfo);
    const decision = snapshot.decision;

    return `
      <section class="v2-card" id="${CARD_ID}">
        <span class="v2-badge">검토 방향</span>
        <h3>입찰 판단 종합</h3>
        <p class="v2-note">권리위험, 인수금액, 입지 확인, 실거래가 참고지표를 묶어 현재 검토 방향을 정리합니다.</p>
        <div class="v2-grid compact">
          <div class="v2-info wide"><div class="k">최종 검토 방향</div><div class="v"><span class="v2-pill ${pillClass(decision.tone)}">${esc(decision.label)}</span></div><p class="v2-note">${esc(decision.text)}</p></div>
          <div class="v2-info"><div class="k">권리 위험도</div><div class="v">${esc(snapshot.riskText)}</div></div>
          <div class="v2-info"><div class="k">최저가</div><div class="v">${esc(snapshot.minBidText)}</div></div>
          <div class="v2-info"><div class="k">인수 추정금액</div><div class="v">${esc(snapshot.inheritedTotalText)}</div></div>
          <div class="v2-info"><div class="k">최저가 기준 실질부담</div><div class="v">${esc(snapshot.minBidBurdenText)}</div></div>
          <div class="v2-info"><div class="k">실거래가 표본 수</div><div class="v">${esc(`${snapshot.tradeCount}건`)}</div></div>
          <div class="v2-info"><div class="k">참고 범위</div><div class="v">${esc(snapshot.tradeScope)}</div></div>
          <div class="v2-info"><div class="k">최저가/평균가 참고비율</div><div class="v">${esc(snapshot.avgRatio ? `${snapshot.avgRatio.toFixed(1)}%` : '-')}</div></div>
          <div class="v2-info wide"><div class="k">주변시설 분석</div><div class="v">${esc(snapshot.nearbySummary)}</div></div>
          ${bidPlanSummaryHtml(snapshot)}
        </div>
        <p class="v2-note">${esc(snapshot.tradeScopeNote)}</p>
        <p class="v2-note">동기화 key: ${esc(snapshot.sync.key || '미확인')} · 임시 key: ${esc(snapshot.sync.active || '없음')} → ${esc(snapshot.sync.mismatch ? '불일치(이전 결과 사용 차단)' : (snapshot.sync.synced ? '일치' : '확인 중'))}</p>
        ${snapshot.bidPlan ? `<p class="v2-note">${esc(snapshot.bidPlan.message || '입찰가 산정은 참고 계산이며 대출 가능 여부와 세금은 별도 확인이 필요합니다.')}</p>` : ''}
        <ul class="v2-check-list">
          ${snapshot.reasons.map((item) => `<li>${esc(item)}</li>`).join('')}
        </ul>
        <h4 class="v2-detail-title">다음 확인순서</h4>
        <ol class="v2-check-list">
          ${snapshot.nextChecks.map((item) => `<li>${esc(item)}</li>`).join('')}
        </ol>
        <p class="v2-note">이 판단은 입력값 기반 참고용입니다. 실거래가는 수익 예측이나 적정가 확정값이 아니며, 실제 입찰 전 등기부, 매각물건명세서, 점유관계, 현장조사, 추가비용을 반드시 재확인해야 합니다.</p>
      </section>
    `;
  }

  let lastFinalHtml = '';
  let lastFinalSnapshotJson = '';

  function upsertFinalJudgment() {
    const currentReport = report();
    const anchor = findAnchor();
    const existing = document.getElementById(CARD_ID);

    if (!currentReport || !anchor) {
      lastFinalHtml = '';
      lastFinalSnapshotJson = '';
      existing?.remove();
      clearFinalJudgment();
      return;
    }

    const itemScope = window.__auctionItemScope;
    const currentKey = itemScope?.fromReport?.(currentReport)?.key || '';
    const syncInfo = itemScope?.syncStatus?.(currentReport) || { key: currentKey, active: '', synced: false, mismatch: false };
    let location = loadJson(LOCATION_STORAGE_KEY);
    let trades = loadJson(TRADE_STORAGE_KEY);
    // 현재 물건 key와 다른 임시 데이터(입지·실거래·판단)는 사용하지 않는다.
    const locationKey = itemScope?.canonicalKey?.(location?.caseKey) || clean(location?.caseKey);
    if (location && (!currentKey || locationKey !== currentKey)) location = null;
    const tradesKey = itemScope?.canonicalKey?.(trades?.location?.caseKey) || clean(trades?.location?.caseKey);
    if (trades && (!currentKey || tradesKey !== currentKey)) trades = null;
    const snapshot = buildSnapshot(currentReport, location, trades, syncInfo);
    const snapshotJson = JSON.stringify({ ...snapshot, savedAt: undefined });
    if (snapshotJson !== lastFinalSnapshotJson) {
      lastFinalSnapshotJson = snapshotJson;
      saveFinalJudgment(snapshot);
    }
    const html = renderCard(currentReport, location, trades, syncInfo);

    if (existing && html === lastFinalHtml) return;
    lastFinalHtml = html;
    if (existing) existing.outerHTML = html;
    else anchor.insertAdjacentHTML('afterend', html);
  }

  setInterval(upsertFinalJudgment, 900);
})();
