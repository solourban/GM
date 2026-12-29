const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const bulk = read('public/app-v2-bulk-tab.js');
const workflow = read('public/app-v2-workflow-shell.js');
const allocation = read('public/app-v2-allocation.js');
const copySummary = read('public/app-v2-copy-summary.js');
const finalCopy = read('public/app-v2-final-copy-bridge.js');
const finalJudgment = read('public/app-v2-final-judgment.js');
const confidence = read('public/app-v2-confidence.js');
const syncStatus = read('public/app-v2-case-sync-status.js');
const dateSource = read('public/app-v2-date-source.js');
const candidateStack = read('public/app-v2-candidate-stack.js');
const bidPlan = read('public/app-v2-bid-plan.js');
const molit = read('public/app-v2-molit-trades.js');
const validate = read('public/app-v2-validate.js');
const tabGuard = read('public/app-v2-tab-scope-guard.js');
const persist = read('public/app-v2-persist.js');
const pick = read('public/app-v2-pick.js');
const server = read('src/server.js');
const essentialDocs = read('public/app-v2-essential-documents.js');

// 1) 일괄조회: 0.7초 주기 전체 innerHTML 교체 제거 + 입력 중 DOM 교체 금지
assert(!bulk.includes('setInterval(upsert, 700)'), 'bulk tab must not rerender on a 700ms interval');
assert(bulk.includes('function syncFormState()'), 'bulk tab should read form state separately');
assert(bulk.includes("const editing = Boolean(active && panel.contains(active) && (active.id === 'v2BulkCases' || active.id === 'v2BulkCourt'));"), 'bulk tab must detect typing input');
assert(bulk.includes("if (!hasCard || (!editing && panel.dataset.bulkCardSignature !== cardSig))"), 'bulk tab must skip panel rewrite while editing or unchanged');
assert(bulk.includes("if (!rootHasResult || resultsHtml !== lastResultsHtml)"), 'bulk results should rerender only when content changes');
assert(bulk.includes("window.setTimeout(upsert, 320);"), 'bulk tab should render on tab switch');

// 2) 공통 재렌더 루프: 워크플로 셸 시그니처 가드 + 재진입 방지 + 관련 변이만 처리
assert(workflow.includes('function shellSignature()'), 'workflow shell should compare a shell signature');
assert(workflow.includes('let applying = false;'), 'workflow shell should guard re-entrancy');
assert(workflow.includes('card.dataset.shellSignature !== nextSignature'), 'workflow shell should rewrite only when signature changes');
assert(workflow.includes("if (notifyKey !== lastNotifyKey)"), 'workflow shell should notify only on visible step change');
assert(workflow.includes('const relevant = records.some((record) => Array.from(record.addedNodes || []).some(isResultCard)'), 'workflow observer should ignore non-card mutations');
assert(workflow.includes("notifyStepChange('apply-shell')"), 'workflow shell keep apply-shell notification contract');

[
  [allocation, 'lastAllocationHtml', 'allocation'],
  [copySummary, 'lastCopyCardHtml', 'copy summary'],
  [confidence, 'lastConfidenceHtml', 'confidence'],
  [syncStatus, 'lastSyncHtml', 'case sync status'],
  [finalJudgment, 'lastFinalHtml', 'final judgment'],
  [dateSource, 'lastSourceHtml', 'date source'],
  [candidateStack, 'lastStackHtml', 'candidate stack'],
  [molit, 'lastInsertedHtml', 'molit trades'],
].forEach(([source, needle, label]) => {
  assert(source.includes(needle), `${label} card should compare rendered html/signature before rewriting DOM`);
});
assert(bidPlan.includes('card.dataset.calcSignature === calcSignature'), 'bid plan should skip recalculation when state unchanged');
assert(bidPlan.includes('if (el.textContent !== next) el.textContent = next;'), 'bid plan setText should skip identical writes');
assert(bidPlan.includes('simEl.dataset.simHtml !== simHtml'), 'bid plan simulator should rewrite only when changed');
assert(validate.includes('old.dataset.warningHtml !== warningHtml'), 'validate warnings should rewrite only when changed');
assert(validate.includes('if (value.textContent !== nextText) value.textContent = nextText;'), 'tenant count patch should skip identical writes');
assert(tabGuard.includes("if (button.textContent !== '매각기일 후보 초기화') button.textContent = '매각기일 후보 초기화';"), 'tab guard button rename should avoid self-triggering mutations');
assert(tabGuard.includes("if (!statusCard.hidden) statusCard.hidden = true;"), 'tab guard status toggle should avoid self-triggering mutations');
assert(tabGuard.includes('let ticking = false;'), 'tab guard tick should guard re-entrancy');
assert(tabGuard.includes('setInterval(tick, 150)'), 'tab guard interval contract kept');
assert(persist.includes('if (status.textContent !== nextText) status.textContent = nextText;'), 'persist status should skip identical text writes');
assert(persist.includes('s.__persistLastSavedContent === contentKey'), 'persist should skip identical localStorage saves');

