const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, 'public', file), 'utf8');

const core = read('app-v2-core.js');
const bulk = read('app-v2-bulk-tab.js');
const saved = read('app-v2-saved-tab.js');
const stack = read('app-v2-candidate-stack.js');
const date = read('app-v2-date.js');
const dateSource = read('app-v2-date-source.js');
const copySummary = read('app-v2-copy-summary.js');
const finalCopy = read('app-v2-final-copy-bridge.js');

// 1) 일괄조회·저장 후보·임시 비교의 '조회하기'는 공통 fillSearchForm을 거쳐 법원 select까지 맞춘다.
assert(core.includes('function fillSearchForm'), 'core should define fillSearchForm');
assert(core.includes('state.pendingSearchCourt'), 'core should remember desired court while courts load');
assert(core.includes('applySearchCourtSelection(select, state.pendingSearchCourt || state.searchCourt'), 'loadCourts should apply the pending court after async load');
assert(core.includes('runAnalyze, fillSearchForm }'), 'core should expose fillSearchForm');
assert(bulk.includes("window.__auctionV2.fillSearchForm("), 'bulk 단건조회 should use fillSearchForm');
assert(saved.includes("window.__auctionV2.fillSearchForm("), 'saved 후보 조회하기 should use fillSearchForm');
assert(stack.includes("window.__auctionV2.fillSearchForm("), 'candidate stack 조회하기 should use fillSearchForm');
assert(saved.includes('data-court="${esc(item.court || \'\')}"'), 'saved search button should carry court');
assert(date.includes('data-date-search-court='), 'date search button should carry court');
assert(dateSource.includes('const court = clean(button.dataset.dateSearchCourt'), 'date source candidate should capture court');

// 2) 일괄조회 결과 초기화는 textarea DOM 값도 비우고, 형식 오류 행은 원본 입력을 표시한다.
assert(bulk.includes("if (inputEl) inputEl.value = '';"), 'bulk clear should empty textarea DOM value');
assert(bulk.includes("input: item.raw || ''"), 'bulk error rows should keep original input');
assert(bulk.includes("return clean(row?.input || row?.error || '사건번호 확인 필요');"), 'bulk error row should not render bare 타경');
assert(!bulk.includes('`${row?.year || \'\'}타경${row?.serial || \'\'}`);\n  }'), 'old bare 타경 fallback should be gone');

// 3) 복사 상태 문구가 주기적 innerHTML 재작성에도 사라지지 않는다.
assert(copySummary.includes('let copyStatusText'), 'copy summary should keep status in module state');
assert(copySummary.includes('id="v2CopySummaryStatus">${esc(copyStatusText)}'), 'copy summary should render preserved status');
assert(finalCopy.includes('const DEFAULT_STATUS ='), 'final copy should define default status guidance');
assert(finalCopy.includes('id="${STATUS_ID}"'), 'final copy status element should exist in initial render');
assert(finalCopy.includes('renderStatus()'), 'final copy card should always render status block');

console.log('✓ 법원 전환·일괄조회 초기화·오류 행·복사 상태 UI 수정 가드 통과');
