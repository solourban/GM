'use strict';

/**
 * 국토부 실거래가 원자료(월별 trade 배열)에서 동네 거래 활발도와
 * 주력 가격대·전용면적대를 요약하는 순수 계산 모듈.
 *
 * - 가격·면적 극단값(상하위 5% + IQR 1.5배 이상치)을 제외한 표본을 사용한다.
 * - 연 300건 기준(연환산)으로 활발 / 보통 / 저조를 구분한다.
 * - 금액은 원(₩) 단위로 통일한다. (국토부 dealAmount 문자열은 만원 단위)
 */

const ACTIVITY_THRESHOLD = 300;
const MODERATE_THRESHOLD = 150;
const MIN_SAMPLE = 10;

const PRICE_BINS = Object.freeze([
  { key: 'under_1e', label: '1억 미만', min: 0, max: 100_000_000 },
  { key: '1e_2e', label: '1억~2억', min: 100_000_000, max: 200_000_000 },
  { key: '2e_3e', label: '2억~3억', min: 200_000_000, max: 300_000_000 },
  { key: '3e_4e', label: '3억~4억', min: 300_000_000, max: 400_000_000 },
  { key: '4e_5e', label: '4억~5억', min: 400_000_000, max: 500_000_000 },
  { key: '5e_7e', label: '5억~7억', min: 500_000_000, max: 700_000_000 },
  { key: '7e_10e', label: '7억~10억', min: 700_000_000, max: 1_000_000_000 },
  { key: 'over_10e', label: '10억 이상', min: 1_000_000_000, max: Infinity },
]);

const AREA_BINS = Object.freeze([
  { key: 'under_20', label: '20㎡ 이하', min: 0, max: 20 },
  { key: '20_30', label: '20~30㎡', min: 20, max: 30 },
  { key: '30_40', label: '30~40㎡', min: 30, max: 40 },
  { key: '40_50', label: '40~50㎡', min: 40, max: 50 },
  { key: '50_60', label: '50~60㎡', min: 50, max: 60 },
  { key: '60_85', label: '60~85㎡', min: 60, max: 85 },
  { key: 'over_85', label: '85㎡ 초과', min: 85, max: Infinity },
]);

// 건축연식 5구간(현재 연도 기준 동적 계산). 각 구간의 상한은 포함(≤)이다.
const AGE_BINS = Object.freeze([
  { key: 'age_le5', label: '5년 이내', maxAge: 5 },
  { key: 'age_5_10', label: '5~10년', minAge: 5, maxAge: 10 },
  { key: 'age_10_20', label: '10~20년', minAge: 10, maxAge: 20 },
  { key: 'age_20_30', label: '20~30년', minAge: 20, maxAge: 30 },
  { key: 'age_gt30', label: '30년 이상', minAge: 30, maxAge: Infinity },
]);

// 유사 거래 매칭 단계: 엄격 → 완화 → 면적만. subject에 값이 있는 항목만 적용한다.
const SIMILAR_LEVELS = Object.freeze([
  { key: 'strict', label: '면적 ±10% · 건축연식 ±5년 · 층 ±1', areaTol: 0.10, ageTol: 5, floorTol: 1, useAge: true, useFloor: true },
  { key: 'relaxed', label: '면적 ±15% · 건축연식 ±10년 · 층 제외', areaTol: 0.15, ageTol: 10, floorTol: null, useAge: true, useFloor: false },
  { key: 'areaOnly', label: '면적 ±15%(연식·층 제외)', areaTol: 0.15, ageTol: null, floorTol: null, useAge: false, useFloor: false },
]);
const SIMILAR_MIN_SAMPLE = 3;

const LEVEL_LABELS = Object.freeze({ active: '활발', moderate: '보통', low: '저조' });

function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function parseYear(value) {
  const n = Number(String(value ?? '').replace(/[^0-9]/g, ''));
  if (!Number.isFinite(n) || n < 1900 || n > 2100) return 0;
  return Math.round(n);
}

