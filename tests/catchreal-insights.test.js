const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const activity = require(path.join(ROOT, 'src', 'molitActivity.js'));
const analyzer = require(path.join(ROOT, 'src', 'analyzer.js'));
const fixture = require(path.join(__dirname, 'fixtures', 'mock-molit-activity.js'));

// ── 1. 실거래 수요 분석 확장: 해제거래 제외 · 건축연식 5구간 · 법정동 분해 ─────────

// 해제거래(cdealType=O 또는 cdealDay 존재) 제외
const canceledSample = [
  { tradeType: 'rh', dealAmount: '8000', area: '40', buildYear: '2016', floor: '2', umdNm: '가동', dealingGbn: '중개거래', cdealType: 'O', cdealDay: '' },
  { tradeType: 'rh', dealAmount: '8100', area: '41', buildYear: '2016', floor: '2', umdNm: '가동', dealingGbn: '중개거래', cdealType: '', cdealDay: '2026.05.01' },
  { tradeType: 'rh', dealAmount: '8200', area: '42', buildYear: '2016', floor: '3', umdNm: '가동', dealingGbn: '직거래', cdealType: '', cdealDay: '' },
  { tradeType: 'rh', dealAmount: '8300', area: '43', buildYear: '2016', floor: '3', umdNm: '나동', dealingGbn: '중개거래', cdealType: ' ', cdealDay: '' },
];
const canceledSummary = activity.summarizeActivity(canceledSample, { months: 12, currentYear: 2026 });
assert.strictEqual(canceledSummary.totalRaw, 4, '원거래에는 해제거래도 포함');
assert.strictEqual(canceledSummary.canceledCount, 2, '해제거래 2건(cdealType=O, cdealDay 존재)');
assert.strictEqual(canceledSummary.validCount, 2, '해제거래는 표본에서 제외');
assert.strictEqual(canceledSummary.excludedCount, 2);
assert.strictEqual(canceledSummary.outlierExcludedCount, 0);
assert(activity.isCanceledDeal({ cdealType: 'O' }));
assert(activity.isCanceledDeal({ cdealDay: '24.05.01' }));
assert(!activity.isCanceledDeal({ cdealType: '', cdealDay: '' }));

// 건축연식 5구간(현재 연도 기준 동적)
const ageTrades = [
  { dealAmount: '10000', area: '50', buildYear: '2024', floor: '3' }, // age 2
  { dealAmount: '10100', area: '50', buildYear: '2019', floor: '3' }, // age 7
  { dealAmount: '10200', area: '50', buildYear: '2012', floor: '3' }, // age 14
  { dealAmount: '10300', area: '50', buildYear: '2001', floor: '3' }, // age 25
  { dealAmount: '10400', area: '50', buildYear: '1990', floor: '3' }, // age 36
  { dealAmount: '10500', area: '50', buildYear: '', floor: '3' }, // 연식 미상
];
const ageSummary = activity.summarizeActivity(ageTrades, { months: 12, currentYear: 2026 });
assert.strictEqual(ageSummary.referenceYear, 2026);
assert.strictEqual(ageSummary.ageBins.length, 5, '건축연식 5구간');
assert.deepStrictEqual(ageSummary.ageBins.map((b) => b.label), ['5년 이내', '5~10년', '10~20년', '20~30년', '30년 이상']);
assert.deepStrictEqual(ageSummary.ageBins.map((b) => b.count), [1, 1, 1, 1, 1], '연식 구간별 1건씩');
assert.strictEqual(ageSummary.ageKnownCount, 5);
assert.strictEqual(ageSummary.ageUnknownCount, 1, '건축년도 미입력은 연식 미상으로 별도 집계');
assert.strictEqual(ageSummary.ageMode.share, 20, '5구간이 모두 1건이면 최빈 구간 비중 20%');
// 같은 데이터도 기준 연도가 바뀌면 연식 구간이 달라진다
const ageSummary2030 = activity.summarizeActivity(ageTrades, { months: 12, currentYear: 2030 });
assert.deepStrictEqual(ageSummary2030.ageBins.map((b) => b.count), [0, 1, 2, 1, 1], '2030년 기준 age: 6, 11, 18, 29, 40 → 구간 이동');
assert.strictEqual(activity.ageBinKey(5), 'age_le5', '5년 이내는 경계 포함');
assert.strictEqual(activity.ageBinKey(6), 'age_5_10');
assert.strictEqual(activity.ageBinKey(30), 'age_20_30');
assert.strictEqual(activity.ageBinKey(31), 'age_gt30');

// 법정동 분해·필터
const rhTrades = fixture.generateTrades().filter((t) => t.tradeType === 'rh');
const allRh = activity.summarizeByType(rhTrades, { months: 12, currentYear: 2026 }).rh;
const dongA = activity.summarizeByType(rhTrades, { months: 12, currentYear: 2026, umdNm: '모의동A' }).rh;
const dongC = activity.summarizeByType(rhTrades, { months: 12, currentYear: 2026, umdNm: '모의동C' }).rh;
assert(dongA.validCount > 0 && dongA.validCount < allRh.validCount, '법정동 필터는 해당 동만 집계');
assert(dongC.validCount > 0 && dongC.validCount < allRh.validCount);
assert.strictEqual(activity.filterByUmd(rhTrades, '모의동B').every((t) => t.umdNm === '모의동B'), true);
assert.strictEqual(activity.filterByUmd(rhTrades, '').length, rhTrades.length, '빈 필터는 전체');
const umdList = activity.summarizeUmdList(fixture.generateTrades(), { months: 12, currentYear: 2026 });
assert.strictEqual(umdList.length, 3, '모의 법정동 3개');
assert.deepStrictEqual(umdList.map((r) => r.umdNm).sort(), ['모의동A', '모의동B', '모의동C']);
assert(umdList.every((r) => r.count > 0 && r.medianPriceWon > 0));
assert(umdList[0].count >= umdList[1].count, '건수 내림차순');
assert(allRh.umdBreakdown.length === 3, '요약에도 법정동 분해를 담는다');
assert(allRh.umdBreakdown.reduce((sum, r) => sum + r.count, 0) === allRh.validCount, '분해 합 = 유효 표본');
assert(allRh.dealing.brokeredCount > 0 && allRh.dealing.directCount > 0, '중개/직거래 분리 집계');
assert.strictEqual(allRh.dealing.brokeredCount + allRh.dealing.directCount + allRh.dealing.unknownCount, allRh.validCount);

