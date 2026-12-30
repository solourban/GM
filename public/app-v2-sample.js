(() => {
  // 신규 이용자가 조회 없이도 물건번호 선택·기본정보·권리분석·입찰가 흐름을 먼저 체험할 수 있는 샘플.
  // 실제 경매 물건이 아니며, 모든 금액과 사건번호는 체험용 예시다.
  // 샘플 1번=확인 완료·선순위 없음(권리클린), 2번=대항력 임차인·인수금액 있음,
  // 3번=공식 서류·임차인·특수권리 미확인(판단 보류) 예시로 역할을 나눈다.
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
      failCount: 1,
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
      sampleScenario: '확인 완료 · 선순위 없음(권리클린) 예시',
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
      failCount: 1,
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
      sampleScenario: '대항력 임차인 · 인수금액 있음 예시',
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
      failCount: 1,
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
      sampleScenario: '공식 서류·권리 미확인 → 판단 보류 예시',
    },
  ];

  function sampleItem(itemNo = '1') {
    return SAMPLE_ITEMS.find((row) => row.itemNo === String(itemNo)) || SAMPLE_ITEMS[0];
  }

  function buildSampleRaw(itemNo = '1') {
    const item = sampleItem(itemNo);
    const fetchedAt = new Date().toISOString();
    return {
      caseNo: '2026타경90001',
      court: '천안지원',
      requestedCourt: '천안지원',
      fetchedAt,
      status: 'ok',
      source: { provider: '샘플 데이터(체험용 · 실제 경매 아님)', url: '', fetchedAt },
      sample: true,
      sampleScenario: item.sampleScenario || '',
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
      // 임차인 수를 시나리오와 통일한다: 1번(확인 완료·임차인 없음)=0명, 2번=1명, 3번(미확인)=0명
      interested: [
        ...(item.itemNo === '2' ? [{ type: '임차인', name: '샘플 임차인', seq: 1 }] : []),
        { type: '근저당권자', name: '샘플은행', seq: 2 },
        { type: '소유자', name: '샘플 소유자', seq: 3 },
      ],
      rights: [],
      tenants: [],
      dataNotes: {
        rights: '체험용 샘플입니다. 입력된 권리·임차인은 실제 등기부·명세서가 아닌 예시이며, 확인 체크 여부에 따라 판단 보류로 표시됩니다.',
        tenants: '체험용 샘플입니다. 실제 사건의 이해관계인·임차인 목록은 대법원 응답과 원본 서류로 확인해야 합니다.',
        items: '체험용 샘플 물건입니다. 1회 유찰 기준 최저가율 70% / 할인율 30% 예시입니다.',
      },
      debug: { steps: ['샘플 데이터 로드'] },
    };
  }

  function emptyTenant() {
    return { name: '', moveIn: '', fixed: '', deposit: '', dividendClaim: '', claimDate: '', claimDeadlineMet: '', daehangDate: '' };
  }

  // 물건번호별 체험 시나리오(입력값·확인 상태)를 분리해 둔다.
  function sampleManual(itemNo = '1') {
    const no = sampleItem(itemNo).itemNo;
    if (no === '2') {
      return {
        malso: { date: '2024.03.15', type: '근저당권', holder: '샘플은행', amount: '120,000,000' },
        tenants: [{ name: '샘플 임차인', moveIn: '2022.11.20', fixed: '2022.11.21', deposit: '260,000,000', dividendClaim: '있음', claimDate: '2024.04.10', claimDeadlineMet: '충족', daehangDate: '' }],
        specials: [],
        specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
        confirmations: { officialDocs: true, tenants: true, specials: true },
      };
    }
    if (no === '3') {
      return {
        malso: { date: '2023.08.10', type: '근저당권', holder: '샘플은행', amount: '150,000,000' },
        tenants: [emptyTenant()],
        specials: [],
        specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
        // 공식 서류·임차인·특수권리를 확인하지 않은 예시 → 판단 보류 (미확인 항목 있음)
        confirmations: { officialDocs: false, tenants: false, specials: false },
      };
    }
    return {
      malso: { date: '2023.05.02', type: '근저당권', holder: '샘플은행', amount: '180,000,000' },
      tenants: [emptyTenant()],
      specials: [],
      specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
      // 확인 완료 + 임차인·특수권리 없음 체크 → 권리클린 / 인수금액 0원
      confirmations: { officialDocs: true, tenants: true, specials: true },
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
    const item = sampleItem(itemNo);
    try { sessionStorage.removeItem('auction-note:v2:selected-date-candidate'); } catch (_) {}

    // 탭을 먼저 전환해 홈 패널이 다시 그려진 뒤에 폼 값을 채운다.
    // (탭 클릭이 패널을 재생성하므로 먼저 채우면 사건번호가 지워진다.)
    const searchTab = document.querySelector('.v2-tab[data-tab="search"]');
    if (searchTab) searchTab.click();
    else {
      state.activeTab = 'search';
      api.ensureHomePanels?.();
    }

    state.activeTab = 'search';
    state.status = 'success';
    state.raw = buildSampleRaw(item.itemNo);
    state.selectedItemNo = state.raw.selectedItemNo;
    state.itemPickerOpen = true;
    state.elapsed = '';
    state.error = '';
    state.fetchFallback = null;
    state.fetchReasonCode = '';
    state.fetchBlocked = false;
    state.interestedExpanded = false;
    state.manual = sampleManual(item.itemNo);
    // 샘플 데이터의 귀속 키를 샘플 물건으로 표시해 실제 사건 저장소로 새는 것을 막는다.
    state.__caseDataKey = window.__auctionCaseScope?.currentCaseKey?.() || '';
    state.__caseDataIsSample = true;
    state.step2Visible = true;
    state.report = null;
    state.reportAt = '';
    state.analyzeError = '';
    state.region = 'other';
    state.searchCourt = '천안지원';
    state.pendingSearchCourt = '천안지원';
    state.formMessage = `체험용 샘플 물건(2026타경90001 · 물건 ${SAMPLE_ITEMS.length}개 중 ${item.itemNo}번 · ${item.sampleScenario})을 열었습니다. 실제 경매 물건이 아닙니다.`;
    state.formMessageType = 'info';

    fillForm('천안지원', '2026', '90001');
    api.renderResults();
    const msg = document.getElementById('v2FormMessage');
    if (msg) {
      msg.className = 'v2-form-message show info';
      msg.textContent = state.formMessage;
    }
    // 법원 목록 비동기 로드/탭 재렌더 이후에도 샘플 법원·사건번호가 유지되게 한 번 더 맞춘다.
    window.setTimeout(() => fillForm('천안지원', '2026', '90001'), 250);
    window.setTimeout(() => {
      if (state.raw?.sample) api.runAnalyze?.();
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

  window.__auctionSample = { load, buildSampleRaw, sampleManual, SAMPLE_ITEMS };
})();
