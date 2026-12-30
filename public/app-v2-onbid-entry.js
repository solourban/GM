(() => {
  const TAB = 'onbid';
  const PANEL_ID = 'v2OnbidEntryPanel';
  const DEFAULT_NUM_OF_ROWS = 20;
  const MAX_PAGE_NO = 1000;
  const NUM_OF_ROWS_OPTIONS = [20, 50, 100];
  const PVCT_TRGT_OPTIONS = [
    ['N', '입찰가능 (수의계약 불가)'],
    ['Y', '수의계약 가능'],
    ['ALL', '전체 (N+Y)'],
  ];
  const PVCT_TRGT_SUMMARY = { N: '입찰가능(N)', Y: '수의계약가능(Y)', ALL: '전체(N+Y)' };
  const PRPT_DIV_OPTIONS = [
    ['', '전체 재산유형'],
    ['0007', '압류재산'],
    ['0010', '국유재산'],
    ['0002', '공유재산'],
    ['0003', '금융권담보재산'],
    ['0005', '기타일반재산'],
  ];
  const PRPT_DIV_LABELS = Object.fromEntries(PRPT_DIV_OPTIONS);
  const PAGINATION_HINT = '같은 소재지/물건이 몰릴 때는 시·도나 기간을 좁히거나 다음 페이지로 넘기세요.';
  // API 키 설정 여부와 실제 API 정상 작동 여부를 분리해 보여 주기 위한 상태 저장 키.
  const API_STATUS_KEY = 'auction-note:v2:onbid-api-status';
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const onbidState = {
    config: null,
    status: 'idle',
    // API 키 설정 여부(config.hasOnbid)와 별개로, 실제 호출 결과: unknown | ok | error
    apiStatus: 'unknown',
    apiHttpStatus: 0,
    apiCheckedAt: '',
    apiMessage: '',
    lastQuery: null,
    error: '',
    items: [],
    totalCount: 0,
    totalPages: 1,
    pageNo: 1,
    numOfRows: DEFAULT_NUM_OF_ROWS,
    rawCount: 0,
    filteredOutCount: 0,
    pvctTrgtYn: 'N',
    prptDivCd: '',
    requestId: '',
    diagnostic: null,
    upstream: null,
    filters: { lctnSdnm: '', lctnSggnm: '', keyword: '', bidPrdYmdStart: '', bidPrdYmdEnd: '', pvctTrgtYn: 'N', prptDivCd: '' },
    detailStatus: 'idle',
    detailError: '',
    detail: null,
    detailRequestId: '',
    detailCltrMngNo: '',
    detailPbctCdtnNo: '',
  };

  function normalizePvctTrgt(value) {
    const v = clean(value).toUpperCase();
    return PVCT_TRGT_OPTIONS.some(([code]) => code === v) ? v : 'N';
  }

  function normalizePrptDiv(value) {
    const v = clean(value).replace(/[^0-9]/g, '');
    return Object.prototype.hasOwnProperty.call(PRPT_DIV_LABELS, v) ? v : '';
  }

  function normalizeNumOfRows(value) {
    const n = Number(clean(value).replace(/[^0-9]/g, ''));
    return NUM_OF_ROWS_OPTIONS.includes(n) ? n : DEFAULT_NUM_OF_ROWS;
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function state() {
    return window.__auctionV2?.state || null;
  }

  function resultRoot() {
    return window.__auctionV2?.tabResultsRoot?.() || document.getElementById('v2TabResultsSection');
  }

  function statusPill(ok, readyLabel = '준비됨', failLabel = '설정 필요') {
    return `<span class="v2-pill ${ok ? 'no' : 'unknown'}">${esc(ok ? readyLabel : failLabel)}</span>`;
  }

  // 키 설정 여부(설정됨/미설정)와 실제 API 작동 상태(정상/일시 오류/미확인)를 별도 배지로 보여 준다.
  function keyStatusPill(ready) {
    return `<span class="v2-pill ${ready ? 'no' : 'unknown'}" data-onbid-key-status="${ready ? 'set' : 'unset'}">${esc(ready ? '설정됨' : '미설정')}</span>`;
  }

  function apiStatusMeta(ready = Boolean(onbidState.config?.hasOnbid)) {
    if (!ready) return { key: 'unknown', label: '미확인 (키 미설정)', tone: 'unknown', detail: 'ONBID_API_KEY를 설정하면 실제 호출 상태를 확인할 수 있습니다.' };
    if (onbidState.apiStatus === 'ok') return { key: 'ok', label: '정상', tone: 'no', detail: '마지막 온비드 API 호출이 정상 응답했습니다.' };
    if (onbidState.apiStatus === 'error') {
      const status = Number(onbidState.apiHttpStatus) || 0;
      const badGateway = status === 502 || status === 503 || status === 504 || /502|504|일시/.test(onbidState.apiMessage || '');
      const label = badGateway ? `일시 오류 ${status || 502}` : (status ? `오류 HTTP ${status}` : '오류 (응답 없음)');
      return {
        key: 'error',
        label,
        tone: 'yes',
        detail: badGateway
          ? '키는 설정되어 있으나 온비드 목록 API가 일시 오류를 반환했습니다. 잠시 후 재시도하세요.'
          : (clean(onbidState.apiMessage) || '온비드 API 호출이 실패했습니다. 잠시 후 재시도하세요.'),
      };
    }
    return { key: 'unknown', label: '미확인 (아직 호출 전)', tone: 'unknown', detail: '아직 온비드 API를 호출하지 않아 실제 작동 여부를 확인하지 않았습니다.' };
  }

  function apiStatusPill(ready) {
    const meta = apiStatusMeta(ready);
    return `<span class="v2-pill ${meta.tone}" data-onbid-api-status="${meta.key}" data-onbid-api-http="${esc(String(onbidState.apiHttpStatus || ''))}">${esc(meta.label)}</span>`;
  }

  function formatCheckedAt(iso) {
    const text = clean(iso);
    if (!text) return '';
    const d = new Date(text);
    if (Number.isNaN(d.getTime())) return text;
    return d.toLocaleString('ko-KR');
  }

  function loadApiStatus() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(API_STATUS_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return;
      onbidState.apiStatus = ['ok', 'error'].includes(saved.apiStatus) ? saved.apiStatus : 'unknown';
      onbidState.apiHttpStatus = Number(saved.apiHttpStatus) || 0;
      onbidState.apiCheckedAt = clean(saved.apiCheckedAt);
      onbidState.apiMessage = clean(saved.apiMessage).slice(0, 200);
    } catch (_) {}
  }

  function saveApiStatus() {
    try {
      sessionStorage.setItem(API_STATUS_KEY, JSON.stringify({
        apiStatus: onbidState.apiStatus,
        apiHttpStatus: onbidState.apiHttpStatus,
        apiCheckedAt: onbidState.apiCheckedAt,
        apiMessage: onbidState.apiMessage,
      }));
    } catch (_) {}
  }

  function markApiStatus(ok, info = {}) {
    onbidState.apiStatus = ok ? 'ok' : 'error';
    onbidState.apiHttpStatus = ok ? 200 : (Number(info.httpStatus) || 0);
    onbidState.apiCheckedAt = new Date().toISOString();
    onbidState.apiMessage = ok ? '' : clean(info.message || '').slice(0, 200);
    saveApiStatus();
  }

  function renderApiErrorNotice() {
    if (!onbidState.config?.hasOnbid) return '';
    const meta = apiStatusMeta(true);
    if (meta.key !== 'error') return '';
    return `
      <div class="v2-onbid-api-alert" data-onbid-api-alert="error" role="alert">
        <strong>키 설정은 됐지만 온비드 API가 지금 정상 작동하지 않습니다 (${esc(meta.label)})</strong>
        <p>${esc(meta.detail)}${onbidState.apiCheckedAt ? ` · 마지막 확인 ${esc(formatCheckedAt(onbidState.apiCheckedAt))}` : ''}</p>
        <div class="v2-cta-row">
          <button type="button" class="v2-btn" data-onbid-action="retry">재시도</button>
        </div>
      </div>
    `;
  }

  function itemValue(item, keys) {
    for (const key of keys) {
      const value = clean(item?.[key]);
      if (value) return value;
    }
    return '';
  }

  function formatMoney(value) {
    const text = clean(value);
    if (!text) return '-';
    const numeric = text.replace(/[^0-9.-]/g, '');
    const number = Number(numeric);
    if (!Number.isFinite(number) || numeric === '') return text;
    return `${Math.round(number).toLocaleString('ko-KR')}원`;
  }

  function formatDate(value) {
    const text = clean(value);
    if (!text) return '';
    const digits = text.replace(/[^0-9]/g, '');
    if (digits.length >= 12) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)} ${digits.slice(8, 10)}:${digits.slice(10, 12)}`;
    if (digits.length >= 8) return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
    return text;
  }

  function displayValue(value, fallback = '-') {
    const text = clean(value);
    return text || fallback;
  }

  function renderDiagnosticNote(diagnostic) {
    if (!diagnostic) return '';
    const filters = Array.isArray(diagnostic.appliedFilters) && diagnostic.appliedFilters.length
      ? `조건: ${diagnostic.appliedFilters.join(' / ')}`
      : '조건: 전체';
    const parts = [filters];
    if (diagnostic.rawCount !== undefined && diagnostic.rawCount !== null) {
      const filteredOut = Number(diagnostic.filteredOutCount) || 0;
      parts.push(`업스트림 수신 ${Number(diagnostic.rawCount)}건${filteredOut > 0 ? ` · 서버 재검증 제외 ${filteredOut}건` : ''}`);
    }
    if (diagnostic.partial) parts.push('수의계약 대상 일부 조회 실패');
    parts.push(diagnostic.hint || '');
    return `<p class="v2-note">${esc(parts.filter(Boolean).join(' · '))}</p>`;
  }

  function renderUpstreamDiagnostic(upstream) {
    if (!upstream) return '';
    const parts = [
      upstream.status ? `HTTP ${upstream.status}` : '',
      upstream.resultCode ? `코드 ${upstream.resultCode}` : '',
      upstream.resultMsg ? `메시지 ${upstream.resultMsg}` : '',
    ].filter(Boolean).join(' / ');
    return `<p class="v2-note">${parts ? `온비드 응답: ${esc(parts)}. ` : ''}${esc(upstream.hint || '조회 조건을 줄여 다시 시도하세요.')}</p>`;
  }

  function renderFailureChecklist(scope = 'search') {
    const items = scope === 'detail'
      ? [
        '목록 응답에 물건관리번호와 공고번호가 함께 있는지 확인',
        '해당 공고가 마감·취소·비공개로 바뀌었는지 온비드 원문에서 확인',
        '목록을 다시 조회한 뒤 새 번호 기준으로 상세 재조회',
      ]
      : [
        '시·도만 남기고 시·군·구, 키워드, 입찰기간을 비워 다시 조회',
        'ONBID_API_KEY 설정과 공공데이터포털 활용 신청 상태 확인',
        '온비드 원문 사이트에서 같은 조건으로 결과가 존재하는지 확인',
      ];
    return `
      <div class="v2-onbid-failure-guide">
        <strong>${esc(scope === 'detail' ? '상세 조회 확인 순서' : '목록 조회 확인 순서')}</strong>
        <ul>
          ${items.map((item) => `<li>${esc(item)}</li>`).join('')}
        </ul>
      </div>
    `;
  }

  function filterSummary(filters = onbidState.filters) {
    const parts = [
      filters.lctnSdnm ? `시·도 ${filters.lctnSdnm}` : '',
      filters.lctnSggnm ? `시·군·구 ${filters.lctnSggnm}` : '',
      filters.keyword ? `키워드 ${filters.keyword}` : '',
      filters.bidPrdYmdStart || filters.bidPrdYmdEnd
        ? `기간 ${filters.bidPrdYmdStart || '시작 미지정'}~${filters.bidPrdYmdEnd || '종료 미지정'}`
        : '',
      filters.prptDivCd ? `재산유형 ${PRPT_DIV_LABELS[filters.prptDivCd] || filters.prptDivCd}` : '',
      filters.pvctTrgtYn ? `조회대상 ${PVCT_TRGT_SUMMARY[filters.pvctTrgtYn] || filters.pvctTrgtYn}` : '',
    ].filter(Boolean);
    return parts.join(' / ') || '전체 조건';
  }

  function totalPagesFor(totalCount = onbidState.totalCount, numOfRows = onbidState.numOfRows) {
    const rows = Math.max(1, normalizeNumOfRows(numOfRows));
    return Math.max(1, Math.ceil(Math.max(0, Number(totalCount) || 0) / rows));
  }

  function paginationModel() {
    const totalCount = Math.max(0, Number(onbidState.totalCount) || 0);
    const totalPages = Math.max(1, Number(onbidState.totalPages) || totalPagesFor(totalCount, onbidState.numOfRows));
    const pageNo = Math.max(1, Number(onbidState.pageNo) || 1);
    return {
      totalCount,
      totalPages,
      pageNo,
      hasPrev: pageNo > 1,
      hasNext: pageNo < Math.min(totalPages, MAX_PAGE_NO),
    };
  }

  function renderPagination(placement = 'bottom') {
    if (onbidState.status !== 'success') return '';
    const model = paginationModel();
    if (model.totalCount <= 0 && model.pageNo <= 1) return '';
    return `
      <div class="v2-onbid-pagination" data-onbid-pagination="${esc(placement)}" style="grid-column:1/-1">
        <div class="v2-onbid-page-meta">
          <b>총 ${esc(model.totalCount.toLocaleString('ko-KR'))}건</b>
          <span>${esc(String(model.pageNo))} / ${esc(String(model.totalPages))} 페이지</span>
          <span>페이지당 ${esc(String(onbidState.numOfRows))}건</span>
        </div>
        <div class="v2-onbid-page-actions">
          <button type="button" class="v2-secondary-btn" data-onbid-action="page" data-onbid-page="${model.pageNo - 1}" ${model.hasPrev ? '' : 'disabled'}>이전 페이지</button>
          <button type="button" class="v2-secondary-btn" data-onbid-action="page" data-onbid-page="${model.pageNo + 1}" ${model.hasNext ? '' : 'disabled'}>다음 페이지</button>
        </div>
      </div>
    `;
  }

  function renderResultState(kind, title, message, options = {}) {
    const actions = options.actions || '';
    return `
      <div class="v2-info wide v2-onbid-state ${kind ? `v2-onbid-state-${esc(kind)}` : ''}">
        <div class="k">${esc(options.label || '조회 상태')}</div>
        <div class="v">${esc(title)}</div>
        <p class="v2-note">${esc(message)}</p>
        ${options.extra || ''}
        ${actions ? `<div class="v2-cta-row">${actions}</div>` : ''}
      </div>
    `;
  }

  function statusLabel(value) {
    const text = clean(value);
    const map = {
      '0001': '입찰준비중',
      '0002': '입찰진행중',
      '0003': '입찰마감',
      '0006': '개찰중',
      '0009': '수의계약가능',
      '0010': '낙찰',
      '0011': '유찰',
      '0012': '취소',
    };
    return map[text] || text;
  }

  function formatArea(detail = {}) {
    const land = itemValue(detail, ['landArea', 'landSqms', 'LAND_SQMS']);
    const building = itemValue(detail, ['bldArea', 'bldSqms', 'BLD_SQMS']);
    const parts = [];
    if (land) parts.push(`토지 ${land}㎡`);
    if (building) parts.push(`건물 ${building}㎡`);
    return parts.join(' / ') || itemValue(detail, ['area', 'AREA', '면적']);
  }

  function copyText(value) {
    const text = clean(value);
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(text).catch(() => {});
  }

  function normalizeItem(item) {
    const name = itemValue(item, ['cltrNm', 'onbidCltrNm', 'CLTR_NM', 'ONBID_CLTR_NM', '물건명']);
    const address = itemValue(item, ['lctnFullAddr', 'ldnmAdrs', 'nmrdAdrs', 'lctnDtlAddr', 'addr', 'LCTN_FULL_ADDR', 'LDNM_ADRS', 'NMRD_ADRS', 'LCTN_DTL_ADDR', '소재지'])
      || [itemValue(item, ['lctnSdnm', 'sido']), itemValue(item, ['lctnSggnm', 'signgu']), itemValue(item, ['lctnEmdNm'])]
        .filter(Boolean).join(' ');
    const price = itemValue(item, ['minBidPrc', 'lowstBidPrc', 'lowstBidPrcIndctCont', 'LOWST_BID_PRC', 'MIN_BID_PRC', 'LOWST_BID_PRC_INDCT_CONT', '최저입찰가']);
    const appraisal = itemValue(item, ['apslAsesAvgAmt', 'apslEvlAmt', 'appraisalAmt', 'APSL_ASES_AVG_AMT', 'APSL_EVL_AMT', '감정평가액', '감정가']);
    const bidStart = itemValue(item, ['bidStrtDtm', 'bidPrdYmdStart', 'cltrBidBgngDt', 'BID_STRT_DTM', 'CLTR_BID_BGNG_DT', '입찰시작일']);
    const bidEnd = itemValue(item, ['bidEndDtm', 'bidPrdYmdEnd', 'cltrBidEndDt', 'BID_END_DTM', 'CLTR_BID_END_DT', '입찰종료일']);
    const org = itemValue(item, ['pbctOrgNm', 'rqstOrgNm', 'orgNm', 'PBCT_ORG_NM', 'RQST_ORG_NM', 'ORG_NM', '공고기관']);
    const cltrMngNo = itemValue(item, ['cltrMngNo', 'cltrNo', 'CLTR_MNG_NO', 'CLTR_NO', '물건관리번호']);
    const pbctNo = itemValue(item, ['pbctNo', 'pbctCdtnNo', 'PBCT_NO', 'PBCT_CDTN_NO', '공고번호']);
    const method = itemValue(item, ['dspsMthodNm', 'dspsMthodCdNm', 'DSPS_MTHOD_NM', '처분방식']);
    const status = itemValue(item, ['bidStatNm', 'bidStatCdNm', 'BID_STAT_NM', '입찰상태']);
    const prptDiv = itemValue(item, ['prptDivNm', 'ctgrFullNm', 'PRPT_DIV_NM', 'CTGR_FULL_NM']);
    const onbidCltrno = itemValue(item, ['onbidCltrno', 'onbidCltrNo', 'ONBID_CLTRNO', 'ONBID_CLTR_NO']);
    const onbidPbancNo = itemValue(item, ['onbidPbancNo', 'ONBID_PBANC_NO']);
    return {
      name,
      address,
      price,
      appraisal,
      period: [formatDate(bidStart), formatDate(bidEnd)].filter(Boolean).join(' ~ '),
      org,
      cltrMngNo,
      cltrNo: cltrMngNo,
      pbctNo,
      pbctCdtnNo: pbctNo,
      method,
      status: statusLabel(status),
      prptDiv,
      onbidCltrno,
      onbidPbancNo,
    };
  }

  function normalizeDetail(detail = {}) {
    return {
      name: itemValue(detail, ['cltrNm', 'onbidCltrNm', 'CLTR_NM', 'ONBID_CLTR_NM', '물건명']),
      address: itemValue(detail, ['lctnFullAddr', 'ldnmAdrs', 'nmrdAdrs', 'lctnDtlAddr', 'addr', 'LCTN_FULL_ADDR', 'LDNM_ADRS', 'NMRD_ADRS', 'LCTN_DTL_ADDR', '소재지']),
      price: itemValue(detail, ['minBidPrc', 'lowstBidPrc', 'LOWST_BID_PRC', 'MIN_BID_PRC', '최저입찰가']),
      appraisal: itemValue(detail, ['apslAsesAvgAmt', 'appraisalAmt', 'APSL_ASES_AVG_AMT', '감정평가액', '감정가']),
      deposit: itemValue(detail, ['bidGrntAmt', 'bidDeposit', 'BID_GRNT_AMT', '입찰보증금']),
      area: formatArea(detail),
      use: itemValue(detail, ['prptDvsnNm', 'prptDivNm', 'usage', '용도', '물건구분']),
      method: itemValue(detail, ['dspsMthodNm', 'dspsMthodCdNm', 'DSPS_MTHOD_NM', '처분방식']),
      status: statusLabel(itemValue(detail, ['bidStatNm', 'bidStatCdNm', 'BID_STAT_NM', '입찰상태'])),
      org: itemValue(detail, ['pbctOrgNm', 'rqstOrgNm', 'PBCT_ORG_NM', 'RQST_ORG_NM', '공고기관']),
      cltrMngNo: itemValue(detail, ['cltrMngNo', 'cltrNo', 'CLTR_MNG_NO', 'CLTR_NO', '물건관리번호']),
      pbctNo: itemValue(detail, ['pbctNo', 'pbctCdtnNo', 'PBCT_NO', 'PBCT_CDTN_NO', '공고번호']),
      bidStart: itemValue(detail, ['bidStrtDtm', 'bidPrdYmdStart', 'BID_STRT_DTM', '입찰시작일']),
      bidEnd: itemValue(detail, ['bidEndDtm', 'bidPrdYmdEnd', 'BID_END_DTM', '입찰종료일']),
      prptDiv: itemValue(detail, ['prptDivNm', 'ctgrFullNm', 'PRPT_DIV_NM', 'CTGR_FULL_NM']),
    };
  }

  function periodEndOf(row) {
    const match = clean(row?.period).match(/(\d{4}-\d{2}-\d{2})\s*$/);
    return match ? match[1] : '';
  }

  function todayYmd() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function roundIsOpen(row, today = todayYmd()) {
    const end = periodEndOf(row);
    if (end && end >= today) return true;
    const status = clean(row?.status);
    return /입찰|공고|진행/.test(status) && !/마감|종료|취소|유찰|낙찰/.test(status);
  }

  // 같은 물건관리번호의 여러 회차(공고번호·기간·가격)를 하나의 물건으로 묶는다.
  function groupOnbidItems(items) {
    const groups = [];
    const map = new Map();
    (Array.isArray(items) ? items : []).forEach((item, index) => {
      const row = normalizeItem(item);
      const key = clean(row.cltrMngNo) || `row-${index}`;
      if (!map.has(key)) {
        const group = { key, cltrMngNo: clean(row.cltrMngNo), rounds: [], representative: null, roundCount: 0 };
        map.set(key, group);
        groups.push(group);
      }
      map.get(key).rounds.push(row);
    });
    const today = todayYmd();
    groups.forEach((group) => {
      group.rounds.sort((a, b) => {
        const ae = periodEndOf(a);
        const be = periodEndOf(b);
        if (ae !== be) return be.localeCompare(ae);
        return clean(b.pbctNo).localeCompare(clean(a.pbctNo), 'ko', { numeric: true });
      });
      const open = group.rounds.filter((row) => roundIsOpen(row, today));
      const upcoming = open
        .filter((row) => periodEndOf(row) >= today)
        .sort((a, b) => periodEndOf(a).localeCompare(periodEndOf(b)));
      group.representative = upcoming[0] || open[0] || group.rounds[0];
      group.roundCount = group.rounds.length;
    });
    return groups;
  }

  function onbidRoundRowHtml(row) {
    const statusMethod = [row.status, row.method].filter(Boolean).join(' / ');
    const detailBtn = row.cltrMngNo
      ? `<button class="v2-small-btn" data-onbid-action="detail" data-cltr-mng-no="${esc(row.cltrMngNo)}" data-pbct-cdtn-no="${esc(row.pbctNo)}">상세조회</button>`
      : '<span class="v2-note">번호 없음</span>';
    const copyBtn = row.cltrMngNo
      ? `<button class="v2-small-btn" data-onbid-action="copy" data-copy-text="${esc(row.cltrMngNo)}">번호복사</button>`
      : '';
    return `
      <li class="v2-onbid-round" data-onbid-round="${esc(row.pbctNo || '')}">
        <div class="v2-onbid-round-head">
          <strong>${esc(row.status || '공매')}</strong>
          <span>${esc(row.period || '-')}</span>
        </div>
        <div class="v2-onbid-round-grid">
          <span>최저입찰가 <b>${esc(formatMoney(row.price))}</b></span>
          <span>감정가 <b>${esc(formatMoney(row.appraisal))}</b></span>
          <span>공고번호 <b>${esc(row.pbctNo || '-')}</b></span>
          ${statusMethod ? `<span>상태/방식 <b>${esc(statusMethod)}</b></span>` : ''}
        </div>
        <div class="v2-mobile-actions">${detailBtn}${copyBtn}</div>
      </li>
    `;
  }

  function renderMobileItems(items) {
    const groups = groupOnbidItems(items);
    return `
      <div class="v2-mobile-card-list" id="v2OnbidMobileCards">
        ${groups.map((group) => {
          const row = group.representative;
          const statusMethod = [row.status, row.method].filter(Boolean).join(' / ');
          const numbers = [row.cltrMngNo, row.pbctNo].filter(Boolean).join(' / ');
          const detailBtn = row.cltrMngNo
            ? `<button class="v2-small-btn" data-onbid-action="detail" data-cltr-mng-no="${esc(row.cltrMngNo)}" data-pbct-cdtn-no="${esc(row.pbctNo)}">상세조회</button>`
            : '<span class="v2-note">번호 없음</span>';
          const copyBtn = row.cltrMngNo
            ? `<button class="v2-small-btn" data-onbid-action="copy" data-copy-text="${esc(row.cltrMngNo)}">번호복사</button>`
            : '';
          const roundsHtml = group.roundCount > 1
            ? `<details class="v2-onbid-rounds"><summary>회차별 가격·일정 ${group.roundCount}건 펼치기</summary><ul class="v2-onbid-round-list">${group.rounds.map(onbidRoundRowHtml).join('')}</ul></details>`
            : '';
          return `
            <article class="v2-mobile-item-card" data-onbid-group="${esc(group.key)}" data-onbid-round-count="${group.roundCount}">
              <div class="v2-mobile-item-head">
                <div>
                  <span class="v2-badge">${esc(row.status || '공매')}${group.roundCount > 1 ? ` · 회차 ${group.roundCount}개` : ''}</span>
                  <h4>${esc(row.name || '물건명 확인 필요')}</h4>
                </div>
                <strong>${esc(row.method || '-')}</strong>
              </div>
              <div class="v2-mobile-item-grid">
                <span><small>최저입찰가</small><b>${esc(formatMoney(row.price))}</b></span>
                <span><small>감정가</small><b>${esc(formatMoney(row.appraisal))}</b></span>
                <span><small>입찰기간</small><b>${esc(row.period || '-')}</b></span>
                <span><small>공고기관</small><b>${esc(row.org || '-')}</b></span>
                <span><small>관리/공고번호</small><b>${esc(numbers || '-')}</b></span>
                <span><small>상태/방식</small><b>${esc(statusMethod || '-')}</b></span>
              </div>
              <p class="v2-note">${esc(row.address || '소재지 확인 필요')}</p>
              ${roundsHtml}
              <div class="v2-mobile-actions">${detailBtn}${copyBtn}</div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  async function loadConfig() {
    try {
      let data;
      const http = window.__auctionHttp;
      if (http?.fetchConfig) {
        data = await http.fetchConfig();
      } else {
        const res = await fetch('/api/config', { headers: { Accept: 'application/json' } });
        data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) throw new Error(data.error || '설정 상태 조회 실패');
      }
      if (data.ok === false) throw new Error(data.error || '설정 상태 조회 실패');
      return data;
    } catch (error) {
      return { ok: false, error: clean(error.message || String(error)) };
    }
  }

  function formValue(name) {
    const el = document.querySelector(`[data-onbid-field="${name}"]`);
    const fallback = onbidState.filters[name] ?? onbidState[name] ?? '';
    return clean(el ? el.value : fallback);
  }

  function readFilters() {
    return {
      lctnSdnm: formValue('lctnSdnm'),
      lctnSggnm: formValue('lctnSggnm'),
      keyword: formValue('keyword'),
      bidPrdYmdStart: formValue('bidPrdYmdStart').replace(/[^0-9]/g, '').slice(0, 8),
      bidPrdYmdEnd: formValue('bidPrdYmdEnd').replace(/[^0-9]/g, '').slice(0, 8),
      pvctTrgtYn: normalizePvctTrgt(formValue('pvctTrgtYn')),
      prptDivCd: normalizePrptDiv(formValue('prptDivCd')),
    };
  }

  function buildSearchParams(filters, options = {}) {
    const params = new URLSearchParams();
    const pageNo = Math.max(1, Math.min(MAX_PAGE_NO, Math.floor(Number(options.pageNo) || 1)));
    const numOfRows = normalizeNumOfRows(options.numOfRows ?? DEFAULT_NUM_OF_ROWS);
    params.set('pageNo', String(pageNo));
    params.set('numOfRows', String(numOfRows));
    Object.entries(filters || {}).forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    return params;
  }

  function buildDetailParams(cltrMngNo, pbctCdtnNo) {
    const params = new URLSearchParams();
    params.set('cltrNo', clean(cltrMngNo));
    if (clean(pbctCdtnNo)) params.set('pbctNo', clean(pbctCdtnNo));
    return params;
  }

  async function runSearch(options = {}) {
    if (!onbidState.config?.hasOnbid) {
      onbidState.status = 'error';
      onbidState.error = 'ONBID_API_KEY 설정 후 검색할 수 있습니다.';
      renderIntoDom();
      return;
    }

    const useStored = Boolean(options.useStored);
    const filters = useStored ? { ...onbidState.filters } : readFilters();
    const numOfRows = useStored ? normalizeNumOfRows(onbidState.numOfRows) : normalizeNumOfRows(formValue('numOfRows'));
    const pageNo = options.resetPage === false
      ? Math.max(1, Math.min(MAX_PAGE_NO, Math.floor(Number(options.pageNo) || onbidState.pageNo || 1)))
      : 1;
    onbidState.filters = filters;
    onbidState.pvctTrgtYn = filters.pvctTrgtYn;
    onbidState.prptDivCd = filters.prptDivCd;
    onbidState.numOfRows = numOfRows;
    onbidState.pageNo = pageNo;
    onbidState.lastQuery = { filters: { ...filters }, pageNo, numOfRows };
    onbidState.status = 'loading';
    onbidState.error = '';
    onbidState.items = [];
    onbidState.totalCount = 0;
    onbidState.totalPages = 1;
    onbidState.rawCount = 0;
    onbidState.filteredOutCount = 0;
    onbidState.diagnostic = null;
    onbidState.upstream = null;
    onbidState.detailStatus = 'idle';
    onbidState.detailError = '';
    onbidState.detail = null;
    onbidState.detailCltrMngNo = '';
    onbidState.detailPbctCdtnNo = '';
    renderIntoDom();

    try {
      const params = buildSearchParams(filters, { pageNo, numOfRows });
      const res = await fetch(`/api/onbid/items?${params.toString()}`, { headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        const apiError = new Error(data.error || '온비드 공매 물건 조회에 실패했습니다.');
        apiError.upstream = data.upstream || null;
        apiError.httpStatus = res.status;
        throw apiError;
      }
      const items = Array.isArray(data.items) ? data.items : [];
      onbidState.status = 'success';
      onbidState.items = items;
      onbidState.totalCount = Number(data.totalCount ?? items.length ?? 0);
      onbidState.totalPages = Number(data.totalPages) || totalPagesFor(onbidState.totalCount, numOfRows);
      onbidState.pageNo = Math.max(1, Number(data.pageNo) || pageNo);
      onbidState.numOfRows = normalizeNumOfRows(data.numOfRows ?? numOfRows);
      onbidState.rawCount = Number(data.rawCount ?? items.length);
      onbidState.filteredOutCount = Number(data.filteredOutCount ?? 0);
      onbidState.requestId = clean(data.requestId || '');
      onbidState.diagnostic = data.diagnostic || null;
      markApiStatus(true);
    } catch (error) {
      onbidState.status = 'error';
      onbidState.error = clean(error.message || String(error));
      onbidState.upstream = error.upstream || null;
      markApiStatus(false, {
        httpStatus: Number(error.httpStatus || error.upstream?.status) || 0,
        message: error.message || String(error),
      });
    }
    renderIntoDom();
  }

  function goToPage(targetPage) {
    const totalPages = Math.max(1, Number(onbidState.totalPages) || totalPagesFor(onbidState.totalCount, onbidState.numOfRows));
    const maxPage = Math.min(totalPages, MAX_PAGE_NO);
    const nextPage = Math.max(1, Math.min(maxPage, Math.floor(Number(targetPage) || 1)));
    if (nextPage === onbidState.pageNo) return Promise.resolve();
    return runSearch({ pageNo: nextPage, resetPage: false, useStored: true });
  }

  function resetSearchState(nextFilters = {}) {
    onbidState.filters = {
      lctnSdnm: clean(nextFilters.lctnSdnm),
      lctnSggnm: clean(nextFilters.lctnSggnm),
      keyword: clean(nextFilters.keyword),
      bidPrdYmdStart: clean(nextFilters.bidPrdYmdStart),
      bidPrdYmdEnd: clean(nextFilters.bidPrdYmdEnd),
      pvctTrgtYn: normalizePvctTrgt(nextFilters.pvctTrgtYn),
      prptDivCd: normalizePrptDiv(nextFilters.prptDivCd),
    };
    onbidState.pvctTrgtYn = onbidState.filters.pvctTrgtYn;
    onbidState.prptDivCd = onbidState.filters.prptDivCd;
    onbidState.pageNo = 1;
    onbidState.numOfRows = DEFAULT_NUM_OF_ROWS;
    onbidState.totalPages = 1;
    onbidState.rawCount = 0;
    onbidState.filteredOutCount = 0;
    onbidState.status = 'idle';
    onbidState.error = '';
    onbidState.items = [];
    onbidState.totalCount = 0;
    onbidState.requestId = '';
    onbidState.diagnostic = null;
    onbidState.upstream = null;
    onbidState.detailStatus = 'idle';
    onbidState.detailError = '';
    onbidState.detail = null;
    onbidState.detailCltrMngNo = '';
    onbidState.detailPbctCdtnNo = '';
    renderIntoDom();
  }

  // 실패 시 마지막 검색 조건 그대로 한 번 더 호출한다.
  function retrySearch() {
    if (!onbidState.config?.hasOnbid) {
      onbidState.status = 'error';
      onbidState.error = 'ONBID_API_KEY 설정 후 검색할 수 있습니다.';
      renderIntoDom();
      return Promise.resolve();
    }
    const last = onbidState.lastQuery;
    if (last) {
      onbidState.filters = { ...last.filters };
      return runSearch({ useStored: true, resetPage: false, pageNo: last.pageNo });
    }
    return runSearch();
  }

  function runSampleSearch() {
    resetSearchState({ lctnSdnm: '서울', keyword: '아파트' });
    runSearch();
  }

  async function runDetail(cltrMngNo, pbctCdtnNo) {
    if (!clean(cltrMngNo)) return;
    onbidState.detailStatus = 'loading';
    onbidState.detailError = '';
    onbidState.detail = null;
    onbidState.detailCltrMngNo = clean(cltrMngNo);
    onbidState.detailPbctCdtnNo = clean(pbctCdtnNo);
    renderIntoDom();

    try {
      const res = await fetch(`/api/onbid/detail?${buildDetailParams(cltrMngNo, pbctCdtnNo).toString()}`, { headers: { Accept: 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || '온비드 공매 상세 조회에 실패했습니다.');
      onbidState.detailStatus = 'success';
      onbidState.detail = data.detail || data.item || {};
      onbidState.detailRequestId = clean(data.requestId || '');
    } catch (error) {
      onbidState.detailStatus = 'error';
      onbidState.detailError = clean(error.message || String(error));
    }
    renderIntoDom();
    setTimeout(() => document.getElementById('v2OnbidDetailCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
  }

  function renderResults() {
    if (onbidState.status === 'loading') {
      return renderResultState(
        'loading',
        '온비드 공매 물건을 조회하고 있습니다.',
        `${filterSummary()} 기준으로 페이지당 ${onbidState.numOfRows}건씩 불러옵니다.`,
        { label: '조회 중', extra: '<div class="v2-loading"><span class="v2-spinner"></span><span class="v2-note">응답이 도착하면 이 영역에 목록이 표시됩니다.</span></div>' }
      );
    }
    if (onbidState.status === 'error') {
      const meta = apiStatusMeta(Boolean(onbidState.config?.hasOnbid));
      return renderResultState(
        'error',
        onbidState.error || '온비드 조회에 실패했습니다.',
        `${meta.detail} 조건을 줄이거나 ONBID_API_KEY 설정 상태를 확인하세요.`,
        {
          label: '조회 실패',
          extra: `<p class="v2-note" data-onbid-failure-status>키 설정: ${esc(onbidState.config?.hasOnbid ? '설정됨' : '미설정')} · API 상태: ${esc(meta.label)}${onbidState.apiCheckedAt ? ` · 마지막 확인 ${esc(formatCheckedAt(onbidState.apiCheckedAt))}` : ''}</p>${renderUpstreamDiagnostic(onbidState.upstream)}${renderFailureChecklist('search')}<p class="v2-note">현재 조건: ${esc(filterSummary())}</p>`,
          actions: '<button class="v2-btn" data-onbid-action="retry">재시도</button><button class="v2-secondary-btn" data-onbid-action="search">조건 다시 조회</button><button class="v2-secondary-btn" data-onbid-action="clear-filters">조건 초기화</button>',
        }
      );
    }
    if (onbidState.status !== 'success') return '';
    if (!onbidState.items.length) {
      const hasPages = Number(onbidState.totalCount) > 0 || Number(onbidState.pageNo) > 1;
      const prevPageBtn = hasPages && Number(onbidState.pageNo) > 1
        ? `<button class="v2-secondary-btn" data-onbid-action="page" data-onbid-page="${Number(onbidState.pageNo) - 1}">이전 페이지</button>`
        : '';
      return renderResultState(
        'empty',
        '검색된 공매 물건이 없습니다.',
        '지역을 넓히거나 키워드·입찰기간·재산유형 조건을 비워 다시 조회하세요.',
        {
          label: '조회 결과',
          extra: `${renderDiagnosticNote(onbidState.diagnostic)}<p class="v2-note">현재 조건: ${esc(filterSummary())}</p><p class="v2-note">${esc(PAGINATION_HINT)}</p>${hasPages ? renderPagination('empty') : ''}`,
          actions: `${prevPageBtn}<button class="v2-secondary-btn" data-onbid-action="clear-filters">조건 비우기</button><button class="v2-secondary-btn" data-onbid-action="sample-search">서울 아파트 샘플</button>`,
        }
      );
    }
    const pageModel = paginationModel();
    const groups = groupOnbidItems(onbidState.items);
    const groupedCount = groups.filter((group) => group.roundCount > 1).length;
    const pageSummary = groupedCount
      ? `이번 페이지 ${esc(String(onbidState.items.length))}건 → 물건 ${groups.length}건 표시(동일 물건관리번호 ${groupedCount}묶음·회차 ${onbidState.items.length - groups.length}개 접음) · 페이지당 ${esc(String(onbidState.numOfRows))}건`
      : `이번 페이지 ${esc(String(onbidState.items.length))}건 표시 · 페이지당 ${esc(String(onbidState.numOfRows))}건`;
    return `
      <div class="v2-info wide v2-onbid-result-summary">
        <div class="k">조회 결과</div>
        <div class="v">총 ${esc(pageModel.totalCount.toLocaleString('ko-KR'))}건 · ${esc(String(pageModel.pageNo))} / ${esc(String(pageModel.totalPages))} 페이지</div>
        <p class="v2-note">${pageSummary}</p>
        <p class="v2-note">현재 조건: ${esc(filterSummary())}</p>
        <p class="v2-note">상세 조회는 같은 온비드 탭 안에 표시합니다.${onbidState.requestId ? ` 요청ID: ${esc(onbidState.requestId)}` : ''}</p>
        <p class="v2-note">${esc(PAGINATION_HINT)}</p>
        ${renderDiagnosticNote(onbidState.diagnostic)}
        ${renderPagination('top')}
      </div>
      ${renderMobileItems(onbidState.items)}
      <div class="v2-table-wrap v2-onbid-table-wrap" style="grid-column:1/-1">
        <table class="v2-table">
          <thead><tr><th>물건명</th><th>소재지</th><th>최저입찰가</th><th>감정가</th><th>입찰기간</th><th>상태/방식</th><th>공고기관</th><th>관리/공고번호</th><th>상세</th></tr></thead>
          <tbody>
            ${groups.map((group) => {
              const row = group.representative;
              const statusMethod = [row.status, row.method].filter(Boolean).join(' / ');
              const numbers = [row.cltrMngNo, row.pbctNo].filter(Boolean).join(' / ');
              const detailBtn = row.cltrMngNo
                ? `<button class="v2-small-btn" data-onbid-action="detail" data-cltr-mng-no="${esc(row.cltrMngNo)}" data-pbct-cdtn-no="${esc(row.pbctNo)}">상세조회</button>`
                : '<span class="v2-note">번호 없음</span>';
              const copyBtn = row.cltrMngNo
                ? `<button class="v2-small-btn" data-onbid-action="copy" data-copy-text="${esc(row.cltrMngNo)}">번호복사</button>`
                : '';
              const nameCell = [row.name, row.prptDiv].filter(Boolean).join(' · ');
              const roundsHtml = group.roundCount > 1
                ? `<details class="v2-onbid-rounds"><summary>회차 ${group.roundCount}개 보기</summary><ul class="v2-onbid-round-list">${group.rounds.map(onbidRoundRowHtml).join('')}</ul></details>`
                : '';
              return `<tr data-onbid-group="${esc(group.key)}"><td>${esc(displayValue(nameCell))}${roundsHtml}</td><td>${esc(displayValue(row.address, '소재지 확인 필요'))}</td><td>${esc(formatMoney(row.price))}</td><td>${esc(formatMoney(row.appraisal))}</td><td>${esc(row.period || '-')}</td><td>${esc(statusMethod || '-')}</td><td>${esc(row.org || '-')}</td><td>${esc(numbers || '-')}</td><td><div class="v2-row-actions">${detailBtn}${copyBtn}</div></td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${renderPagination('bottom')}
    `;
  }

  function renderDetail() {
    if (onbidState.detailStatus === 'idle') return '';
    if (onbidState.detailStatus === 'loading') {
      return `<section class="v2-result-card" id="v2OnbidDetailCard"><div class="v2-loading"><span class="v2-spinner"></span><div><h3>온비드 상세 조회 중...</h3><p class="v2-note">선택한 공매 물건의 상세 정보를 불러오고 있습니다.</p></div></div></section>`;
    }
    if (onbidState.detailStatus === 'error') {
      return `
        <section class="v2-result-card v2-error" id="v2OnbidDetailCard">
          <span class="v2-badge">상세 확인</span>
          <h3>온비드 상세 조회 실패</h3>
          <p>${esc(onbidState.detailError || '상세 조회 실패')}</p>
          <div class="v2-grid compact">
            <div class="v2-info"><div class="k">물건관리번호</div><div class="v">${esc(onbidState.detailCltrMngNo || '-')}</div></div>
            <div class="v2-info"><div class="k">공고번호</div><div class="v">${esc(onbidState.detailPbctCdtnNo || '-')}</div></div>
            <div class="v2-info wide">
              <div class="k">다음 조치</div>
              <div class="v">목록을 새로 조회한 뒤 최신 번호로 상세를 다시 확인하세요.</div>
              ${renderFailureChecklist('detail')}
            </div>
          </div>
          <div class="v2-cta-row">
            ${onbidState.detailCltrMngNo ? `<button class="v2-secondary-btn" data-onbid-action="detail" data-cltr-mng-no="${esc(onbidState.detailCltrMngNo)}" data-pbct-cdtn-no="${esc(onbidState.detailPbctCdtnNo)}">상세 다시 조회</button>` : ''}
            <button class="v2-secondary-btn" data-onbid-action="search">목록 다시 조회</button>
          </div>
        </section>
      `;
    }
    const detail = onbidState.detail || {};
    const row = normalizeDetail(detail);
    const rawEntries = Object.entries(detail)
      .filter(([, value]) => clean(value))
      .slice(0, 18);
    return `
      <section class="v2-result-card" id="v2OnbidDetailCard">
        <span class="v2-badge">온비드 상세</span>
        <h3>${esc(row.name || '공매 물건 상세')}</h3>
        <p class="v2-note">상세 원문 응답을 검토용 카드로 정리했습니다.${onbidState.detailRequestId ? ` 요청ID: ${esc(onbidState.detailRequestId)}` : ''}</p>
        <div class="v2-grid compact">
          <div class="v2-info wide"><div class="k">소재지</div><div class="v">${esc(displayValue(row.address, '소재지 확인 필요'))}</div></div>
          <div class="v2-info"><div class="k">최저입찰가</div><div class="v">${esc(formatMoney(row.price))}</div></div>
          <div class="v2-info"><div class="k">감정가</div><div class="v">${esc(formatMoney(row.appraisal))}</div></div>
          <div class="v2-info"><div class="k">입찰보증금</div><div class="v">${esc(formatMoney(row.deposit))}</div></div>
          <div class="v2-info"><div class="k">입찰기간</div><div class="v">${esc([formatDate(row.bidStart), formatDate(row.bidEnd)].filter(Boolean).join(' ~ ') || '-')}</div></div>
          <div class="v2-info"><div class="k">상태/방식</div><div class="v">${esc([row.status, row.method].filter(Boolean).join(' / ') || '-')}</div></div>
          <div class="v2-info"><div class="k">물건구분</div><div class="v">${esc(displayValue(row.use || row.prptDiv))}</div></div>
          <div class="v2-info"><div class="k">면적</div><div class="v">${esc(displayValue(row.area))}</div></div>
          <div class="v2-info"><div class="k">공고기관</div><div class="v">${esc(row.org || '-')}</div></div>
          <div class="v2-info"><div class="k">관리/공고번호</div><div class="v">${esc([row.cltrMngNo, row.pbctNo].filter(Boolean).join(' / ') || '-')}</div></div>
          <div class="v2-info wide v2-onbid-next-check">
            <div class="k">다음 확인 포인트</div>
            <div class="v">공고문·물건명세·입찰보증금을 원문에서 재확인하세요.</div>
            <ul class="v2-onbid-checklist">
              <li>공고기관, 입찰기간, 보증금 납부 조건이 현재 화면과 일치하는지 확인</li>
              <li>권리·점유·인도 조건은 법원경매와 별도로 원문 공고에서 재검토</li>
              <li>입찰 전 온비드 원문과 첨부 서류 기준으로 최종 판단</li>
            </ul>
          </div>
        </div>
        ${rawEntries.length ? `<details class="v2-onbid-raw"><summary>원본 필드 ${esc(String(rawEntries.length))}개 보기</summary><div class="v2-table-wrap"><table class="v2-table"><thead><tr><th>원본 필드</th><th>값</th></tr></thead><tbody>${rawEntries.map(([key, value]) => `<tr><td>${esc(key)}</td><td>${esc(value)}</td></tr>`).join('')}</tbody></table></div></details>` : '<p class="v2-note">표시할 상세 원본 필드가 없습니다.</p>'}
      </section>
    `;
  }

  function renderResultsArea() {
    return `
      <section class="v2-result-card" id="v2OnbidResultCard">
        <span class="v2-badge">온비드 결과</span>
        <h3>공매 물건 조회 결과</h3>
        <p class="v2-note">공매 결과와 상세정보는 법원경매 사건 결과와 분리해 표시합니다.</p>
        <div class="v2-grid compact" id="v2OnbidResultArea">${renderResults()}</div>
      </section>
      ${renderDetail()}
    `;
  }

  function renderPanel() {
    const config = onbidState.config || {};
    const ready = Boolean(config.hasOnbid);
    const requestId = clean(config.requestId || onbidState.requestId || '');
    return `
      <section class="v2-panel ${state()?.activeTab === TAB ? 'active' : ''}" data-panel="${TAB}" id="${PANEL_ID}">
        <div class="v2-card">
          <div class="v2-onbid-head">
            <span class="v2-badge">공매 모드</span>
            <h3>온비드 공매</h3>
            <p>지역·키워드·입찰기간으로 공매 물건을 찾습니다.</p>
          </div>
          <div class="v2-onbid-status" aria-label="온비드 연동 상태">
            <span><b>키 설정</b>${keyStatusPill(ready)}</span>
            <span><b>API 상태</b>${apiStatusPill(ready)}</span>
            <span><b>마지막 확인</b>${esc(formatCheckedAt(onbidState.apiCheckedAt) || '-')}</span>
            <span><b>요청ID</b>${esc(requestId || '-')}</span>
          </div>
          ${renderApiErrorNotice()}
          <div class="v2-step-section v2-onbid-search">
            <h4>검색 조건</h4>
            <div class="v2-input-grid">
              <label class="v2-field"><span>시·도</span><input data-onbid-field="lctnSdnm" value="${esc(onbidState.filters.lctnSdnm)}" placeholder="예: 충청남도"></label>
              <label class="v2-field"><span>시·군·구</span><input data-onbid-field="lctnSggnm" value="${esc(onbidState.filters.lctnSggnm)}" placeholder="예: 천안시"></label>
              <label class="v2-field"><span>키워드</span><input data-onbid-field="keyword" value="${esc(onbidState.filters.keyword)}" placeholder="예: 아파트, 토지"></label>
              <label class="v2-field"><span>입찰시작일</span><input data-onbid-field="bidPrdYmdStart" value="${esc(onbidState.filters.bidPrdYmdStart)}" placeholder="YYYYMMDD" inputmode="numeric"></label>
              <label class="v2-field"><span>입찰종료일</span><input data-onbid-field="bidPrdYmdEnd" value="${esc(onbidState.filters.bidPrdYmdEnd)}" placeholder="YYYYMMDD" inputmode="numeric"></label>
              <label class="v2-field"><span>재산유형</span><select data-onbid-field="prptDivCd">${PRPT_DIV_OPTIONS.map(([value, label]) => `<option value="${esc(value)}" ${value === onbidState.filters.prptDivCd ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
              <label class="v2-field"><span>조회 대상</span><select data-onbid-field="pvctTrgtYn">${PVCT_TRGT_OPTIONS.map(([value, label]) => `<option value="${esc(value)}" ${value === onbidState.filters.pvctTrgtYn ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
              <label class="v2-field"><span>조회 건수</span><select data-onbid-field="numOfRows">${NUM_OF_ROWS_OPTIONS.map((value) => `<option value="${esc(String(value))}" ${value === onbidState.numOfRows ? 'selected' : ''}>${esc(String(value))}건씩</option>`).join('')}</select></label>
            </div>
            <div class="v2-cta-row">
              <button class="v2-btn" data-onbid-action="search" ${ready ? '' : 'disabled'}>${onbidState.status === 'loading' ? '조회 중...' : '온비드 물건 조회'}</button>
              <button class="v2-secondary-btn" data-onbid-action="sample-search" ${ready ? '' : 'disabled'}>서울 아파트 샘플</button>
              <button class="v2-secondary-btn" data-onbid-action="clear-filters">조건 초기화</button>
              ${ready ? `<span class="v2-note">페이지당 ${esc(String(onbidState.numOfRows))}건씩 조회하고 이전/다음 페이지로 이동합니다.</span>` : '<span class="v2-note">ONBID_API_KEY 설정 후 조회할 수 있습니다.</span>'}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function syncTab() {
    const nav = document.querySelector('.v2-tabs');
    if (!nav) return;
    let button = nav.querySelector('[data-tab="onbid"]');
    if (!button) {
      button = document.createElement('button');
      button.className = 'v2-tab';
      button.dataset.tab = TAB;
      button.type = 'button';
      button.textContent = '온비드 공매';
      nav.appendChild(button);
    }
    button.classList.toggle('active', state()?.activeTab === TAB);
  }

  function renderIntoDom() {
    const panels = document.getElementById('v2HomePanels');
    if (!panels) return;
    const old = document.getElementById(PANEL_ID);
    if (old) old.remove();
    panels.insertAdjacentHTML('beforeend', renderPanel());
    const root = resultRoot();
    if (root && state()?.activeTab === TAB) root.innerHTML = renderResultsArea();
  }

  async function syncPanel() {
    onbidState.config = await loadConfig();
    renderIntoDom();
  }

  let timer = null;
  function scheduleSync() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      syncTab();
      await syncPanel();
    }, 0);
  }

  function boot() {
    loadApiStatus();
    scheduleSync();
    document.addEventListener('click', (event) => {
      const onbidAction = event.target.closest('[data-onbid-action]');
      if (onbidAction?.dataset.onbidAction === 'search') {
        runSearch();
        return;
      }
      if (onbidAction?.dataset.onbidAction === 'retry') {
        retrySearch();
        return;
      }
      if (onbidAction?.dataset.onbidAction === 'sample-search') {
        runSampleSearch();
        return;
      }
      if (onbidAction?.dataset.onbidAction === 'clear-filters') {
        resetSearchState();
        return;
      }
      if (onbidAction?.dataset.onbidAction === 'page') {
        goToPage(Number(onbidAction.dataset.onbidPage));
        return;
      }
      if (onbidAction?.dataset.onbidAction === 'detail') {
        runDetail(onbidAction.dataset.cltrMngNo, onbidAction.dataset.pbctCdtnNo);
        return;
      }
      if (onbidAction?.dataset.onbidAction === 'copy') {
        copyText(onbidAction.dataset.copyText);
        return;
      }
      if (event.target.closest('.brand')) {
        scheduleSync();
        return;
      }
      const tab = event.target.closest('.v2-tab');
      if (!tab?.dataset?.tab) return;
      if (tab.dataset.tab === TAB && state()) state().activeTab = TAB;
      scheduleSync();
    });
  }

  window.__auctionOnbid = {
    state: onbidState,
    normalizePvctTrgt,
    normalizePrptDiv,
    normalizeNumOfRows,
    readFilters,
    buildSearchParams,
    paginationModel,
    renderPagination,
    filterSummary,
    normalizeItem,
    groupOnbidItems,
    resetSearchState,
    goToPage,
    runSearch,
    retrySearch,
    apiStatusMeta,
    keyStatusPill,
    apiStatusPill,
    markApiStatus,
    loadApiStatus,
    renderPanel,
    renderResults,
  };

  document.addEventListener('DOMContentLoaded', boot);
})();
