(() => {
  // 신규 이용자가 조회 없이도 물건번호 선택·기본정보·권리분석·입찰가 흐름을 먼저 체험할 수 있는 샘플.
  // 실제 경매 물건이 아니며, 모든 금액과 사건번호는 체험용 예시다.
  const SAMPLE_ITEMS = [
    {
      itemNo: '1',
      dspslGdsSeq: '1',
      dspslObjctSeq: '1',
      maemulSer: '1',
      objectSeq: '1',
      saleScheduled: true,
      appraisalAmount: 287000000,
      minPrice: 200900000,
      minBidRatePct: 70,
      discountRatePct: 30,
      saleDate: '2026.12.29',
      saleDateRaw: '20261229',
      attemptNo: 1,
      failCount: 0,
      depositRate: '10%',
      usage: '아파트',
      address: '충청남도 천안시 서북구 샘플로 1, 101동 3층301호 (샘플동)',
      buildingName: '샘플아파트',
      buildingDetail: '101동 3층301호',
      status: '미종국',
      lclDspslGdsLstUsgCd: '20000',
      mclDspslGdsLstUsgCd: '20100',
      sclDspslGdsLstUsgCd: '20104',
      area: '전용 59.93㎡',
    },
    {
      itemNo: '2',
      dspslGdsSeq: '2',
      dspslObjctSeq: '2',
      maemulSer: '2',
      objectSeq: '2',
      saleScheduled: true,
      appraisalAmount: 315000000,
      minPrice: 220500000,
      minBidRatePct: 70,
      discountRatePct: 30,
      saleDate: '2026.12.29',
      saleDateRaw: '20261229',
      attemptNo: 1,
      failCount: 0,
      depositRate: '10%',
      usage: '아파트',
      address: '충청남도 천안시 서북구 샘플로 1, 102동 2층205호 (샘플동)',
      buildingName: '샘플아파트',
      buildingDetail: '102동 2층205호',
      status: '미종국',
      lclDspslGdsLstUsgCd: '20000',
      mclDspslGdsLstUsgCd: '20100',
      sclDspslGdsLstUsgCd: '20104',
      area: '전용 59.93㎡',
    },
    {
      itemNo: '3',
      dspslGdsSeq: '3',
      dspslObjctSeq: '3',
      maemulSer: '3',
      objectSeq: '3',
      saleScheduled: true,
      appraisalAmount: 342000000,
      minPrice: 239400000,
      minBidRatePct: 70,
      discountRatePct: 30,
      saleDate: '2026.12.29',
      saleDateRaw: '20261229',
      attemptNo: 1,
      failCount: 0,
      depositRate: '10%',
      usage: '아파트',
      address: '충청남도 천안시 서북구 샘플로 1, 103동 5층502호 (샘플동)',
      buildingName: '샘플아파트',
      buildingDetail: '103동 5층502호',
      status: '미종국',
      lclDspslGdsLstUsgCd: '20000',
      mclDspslGdsLstUsgCd: '20100',
      sclDspslGdsLstUsgCd: '20104',
      area: '전용 74.50㎡',
    },
  ];

  function buildSampleRaw(itemNo = '1') {
    const item = SAMPLE_ITEMS.find((row) => row.itemNo === String(itemNo)) || SAMPLE_ITEMS[0];
    const fetchedAt = new Date().toISOString();
    return {
      caseNo: '2026타경90001',
      court: '천안지원',
      requestedCourt: '천안지원',
      fetchedAt,
      status: 'ok',
      source: { provider: '샘플 데이터(체험용 · 실제 경매 아님)', url: '', fetchedAt },
      sample: true,
      itemCount: SAMPLE_ITEMS.length,
      selectedItemNo: item.itemNo,
      requestedItemNo: item.itemNo,
      itemSelectionRequired: false,
      itemNotFound: false,
      itemIdentity: { status: 'matched', matched: true, reasons: [], expectedItemNo: item.itemNo, resolvedItemNo: item.itemNo },
      basic: {
        '사건번호': '2026타경90001',
        '법원': '천안지원',
        '사건명': '부동산임의경매 (체험용 샘플)',
        '담당계': '경매7계',
        '접수일자': '2025.10.15',
        '경매개시일': '2025.10.22',
        '물건번호': item.itemNo,
        '물건 수': `${SAMPLE_ITEMS.length}개`,
        '물건종별': item.usage,
        '소재지': item.address,
        '감정평가액': `${item.appraisalAmount.toLocaleString('ko-KR')}원`,
        '최저매각가격': `${item.minPrice.toLocaleString('ko-KR')}원`,
        '매각기일': item.saleDate,
        '입찰보증금률': item.depositRate,
        '유찰횟수': `${item.failCount}회`,
        '배당요구종기': '2026.08.20',
        '건물명': item.buildingName,
      },
      items: SAMPLE_ITEMS.map((row) => ({ ...row })),
      objects: SAMPLE_ITEMS.map((row) => ({ ...row })),
      schedule: [[item.saleDate, '10:00', '제101호 법정', '매각기일', '', `${item.minPrice.toLocaleString('ko-KR')}원`, item.itemNo]],
      interested: [
        { type: '임차인', name: '샘플 임차인', seq: 1 },
        { type: '근저당권자', name: '샘플은행', seq: 2 },
        { type: '소유자', name: '샘플 소유자', seq: 3 },
      ],
      rights: [],
      tenants: [],
      dataNotes: {
        rights: '대법원 사건내역 조회는 등기부 권리 목록을 제공하지 않습니다. 권리 항목은 미확인 상태이며 등기부등본·매각물건명세서로 입력해야 합니다.',
        tenants: '이해관계인·임차인 목록은 사건 단위 응답이라 물건별 구분이 제공되지 않습니다.',
      },
      debug: { steps: ['샘플 데이터 로드'] },
    };
  }

  function sampleManual() {
    return {
      malso: { date: '2023.05.02', type: '근저당권', holder: '샘플은행', amount: '180,000,000' },
      tenants: [{ name: '샘플 임차인', moveIn: '2023.11.20', fixed: '2023.11.21', deposit: '80,000,000' }],
      specials: [],
      specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
    };
  }

  function fillForm(court, year, serial) {
    const courtEl = document.getElementById('jiwonNmV2');
    const yearEl = document.getElementById('saYearV2');
    const serialEl = document.getElementById('saSerV2');
    if (courtEl) {
      const option = Array.from(courtEl.options || []).find((opt) => opt.value === court || opt.textContent === court);
      if (option) courtEl.value = option.value;
      courtEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (yearEl) { yearEl.value = year; yearEl.dispatchEvent(new Event('input', { bubbles: true })); }
    if (serialEl) { serialEl.value = serial; serialEl.dispatchEvent(new Event('input', { bubbles: true })); }
  }

  function load(itemNo = '1') {
    const api = window.__auctionV2;
    const state = api?.state;
    if (!state) return false;
    try { sessionStorage.removeItem('auction-note:v2:selected-date-candidate'); } catch (_) {}
    state.activeTab = 'search';
    state.status = 'success';
    state.raw = buildSampleRaw(itemNo);
    state.selectedItemNo = state.raw.selectedItemNo;
    state.itemPickerOpen = false;
    state.elapsed = '';
    state.error = '';
    state.fetchFallback = null;
    state.fetchReasonCode = '';
    state.fetchBlocked = false;
    state.interestedExpanded = false;
    state.manual = sampleManual();
    state.step2Visible = true;
    state.report = null;
    state.analyzeError = '';
    state.region = 'other';
    fillForm('천안지원', '2026', '90001');
    document.querySelector('.v2-tab[data-tab="search"]')?.click();
    api.renderResults();
    const msg = document.getElementById('v2FormMessage');
    if (msg) {
      msg.className = 'v2-form-message show info';
      msg.textContent = '체험용 샘플 물건(2026타경90001 · 물건 3개 중 1번)을 열었습니다. 실제 경매 물건이 아닙니다.';
    }
    window.setTimeout(() => {
      api.runAnalyze?.();
    }, 80);
    return true;
  }

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest?.('[data-sample-load]');
    if (trigger) {
      event.preventDefault();
      load(trigger.dataset.sampleLoad || '1');
    }
  });

  window.__auctionSample = { load, buildSampleRaw, SAMPLE_ITEMS };
})();
