const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const front = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-onbid-entry.js'), 'utf8');
const style = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const layout = fs.readFileSync(path.join(ROOT, 'tests', 'tab-results-layout.test.js'), 'utf8');

function fail(message) {
  console.error(`Onbid result layout guard failed: ${message}`);
  process.exit(1);
}

function requireIncludes(source, needle, label) {
  if (!source.includes(needle)) fail(`${label} is missing.`);
}

requireIncludes(front, 'function resultRoot()', 'shared tab result root helper');
requireIncludes(front, 'function renderResultsArea()', 'below-hero onbid result renderer');
requireIncludes(front, 'id="v2OnbidResultCard"', 'Onbid result card id');
requireIncludes(front, 'id="v2OnbidResultArea"', 'Onbid result area id');
requireIncludes(front, 'function renderMobileItems(items)', 'Onbid mobile result card renderer');
requireIncludes(front, 'id="v2OnbidMobileCards"', 'Onbid mobile result card list');
requireIncludes(front, 'v2-onbid-table-wrap', 'Onbid desktop table wrapper');
requireIncludes(front, 'root.innerHTML = renderResultsArea()', 'Onbid result root write');
requireIncludes(front, 'function statusLabel(value)', 'Onbid status code label helper');
requireIncludes(front, 'function formatArea(detail = {})', 'Onbid area formatting helper');
requireIncludes(front, 'data-onbid-action="copy"', 'Onbid cltr number copy action');
requireIncludes(front, 'v2-row-actions', 'Onbid desktop row action grouping');
requireIncludes(front, 'data-onbid-action="sample-search"', 'Onbid sample search button');
requireIncludes(front, 'data-onbid-action="clear-filters"', 'Onbid clear filters button');
requireIncludes(front, 'class="v2-onbid-head"', 'Onbid compact header block');
requireIncludes(front, 'class="v2-onbid-status"', 'Onbid compact status strip');
requireIncludes(front, 'class="v2-step-section v2-onbid-search"', 'Onbid compact search section');
requireIncludes(front, "event.target.closest('.brand')", 'Onbid tab must resync after the logo resets core tabs');
requireIncludes(front, 'renderUpstreamDiagnostic(onbidState.upstream)', 'Onbid error diagnostic display');
requireIncludes(front, 'renderDiagnosticNote(onbidState.diagnostic)', 'Onbid success/empty diagnostic display');
requireIncludes(front, 'function renderFailureChecklist(scope = \'search\')', 'Onbid failure checklist renderer');
requireIncludes(front, '목록 조회 확인 순서', 'Onbid list failure next-step copy');
requireIncludes(front, '상세 조회 확인 순서', 'Onbid detail failure next-step copy');
requireIncludes(front, 'onbidState.detailCltrMngNo = clean(cltrMngNo)', 'Onbid detail retry should preserve item number');
requireIncludes(front, 'data-onbid-action="detail" data-cltr-mng-no="${esc(onbidState.detailCltrMngNo)}"', 'Onbid detail retry action');
requireIncludes(front, 'function filterSummary(filters = onbidState.filters)', 'Onbid filter summary helper');
requireIncludes(front, 'function renderResultState(kind, title, message, options = {})', 'Onbid dedicated result state renderer');
requireIncludes(front, 'function renderPagination(placement = \'bottom\')', 'Onbid pagination renderer');
requireIncludes(front, 'function goToPage(targetPage)', 'Onbid page navigation handler');
requireIncludes(front, 'function normalizeNumOfRows(value)', 'Onbid row count normalizer');
requireIncludes(front, "['0007', '압류재산']", 'Onbid property type option 0007');
requireIncludes(front, "['0010', '국유재산']", 'Onbid property type option 0010');
requireIncludes(front, "['0002', '공유재산']", 'Onbid property type option 0002');
requireIncludes(front, "['0003', '금융권담보재산']", 'Onbid property type option 0003');
requireIncludes(front, "['0005', '기타일반재산']", 'Onbid property type option 0005');
requireIncludes(front, "['Y', '수의계약 가능']", 'Onbid pvctTrgtYn Y option');
requireIncludes(front, "['ALL', '전체 (N+Y)']", 'Onbid pvctTrgtYn ALL option');
requireIncludes(front, "'empty',", 'Onbid empty result state branch');
requireIncludes(front, 'v2-onbid-result-summary', 'Onbid success result summary class');
requireIncludes(front, 'v2-onbid-next-check', 'Onbid detail next-check card');
requireIncludes(front, '공고문·물건명세·입찰보증금을 원문에서 재확인하세요.', 'Onbid detail next-check copy');
requireIncludes(front, 'details class="v2-onbid-raw"', 'Onbid raw detail fields should be collapsed behind a details disclosure');
requireIncludes(layout, 'v2OnbidResultCard', 'tab layout guard must cover Onbid result card');
requireIncludes(style, '.v2-onbid-status {', 'Onbid status strip styles');
requireIncludes(style, 'body .v2-onbid-status {', 'Onbid mobile status strip styles');
requireIncludes(style, '.v2-onbid-head .v2-badge {', 'Onbid badge should not stretch across the card');
requireIncludes(style, '.v2-onbid-state {', 'Onbid state card styles');
requireIncludes(style, '.v2-onbid-state-empty {', 'Onbid empty result state styles');
requireIncludes(style, '.v2-onbid-failure-guide {', 'Onbid failure guide styles');
requireIncludes(style, 'body .v2-onbid-failure-guide {', 'Onbid mobile failure guide styles');
requireIncludes(style, '.v2-onbid-next-check {', 'Onbid next-check card styles');
requireIncludes(style, '.v2-onbid-raw summary {', 'Onbid raw detail disclosure styles');
requireIncludes(style, 'body .v2-onbid-search .v2-input-grid {', 'Onbid mobile search grid should be compact');
requireIncludes(style, 'body .v2-onbid-search .v2-field:nth-child(3) {', 'Onbid keyword field should keep a full-width row');
requireIncludes(front, 'v2-onbid-pagination', 'Onbid pagination block');
requireIncludes(front, 'v2-onbid-page-actions', 'Onbid pagination button grouping');
requireIncludes(front, 'data-onbid-action="page"', 'Onbid pagination button action');
requireIncludes(front, 'data-onbid-pagination="${esc(placement)}"', 'Onbid pagination placement attribute');
requireIncludes(front, "renderPagination('top')", 'Onbid top pagination placement');
requireIncludes(front, "renderPagination('bottom')", 'Onbid bottom pagination placement');
requireIncludes(front, "renderPagination('empty')", 'Onbid empty state pagination placement');
requireIncludes(front, '총 ${esc(pageModel.totalCount.toLocaleString(\'ko-KR\'))}건', 'Onbid total count display');
requireIncludes(front, '이전 페이지', 'Onbid previous page button label');
requireIncludes(front, '다음 페이지', 'Onbid next page button label');
requireIncludes(style, '.v2-onbid-pagination {', 'Onbid pagination styles');
requireIncludes(style, '.v2-onbid-page-meta {', 'Onbid pagination meta styles');
requireIncludes(style, '.v2-onbid-page-actions {', 'Onbid pagination action styles');
requireIncludes(style, 'body .v2-onbid-pagination {', 'Onbid mobile pagination styles');

const panelStart = front.indexOf('function renderPanel()');
const panelEnd = front.indexOf('function syncTab()', panelStart);
if (panelStart === -1 || panelEnd === -1) fail('Cannot locate Onbid renderPanel section.');
const panel = front.slice(panelStart, panelEnd);

if (panel.includes('v2OnbidResultArea') || panel.includes('renderResults()') || panel.includes('renderDetail()')) {
  fail('Onbid result area must not be rendered inside the green input card.');
}

if (panel.includes('v2.1.8.x') || panel.includes('현재 단계')) {
  fail('Onbid input panel should not spend first-screen space on release-stage copy.');
}

console.log('Onbid result layout guard passed.');