// ── 2. 유사 거래 기반 예상 매도가 제안 ────────────────────────────────────
const similarBase = [];
for (let i = 0; i < 10; i += 1) {
  similarBase.push({
    tradeType: 'rh',
    aptName: '모의빌라',
    dealAmount: String(6000 + i * 100),
    area: String(38 + (i % 3)),
    floor: String((i % 4) + 1),
    buildYear: '2016',
    umdNm: '모의동A',
    dealingGbn: '중개거래',
    cdealType: '',
    cdealDay: '',
  });
}
// 해제거래는 유사 거래에서도 제외
similarBase.push({ tradeType: 'rh', aptName: '모의빌라', dealAmount: '99999', area: '39', floor: '2', buildYear: '2016', umdNm: '모의동A', cdealType: 'O', cdealDay: '' });
const strictSimilar = activity.findSimilarTrades(similarBase, { area: 39, buildYear: 2016, floor: 2 }, { tradeType: 'rh' });
assert.strictEqual(strictSimilar.available, true);
assert.strictEqual(strictSimilar.level, 'strict');
assert.strictEqual(strictSimilar.relaxed, false);
assert.strictEqual(strictSimilar.sufficient, true);
assert(strictSimilar.count >= 3, '엄격 조건 3건 이상');
assert(!strictSimilar.samples.some((s) => s.priceWon === 999990000), '해제거래는 유사 매칭에서 제외');
assert(strictSimilar.medianWon > 0 && strictSimilar.avgWon > 0);
assert(strictSimilar.medianWon >= strictSimilar.minWon && strictSimilar.medianWon <= strictSimilar.maxWon);
assert(strictSimilar.appliedLabel.includes('면적 ±10%') && strictSimilar.appliedLabel.includes('건축연식 ±5년') && strictSimilar.appliedLabel.includes('층 ±1'));
assert(strictSimilar.note.includes('조건(면적 ±10% · 건축연식 ±5년 · 층 ±1)'));

// 값이 있는 항목만 적용 + 완화 안내
const onlyArea = activity.findSimilarTrades(similarBase, { area: 39 }, { tradeType: 'rh' });
assert.strictEqual(onlyArea.appliedFields.area, true);
assert.strictEqual(onlyArea.appliedFields.buildYear, false);
assert.strictEqual(onlyArea.appliedFields.floor, false);
assert(onlyArea.note.includes('건축년도·층 정보가 없어 해당 조건은 제외'), '미입력 항목 제외 안내');
assert(onlyArea.appliedLabel === '면적 ±10%');

// 엄격 조건 0건 → 완화 조건으로 찾고 완화 사실을 표기
const oldBuild = similarBase.filter((t) => Number(t.buildYear) === 2016);
const relaxed = activity.findSimilarTrades(oldBuild, { area: 39, buildYear: 1980, floor: 2 }, { tradeType: 'rh' });
assert.strictEqual(relaxed.available, true, '연식 조건을 완화해서라도 거래를 찾는다');
assert.strictEqual(relaxed.relaxed, true);
assert(relaxed.level === 'relaxed' || relaxed.level === 'areaOnly');
assert(relaxed.note.includes('완화 조건'), '완화 안내 포함');
assert(!relaxed.appliedLabel.includes('건축연식 ±5년'));

// 유형 필터
const mixedTypes = similarBase.concat(similarBase.map((t) => ({ ...t, tradeType: 'apt', dealAmount: String(Number(t.dealAmount) * 3) })));
const rhOnly = activity.findSimilarTrades(mixedTypes, { area: 39, buildYear: 2016, floor: 2 }, { tradeType: 'rh' });
const aptOnly = activity.findSimilarTrades(mixedTypes, { area: 39, buildYear: 2016, floor: 2 }, { tradeType: 'apt' });
assert.strictEqual(rhOnly.count, strictSimilar.count, '같은 유형(rh)만 매칭');
assert.strictEqual(aptOnly.count, strictSimilar.count);
assert(aptOnly.medianWon > rhOnly.medianWon, '아파트 가격대가 섞이지 않는다');

// 건축년도 추정(같은 건물명 실거래 최빈값)
assert.strictEqual(activity.inferBuildYearFromTrades(similarBase, '모의빌라', 'rh'), 2016);
assert.strictEqual(activity.inferBuildYearFromTrades(similarBase, '없는건물', 'rh'), 0);
const inferred = activity.findSimilarTrades(similarBase, { area: 39, buildYear: 2016, floor: 2 }, { tradeType: 'rh', inferredBuildYear: true });
assert.strictEqual(inferred.buildYearInferred, true);
assert(inferred.note.includes('건축연도는 같은 건물 실거래에서 2016년으로 추정'));