// 2-b) 무료 공고문 카드: 자기 자신을 앵커로 잡거나 자기 CHANGE_EVENT로 재진입하던 무한 변이/프리즈 루프 차단
assert(essentialDocs.includes(":not(#${CARD_ID})"), 'essential documents anchor must exclude its own card');
assert(essentialDocs.includes('if (!target || target === existing) return;'), 'essential documents must not anchor to itself');
assert(essentialDocs.includes("if (event?.detail?.source === CARD_ID) return;"), 'essential documents must ignore its own change event');
assert(essentialDocs.includes('let upserting = false;'), 'essential documents upsert must guard re-entrancy');

// 3) 온비드 상세 재시도 + 국토부 활동 조회 동시성·스테일 캐시
assert(server.includes('async function fetchOnbidWithRetry('), 'server should retry onbid detail on transient failure');
assert(server.includes('const ONBID_DETAIL_ATTEMPT_TIMEOUT_MS = 9_000;'), 'onbid detail per-attempt timeout constant');
assert(server.includes('fetchOnbidWithRetry(ONBID_DETAIL_ENDPOINT, detailParams, key, {'), 'onbid detail route should use the retry helper');
assert(server.includes('timeoutMs: ONBID_DETAIL_ATTEMPT_TIMEOUT_MS'), 'onbid detail route should use the per-attempt timeout');
assert(server.includes('const MOLIT_ACTIVITY_CONCURRENCY = 9;'), 'molit activity concurrency raised');
assert(server.includes('function readStaleMolitActivityCache(key)'), 'molit activity should keep a stale fallback cache');
assert(server.includes('stale: true, partial: true'), 'molit activity should mark stale fallback response');

// 4) 오늘의 PICK -> 항상 입찰가 단계로 이동
assert(pick.includes('function focusWorkflowStep(targetStep = \'bid\', options = {})'), 'pick should focus a workflow step deterministically');
assert(pick.includes("focusWorkflowStep('bid', { caseNo, requireCase: false })"), 'already loaded pick case should still move to bid');
assert(pick.includes("focusWorkflowStep('bid', { caseNo });"), 'newly fetched pick case should move to bid after load');
assert(pick.includes("moveTo(step);"), 'pick should call workflow shell moveTo');

// 5) 저장/복사 종합 요약 동기화 + 인수 0원 표기
assert(finalCopy.includes('function bidPlanLines(report)'), 'final copy summary should include latest bid plan snapshot');
assert(finalCopy.includes('window.__auctionBidPlan?.currentSnapshot?.(report)'), 'final copy summary should read the live snapshot');
assert(finalCopy.includes('적용 과세 방식'), 'final copy summary should show trader mode');
assert(finalCopy.includes('건물분 부가가치세(추정)'), 'final copy summary should show building vat');
assert(finalCopy.includes('세후수익: ${signedWon(snapshot.afterTaxProfit)}'), 'final copy summary should show latest after-tax profit');
assert(finalCopy.includes('function summarySignature(summary) {\n    let hash = 5381;'), 'final copy signature must hash full summary');
assert(finalCopy.includes('if (document.activeElement?.id === TEXTAREA_ID) return;'), 'final copy should not steal textarea focus');
assert(finalJudgment.includes('inheritedTotalText: confirmed') && finalJudgment.includes("'미확인'"), 'final judgment should show 0원 only after confirmation, and 미확인 while unconfirmed');
assert(finalJudgment.includes(": '0원'"), 'confirmed zero inherited amount should still show 0원');

console.log('UI rerender/bulk/pick/summary/server-resilience regression guard passed.');
