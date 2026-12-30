(() => {
  const CARD_ID = 'v2EssentialDocumentsCard';
  const STYLE_ID = 'v2EssentialDocumentsStyles';
  const COPY_STATUS_ID = 'v2EssentialDocumentsCopyStatus';
  const FETCH_STATUS_ID = 'v2EssentialDocumentsFetchStatus';
  const CHANGE_EVENT = 'auction:result-card-change';
  const OFFICIAL_URL = 'https://www.courtauction.go.kr/';
  const DOCUMENTS = [
    {
      id: 'sale-spec',
      title: '매각물건명세서',
      checks: ['임차인·점유자', '배당요구일', '인수 문구·특별매각조건'],
    },
    {
      id: 'site-report',
      title: '현황조사보고서',
      checks: ['실제 점유자', '전입·점유 조사 내용', '조사 불능·미상 문구'],
    },
    {
      id: 'appraisal-report',
      title: '감정평가서',
      checks: ['면적·대지권', '구조·이용상태', '하자·감정 기준일'],
    },
  ];

  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function appState() {
    return window.__auctionV2?.state || null;
  }

  function root() {
    return document.getElementById('resultsSection');
  }

  function hasCase() {
    return Boolean(appState()?.raw || document.getElementById('analysisCard'));
  }

  function anchor() {
    return document.getElementById('v2RiskBriefCard')
      || document.getElementById('analysisCard')
      || document.getElementById('step2InputCard')
      || root()?.querySelector(`.v2-result-card:not(#v2WorkflowShell):not(#${CARD_ID})`);
  }

  function inputValue(id) {
    return clean(document.getElementById(id)?.value);
  }

  function caseInfo() {
    const state = appState();
    const raw = state?.raw || {};
    const basic = raw.basic || {};
    const formCase = [inputValue('saYearV2'), inputValue('saSerV2')].every(Boolean)
      ? `${inputValue('saYearV2')}타경${inputValue('saSerV2')}`
      : '';
    const objects = Array.isArray(raw.objects) ? raw.objects : [];
    const firstObject = objects[0] && typeof objects[0] === 'object' ? objects[0] : {};
    const seqRaw = clean(firstObject.dspslGdsSeq ?? firstObject.maemulSer ?? '');
    const gdsSeq = /^\d{1,3}$/.test(seqRaw) ? seqRaw : '1';
    return {
      court: clean(raw.court || basic['법원'] || inputValue('jiwonNmV2')),
      caseNo: clean(raw.caseNo || basic['사건번호'] || formCase),
      saleDate: clean(basic['매각기일']),
      gdsSeq,
    };
  }

  function caseKey(info = caseInfo()) {
    return `${clean(info.court)}|${clean(info.caseNo)}|${clean(info.gdsSeq)}`;
  }

  // 공고문 불러오기 결과는 모듈 상태로 보관해 카드가 다시 그려져도 유지한다.
  // 자동 호출하지 않는다: 사용자가 '무료 공고문 불러오기'를 누를 때만 /api/case-documents를 호출한다.
  const docState = {
    key: '',
    loading: false,
    data: null,
    error: '',
    blocked: false,
    fallback: null,
    links: null,
    applied: {},
    status: '',
    rev: 0,
  };
  let copyStatus = '';
  let copyStatusCaseKey = '';

  function resetDocStateForCase(info) {
    const key = caseKey(info);
    if (docState.key === key) return;
    docState.key = key;
    docState.loading = false;
    docState.data = null;
    docState.error = '';
    docState.blocked = false;
    docState.fallback = null;
    docState.links = null;
    docState.applied = {};
    docState.status = '';
    docState.rev += 1;
  }

  function searchCopyText(info = caseInfo()) {
    return [
      '법원경매정보 공식 문서 확인',
      `법원: ${info.court || '확인 필요'}`,
      `사건번호: ${info.caseNo || '확인 필요'}`,
      `매각기일: ${info.saleDate || '확인 필요'}`,
      '확인 문서: 매각물건명세서, 현황조사보고서, 감정평가서',
      OFFICIAL_URL,
    ].join('\n');
  }

  function renderCaseGuide(info = caseInfo()) {
    return `
      <div class="v2-grid compact v2-essential-search">
        <div class="v2-info"><div class="k">검색 법원</div><div class="v">${esc(info.court || '확인 필요')}</div></div>
        <div class="v2-info"><div class="k">사건번호</div><div class="v">${esc(info.caseNo || '확인 필요')}</div></div>
        <div class="v2-info"><div class="k">매각기일</div><div class="v">${esc(info.saleDate || '확인 필요')}</div></div>
      </div>
    `;
  }

  function availabilityText(value) {
    if (value === 'open') return '조회 성공 · 원문 확인됨';
    if (value === 'not_yet') return '조회 성공 · 원문 공개 전';
    if (value === 'error') return '조회 오류';
    return '미수집';
  }

  // 조회 성공 여부와 원문 공개 여부, 요약 수집(미수집)을 분리해 요약한다.
  function documentStatusSummary(data) {
    const availability = data?.availability || {};
    const kinds = [
      ['saleSpec', '매각물건명세서'],
      ['siteReport', '현황조사서'],
      ['appraisal', '감정평가서'],
    ];
    const items = kinds.map(([key, label]) => ({
      key,
      label,
      availability: availability[key] || 'missing',
      collected: Boolean(data?.[key]),
    }));
    const collected = items.filter((item) => item.collected).length;
    const notYet = items.filter((item) => item.availability === 'not_yet').length;
    const errors = items.filter((item) => item.availability === 'error').length;
    const missing = items.filter((item) => item.availability === 'missing').length;
    const parts = [`요약 ${collected}종 수집`];
    if (notYet) parts.push(`원문 공개 전 ${notYet}종(미수집)`);
    if (errors) parts.push(`조회 오류 ${errors}종`);
    if (missing) parts.push(`미수집 ${missing}종`);
    const verdict = collected > 0
      ? `조회 성공 — ${parts.join(' · ')}`
      : `조회 성공 — 공고문 요약 미수집 (${parts.slice(1).join(' · ') || '원문 없음'})`;
    return { items, collected, notYet, errors, missing, verdict };
  }

  function renderDocumentRows(info = caseInfo()) {
    const availability = docState.data?.availability || {};
    const byKind = {
      'sale-spec': availability.saleSpec,
      'site-report': availability.siteReport,
      'appraisal-report': availability.appraisal,
    };
    return `
      <div class="v2-essential-doc-list">
        ${DOCUMENTS.map((doc) => {
          const status = byKind[doc.id] ? availabilityText(byKind[doc.id]) : '미수집';
          return `
          <div class="v2-essential-doc" data-document-kind="${esc(doc.id)}" ${byKind[doc.id] ? `data-document-status="${esc(status)}"` : 'data-document-status="확인 필요"'}>
            <div>
              <strong>${esc(doc.title)}</strong>
              <span>공식 사이트에서 원문 확인</span>
            </div>
            <div><span class="v2-pill ${byKind[doc.id] === 'open' ? 'no' : 'unknown'}">${esc(status)}</span></div>
            <ul>${doc.checks.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
          </div>
        `;
        }).join('')}
      </div>
    `;
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .v2-essential-search { margin-top:14px; }
      .v2-essential-doc-list { display:grid; gap:10px; margin-top:14px; }
      .v2-essential-doc { display:grid; grid-template-columns:minmax(150px,.8fr) minmax(92px,.4fr) minmax(0,1.6fr); gap:12px; align-items:start; padding:12px; border:1px solid var(--line); border-radius:12px; background:var(--bg); }
      .v2-essential-doc strong, .v2-essential-doc span { display:block; }
      .v2-essential-doc strong { font-size:15px; }
      .v2-essential-doc span { margin-top:4px; color:var(--ink-3); font-size:12px; line-height:1.45; }
      .v2-essential-doc ul { margin:0; padding-left:18px; color:var(--ink-2); font-size:13px; line-height:1.55; }
      #${COPY_STATUS_ID} { align-self:center; min-height:20px; }
      .v2-essential-result { margin-top:14px; display:grid; gap:12px; }
      .v2-essential-status-summary { padding:10px 12px; border:1px solid var(--line); border-radius:10px; background:var(--bg); font-size:13px; font-weight:700; color:var(--ink-2); line-height:1.5; }
      .v2-essential-section { border:1px solid var(--line); border-radius:14px; padding:14px; background:#fff; }
      .v2-essential-section h4 { margin:0 0 8px; font-size:15px; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
      .v2-essential-text { white-space:pre-wrap; word-break:break-word; font-size:13px; line-height:1.6; color:var(--ink-2); margin:4px 0 0; }
      .v2-essential-list { margin:6px 0 0; padding-left:18px; font-size:13px; line-height:1.6; color:var(--ink-2); }
      .v2-essential-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; }
      .v2-essential-warn { border:1px solid #fedf89; background:#fff9ec; color:#7a4d00; border-radius:10px; padding:10px 12px; font-size:13px; line-height:1.55; margin-top:8px; }
      .v2-essential-linkboard { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
      .v2-essential-mobile-list { display:grid; gap:8px; margin-top:8px; }
      .v2-essential-mobile-item { border:1px solid var(--line); border-radius:10px; padding:10px; font-size:13px; line-height:1.55; }
      @media (max-width: 720px) {
        .v2-essential-doc { grid-template-columns:1fr; }
      }
    `;
    document.head.appendChild(style);
  }

  function formatWon(value) {
    const n = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) && n > 0 ? `${Math.round(n).toLocaleString('ko-KR')}원` : '-';
  }

  function infoField(label, value) {
    return `<div class="v2-info"><div class="k">${esc(label)}</div><div class="v">${esc(clean(value) || '-')}</div></div>`;
  }

  function infoText(label, value) {
    const text = clean(value);
    return `<div class="v2-info"><div class="k">${esc(label)}</div><div class="v">${text ? `<span class="v2-essential-text">${esc(value)}</span>` : '-'}</div></div>`;
  }

  function renderLinks(links) {
    const items = [];
    if (links?.officialSearch || OFFICIAL_URL) {
      items.push(`<a class="v2-secondary-btn" href="${esc(links?.officialSearch || OFFICIAL_URL)}" target="_blank" rel="noopener noreferrer">법원경매정보에서 사건 검색</a>`);
    }
    if (links?.appraisalViewer) {
      items.push(`<a class="v2-secondary-btn" href="${esc(links.appraisalViewer)}" target="_blank" rel="noopener noreferrer">감정평가서 공식 뷰어 열기</a>`);
    }
    return `<div class="v2-essential-linkboard">${items.join('')}</div>`;
  }

  function renderSaleSpec(saleSpec, availability) {
    if (availability === 'not_yet') {
      return `
        <div class="v2-essential-section" data-essential-section="sale-spec">
          <h4>매각물건명세서 요약 <span class="v2-pill unknown">조회 성공 · 원문 공개 전</span></h4>
          <p class="v2-note">원문이 아직 공개되지 않아 요약을 수집하지 못했습니다(미수집). 매각기일 7일 전부터 공개되는 사건이 많습니다.</p>
          ${renderLinks({ officialSearch: docState.links?.saleSpecViewer || docState.links?.officialSearch })}
        </div>
      `;
    }
    if (!saleSpec) {
      return `
        <div class="v2-essential-section" data-essential-section="sale-spec">
          <h4>매각물건명세서 요약 <span class="v2-pill unknown">${esc(availability === 'error' ? '조회 오류' : '미수집')}</span></h4>
          <p class="v2-note">${esc(clean(docState.data?.errors?.saleSpec) || '매각물건명세서 요약을 수집하지 못했습니다(미수집).')}</p>
          ${renderLinks({ officialSearch: docState.links?.saleSpecViewer || docState.links?.officialSearch })}
        </div>
      `;
    }
    const fp = saleSpec.firstPriority;
    const objects = Array.isArray(saleSpec.objects) ? saleSpec.objects : [];
    const statusItems = Array.isArray(saleSpec.statusItems) ? saleSpec.statusItems : [];
    return `
      <div class="v2-essential-section" data-essential-section="sale-spec">
        <h4>매각물건명세서 요약 <span class="v2-pill no">${esc(availabilityText(availability))}</span></h4>
        <div class="v2-grid compact">
          ${infoField('최선순위', saleSpec.firstPriorityRaw || '-')}
          ${infoField('작성일', saleSpec.writtenDate || '-')}
          ${infoField('매각기일', saleSpec.saleDate || '-')}
          ${infoField('감정가', formatWon(saleSpec.appraisalAmount))}
          ${infoField('최저가', formatWon(saleSpec.minPrice))}
          ${infoField('유찰', `${Number(saleSpec.failCount || 0)}회`)}
          ${infoField('배당요구종기', saleSpec.dividendDeadline || '-')}
        </div>
        <div class="v2-grid compact" style="margin-top:8px;">
          ${infoText('매각으로 소멸하지 않는 권리(인수권리)', saleSpec.nonExtinguishedRights || '없음(기재 없음)')}
          ${infoText('법정지상권 등', saleSpec.statutorySuperficies || '없음(기재 없음)')}
          ${infoText('비고(특별매각조건 포함)', [saleSpec.note, saleSpec.specialSaleCondition].filter(Boolean).join('\n') || '없음')}
        </div>
        ${objects.length ? `<ul class="v2-essential-list">${objects.map((obj) => `<li>${esc([obj.kind, obj.address, obj.landCategory, obj.area, obj.buildingName, obj.buildingDetail].filter(Boolean).join(' / '))}${obj.appraisalAmount ? ` · 감정 ${esc(formatWon(obj.appraisalAmount))}` : ''}</li>`).join('')}</ul>` : ''}
        ${statusItems.length ? `<details style="margin-top:8px;"><summary class="v2-note">감정 요항 ${statusItems.length}항목 보기</summary><ul class="v2-essential-list">${statusItems.map((item) => `<li><b>${esc(item.label)}</b>: ${esc(item.text.replace(/\n+/g, ' '))}</li>`).join('')}</ul></details>` : ''}
        <p class="v2-note">${esc(saleSpec.viewerNote || '')}</p>
        ${renderLinks({ officialSearch: saleSpec.viewerUrl || docState.links?.saleSpecViewer || docState.links?.officialSearch })}
        ${fp && fp.date ? `
          <div class="v2-essential-actions">
            <button type="button" class="v2-secondary-btn" data-essential-apply="malso" ${docState.applied.malso ? 'disabled' : ''}>${docState.applied.malso ? '최선순위 반영됨' : '최선순위 → Step 2 반영'}</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderSiteReport(siteReport, availability) {
    if (availability === 'not_yet') {
      return `
        <div class="v2-essential-section" data-essential-section="site-report">
          <h4>현황조사서 <span class="v2-pill unknown">조회 성공 · 원문 공개 전</span></h4>
          <p class="v2-note">원문이 아직 공개되지 않아 요약을 수집하지 못했습니다(미수집). 매각기일 2주 전부터 공개되는 사건이 많습니다.</p>
        </div>
      `;
    }
    if (!siteReport) {
      return `
        <div class="v2-essential-section" data-essential-section="site-report">
          <h4>현황조사서 <span class="v2-pill unknown">${esc(availability === 'error' ? '조회 오류' : '미수집')}</span></h4>
          <p class="v2-note">${esc(clean(docState.data?.errors?.siteReport) || '현황조사서를 수집하지 못했습니다(미수집).')}</p>
        </div>
      `;
    }
    const occupancy = Array.isArray(siteReport.occupancy) ? siteReport.occupancy : [];
    const tenants = Array.isArray(siteReport.tenants) ? siteReport.tenants : [];
    return `
      <div class="v2-essential-section" data-essential-section="site-report">
        <h4>현황조사서 <span class="v2-pill no">${esc(availabilityText(availability))}</span></h4>
        <div class="v2-grid compact">
          ${infoField('조사일시', siteReport.surveyDateTime || '-')}
          ${infoField('접수일', siteReport.receivedDate || '-')}
          ${infoField('발송일', siteReport.sentDate || '-')}
          ${infoField('임차인', `${Number(siteReport.tenantCount || 0)}명`)}
        </div>
        ${siteReport.occupancyNote ? `<div class="v2-essential-warn">${esc(siteReport.occupancyNote)}</div>` : ''}
        ${occupancy.length ? `<ul class="v2-essential-list">${occupancy.map((row) => `<li><b>${esc(row.address || '물건')}</b> (임차인 ${Number(row.tenantCount || 0)}명)${row.possession ? `<div class="v2-essential-text">${esc(row.possession)}</div>` : ''}${row.note ? `<div class="v2-note">${esc(row.note)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="v2-note">점유관계 조사 내용이 비어 있습니다.</p>'}
        ${tenants.length ? `
          <div class="v2-essential-mobile-list">
            ${tenants.map((t) => `<div class="v2-essential-mobile-item"><b>${esc(t.name || '임차인')}</b> · 전입 ${esc(t.moveIn || '-')} · 확정 ${esc(t.fixed || '-')} · 보증금 ${esc(t.deposit || '-')}${t.rent ? ` · 차임 ${esc(t.rent)}` : ''}${t.part ? `<div>점유부분: ${esc(t.part)}</div>` : ''}${t.note ? `<div>비고: ${esc(t.note)}</div>` : ''}</div>`).join('')}
          </div>
          <div class="v2-essential-actions">
            <button type="button" class="v2-secondary-btn" data-essential-apply="tenants" ${docState.applied.tenants ? 'disabled' : ''}>${docState.applied.tenants ? '임차인 반영됨' : '현황조사서 임차인 → Step 2 반영'}</button>
          </div>
        ` : '<p class="v2-note">현황조사서에 임차인 내역이 없습니다(토지 물건이거나 조사 내용 없음).</p>'}
        <p class="v2-note">현황조사서의 점유자·점유관계는 조사 시점 기준이며 이후 변동될 수 있습니다.</p>
      </div>
    `;
  }

  function renderAppraisal(appraisal, availability, saleSpec) {
    const sale = saleSpec || {};
    const hasSpecialCandidates = Boolean(clean(sale.nonExtinguishedRights) || clean(sale.statutorySuperficies));
    if (availability === 'not_yet') {
      return `
        <div class="v2-essential-section" data-essential-section="appraisal-report">
          <h4>감정평가서 <span class="v2-pill unknown">조회 성공 · 원문 공개 전</span></h4>
          <p class="v2-note">원문이 아직 공개되지 않아 요약을 수집하지 못했습니다(미수집). 매각기일 2주 전부터 공개되는 사건이 많습니다.</p>
        </div>
      `;
    }
    if (!appraisal) {
      return `
        <div class="v2-essential-section" data-essential-section="appraisal-report">
          <h4>감정평가서 <span class="v2-pill unknown">${esc(availability === 'error' ? '조회 오류' : '미수집')}</span></h4>
          <p class="v2-note">${esc(clean(docState.data?.errors?.appraisal) || '감정평가서 정보를 수집하지 못했습니다(미수집).')}</p>
          ${hasSpecialCandidates ? `<div class="v2-essential-actions"><button type="button" class="v2-secondary-btn" data-essential-apply="specials" ${docState.applied.specials ? 'disabled' : ''}>${docState.applied.specials ? '인수권리 반영됨' : '인수권리 → Step 2 특수권리 반영'}</button></div>` : ''}
        </div>
      `;
    }
    const objects = Array.isArray(appraisal.objects) ? appraisal.objects : [];
    const items = Array.isArray(appraisal.statusItems) ? appraisal.statusItems : [];
    const outside = Array.isArray(appraisal.presentedOutside) ? appraisal.presentedOutside : [];
    const months = appraisal.priceBaseMonthsElapsed;
    return `
      <div class="v2-essential-section" data-essential-section="appraisal-report">
        <h4>감정평가서 <span class="v2-pill no">${esc(availabilityText(availability))}</span></h4>
        <div class="v2-grid compact">
          ${infoField('가격시점', appraisal.priceBaseDate || '-')}
          ${infoField('조사일', appraisal.surveyDate || '-')}
          ${infoField('작성일', appraisal.writtenDate || '-')}
          ${infoField('보고서번호', appraisal.reportNo || '-')}
        </div>
        ${appraisal.priceBaseStale ? `<div class="v2-essential-warn">가격시점(${esc(appraisal.priceBaseDate)})이 매각기일(${esc(appraisal.saleDate || '-')}) 기준 ${Number(months)}개월 전입니다. 감정가·면적·현황을 현재 시세와 다시 대조하세요.</div>` : (months !== null ? `<p class="v2-note">가격시점은 매각기일 기준 ${Number(months)}개월 전입니다.</p>` : '')}
        ${objects.length ? `<ul class="v2-essential-list">${objects.map((obj) => `<li>${esc([obj.kind, obj.address, obj.landCategory, obj.area, obj.buildingName, obj.buildingDetail].filter(Boolean).join(' / '))}${obj.appraisalAmount ? ` · 감정 ${esc(formatWon(obj.appraisalAmount))}` : ''}</li>`).join('')}</ul>` : ''}
        ${items.length ? `<details style="margin-top:8px;"><summary class="v2-note">감정 요항 ${items.length}항목 보기</summary><ul class="v2-essential-list">${items.map((item) => `<li><b>${esc(item.label)}</b>: ${esc(item.text.replace(/\n+/g, ' '))}</li>`).join('')}</ul></details>` : ''}
        ${outside.length ? `<div class="v2-essential-warn">제시외 건물 ${outside.length}건이 있습니다. ${esc(outside.map((o) => [o.usage, o.structure, o.area, o.note].filter(Boolean).join(' ')).join(' / '))}</div>` : ''}
        ${appraisal.viewerUrl ? `<div class="v2-essential-actions"><a class="v2-secondary-btn" href="${esc(appraisal.viewerUrl)}" target="_blank" rel="noopener noreferrer">감정평가서 공식 뷰어 열기</a></div>` : ''}
        <p class="v2-note">${esc(appraisal.viewerNote || '')}</p>
        ${hasSpecialCandidates ? `
          <div class="v2-essential-actions">
            <button type="button" class="v2-secondary-btn" data-essential-apply="specials" ${docState.applied.specials ? 'disabled' : ''}>${docState.applied.specials ? '인수권리 반영됨' : '인수권리 → Step 2 특수권리 반영'}</button>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderDocumentsResult() {
    if (!docState.key) return '';
    if (docState.loading) {
      return `<div class="v2-essential-result" id="v2EssentialDocumentsResult"><div class="v2-loading"><span class="v2-spinner"></span><div><h4>무료 공고문을 불러오는 중...</h4><p class="v2-note">매각물건명세서 요약 → 현황조사서 → 감정평가서 순서로 조회합니다. 호출 간 1.5초 간격이 있어 최대 수 초 걸립니다.</p></div></div></div>`;
    }
    if (docState.error) {
      const fallback = docState.fallback || null;
      const links = docState.links || fallback?.links || null;
      return `
        <div class="v2-essential-result" id="v2EssentialDocumentsResult">
          <div class="v2-essential-section">
            <h4>${docState.blocked ? '대법원 자동 조회 일시 차단' : '공고문을 불러오지 못했습니다'}</h4>
            <p class="v2-note">${esc(docState.error)}</p>
            ${fallback?.message ? `<p class="v2-note">${esc(fallback.message)}</p>` : ''}
            ${renderLinks(links || { officialSearch: OFFICIAL_URL })}
          </div>
        </div>
      `;
    }
    const data = docState.data;
    if (!data) return '';
    const availability = data.availability || {};
    const summary = documentStatusSummary(data);
    return `
      <div class="v2-essential-result" id="v2EssentialDocumentsResult">
        <div class="v2-essential-status-summary" data-essential-status-summary>${esc(summary.verdict)}</div>
        ${renderSaleSpec(data.saleSpec, availability.saleSpec)}
        ${renderSiteReport(data.siteReport, availability.siteReport)}
        ${renderAppraisal(data.appraisal, availability.appraisal, data.saleSpec)}
        <p class="v2-note">${esc((data.notices || []).join(' '))}</p>
      </div>
    `;
  }

  function renderCard() {
    const info = caseInfo();
    return `
      <span class="v2-badge">필수 문서</span>
      <h3>입찰 전 공식 문서 확인</h3>
      <p class="v2-note">매각물건명세서·현황조사서·감정평가서 요약을 대법원 경매정보에서 바로 불러와 입찰 판단에 반영할 수 있습니다. 버튼을 누르기 전에는 문서 존재 여부와 공개 상태는 자동 판정하지 않습니다. 원문은 공식 사이트에서 한 번 더 확인하세요.</p>
      ${renderCaseGuide(info)}
      <div class="v2-cta-row">
        <button type="button" class="v2-btn" data-essential-fetch="documents" ${docState.loading ? 'disabled' : ''}>${docState.loading ? '공고문 불러오는 중...' : '무료 공고문 불러오기'}</button>
        <span id="${FETCH_STATUS_ID}" class="v2-note" aria-live="polite">${esc(docState.status || '버튼을 누를 때만 대법원에 공고문 3종을 순차 조회합니다(호출 간 1.5초·사건별 캐시).')}</span>
      </div>
      ${renderDocumentRows(info)}
      ${renderDocumentsResult()}
      <div class="v2-cta-row">
        <a class="v2-secondary-btn" href="${OFFICIAL_URL}" target="_blank" rel="noopener noreferrer">공식 사이트에서 사건 검색</a>
        <button type="button" class="v2-secondary-btn" data-essential-copy="search">검색값 복사</button>
        <span id="${COPY_STATUS_ID}" class="v2-note" aria-live="polite"></span>
      </div>
      <p class="v2-note">매각물건명세서의 임차인·배당요구·인수 문구, 현황조사서의 점유관계, 감정평가서의 면적·대지권·하자는 입찰 전 직접 확인 대상으로 남깁니다. 자동 추출 값은 참고값이며 원본과 대조해야 합니다.</p>
    `;
  }

  async function copySearchText() {
    const text = searchCopyText();
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  }

  function setCopyStatus(message) {
    copyStatus = message || '';
    const status = document.getElementById(COPY_STATUS_ID);
    if (status) status.textContent = message || '';
  }

  function setFetchStatus(message) {
    docState.status = message || '';
    const status = document.getElementById(FETCH_STATUS_ID);
    if (status) status.textContent = message || '';
  }

  async function loadDocuments() {
    if (docState.loading) return;
    const info = caseInfo();
    if (!info.court || !info.caseNo) {
      setFetchStatus('사건번호 조회 후 무료 공고문을 불러올 수 있습니다.');
      return;
    }
    const key = caseKey(info);
    resetDocStateForCase(info);
    docState.key = key;
    docState.loading = true;
    docState.error = '';
    docState.blocked = false;
    docState.fallback = null;
    docState.links = null;
    docState.data = null;
    docState.applied = {};
    docState.status = '대법원 경매정보에서 무료 공고문을 불러오는 중입니다...';
    docState.rev += 1;
    upsert();

    try {
      const res = await fetch('/api/case-documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ court: info.court, csNo: info.caseNo, gdsSeq: info.gdsSeq }),
      });
      const data = await res.json().catch(() => ({}));
      if (caseKey(caseInfo()) !== key) return;
      docState.loading = false;
      if (!res.ok || !data.ok) {
        docState.blocked = Boolean(data.blocked || res.status === 503);
        docState.error = clean(data.error || '무료 공고문을 불러오지 못했습니다.');
        docState.fallback = data.fallback || null;
        docState.links = data.links || data.fallback?.links || null;
        docState.status = docState.blocked ? '일시 차단으로 공식 사이트 링크를 안내합니다.' : '공고문을 불러오지 못했습니다.';
      } else {
        docState.data = data;
        docState.links = data.links || null;
        const summary = documentStatusSummary(data);
        docState.status = `${data.cached ? '캐시 · ' : ''}${summary.verdict}. 원문과 대조하세요.`;
      }
    } catch (error) {
      if (caseKey(caseInfo()) !== key) return;
      docState.loading = false;
      docState.error = clean(error?.message || String(error));
      docState.status = '공고문을 불러오지 못했습니다.';
    }
    docState.rev += 1;
    upsert();
  }

  function specialFromText(line) {
    const text = clean(line);
    const type = /유치권/.test(text) ? '유치권'
      : /법정지상권/.test(text) ? '법정지상권'
        : /분묘/.test(text) ? '분묘기지권'
          : /예고등기/.test(text) ? '예고등기'
            : /가처분/.test(text) ? '가처분'
              : /가압류/.test(text) ? '가압류'
                : '기타';
    return { type, holder: '', date: '', amount: text.slice(0, 200) };
  }

  function afterApply(message) {
    const state = appState();
    if (state) {
      state.step2Visible = true;
      window.__auctionV2?.renderResults?.({ keepScroll: true });
      window.__auctionWorkflowShell?.moveTo?.('input');
    }
    docState.status = message;
    docState.rev += 1;
    upsert();
    setTimeout(() => document.getElementById('step2InputCard')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 80);
  }

  function applyCandidate(kind) {
    const state = appState();
    const data = docState.data;
    if (!state || !data) return;
    if (kind === 'malso') {
      const fp = data.saleSpec?.firstPriority;
      if (!fp || !fp.date) return;
      state.manual.malso = {
        ...state.manual.malso,
        date: fp.date,
        type: fp.manualType || '기타',
      };
      docState.applied.malso = true;
      afterApply('최선순위 접수일·권리종류를 Step 2에 반영했습니다. 권리자·채권금액은 등기부에서 확인해 입력하세요.');
      return;
    }
    if (kind === 'tenants') {
      const rows = (data.siteReport?.tenants || [])
        .map((t) => ({ name: clean(t.name), moveIn: clean(t.moveIn), fixed: clean(t.fixed), deposit: clean(t.deposit) }))
        .filter((t) => t.name || t.moveIn || t.fixed || t.deposit);
      if (!rows.length) return;
      state.manual.tenants = rows;
      docState.applied.tenants = true;
      afterApply('현황조사서 임차인 정보를 Step 2에 반영했습니다. 보증금·전입일·확정일자는 원문과 대조하세요.');
      return;
    }
    if (kind === 'specials') {
      const sale = data.saleSpec || {};
      const lines = [];
      String(sale.nonExtinguishedRights || '').split(/\n+/).map(clean).filter(Boolean).forEach((line) => lines.push(specialFromText(line)));
      String(sale.statutorySuperficies || '').split(/\n+/).map(clean).filter(Boolean).forEach((line) => lines.push({ ...specialFromText(line), type: '법정지상권' }));
      if (!lines.length) return;
      const existing = Array.isArray(state.manual.specials) ? state.manual.specials : [];
      const seen = new Set(existing.map((s) => clean(s.amount)));
      state.manual.specials = [...existing, ...lines.filter((s) => !seen.has(clean(s.amount)))].slice(0, 10);
      docState.applied.specials = true;
      afterApply('매각물건명세서 인수권리 문구를 Step 2 특수권리에 반영했습니다. 원문 문구를 확인하세요.');
    }
  }

  function bindCard(card) {
    if (card.dataset.essentialDocsBound === '1') return;
    card.dataset.essentialDocsBound = '1';
    card.addEventListener('click', async (event) => {
      const fetchButton = event.target.closest('[data-essential-fetch]');
      if (fetchButton) {
        await loadDocuments();
        return;
      }
      const applyButton = event.target.closest('[data-essential-apply]');
      if (applyButton) {
        applyCandidate(applyButton.dataset.essentialApply);
        return;
      }
      const button = event.target.closest('[data-essential-copy]');
      if (!button) return;
      button.disabled = true;
      setCopyStatus('복사 중...');
      try {
        const ok = await copySearchText();
        setCopyStatus(ok ? '검색값을 복사했습니다.' : '복사를 완료하지 못했습니다.');
      } catch (_) {
        setCopyStatus('복사를 완료하지 못했습니다.');
      } finally {
        button.disabled = false;
      }
    });
  }

  function dispatchChange() {
    document.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { source: CARD_ID } }));
  }

  let upserting = false;

  function upsert() {
    if (upserting) return;
    upserting = true;
    try {
      upsertCard();
    } finally {
      upserting = false;
    }
  }

  function upsertCard() {
    const resultRoot = root();
    if (!resultRoot) return;
    const existing = document.getElementById(CARD_ID);
    if (!hasCase()) {
      if (existing) {
        existing.remove();
        dispatchChange();
      }
      return;
    }

    const info = caseInfo();
    resetDocStateForCase(info);
    const currentCopyKey = `${info.court}:${info.caseNo}`;
    if (currentCopyKey !== copyStatusCaseKey) {
      copyStatusCaseKey = currentCopyKey;
      copyStatus = '';
    }

    const target = anchor();
    if (!target || target === existing) return;
    injectStyles();
    const signature = [info.court, info.caseNo, info.saleDate, info.gdsSeq, docState.key, docState.rev, docState.loading, docState.error, copyStatus].join('|');
    const card = existing || document.createElement('section');
    const isNew = !existing;
    if (card.id !== CARD_ID) card.id = CARD_ID;
    const nextEssentialClass = card.classList.contains('v2-workflow-card-hidden') ? 'v2-result-card v2-workflow-card-hidden' : 'v2-result-card';
    if (card.className !== nextEssentialClass) card.className = nextEssentialClass;
    if (card.dataset.workflowStep !== 'risk') card.dataset.workflowStep = 'risk';
    if (!isNew && card.dataset.essentialRenderSignature === signature) {
      if (card.previousElementSibling !== target && !card.dataset.resultOrderIndex) {
        target.insertAdjacentElement('afterend', card);
        dispatchChange();
      }
      return;
    }
    card.dataset.essentialRenderSignature = signature;
    card.innerHTML = renderCard();
    bindCard(card);

    if (isNew) {
      target.insertAdjacentElement('afterend', card);
      dispatchChange();
    } else if (card.previousElementSibling !== target && !card.dataset.resultOrderIndex) {
      target.insertAdjacentElement('afterend', card);
      dispatchChange();
    }
  }

  function observe() {
    const resultRoot = root();
    if (!resultRoot || resultRoot.dataset.essentialDocsObserved === '1' || !window.MutationObserver) return;
    resultRoot.dataset.essentialDocsObserved = '1';
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === 'childList')) upsert();
    });
    observer.observe(resultRoot, { childList: true });
  }

  document.addEventListener('DOMContentLoaded', () => {
    observe();
    upsert();
  });
  document.addEventListener(CHANGE_EVENT, (event) => {
    if (event?.detail?.source === CARD_ID) return;
    upsert();
  });
  window.__auctionEssentialDocuments = {
    upsert,
    CARD_ID,
    OFFICIAL_URL,
    DOCUMENTS: DOCUMENTS.map((doc) => ({ ...doc })),
    caseInfo,
    searchCopyText,
    availabilityText,
    documentStatusSummary,
  };
})();