// 매칭할 항목이 없으면 안내
const noSubject = activity.findSimilarTrades(similarBase, {}, { tradeType: 'rh' });
assert.strictEqual(noSubject.available, false);
assert(noSubject.reason.includes('전용면적·건축년도·층'));

// ── 3. 클라이언트 입찰가 계산: 버그 수정 + 4기능 ────────────────────────────
const storage = new Map();
const session = new Map();
const bidSandbox = {
  window: { __auctionV2: { state: { report: null } } },
  document: { getElementById: () => null, dispatchEvent: () => {} },
  localStorage: {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  sessionStorage: {
    getItem: (key) => (session.has(key) ? session.get(key) : null),
    setItem: (key, value) => session.set(key, String(value)),
    removeItem: (key) => session.delete(key),
  },
  CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
  setInterval: () => 1,
  console,
};
vm.createContext(bidSandbox);
vm.runInContext(read('public/app-v2-bid-plan.js'), bidSandbox, { filename: 'app-v2-bid-plan.js' });
const bidApi = bidSandbox.window.__auctionBidPlan;

const report = {
  court: '서울중앙지방법원',
  caseNo: '2024타경110754',
  basic: { 감정평가액: '700,000,000원', 최저매각가격: '500,000,000원', 입찰보증금률: '10%', 물건종별: '아파트' },
  inherited: { total: 10_000_000 },
  bidRec: { upper: 560_000_000 },
  risk: { level: 'warn' },
  smallTenantCriteria: { region: 'seoul', tierLabel: '서울특별시', priorityLimit: 55_000_000, depositLimit: 165_000_000 },
};
const basePlan = {
  ...bidApi.FIELD_DEFAULTS,
  plannedBid: '520000000',
  expectedSalePrice: '650000000',
  acquisitionTaxRate: '1.1',
  registryCost: '1000000',
  legalFee: '800000',
  unpaidManagementFee: '2000000',
  repairCost: '20000000',
  evictionCost: '5000000',
  loanAmount: '400000000',
  annualInterestRate: '5',
  holdingMonths: '6',
  prepaymentPenaltyRate: '1',
  sellBrokerageFee: '3000000',
  localIncomeTaxRate: '10',
};

// (0) 입찰보증금 기준 버그 수정: 최저매각가격 × 보증금률
const depositSnap = bidApi.computePlan(basePlan, report);
assert.strictEqual(depositSnap.bidDeposit, 50_000_000, '입찰보증금 = 최저매각가격 500,000,000 × 10%');
assert.strictEqual(depositSnap.bidDepositBasis, 500_000_000);
assert.strictEqual(depositSnap.bidDepositBasisSource, '최저매각가격 기준');
// 최저매각가격이 있으면 입찰가를 바꿔도 보증금은 그대로
const depositSnapHigherBid = bidApi.computePlan({ ...basePlan, plannedBid: '600000000' }, report);
assert.strictEqual(depositSnapHigherBid.bidDeposit, 50_000_000, '입찰가가 달라져도 최저가 기준 보증금은 같다');
// 최저가가 없을 때만 입찰 예정가 폴백 + 표기
const depositFallback = bidApi.computePlan(basePlan, { basic: {}, inherited: { total: 0 }, risk: { level: 'ok' } });
assert.strictEqual(depositFallback.bidDeposit, 52_000_000, '최저가 없을 때는 입찰 예정가 × 10% 폴백');
assert(depositFallback.bidDepositBasisSource.includes('최저매각가격 없음'));
// 다른 파일의 보증금 계산(자금검토 카드·요약)도 최저가 기준으로 바뀌었는지 정적 확인
const displayFixSource = read('public/app-v2-display-fix.js');
const copySummarySource = read('public/app-v2-copy-summary.js');
const finalCopySource = read('public/app-v2-final-copy-bridge.js');
assert(displayFixSource.includes('입찰보증금은 입찰가와 무관하게') && !displayFixSource.includes('상한가 보증금'), '자금검토 카드 상한가 보증금 제거');
assert(copySummarySource.includes("bidDepositBasisSource: minBid > 0 ? '최저매각가격' : '입찰 예정가(최저가 없음)'"));
assert(finalCopySource.includes('snapshot.bidDepositBasisSource'));

// (1) 해제거래·연식·법정동은 서버 모듈과 API에서 확인 (아래 4번)

// (2) 유사 거래 제안 → readTradeSuggestion이 중앙값을 목표 매도가 제안으로 사용
session.set('auction-note:v2:molit-trades', JSON.stringify({
  lawdCd: '11680',
  similar: {
    available: true,
    count: 6,
    medianWon: 512_000_000,
    avgWon: 509_500_000,
    appliedLabel: '면적 ±10% · 건축연식 ±5년 · 층 ±1',
    relaxed: false,
  },
}));
const suggestion = bidApi.readTradeSuggestion();
assert(suggestion && suggestion.similar === true);
assert.strictEqual(suggestion.avgWon, 512_000_000, '중앙값을 제안가로');
assert.strictEqual(suggestion.meanWon, 509_500_000);
assert.strictEqual(suggestion.count, 6);
assert.strictEqual(suggestion.source, '유사 거래 중앙값');
const similarSnap = bidApi.computePlan({ ...basePlan, targetSalePrice: '', expectedSalePrice: '' }, report);
assert.strictEqual(similarSnap.targetSalePrice, 512_000_000, '목표·예상 매도가 미입력 시 유사 거래 중앙값을 기준으로');
assert.strictEqual(similarSnap.targetSalePriceSource, '유사 거래 중앙값');
assert(similarSnap.tradeSuggestion.similar === true);
// 유사 거래가 없으면 기존 priceComparable 실거래 평균으로 폴백
session.set('auction-note:v2:molit-trades', JSON.stringify({
  tradeScope: { priceComparable: true, label: '동일 단지·건물 후보' },
  comparison: { avgTradeWon: 480_000_000, priceComparable: true },
}));
const fallbackSuggestion = bidApi.readTradeSuggestion();
assert.strictEqual(fallbackSuggestion.similar, false);
assert.strictEqual(fallbackSuggestion.avgWon, 480_000_000);
assert.strictEqual(fallbackSuggestion.source, '동일 단지 실거래 평균');
session.delete('auction-note:v2:molit-trades');

// (3) 부대비용 프리셋: 기존 수동 입력값은 덮어쓰지 않음
const presetResult = bidApi.applyCostPreset({ ...bidApi.FIELD_DEFAULTS, exclusiveArea: '49.5' });
assert.strictEqual(presetResult.plan.registryCost, '450000', '기타 등기비용 = 인지대 15만 + 채권할인 30만');
assert.strictEqual(presetResult.plan.legalFee, '500000', '법무사 50만');
assert.strictEqual(presetResult.plan.repairCost, '2000000', '수리비 200만');
assert.strictEqual(presetResult.plan.evictionCost, '1500000', '이사비 = 49.5㎡×0.3025=14.97평×10만원 → 150만원');
assert.strictEqual(presetResult.applied.length, 4);
const presetKeep = bidApi.applyCostPreset({ ...bidApi.FIELD_DEFAULTS, exclusiveArea: '49.5', repairCost: '25000000', legalFee: '0' });
assert.strictEqual(presetKeep.plan.repairCost, '25000000', '직접 입력한 수리비는 유지');
assert.strictEqual(presetKeep.plan.legalFee, '500000', '0원은 미입력으로 보고 채운다');
assert(presetKeep.skipped.some((s) => s.key === 'repairCost' && s.reason === '직접 입력값 유지'));
assert(!presetKeep.applied.some((a) => a.key === 'repairCost'));
const presetNoArea = bidApi.applyCostPreset({ ...bidApi.FIELD_DEFAULTS });
assert.strictEqual(presetNoArea.plan.evictionCost, '0', '전용면적 없으면 이사비는 건너뜀');
assert(presetNoArea.skipped.some((s) => s.key === 'evictionCost' && s.reason === '면적 미입력'));
assert.strictEqual(bidApi.movingCostForArea(82.64), 2_500_000, '82.64㎡ = 25평 → 250만원');

// 농어촌특별세 0.2%: 주택 + 전용 85㎡ 초과만
const housingOver = bidApi.computePlan({ ...basePlan, propertyKind: 'housing', exclusiveArea: '92' }, report);
assert.strictEqual(housingOver.ruralTaxApplies, true);
assert.strictEqual(housingOver.ruralTax, 1_040_000, '520,000,000 × 0.2%');
assert.strictEqual(housingOver.totalAcquisitionCost, depositSnap.totalAcquisitionCost + 1_040_000, '총 취득비용에 농특세 합산');
assert.strictEqual(housingOver.acquisitionTax, depositSnap.acquisitionTax, '취득세율 자체는 그대로');
assert(housingOver.acquisitionTaxNote.includes('농어촌특별세 0.2%'));
assert(housingOver.taxAssumptionNotes.some((n) => n.includes('농촌특별세') || n.includes('농어촌특별세')));
const housing85 = bidApi.computePlan({ ...basePlan, propertyKind: 'housing', exclusiveArea: '85' }, report);
assert.strictEqual(housing85.ruralTaxApplies, false, '전용 85㎡ 이하는 비과세');
assert.strictEqual(housing85.ruralTax, 0);
const nonHousingOver = bidApi.computePlan({ ...basePlan, propertyKind: 'non_housing', exclusiveArea: '92' }, report);
assert.strictEqual(nonHousingOver.ruralTax, 0, '비주거는 농특세 별도(취득세율 4.6%에 포함) 자동 가산 안 함');
const unknownKindOver = bidApi.computePlan({ ...basePlan, exclusiveArea: '92' }, report);
assert.strictEqual(unknownKindOver.propertyKind, 'housing', 'report 물건종별 아파트는 주택으로 자동 판정');
assert.strictEqual(unknownKindOver.ruralTaxApplies, true);

// (4) 방공제 자동 제안: analyzer 최우선변제금 표 재사용
assert.strictEqual(bidApi.roomDeductionSuggestion(report).amount, 55_000_000, '권리분석 결과의 서울 최우선변제금 5,500만원');
assert.strictEqual(bidApi.roomDeductionSuggestion(report).source, '권리분석 소액임차인 최우선변제 기준');
assert.strictEqual(bidApi.roomDeductionSuggestion({ basic: {} }).amount, 25_000_000, '결과 없으면 최신 표 그 밖의 지역 2,500만원');
assert.strictEqual(bidApi.roomDeductionSuggestion({ smallTenantCriteria: { region: 'overcrowded', priorityLimit: 0 } }).amount, 48_000_000);
// 폴백 표가 src/analyzer.js 최신(2023-02-21) 표와 일치하는지 교차 검증
const latestSchedule = analyzer.SMALL_TENANT_SCHEDULE[analyzer.SMALL_TENANT_SCHEDULE.length - 1];
['seoul', 'overcrowded', 'metro', 'other'].forEach((regionKey) => {
  const tierKey = latestSchedule.regionTier[regionKey];
  const [, priorityLimit] = latestSchedule.tiers[tierKey];
  assert.strictEqual(bidApi.LATEST_SMALL_TENANT_PRIORITY[regionKey], priorityLimit, `${regionKey} 최우선변제금 표 동기화`);
  assert.strictEqual(analyzer.CHOI_U_SEON[tierKey][1], priorityLimit);
});

// (5) 매매사업자 합산과세 옵션
const dealerBase = bidApi.computePlan({ ...basePlan, traderMode: 'dealer' }, report);
const dealerZero = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', otherIncome: '0' }, report);
const dealerBlank = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', otherIncome: '' }, report);
assert.strictEqual(dealerZero.totalTax, dealerBase.totalTax, '기타소득 0원이면 기존과 동일');
assert.strictEqual(dealerBlank.totalTax, dealerBase.totalTax, '기타소득 미입력이면 기존과 동일');
assert.strictEqual(dealerZero.afterTaxProfit, dealerBase.afterTaxProfit);
assert.strictEqual(dealerZero.hasOtherIncome, false);
const dealerWithIncome = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', otherIncome: '50000000' }, report);
assert.strictEqual(dealerWithIncome.hasOtherIncome, true);
assert.strictEqual(dealerWithIncome.combinedTaxableBase, 50_000_000 + dealerBase.taxableBase, '합산 과세표준 = 기타소득 + 양도차익');
const expectedCombined = Math.max(0, Math.round(dealerWithIncome.combinedTaxableBase * 0.35 / 100) - 15_440_000);
// 50,000,000 단독: 15% 구간, 50,000,000×15% - 1,260,000 = 6,240,000
assert.strictEqual(dealerWithIncome.otherIncomeTax, 6_240_000, '기타소득 단독세액');
assert.strictEqual(dealerWithIncome.capitalGainAcquisitionPrice, dealerBase.capitalGainAcquisitionPrice, '합산세액 증분은 세금 증분으로 반영');
const combinedTaxable = dealerWithIncome.combinedTaxableBase;
const combinedBracket = bidApi.taxBracketForBase(combinedTaxable);
const combinedTaxExpected = Math.max(0, Math.round(combinedTaxable * combinedBracket.rate / 100) - combinedBracket.deduction);
assert.strictEqual(dealerWithIncome.combinedIncomeTax, combinedTaxExpected, '합산세액은 합산 과세표준 누진세율');
assert.strictEqual(dealerWithIncome.incomeTax, combinedTaxExpected - 6_240_000, '양도세/소득세 = 세금 증분(합산세액 − 단독세액)');
assert.strictEqual(dealerWithIncome.localIncomeTax, Math.round((combinedTaxExpected - 6_240_000) * 0.1));
assert(dealerWithIncome.incomeTax > dealerBase.incomeTax, '기타소득 합산 시 세금 증분이 더 큼');
assert(dealerWithIncome.taxAssumptionNotes.some((n) => n.includes('매매사업자 합산과세') && n.includes('세금 증분')));
assert.notStrictEqual(expectedCombined, undefined);
// 개인 모드에서는 기타소득 무시
const individualWithIncome = bidApi.computePlan({ ...basePlan, otherIncome: '50000000' }, report);
assert.strictEqual(individualWithIncome.hasOtherIncome, false);
assert.strictEqual(individualWithIncome.totalTax, depositSnap.totalTax, '개인 모드에서는 합산과세 미적용');
// 세율 직접 입력 시 합산과세 미적용
const dealerManual = bidApi.computePlan({ ...basePlan, traderMode: 'dealer', otherIncome: '50000000', incomeTaxRate: '20' }, report);
assert.strictEqual(dealerManual.hasOtherIncome, false);
assert.strictEqual(dealerManual.incomeTaxRate, 20);

// (6) 물건유형별 목표 수익률 프리셋 + 4단계 수익 등급 배지
assert.strictEqual(bidApi.ROI_PRESETS.map((p) => p.value).join(','), '20,40');
assert.strictEqual(bidApi.ROI_PRESETS[0].label, '아파트 20%');
assert.strictEqual(bidApi.ROI_PRESETS[1].label, '빌라·다세대 40%');
assert.strictEqual(bidApi.FIELD_DEFAULTS.targetRoi, '20', '기본 목표 수익률 20% 유지');
const g = bidApi.profitGradeFor;
assert.strictEqual(g(30_000_001).label, '우수');
assert.strictEqual(g(30_000_001).key, 'excellent');
assert.strictEqual(g(30_000_000).label, '양호', '3,000만원 정확히는 양호(>3,000만이 우수)');
assert.strictEqual(g(15_000_000).label, '양호');
assert.strictEqual(g(14_999_999).label, '애매');
assert.strictEqual(g(1).label, '애매');
assert.strictEqual(g(0).label, '적자');
assert.strictEqual(g(-5_000_000).label, '적자');
assert.strictEqual(g(10_000_000, { available: false }), null);
assert.strictEqual(depositSnap.profitGrade !== null, true, '예상 매도가 있으면 등급 계산');
assert.strictEqual(depositSnap.incomeTaxRate, 70, '주택 6개월 보유는 소득세법 제104조 단기세율 70%');
assert.strictEqual(depositSnap.afterTaxProfit, 9975398, '주택 단기 70% 세율 반영 후 순수익(보유이자 필요경비 불산입)');
assert.strictEqual(depositSnap.profitGrade.label, '애매');
const noSaleSnap = bidApi.computePlan({ ...basePlan, expectedSalePrice: '' }, report);
assert.strictEqual(noSaleSnap.profitGrade, null, '예상 매도가 없으면 등급 없음');
// 소액 손실 시나리오 → 적자 배지
const lossSnap = bidApi.computePlan({ ...basePlan, expectedSalePrice: '520000000' }, report);
assert.strictEqual(lossSnap.profitGrade.label, '적자');

// ── 4. 클라이언트 molit 카드: 법정동 필터 · 유사 거래 UI 렌더 ───────────────────
const molitSandbox = {
  window: { __auctionV2: { state: { raw: { basic: { '물건종별': '다세대주택', '감정평가액': '300,000,000원' } }, report: { case: '2021타경110754', court: '서울중앙지방법원' } } }, __auctionBidPlan: bidApi },
  document: { getElementById: () => null, addEventListener: () => {} },
  sessionStorage: {
    getItem: (key) => (session.has(key) ? session.get(key) : null),
    setItem: (key, value) => session.set(key, String(value)),
    removeItem: (key) => session.delete(key),
  },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  setInterval: () => 1,
  URLSearchParams,
  fetch: async () => { throw new Error('unexpected fetch'); },
  console,
};
vm.createContext(molitSandbox);
vm.runInContext(read('public/app-v2-molit-trades.js'), molitSandbox, { filename: 'app-v2-molit-trades.js' });
const molitApi = molitSandbox.window.__auctionMolitActivity;

const q = molitApi.buildActivityQuery('44131', { umdNm: '신방동', area: 49.5, buildYear: '2016', floor: '3', similarType: 'rh', aptName: '모의빌라' });
assert.strictEqual(q.get('lawdCd'), '44131');
assert.strictEqual(q.get('umdNm'), '신방동');
assert.strictEqual(q.get('area'), '49.5');
assert.strictEqual(q.get('buildYear'), '2016');
assert.strictEqual(q.get('floor'), '3');
assert.strictEqual(q.get('similarType'), 'rh');
assert.strictEqual(q.get('aptName'), '모의빌라');
const keyA = molitApi.activityCacheKey('44131', { umdNm: '신방동', area: 49.5 });
assert(keyA.includes('lawdCd=44131') && keyA.includes('area=49.5') && keyA.includes(encodeURIComponent('신방동')), '캐시 키에는 법정동·면적 조건이 포함');
assert(molitApi.activityCacheKey('44131', { umdNm: '신방동', area: 49.5 }) !== molitApi.activityCacheKey('44131', { umdNm: '성정동', area: 49.5 }), '법정동이 다르면 캐시 키도 다르다');

const summaries = activity.summarizeByType(fixture.generateTrades(), { months: 12, currentYear: 2026 });
const umdListForRender = activity.summarizeUmdList(fixture.generateTrades(), { months: 12, currentYear: 2026 });
const similarData = activity.findSimilarTrades(fixture.generateTrades(), { area: 39, buildYear: 2016, floor: 2 }, { tradeType: 'rh' });
const activityData = {
  months: 12,
  umdNm: '',
  umdList: umdListForRender,
  summary: summaries,
  similar: similarData,
  partial: false,
};
const activityHtml = molitApi.renderActivity(activityData);
assert(activityHtml.includes('해제거래 제외'), '해제거래 제외 건수 표기');
assert(activityHtml.includes('건축연식 분포'), '건축연식 5구간 분포 렌더');
assert(activityHtml.includes('주력 건축연식(최빈 구간)'), '연식 최빈 구간 표기');
assert(activityHtml.includes('거래유형(중개/직거래)'), '중개/직거래 집계 표기');
assert(activityHtml.includes('v2MolitUmdSelect'), '법정동 필터 드롭다운');
assert(activityHtml.includes('법정동별 거래 분해'), '법정동별 분해 목록');
assert(activityHtml.includes('유사 거래 기반 예상 매도가'), '유사 거래 예상 매도가 블록');
assert(activityHtml.includes('중앙값(제안)'), '유사 거래 중앙값 표시');
assert(activityHtml.includes('평균'), '유사 거래 평균 표시');
assert(activityHtml.includes('data-molit-suggest="similar"'), '목표 매도가 원클릭 반영 버튼');
assert(activityHtml.includes(`유사 거래`), '유사 거래 건수');
// 법정동 필터 선택 시 안내 + 선택 표시
const filteredHtml = molitApi.renderActivity({ ...activityData, umdNm: '모의동A', summary: activity.summarizeByType(fixture.generateTrades(), { months: 12, currentYear: 2026, umdNm: '모의동A' }) });
assert(filteredHtml.includes('법정동 필터: 모의동A만 집계'), '선택한 법정동 안내');
// 완화 조건 태그
const relaxedBlock = molitApi.renderSimilarBlock({ similar: { ...similarData, relaxed: true, level: 'relaxed' } });
assert(relaxedBlock.includes('완화 조건'), '완화 조건 배지');
assert(relaxedBlock.includes('v2-similar-relaxed'));
const noSimilarBlock = molitApi.renderSimilarBlock({ similar: { available: false, reason: '입력 필요' } });
assert(noSimilarBlock.includes('입력 필요'));
// 유사 거래 미입력 시 안내
const noSubjectHtml = molitApi.renderActivity({ ...activityData, similar: activity.findSimilarTrades(fixture.generateTrades(), {}, { tradeType: 'rh' }) });
assert(noSubjectHtml.includes('유사 거래 기반 예상 매도가'));
assert(noSubjectHtml.includes('입력하면 유사 거래를 찾습니다'));

// ── 5. 서버 API 통합(모의 upstream) ──────────────────────────────────────
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitForServer(child, baseUrl) {
  const deadline = Date.now() + 20_000;
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${output}`);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch (_) {}
    await sleep(150);
  }
  throw new Error(`server did not start: ${output}`);
}

async function main() {
  const port = 5100 + Math.floor(Math.random() * 300);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'mock-molit-activity.js'), 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), RATE_LIMIT_MAX: '400', DATE_RATE_LIMIT_MAX: '400', MOLIT_API_KEY: 'test-key', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(child, baseUrl);
    const base = `/api/molit/activity?lawdCd=11680&months=12&endYmd=${fixture.END_YMD}`;
    const fullRes = await fetch(`${baseUrl}${base}`);
    assert.strictEqual(fullRes.status, 200);
    const full = await fullRes.json();
    assert.strictEqual(full.cached, false);
    assert.strictEqual(full.umdNm, '');
    assert.strictEqual(full.umdList.length, 3, 'API 응답에 법정동 목록');
    assert.strictEqual(full.summary.rh.ageBins.length, 5, 'API 응답에 건축연식 5구간');
    assert.strictEqual(full.summary.rh.canceledCount, 0, '모의 데이터에는 해제거래 없음');
    assert(full.summary.rh.dealing.brokeredCount > 0 && full.summary.rh.dealing.directCount > 0);
    assert.strictEqual(full.summary.rh.umdBreakdown.length, 3);
    assert.strictEqual(full.trades, undefined, '서버 원자료는 응답에 노출하지 않는다');
    const fullRhValid = full.summary.rh.validCount;

    // 법정동 필터: 같은 원자료 캐시를 재사용해 외부 호출 없이 집계만 바꾼다
    const dongRes = await fetch(`${baseUrl}${base}&umdNm=${encodeURIComponent('모의동C')}`);
    assert.strictEqual(dongRes.status, 200);
    const dong = await dongRes.json();
    assert.strictEqual(dong.cached, true, '법정동 필터는 원자료 캐시 재사용');
    assert.strictEqual(dong.totalCalls, 36, '외부 호출 수는 그대로');
    assert.strictEqual(dong.umdNm, '모의동C');
    assert.strictEqual(dong.umdList.length, 3, '다른 동 선택용 목록은 전체 기준 유지');
    assert(dong.summary.rh.validCount > 0 && dong.summary.rh.validCount < fullRhValid, '선택한 동만 집계');
    assert.strictEqual(dong.summary.rh.umdBreakdown.length, 1, '필터 후에는 선택한 동만 분해');
    assert.strictEqual(dong.summary.rh.umdBreakdown[0].umdNm, '모의동C');

    // 유사 거래: 전용면적·건축연도(건물 실거래 추정)·층 조건
    const expectedSimilar = activity.findSimilarTrades(fixture.generateTrades(), { area: 39, buildYear: 2016, floor: 2 }, { tradeType: 'rh' });
    const simRes = await fetch(`${baseUrl}${base}&area=39&floor=2&similarType=rh&aptName=${encodeURIComponent('모의빌라')}`);
    assert.strictEqual(simRes.status, 200);
    const simData = await simRes.json();
    assert.strictEqual(simData.cached, true);
    assert(simData.similar && simData.similar.available === true, '유사 거래 제안 응답');
    assert.strictEqual(simData.similar.count, expectedSimilar.count, '필터·유사 매칭 결과 일치');
    assert.strictEqual(simData.similar.medianWon, expectedSimilar.medianWon);
    assert.strictEqual(simData.similar.buildYearInferred, true, '건물명 실거래에서 건축연도 추정');
    assert(simData.similar.note.includes('건축연도는 같은 건물 실거래에서 2016년으로 추정'));
    assert.strictEqual(simData.similar.appliedLabel, '면적 ±10% · 건축연식 ±5년 · 층 ±1');
    // 유사 거래가 없을 때(면적 조건 밖)에도 응답 200 + 안내
    const noSimRes = await fetch(`${baseUrl}${base}&area=500&similarType=rh`);
    assert.strictEqual(noSimRes.status, 200);
    const noSim = await noSimRes.json();
    assert.strictEqual(noSim.similar.available, false);
    assert(noSim.similar.reason.length > 0);

    // 건물명만 있고 면적·연식·층이 없으면 유사 거래를 계산하지 않는다(연식 추정만으로는 부족)
    const nameOnly = await (await fetch(`${baseUrl}${base}&aptName=${encodeURIComponent('모의빌라')}`)).json();
    assert.strictEqual(nameOnly.similar, null, '건물명만으로는 유사 거래 제안 없음');
    assert(nameOnly.summary && nameOnly.summary.rh, '활동 요약은 그대로 계산');

    // 잘못된 쿼리 400
    assert.strictEqual((await fetch(`${baseUrl}${base}&area=abc`)).status, 400);
    assert.strictEqual((await fetch(`${baseUrl}${base}&buildYear=1800`)).status, 400);
    assert.strictEqual((await fetch(`${baseUrl}${base}&floor=abc`)).status, 400);
    assert.strictEqual((await fetch(`${baseUrl}${base}&umdNm=${encodeURIComponent('가'.repeat(41))}`)).status, 400);

    // /api/molit/trades 정규화 필드: umdNm · cdealType · cdealDay · dealingGbn
    const tradesRes = await fetch(`${baseUrl}/api/molit/trades?lawdCd=11680&dealYmd=${fixture.END_YMD}&tradeType=rh&aptName=${encodeURIComponent('모의빌라')}`);
    assert.strictEqual(tradesRes.status, 200);
    const tradesData = await tradesRes.json();
    assert(tradesData.trades.length > 0);
    const sampleTrade = tradesData.trades[0];
    assert('umdNm' in sampleTrade && sampleTrade.umdNm.startsWith('모의동'), 'umdNm 정규화');
    assert('cdealType' in sampleTrade && 'cdealDay' in sampleTrade, '해제거래 필드 정규화');
    assert('dealingGbn' in sampleTrade && sampleTrade.dealingGbn.length > 0, 'dealingGbn 정규화');
  } finally {
    child.kill('SIGKILL');
  }

  // ── 6. 모바일 UI 수정 가드(정적) ──────────────────────────────────────────
  const workflowShell = read('public/app-v2-workflow-shell.js');
  const core = read('public/app-v2-core.js');
  const location = read('public/app-v2-location.js');
  const style = read('public/style.css');
  const finalJudgment = read('public/app-v2-final-judgment.js');
  const pick = read('public/app-v2-pick.js');

  // 활성 탭: 존재하지 않는 CSS 변수(--primary 등) 제거 + 진한 배경/흰 글씨
  assert(!workflowShell.includes('var(--primary)'), '정의되지 않은 --primary 변수 제거');
  assert(!workflowShell.includes('var(--text)'), '정의되지 않은 --text 변수 제거');
  assert(!workflowShell.includes('var(--muted)'), '정의되지 않은 --muted 변수 제거');
  assert(!workflowShell.includes('var(--surface)'), '정의되지 않은 --surface 변수 제거');
  assert(workflowShell.includes('active is-active'), '활성 탭에 is-active 클래스');
  assert(workflowShell.includes('aria-selected="${active ? \'true\' : \'false\'}"'), 'aria-selected 유지');
  assert(workflowShell.includes('background:#123c2d; color:#fff; font-weight:900'), '활성 탭 다크그린+흰글씨+bold');
  assert(workflowShell.includes('.v2-workflow-tab[aria-selected="true"]'), 'aria-selected 선택자');
  assert(workflowShell.includes('justify-content:flex-start'), '탭 바 좌측 정렬');
  assert(workflowShell.includes('grid-template-columns:repeat(auto-fit, minmax(72px, 1fr))'), '모바일 탭 균등 그리드 래핑(잘림 방지)');
  assert(workflowShell.includes('overflow:visible'), '모바일에서 가로 잘림 없음');
  assert(workflowShell.includes('white-space:nowrap; word-break:keep-all'), '탭 한글 어색한 줄바꿈 방지');

  // 카카오맵/주소검색/지도 다시 맞춤 버튼: 모바일 균등 그리드 + 줄바꿈 방지
  assert(location.includes('v2-location-head-actions'), '입지 기초정보 버튼 행 클래스');
  assert(location.includes('v2-map-action-row'), '지도 카드 버튼 행 클래스');
  assert(location.includes('grid-template-columns:repeat(2, minmax(0, 1fr))'), '입지 기초정보 모바일 2열 균등');
  assert(location.includes('grid-template-columns:repeat(3, minmax(0, 1fr))'), '지도 카드 버튼 3열(데스크톱)');
  assert(location.includes('#${CARD_ID} .v2-map-action-row > :first-child { grid-column:1 / -1; }'), '모바일 지도 카드 상단 전체폭 1개 + 2열');
  assert(location.includes('white-space:nowrap; word-break:keep-all'), '버튼 라벨 줄바꿈 방지');
  assert(!location.includes('상한가 보증금'));
  // 공통 모바일 CTA 행: 균등 flex + 줄바꿈 방지
  assert(core.includes('.v2-cta-row>.v2-secondary-btn,.v2-cta-row>.v2-small-btn'), '모바일 공통 cta-row 버튼 균등 규칙');
  assert(core.includes('white-space:nowrap;word-break:keep-all'), '공통 CTA 버튼 줄바꿈 방지');
  assert(core.includes('flex:1 1 140px'), '공통 CTA 균등 폭');

  // 새 기능 스타일/연결
  assert(style.includes('.v2-profit-grade {') && style.includes('.v2-profit-grade.excellent'), '수익 등급 배지 스타일');
  assert(style.includes('.v2-similar-box {') && style.includes('.v2-umd-breakdown {'), '유사 거래·법정동 분해 스타일');
  assert(style.includes('.v2-bid-preset-row .v2-secondary-btn.active'), '목표 수익률 프리셋 활성 스타일');
  assert(finalJudgment.includes('v2-profit-grade'), '최종판단 카드에도 수익 등급 배지');
  assert(pick.includes('v2-profit-grade'), '오늘의 PICK 카드에도 수익 등급 배지');
  const bidPlanSource = read('public/app-v2-bid-plan.js');
  assert(bidPlanSource.includes('data-bid-roi-preset'), '목표 수익률 프리셋 버튼');
  assert(bidPlanSource.includes('data-bid-cost-preset'), '기본 비용 채우기 버튼');
  assert(bidPlanSource.includes('data-bid-suggest="room-deduction"'), '방공제 자동 반영 버튼');
  assert(bidPlanSource.includes('data-bid-plan="depositNote"'), '입찰보증금 기준 표기');
  assert(bidPlanSource.includes('data-bid-plan="profitGrade"') && bidPlanSource.includes('data-bid-plan="roiProfitGrade"'), '수익 등급 배지 바인딩');
  assert(bidPlanSource.includes('data-bid-plan="ruralTax"'), '농어촌특별세 반영 표기');
  assert(bidPlanSource.includes('otherIncome'), '연간 기타소득 입력 필드');
  assert(copySummarySource.includes('수익 등급') && copySummarySource.includes('입찰보증금(${bidDepositBasisLabel}'), '복사 요약에 보증금 기준·수익 등급');
  assert(finalCopySource.includes('수익 등급'), '최종 복사 요약에 수익 등급');

  console.log('Catchreal 5 insights + deposit bug + mobile UI guard passed.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
