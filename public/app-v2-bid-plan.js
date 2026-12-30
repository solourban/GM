(() => {
  const STORAGE_PREFIX = 'auction-note:v2.2:bid-plan:';
  const TRADE_STORAGE_KEY = 'auction-note:v2:molit-trades';
  const LEGACY_ACQUISITION_TAX_RATE = 1.1;
  const BASIC_DEDUCTION_CAP = 2_500_000;
  // 소득세법 제104조: 주택(조합원입주권·분양권 포함) 1년 미만 70%·1~2년 60%, 그 밖의 자산 1년 미만 50%·1~2년 40%.
  const SHORT_TERM_RATE = Object.freeze({
    housing: Object.freeze({ UNDER_1Y: 70, ONE_TO_TWO_Y: 60, LONG: 0 }),
    other: Object.freeze({ UNDER_1Y: 50, ONE_TO_TWO_Y: 40, LONG: 0 }),
  });
  const BUILDING_VAT_THRESHOLD_AREA = 85;
  const BUILDING_VAT_RATE = 10;
  const DEFAULT_BUILDING_RATIO = '40';
  const SIMULATOR_SECTIONS = 5;
  // 주택 전용 85㎡ 초과 취득 시 농어촌특별세 0.2%(취득세 과세표준 기준).
  const RURAL_TAX_THRESHOLD_AREA = 85;
  const RURAL_TAX_RATE = 0.2;

  // 수익 등급 배지 4단계: >3,000만 우수 / 1,500~2,999만 양호 / 1,500만 미만 애매 / ≤0 적자
  const PROFIT_GRADE_THRESHOLDS = Object.freeze({ excellent: 30_000_000, good: 15_000_000 });

  // 물건유형별 목표 수익률 프리셋(아파트 20% · 빌라·다세대 40%)
  const ROI_PRESETS = Object.freeze([
    { key: 'apt', label: '아파트 20%', value: '20' },
    { key: 'villa', label: '빌라·다세대 40%', value: '40' },
  ]);

  // 부대비용 기본 프리셋(인지대 15만 · 채권할인 30만 · 법무사 50만 · 수리비 200만 · 이사비 전용평수×10만)
  const COST_PRESET = Object.freeze({
    stampDuty: 150_000,
    bondDiscount: 300_000,
    legalFee: 500_000,
    repairCost: 2_000_000,
    movingCostPerPyeong: 100_000,
  });

  // src/analyzer.js SMALL_TENANT_SCHEDULE 최신(2023.2.21. 시행, 대통령령 제33254호)의 최우선변제금과 동기화.
  // 권리분석 결과(report.smallTenantCriteria)가 있으면 그 값을 먼저 쓰고, 없을 때만 이 표를 폴백으로 쓴다.
  const LATEST_SMALL_TENANT_PRIORITY = Object.freeze({
    seoul: 55_000_000,
    overcrowded: 48_000_000,
    metro: 28_000_000,
    other: 25_000_000,
  });
  const SMALL_TENANT_REGION_LABELS = Object.freeze({
    seoul: '서울특별시',
    overcrowded: '과밀억제권역(서울 제외)·세종·용인·화성·김포',
    metro: '광역시(과밀·군 제외)·안산·광주·파주·이천·평택',
    other: '그 밖의 지역',
  });

  // 사건번호(YYYY타경NNNNN) 연도로 감정 시점을 짐작하는 참고 힌트.
  const CASE_YEAR_HINTS = Object.freeze({
    2021: { tone: 'warn', text: '폭등기 감정 시점 주의 — 현 시세 대조 필수' },
    2022: { tone: 'warn', text: '폭등기 감정 시점 주의 — 현 시세 대조 필수' },
    2023: { tone: 'info', text: '조정기 감정 시점' },
    2025: { tone: 'info', text: '최근 감정 시점 — 향후 시세 변동 유의' },
    2026: { tone: 'info', text: '최근 감정 시점 — 향후 시세 변동 유의' },
  });

  const FIELD_DEFAULTS = Object.freeze({
    plannedBid: '',
    traderMode: 'individual',
    exclusiveArea: '',
    buildingRatio: DEFAULT_BUILDING_RATIO,
    expectedSalePrice: '',
    acquisitionTaxRate: '',
    propertyKind: 'auto',
    targetSalePrice: '',
    targetRoi: '20',
    targetProfit: '',
    registryCost: '0',
    legalFee: '0',
    unpaidManagementFee: '0',
    repairCost: '0',
    evictionCost: '0',
    loanAmount: '',
    appraisalLoanRate: '60',
    bidLoanRate: '80',
    roomDeduction: '0',
    annualInterestRate: '5',
    holdingMonths: '6',
    prepaymentPenaltyRate: '0',
    sellBrokerageFee: '',
    incomeTaxRate: '',
    localIncomeTaxRate: '10',
    otherIncome: '',
    otherIncomeType: 'taxBase',
    dealerTaxMode: 'general',
    housingCount: '',
    regulatedArea: '',
    rentDeposit: '',
    monthlyRent: '',
  });

  // 입력값 유효 범위. 벗어나면 계산을 멈추고 오류를 표시한다(음수를 절댓값으로 바꾸지 않는다).
  const PLAN_INPUT_RULES = Object.freeze([
    { key: 'plannedBid', label: '입찰 예정가', min: 0, max: 1e15, unit: '원' },
    { key: 'expectedSalePrice', label: '예상 매도가', min: 0, max: 1e15, unit: '원' },
    { key: 'targetSalePrice', label: '목표 매도가', min: 0, max: 1e15, unit: '원' },
    { key: 'targetProfit', label: '최소 세후 순수익', min: 0, max: 1e15, unit: '원' },
    { key: 'registryCost', label: '기타 등기비용', min: 0, max: 1e13, unit: '원' },
    { key: 'legalFee', label: '법무비', min: 0, max: 1e13, unit: '원' },
    { key: 'unpaidManagementFee', label: '미납관리비', min: 0, max: 1e13, unit: '원' },
    { key: 'repairCost', label: '수리비', min: 0, max: 1e13, unit: '원' },
    { key: 'evictionCost', label: '명도비', min: 0, max: 1e13, unit: '원' },
    { key: 'loanAmount', label: '대출금액', min: 0, max: 1e15, unit: '원' },
    { key: 'roomDeduction', label: '방공제 금액', min: 0, max: 1e13, unit: '원' },
    { key: 'sellBrokerageFee', label: '매도 중개수수료', min: 0, max: 1e13, unit: '원' },
    { key: 'otherIncome', label: '기타소득', min: 0, max: 1e15, unit: '원' },
    { key: 'rentDeposit', label: '월세 보증금', min: 0, max: 1e15, unit: '원' },
    { key: 'monthlyRent', label: '월세', min: 0, max: 1e12, unit: '원' },
    { key: 'acquisitionTaxRate', label: '취득세율', min: 0, max: 100, unit: '%' },
    { key: 'incomeTaxRate', label: '양도세/소득세율', min: 0, max: 100, unit: '%' },
    { key: 'localIncomeTaxRate', label: '양도세 지방세율', min: 0, max: 100, unit: '%' },
    { key: 'appraisalLoanRate', label: '감정가 기준 대출률', min: 0, max: 100, unit: '%' },
    { key: 'bidLoanRate', label: '낙찰가 기준 대출률', min: 0, max: 100, unit: '%' },
    { key: 'annualInterestRate', label: '연 이자율', min: 0, max: 100, unit: '%' },
    { key: 'prepaymentPenaltyRate', label: '중도상환수수료율', min: 0, max: 100, unit: '%' },
    { key: 'buildingRatio', label: '건물 비율', min: 0, max: 100, unit: '%' },
    { key: 'targetRoi', label: '목표 세후 수익률', min: 0, max: 1000, unit: '%' },
    { key: 'holdingMonths', label: '보유기간', min: 0, max: 600, unit: '개월' },
    { key: 'exclusiveArea', label: '전용면적', min: 0, max: 100000, unit: '㎡' },
  ]);

  function parseInputNumber(raw) {
    const text = clean(raw);
    if (!text) return { present: false, value: 0, invalid: false, raw: '' };
    const stripped = text.replace(/,/g, '').replace(/\s+/g, '').replace(/(원|%|㎡|개월|년)$/, '');
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(stripped)) return { present: true, value: 0, invalid: true, raw: text };
    const n = Number(stripped);
    if (!Number.isFinite(n)) return { present: true, value: 0, invalid: true, raw: text };
    return { present: true, value: n, invalid: false, raw: text };
  }

  function validatePlanInputs(planInput) {
    const plan = normalizePlan(planInput);
    const errors = [];
    PLAN_INPUT_RULES.forEach((rule) => {
      const raw = plan[rule.key];
      const parsed = parseInputNumber(raw);
      if (!parsed.present) return;
      if (parsed.invalid) {
        errors.push({ field: rule.key, label: rule.label, raw: parsed.raw, message: `${rule.label} 입력값이 숫자가 아닙니다: ${parsed.raw}` });
        return;
      }
      if (parsed.value < rule.min || parsed.value > rule.max) {
        const rangeText = rule.unit === '원'
          ? (rule.min === 0 ? `0원 이상${rule.max < 1e15 ? ` ${won(rule.max)} 이하` : ''}` : `${won(rule.min)} 이상 ${won(rule.max)} 이하`)
          : `${rule.min}~${rule.max}${rule.unit}`;
        errors.push({ field: rule.key, label: rule.label, raw: parsed.raw, value: parsed.value, message: `${rule.label} ${rangeText} 범위를 벗어났습니다 (입력값: ${parsed.raw}${rule.unit === '%' ? '%' : ''})` });
      }
    });
    return errors;
  }

  // 근로소득 연봉 → 근로소득공제만 반영한 근로소득 과세표준 추정(소득세법 제47조, 인적공제 미반영).
  function salaryTaxableBase(grossSalary) {
    const s = Math.max(0, Number(grossSalary) || 0);
    if (!(s > 0)) return 0;
    let deduction;
    if (s <= 5_000_000) deduction = s * 0.7;
    else if (s <= 15_000_000) deduction = 3_500_000 + (s - 5_000_000) * 0.4;
    else if (s <= 45_000_000) deduction = 7_500_000 + (s - 15_000_000) * 0.15;
    else if (s <= 100_000_000) deduction = 12_000_000 + (s - 45_000_000) * 0.05;
    else deduction = 14_750_000 + (s - 100_000_000) * 0.02;
    return Math.max(0, Math.round(s - Math.min(s, deduction)));
  }

  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

  function app() {
    return window.__auctionV2 || null;
  }

  function state() {
    return app()?.state || null;
  }

  function esc(value) {
    return clean(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function numberValue(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
    const normalized = clean(value).replace(/,/g, '').replace(/[^0-9.]/g, '');
    if (!normalized) return 0;
    const n = Number(normalized);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  function won(value) {
    const n = Number(value || 0);
    if (!Number.isFinite(n)) return '0원';
    return `${Math.round(n).toLocaleString('ko-KR')}원`;
  }

  function percent(value) {
    const n = Number(value || 0);
    if (!Number.isFinite(n)) return '-';
    return `${n.toFixed(1)}%`;
  }

  function manualValuePresent(value) {
    return clean(value) !== '';
  }

  function brokerageRateForSale(price) {
    const n = Number(price || 0);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (n < 50_000_000) return 0.6;
    if (n < 200_000_000) return 0.5;
    if (n < 900_000_000) return 0.4;
    if (n < 1_200_000_000) return 0.5;
    if (n < 1_500_000_000) return 0.6;
    return 0.7;
  }

  function taxBracketForBase(taxableBase) {
    const n = Math.max(0, Number(taxableBase || 0));
    if (n <= 0) return { rate: 0, deduction: 0, label: '과세표준 없음' };
    if (n <= 14_000_000) return { rate: 6, deduction: 0, label: '1,400만원 이하' };
    if (n <= 50_000_000) return { rate: 15, deduction: 1_260_000, label: '5,000만원 이하' };
    if (n <= 88_000_000) return { rate: 24, deduction: 5_760_000, label: '8,800만원 이하' };
    if (n <= 150_000_000) return { rate: 35, deduction: 15_440_000, label: '1.5억원 이하' };
    if (n <= 300_000_000) return { rate: 38, deduction: 19_940_000, label: '3억원 이하' };
    if (n <= 500_000_000) return { rate: 40, deduction: 25_940_000, label: '5억원 이하' };
    if (n <= 1_000_000_000) return { rate: 42, deduction: 35_940_000, label: '10억원 이하' };
    return { rate: 45, deduction: 65_940_000, label: '10억원 초과' };
  }

  // 보유기간(개월)·용도(주택/비주택)에 따른 양도세 적용 구간.
  // 소득세법 제104조: 주택(조합원입주권·분양권 포함) 1년 미만 70%, 1~2년 미만 60%,
  // 그 밖의 자산(토지·상가 등) 1년 미만 50%, 1~2년 미만 40%, 2년 이상 누진세율(6~45%+누진공제).
  // 물건종별을 모르면 주택 특례를 임의로 적용하지 않고 비주택 기준(50%/40%)으로 계산하되 라벨에 미확인을 표시한다.
  function holdingTaxRule(months, propertyKind = 'unknown') {
    const m = Number(months || 0);
    const housing = propertyKind === 'housing';
    const rates = housing ? SHORT_TERM_RATE.housing : SHORT_TERM_RATE.other;
    const kindLabel = housing ? '주택' : (propertyKind === 'non_housing' ? '비주택' : '물건종별 미확인(비주택 기준)');
    const kindBasis = housing ? 'housing' : (propertyKind === 'non_housing' ? 'non_housing' : 'unknown');
    if (m > 0 && m < 12) {
      return { bucket: 'under_1y', rate: rates.UNDER_1Y, label: `${kindLabel} 단기 1년 미만 ${rates.UNDER_1Y}%`, isShortTerm: true, propertyKind: kindBasis };
    }
    if (m >= 12 && m < 24) {
      return { bucket: 'one_to_two_y', rate: rates.ONE_TO_TWO_Y, label: `${kindLabel} 단기 1~2년 ${rates.ONE_TO_TWO_Y}%`, isShortTerm: true, propertyKind: kindBasis };
    }
    return { bucket: 'long', rate: 0, label: '2년 이상 누진세율(6~45%+누진공제)', isShortTerm: false, propertyKind: kindBasis };
  }

  // 물건종별(주택 / 토지·상가 등 비주거) 추정. 확실하지 않으면 unknown을 돌려 기본 1.1%를 유지한다.
  function detectPropertyKind(report) {
    const basic = report?.basic || {};
    const tokens = [];
    if (basic['물건종별']) tokens.push(String(basic['물건종별']));
    const objects = Array.isArray(report?.objects)
      ? report.objects
      : (Array.isArray(report?.raw?.objects) ? report.raw.objects : []);
    objects.forEach((obj) => {
      if (!obj || typeof obj !== 'object') return;
      ['mclDspslGdsLstUsgCd', 'sclDspslGdsLstUsgCd', 'lclDspslGdsLstUsgCd'].forEach((key) => {
        if (obj[key]) tokens.push(String(obj[key]));
      });
      ['dspslUsgNm', '물건종별', 'usage'].forEach((key) => {
        if (obj[key]) tokens.push(String(obj[key]));
      });
    });
    if (report?.propertyKind) tokens.push(String(report.propertyKind));
    if (report?.usage) tokens.push(String(report.usage));

    const housingCodes = new Set(['20100', '20104', '20105', '20106']);
    const nonHousingCodes = new Set(['20200', '20300', '20400']);
    let housing = false;
    let nonHousing = false;
    for (const rawToken of tokens) {
      const token = clean(rawToken);
      if (!token) continue;
      if (/^\d{5}$/.test(token)) {
        if (housingCodes.has(token)) housing = true;
        else if (nonHousingCodes.has(token)) nonHousing = true;
        continue;
      }
      if (/상업용건물|상가|상업|근린생활|사무실|공장|창고|주유소|오피스텔|숙박|교육연구|종교|박물관|문화|토지|대지|임야|과수원|목장|전$|답$/.test(token)) nonHousing = true;
      else if (/아파트|다세대|연립|단독|다가구|주거|주택|빌라|맨션/.test(token)) housing = true;
    }
    if (housing && !nonHousing) return 'housing';
    if (nonHousing && !housing) return 'non_housing';
    return 'unknown';
  }

  // 취득세율 자동 제안(취득세 + 지방교육세 등 부대세 포함 총 부담률).
  // 주택: 6억 이하 1.1%, 6~9억 슬라이딩(취득세 1~3% + 지방교육세 10%), 9억 초과 3.3%
  // 비주거(토지·상가 등): 4.6%
  function acquisitionTaxSuggestion(kind, price, conditions = {}) {
    const p = Number(price || 0);
    if (kind === 'housing') {
      const count = clean(conditions.housingCount);
      const regulated = clean(conditions.regulatedArea);
      if (count === 'corp') return { rate: 6.4, label: '법인 주택 6.4%(취득세 6%+지방교육세 0.4% 가정)', assumed: false };
      if (count === '2' && regulated === 'yes') return { rate: 8.4, label: '조정지역 2주택 8.4%(가정)', assumed: false };
      if ((count === '3' && regulated === 'yes') || count === '4plus') {
        return { rate: 12.4, label: `${count === '4plus' ? '4주택 이상' : '조정지역 3주택'} 12.4%(가정)`, assumed: false };
      }
      let bracket;
      if (p <= 0 || p <= 600_000_000) bracket = { rate: 1.1, label: '주택 6억 이하 1.1%' };
      else if (p <= 900_000_000) {
        const baseRate = 1 + ((p - 600_000_000) / 300_000_000) * 2;
        const rate = Math.round(baseRate * 1.1 * 1000) / 1000;
        bracket = { rate, label: `주택 6~9억 구간 ${rate.toFixed(2)}%` };
      } else bracket = { rate: 3.3, label: '주택 9억 초과 3.3%' };
      // 주택 수·조정지역 조건을 선택하지 않았거나 2·3주택에 조정지역 미선택이면 가정값으로 표시한다.
      const needsKind = !count || ((count === '2' || count === '3') && !regulated);
      if (!count) return { ...bracket, label: `${bracket.label} — 주택 수·지역·법인 미선택 가정`, assumed: true };
      if (needsKind) return { ...bracket, label: `${bracket.label} — 조정지역 미선택 가정(${count}주택)`, assumed: true };
      if (count === '2' || count === '3') {
        return { ...bracket, label: `${count}주택 비조정지역 ${bracket.label}`, assumed: false };
      }
      return { ...bracket, label: `1주택 ${bracket.label}`, assumed: false };
    }
    if (kind === 'non_housing') return { rate: 4.6, label: '토지·상가·비주거 4.6%', assumed: false };
    return { rate: null, label: '', assumed: true };
  }

  function acquisitionTaxNoteFor(kind, suggestion, hasManual, options = {}) {
    const prefix = hasManual ? '취득세율을 직접 입력했습니다. ' : '';
    const area = Number(options.exclusiveArea || 0);
    const overArea = area > RURAL_TAX_THRESHOLD_AREA;
    const ruralText = kind === 'housing'
      ? (overArea
        ? ` 전용 ${area}㎡로 85㎡를 초과해 농어촌특별세 0.2%(${won(options.ruralTax || 0)})를 취득세와 별도로 자동 반영했습니다.`
        : ` 전용 85㎡ 초과 주택은 농어촌특별세 0.2%가 자동 반영됩니다(현재 ${area > 0 ? `입력 ${area}㎡` : '전용면적 미입력'} — 미반영).`)
      : '';
    if (kind === 'housing') {
      if (suggestion.rate > 3) return `${prefix}주택 9억 초과 3.3%(취득세 3%+지방교육세 0.3%).${ruralText}`;
      if (suggestion.rate > 1.1) return `${prefix}주택 6~9억 구간은 취득세율이 1~3%로 슬라이딩 적용됩니다(지방교육세 10% 포함).${ruralText}`;
      return `${prefix}주택 6억 이하 1.1%(취득세 1%+지방교육세 0.1%).${ruralText}`;
    }
    if (kind === 'non_housing') {
      return `${prefix}토지·상가 등 비주거 4.6%(취득세 4%+지방교육세 0.4%+농어촌특별세 0.2%). 오피스텔·법인·조정지역은 세율이 달라질 수 있습니다.`;
    }
    return `${prefix}물건종별을 확인하지 못해 기본 1.1%를 적용했습니다. 주택/비주거 여부에 따라 취득세율이 크게 달라집니다. 주택으로 확인되면 전용 85㎡ 초과 시 농어촌특별세 0.2%가 자동 반영됩니다.`;
  }

  // 예상 세후 순수익 4단계 등급 배지
  function profitGradeFor(profitWon, options = {}) {
    if (options.available === false) return null;
    const p = Number(profitWon);
    if (!Number.isFinite(p)) return null;
    if (p > PROFIT_GRADE_THRESHOLDS.excellent) return { key: 'excellent', label: '우수', range: '3,000만원 초과' };
    if (p >= PROFIT_GRADE_THRESHOLDS.good) return { key: 'good', label: '양호', range: '1,500~2,999만원' };
    if (p > 0) return { key: 'ambiguous', label: '애매', range: '1,500만원 미만' };
    return { key: 'loss', label: '적자', range: '0원 이하' };
  }

  function normalizeRegionKeyLocal(region) {
    const key = clean(region).toLowerCase().replace(/\s+/g, '');
    if (!key) return 'other';
    if (LATEST_SMALL_TENANT_PRIORITY[key] !== undefined) return key;
    if (key.includes('서울')) return 'seoul';
    if (/과밀|세종|용인|화성|김포|수원|성남|고양|부천|안양|과천|의왕|군포|시흥|하남|광명|구리/.test(key)) return 'overcrowded';
    if (/광역시|부산|대구|인천|대전|울산|광주|안산|파주|이천|평택/.test(key)) return 'metro';
    return 'other';
  }

  // 방공제 자동 기본값 제안: 권리분석의 소액임차인 최우선변제금(지역별 표)을 재사용한다.
  function roomDeductionSuggestion(report) {
    const criteria = report?.smallTenantCriteria || null;
    const priority = Number(criteria?.priorityLimit || 0);
    if (priority > 0) {
      const regionKey = normalizeRegionKeyLocal(criteria?.region || '');
      return {
        amount: priority,
        regionKey,
        label: clean(criteria?.tierLabel || criteria?.regionLabel || SMALL_TENANT_REGION_LABELS[regionKey] || '그 밖의 지역'),
        source: '권리분석 소액임차인 최우선변제 기준',
      };
    }
    const regionKey = normalizeRegionKeyLocal(criteria?.region || report?.region || '');
    return {
      amount: LATEST_SMALL_TENANT_PRIORITY[regionKey] || LATEST_SMALL_TENANT_PRIORITY.other,
      regionKey,
      label: SMALL_TENANT_REGION_LABELS[regionKey] || SMALL_TENANT_REGION_LABELS.other,
      source: '최신 시행령(2023.2.21.) 최우선변제금 기준',
    };
  }

  function movingCostForArea(area) {
    const n = Number(area || 0);
    if (!(n > 0)) return 0;
    const pyeong = n * 0.3025;
    return Math.round((pyeong * COST_PRESET.movingCostPerPyeong) / 10_000) * 10_000;
  }

  // 부대비용 기본 프리셋: 기존 사용자 입력값(0이 아닌 값)은 덮어쓰지 않는다.
  function applyCostPreset(planInput) {
    const plan = normalizePlan(planInput);
    const area = numberValue(plan.exclusiveArea);
    const movingCost = movingCostForArea(area);
    const entries = [
      { key: 'registryCost', label: '기타 등기비용(인지대 15만+채권할인 30만)', value: COST_PRESET.stampDuty + COST_PRESET.bondDiscount },
      { key: 'legalFee', label: '법무비', value: COST_PRESET.legalFee },
      { key: 'repairCost', label: '수리비', value: COST_PRESET.repairCost },
      { key: 'evictionCost', label: '명도비(이사비 평수×10만)', value: movingCost },
    ];
    const next = { ...plan };
    const applied = [];
    const skipped = [];
    entries.forEach((entry) => {
      if (!(entry.value > 0)) {
        skipped.push({ ...entry, reason: '면적 미입력' });
        return;
      }
      const current = numberValue(plan[entry.key]);
      if (current > 0) {
        skipped.push({ ...entry, reason: '직접 입력값 유지', current });
        return;
      }
      next[entry.key] = String(entry.value);
      applied.push(entry);
    });
    return { plan: normalizePlan(next), applied, skipped, movingCost, pyeong: area > 0 ? Math.round(area * 0.3025 * 100) / 100 : 0 };
  }

  function propertyKindLabel(kind) {
    if (kind === 'housing') return '주택';
    if (kind === 'non_housing') return '토지·상가(비주거)';
    return '미확인';
  }

  // 사건번호(YYYY타경NNNNN)에서 연도를 읽어 감정 시점 참고 힌트를 만든다.
  function parseCaseYearHint(caseNo) {
    const text = clean(caseNo);
    const match = text.match(/((?:19|20)\d{2})\s*타경/);
    if (!match) {
      return { year: null, badge: '연도 미확인', tone: 'muted', text: '사건번호 연도를 확인할 수 없어 감정 시점 연도를 직접 확인하세요.' };
    }
    const year = Number(match[1]);
    const hint = CASE_YEAR_HINTS[year] || { tone: 'muted', text: '감정 시점 연도 확인' };
    return { year, badge: `${year}타경`, tone: hint.tone, text: hint.text };
  }

  function traderModeLabelOf(mode) {
    return mode === 'dealer' ? '매매사업자(단타)' : '개인 양도세';
  }

  // 매매사업자가 전용 85㎡ 초과 물건을 매도할 때 보는 건물분 부가가치세 추정.
  // 매도가(공급가액) × 건물 비율 × 10%. 토지·건물 안분 비율은 사용자가 조정한다.
  function computeBuildingVat({ traderMode, exclusiveArea, buildingRatio, salePrice }) {
    const isDealer = traderMode === 'dealer';
    const overThreshold = exclusiveArea > BUILDING_VAT_THRESHOLD_AREA;
    const applies = isDealer && overThreshold;
    const ratio = Math.min(100, Math.max(0, Number(buildingRatio) || 0));
    const sale = Math.max(0, Number(salePrice) || 0);
    const amount = applies && sale > 0 ? Math.round((sale * ratio) / 100 * (BUILDING_VAT_RATE / 100)) : 0;
    return { isDealer, overThreshold, applies, ratio, sale, amount };
  }

  function caseKey(report) {
    const scope = window.__auctionItemScope;
    if (scope?.fromReport) {
      const key = scope.fromReport(report).key;
      if (key) return key;
    }
    const court = clean(report?.court || report?.raw?.court || '');
    const caseNo = clean(report?.case || report?.caseNo || '');
    const itemNo = clean(report?.itemNo || report?.raw?.selectedItemNo || report?.basic?.['물건번호'] || '').replace(/[^0-9]/g, '');
    const base = [court, caseNo].filter(Boolean).join(':') || 'unknown';
    return itemNo ? `${base}#${itemNo}` : base;
  }

  function storageKey(report) {
    return `${STORAGE_PREFIX}${caseKey(report)}`;
  }

  function normalizePlan(value) {
    const source = value && typeof value === 'object' ? value : {};
    return Object.keys(FIELD_DEFAULTS).reduce((acc, key) => {
      acc[key] = clean(source[key] ?? FIELD_DEFAULTS[key]);
      return acc;
    }, {});
  }

  function parseStoredPlan(raw) {
    const trimmed = clean(raw);
    if (!trimmed) return normalizePlan();
    if (!trimmed.startsWith('{')) return normalizePlan({ plannedBid: trimmed });
    try {
      const parsed = JSON.parse(trimmed);
      if (!Object.prototype.hasOwnProperty.call(parsed, 'rentDeposit')) {
        if (clean(parsed.sellBrokerageFee) === '0') parsed.sellBrokerageFee = '';
        if (clean(parsed.incomeTaxRate) === '0') parsed.incomeTaxRate = '';
      }
      // 구버전 저장값: 새 자동 제안 필드가 없고 취득세율이 옛 기본값 1.1이면 자동 제안으로 이관한다.
      if (!Object.prototype.hasOwnProperty.call(parsed, 'propertyKind')
        && !Object.prototype.hasOwnProperty.call(parsed, 'targetRoi')
        && clean(parsed.acquisitionTaxRate) === '1.1') {
        parsed.acquisitionTaxRate = '';
      }
      return normalizePlan(parsed);
    } catch (_) {
      return normalizePlan({ plannedBid: trimmed });
    }
  }

  function loadPlan(report) {
    try {
      return parseStoredPlan(localStorage.getItem(storageKey(report)) || '');
    } catch (_) {
      return normalizePlan();
    }
  }

  function savePlan(report, plan) {
    try {
      const normalized = normalizePlan(plan);
      const hasUserValue = Object.keys(normalized).some((key) => clean(normalized[key]) !== clean(FIELD_DEFAULTS[key]));
      if (hasUserValue) localStorage.setItem(storageKey(report), JSON.stringify(normalized));
      else localStorage.removeItem(storageKey(report));
    } catch (_) {}
  }

  function readPlanFromCard(card, fallback) {
    const plan = normalizePlan(fallback);
    card?.querySelectorAll('[data-bid-plan-field]').forEach((input) => {
      const key = input.dataset.bidPlanField;
      if (key && Object.prototype.hasOwnProperty.call(FIELD_DEFAULTS, key)) {
        plan[key] = clean(input.value);
      }
    });
    return normalizePlan(plan);
  }

  function reportNumbers(report) {
    const tenantUnclear = Array.isArray(report?.tenants) && report.tenants.some((t) => t?.dividendUnclear === true || t?.inheritanceStatus === 'unclear');
    return {
      minBid: numberValue(report?.basic?.['최저매각가격'] || report?.basic?.['최저가']),
      appraisedValue: numberValue(report?.basic?.['감정평가액'] || report?.basic?.['감정가'] || report?.bidRec?.base),
      bidUpper: numberValue(report?.bidRec?.upper),
      inheritedTotal: numberValue(report?.inherited?.total),
      bidDepositRate: numberValue(report?.basic?.['입찰보증금률']) || 10,
      riskLevel: report?.risk?.level || 'ok',
      reportConfirmed: report?.confirmation?.confirmed === true && report?.inherited?.status !== 'unclear' && !tenantUnclear,
    };
  }

  const ALWAYS_INHERIT_TYPES = ['유치권', '법정지상권', '분묘기지권'];

  // 배당·인수금액을 입찰 예정가 기준으로 다시 시뮬레이션한다.
  // 서버 권리분석(src/analyzer.js simulateBaedang·calculateInherited)과 같은 규칙을 써서
  // 입찰 예정가가 바뀜에 따라 배당액과 대항력 임차인의 미배당 인수금액이 함께 변하게 한다.
  function recomputeAllocationAtBid(report, bidPrice) {
    const bid = Math.max(0, Math.round(Number(bidPrice) || 0));
    if (!(bid > 0) || !report || typeof report !== 'object') return null;
    if (!Array.isArray(report.rights) || !Array.isArray(report.tenants)) return null;
    const rights = report.rights.map((r) => ({ ...r, _baedang: 0 }));
    const tenants = report.tenants.map((t) => ({ ...t, _choi: 0, _baedang: 0 }));
    const criteria = report.smallTenantCriteria || {};
    const limit = Number.isFinite(Number(criteria.depositLimit)) ? Math.max(0, Number(criteria.depositLimit)) : 0;
    const maxAmt = Number.isFinite(Number(criteria.priorityLimit)) ? Math.max(0, Number(criteria.priorityLimit)) : 0;
    let remain = bid;
    const allocations = [];
    const cost = Math.round(bid * 0.03);
    allocations.push({ order: 1, label: '경매집행비용(임의 추정 3%)', amount: cost });
    remain = Math.max(0, remain - cost);
    const half = Math.floor(bid / 2);
    let choiTotal = 0;
    const dividendEligible = (t) => !(t.dividendClaim === '없음' || t.dividendClaim === '미확인' || t.dividendStatus === '없음' || t.dividendStatus === '불명확');
    tenants.forEach((t) => {
      const deposit = Math.max(0, Number(t.deposit || 0));
      const hasDaehangRequirement = Boolean((t.daehangDate || t.moveIn) && (t.daehangDate ? t.daehangDateValid !== false : t.moveInValid));
      if (hasDaehangRequirement && dividendEligible(t) && limit > 0 && maxAmt > 0 && deposit > 0 && deposit <= limit) {
        const allow = Math.max(0, Math.min(deposit, maxAmt, half - choiTotal));
        if (allow > 0) {
          allocations.push({ order: 2, label: `소액임차인 최우선변제 (${t.name || '임차인'})`, amount: allow });
          t._choi = allow;
          choiTotal += allow;
        } else {
          t._choi = 0;
        }
      } else {
        t._choi = 0;
      }
    });
    remain = Math.max(0, remain - choiTotal);
    const priority = [];
    rights.forEach((r) => {
      if (r.dateValid && /근저당|저당|전세권|담보가등기/.test(String(r.type || '')) && r.status === '소멸') {
        priority.push({ kind: 'right', date: clean(r.date), label: `${r.type} (${r.holder})`, amount: Math.max(0, Number(r.amount || 0)), ref: r });
      }
    });
    tenants.forEach((t) => {
      const deposit = Math.max(0, Number(t.deposit || 0));
      if (dividendEligible(t) && deposit > 0 && t.fixed && t.fixedValid && t.moveInValid) {
        const choi = Math.max(0, Number(t._choi || 0));
        const remainDep = Math.max(0, deposit - choi);
        if (remainDep > 0) {
          const wuseon = t.fixed > t.moveIn ? t.fixed : t.moveIn;
          priority.push({ kind: 'tenant', date: wuseon, label: `임차인 우선변제 (${t.name || '임차인'})`, amount: remainDep, ref: t });
        }
      }
    });
    priority.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    priority.forEach((p) => {
      if (remain <= 0) return;
      const pay = Math.max(0, Math.min(Math.max(0, Number(p.amount || 0)), remain));
      if (!pay) return;
      allocations.push({ order: 3, label: `${p.label} — ${p.date}`, amount: pay });
      p.ref._baedang = Math.max(0, Number(p.ref._baedang || 0) + pay);
      remain = Math.max(0, remain - pay);
    });

    const items = [];
    let total = 0;
    rights.forEach((r) => {
      if (r.status === '인수') {
        const amount = Math.max(0, Number(r.amount || 0));
        const note = ALWAYS_INHERIT_TYPES.some((k) => String(r.type || '').includes(k)) ? '특수권리 확인 필요' : '선순위 권리 인수 가능성';
        items.push({ label: `${r.type} (${r.holder})`, amount, note });
        total += amount;
      }
    });
    tenants.forEach((t) => {
      const deposit = Math.max(0, Number(t.deposit || 0));
      if (t.daehang === '있음') {
        if (t.dividendStatus === '없음') {
          if (deposit > 0) {
            const label = t.dividendClaim === '있음'
              ? `배당요구종기 미충족 임차인 인수 보증금 (${t.name || '임차인'})`
              : `배당요구 없는 대항력 임차인 인수 보증금 (${t.name || '임차인'})`;
            items.push({ label, amount: deposit, note: '배당요구 없음 — 배당으로 소멸하지 않고 보증금 전액이 인수됩니다.' });
            total += deposit;
          }
        } else if (t.dividendStatus === '불명확' || t.dividendUnclear === true) {
          if (deposit > 0) {
            items.push({ label: `미확인 대항력 임차인 인수 가능 보증금 (${t.name || '임차인'})`, amount: deposit, note: '미확인/인수 가능성 확인 필요 — 배당요구·종기 충족·대항력 확인 필요', unclear: true });
            total += deposit;
          }
        } else {
          const received = Math.max(0, Number(t._choi || 0) + Number(t._baedang || 0));
          const unpaid = Math.max(0, deposit - received);
          if (unpaid > 0) {
            items.push({ label: `대항력 임차인 미배당 보증금 추정 (${t.name || '임차인'})`, amount: unpaid, note: '배당 후 미배당 보증금 추정액입니다. 실제 배당 결과에 따라 보증금 전액 인수 가능성도 확인해야 합니다.' });
            total += unpaid;
          }
        }
      } else if ((t.daehang === '확인필요' || t.daehang === '?') && deposit > 0) {
        const received = Math.max(0, Number(t._choi || 0) + Number(t._baedang || 0));
        const potential = Math.max(0, deposit - received);
        if (potential > 0) {
          items.push({ label: `대항력 미확인 임차인 인수 가능 보증금 (${t.name || '임차인'})`, amount: potential, note: '미확인/인수 가능성 확인 필요 — 대항력 확인 필요', unclear: true });
          total += potential;
        }
      }
    });
    return { bidPrice: bid, allocations, surplus: remain, inherited: { total: Math.max(0, total), items } };
  }

  // 미확인 항목이 있을 때 인수금액 가정 문구를 실제 산식과 같은 값으로 만든다.
  function inheritedAssumptionText(snapshot) {
    const total = Math.max(0, Number(snapshot?.inheritedTotal || 0));
    const reportTotal = Math.max(0, Number(snapshot?.reportInheritedTotal || 0));
    const bidNote = snapshot?.inheritedBidPrice && total !== reportTotal
      ? ` (입찰 예정가 ${won(snapshot.inheritedBidPrice)} 기준 재계산: 최저가 기준 ${won(reportTotal)} → ${won(total)})`
      : '';
    if (total > 0) {
      return total !== reportTotal && snapshot?.inheritedBidPrice
        ? `입력 기준 인수 추정액 ${won(total)}${bidNote}을(를) 가정`
        : `입력 기준 인수 추정액 ${won(total)}을(를) 가정`;
    }
    return `인수금액을 0원으로 가정${bidNote}`;
  }

  // 실거래가(국토부) 유사 거래 중앙값 → 동일 단지·건물 평균 순으로 목표 매도가 제안을 고른다.
  function readTradeSuggestion() {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const raw = sessionStorage.getItem(TRADE_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const similar = parsed?.similar;
      const similarMedian = Number(similar?.medianWon || similar?.avgWon || 0);
      if (similar?.available && similarMedian > 0) {
        const count = Number(similar.count || 0);
        const meanWon = Math.round(Number(similar.avgWon || similarMedian));
        return {
          avgWon: Math.round(similarMedian),
          meanWon,
          medianWon: Math.round(similarMedian),
          label: `유사 거래 ${count}건`,
          count,
          source: '유사 거래 중앙값',
          similar: true,
          appliedLabel: clean(similar.appliedLabel || ''),
          relaxed: Boolean(similar.relaxed),
        };
      }
      const comparable = Boolean(parsed?.tradeScope?.priceComparable || parsed?.comparison?.priceComparable);
      const avgWon = Number(parsed?.comparison?.avgTradeWon || (Number(parsed?.stats?.avgPrice || 0) * 10000));
      if (!comparable || !(avgWon > 0)) return null;
      return {
        avgWon: Math.round(avgWon),
        meanWon: Math.round(avgWon),
        medianWon: 0,
        label: clean(parsed?.tradeScope?.label || parsed?.comparison?.scopeLabel || '동일 단지·건물 후보'),
        count: Number(parsed?.stats?.count || parsed?.count || 0),
        source: '동일 단지 실거래 평균',
        similar: false,
      };
    } catch (_) {
      return null;
    }
  }

  function messageForSnapshot(snapshot) {
    if (!snapshot.plannedBid) return '입찰가와 예상 매도가를 입력하면 필요 현금과 세후수익을 계산합니다.';
    if (snapshot.belowMinBid) {
      return `입찰 불가: 입찰 예정가 ${won(snapshot.plannedBid)}가 최저매각가격 ${won(snapshot.minBid)}보다 낮습니다. 최저가 이상으로 입력해야 수익·수익률을 판단할 수 있습니다.`;
    }
    if (snapshot.equityCollapsed) {
      return `자기자본 0원 이하 — 대출 반영액 ${won(snapshot.loanAmount)}이 총투입자금 ${won(snapshot.totalBurden)} 이상이라 수익률·최대 응찰가를 산출할 수 없습니다. 입찰보증금 ${won(snapshot.bidDeposit)}은 입찰 시 별도 현금이 필요합니다.`;
    }
    if (snapshot.minBid && snapshot.plannedBid < snapshot.minBid) {
      return '입찰 예정가가 최저가보다 낮습니다. 실제 입찰 가능 금액인지 다시 확인하세요.';
    }
    if (snapshot.bidUpper && snapshot.plannedBid > snapshot.bidUpper) {
      return '입찰 예정가가 검토상한가를 넘습니다. 과입찰 가능성을 보수적으로 다시 보세요.';
    }
    if (snapshot.expectedSalePrice && snapshot.afterTaxProfit < 0) {
      return '세후수익이 음수입니다. 예상 매도가, 비용, 대출 조건을 다시 검토하세요.';
    }
    if (snapshot.riskLevel === 'danger' && snapshot.inheritedTotal > 0) {
      return '고위험 물건이고 인수금액이 있습니다. 낙찰가보다 총 부담액과 필요 현금을 먼저 확인하세요.';
    }
    if (snapshot.loanAmount > 0) {
      return '대출 반영 계산입니다. 실제 대출 가능 여부는 금융기관 확인이 필요합니다.';
    }
    return '입력값 기준의 참고 계산입니다. 세금과 비용은 실제 조건에 맞게 조정하세요.';
  }

  // 순방향 계산(입찰가 → 세후수익·수익률). 최대 응찰가 역산은 이 함수를 반복 호출해 이진탐색한다.
  function computeCoreSnapshot(planInput, report) {
    const plan = normalizePlan(planInput);
    const base = reportNumbers(report);
    const plannedBid = numberValue(plan.plannedBid);
    const expectedSalePrice = numberValue(plan.expectedSalePrice);
    const exclusiveArea = numberValue(plan.exclusiveArea);
    const hasPlannedBid = plannedBid > 0;
    const belowMinBid = hasPlannedBid && base.minBid > 0 && plannedBid < base.minBid;
    const bidEligible = !belowMinBid;
    // 배당·인수금액은 입찰 예정가 기준으로 재계산한다(입찰가가 비어 있으면 최저가/감정가 기준 = 권리분석 결과와 동일).
    const inheritedBasisBid = plannedBid > 0 ? plannedBid : (base.minBid || base.appraisedValue || 0);
    const allocationAtBid = recomputeAllocationAtBid(report, inheritedBasisBid);
    const inheritedTotal = allocationAtBid ? allocationAtBid.inherited.total : base.inheritedTotal;
    const inheritedBidPrice = allocationAtBid && plannedBid > 0 ? plannedBid : 0;

    // 취득세율: 물건종별·가격구간 자동 제안, 직접 입력 시 오버라이드
    const kindSetting = ['auto', 'housing', 'non_housing'].includes(plan.propertyKind) ? plan.propertyKind : 'auto';
    const detectedKind = detectPropertyKind(report);
    const propertyKind = kindSetting === 'auto' ? detectedKind : kindSetting;
    const suggestion = acquisitionTaxSuggestion(propertyKind, plannedBid, { housingCount: plan.housingCount, regulatedArea: plan.regulatedArea });
    const hasManualAcquisitionTaxRate = manualValuePresent(plan.acquisitionTaxRate);
    const acquisitionTaxRate = hasManualAcquisitionTaxRate
      ? numberValue(plan.acquisitionTaxRate)
      : (suggestion.rate != null ? suggestion.rate : LEGACY_ACQUISITION_TAX_RATE);
    const acquisitionTaxRateSource = hasManualAcquisitionTaxRate
      ? '직접 입력'
      : (suggestion.rate != null ? '자동 제안' : '기본 1.1%');
    const acquisitionTaxRateLabel = hasManualAcquisitionTaxRate
      ? '직접 입력'
      : (suggestion.label || '물건종별 미확인 기본 1.1%');
    const acquisitionTaxAssumed = !hasManualAcquisitionTaxRate && Boolean(suggestion.assumed);
    const acquisitionSignal = hasManualAcquisitionTaxRate ? '직접 입력' : (acquisitionTaxAssumed ? '가정값 · 미확정' : '조건 선택 반영');
    // 주택 전용 85㎡ 초과 농어촌특별세 0.2% (취득세 과세표준 기준으로 별도 반영)
    const ruralTaxApplies = propertyKind === 'housing' && exclusiveArea > RURAL_TAX_THRESHOLD_AREA;
    const ruralTax = ruralTaxApplies ? Math.round(plannedBid * RURAL_TAX_RATE / 100) : 0;
    const acquisitionTaxNote = acquisitionTaxNoteFor(propertyKind, suggestion.rate != null ? suggestion : { rate: acquisitionTaxRate }, hasManualAcquisitionTaxRate, { exclusiveArea, ruralTax });

    const acquisitionTax = Math.round(plannedBid * acquisitionTaxRate / 100);
    const registryCost = Math.round(numberValue(plan.registryCost));
    const legalFee = Math.round(numberValue(plan.legalFee));
    const unpaidManagementFee = Math.round(numberValue(plan.unpaidManagementFee));
    const repairCost = Math.round(numberValue(plan.repairCost));
    const evictionCost = Math.round(numberValue(plan.evictionCost));
    const appraisalLoanRate = numberValue(plan.appraisalLoanRate);
    const bidLoanRate = numberValue(plan.bidLoanRate);
    const roomDeduction = Math.round(numberValue(plan.roomDeduction));
    const appraisalLoanCap = Math.round(base.appraisedValue * appraisalLoanRate / 100);
    const bidLoanCap = Math.round(plannedBid * bidLoanRate / 100);
    // 두 대출 한도는 유효한 한도를 모두 함께 비교해 최솟값을 쓴다.
    // 대출률이 0%면 해당 한도는 0원(대출 불가)으로 처리하므로 최솟값 0원이 된다.
    // 감정가·입찰가가 아예 없는 경우에만 그 기준 한도를 계산에서 제외한다(0%와 구분).
    const loanCaps = [];
    if (appraisalLoanRate <= 0) loanCaps.push(0);
    else if (base.appraisedValue > 0) loanCaps.push(appraisalLoanCap);
    if (bidLoanRate <= 0) loanCaps.push(0);
    else if (plannedBid > 0) loanCaps.push(bidLoanCap);
    if (!loanCaps.length) loanCaps.push(0);
    // 입찰 예정가가 비어 있으면 대출 한도·필요 현금을 계산하지 않는다(기존에는 감정가 기준 대출만 남아 대출액이 표시됨).
    const suggestedLoan = hasPlannedBid ? Math.max(0, Math.min(...loanCaps) - roomDeduction) : 0;
    const hasManualLoan = hasPlannedBid && manualValuePresent(plan.loanAmount);
    const loanAmount = hasPlannedBid ? (hasManualLoan ? Math.round(numberValue(plan.loanAmount)) : suggestedLoan) : 0;
    const annualInterestRate = numberValue(plan.annualInterestRate);
    const holdingMonths = numberValue(plan.holdingMonths);
    const monthlyInterest = Math.round(loanAmount * annualInterestRate / 100 / 12);
    const holdingInterest = Math.round(monthlyInterest * holdingMonths);
    const prepaymentPenaltyRate = numberValue(plan.prepaymentPenaltyRate);
    const prepaymentPenalty = Math.round(loanAmount * prepaymentPenaltyRate / 100);
    const hasManualBrokerageFee = manualValuePresent(plan.sellBrokerageFee);
    const sellBrokerageFeeRate = brokerageRateForSale(expectedSalePrice);
    const autoSellBrokerageFee = Math.round(expectedSalePrice * sellBrokerageFeeRate / 100);
    const sellBrokerageFee = hasManualBrokerageFee ? Math.round(numberValue(plan.sellBrokerageFee)) : autoSellBrokerageFee;
    const localIncomeTaxRate = numberValue(plan.localIncomeTaxRate);
    // 법원 입찰보증금은 입찰가와 무관하게 최저매각가격 × 입찰보증금률로 산정한다.
    // 최저매각가격이 없는 예외 상황에서만 입찰 예정가를 폴백으로 쓰고 그 사실을 표기한다.
    const bidDepositBasis = base.minBid > 0 ? base.minBid : plannedBid;
    const bidDepositBasisSource = base.minBid > 0
      ? '최저매각가격 기준'
      : (plannedBid > 0 ? '최저매각가격 없음 — 입찰 예정가 기준' : '기준가 없음');
    const bidDeposit = bidDepositBasis > 0 ? Math.round(bidDepositBasis * base.bidDepositRate / 100) : 0;

    // 매매사업자(단타) 모드 + 전용 85㎡ 초과 건물분 부가가치세 추정
    const traderMode = plan.traderMode === 'dealer' ? 'dealer' : 'individual';
    const isDealerMode = traderMode === 'dealer';
    const otherIncomeRaw = isDealerMode ? Math.round(numberValue(plan.otherIncome)) : 0;
    const otherIncomeType = plan.otherIncomeType === 'salary' ? 'salary' : 'taxBase';
    const salaryGrossIncome = isDealerMode && otherIncomeType === 'salary' ? otherIncomeRaw : 0;
    const otherIncome = isDealerMode
      ? (otherIncomeType === 'salary' ? salaryTaxableBase(otherIncomeRaw) : otherIncomeRaw)
      : 0;
    const dealerTaxMode = plan.dealerTaxMode === 'art64' ? 'art64' : 'general';
    const buildingRatioInput = clean(plan.buildingRatio) === '' ? DEFAULT_BUILDING_RATIO : clean(plan.buildingRatio);
    const buildingRatio = Math.min(100, Math.max(0, numberValue(buildingRatioInput)));
    const buildingVatInfo = computeBuildingVat({ traderMode, exclusiveArea, buildingRatio, salePrice: expectedSalePrice });
    const buildingVat = buildingVatInfo.amount;

    const totalAcquisitionCost = plannedBid
      + acquisitionTax
      + ruralTax
      + registryCost
      + legalFee
      + unpaidManagementFee
      + repairCost
      + evictionCost
      + holdingInterest
      + prepaymentPenalty;
    const totalBurden = totalAcquisitionCost + inheritedTotal;
    const requiredCash = Math.max(0, totalBurden - loanAmount);
    // 자기자본(실투입 현금)이 0원 이하 = 대출이 총투입자금(입찰가+비용+인수금)을 넘는 상태.
    // 이때는 ROI·수익률과 최대 응찰가 추천을 산출하지 않는다.
    const equityCollapsed = hasPlannedBid && requiredCash <= 0;
    const roiAvailable = Boolean(expectedSalePrice && hasPlannedBid && requiredCash > 0 && !belowMinBid);

    // 양도세 취득가액 = 낙찰가 + 인수금액(대항력 임차인 미배당 보증금 등 인수 권리)
    const capitalGainAcquisitionPrice = plannedBid + inheritedTotal;
    const preTaxProfit = expectedSalePrice ? expectedSalePrice - capitalGainAcquisitionPrice : 0;
    // 실제 현금 지출(총비용·현금흐름)과 세법상 양도소득세 필요경비를 분리한다.
    // 개인 양도세: 일반 주택담보대출 이자(보유이자)는 필요경비 불산입(현금 지출에만 반영).
    // 매매사업자(단타): 차입금 이자를 사업소득 필요경비로 반영한다.
    const taxDeductibleHoldingInterest = isDealerMode ? holdingInterest : 0;
    const nonDeductibleHoldingInterest = isDealerMode ? 0 : holdingInterest;
    const deductibleCost = acquisitionTax
      + ruralTax
      + registryCost
      + legalFee
      + unpaidManagementFee
      + repairCost
      + evictionCost
      + taxDeductibleHoldingInterest
      + prepaymentPenalty
      + sellBrokerageFee;
    const gainBeforeDeduction = expectedSalePrice ? preTaxProfit - deductibleCost : 0;
    const basicDeduction = !isDealerMode && expectedSalePrice ? Math.min(BASIC_DEDUCTION_CAP, Math.max(0, gainBeforeDeduction)) : 0;
    const taxableBase = expectedSalePrice ? Math.max(0, gainBeforeDeduction - basicDeduction) : 0;
    const taxBracket = taxBracketForBase(taxableBase);
    const holdingRule = holdingTaxRule(holdingMonths, propertyKind);
    const hasManualIncomeTaxRate = manualValuePresent(plan.incomeTaxRate);
    // 매매사업자 합산과세 옵션: 연간 기타소득(연봉 등) 입력 시 (기타소득 + 양도차익) 구간으로 계산
    const hasOtherIncome = isDealerMode && !hasManualIncomeTaxRate && otherIncome > 0;
    const combinedTaxableBase = hasOtherIncome ? otherIncome + taxableBase : 0;
    const combinedTaxBracket = hasOtherIncome ? taxBracketForBase(combinedTaxableBase) : null;
    const otherIncomeBracket = hasOtherIncome ? taxBracketForBase(otherIncome) : null;
    const combinedIncomeTax = hasOtherIncome
      ? Math.max(0, Math.round(combinedTaxableBase * combinedTaxBracket.rate / 100) - combinedTaxBracket.deduction)
      : 0;
    const otherIncomeTax = hasOtherIncome
      ? Math.max(0, Math.round(otherIncome * otherIncomeBracket.rate / 100) - otherIncomeBracket.deduction)
      : 0;
    const incomeTaxIncrement = hasOtherIncome ? Math.max(0, combinedIncomeTax - otherIncomeTax) : 0;
    // 소득세법 제64조(부동산매매업자 세액계산 특례): 제1호 종합소득 산출세액과 제2호(주택등매매차익 × 제104조 세율 + 그 외 과세표준 × 제55조 세율) 중 큰 세액.
    const dealerArt64 = (isDealerMode && !hasManualIncomeTaxRate && dealerTaxMode === 'art64') ? (() => {
      const gain = taxableBase;
      const otherBase = Math.max(0, otherIncome);
      const totalBase = gain + otherBase;
      const totalBracket = taxBracketForBase(totalBase);
      const comprehensiveTax = totalBase > 0
        ? Math.max(0, Math.round(totalBase * totalBracket.rate / 100) - totalBracket.deduction)
        : 0;
      const gainBracket = taxBracketForBase(gain);
      const gainTax = gain > 0
        ? (holdingRule.isShortTerm
          ? Math.round(gain * holdingRule.rate / 100)
          : Math.max(0, Math.round(gain * gainBracket.rate / 100) - gainBracket.deduction))
        : 0;
      const otherBracket = taxBracketForBase(otherBase);
      const otherBaseTax = otherBase > 0
        ? Math.max(0, Math.round(otherBase * otherBracket.rate / 100) - otherBracket.deduction)
        : 0;
      const separateTax = gainTax + otherBaseTax;
      const appliedTax = Math.max(comprehensiveTax, separateTax);
      return {
        gain,
        otherBase,
        totalBase,
        comprehensiveTax,
        gainTax,
        gainBracketRate: holdingRule.isShortTerm ? holdingRule.rate : gainBracket.rate,
        gainBracketLabel: holdingRule.isShortTerm ? holdingRule.label : gainBracket.label,
        otherBaseTax,
        separateTax,
        appliedTax,
        applied: separateTax > comprehensiveTax ? '제2호' : '제1호',
        diff: separateTax - comprehensiveTax,
      };
    })() : null;
    let incomeTaxRate;
    let incomeTaxDeduction;
    let taxBracketLabel;
    let incomeTaxOverride = null;
    if (hasManualIncomeTaxRate) {
      incomeTaxRate = numberValue(plan.incomeTaxRate);
      incomeTaxDeduction = 0;
      taxBracketLabel = '직접 입력';
    } else if (isDealerMode) {
      // 매매사업자(부동산매매업): 제64조 특례 대상 여부에 따라 비교과세 또는 종합소득세 누진세율만 적용한다.
      if (dealerArt64) {
        const totalBracket = taxBracketForBase(dealerArt64.totalBase);
        incomeTaxRate = totalBracket.rate;
        incomeTaxDeduction = totalBracket.deduction;
        incomeTaxOverride = Math.max(0, dealerArt64.appliedTax - dealerArt64.otherBaseTax);
        taxBracketLabel = `제64조 비교과세 적용(${dealerArt64.applied === '제2호' ? '분리 비교과세가 큼' : '종합소득 산출세액이 큼'})`;
      } else if (hasOtherIncome) {
        incomeTaxRate = combinedTaxBracket.rate;
        incomeTaxDeduction = combinedTaxBracket.deduction;
        taxBracketLabel = combinedTaxBracket.rate > 0 ? `기타소득 합산 사업소득 ${combinedTaxBracket.label}` : combinedTaxBracket.label;
      } else {
        incomeTaxRate = taxBracket.rate;
        incomeTaxDeduction = taxBracket.deduction;
        taxBracketLabel = taxBracket.rate > 0 ? `사업소득 ${taxBracket.label}` : taxBracket.label;
      }
    } else if (holdingRule.isShortTerm) {
      incomeTaxRate = holdingRule.rate;
      incomeTaxDeduction = 0;
      taxBracketLabel = holdingRule.label;
    } else {
      incomeTaxRate = taxBracket.rate;
      incomeTaxDeduction = taxBracket.deduction;
      taxBracketLabel = taxBracket.label;
    }
    const incomeTaxBeforeDeduction = Math.round((hasOtherIncome ? combinedTaxableBase : taxableBase) * incomeTaxRate / 100);
    // 기타소득 합산 시에는 (합산세액 − 기타소득 단독세액) 세금 증분만 이 물건 몫으로 반영한다.
    const incomeTax = incomeTaxOverride != null
      ? incomeTaxOverride
      : (hasOtherIncome
        ? incomeTaxIncrement
        : Math.max(0, incomeTaxBeforeDeduction - incomeTaxDeduction));
    const localIncomeTax = Math.round(incomeTax * localIncomeTaxRate / 100);
    const totalTax = incomeTax + localIncomeTax;
    const totalCost = totalBurden + sellBrokerageFee + totalTax + buildingVat;
    const afterTaxProfit = expectedSalePrice ? expectedSalePrice - totalCost : 0;
    // totalCost는 현재 매도가 기준 총비용일 뿐이므로, 손익분기 매도가는 실제 역산값(computePlan의 breakEvenSalePriceSolved)으로 통일한다.
    const breakEvenSalePrice = null;
    const holdingMonthlyCost = holdingMonths ? Math.round((holdingInterest + unpaidManagementFee + repairCost) / holdingMonths) : 0;
    const rentDeposit = Math.round(numberValue(plan.rentDeposit));
    const monthlyRent = Math.round(numberValue(plan.monthlyRent));
    const monthlyRentNet = monthlyRent ? Math.round(monthlyRent - monthlyInterest) : 0;
    const annualRentNet = monthlyRent ? monthlyRentNet * 12 : 0;
    // 보증금이 투입 자기자본(필요 현금 − 보유이자)을 넘으면 초과보증금으로 구분하고 수익률은 계산 불가로 표시한다.
    const rentEquityBase = Math.max(0, requiredCash - holdingInterest);
    const rentNetInvestmentRaw = rentEquityBase - rentDeposit;
    const rentNetInvestment = Math.max(0, rentNetInvestmentRaw);
    const rentExcessDeposit = Math.max(0, rentDeposit - rentEquityBase);
    const rentYieldAvailable = Boolean(monthlyRent > 0 && requiredCash > 0 && rentNetInvestmentRaw > 0);
    const rentYield = rentYieldAvailable && annualRentNet ? (annualRentNet / rentNetInvestmentRaw) * 100 : null;
    const rentYieldReason = !monthlyRent
      ? '월세를 입력하면 계산합니다.'
      : (!(requiredCash > 0) ? '필요 현금이 0원 이하라 수익률을 계산할 수 없습니다.'
        : (rentNetInvestmentRaw <= 0 ? `보증금 ${won(rentDeposit)}이 투입 자기자본 ${won(rentEquityBase)}을 초과했습니다(초과보증금 ${won(rentExcessDeposit)}). 수익률 계산 불가 — 월 순현금흐름 ${won(monthlyRentNet)} · 연 ${won(annualRentNet)}` : ''));
    const roi = roiAvailable ? (afterTaxProfit / requiredCash) * 100 : 0;
    const minBidRate = base.minBid ? (plannedBid / base.minBid) * 100 : 0;
    const appraisedRate = base.appraisedValue ? (plannedBid / base.appraisedValue) * 100 : 0;

    const taxAssumptionNotes = [
      ...(isDealerMode ? [] : ['기본공제 연 250만 원 1회 적용(같은 해 다른 양도소득이 없다는 가정).']),
      hasManualIncomeTaxRate
        ? `양도세율은 직접 입력한 ${incomeTaxRate}%를 적용했습니다(누진공제 없음).`
        : (isDealerMode
          ? (dealerArt64
            ? `매매사업자(단타) 모드 · 소득세법 제64조 특례 비교과세: 제1호 종합소득 산출세액 ${won(dealerArt64.comprehensiveTax)} vs 제2호 분리 비교과세 ${won(dealerArt64.separateTax)}(주택등매매차익 ${won(dealerArt64.gain)}에 ${dealerArt64.gainBracketLabel} 적용 ${won(dealerArt64.gainTax)} + 그 외 과세표준 ${won(dealerArt64.otherBase)} 기본세율 ${won(dealerArt64.otherBaseTax)}) 중 큰 세액 ${won(dealerArt64.appliedTax)}(${dealerArt64.applied})을 적용했습니다.`
            : (hasOtherIncome
              ? `매매사업자 합산과세: ${otherIncomeType === 'salary' ? `연봉 ${won(salaryGrossIncome)} 기준 근로소득 과세표준 추정 ${won(otherIncome)}` : `기타소득 과세표준 ${won(otherIncome)}`} + 양도차익 ${won(taxableBase)} = 합산 과세표준 ${won(combinedTaxableBase)}에 누진세율 ${combinedTaxBracket.rate}%·누진공제 ${won(combinedTaxBracket.deduction)}을 적용했습니다. 합산세액 ${won(combinedIncomeTax)} − 기타소득 단독세액 ${won(otherIncomeTax)} = 세금 증분 ${won(incomeTaxIncrement)}을 이 물건 몫으로 반영했습니다.`
              : '매매사업자(단타) 모드: 양도차익(매도가 − 취득가액 − 필요경비)을 사업소득으로 보고 종합소득세 누진세율(6~45%+누진공제)을 적용했습니다. 개인 양도세의 기본공제 250만 원과 단기세율(주택 70·60% / 비주택 50·40%)은 적용하지 않았습니다.'))
          : (holdingRule.isShortTerm
            ? `${holdingRule.label} 단기세율을 적용했습니다(누진공제 없음).`
            : '보유 2년 이상: 누진세율(6~45%+누진공제)을 적용했습니다. 장기보유특별공제·다주택 중과는 미반영입니다.')),
      isDealerMode && dealerTaxMode !== 'art64'
        ? '소득세법 제64조 특례(부동산매매업자 비교과세)는 적용하지 않았습니다. 특례 대상이면 비교과세를 선택하세요.'
        : '',
      isDealerMode && otherIncomeRaw > 0
        ? (otherIncomeType === 'salary'
          ? `연봉 ${won(salaryGrossIncome)}은 근로소득공제(제47조)만 반영해 근로소득 과세표준 ${won(otherIncome)}으로 추정했습니다(인적공제·세액감면 미반영).`
          : `기타소득 과세표준 ${won(otherIncome)} 입력값을 그대로 합산했습니다(연봉 입력과 구분).`)
        : '',
      `양도세 지방소득세는 계산된 소득세의 ${localIncomeTaxRate}%로 반영했습니다.`,
      isDealerMode
        ? '취득가액은 낙찰가 + 인수금액을 합산했고, 매매사업자(단타) 사업소득 필요경비에는 취득세·등기·법무·수리·명도·보유이자·중도상환수수료·중개수수료를 반영했습니다(차입금 이자는 사업소득 필요경비 인정).'
        : `취득가액은 낙찰가 + 인수금액을 합산했고, 개인 양도소득세 필요경비에는 취득세·등기·법무·수리·명도·중도상환수수료·중개수수료만 반영했습니다. 보유이자: 세법상 필요경비 불산입(현금 지출에만 반영) — 보유기간 대출 이자 ${won(holdingInterest)}은 총비용·세후 순수익에는 반영하지만 양도차익에서는 공제하지 않았습니다.`,
      ruralTaxApplies
        ? `주택 전용면적 ${exclusiveArea}㎡(85㎡ 초과) 농어촌특별세 ${RURAL_TAX_RATE}%: ${won(plannedBid)} × ${RURAL_TAX_RATE}% = ${won(ruralTax)}을 취득세와 별도로 반영했습니다.`
        : `농어촌특별세(주택 85㎡ 초과 0.2%)는 ${propertyKind === 'housing' ? (exclusiveArea > 0 ? `전용 ${exclusiveArea}㎡로 85㎡ 이하` : '전용면적 미입력') : '주택으로 확인되지 않아'} 미반영입니다.`,
      isDealerMode
        ? (buildingVatInfo.applies
          ? `매매사업자 · 전용면적 ${exclusiveArea}㎡(85㎡ 초과) · 건물 비율 ${buildingRatio}% 기준: 매도가 ${won(expectedSalePrice)} × 건물 비율 × ${BUILDING_VAT_RATE}% = 건물분 부가가치세 ${won(buildingVat)}을 총 비용에 반영했습니다(매도가가 부가세 별도 공급가액이라는 가정).`
          : (buildingVatInfo.overThreshold
            ? '매도가가 비어 있어 건물분 부가가치세를 계산하지 않았습니다. 예상 매도가를 입력하면 매도가 기준으로 계산합니다.'
            : `매매사업자 모드에서도 전용면적 85㎡ 이하(입력값 ${exclusiveArea > 0 ? `${exclusiveArea}㎡` : '미입력'})는 건물분 부가가치세 면세로 계산했습니다.`))
        : '건물분 부가가치세는 매매사업자(단타) 모드에서 전용 85㎡ 초과일 때만 반영됩니다.',
      !hasManualAcquisitionTaxRate
        ? (acquisitionTaxAssumed
          ? `취득세율 가정값 · 미확정: ${acquisitionTaxRateLabel}을 적용했습니다. 주택 수·조정지역·법인 여부를 선택하거나 실제 세율을 직접 입력해야 확정됩니다.`
          : `취득세율 조건 반영: ${acquisitionTaxRateLabel} (선택한 조건 기준 가정 세율 — 관할 지자체 확인 필요).`)
        : '',
      isDealerMode && otherIncome > 0 && hasManualIncomeTaxRate
        ? '세율을 직접 입력한 경우에는 연간 기타소득 합산과세를 적용하지 않았습니다.'
        : '',
      '실제 세금은 주택 수, 조정지역, 장기보유특별공제, 필요경비 인정 범위, 사업자 여부에 따라 달라질 수 있으므로 세무사 확인이 필요합니다.',
    ].filter(Boolean);

    return {
      ...base,
      // 미확인 항목이 있으면 인수금액을 가정한 '가정 시뮬레이션'으로 표시(추천 등급은 숨김).
      inheritedTotal,
      reportInheritedTotal: base.inheritedTotal,
      inheritedBidPrice,
      allocationAtBid,
      inheritedUnconfirmed: base.reportConfirmed !== true,
      plan,
      plannedBid,
      expectedSalePrice,
      hasPlannedBid,
      belowMinBid,
      bidEligible,
      propertyKind,
      propertyKindSetting: kindSetting,
      propertyKindSource: kindSetting === 'auto' ? `물건종별 자동(${propertyKindLabel(propertyKind)})` : '직접 선택',
      propertyKindLabel: propertyKindLabel(propertyKind),
      hasManualAcquisitionTaxRate,
      acquisitionTaxRate,
      acquisitionTaxRateSource,
      acquisitionTaxRateLabel,
      acquisitionTaxAssumed,
      acquisitionSignal,
      acquisitionTaxNote,
      acquisitionTax,
      registryCost,
      legalFee,
      unpaidManagementFee,
      repairCost,
      evictionCost,
      appraisalLoanRate,
      bidLoanRate,
      roomDeduction,
      appraisalLoanCap,
      bidLoanCap,
      suggestedLoan,
      hasManualLoan,
      loanAmount,
      annualInterestRate,
      holdingMonths,
      monthlyInterest,
      holdingInterest,
      prepaymentPenaltyRate,
      prepaymentPenalty,
      hasManualBrokerageFee,
      sellBrokerageFeeRate,
      autoSellBrokerageFee,
      sellBrokerageFee,
      traderMode,
      traderModeLabel: traderModeLabelOf(traderMode),
      isDealerMode,
      exclusiveArea,
      buildingRatio,
      buildingVatApplies: buildingVatInfo.applies,
      buildingVatOverThreshold: buildingVatInfo.overThreshold,
      buildingVat,
      hasManualIncomeTaxRate,
      incomeTaxRate,
      incomeTaxDeduction,
      incomeTaxBeforeDeduction,
      taxBracketLabel,
      holdingRule: holdingRule.bucket,
      holdingRuleLabel: holdingRule.label,
      shortTermRate: holdingRule.isShortTerm ? holdingRule.rate : 0,
      localIncomeTaxRate,
      bidDeposit,
      bidDepositBasis,
      bidDepositBasisSource,
      ruralTaxApplies,
      ruralTaxRate: ruralTaxApplies ? RURAL_TAX_RATE : 0,
      ruralTax,
      otherIncome,
      otherIncomeRaw,
      otherIncomeType,
      salaryGrossIncome,
      dealerTaxMode,
      dealerArt64,
      hasOtherIncome,
      combinedTaxableBase,
      combinedIncomeTax,
      otherIncomeTax,
      incomeTaxIncrement,
      // 미확인 항목이 있으면 '우수' 같은 추천 등급을 붙이지 않는다(확인 정보가 있는데 confirmed가 아닌 경우).
      profitGrade: expectedSalePrice && !belowMinBid && !equityCollapsed && !(report?.confirmation && report.confirmation.confirmed !== true) ? profitGradeFor(afterTaxProfit) : null,
      totalAcquisitionCost,
      totalBurden,
      requiredCash,
      equityCollapsed,
      roiAvailable,
      holdingInterest,
      taxDeductibleHoldingInterest,
      nonDeductibleHoldingInterest,
      taxDeductibleCost: deductibleCost,
      capitalGainAcquisitionPrice,
      preTaxProfit,
      deductibleCost,
      gainBeforeDeduction,
      basicDeduction,
      taxableBase,
      incomeTax,
      localIncomeTax,
      totalTax,
      totalCost,
      afterTaxProfit,
      breakEvenSalePrice,
      holdingMonthlyCost,
      rentDeposit,
      monthlyRent,
      monthlyRentNet,
      annualRentNet,
      rentNetInvestment,
      rentExcessDeposit,
      rentYieldAvailable,
      rentYieldReason,
      rentYield,
      roi,
      minBidRate,
      appraisedRate,
      taxAssumptionNotes,
    };
  }

  // 목표 매도가와 목표 세후 수익률(또는 최소 세후 순수익)을 만족하는 최대 응찰가를 이진탐색으로 역산한다.
  function solveMaxBid(plan, report, salePrice, target) {
    const sale = Math.max(0, Math.round(Number(salePrice) || 0));
    const evaluate = (bid) => computeCoreSnapshot({
      ...plan,
      plannedBid: String(Math.max(0, Math.round(bid))),
      expectedSalePrice: String(sale),
    }, report);
    const meets = (snapshot) => {
      if (target.criterion === 'profit') return snapshot.afterTaxProfit >= target.profit;
      // 자기자본이 0 이하인 저입찰가 구간은 분모가 0이므로 수익률 대신 세후수익 부호로 판정한다.
      // (실제 입력 입찰가에서 자기자본 0 이하이면 computePlan에서 최대 응찰가를 아예 차단한다.)
      if (snapshot.requiredCash <= 0) return snapshot.afterTaxProfit >= 0;
      return snapshot.afterTaxProfit >= (target.roi / 100) * snapshot.requiredCash;
    };
    const summarize = (snapshot) => ({
      afterTaxProfit: snapshot.afterTaxProfit,
      roi: snapshot.roi,
      requiredCash: snapshot.requiredCash,
      acquisitionTax: snapshot.acquisitionTax,
      totalTax: snapshot.totalTax,
      totalCost: snapshot.totalCost,
    });

    const atZero = evaluate(0);
    if (!meets(atZero)) {
      return {
        feasible: false,
        amount: 0,
        salePrice: sale,
        criterion: target.criterion,
        targetRoi: target.roi,
        targetProfit: target.profit,
        ...summarize(atZero),
      };
    }
    const atUpper = evaluate(sale);
    let amount;
    let snapshot;
    if (meets(atUpper)) {
      amount = sale;
      snapshot = atUpper;
    } else {
      let low = 0;
      let high = sale;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (meets(evaluate(mid))) low = mid;
        else high = mid - 1;
      }
      amount = low;
      snapshot = evaluate(low);
    }
    return {
      feasible: true,
      amount,
      salePrice: sale,
      criterion: target.criterion,
      targetRoi: target.roi,
      targetProfit: target.profit,
      ...summarize(snapshot),
    };
  }

  // 현재 입찰가에서 세후수익이 0이 되는 최소 매도가(세금·중개수수료 변동 반영)를 이진탐색으로 구한다.
  function solveBreakEvenSalePrice(plan, report) {
    const plannedBid = numberValue(plan.plannedBid);
    if (!plannedBid) return null;
    const evaluate = (salePrice) => computeCoreSnapshot({
      ...plan,
      expectedSalePrice: String(Math.max(1, Math.round(salePrice))),
    }, report);
    const meets = (salePrice) => evaluate(salePrice).afterTaxProfit >= 0;
    const baseSnapshot = computeCoreSnapshot(plan, report);
    let high = Math.max(1, Math.round((baseSnapshot.totalBurden + baseSnapshot.plannedBid) * 2));
    let tries = 0;
    while (!meets(high) && tries < 10) {
      high *= 2;
      tries += 1;
    }
    if (!meets(high)) return null;
    let low = 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (meets(mid)) high = mid;
      else low = mid + 1;
    }
    return low;
  }

  function resolveTarget(plan) {
    const targetProfit = numberValue(plan.targetProfit);
    if (targetProfit > 0) return { criterion: 'profit', profit: targetProfit, roi: 0 };
    const roi = clean(plan.targetRoi) === '' ? 20 : numberValue(plan.targetRoi);
    return { criterion: 'roi', profit: 0, roi };
  }

  function roundToManwon(value) {
    return Math.round(Math.max(0, Number(value) || 0) / 10000) * 10000;
  }

  function simulatorSaleBasis(snapshot) {
    const target = Number(snapshot?.targetSalePrice || 0);
    if (target > 0) return { price: Math.round(target), source: snapshot.targetSalePriceSource || '목표 매도가' };
    const expected = Number(snapshot?.expectedSalePrice || 0);
    if (expected > 0) return { price: Math.round(expected), source: '예상 매도가' };
    return { price: 0, source: '없음' };
  }

  // 최저매각가 ~ 최대 응찰가(없으면 감정가 상한) 사이를 5구간 계단으로 비교한다.
  function buildBidSimulator(planInput, report, snapshot) {
    const plan = normalizePlan(planInput);
    const base = reportNumbers(report);
    const plannedBid = numberValue(plan.plannedBid);
    const lower = base.minBid > 0 ? base.minBid : (base.appraisedValue > 0 ? Math.round(base.appraisedValue * 0.7) : plannedBid);
    let upper = snapshot?.maxBid?.feasible && snapshot.maxBid.amount > 0 ? snapshot.maxBid.amount : 0;
    let upperSource = '최대 응찰가';
    if (!upper && base.appraisedValue > 0) {
      upper = base.appraisedValue;
      upperSource = '감정가 상한';
    }
    if (!(lower > 0) || !(upper > 0)) {
      return { available: false, rows: [], reason: '최저매각가·감정가·목표 매도가가 있어야 입찰가 5구간 표를 계산합니다.' };
    }
    if (upper <= lower) {
      if (base.appraisedValue > lower) {
        upper = base.appraisedValue;
        upperSource = '감정가 상한';
      } else {
        upper = roundToManwon(lower * 1.25);
        upperSource = '참고 상한(최저가×1.25)';
      }
    }
    if (upper <= lower) upper = lower + 10000;

    const sale = simulatorSaleBasis(snapshot);
    const target = resolveTarget(plan);
    const bids = [];
    for (let i = 0; i < SIMULATOR_SECTIONS; i += 1) {
      const raw = lower + ((upper - lower) * i) / (SIMULATOR_SECTIONS - 1);
      let bid = i === 0 ? lower : (i === SIMULATOR_SECTIONS - 1 ? upper : roundToManwon(raw));
      bid = Math.max(lower, Math.min(upper, bid));
      bids.push(Math.round(bid));
    }

    const rows = bids.map((bid, index) => {
      const rowPlan = {
        ...plan,
        plannedBid: String(bid),
        ...(sale.price > 0 ? { expectedSalePrice: String(sale.price) } : {}),
      };
      const rowSnapshot = computeCoreSnapshot(rowPlan, report);
      const meetsTarget = sale.price > 0 && rowSnapshot.roiAvailable && (target.criterion === 'profit'
        ? rowSnapshot.afterTaxProfit >= target.profit
        : (rowSnapshot.requiredCash > 0 && rowSnapshot.afterTaxProfit >= (target.roi / 100) * rowSnapshot.requiredCash));
      return {
        index,
        bid,
        appraisedRate: rowSnapshot.appraisedRate,
        totalBurden: rowSnapshot.totalBurden,
        buildingVat: rowSnapshot.buildingVat,
        totalCost: rowSnapshot.totalCost,
        afterTaxProfit: rowSnapshot.afterTaxProfit,
        profitAvailable: sale.price > 0 && rowSnapshot.roiAvailable,
        roiAvailable: rowSnapshot.roiAvailable,
        roi: rowSnapshot.roi,
        meetsTarget,
        isPlanned: plannedBid > 0 && Math.abs(bid - plannedBid) < 1000,
        isLower: index === 0,
        isUpper: index === SIMULATOR_SECTIONS - 1,
        overMaxBid: Boolean(snapshot?.maxBid?.feasible && bid > snapshot.maxBid.amount),
      };
    });

    return {
      available: true,
      lower,
      upper,
      upperSource,
      salePrice: sale.price,
      saleSource: sale.source,
      rows,
      reason: '',
    };
  }

  function renderBidSimulatorHtml(sim, options = {}) {
    if (!sim?.available) {
      return `<p class="v2-note">${esc(sim?.reason || '시뮬레이터를 계산할 조건이 부족합니다.')}</p>`;
    }
    const rowsHtml = sim.rows.map((row) => {
      const tags = [];
      if (row.isLower) tags.push('최저가');
      if (row.isUpper) tags.push(sim.upperSource);
      if (row.isPlanned) tags.push('현재 입력');
      if (row.overMaxBid) tags.push('목표 초과');
      else if (!options.hideRecommendation && row.profitAvailable && row.meetsTarget) tags.push('목표 충족');
      const classes = ['v2-bid-sim-row'];
      if (row.isPlanned) classes.push('is-planned');
      if (row.overMaxBid) classes.push('is-over');
      if (row.profitAvailable && row.meetsTarget) classes.push('is-target');
      return `
        <tr class="${classes.join(' ')}" data-sim-bid="${row.bid}" tabindex="0" role="button" aria-label="입찰가 ${esc(won(row.bid))} 선택">
          <td><strong>${esc(won(row.bid))}</strong><span class="v2-bid-sim-tags">${tags.map((tag) => `<em>${esc(tag)}</em>`).join('')}</span></td>
          <td>${row.appraisedRate > 0 ? esc(percent(row.appraisedRate)) : '-'}</td>
          <td>${esc(won(row.totalBurden))}</td>
          <td>${row.profitAvailable ? esc(won(row.afterTaxProfit)) : '-'}</td>
          <td>${row.profitAvailable ? esc(percent(row.roi)) : '-'}</td>
        </tr>`;
    }).join('');
    const saleNote = sim.salePrice > 0
      ? `${sim.saleSource} ${won(sim.salePrice)} 기준`
      : '예상 매도가 미입력(수익·수익률은 예상 매도가 입력 후 표시)';
    return `
      <div class="v2-detail-table-wrap">
        <table class="v2-detail-table v2-bid-sim-table">
          <thead><tr><th>입찰가</th><th>감정가 대비 낙찰가율</th><th>총 투자금(낙찰가+취득비용+인수금)</th><th>예상 세후 순수익</th><th>수익률</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <p class="v2-note">${esc(`최저매각가 ${won(sim.lower)} ~ ${sim.upperSource} ${won(sim.upper)} · ${saleNote} · 행을 누르면 입찰 예정가에 반영됩니다.`)}</p>
    `;
  }

  function effectiveTargetSalePrice(plan, expectedSalePrice, tradeSuggestion) {
    const explicit = numberValue(plan.targetSalePrice);
    if (explicit > 0) return { price: explicit, source: '목표 매도가' };
    if (expectedSalePrice > 0) return { price: expectedSalePrice, source: '예상 매도가' };
    if (tradeSuggestion?.avgWon > 0) return { price: tradeSuggestion.avgWon, source: tradeSuggestion.source || '동일 단지 실거래 평균' };
    return { price: 0, source: '없음' };
  }

  function maxBidMessage(maxBid, targetSalePrice, source) {
    if (!maxBid) return '목표 매도가(또는 예상 매도가)를 입력하면 최대 응찰가를 역산합니다.';
    if (maxBid.blocked) {
      return '자기자본 0원 이하 — 대출이 총투입자금 이상이므로 수익률·최대 응찰가를 산출할 수 없습니다. 대출 한도 또는 입찰가를 다시 확인하세요.';
    }
    if (!maxBid.feasible) {
      return '응찰가 0원에서도 목표 수익에 못 미칩니다. 매도가·수수료·인수금액·보유비용을 다시 점검하세요.';
    }
    const criterionText = maxBid.criterion === 'profit'
      ? `최소 세후 순수익 ${won(maxBid.targetProfit)}`
      : `세후 수익률 ${Number(maxBid.targetRoi).toFixed(1)}%`;
    return `${source} ${won(targetSalePrice)} 기준 · ${criterionText}를 만족하는 최대 응찰가는 ${won(maxBid.amount)}입니다.`;
  }

  function computePlan(planInput, report) {
    const snapshot = computeCoreSnapshot(planInput, report);
    const plan = snapshot.plan;
    const tradeSuggestion = readTradeSuggestion();
    const targetSale = effectiveTargetSalePrice(plan, snapshot.expectedSalePrice, tradeSuggestion);
    const target = resolveTarget(plan);
    const validationErrors = validatePlanInputs(plan);
    if (validationErrors.length) {
      // 유효 범위를 벗어난 입력은 절댓값으로 되살리지 않고 계산을 중단한다.
      snapshot.validationErrors = validationErrors;
      snapshot.calculationBlocked = true;
      snapshot.roiAvailable = false;
      snapshot.roi = 0;
      snapshot.profitGrade = null;
      snapshot.afterTaxProfit = null;
      snapshot.totalCost = null;
      snapshot.totalBurden = null;
      snapshot.totalAcquisitionCost = null;
      snapshot.requiredCash = null;
      snapshot.totalTax = null;
      snapshot.incomeTax = null;
      snapshot.localIncomeTax = null;
      snapshot.deductibleCost = null;
      snapshot.taxableBase = null;
      snapshot.rentNetInvestment = null;
      snapshot.rentYield = null;
      snapshot.rentYieldAvailable = false;
      snapshot.monthlyRentNet = null;
      snapshot.annualRentNet = null;
      snapshot.breakEvenSalePrice = null;
      snapshot.breakEvenSalePriceSolved = null;
      snapshot.breakEvenBid = null;
      snapshot.maxBidAmount = 0;
      snapshot.targetSalePrice = targetSale.price;
      snapshot.targetSalePriceSource = targetSale.source;
      snapshot.targetRoi = target.roi;
      snapshot.targetProfit = target.profit;
      snapshot.tradeSuggestion = { available: false, avgWon: 0, label: '', count: 0 };
      snapshot.maxBid = {
        feasible: false,
        blocked: true,
        blockedReason: 'invalid_input',
        amount: 0,
        salePrice: targetSale.price,
        criterion: target.criterion,
        targetRoi: target.roi,
        targetProfit: target.profit,
        afterTaxProfit: 0,
        roi: 0,
        requiredCash: 0,
        acquisitionTax: 0,
        totalTax: 0,
        totalCost: 0,
        message: '입력 오류를 먼저 수정하세요.',
      };
      snapshot.bidSimulator = { available: false, rows: [], reason: '입력 오류를 수정하면 입찰가 구간을 계산합니다.' };
      snapshot.taxAssumptionNotes = [
        ...(snapshot.taxAssumptionNotes || []),
        `입력 오류로 계산을 중단했습니다: ${validationErrors.map((e) => e.message).join(' / ')}`,
      ];
      snapshot.message = `입력 오류 — ${validationErrors.map((e) => e.message).join(' / ')}. 값을 고치면 다시 계산합니다.`;
      return snapshot;
    }
    let maxBid = null;
    if (snapshot.equityCollapsed) {
      // 자기자본 0원 이하에서는 목표 수익률 역산(최대 응찰가 추천)을 막는다.
      maxBid = {
        feasible: false,
        blocked: true,
        blockedReason: 'equity_collapsed',
        amount: 0,
        salePrice: targetSale.price,
        criterion: target.criterion,
        targetRoi: target.roi,
        targetProfit: target.profit,
        afterTaxProfit: snapshot.afterTaxProfit,
        roi: 0,
        requiredCash: snapshot.requiredCash,
        acquisitionTax: snapshot.acquisitionTax,
        totalTax: snapshot.totalTax,
        totalCost: snapshot.totalCost,
        message: `자기자본 0원 이하 — 수익률·최대 응찰가 산출 불가 (대출 ${won(snapshot.loanAmount)} ≥ 총투입자금 ${won(snapshot.totalBurden)} · 입찰보증금 ${won(snapshot.bidDeposit)}은 입찰 시 별도 현금 필요)`,
      };
    } else if (targetSale.price > 0) {
      maxBid = solveMaxBid(plan, report, targetSale.price, target);
      if (maxBid.feasible && snapshot.minBid > 0 && maxBid.amount < snapshot.minBid) {
        // 역산한 최대 응찰가가 최저매각가격보다 낮으면 실제로 입찰 가능한 구간이 없다.
        maxBid.feasible = false;
        maxBid.belowMinBid = true;
        maxBid.message = `목표 수익을 만족하면서 최저매각가격 ${won(snapshot.minBid)} 이상으로 입찰할 수 있는 구간이 없습니다(역산가 ${won(maxBid.amount)} < 최저가).`;
      } else if (maxBid.blocked) {
        maxBid.message = maxBidMessage(maxBid, targetSale.price, targetSale.source);
      } else {
        maxBid.message = maxBidMessage(maxBid, targetSale.price, targetSale.source);
      }
    }
    let breakEvenBid = null;
    if (!snapshot.equityCollapsed && targetSale.price > 0 && snapshot.plannedBid) {
      const breakEven = solveMaxBid(plan, report, targetSale.price, { criterion: 'profit', profit: 0, roi: 0 });
      breakEvenBid = breakEven.feasible && !breakEven.blocked ? breakEven.amount : null;
    }
    const breakEvenSalePriceSolved = solveBreakEvenSalePrice(plan, report);

    snapshot.tradeSuggestion = tradeSuggestion
      ? {
        available: true,
        avgWon: tradeSuggestion.avgWon,
        meanWon: tradeSuggestion.meanWon || tradeSuggestion.avgWon,
        medianWon: tradeSuggestion.medianWon || 0,
        label: tradeSuggestion.label,
        count: tradeSuggestion.count,
        source: tradeSuggestion.source || '동일 단지 실거래 평균',
        similar: Boolean(tradeSuggestion.similar),
      }
      : { available: false, avgWon: 0, label: '', count: 0 };
    snapshot.targetSalePrice = targetSale.price;
    snapshot.targetSalePriceSource = targetSale.source;
    snapshot.targetRoi = target.roi;
    snapshot.targetProfit = target.profit;
    snapshot.maxBid = maxBid;
    snapshot.maxBidAmount = maxBid ? maxBid.amount : 0;
    snapshot.breakEvenBid = breakEvenBid;
    snapshot.breakEvenSalePriceSolved = breakEvenSalePriceSolved;
    // 손익분기 매도가는 실제 역산값 한 가지만 노출한다(현재 매도가 기준 총비용은 totalCost로 별도 표시).
    snapshot.breakEvenSalePrice = breakEvenSalePriceSolved;
    snapshot.breakEvenSalePriceTotalCost = snapshot.totalCost;
    snapshot.bidSimulator = buildBidSimulator(plan, report, snapshot);
    snapshot.message = messageForSnapshot(snapshot);
    if (snapshot.inheritedUnconfirmed) {
      snapshot.message = snapshot.inheritedTotal > 0
        ? `미확인 항목이 있어 ${inheritedAssumptionText(snapshot)}한 가정 시뮬레이션입니다(추천 등급 아님). ${snapshot.message}`
        : `미확인 항목이 있어 인수금액을 0원으로 가정한 가정 시뮬레이션입니다(추천 등급 아님). ${snapshot.message}`;
    }
    return snapshot;
  }

  function inputHtml(key, label, placeholder) {
    const id = key === 'plannedBid' ? 'v2PlannedBidInput' : `v2BidPlan_${key}`;
    return `
      <label class="v2-field">
        <span>${esc(label)}</span>
        <input id="${esc(id)}" class="v2-input" inputmode="numeric" data-bid-plan-field="${esc(key)}" placeholder="${esc(placeholder)}">
      </label>
    `;
  }

  function selectHtml(key, label, options) {
    const id = `v2BidPlan_${key}`;
    return `
      <label class="v2-field">
        <span>${esc(label)}</span>
        <select id="${esc(id)}" class="v2-input" data-bid-plan-field="${esc(key)}">
          ${options.map(([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}
        </select>
      </label>
    `;
  }

  function setInputValues(card, plan) {
    card.querySelectorAll('[data-bid-plan-field]').forEach((input) => {
      const key = input.dataset.bidPlanField;
      input.value = clean(plan[key]);
    });
  }

  function planBindingEl(card, key) {
    return card.querySelector(`[data-bid-plan="${key}"]`);
  }

  function setText(card, key, value) {
    const el = planBindingEl(card, key);
    if (!el) return;
    const next = String(value ?? '');
    if (el.textContent !== next) el.textContent = next;
  }

  function setGradeBadge(card, key, grade) {
    const el = planBindingEl(card, key);
    if (!el) return;
    const nextText = grade ? grade.label : '-';
    if (el.textContent !== nextText) el.textContent = nextText;
    const nextClass = `v2-profit-grade ${grade ? grade.key : 'none'}`;
    if (el.className !== nextClass) el.className = nextClass;
    const title = grade ? `${grade.label} (${grade.range})` : '예상 매도가를 입력하면 수익 등급을 표시합니다.';
    if (el.getAttribute('title') !== title) el.setAttribute('title', title);
  }

  function taxModeNoteText(snapshot) {
    if (snapshot.isDealerMode) {
      const combined = snapshot.hasOtherIncome
        ? ` ${snapshot.otherIncomeType === 'salary' ? `연봉 ${won(snapshot.salaryGrossIncome)} → 근로소득 과세표준 추정 ${won(snapshot.otherIncome)}` : `기타소득 과세표준 ${won(snapshot.otherIncome)}`} + 양도차익 ${won(snapshot.taxableBase)} = 합산 과세표준 ${won(snapshot.combinedTaxableBase)} 구간(${snapshot.incomeTaxRate}%)으로 계산하고 세금 증분 ${won(snapshot.incomeTaxIncrement)}을 반영했습니다.`
        : '';
      const art64 = snapshot.dealerArt64
        ? ` 소득세법 제64조 특례 비교과세: 제1호 ${won(snapshot.dealerArt64.comprehensiveTax)} vs 제2호 ${won(snapshot.dealerArt64.separateTax)} → ${won(snapshot.dealerArt64.appliedTax)} 적용.`
        : ' 소득세법 제64조 특례(비교과세)는 적용하지 않았습니다 — 부동산매매업자 해당 여부를 확인해 선택하세요.';
      return `매매사업자(단타) 모드: 양도차익을 사업소득으로 보고 종합소득세(기본공제 250만 원·단기세율 미적용).${art64}${combined} 전용 85㎡ 초과 매도 시 건물분 부가가치세 10%를 매도가 기준으로 반영합니다. 정확한 세무 검토는 세무사 확인이 필요합니다.`;
    }
    const housing = snapshot.propertyKind === 'housing';
    const rates = housing ? SHORT_TERM_RATE.housing : SHORT_TERM_RATE.other;
    const kindLabel = housing ? '주택' : (snapshot.propertyKind === 'non_housing' ? '비주택' : '물건종별 미확인(비주택 기준)');
    const housingHint = housing ? '' : ' 주택(아파트·다세대·연립·단독·다가구·주거용 오피스텔)으로 확인되면 단기세율은 1년 미만 70% · 1~2년 60%로 계산됩니다.';
    return `개인 양도세 모드: ${kindLabel} 단기 1년 미만 ${rates.UNDER_1Y}% · 1~2년 ${rates.ONE_TO_TWO_Y}%, 2년 이상 누진세율(6~45%+누진공제) + 지방소득세, 양도소득 기본공제 연 250만 원을 적용합니다.${housingHint}`;
  }

  function buildingVatNoteText(snapshot) {
    if (!snapshot.isDealerMode) return '개인 모드에서는 건물분 부가세 미적용';
    if (snapshot.buildingVatApplies) {
      return `매도가 ${won(snapshot.expectedSalePrice)} × 건물 ${snapshot.buildingRatio}% × 10% (추정)`;
    }
    if (snapshot.buildingVatOverThreshold && !snapshot.expectedSalePrice) return '예상 매도가 입력 시 자동 계산';
    if (snapshot.buildingVatOverThreshold) return '전용 85㎡ 초과 — 매도가·건물 비율 확인 필요';
    return snapshot.exclusiveArea > 0 ? '전용 85㎡ 이하 — 건물분 부가세 면세' : '전용면적 입력 시 85㎡ 초과 여부 판단';
  }

  function formatRoiApprox(value) {
    const n = Number(value) || 0;
    const abs = Math.abs(n);
    const rounded = abs >= 10 ? Math.round(abs) : Math.round(abs * 10) / 10;
    return `${n < 0 ? '-' : ''}${rounded}%`;
  }

  // 상단 강조용 '투자대비 예상수익률': 실제 예상 매도가 > 목표 매도가 순으로 매도 기준을 잡는다.
  // (목표 매도가는 최대 응찰가 역산 목적이므로 예상 매도가가 있으면 핵심 결과와 같은 기준으로 계산한다.)
  function roiHighlightOf(snapshot, plan, report) {
    const target = Math.max(0, Number(snapshot?.targetSalePrice || 0));
    const expected = Math.max(0, Number(snapshot?.expectedSalePrice || 0));
    const source = clean(snapshot?.targetSalePriceSource || '');
    if (snapshot?.belowMinBid) {
      return {
        available: false,
        value: '입찰 불가',
        basis: `최저매각가격 ${won(snapshot.minBid)} 미만`,
        note: clean(snapshot.message || '입찰 예정가가 최저가보다 낮아 입찰할 수 없습니다.'),
        negative: false,
        grade: null,
      };
    }
    const basisPrice = expected > 0 ? expected : target;
    if (snapshot?.equityCollapsed && snapshot?.plannedBid && basisPrice > 0) {
      return {
        available: false,
        value: '산출 불가',
        basis: '자기자본 0원 이하',
        note: `자기자본 0원 이하 — 수익률 산출 불가 · 대출 ${won(snapshot.loanAmount)} ≥ 총투입자금 ${won(snapshot.totalBurden)} · 입찰보증금 ${won(snapshot.bidDeposit)}은 입찰 시 별도 현금 필요 · 보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)`,
        negative: false,
        grade: null,
      };
    }
    if (!(basisPrice > 0) || !snapshot?.plannedBid) {
      return {
        available: false,
        value: '시세 입력 필요',
        basis: '목표·예상 매도가 미입력',
        note: '예상 매도가를 입력하거나 실거래가를 조회하면 세후 기준 수익률을 계산합니다.',
        negative: false,
        grade: null,
      };
    }
    const ref = expected > 0
      ? snapshot
      : computeCoreSnapshot({ ...plan, expectedSalePrice: String(target) }, report);
    const requiredCash = Math.max(0, Number(ref.requiredCash || 0));
    if (!(requiredCash > 0) || !Number.isFinite(Number(ref.roi))) {
      return {
        available: false,
        value: '산출 불가',
        basis: '자기자본 0원 이하',
        note: `자기자본 0원 이하 — 수익률·최대 응찰가 산출 불가 · 입찰보증금 ${won(ref.bidDeposit)}은 입찰 시 별도 현금 필요 · 보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)`,
        negative: false,
        grade: null,
      };
    }
    const usingExpected = expected > 0;
    const basisLabel = usingExpected ? '예상 매도가' : (source || '목표 매도가');
    const purpose = usingExpected ? '현재 입찰가 수익성 계산' : '목표 매도가 기준 참고(예상 매도가 미입력)';
    const targetNote = usingExpected && target > 0 && target !== expected
      ? ` · 목표 매도가 ${won(target)}는 최대 응찰가 역산에만 사용`
      : '';
    return {
      available: true,
      value: `약 ${formatRoiApprox(ref.roi)}`,
      basis: `${basisLabel} ${won(basisPrice)} 기준 · ${purpose}`,
      note: `세후 순수익 ${won(ref.afterTaxProfit)} · 투입 현금 ${won(requiredCash)} 기준 · ${ref.isDealerMode ? '매매사업자(단타)' : '개인 양도세'} 가정${targetNote}${snapshot.inheritedUnconfirmed ? ` · 미확인 항목 있음(${inheritedAssumptionText(snapshot)})` : ''}`,
      negative: Number(ref.roi) < 0,
      grade: (report?.confirmation && report.confirmation.confirmed !== true) ? null : profitGradeFor(ref.afterTaxProfit),
      afterTaxProfit: ref.afterTaxProfit,
    };
  }

  function profitSaleBasisText(snapshot) {
    const parts = [];
    if (snapshot.belowMinBid) parts.push(`입찰 불가: 입찰 예정가 ${won(snapshot.plannedBid)} < 최저매각가격 ${won(snapshot.minBid)}`);
    if (snapshot.expectedSalePrice) parts.push(`적용 매도가: 예상 매도가 ${won(snapshot.expectedSalePrice)} (현재 입찰가 수익성 계산용)`);
    else parts.push('적용 매도가: 예상 매도가 미입력 — 수익·수익률 미계산');
    if (snapshot.targetSalePrice > 0) parts.push(`목표 매도가 ${won(snapshot.targetSalePrice)}는 최대 응찰가 역산에만 사용`);
    if (snapshot.inheritedBidPrice && snapshot.inheritedTotal !== snapshot.reportInheritedTotal) {
      parts.push(`배당·인수 입찰 예정가 기준 재계산: 최저가 기준 ${won(snapshot.reportInheritedTotal)} → ${won(snapshot.inheritedTotal)} (입찰 예정가 ${won(snapshot.inheritedBidPrice)})`);
    }
    if (snapshot.inheritedUnconfirmed) parts.push(`미확인 항목 있음: ${inheritedAssumptionText(snapshot)}`);
    if (!snapshot.isDealerMode && snapshot.holdingRuleLabel) parts.push(`양도세: ${snapshot.holdingRuleLabel}`);
    return parts.join(' · ');
  }

  function updateCalculated(card, report) {
    const plan = readPlanFromCard(card, loadPlan(report));
    const snapshot = computePlan(plan, report);
    card.__bidPlanSnapshot = snapshot;
    const calcSignature = JSON.stringify([
      caseKey(report),
      plan,
      reportNumbers(report),
      Boolean(report?.confirmation?.confirmed),
      snapshot.tradeSuggestion?.avgWon || 0,
      snapshot.tradeSuggestion?.label || '',
      snapshot.tradeSuggestion?.meanWon || 0,
      report?.smallTenantCriteria?.priorityLimit || 0,
      report?.smallTenantCriteria?.region || '',
    ]);
    if (card.dataset.calcSignature === calcSignature) return snapshot;
    card.dataset.calcSignature = calcSignature;
    savePlan(report, plan);

    setText(card, 'deposit', won(snapshot.bidDeposit));
    setText(card, 'depositNote', snapshot.plannedBid || snapshot.bidDeposit ? `${snapshot.bidDepositBasisSource} · ${snapshot.bidDepositRate}%` : '-');
    setText(card, 'acquisitionTax', won(snapshot.acquisitionTax));
    setText(card, 'ruralTax', won(snapshot.ruralTax));
    setText(card, 'ruralTaxNote', snapshot.ruralTaxApplies ? `전용 ${snapshot.exclusiveArea}㎡ · 0.2% 반영` : (snapshot.propertyKind === 'housing' ? `전용 ${snapshot.exclusiveArea > 0 ? `${snapshot.exclusiveArea}㎡` : '미입력'} — 미반영` : '주택 아님/미확인 — 미반영'));
    setText(card, 'combinedTaxableBase', snapshot.hasOtherIncome ? won(snapshot.combinedTaxableBase) : '-');
    setText(card, 'combinedIncomeTax', snapshot.hasOtherIncome ? won(snapshot.combinedIncomeTax) : '-');
    setText(card, 'otherIncomeTax', snapshot.hasOtherIncome ? won(snapshot.otherIncomeTax) : '-');
    setText(card, 'incomeTaxIncrement', snapshot.hasOtherIncome ? won(snapshot.incomeTaxIncrement) : '-');
    setText(card, 'otherIncomeNote', snapshot.hasOtherIncome
      ? `기타소득 합산 ${snapshot.incomeTaxRate}% 구간 · 합산세액 ${won(snapshot.combinedIncomeTax)} − 단독세액 ${won(snapshot.otherIncomeTax)}`
      : (snapshot.isDealerMode ? (snapshot.hasManualIncomeTaxRate ? '세율 직접 입력 시 합산과세 미적용' : '매매사업자 모드에서만 적용') : '매매사업자 모드에서만 적용'));
    setText(card, 'acquisitionTaxRateApplied', `${snapshot.acquisitionTaxRate}%`);
    setText(card, 'acquisitionTaxRateSource', `${snapshot.acquisitionTaxRateLabel} · ${snapshot.acquisitionTaxRateSource}`);
    setText(card, 'acquisitionConditionWarning', snapshot.hasManualAcquisitionTaxRate
      ? '취득세율을 직접 입력했습니다.'
      : (snapshot.acquisitionTaxAssumed
        ? '⚠ 가정값 · 미확정 — 주택 수·조정지역·법인 여부를 선택하지 않아 기본 구간 세율로 계산했습니다. 실제 세율은 다를 수 있습니다.'
        : '선택한 조건 기준 가정 세율입니다. 관할 지자체에서 최종 확인하세요.'));
    setText(card, 'propertyKindSource', snapshot.propertyKindSource);
    setText(card, 'acquisitionTaxNote', snapshot.acquisitionTaxNote);
    setText(card, 'registryCost', won(snapshot.registryCost));
    setText(card, 'legalFee', won(snapshot.legalFee));
    setText(card, 'unpaidManagementFee', won(snapshot.unpaidManagementFee));
    setText(card, 'repairCost', won(snapshot.repairCost));
    setText(card, 'evictionCost', won(snapshot.evictionCost));
    setText(card, 'burden', snapshot.hasPlannedBid ? won(snapshot.totalBurden) : '-');
    setText(card, 'minRate', snapshot.plannedBid ? percent(snapshot.minBidRate) : '-');
    setText(card, 'appraisedRate', snapshot.plannedBid ? percent(snapshot.appraisedRate) : '-');
    setText(card, 'appraisalLoanCap', won(snapshot.appraisalLoanCap));
    setText(card, 'bidLoanCap', won(snapshot.bidLoanCap));
    setText(card, 'roomDeduction', won(snapshot.roomDeduction));
    const roomSuggestion = roomDeductionSuggestion(report);
    setText(card, 'roomDeductionSuggestion', `${won(roomSuggestion.amount)} · ${roomSuggestion.label}`);
    setText(card, 'roomDeductionSuggestionNote', roomSuggestion.source);
    const roomButton = card.querySelector('[data-bid-suggest="room-deduction"]');
    if (roomButton) {
      const label = snapshot.roomDeduction > 0 && Math.abs(snapshot.roomDeduction - roomSuggestion.amount) < 1
        ? '방공제 반영됨'
        : `방공제 ${won(roomSuggestion.amount)} 자동 반영`;
      if (roomButton.textContent !== label) roomButton.textContent = label;
    }
    const roomZeroWarn = snapshot.roomDeduction === 0 && roomSuggestion.amount > 0;
    setText(card, 'roomDeductionWarn', roomZeroWarn ? `방공제 0원(미반영) — 이 지역 최우선변제금 ${won(roomSuggestion.amount)}을 반영하려면 버튼을 누르세요.` : '법원 소액임차인 최우선변제금 기준 제안값이며 직접 수정할 수 있습니다.');
    setText(card, 'suggestedLoan', snapshot.hasPlannedBid ? won(snapshot.suggestedLoan) : '-');
    setText(card, 'loanAmount', snapshot.hasPlannedBid ? won(snapshot.loanAmount) : '-');
    setText(card, 'loanSource', snapshot.hasPlannedBid ? (snapshot.hasManualLoan ? '직접 입력' : '한도 참고 자동 반영') : '입찰가 미입력 — 계산 안 함');
    setText(card, 'monthlyInterest', won(snapshot.monthlyInterest));
    setText(card, 'holdingInterest', won(snapshot.holdingInterest));
    setText(card, 'prepaymentPenalty', won(snapshot.prepaymentPenalty));
    setText(card, 'totalAcquisitionCost', won(snapshot.totalAcquisitionCost));
    setText(card, 'requiredCash', snapshot.hasPlannedBid ? won(snapshot.requiredCash) : '-');
    setText(card, 'equityConflictWarning', snapshot.equityCollapsed
      ? `⚠ 자기자본 0원 이하 — 대출 반영액 ${won(snapshot.loanAmount)} ≥ 총투입자금 ${won(snapshot.totalBurden)}. 수익률·최대 응찰가 산출 불가. 입찰보증금 ${won(snapshot.bidDeposit)}은 입찰 시 별도 현금이 필요합니다.`
      : '');
    setText(card, 'holdingInterestNoteSummary', snapshot.isDealerMode
      ? '보유이자: 매매사업자 사업소득 필요경비로 반영(현금 지출에도 반영)'
      : `보유이자: 세법상 필요경비 불산입(현금 지출에만 반영) · 보유기간 이자 ${won(snapshot.holdingInterest)}은 총비용·세후수익에만 반영`);
    setText(card, 'holdingInterestNote', snapshot.isDealerMode
      ? '보유이자: 매매사업자 사업소득 필요경비로 반영(현금 지출에도 반영)'
      : '보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)');
    setText(card, 'capitalGainAcquisitionPrice', won(snapshot.capitalGainAcquisitionPrice));
    setText(card, 'preTaxProfit', snapshot.expectedSalePrice ? won(snapshot.preTaxProfit) : '-');
    setText(card, 'deductibleCost', won(snapshot.deductibleCost));
    setText(card, 'gainBeforeDeduction', snapshot.expectedSalePrice ? won(snapshot.gainBeforeDeduction) : '-');
    setText(card, 'basicDeduction', won(snapshot.basicDeduction));
    setText(card, 'taxableBase', won(snapshot.taxableBase));
    setText(card, 'sellBrokerageFee', won(snapshot.sellBrokerageFee));
    setText(card, 'sellBrokerageFeeSource', snapshot.hasManualBrokerageFee ? '직접 입력' : `자동 ${percent(snapshot.sellBrokerageFeeRate)}`);
    setText(card, 'incomeTaxRate', percent(snapshot.incomeTaxRate));
    setText(card, 'incomeTaxDeduction', won(snapshot.incomeTaxDeduction));
    setText(card, 'incomeTaxBracket', snapshot.hasManualIncomeTaxRate ? '직접 입력' : snapshot.taxBracketLabel);
    setText(card, 'holdingRuleLabel', snapshot.isDealerMode ? '매매사업자(단타) — 보유기간 단기세율 미적용' : (snapshot.hasManualIncomeTaxRate ? `직접 입력(보유 ${snapshot.holdingMonths}개월)` : snapshot.holdingRuleLabel));
    setText(card, 'traderModeLabel', snapshot.traderModeLabel);
    setText(card, 'buildingVat', won(snapshot.buildingVat));
    setText(card, 'buildingVatNote', buildingVatNoteText(snapshot));
    setText(card, 'taxModeNote', taxModeNoteText(snapshot));
    card.querySelectorAll('[data-bid-mode]').forEach((btn) => {
      const active = btn.dataset.bidMode === snapshot.traderMode;
      if (btn.classList.contains('active') !== active) btn.classList.toggle('active', active);
      const pressed = active ? 'true' : 'false';
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
    });
    const simEl = card.querySelector('#v2BidSimulatorTable');
    if (simEl) {
      const simHtml = renderBidSimulatorHtml(snapshot.bidSimulator, { hideRecommendation: snapshot.inheritedUnconfirmed });
      if (simEl.dataset.simHtml !== simHtml) {
        simEl.dataset.simHtml = simHtml;
        simEl.innerHTML = simHtml;
      }
    }
    setText(card, 'incomeTax', won(snapshot.incomeTax));
    setText(card, 'localIncomeTax', won(snapshot.localIncomeTax));
    setText(card, 'totalTax', won(snapshot.totalTax));
    setText(card, 'totalCost', won(snapshot.totalCost));
    setText(card, 'afterTaxProfit', snapshot.belowMinBid ? '입찰 불가' : (snapshot.expectedSalePrice ? won(snapshot.afterTaxProfit) : '-'));
    setGradeBadge(card, 'profitGrade', snapshot.belowMinBid ? null : snapshot.profitGrade);
    setText(card, 'profitSaleBasis', profitSaleBasisText(snapshot));
    setText(card, 'breakEvenSalePrice', snapshot.calculationBlocked ? '-' : (snapshot.belowMinBid ? '입찰 불가' : (snapshot.breakEvenSalePriceSolved ? won(snapshot.breakEvenSalePriceSolved) : '-')));
    setText(card, 'breakEvenSalePriceSolved', snapshot.breakEvenSalePriceSolved ? won(snapshot.breakEvenSalePriceSolved) : '-');
    setText(card, 'holdingMonthlyCost', won(snapshot.holdingMonthlyCost));
    setText(card, 'monthlyRentNet', snapshot.monthlyRent ? won(snapshot.monthlyRentNet) : '-');
    setText(card, 'annualRentNet', snapshot.monthlyRent ? won(snapshot.annualRentNet) : '-');
    setText(card, 'rentNetInvestment', snapshot.monthlyRent ? won(snapshot.rentNetInvestment) : '-');
    setText(card, 'rentExcessDeposit', snapshot.rentExcessDeposit > 0 ? won(snapshot.rentExcessDeposit) : '0원');
    setText(card, 'rentYield', snapshot.monthlyRent ? (snapshot.rentYieldAvailable ? percent(snapshot.rentYield) : '계산 불가') : '-');
    setText(card, 'rentYieldReason', snapshot.monthlyRent
      ? (snapshot.rentYieldReason || `순 투자금 ${won(snapshot.rentNetInvestment)}에 대한 연 순현금흐름 기준 수익률입니다.`)
      : '월세를 입력하면 보증금·월세 수익률을 계산합니다.');
    setText(card, 'roi', snapshot.belowMinBid ? '입찰 불가' : (snapshot.equityCollapsed ? '산출 불가' : (snapshot.expectedSalePrice && snapshot.requiredCash ? percent(snapshot.roi) : '-')));
    const highlight = roiHighlightOf(snapshot, plan, report);
    setText(card, 'roiHighlight', highlight.value);
    setText(card, 'roiBasis', highlight.basis);
    setText(card, 'roiHighlightNote', highlight.note);
    setGradeBadge(card, 'roiProfitGrade', highlight.grade || null);
    const highlightBox = card.querySelector('[data-bid-roi-highlight]');
    if (highlightBox) {
      highlightBox.classList.toggle('is-unavailable', !highlight.available);
      highlightBox.classList.toggle('is-negative', Boolean(highlight.negative));
    }
    setText(card, 'message', snapshot.message);

    card.querySelectorAll('[data-bid-roi-preset]').forEach((btn) => {
      const active = clean(plan.targetRoi) === clean(btn.dataset.bidRoiPreset) && clean(plan.targetProfit) === '';
      if (btn.classList.contains('active') !== active) btn.classList.toggle('active', active);
      const pressed = active ? 'true' : 'false';
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
    });

    const maxBid = snapshot.maxBid;
    const maxBidLabel = snapshot.equityCollapsed
      ? '최대 응찰가(산출 불가)'
      : (snapshot.inheritedUnconfirmed ? '최대 응찰가(참고값 · 가정 시뮬레이션)' : '최대 응찰가(진입 가능)');
    setText(card, 'maxBidLabel', maxBidLabel);
    setText(card, 'maxBidAmount', maxBid && maxBid.feasible ? won(maxBid.amount) : (maxBid ? (maxBid.blocked ? '산출 불가' : (maxBid.belowMinBid ? '가능한 입찰 구간 없음' : '목표 미달')) : '-'));
    setText(card, 'maxBidCriterion', maxBid
      ? (maxBid.blocked ? '산출 불가 — 자기자본 0원 이하' : (maxBid.criterion === 'profit' ? `최소 세후 순수익 ${won(maxBid.targetProfit)}` : `세후 수익률 ${Number(maxBid.targetRoi).toFixed(1)}%`))
      : '-');
    setText(card, 'maxBidSource', snapshot.targetSalePrice > 0 ? `${snapshot.targetSalePriceSource} ${won(snapshot.targetSalePrice)}` : '목표 매도가 없음');
    setText(card, 'maxBidResultProfit', maxBid && !maxBid.blocked ? won(maxBid.afterTaxProfit) : '-');
    setText(card, 'maxBidResultRoi', maxBid && !maxBid.blocked && maxBid.requiredCash ? percent(maxBid.roi) : '-');
    const maxBidNoteText = maxBid ? maxBid.message : '목표 매도가(또는 예상 매도가)를 입력하면 최대 응찰가를 역산합니다.';
    setText(card, 'maxBidNote', snapshot.inheritedUnconfirmed ? `[가정 시뮬레이션 · ${inheritedAssumptionText(snapshot)}] ${maxBidNoteText}` : maxBidNoteText);
    setText(card, 'confirmationWarning', snapshot.inheritedUnconfirmed
      ? (snapshot.inheritedTotal > 0
        ? `⚠ 미확인 항목이 있어 ${inheritedAssumptionText(snapshot)}한 가정 시뮬레이션입니다. 이 계산은 확정 입찰가가 아니며 추천 등급(우수·진입 가능)을 표시하지 않습니다. Step 2에서 공식 서류·임차인·특수권리를 확인한 뒤 다시 분석해야 합니다.`
        : '⚠ 미확인 항목이 있어 인수금액을 0원으로 가정한 가정 시뮬레이션입니다. 이 계산은 확정 입찰가가 아니며 추천 등급을 표시하지 않습니다. Step 2에서 공식 서류·임차인·특수권리를 확인한 뒤 다시 분석해야 합니다.')
      : '');
    setText(card, 'maxBidBreakEvenBid', snapshot.breakEvenBid != null ? won(snapshot.breakEvenBid) : '-');
    setText(card, 'maxBidBreakEvenSalePrice', snapshot.breakEvenSalePriceSolved ? won(snapshot.breakEvenSalePriceSolved) : '-');

    const notesEl = card.querySelector('.v2-bid-tax-notes');
    if (notesEl) {
      const notesHtml = (snapshot.taxAssumptionNotes || []).map((note) => `<li>${esc(note)}</li>`).join('');
      if (notesEl.dataset.notesHtml !== notesHtml) {
        notesEl.dataset.notesHtml = notesHtml;
        notesEl.innerHTML = notesHtml;
      }
    }

    const tradeButton = card.querySelector('[data-bid-suggest="trade"]');
    if (tradeButton) {
      if (snapshot.tradeSuggestion?.available) {
        tradeButton.disabled = false;
        const t = snapshot.tradeSuggestion;
        tradeButton.textContent = t.similar
          ? `유사 거래 ${t.count}건 중앙값 ${won(t.avgWon)} 반영`
          : `실거래 ${t.label} 평균 ${won(t.avgWon)} 반영`;
      } else {
        tradeButton.disabled = true;
        tradeButton.textContent = '동일 단지·건물 실거래 후보 없음';
      }
    }

    const errorBox = card.querySelector('.v2-bid-error');
    if (errorBox) {
      const errors = snapshot.validationErrors || [];
      errorBox.hidden = !errors.length;
      const errorText = errors.length ? `입력 오류 — ${errors.map((e) => e.message).join(' / ')}` : '';
      if (errorBox.textContent !== errorText) errorBox.textContent = errorText;
    }
    if (snapshot.calculationBlocked) {
      ['requiredCash', 'deposit', 'burden', 'totalAcquisitionCost', 'afterTaxProfit', 'totalCost', 'totalTax', 'incomeTax', 'localIncomeTax', 'holdingInterest', 'monthlyInterest', 'breakEvenSalePrice', 'breakEvenSalePriceSolved', 'maxBidAmount', 'maxBidResultProfit', 'maxBidResultRoi', 'monthlyRentNet', 'annualRentNet', 'rentNetInvestment', 'rentYield', 'rentExcessDeposit', 'acquisitionTax', 'preTaxProfit', 'gainBeforeDeduction', 'deductibleCost', 'taxableBase', 'suggestedLoan', 'loanAmount'].forEach((k) => setText(card, k, '-'));
      setText(card, 'roi', '계산 중단');
      setText(card, 'roiHighlight', '계산 중단');
      setText(card, 'maxBidLabel', '최대 응찰가(입력 오류)');
      setText(card, 'maxBidCriterion', '계산 중단');
      setText(card, 'message', snapshot.message);
      setText(card, 'equityConflictWarning', `입력 오류 — ${(snapshot.validationErrors || []).map((e) => e.message).join(' / ')}`);
    }
    document.dispatchEvent(new CustomEvent('auction:bid-plan-change', {
      detail: { caseKey: caseKey(report), snapshot },
    }));
    return snapshot;
  }

  function renderCard(card, report) {
    const yearHint = parseCaseYearHint(report?.case || report?.caseNo || report?.basic?.['사건번호'] || '');
    card.innerHTML = `
      <span class="v2-badge">입찰가 산정</span>
      <h3>입찰가·필요 현금 계산</h3>
      <div class="v2-bid-error" data-bid-plan="inputErrors" role="alert" hidden></div>
      <div class="v2-year-hint ${esc(yearHint.tone)}" data-year-hint="bid-plan">
        <strong>${esc(yearHint.badge)}</strong>
        <span>${esc(yearHint.text)}</span>
        <small>사건번호 연도는 감정 시점을 짐작하는 참고 지표입니다.</small>
      </div>
      <div class="v2-roi-highlight" data-bid-roi-highlight>
        <div class="v2-roi-highlight-head">
          <span>투자대비 예상수익률</span>
          <small data-bid-plan="roiBasis">목표·예상 매도가 미입력</small>
        </div>
        <strong data-bid-plan="roiHighlight">시세 입력 필요</strong>
        <span class="v2-profit-grade none" data-bid-plan="roiProfitGrade" title="예상 매도가를 입력하면 수익 등급을 표시합니다.">-</span>
        <p data-bid-plan="roiHighlightNote">목표 매도가·예상 매도가를 입력하거나 실거래가를 조회하면 세후 기준 수익률을 계산합니다.</p>
      </div>
      <p class="v2-note">입찰가, 대출, 보유비용, 매도비용을 넣어 필요 현금과 세후수익을 참고 계산합니다. 목표 매도가와 목표 수익을 넣으면 최대 응찰가를 역산합니다.</p>
      <p class="v2-note v2-bid-conflict-warning" data-bid-plan="equityConflictWarning" style="color:#b42318;font-weight:850;"></p>
      <p class="v2-note v2-bid-confirm-warning" data-bid-plan="confirmationWarning" style="color:#9a6700;font-weight:800;"></p>
      <div class="v2-form-block v2-bid-entry-block">
        <h4>입찰가</h4>
        <div class="v2-input-grid">
          ${inputHtml('plannedBid', '입찰 예정가', '예: 520,000,000')}
          ${inputHtml('expectedSalePrice', '예상 매도가', '예: 650,000,000')}
        </div>
        <h4 style="margin-top:14px;">과세 방식 · 건물분 부가가치세</h4>
        <input type="hidden" data-bid-plan-field="traderMode" value="individual">
        <div class="v2-mode-toggle" role="group" aria-label="과세 방식 선택">
          <button type="button" class="v2-mode-btn" data-bid-mode="individual" aria-pressed="true">개인 양도세</button>
          <button type="button" class="v2-mode-btn" data-bid-mode="dealer" aria-pressed="false">매매사업자(단타)</button>
        </div>
        <p class="v2-note" data-bid-plan="taxModeNote">개인 양도세 모드: 주택 단기 1년 미만 70% · 1~2년 60%, 비주택 1년 미만 50% · 1~2년 40%, 2년 이상 누진세율(6~45%+누진공제) + 지방소득세, 양도소득 기본공제 연 250만 원을 적용합니다(소득세법 제104조).</p>
        <div class="v2-input-grid">
          ${inputHtml('exclusiveArea', '전용면적(㎡)', '예: 49.5 (85㎡ 초과 시 건물분 부가세·농특세)')}
          ${inputHtml('buildingRatio', '건물 비율(%) — 매매사업자 85㎡ 초과 부가세용', '기본 40')}
          ${selectHtml('dealerTaxMode', '소득세법 제64조 특례(매매사업자)', [['general', '일반 종합소득세만(특례 미적용)'], ['art64', '제64조 특례 대상 — 비교과세']])}
          ${selectHtml('otherIncomeType', '기타소득 입력 구분', [['taxBase', '과세표준 직접 입력'], ['salary', '연봉(근로소득) 입력']])}
          ${inputHtml('otherIncome', '기타소득 또는 연봉(원) — 매매사업자 합산', '예: 50,000,000 (매매사업자 모드에서만)')}
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>적용 과세 방식</span><strong data-bid-plan="traderModeLabel">개인 양도세</strong></div>
          <div class="v2-info-box"><span>건물분 부가가치세(추정)</span><strong data-bid-plan="buildingVat">0원</strong><small data-bid-plan="buildingVatNote">-</small></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>합산 과세표준(기타소득+양도차익)</span><strong data-bid-plan="combinedTaxableBase">-</strong></div>
          <div class="v2-info-box"><span>합산 종합소득세</span><strong data-bid-plan="combinedIncomeTax">-</strong></div>
          <div class="v2-info-box"><span>기타소득 단독세액</span><strong data-bid-plan="otherIncomeTax">-</strong></div>
          <div class="v2-info-box"><span>세금 증분(합산−단독)</span><strong data-bid-plan="incomeTaxIncrement">-</strong><small data-bid-plan="otherIncomeNote">매매사업자 모드에서만 적용</small></div>
        </div>
        <h4 style="margin-top:14px;">목표 기반 최대 응찰가 역산</h4>
        <p class="v2-note">목표 매도가(비우면 예상 매도가·유사 거래 중앙값·동일 단지 실거래 평균 사용)와 목표 세후 수익률(또는 최소 세후 순수익 금액)을 넣으면, 취득세·등기·수리·명도·이자·인수금·양도세를 모두 반영한 최대 응찰가(참고값)를 이진탐색으로 계산합니다.</p>
        <div class="v2-input-grid">
          ${inputHtml('targetSalePrice', '목표 매도가', '비우면 예상 매도가 사용')}
          ${inputHtml('targetRoi', '목표 세후 수익률(%)', '예: 20')}
          ${inputHtml('targetProfit', '또는 최소 세후 순수익(원)', '비우면 수익률 기준')}
        </div>
        <div class="v2-cta-row v2-bid-preset-row">
          ${ROI_PRESETS.map((preset) => `<button type="button" class="v2-secondary-btn" data-bid-roi-preset="${esc(preset.value)}" aria-pressed="false">${esc(preset.label)}</button>`).join('')}
        </div>
        <div class="v2-cta-row v2-bid-target-actions">
          <button type="button" class="v2-secondary-btn" data-bid-suggest="trade" disabled>동일 단지·건물 실거래 후보 없음</button>
        </div>
        <div class="v2-grid four v2-bid-target-results">
          <div class="v2-info-box"><span data-bid-plan="maxBidLabel">최대 응찰가(진입 가능)</span><strong data-bid-plan="maxBidAmount">-</strong></div>
          <div class="v2-info-box"><span>목표 기준</span><strong data-bid-plan="maxBidCriterion">-</strong></div>
          <div class="v2-info-box"><span>목표 매도가 기준</span><strong data-bid-plan="maxBidSource">-</strong></div>
          <div class="v2-info-box"><span>최대 응찰가 기준 세후수익</span><strong data-bid-plan="maxBidResultProfit">-</strong><small data-bid-plan="maxBidResultRoi">-</small></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>손익분기 응찰가</span><strong data-bid-plan="maxBidBreakEvenBid">-</strong></div>
          <div class="v2-info-box"><span>손익분기 매도가(세금 반영)</span><strong data-bid-plan="maxBidBreakEvenSalePrice">-</strong></div>
        </div>
        <ul class="v2-list"><li data-bid-plan="maxBidNote">목표 매도가(또는 예상 매도가)를 입력하면 최대 응찰가를 역산합니다.</li></ul>
      </div>
      <div class="v2-form-block v2-bid-summary-block">
        <h4>핵심 계산 결과</h4>
        <p class="v2-note" data-bid-plan="profitSaleBasis">-</p>
        <p class="v2-note" data-bid-plan="holdingInterestNoteSummary">보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)</p>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>필요 현금</span><strong data-bid-plan="requiredCash">0원</strong></div>
          <div class="v2-info-box"><span>입찰보증금</span><strong data-bid-plan="deposit">0원</strong><small data-bid-plan="depositNote">최저매각가격 기준 · 10%</small></div>
          <div class="v2-info-box"><span>대출 반영액</span><strong data-bid-plan="loanAmount">0원</strong><small data-bid-plan="loanSource">-</small></div>
          <div class="v2-info-box"><span>세후수익</span><strong data-bid-plan="afterTaxProfit">-</strong><small><span class="v2-profit-grade none" data-bid-plan="profitGrade" title="예상 매도가를 입력하면 수익 등급을 표시합니다.">-</span></small></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>입찰가+인수 포함 부담</span><strong data-bid-plan="burden">0원</strong></div>
          <div class="v2-info-box"><span>총 취득비용</span><strong data-bid-plan="totalAcquisitionCost">0원</strong></div>
          <div class="v2-info-box"><span>월 이자</span><strong data-bid-plan="monthlyInterest">0원</strong></div>
          <div class="v2-info-box"><span>수익률</span><strong data-bid-plan="roi">-</strong></div>
        </div>
      </div>
      <div class="v2-form-block v2-bid-simulator-block">
        <h4>입찰가 5구간 시뮬레이터</h4>
        <p class="v2-note">최저매각가부터 최대 응찰가(없으면 감정가 상한)까지 5구간으로 나눠 감정가 대비 낙찰가율·총 투자금·예상 세후 순수익·수익률을 비교합니다. 현재 과세 방식(매매사업자·건물분 부가세 포함)이 그대로 반영됩니다.</p>
        <div id="v2BidSimulatorTable" data-bid-plan="bidSimulatorTable"></div>
      </div>
      <details class="v2-form-block v2-bid-advanced-inputs">
        <summary class="v2-bid-toggle">상세 비용·대출·세금 입력</summary>
        <p class="v2-note">기본값으로 먼저 계산하고, 실제 비용이나 대출 조건이 있으면 이 영역에서 조정하세요.</p>
        <h4>취득·보유 비용</h4>
        <div class="v2-cta-row v2-bid-preset-row">
          <button type="button" class="v2-secondary-btn v2-bid-cost-preset-btn" data-bid-cost-preset>기본 비용 채우기</button>
        </div>
        <p class="v2-note" id="v2BidCostPresetNote">인지대 15만 · 채권할인 30만 · 법무사 50만 · 수리비 200만 · 이사비 전용평수×10만 — 비어 있는 항목만 채우고 직접 입력한 값은 유지합니다.</p>
        <div class="v2-input-grid">
          ${selectHtml('propertyKind', '물건종별(취득세율 자동 제안)', [['auto', '자동(물건종별 추정)'], ['housing', '주택'], ['non_housing', '토지·상가·비주거']])}
          ${selectHtml('housingCount', '주택 수(취득세 조건)', [['', '미선택(가정값)'], ['1', '1주택'], ['2', '2주택'], ['3', '3주택'], ['4plus', '4주택 이상'], ['corp', '법인']])}
          ${selectHtml('regulatedArea', '조정지역 여부(취득세 조건)', [['', '미선택'], ['yes', '조정지역'], ['no', '비조정지역']])}
          ${inputHtml('acquisitionTaxRate', '취득세율+지방세율(%)', '비우면 물건종별 자동 제안')}
          ${inputHtml('registryCost', '기타 등기비용(인지대·채권할인 등)', '예: 1,000,000')}
          ${inputHtml('legalFee', '법무비', '예: 800,000')}
          ${inputHtml('unpaidManagementFee', '미납관리비', '예: 2,000,000')}
          ${inputHtml('repairCost', '수리비', '예: 20,000,000')}
          ${inputHtml('evictionCost', '명도비(이사비)', '예: 5,000,000')}
        </div>
        <div class="v2-grid compact" style="margin-top:10px;">
          <div class="v2-info"><div class="k">물건종별 판정</div><div class="v" data-bid-plan="propertyKindSource">-</div></div>
          <div class="v2-info"><div class="k">적용 취득세율</div><div class="v"><span data-bid-plan="acquisitionTaxRateApplied">-</span> · <span data-bid-plan="acquisitionTaxRateSource">-</span></div></div>
        </div>
        <div class="v2-grid compact" style="margin-top:10px;">
          <div class="v2-info"><div class="k">농어촌특별세(주택 85㎡ 초과 0.2%)</div><div class="v"><span data-bid-plan="ruralTax">0원</span> · <span data-bid-plan="ruralTaxNote">-</span></div></div>
        </div>
        <p class="v2-note" data-bid-plan="acquisitionTaxNote">-</p>
        <p class="v2-note" data-bid-plan="acquisitionConditionWarning">-</p>
        <h4 style="margin-top:14px;">대출·이자</h4>
        <div class="v2-input-grid">
          ${inputHtml('loanAmount', '대출금액', '비우면 참고 한도 반영')}
          ${inputHtml('appraisalLoanRate', '감정가 기준 대출률(%)', '예: 60')}
          ${inputHtml('bidLoanRate', '낙찰가 기준 대출률(%)', '예: 80')}
          ${inputHtml('roomDeduction', '방공제 금액', '예: 55,000,000')}
          ${inputHtml('annualInterestRate', '연 이자율(%)', '예: 5')}
          ${inputHtml('holdingMonths', '보유기간(개월)', '예: 6')}
          ${inputHtml('prepaymentPenaltyRate', '중도상환수수료율(%)', '예: 1')}
        </div>
        <div class="v2-grid compact" style="margin-top:10px;">
          <div class="v2-info"><div class="k">방공제 자동 제안(지역 최우선변제금)</div><div class="v" data-bid-plan="roomDeductionSuggestion">-</div><small data-bid-plan="roomDeductionSuggestionNote">-</small></div>
        </div>
        <div class="v2-cta-row">
          <button type="button" class="v2-secondary-btn" data-bid-suggest="room-deduction">방공제 자동 반영</button>
        </div>
        <p class="v2-note" data-bid-plan="roomDeductionWarn">법원 소액임차인 최우선변제금 기준 제안값이며 직접 수정할 수 있습니다.</p>
        <h4 style="margin-top:14px;">매도·세금</h4>
        <div class="v2-input-grid">
          ${inputHtml('sellBrokerageFee', '매도 중개수수료', '비우면 매도가 기준 자동')}
          ${inputHtml('incomeTaxRate', '양도세/소득세율(%)', '비우면 보유기간·과세표준 자동')}
          ${inputHtml('localIncomeTaxRate', '양도세 지방세율(%)', '예: 10')}
        </div>
        <p class="v2-note">양도세 자동 계산(소득세법 제104조): 주택은 보유 12개월 미만 70%, 12~24개월 미만 60%, 비주택(토지·상가 등)은 12개월 미만 50%, 12~24개월 미만 40%, 24개월 이상 누진세율(6~45%+누진공제) + 지방세 10% + 기본공제 250만 원. 양도세 취득가액에는 인수금액을 포함합니다. 물건종별이 미확인이면 비주택 기준으로 계산합니다.</p>
        <h4 style="margin-top:14px;">월세 셋팅</h4>
        <div class="v2-input-grid">
          ${inputHtml('rentDeposit', '보증금', '예: 20,000,000')}
          ${inputHtml('monthlyRent', '월세', '예: 800,000')}
        </div>
      </details>
      <details class="v2-form-block v2-bid-detail-panel">
        <summary class="v2-bid-toggle">상세 계산값 보기</summary>
        <div class="v2-grid four v2-bid-detail-kpis">
        <div class="v2-info-box"><span>보유기간 이자</span><strong data-bid-plan="holdingInterest">0원</strong></div>
        <div class="v2-info-box"><span>보유이자 처리</span><strong style="font-size:12px;line-height:1.45">세법상 필요경비 불산입(현금 지출에만 반영)</strong></div>
        <div class="v2-info-box"><span>최저가 / 감정가 대비</span><strong><span data-bid-plan="minRate">-</span> / <span data-bid-plan="appraisedRate">-</span></strong></div>
        <div class="v2-info-box"><span>과세표준 참고</span><strong data-bid-plan="taxableBase">0원</strong></div>
        <div class="v2-info-box"><span>세금 참고액</span><strong data-bid-plan="totalTax">0원</strong></div>
      </div>
      <p class="v2-note" data-bid-plan="holdingInterestNote">보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)</p>
      <div class="v2-grid four">
        <div class="v2-info-box"><span>세전수익(양도차익)</span><strong data-bid-plan="preTaxProfit">-</strong></div>
        <div class="v2-info-box"><span>양도세 필요경비(공제 가능)</span><strong data-bid-plan="deductibleCost">0원</strong></div>
        <div class="v2-info-box"><span>손익분기 매도가</span><strong data-bid-plan="breakEvenSalePrice">-</strong></div>
        <div class="v2-info-box"><span>월평균 보유비용</span><strong data-bid-plan="holdingMonthlyCost">0원</strong></div>
      </div>
      <div class="v2-bid-calculation-detail">
        <h4>계산 상세</h4>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>취득세+지방세</span><strong data-bid-plan="acquisitionTax">0원</strong></div>
          <div class="v2-info-box"><span>기타 등기비용</span><strong data-bid-plan="registryCost">0원</strong></div>
          <div class="v2-info-box"><span>법무비</span><strong data-bid-plan="legalFee">0원</strong></div>
          <div class="v2-info-box"><span>미납관리비</span><strong data-bid-plan="unpaidManagementFee">0원</strong></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>수리비</span><strong data-bid-plan="repairCost">0원</strong></div>
          <div class="v2-info-box"><span>명도비</span><strong data-bid-plan="evictionCost">0원</strong></div>
          <div class="v2-info-box"><span>중도상환수수료</span><strong data-bid-plan="prepaymentPenalty">0원</strong></div>
          <div class="v2-info-box"><span>매도 중개수수료</span><strong data-bid-plan="sellBrokerageFee">0원</strong></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>중개수수료 산정</span><strong data-bid-plan="sellBrokerageFeeSource">-</strong></div>
          <div class="v2-info-box"><span>소득세율</span><strong data-bid-plan="incomeTaxRate">-</strong></div>
          <div class="v2-info-box"><span>누진공제</span><strong data-bid-plan="incomeTaxDeduction">0원</strong></div>
          <div class="v2-info-box"><span>세율 구간</span><strong data-bid-plan="incomeTaxBracket">-</strong></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>양도세 취득가액(낙찰가+인수)</span><strong data-bid-plan="capitalGainAcquisitionPrice">0원</strong></div>
          <div class="v2-info-box"><span>양도차익(비용 차감 전)</span><strong data-bid-plan="gainBeforeDeduction">-</strong></div>
          <div class="v2-info-box"><span>기본공제</span><strong data-bid-plan="basicDeduction">0원</strong></div>
          <div class="v2-info-box"><span>보유기간 세율 구간</span><strong data-bid-plan="holdingRuleLabel">-</strong></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>감정가 기준 대출</span><strong data-bid-plan="appraisalLoanCap">0원</strong></div>
          <div class="v2-info-box"><span>낙찰가 기준 대출</span><strong data-bid-plan="bidLoanCap">0원</strong></div>
          <div class="v2-info-box"><span>방공제 금액</span><strong data-bid-plan="roomDeduction">0원</strong></div>
          <div class="v2-info-box"><span>참고 대출한도</span><strong data-bid-plan="suggestedLoan">0원</strong></div>
        </div>
        <div class="v2-grid four">
          <div class="v2-info-box"><span>양도세/소득세</span><strong data-bid-plan="incomeTax">0원</strong></div>
          <div class="v2-info-box"><span>양도세 지방세</span><strong data-bid-plan="localIncomeTax">0원</strong></div>
          <div class="v2-info-box"><span>총 비용(세금 포함)</span><strong data-bid-plan="totalCost">0원</strong></div>
        </div>
        <div class="v2-bid-rent-block">
          <h4>월세 셋팅 참고</h4>
          <div class="v2-grid four">
            <div class="v2-info-box"><span>월 순수익(현금흐름)</span><strong data-bid-plan="monthlyRentNet">-</strong></div>
            <div class="v2-info-box"><span>연 순수익(현금흐름)</span><strong data-bid-plan="annualRentNet">-</strong></div>
            <div class="v2-info-box"><span>순 투자금</span><strong data-bid-plan="rentNetInvestment">-</strong></div>
            <div class="v2-info-box"><span>월세 수익률</span><strong data-bid-plan="rentYield">-</strong></div>
          </div>
          <div class="v2-grid four" style="margin-top:8px;">
            <div class="v2-info-box"><span>초과보증금</span><strong data-bid-plan="rentExcessDeposit">0원</strong></div>
          </div>
          <p class="v2-note" data-bid-plan="rentYieldReason">-</p>
        </div>
      </div>
      </details>
      <ul class="v2-list">
        <li data-bid-plan="message">입찰가와 예상 매도가를 입력하면 필요 현금과 세후수익을 계산합니다.</li>
        <li>대출 가능 여부는 LTV, DSR, 지역 규제, 신용, 소득, 주택 수에 따라 달라집니다. 금융기관 확인이 필요합니다.</li>
        <li>취득세율은 물건종별·가격구간으로 자동 제안하며 상세 입력에서 직접 바꿀 수 있습니다. 주택 전용 85㎡ 초과 시 농어촌특별세 0.2%를 자동 반영합니다.</li>
        <li>입찰보증금은 입찰가와 무관하게 최저매각가격 × 입찰보증금률로 계산합니다(최저매각가격이 없을 때만 입찰가 기준 폴백).</li>
        <li>수익 등급: 우수(3,000만원 초과) · 양호(1,500~2,999만원) · 애매(1,500만원 미만) · 적자(0원 이하).</li>
        <li>매도 중개수수료와 양도세는 비워두면 참고 계산기 기준으로 자동 산정합니다(보유기간 단기세율·기본공제 250만 원 가정 포함).</li>
        <li>세금 계산은 참고용입니다. 실제 양도세·소득세·지방세는 세무 전문가 확인이 필요합니다.</li>
        <li>권리관계와 명도 가능성은 원본 서류와 현장 확인이 필요합니다.</li>
        <li>총 비용은 입찰가, 인수금액, 취득·보유·매도비용, 세금 참고액을 합산한 값입니다.</li>
      </ul>
      <details class="v2-form-block">
        <summary class="v2-bid-toggle">세금 계산 가정 보기</summary>
        <ul class="v2-list v2-bid-tax-notes" data-bid-plan="taxAssumptionNotes"></ul>
      </details>
    `;

    const plan = loadPlan(report);
    setInputValues(card, plan);
    card.querySelectorAll('[data-bid-plan-field]').forEach((input) => {
      input.addEventListener('input', () => updateCalculated(card, report));
      if (input.tagName === 'SELECT') {
        input.addEventListener('change', () => updateCalculated(card, report));
      }
    });
    card.addEventListener('click', (event) => {
      const modeBtn = event.target.closest?.('[data-bid-mode]');
      if (modeBtn) {
        const hidden = card.querySelector('[data-bid-plan-field="traderMode"]');
        if (hidden) hidden.value = modeBtn.dataset.bidMode === 'dealer' ? 'dealer' : 'individual';
        updateCalculated(card, report);
        return;
      }
      const simRow = event.target.closest?.('[data-sim-bid]');
      if (simRow) {
        const bidValue = clean(simRow.dataset.simBid);
        const plannedInput = card.querySelector('#v2PlannedBidInput') || card.querySelector('[data-bid-plan-field="plannedBid"]');
        if (plannedInput && bidValue) {
          plannedInput.value = bidValue;
          updateCalculated(card, report);
        }
        return;
      }
      const roiPreset = event.target.closest?.('[data-bid-roi-preset]');
      if (roiPreset) {
        const roiInput = card.querySelector('#v2BidPlan_targetRoi');
        const profitInput = card.querySelector('#v2BidPlan_targetProfit');
        if (roiInput) roiInput.value = clean(roiPreset.dataset.bidRoiPreset);
        if (profitInput) profitInput.value = '';
        updateCalculated(card, report);
        return;
      }
      const costPreset = event.target.closest?.('[data-bid-cost-preset]');
      if (costPreset) {
        const currentPlan = readPlanFromCard(card, loadPlan(report));
        const result = applyCostPreset(currentPlan);
        result.applied.forEach((entry) => {
          const input = card.querySelector(`[data-bid-plan-field="${entry.key}"]`);
          if (input) input.value = String(entry.value);
        });
        updateCalculated(card, report);
        const noteEl = card.querySelector('#v2BidCostPresetNote');
        if (noteEl) {
          const appliedText = result.applied.length
            ? `채웠습니다: ${result.applied.map((entry) => `${entry.label} ${won(entry.value)}`).join(' · ')}`
            : '채울 빈 비용 항목이 없습니다.';
          const skippedText = result.skipped.length
            ? ` 유지: ${result.skipped.map((entry) => `${entry.label}(${entry.reason}${entry.current ? ` ${won(entry.current)}` : ''})`).join(' · ')}`
            : '';
          const areaNote = result.pyeong > 0 ? ` (전용 ${result.pyeong}평)` : ' (전용면적 미입력 — 이사비는 건너뜀)';
          noteEl.textContent = `${appliedText}${skippedText}${areaNote}`;
        }
        return;
      }
      const roomSuggest = event.target.closest?.('[data-bid-suggest="room-deduction"]');
      if (roomSuggest) {
        const suggestion = roomDeductionSuggestion(report);
        const roomInput = card.querySelector('#v2BidPlan_roomDeduction');
        if (roomInput && suggestion.amount > 0) {
          roomInput.value = String(suggestion.amount);
          updateCalculated(card, report);
        }
        return;
      }
      const suggest = event.target.closest?.('[data-bid-suggest="trade"]');
      if (!suggest || suggest.disabled) return;
      const trade = readTradeSuggestion();
      if (!trade?.avgWon) return;
      const targetInput = card.querySelector('#v2BidPlan_targetSalePrice');
      if (targetInput) targetInput.value = String(trade.avgWon);
      updateCalculated(card, report);
    });
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const simRow = event.target.closest?.('[data-sim-bid]');
      if (!simRow) return;
      event.preventDefault();
      const plannedInput = card.querySelector('#v2PlannedBidInput') || card.querySelector('[data-bid-plan-field="plannedBid"]');
      if (plannedInput) {
        plannedInput.value = clean(simRow.dataset.simBid);
        updateCalculated(card, report);
      }
    });
  }

  function currentSnapshot(report = state()?.report) {
    if (!report) return null;
    const card = document.getElementById('v2BidPlanCard');
    const plan = card ? readPlanFromCard(card, loadPlan(report)) : loadPlan(report);
    return computePlan(plan, report);
  }

  function upsertBidPlanCard() {
    const report = state()?.report;
    const checklist = document.getElementById('v2PreBidChecklistCard');
    const copy = document.getElementById('v2CopySummaryCard');
    const funding = document.getElementById('v2FundingReviewCard');
    const bidRange = document.getElementById('v2BidRangeCard');
    const summary = document.getElementById('v2BiddingSummaryCard');
    const anchor = checklist || funding || bidRange || summary || copy;

    if (!report || !anchor) {
      document.getElementById('v2BidPlanCard')?.remove();
      return;
    }

    const key = caseKey(report);
    let card = document.getElementById('v2BidPlanCard');
    const needsRender = !card || card.dataset.caseKey !== key;

    if (!card) {
      card = document.createElement('section');
      card.id = 'v2BidPlanCard';
      anchor.parentNode.insertBefore(card, anchor.nextSibling);
    }
    if (card.className !== 'v2-result-card v2-bid-plan-card') card.className = 'v2-result-card v2-bid-plan-card';
    if (card.dataset.workflowStep !== 'bid') card.dataset.workflowStep = 'bid';

    if (!card.dataset.resultOrderIndex && card.previousElementSibling !== anchor) {
      anchor.parentNode.insertBefore(card, anchor.nextSibling);
    }

    if (needsRender) {
      card.dataset.caseKey = key;
      renderCard(card, report);
    }

    updateCalculated(card, report);
  }

  window.__auctionBidPlan = {
    STORAGE_PREFIX,
    FIELD_DEFAULTS,
    BASIC_DEDUCTION_CAP,
    BUILDING_VAT_THRESHOLD_AREA,
    BUILDING_VAT_RATE,
    RURAL_TAX_THRESHOLD_AREA,
    RURAL_TAX_RATE,
    PROFIT_GRADE_THRESHOLDS,
    ROI_PRESETS,
    COST_PRESET,
    LATEST_SMALL_TENANT_PRIORITY,
    storageKey,
    loadPlan,
    savePlan,
    parseInputNumber,
    validatePlanInputs,
    salaryTaxableBase,
    brokerageRateForSale,
    taxBracketForBase,
    holdingTaxRule,
    detectPropertyKind,
    acquisitionTaxSuggestion,
    parseCaseYearHint,
    computeBuildingVat,
    profitGradeFor,
    roomDeductionSuggestion,
    movingCostForArea,
    applyCostPreset,
    readTradeSuggestion,
    buildBidSimulator,
    computeCoreSnapshot,
    computePlan,
    currentSnapshot,
    recomputeAllocationAtBid,
    inheritedAssumptionText,
    roiHighlightOf,
  };

  setInterval(upsertBidPlanCard, 700);
})();
