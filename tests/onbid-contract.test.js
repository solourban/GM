const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const server = fs.readFileSync(path.join(ROOT, 'src', 'server.js'), 'utf8');
const front = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-onbid-entry.js'), 'utf8');

function fail(message) {
  console.error(`Onbid contract guard failed: ${message}`);
  process.exit(1);
}

function requireIncludes(source, needle, label) {
  if (!source.includes(needle)) fail(`${label} is missing.`);
}

function sectionBetween(source, startNeedle, endNeedle, label) {
  const start = source.indexOf(startNeedle);
  if (start === -1) fail(`${label} start marker is missing.`);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  if (end === -1) fail(`${label} end marker is missing.`);
  return source.slice(start, end);
}

requireIncludes(server, 'req.query.query || req.query.keyword', 'keyword alias support');
requireIncludes(server, 'onbidCltrNm: query', 'Onbid keyword forwarding to item name parameter');
requireIncludes(server, 'req.query.sido || req.query.lctnSdnm', 'sido alias support');
requireIncludes(server, 'req.query.signgu || req.query.lctnSggnm', 'signgu alias support');
requireIncludes(server, 'bidPrdYmdStart: bidStart', 'bid start forwarding');
requireIncludes(server, 'bidPrdYmdEnd: bidEnd', 'bid end forwarding');
requireIncludes(server, "resultType: 'json'", 'Onbid JSON response forwarding');
requireIncludes(server, 'ONBID_DEFAULT_PRPT_DIV_CD', 'Onbid default property type forwarding');
requireIncludes(server, 'pvctTrgtYn', 'Onbid private-contract flag forwarding');
requireIncludes(server, 'numberInRange(req.query.numOfRows, ONBID_NUM_OF_ROWS_DEFAULT, ONBID_NUM_OF_ROWS_MIN, ONBID_NUM_OF_ROWS_MAX)', 'Onbid numOfRows range (1~100, default 20)');
requireIncludes(server, 'numberInRange(req.query.pageNo, ONBID_PAGE_NO_MIN, ONBID_PAGE_NO_MIN, ONBID_PAGE_NO_MAX)', 'Onbid pageNo range (1~1000)');
requireIncludes(server, 'ONBID_NUM_OF_ROWS_DEFAULT = 20', 'Onbid numOfRows default 20');
requireIncludes(server, 'ONBID_NUM_OF_ROWS_MAX = 100', 'Onbid numOfRows max 100');
requireIncludes(server, 'ONBID_PAGE_NO_MAX = 1000', 'Onbid pageNo max 1000');
requireIncludes(server, 'ONBID_PRPT_DIV_CD_ALLOWLIST', 'Onbid property type code allowlist');
requireIncludes(server, "ONBID_PVCT_TRGT_VALUES = new Set(['N', 'Y', 'ALL'])", 'Onbid pvctTrgtYn N/Y/ALL options');
requireIncludes(server, 'parseOnbidPrptDivCd', 'Onbid prptDivCd whitelist parser');
requireIncludes(server, 'parseOnbidPvctTrgtYn', 'Onbid pvctTrgtYn parser');
requireIncludes(server, 'fetchOnbidListPages', 'Onbid list fetch with N+Y merge');
requireIncludes(server, 'rawCount,', 'Onbid rawCount response field');
requireIncludes(server, 'filteredOutCount,', 'Onbid filteredOutCount response field');
requireIncludes(server, 'totalPages,', 'Onbid totalPages response field');
requireIncludes(server, 'cltrMngNo: cltrNo', 'list/detail cltr alias');
requireIncludes(server, 'pbctCdtnNo: pbctNo', 'list/detail pbct alias');
requireIncludes(server, 'onbidCltrno', 'Onbid original item number preservation');
requireIncludes(server, 'onbidPbancNo', 'Onbid original notice number preservation');
requireIncludes(server, 'detail: items[0] || null', 'detail response alias');
requireIncludes(server, 'safeOnbidDiagnostic', 'safe Onbid upstream diagnostic helper');
requireIncludes(server, 'createOnbidUpstreamError', 'Onbid upstream error wrapper');
requireIncludes(server, 'diagnostic: onbidQueryDiagnostic(filters, items, totalCount, queryMeta)', 'safe Onbid success diagnostic');
requireIncludes(server, 'filteredOutCount > 0', 'Onbid diagnostic filtered count notice');
requireIncludes(server, "return res.status(502).json(errorBody(req, '온비드 목록 조회 중 오류가 발생했습니다.', { upstream: safeOnbidDiagnostic(e) }))", 'safe list error response with diagnostic');
requireIncludes(server, "return res.status(502).json(errorBody(req, '온비드 상세 조회 중 오류가 발생했습니다.', { upstream: safeOnbidDiagnostic(e) }))", 'safe detail error response with diagnostic');

const onbidRoutes = sectionBetween(server, "app.get('/api/onbid/items'", "app.post('/api/fetch'", 'Onbid routes');
if (/detail\s*:\s*e\.message/.test(onbidRoutes)) fail('Onbid routes must not expose e.message as detail.');

requireIncludes(front, "params.set('cltrNo'", 'frontend detail cltr param');
requireIncludes(front, "params.set('pbctNo'", 'frontend detail pbct param');
requireIncludes(front, 'data.detail || data.item || {}', 'frontend detail/item response fallback');
requireIncludes(front, "['cltrMngNo', 'cltrNo'", 'frontend cltr field alias');
requireIncludes(front, 'renderUpstreamDiagnostic', 'frontend Onbid upstream diagnostic rendering');
requireIncludes(front, 'renderDiagnosticNote', 'frontend Onbid success diagnostic rendering');
requireIncludes(front, 'data-onbid-action="sample-search"', 'frontend Onbid sample search action');
requireIncludes(front, 'resetSearchState', 'frontend Onbid clear filters action');
requireIncludes(front, "params.set('pageNo', String(pageNo))", 'frontend Onbid pageNo forwarding');
requireIncludes(front, "params.set('numOfRows', String(numOfRows))", 'frontend Onbid numOfRows forwarding');
requireIncludes(front, 'data-onbid-field="pvctTrgtYn"', 'frontend Onbid pvctTrgtYn filter control');
requireIncludes(front, 'data-onbid-field="prptDivCd"', 'frontend Onbid prptDivCd filter control');
requireIncludes(front, 'data-onbid-field="numOfRows"', 'frontend Onbid numOfRows selector');
requireIncludes(front, 'data-onbid-action="page"', 'frontend Onbid pagination action');
requireIncludes(front, 'data-onbid-pagination=', 'frontend Onbid pagination block');
requireIncludes(front, '같은 소재지/물건이 몰릴 때는 시·도나 기간을 좁히거나 다음 페이지로 넘기세요', 'frontend Onbid pagination guidance copy');
requireIncludes(front, 'normalizeNumOfRows', 'frontend Onbid numOfRows normalization');
requireIncludes(front, 'normalizePvctTrgt', 'frontend Onbid pvctTrgtYn normalization');
requireIncludes(front, 'normalizePrptDiv', 'frontend Onbid prptDivCd normalization');
requireIncludes(front, 'pageNo: 1,', 'frontend Onbid pageNo state');
requireIncludes(front, 'numOfRows: DEFAULT_NUM_OF_ROWS,', 'frontend Onbid numOfRows state');
requireIncludes(front, 'pvctTrgtYn: \'N\',', 'frontend Onbid pvctTrgtYn state');
requireIncludes(front, 'prptDivCd: \'\',', 'frontend Onbid prptDivCd state');

console.log('Onbid contract guard passed.');
