const assert = require('assert');

const { __test } = require('../src/dateRecommendations');

const payload = __test.buildPayload({
  cortOfcCd: 'B000410',
  startYmd: '20260606',
  endYmd: '20260613',
  usage: 'all',
  maxBidRate: '1',
  pageNo: 1,
  useUsage: false,
  useRate: false,
});

assert.strictEqual(
  payload.dma_srchGdsDtlSrchInfo.cortStDvs,
  '1',
  'date recommendations must search by selected court, not by location defaults'
);
assert.strictEqual(
  payload.dma_srchGdsDtlSrchInfo.cortOfcCd,
  'B000410',
  'selected court code must be passed to the court auction search payload'
);

const extracted = __test.extractItems({
  json: {
    data: {
      dlt_srchResult: [
        {
          boCd: 'B000410',
          srnSaNo: '2024타경120591',
          maemulAddr: '부산광역시 A',
          maemulUtilCd: '03',
          gamevalAmt: '100000000',
          notifyMinmaePrice1: '50000000',
          notifyMinmaePriceRate1: '50',
          yuchalCnt: '2',
          maeGiil: '20260610',
        },
        {
          boCd: 'B000410',
          srnSaNo: '2024타경120591',
          maemulAddr: '부산광역시 B',
          maemulUtilCd: '03',
          gamevalAmt: '100000000',
          notifyMinmaePrice1: '50000000',
          notifyMinmaePriceRate1: '50',
          yuchalCnt: '2',
          maeGiil: '20260610',
        },
      ],
    },
  },
}, '부산지방법원', 'B000410');

assert.strictEqual(extracted.rawCount, 2, 'fixture must include duplicate raw rows');
assert.strictEqual(extracted.duplicateCount, 1, 'same court and case number should be counted as a duplicate');
assert.strictEqual(extracted.items.length, 1, 'same court and case number should render once');
assert.strictEqual(extracted.items[0].invalid, false, 'matching court code item is valid');
assert.strictEqual(extracted.items[0].invalidReason, '', 'valid item must not carry a court verification failure reason');

const rejectedExtract = __test.extractItems({
  json: {
    data: {
      dlt_srchResult: [
        {
          boCd: 'B000999',
          srnSaNo: '2024타경120592',
          maemulAddr: '부산광역시 C',
          maemulUtilCd: '03',
          gamevalAmt: '100000000',
          notifyMinmaePrice1: '50000000',
          yuchalCnt: '2',
          maeGiil: '20260610',
        },
      ],
    },
  },
}, '부산지방법원', 'B000410');
assert.strictEqual(rejectedExtract.items.length, 0, 'court code mismatch is rejected');
assert.ok(rejectedExtract.rejected.length >= 1 && rejectedExtract.rejected[0].includes('법원 검증 실패'), 'rejected item reports the court verification failure reason');
assert.strictEqual(__test.canonicalDateItemKey(extracted.items[0]), 'B000410|2024타경120591');

assert.strictEqual(
  __test.hasReachableEmptyDateResult({ attempts: [{ ok: true, status: 200, rawCount: 0, count: 0, rawHasCaseNo: false }] }),
  true,
  'empty court/date results should be treated as reachable empty results, not gateway failures'
);
assert.strictEqual(
  __test.hasReachableEmptyDateResult({ attempts: [{ ok: true, status: 200, rawCount: 1, count: 0, rawHasCaseNo: true }] }),
  false,
  'raw items that fail strict verification must not be downgraded to empty results'
);

console.log('date recommendations regression guard passed');
