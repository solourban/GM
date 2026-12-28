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

const LEVEL_LABELS = Object.freeze({ active: '활발', moderate: '보통', low: '저조' });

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
  return {
    type: String(trade.tradeType || trade.type || '').trim(),
    priceWon,
    area: parseArea(trade.area),
  };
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
    priceBins: distribution([], PRICE_BINS),
    areaBins: distribution([], AREA_BINS),
    bounds: { priceLow: null, priceHigh: null, areaLow: null, areaHigh: null },
    filteredPrices: [],
    filteredAreas: [],
  };
}

function summarizeActivity(trades, options = {}) {
  const months = Math.max(1, Math.round(Number(options.months) || 12));
  const normalized = (Array.isArray(trades) ? trades : []).map(normalizeTrade).filter(Boolean);
  if (!normalized.length) return emptySummary(months);

  const priceBounds = outlierBounds(normalized.map((t) => t.priceWon), 0.05);
  const areaBounds = outlierBounds(normalized.map((t) => t.area).filter((a) => a > 0), 0);
  const valid = normalized.filter((trade) => {
    if (trade.priceWon < priceBounds.low || trade.priceWon > priceBounds.high) return false;
    if (trade.area > 0 && (trade.area < areaBounds.low || trade.area > areaBounds.high)) return false;
    return true;
  });
  if (!valid.length) return emptySummary(months);

  const prices = valid.map((t) => t.priceWon).sort((a, b) => a - b);
  const areas = valid.map((t) => t.area).filter((a) => a > 0).sort((a, b) => a - b);
  const priceBins = distribution(prices, PRICE_BINS);
  const areaBins = distribution(areas, AREA_BINS);
  const priceMode = modeOf(priceBins);
  const areaMode = modeOf(areaBins);
  const annualizedCount = Math.round((valid.length * 12) / months);
  const annualizedRawCount = Math.round((normalized.length * 12) / months);
  const level = levelForAnnualized(annualizedCount);

  return {
    totalRaw: normalized.length,
    validCount: valid.length,
    excludedCount: normalized.length - valid.length,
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
    priceBins,
    areaBins,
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

function summarizeByType(trades, options = {}) {
  const list = Array.isArray(trades) ? trades : [];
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
  PRICE_BINS,
  AREA_BINS,
  LEVEL_LABELS,
  parseDealAmountWon,
  parseArea,
  percentile,
  outlierBounds,
  summarizeActivity,
  summarizeByType,
  checkDemandMismatch,
  recentMonths,
  defaultEndYmd,
};
