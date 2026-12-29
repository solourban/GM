/**
 * 경매 물건 동일성(법원·사건번호·물건번호)과 비율 계산 공용 규칙.
 *
 * 법원경매정보의 한 사건에는 여러 물건(물건번호 dspslGdsSeq / 목록 maemulSer)이
 * 들어갈 수 있다. 사건번호만으로는 개별 물건을 식별할 수 없으므로 후보 목록,
 * 기본정보 조회, 권리분석, 저장 후보를 연결할 때는 항상 물건번호까지 함께 본다.
 */

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeItemNo(value) {
  const raw = clean(value);
  if (!raw) return '';
  const digits = raw.replace(/^[^0-9]+|[^0-9]+$/g, '');
  if (!/^\d{1,3}$/.test(digits)) return '';
  const n = Number(digits);
  if (!Number.isFinite(n) || n < 1) return '';
  return String(n);
}

function normalizeCaseNo(value) {
  const raw = clean(value).replace(/\s+/g, '');
  if (!raw) return '';
  const matched = raw.match(/((?:19|20)\d{2})타경(\d{1,10})/);
  if (matched) return `${matched[1]}타경${matched[2]}`;
  return raw;
}

function normalizeCourtKey(value) {
  return clean(value).replace(/\s+/g, '').replace(/지방법원법원/g, '지방법원');
}

function itemKey({ court, caseNo, itemNo } = {}) {
  const courtKey = normalizeCourtKey(court);
  const caseKey = normalizeCaseNo(caseNo);
  const seq = normalizeItemNo(itemNo);
  if (!caseKey) return '';
  return `${courtKey}|${caseKey}${seq ? `#${seq}` : ''}`;
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

function minBidRatePct(appraisal, minBid) {
  const a = Number(String(appraisal ?? '').replace(/[^0-9.-]/g, ''));
  const m = Number(String(minBid ?? '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(m) || m <= 0) return 0;
  return round1((m / a) * 100);
}

function discountRatePct(appraisal, minBid) {
  const a = Number(String(appraisal ?? '').replace(/[^0-9.-]/g, ''));
  const m = Number(String(minBid ?? '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(m) || m <= 0) return 0;
  return round1(((a - m) / a) * 100);
}

// 대법원 경매정보의 yuchalCnt(목록)·dspslDxdyDnum(사건내역)·flbdNcnt(물건상세)는
// 모두 유찰횟수(이미 유찰된 횟수)를 뜻한다. 예: 2024타경114426 물건1은 목록 yuchalCnt=1,
// 물건상세 flbdNcnt=1, 사건내역 dspslDxdyDnum=1 — 세 값 모두 1회다(0회가 아니다).
function failCountFromOfficialField(value) {
  const n = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/**
 * 조회 결과가 요청한 물건과 같은 물건인지 확인한다.
 * expected: { court, caseNo, itemNo }
 * fetched:  { court, caseNo, selectedItemNo, itemCount, itemSelectionRequired }
 * 반환 status: matched | mismatch | unconfirmed
 */
function verifyItemIdentity(expected = {}, fetched = {}) {
  const reasons = [];
  const expCase = normalizeCaseNo(expected.caseNo);
  const gotCase = normalizeCaseNo(fetched.caseNo);
  const expCourt = normalizeCourtKey(expected.court);
  const gotCourt = normalizeCourtKey(fetched.court);

  if (!gotCase && !fetched.selectedItemNo && !(Number(fetched.itemCount) > 0)) {
    return { status: 'unconfirmed', matched: false, reasons: ['조회 결과가 없습니다.'], expectedItemNo: normalizeItemNo(expected.itemNo), resolvedItemNo: '' };
  }
  if (expCase && gotCase && expCase !== gotCase) {
    reasons.push(`사건번호가 다릅니다(요청 ${expCase} / 조회 ${gotCase}).`);
  }
  if (expCourt && gotCourt && expCourt !== gotCourt && !expCourt.includes(gotCourt) && !gotCourt.includes(expCourt)) {
    reasons.push(`법원이 다릅니다(요청 ${expCourt} / 조회 ${gotCourt}).`);
  }
  if (reasons.length) {
    return { status: 'mismatch', matched: false, reasons, expectedItemNo: normalizeItemNo(expected.itemNo), resolvedItemNo: normalizeItemNo(fetched.selectedItemNo) };
  }

  const expItem = normalizeItemNo(expected.itemNo);
  const gotItem = normalizeItemNo(fetched.selectedItemNo);
  const itemCount = Number(fetched.itemCount || 0);

  if (expItem) {
    if (!gotItem) {
      return {
        status: 'unconfirmed',
        matched: false,
        reasons: [itemCount > 1 ? `물건번호 ${expItem} 조회를 요청했지만 조회 결과의 물건번호가 확정되지 않았습니다.` : '조회 결과에서 물건번호를 확인하지 못했습니다.'],
        expectedItemNo: expItem,
        resolvedItemNo: '',
      };
    }
    if (expItem !== gotItem) {
      return {
        status: 'mismatch',
        matched: false,
        reasons: [`물건번호가 다릅니다(요청 ${expItem} / 조회 ${gotItem}).`],
        expectedItemNo: expItem,
        resolvedItemNo: gotItem,
      };
    }
    return { status: 'matched', matched: true, reasons: [], expectedItemNo: expItem, resolvedItemNo: gotItem };
  }

  if (fetched.itemSelectionRequired || itemCount > 1) {
    return {
      status: 'unconfirmed',
      matched: false,
      reasons: [`다물건 사건(물건 ${itemCount || '?'}개)입니다. 물건번호를 선택해야 개별 물건으로 확인됩니다.`],
      expectedItemNo: '',
      resolvedItemNo: gotItem,
    };
  }

  return { status: 'matched', matched: true, reasons: [], expectedItemNo: '', resolvedItemNo: gotItem || (itemCount === 1 ? '1' : '') };
}

module.exports = {
  clean,
  normalizeItemNo,
  normalizeCaseNo,
  normalizeCourtKey,
  itemKey,
  minBidRatePct,
  discountRatePct,
  failCountFromOfficialField,
  verifyItemIdentity,
};