function parseFloor(value) {
  const text = cleanText(value).replace(/층$/, '');
  if (!text) return null;
  const n = Number(text.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

function isCanceledDeal(trade) {
  const cdealType = cleanText(trade?.cdealType).toUpperCase();
  const cdealDay = cleanText(trade?.cdealDay);
  return cdealType === 'O' || Boolean(cdealDay);
}

function parseDealAmountWon(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 0 ? Math.round(value * 10000) : 0;
  }
  const digits = String(value ?? '').replace(/,/g, '').replace(/[^0-9.]/g, '');
  if (!digits) return 0;
  const manwon = Number(digits);
  return Number.isFinite(manwon) && manwon > 0 ? Math.round(manwon * 10000) : 0;
}

function parseArea(value) {
  const n = Number(String(value ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function percentile(sorted, p) {
  const n = sorted.length;
  if (!n) return 0;
  if (n === 1) return sorted[0];
  const pos = (n - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function median(sorted) {
  return percentile(sorted, 0.5);
}

// IQR 1.5배 fences + (표본 20건 이상) 상하위 5% 트림.
// trimRatio=0이면 IQR fences만 적용한다(면적은 IQR 이상치만 제외).
function outlierBounds(values, trimRatio = 0.05) {
  const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!sorted.length) return { low: -Infinity, high: Infinity, q1: 0, q3: 0, p5: 0, p95: 0 };
  const q1 = percentile(sorted, 0.25);
  const q3 = percentile(sorted, 0.75);
  const iqr = q3 - q1;
  let low = iqr > 0 ? q1 - 1.5 * iqr : -Infinity;
  let high = iqr > 0 ? q3 + 1.5 * iqr : Infinity;
  if (trimRatio > 0 && sorted.length >= 20) {
    low = Math.max(low, percentile(sorted, trimRatio));
    high = Math.min(high, percentile(sorted, 1 - trimRatio));
  }
  return {
    low,
    high,
    q1,
    q3,
    p5: percentile(sorted, 0.05),
    p95: percentile(sorted, 0.95),
  };
}

function normalizeTrade(trade) {
  if (!trade || typeof trade !== 'object') return null;
  const priceWon = parseDealAmountWon(trade.dealAmount);
  if (!(priceWon > 0)) return null;
  const dealingGbn = cleanText(trade.dealingGbn || trade.dealType);
  return {
    type: String(trade.tradeType || trade.type || '').trim(),
    priceWon,
    area: parseArea(trade.area),
    floor: parseFloor(trade.floor),
    buildYear: parseYear(trade.buildYear),
    umdNm: cleanText(trade.umdNm || trade.umd || ''),
    dealingGbn,
    canceled: isCanceledDeal(trade),
  };
}

function ageBinKey(age) {
  for (const bin of AGE_BINS) {
    if (bin.maxAge === Infinity) return bin.key;
    if (age <= bin.maxAge) return bin.key;
  }
  return AGE_BINS[AGE_BINS.length - 1].key;
}

function ageDistribution(ages) {
  const counts = new Map(AGE_BINS.map((bin) => [bin.key, 0]));
  ages.forEach((age) => {
    const key = ageBinKey(age);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const total = ages.length || 1;
  return AGE_BINS.map((bin) => ({
    key: bin.key,
    label: bin.label,
    minAge: bin.minAge ?? 0,
    maxAge: Number.isFinite(bin.maxAge) ? bin.maxAge : null,
    count: counts.get(bin.key) || 0,
    share: Math.round(((counts.get(bin.key) || 0) / total) * 1000) / 10,
  }));
}

function binOf(value, bins) {
  for (const bin of bins) {
    if (value >= bin.min && value < bin.max) return bin;
  }
  return bins[bins.length - 1];
}

function distribution(values, bins) {
  const counts = new Map(bins.map((bin) => [bin.key, 0]));
  values.forEach((value) => {
    const bin = binOf(value, bins);
    counts.set(bin.key, (counts.get(bin.key) || 0) + 1);
  });
  const total = values.length || 1;
  return bins.map((bin) => ({
    key: bin.key,
    label: bin.label,
    min: bin.min,
    max: Number.isFinite(bin.max) ? bin.max : null,
    count: counts.get(bin.key) || 0,
    share: Math.round(((counts.get(bin.key) || 0) / total) * 1000) / 10,
  }));
}

function modeOf(bins) {
  let best = bins[0] || null;
  for (const bin of bins) {
    if (bin && bin.count > (best?.count ?? -1)) best = bin;
  }
  if (!best) return null;
  return best;
}

function levelForAnnualized(annualizedCount) {
  if (annualizedCount >= ACTIVITY_THRESHOLD) return 'active';
  if (annualizedCount >= MODERATE_THRESHOLD) return 'moderate';
  return 'low';
}

function emptySummary(months) {
  return {
    totalRaw: 0,
    validCount: 0,
    excludedCount: 0,
    canceledCount: 0,
    outlierExcludedCount: 0,
    monthsQueried: months,
    annualizedCount: 0,
    annualizedRawCount: 0,
    threshold: ACTIVITY_THRESHOLD,
    moderateThreshold: MODERATE_THRESHOLD,
    annualizedThresholdMet: false,
    sufficient: false,
    level: 'low',
    levelLabel: LEVEL_LABELS.low,
    medianPriceWon: 0,
    medianArea: 0,
    priceMode: null,
    areaMode: null,
    ageMode: null,
    ageKnownCount: 0,
    ageUnknownCount: 0,
    referenceYear: new Date().getFullYear(),
    dealing: { directCount: 0, brokeredCount: 0, unknownCount: 0, directShare: 0 },
    umdBreakdown: [],
    priceBins: distribution([], PRICE_BINS),
    areaBins: distribution([], AREA_BINS),
    ageBins: ageDistribution([]),
    bounds: { priceLow: null, priceHigh: null, areaLow: null, areaHigh: null },
    filteredPrices: [],
    filteredAreas: [],
  };
}

function summarizeActivity(trades, options = {}) {
  const months = Math.max(1, Math.round(Number(options.months) || 12));
  const currentYear = Number.isFinite(Number(options.currentYear)) && Number(options.currentYear) >= 2000
    ? Math.round(Number(options.currentYear))
    : new Date().getFullYear();
  const normalized = (Array.isArray(trades) ? trades : []).map(normalizeTrade).filter(Boolean);
  const canceledCount = normalized.filter((t) => t.canceled).length;
  // 계약해제(해제사유발생일·cdealType=O) 거래는 수요 분석 표본에서 제외한다.
  const active = normalized.filter((t) => !t.canceled);
  if (!active.length) {
    return { ...emptySummary(months), totalRaw: normalized.length, canceledCount, excludedCount: canceledCount, referenceYear: currentYear };
  }

  const priceBounds = outlierBounds(active.map((t) => t.priceWon), 0.05);
  const areaBounds = outlierBounds(active.map((t) => t.area).filter((a) => a > 0), 0);
  const valid = active.filter((trade) => {
    if (trade.priceWon < priceBounds.low || trade.priceWon > priceBounds.high) return false;
    if (trade.area > 0 && (trade.area < areaBounds.low || trade.area > areaBounds.high)) return false;
    return true;
  });
  if (!valid.length) {
    return { ...emptySummary(months), totalRaw: normalized.length, canceledCount, excludedCount: normalized.length, referenceYear: currentYear };
  }

  const prices = valid.map((t) => t.priceWon).sort((a, b) => a - b);
  const areas = valid.map((t) => t.area).filter((a) => a > 0).sort((a, b) => a - b);
  const priceBins = distribution(prices, PRICE_BINS);
  const areaBins = distribution(areas, AREA_BINS);
  const priceMode = modeOf(priceBins);
  const areaMode = modeOf(areaBins);

  // 건축연식 5구간: buildYear가 있는 거래만 대상으로 하고, 연식 미상은 별도로 센다.
  const ages = valid
    .map((t) => (t.buildYear ? currentYear - t.buildYear : null))
    .filter((age) => age !== null && age >= 0 && age <= 120);
  const ageBins = ageDistribution(ages);
  const ageMode = ages.length ? modeOf(ageBins) : null;
  const ageUnknownCount = valid.length - ages.length;

  // 거래유형(중개거래 / 직거래)
  let directCount = 0;
  let brokeredCount = 0;
  let unknownDealCount = 0;
  valid.forEach((t) => {
    if (/직거래/.test(t.dealingGbn)) directCount += 1;
    else if (/중개/.test(t.dealingGbn)) brokeredCount += 1;
    else unknownDealCount += 1;
  });

  // 법정동(umdNm)별 분해 — 유효 표본 기준.
  const umdGroups = new Map();
  valid.forEach((t) => {
    const name = t.umdNm || '법정동 미확인';
    if (!umdGroups.has(name)) umdGroups.set(name, []);
    umdGroups.get(name).push(t);
  });
  const umdBreakdown = Array.from(umdGroups.entries()).map(([umdNm, list]) => {
    const listPrices = list.map((t) => t.priceWon).sort((a, b) => a - b);
    const listAreas = list.map((t) => t.area).filter((a) => a > 0).sort((a, b) => a - b);
    return {
      umdNm,
      count: list.length,
      share: Math.round((list.length / valid.length) * 1000) / 10,
      medianPriceWon: Math.round(median(listPrices)),
      medianArea: listAreas.length ? Math.round(median(listAreas) * 10) / 10 : 0,
    };
  }).sort((a, b) => b.count - a.count || a.umdNm.localeCompare(b.umdNm, 'ko'));

  const annualizedCount = Math.round((valid.length * 12) / months);
  const annualizedRawCount = Math.round((active.length * 12) / months);
  const level = levelForAnnualized(annualizedCount);

  return {
    totalRaw: normalized.length,
    validCount: valid.length,
    excludedCount: normalized.length - valid.length,
    canceledCount,
    outlierExcludedCount: active.length - valid.length,
    monthsQueried: months,
    annualizedCount,
    annualizedRawCount,
    threshold: ACTIVITY_THRESHOLD,
    moderateThreshold: MODERATE_THRESHOLD,
    annualizedThresholdMet: annualizedCount >= ACTIVITY_THRESHOLD,
    sufficient: valid.length >= MIN_SAMPLE,
    level,
    levelLabel: LEVEL_LABELS[level],
    medianPriceWon: Math.round(median(prices)),
    medianArea: Math.round(median(areas) * 10) / 10,
    priceMode: priceMode ? { ...priceMode, min: priceMode.min, max: priceMode.max } : null,
    areaMode: areaMode ? { ...areaMode, min: areaMode.min, max: areaMode.max } : null,
    ageMode: ageMode ? { key: ageMode.key, label: ageMode.label, share: ageMode.share, count: ageMode.count } : null,
    ageKnownCount: ages.length,
    ageUnknownCount,
    referenceYear: currentYear,
    dealing: {
      directCount,
      brokeredCount,
      unknownCount: unknownDealCount,
      directShare: directCount + brokeredCount > 0 ? Math.round((directCount / (directCount + brokeredCount)) * 1000) / 10 : 0,
    },
    umdBreakdown,
    priceBins,
    areaBins,
    ageBins,
    bounds: {
      priceLow: Number.isFinite(priceBounds.low) ? Math.round(priceBounds.low) : 0,
      priceHigh: Number.isFinite(priceBounds.high) ? Math.round(priceBounds.high) : null,
      areaLow: Number.isFinite(areaBounds.low) ? Math.round(areaBounds.low * 10) / 10 : 0,
      areaHigh: Number.isFinite(areaBounds.high) ? Math.round(areaBounds.high * 10) / 10 : null,
    },
    filteredPrices: prices,
    filteredAreas: areas.map((a) => Math.round(a * 10) / 10),
  };
}

function filterByUmd(trades, umdNm) {
  const target = cleanText(umdNm);
  const list = Array.isArray(trades) ? trades : [];
  if (!target) return list;
  return list.filter((trade) => cleanText(trade?.umdNm || trade?.umd || '') === target);
}

// 같은 건물명(단지·건물명 후보) 실거래의 건축년도 최빈값으로 물건 건축연도를 추정한다.
function inferBuildYearFromTrades(trades, aptName, tradeType = '') {
  const target = cleanText(aptName).replace(/\s+/g, '');
  if (!target) return 0;
  const wantType = ['apt', 'officetel', 'rh'].includes(String(tradeType || '')) ? String(tradeType) : '';
  const counts = new Map();
  (Array.isArray(trades) ? trades : []).forEach((trade) => {
    if (isCanceledDeal(trade)) return;
    if (wantType && String(trade?.tradeType || trade?.type || '') !== wantType) return;
    const name = cleanText(trade?.aptName || '').replace(/\s+/g, '');
    if (!name) return;
    if (!(name.includes(target) || target.includes(name))) return;
    const year = parseYear(trade?.buildYear);
    if (!year) return;
    counts.set(year, (counts.get(year) || 0) + 1);
  });
  let bestYear = 0;
  let bestCount = 0;
  counts.forEach((count, year) => {
    if (count > bestCount || (count === bestCount && year > bestYear)) {
      bestYear = year;
      bestCount = count;
    }
  });
  return bestYear;
}

function summarizeByType(trades, options = {}) {
  const list = filterByUmd(trades, options.umdNm);
  const groups = { all: list, apt: [], officetel: [], rh: [] };
  list.forEach((trade) => {
    const type = String(trade?.tradeType || trade?.type || '').trim();
    if (groups[type]) groups[type].push(trade);
  });
  const result = {};
  Object.keys(groups).forEach((key) => {
    const summary = summarizeActivity(groups[key], options);
    result[key] = summary.validCount > 0 ? summary : null;
  });
  return result;
}

// 법정동 목록(드롭다운용): 법정동별 유효 표본 수와 중간값을 반환한다.
function summarizeUmdList(trades, options = {}) {
  const list = Array.isArray(trades) ? trades : [];
  const groups = new Map();
  list.forEach((trade) => {
    const name = cleanText(trade?.umdNm || trade?.umd || '');
    if (!name) return;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(trade);
  });
  const rows = [];
  groups.forEach((groupTrades, umdNm) => {
    const summary = summarizeActivity(groupTrades, options);
    if (!summary.validCount) return;
    rows.push({
      umdNm,
      count: summary.validCount,
      totalRaw: summary.totalRaw,
      canceledCount: summary.canceledCount,
      annualizedCount: summary.annualizedCount,
      level: summary.level,
      levelLabel: summary.levelLabel,
      medianPriceWon: summary.medianPriceWon,
      medianArea: summary.medianArea,
      priceMode: summary.priceMode ? { key: summary.priceMode.key, label: summary.priceMode.label, share: summary.priceMode.share } : null,
      areaMode: summary.areaMode ? { key: summary.areaMode.key, label: summary.areaMode.label, share: summary.areaMode.share } : null,
      ageMode: summary.ageMode ? { key: summary.ageMode.key, label: summary.ageMode.label, share: summary.ageMode.share } : null,
    });
  });
  return rows.sort((a, b) => b.count - a.count || a.umdNm.localeCompare(b.umdNm, 'ko'));
}

function similarAppliedLabel(level, subject) {
  const parts = [];
  const areaPct = Math.round(level.areaTol * 100);
  if (subject.area > 0) parts.push(`면적 ±${areaPct}%`);
  if (level.useAge && subject.buildYear > 0) parts.push(`건축연식 ±${level.ageTol}년`);
  if (level.useFloor && subject.floor !== null) parts.push('층 ±1');
  return parts.length ? parts.join(' · ') : '면적 기준';
}

function matchSimilarTrades(active, subject, level) {
  return active.filter((trade) => {
    if (subject.area > 0) {
      if (!(trade.area > 0)) return false;
      const low = subject.area * (1 - level.areaTol);
      const high = subject.area * (1 + level.areaTol);
      if (trade.area < low || trade.area > high) return false;
    }
    if (level.useAge && subject.buildYear > 0) {
      if (!(trade.buildYear > 0)) return false;
      if (Math.abs(trade.buildYear - subject.buildYear) > level.ageTol) return false;
    }
    if (level.useFloor && subject.floor !== null) {
      if (trade.floor === null || !Number.isFinite(trade.floor)) return false;
      if (Math.abs(trade.floor - subject.floor) > (level.floorTol ?? 1)) return false;
    }
    return true;
  });
}

/**
 * 유사 거래 기반 예상 매도가 제안.
 * 전용면적 ±10% · 건축연식 ±5년 · 층 ±1 (subject에 값이 있는 항목만)로 매칭하고,
 * 3건 미만이면 완화한 뒤 안내 문구에 완화 사실을 담는다.
 */
function findSimilarTrades(trades, subjectInput = {}, options = {}) {
  const typeFilter = String(options.tradeType || '').trim();
  const wantType = ['apt', 'officetel', 'rh'].includes(typeFilter) ? typeFilter : '';
  const all = (Array.isArray(trades) ? trades : []).map((trade) => {
    const normalized = normalizeTrade(trade);
    if (!normalized) return null;
    return { ...normalized, rawType: String(trade?.tradeType || trade?.type || '').trim() };
  }).filter(Boolean);
  const active = all.filter((trade) => !trade.canceled && (!wantType || trade.rawType === wantType));

  const subject = {
    area: parseArea(subjectInput.area),
    buildYear: parseYear(subjectInput.buildYear),
    floor: subjectInput.floor === '' || subjectInput.floor === null || subjectInput.floor === undefined ? null : parseFloor(subjectInput.floor),
  };
  const hasField = subject.area > 0 || subject.buildYear > 0 || subject.floor !== null;
  const base = {
    available: false,
    count: 0,
    avgWon: 0,
    medianWon: 0,
    minWon: 0,
    maxWon: 0,
    level: 'none',
    levelLabel: '',
    appliedLabel: '',
    relaxed: false,
    sufficient: false,
    buildYearInferred: Boolean(options.inferredBuildYear && subject.buildYear > 0),
    appliedFields: { area: subject.area > 0, buildYear: subject.buildYear > 0, floor: subject.floor !== null },
    subject,
    type: wantType || 'all',
    note: '',
    reason: '',
    samples: [],
  };
  if (!hasField) {
    return { ...base, reason: '물건 전용면적·건축년도·층 중 하나를 입력하면 유사 거래를 찾습니다.' };
  }
  if (!active.length) {
    return { ...base, reason: '해당 유형의 계약해제 제외 실거래 표본이 없어 유사 거래를 찾지 못했습니다.' };
  }

  // subject에 값이 없는 항목으로는 완화 단계가 달라지지 않으므로 중복 단계는 건너뛴다.
  let chosen = null;
  let matched = [];
  let triedLabels = [];
  const canRelaxAge = subject.buildYear > 0;
  const canRelaxFloor = subject.floor !== null;
  for (const level of SIMILAR_LEVELS) {
    if (level.key === 'relaxed' && !canRelaxFloor && !canRelaxAge) continue;
    if (level.key === 'relaxed' && canRelaxFloor && !canRelaxAge) {
      // 연식 미입력 시 완화 단계는 층 제외 + 면적 ±15%만 적용
    }
    const candidates = matchSimilarTrades(active, subject, level);
    triedLabels.push(similarAppliedLabel(level, subject));
    if (!chosen) {
      chosen = level;
      matched = candidates;
    }
    if (candidates.length >= SIMILAR_MIN_SAMPLE) {
      chosen = level;
      matched = candidates;
      break;
    }
    if (!chosen || candidates.length > matched.length) {
      chosen = level;
      matched = candidates;
    }
  }

  const prices = matched.map((t) => t.priceWon).sort((a, b) => a - b);
  const avgWon = prices.length ? Math.round(prices.reduce((sum, n) => sum + n, 0) / prices.length) : 0;
  const medianWon = prices.length ? Math.round(median(prices)) : 0;
  const appliedLabel = similarAppliedLabel(chosen, subject);
  const relaxed = chosen.key !== 'strict';
  const sufficient = matched.length >= SIMILAR_MIN_SAMPLE;
  const missing = [];
  if (!(subject.area > 0)) missing.push('전용면적');
  if (!(subject.buildYear > 0)) missing.push('건축년도');
  if (subject.floor === null) missing.push('층');
  const missingNote = missing.length ? `${missing.join('·')} 정보가 없어 해당 조건은 제외했습니다.` : '';
  const inferredNote = base.buildYearInferred ? `건축연도는 같은 건물 실거래에서 ${subject.buildYear}년으로 추정했습니다.` : '';
  const extraNote = [inferredNote, missingNote].filter(Boolean).join(' ');
  let note;
  if (!matched.length) {
    note = `조건(${appliedLabel})에 맞는 유사 실거래가 없습니다. ${extraNote}`.trim();
  } else if (relaxed) {
    note = `엄격 조건(면적 ±10%·연식 ±5년·층 ±1)에 맞는 거래가 ${SIMILAR_MIN_SAMPLE}건 미만이라 완화 조건(${appliedLabel})으로 찾았습니다. ${sufficient ? '참고용 제안입니다.' : `표본 ${matched.length}건뿐이라 참고용입니다.`} ${extraNote}`.trim();
  } else if (!sufficient) {
    note = `조건(${appliedLabel})에 맞는 거래가 ${matched.length}건뿐이라 참고용입니다. ${extraNote}`.trim();
  } else {
    note = `조건(${appliedLabel})에 맞는 실거래 ${matched.length}건 기준입니다. ${extraNote}`.trim();
  }

  return {
    ...base,
    available: matched.length > 0,
    count: matched.length,
    avgWon,
    medianWon,
    minWon: prices.length ? prices[0] : 0,
    maxWon: prices.length ? prices[prices.length - 1] : 0,
    level: chosen.key,
    levelLabel: chosen.label,
    appliedLabel,
    relaxed,
    sufficient,
    note,
    reason: matched.length ? '' : note,
    samples: matched.slice(0, 5).map((t) => ({
      priceWon: t.priceWon,
      area: Math.round(t.area * 100) / 100,
      floor: t.floor,
      buildYear: t.buildYear,
      umdNm: t.umdNm,
    })),
  };
}

function nearShare(values, center, tolerance) {
  if (!Array.isArray(values) || !values.length) return null;
  if (!(center > 0)) return null;
  const low = center * (1 - tolerance);
  const high = center * (1 + tolerance);
  const near = values.filter((v) => v >= low && v <= high).length;
  return near / values.length;
}

// 현재 물건의 가격·전용면적이 동네 주력 분포에서 크게 벗어난 정도를 판단한다.
// tolerance 바깥 표본 비중이 10% 미만이면 미스매치 주의로 본다.
function checkDemandMismatch(summary, subject = {}) {
  const warnings = [];
  if (!summary || !summary.validCount) {
    return { priceShare: null, areaShare: null, priceMismatch: false, areaMismatch: false, warnings };
  }
  const price = Number(subject.priceWon || 0);
  const area = Number(subject.area || 0);
  let priceShare = null;
  let areaShare = null;

  if (price > 0 && Array.isArray(summary.filteredPrices) && summary.filteredPrices.length) {
    priceShare = nearShare(summary.filteredPrices, price, 0.2);
    if (summary.sufficient && priceShare !== null && priceShare < 0.1) {
      warnings.push(`가격대 미스매치 주의: 이 물건의 ${subject.priceLabel || '기준가'} 기준 최근 거래 표본의 10% 미만 구간입니다(주력 ${summary.priceMode?.label || '-'} · 중간값 ${Math.round(summary.medianPriceWon || 0).toLocaleString('ko-KR')}원).`);
    }
  }
  if (area > 0 && Array.isArray(summary.filteredAreas) && summary.filteredAreas.length) {
    areaShare = nearShare(summary.filteredAreas, area, 0.15);
    if (summary.sufficient && areaShare !== null && areaShare < 0.1) {
      warnings.push(`전용면적 미스매치 주의: ${area}㎡는 이 동네 주력 면적대(${summary.areaMode?.label || '-'})와 거리가 있습니다.`);
    }
  }
  return {
    priceShare,
    areaShare,
    priceMismatch: warnings.some((w) => w.startsWith('가격대')),
    areaMismatch: warnings.some((w) => w.startsWith('전용면적')),
    warnings,
  };
}

function formatYmd(d) {
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// endYmd(포함) 기준으로 과거 count개월 목록을 오래된 달 → 최신 달 순으로 반환.
function recentMonths(endYmd, count = 12) {
  const months = Math.max(1, Math.round(Number(count) || 12));
  const match = String(endYmd || '').match(/^(\d{4})(\d{2})$/);
  if (!match) return [];
  const endYear = Number(match[1]);
  const endMonth = Number(match[2]);
  if (endMonth < 1 || endMonth > 12) return [];
  const list = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(endYear, endMonth - 1 - i, 1));
    list.push(formatYmd(d));
  }
  return list;
}

// 한국시간(KST) 기준 직전 완료 월(YYYYMM). 이번 달은 집계가 덜 됐을 수 있어 제외한다.
function defaultEndYmd(now = Date.now()) {
  const kst = new Date(now + 9 * 3600 * 1000);
  const prev = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() - 1, 1));
  return formatYmd(prev);
}

module.exports = {
  ACTIVITY_THRESHOLD,
  MODERATE_THRESHOLD,
  MIN_SAMPLE,
  SIMILAR_MIN_SAMPLE,
  PRICE_BINS,
  AREA_BINS,
  AGE_BINS,
  SIMILAR_LEVELS,
  LEVEL_LABELS,
  parseDealAmountWon,
  parseArea,
  parseYear,
  parseFloor,
  isCanceledDeal,
  percentile,
  outlierBounds,
  ageBinKey,
  ageDistribution,
  summarizeActivity,
  summarizeByType,
  summarizeUmdList,
  filterByUmd,
  inferBuildYearFromTrades,
  findSimilarTrades,
  checkDemandMismatch,
  recentMonths,
  defaultEndYmd,
};
