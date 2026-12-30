(() => {
  const CARD_ID = 'v2DecisionConfidenceCard';
  const LOCATION_KEY = 'auction-note:v2:location-geocode';
  const TRADE_KEY = 'auction-note:v2:molit-trades';
  const FINAL_KEY = 'auction-note:v2:final-judgment';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function appState() {
    return window.__auctionV2?.state || null;
  }

  function loadJson(key) {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
    const digits = clean(value).replace(/[^0-9]/g, '');
    return digits ? Math.max(0, Number(digits)) : 0;
  }

  function hasBasicInfo(state) {
    return Boolean(state?.raw?.caseNo || state?.report?.case || state?.report?.caseNo);
  }

  function hasRightsAnalysis(report) {
    return Boolean(report?.risk || Array.isArray(report?.rights) || Array.isArray(report?.tenants));
  }

  function isVerificationConfirmed(report) {
    return report?.confirmation?.confirmed === true;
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
      if (clean(trades?.lookupStatus) === 'empty') return { key: 'empty', label: '거래 없음(조회 완료)', ok: false, partial: false, miss: '조회 완료 · 최근 6개월 거래 없음' };
      return { key: 'unknown', label: '실거래가 미확인', ok: false, partial: false, miss: '실거래가 미확인(조회 전 또는 실패)' };
    }
    if (hasExactFilter && !veryBroad) return { key: 'specific', label: '동일 단지·건물 후보', ok: true, partial: false, miss: '' };
    return { key: 'regional', label: '지역 참고시세', ok: false, partial: true, miss: '동일 건물·면적 실거래가 미확인' };
  }

  function qualitySnapshot() {
    const state = appState();
    const report = state?.report || null;
    const location = loadJson(LOCATION_KEY);
    const trades = loadJson(TRADE_KEY);
    const finalJudgment = loadJson(FINAL_KEY);
    const count = tradeCount(trades);
    const scope = tradeScope(trades);
    const minBid = numberValue(report?.basic?.['최저매각가격'] || report?.basic?.['최저가']);
    const analysisDone = hasRightsAnalysis(report);
    const verificationDone = isVerificationConfirmed(report);
    // '분석 실행 완료'와 '자료 검증 완료'를 분리한다.
    // 미확인 항목이 남아 있으면 권리분석을 '확인'으로 표시하지 않고 자료 검증을 미완료로 둔다.
    const checks = [
      { key: 'basic', label: '기본정보', ok: hasBasicInfo(state), partial: false, miss: '사건 기본정보 없음', weight: 10 },
      { key: 'analysis', label: '분석 실행 완료', ok: analysisDone, partial: false, miss: '권리분석 실행 전', weight: 12 },
      { key: 'verification', label: '자료 검증 완료', ok: verificationDone, partial: false, miss: '공식 서류·임차인·특수권리 미확인(자료 검증 미완료)', weight: 14 },
      { key: 'minBid', label: '최저가', ok: minBid > 0, partial: false, miss: '최저매각가격 없음', weight: 10 },
      { key: 'location', label: '입지 좌표', ok: Boolean(location?.x && location?.y), partial: false, miss: '주소 좌표 미확인', weight: 10 },
      { key: 'bCode', label: '법정동코드', ok: Boolean(location?.bCode), partial: false, miss: '법정동코드 미확인', weight: 10 },
      { key: 'trades', label: '실거래가', ok: scope.ok, partial: scope.partial, miss: scope.miss, weight: 12 },
      { key: 'comparison', label: '가격비교', ok: scope.ok && Boolean(trades?.comparison?.avgRatio), partial: scope.partial && Boolean(trades?.comparison?.avgRatio), miss: scope.partial ? '지역 참고시세 기준 가격비교' : '최저가와 실거래가 비교 불가', weight: 10 },
      { key: 'final', label: '종합판단', ok: Boolean(finalJudgment?.decision?.label), partial: false, miss: '입찰 판단 종합 미생성', weight: 12 },
    ];

    const pass = checks.filter((item) => item.ok).length;
    const total = checks.length;
    const ratio = Math.round(checks.reduce((sum, item) => {
      if (item.ok) return sum + item.weight;
      if (item.partial) return sum + Math.round(item.weight * 0.45);
      return sum;
    }, 0));
    let label = '낮음';
    let tone = 'danger';
    let message = '판단 근거가 부족합니다. 누락 항목을 먼저 보완해야 합니다.';
    if (!verificationDone) {
      // 분석은 돌았어도 자료 검증이 안 됐으면 높음 등급을 주지 않고, 권리분석을 '확인'으로 표기하지 않는다.
      label = ratio >= 60 ? '보통' : '낮음';
      tone = ratio >= 60 ? 'warn' : 'danger';
      message = analysisDone
        ? '분석은 실행됐지만 공식 서류·임차인·특수권리 확인(자료 검증)이 끝나지 않아 신뢰도를 확정할 수 없습니다. 미확인 항목을 보완해야 합니다.'
        : '판단 근거가 부족합니다. 누락 항목을 먼저 보완해야 합니다.';
    } else if (ratio >= 85) {
      label = '높음';
      tone = 'ok';
      message = '기초 데이터가 비교적 충분합니다. 그래도 원본 서류와 현장 확인은 필요합니다.';
    } else if (ratio >= 60) {
      label = '보통';
      tone = 'warn';
      message = '핵심 데이터는 모였지만, 일부 항목은 참고값입니다. 보완 후 판단해야 합니다.';
    }
    return {
      checks,
      pass,
      total,
      ratio,
      label,
      tone,
      analysisDone,
      verificationDone,
      verificationText: verificationDone ? '완료' : (analysisDone ? '미확인(미완료)' : '미완료'),
      message,
      missing: checks.filter((item) => !item.ok).map((item) => item.miss).filter(Boolean),
      tradeCount: count,
      tradeScope: scope.label,
    };
  }

  function pillClass(tone) {
    if (tone === 'ok') return 'ok';
    if (tone === 'danger') return 'danger';
    return 'warn';
  }

  function findAnchor() {
    return document.getElementById('v2FinalJudgmentCard')
      || document.getElementById('v2MolitTradeCard')
      || document.getElementById('v2LocationCard')
      || document.getElementById('v2BiddingSummaryCard')
      || null;
  }

  function renderCheck(item) {
    const mark = item.ok ? '확인' : (item.partial ? '참고' : '누락');
    const tone = item.ok ? 'ok' : 'warn';
    return `<div class="v2-info"><div class="k">${esc(item.label)}</div><div class="v"><span class="v2-pill ${tone}">${esc(mark)}</span></div></div>`;
  }

  function renderCard(snapshot) {
    const missingText = snapshot.missing.length ? snapshot.missing.join(' / ') : '주요 누락 항목 없음';
    return `
      <section class="v2-card" id="${CARD_ID}">
        <span class="v2-badge">데이터 품질</span>
        <h3>판단 신뢰도</h3>
        <p class="v2-note">현재 입찰 판단이 어느 정도 데이터에 근거하는지 확인합니다. 신뢰도가 낮으면 최종 판단보다 누락 항목 보완이 우선입니다.</p>
        <div class="v2-grid compact">
          <div class="v2-info wide">
            <div class="k">현재 판단 신뢰도</div>
            <div class="v"><span class="v2-pill ${pillClass(snapshot.tone)}">${esc(snapshot.label)} · ${esc(`${snapshot.ratio}%`)}</span></div>
            <p class="v2-note">${esc(snapshot.message)}</p>
          </div>
          <div class="v2-info"><div class="k">확인된 지표</div><div class="v">${esc(`${snapshot.pass}/${snapshot.total}`)}</div></div>
          <div class="v2-info"><div class="k">분석 실행 완료</div><div class="v"><span class="v2-pill ${snapshot.analysisDone ? 'ok' : 'warn'}">${esc(snapshot.analysisDone ? '완료' : '미실행')}</span></div></div>
          <div class="v2-info"><div class="k">자료 검증 완료</div><div class="v"><span class="v2-pill ${snapshot.verificationDone ? 'ok' : 'warn'}">${esc(snapshot.verificationText)}</span></div></div>
          <div class="v2-info"><div class="k">실거래가 표본</div><div class="v">${esc(`${snapshot.tradeCount}건`)}</div></div>
          <div class="v2-info"><div class="k">시세 근거 범위</div><div class="v">${esc(snapshot.tradeScope)}</div></div>
          <div class="v2-info wide"><div class="k">누락·주의 항목</div><div class="v">${esc(missingText)}</div></div>
          ${snapshot.checks.map(renderCheck).join('')}
        </div>
      </section>
    `;
  }

  let lastConfidenceHtml = '';

  function upsertConfidenceCard() {
    const state = appState();
    const existing = document.getElementById(CARD_ID);
    if (!state?.report) {
      lastConfidenceHtml = '';
      existing?.remove();
      return;
    }
    const anchor = findAnchor();
    if (!anchor) return;
    const html = renderCard(qualitySnapshot());
    if (existing && html === lastConfidenceHtml) return;
    lastConfidenceHtml = html;
    if (existing) existing.outerHTML = html;
    else anchor.insertAdjacentHTML('afterend', html);
  }

  window.__auctionConfidence = { qualitySnapshot };

  setInterval(upsertConfidenceCard, 1000);
})();
