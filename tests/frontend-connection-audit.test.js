const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const server = fs.readFileSync(path.join(ROOT, 'src', 'server.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
const frontFiles = fs.readdirSync(PUBLIC_DIR).filter((name) => /^app-v2-.*\.js$/.test(name));

function fail(message) {
  console.error(`Frontend connection audit failed: ${message}`);
  process.exit(1);
}

function requireIncludes(source, needle, label) {
  if (!source.includes(needle)) fail(`${label} is missing.`);
}

// 1) public JS가 호출하는 모든 /api 경로가 server.js 라우트로 등록돼 있어야 한다.
const apiPaths = new Map();
frontFiles.forEach((name) => {
  const source = fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8');
  const matches = source.matchAll(/['"`](\/api\/[A-Za-z0-9_./-]+)/g);
  for (const match of matches) {
    const apiPath = match[1].replace(/\.+$/, '');
    if (apiPath === '/api/') continue;
    if (!apiPaths.has(apiPath)) apiPaths.set(apiPath, []);
    apiPaths.get(apiPath).push(name);
  }
});

const expectedApiPaths = [
  '/api/analyze',
  '/api/analyze/pdf',
  '/api/analyze/text',
  '/api/config',
  '/api/courts',
  '/api/data-sources',
  '/api/fetch',
  '/api/health',
  '/api/kakao/maps-sdk.js',
  '/api/location/geocode',
  '/api/molit/trades',
  '/api/onbid/detail',
  '/api/onbid/items',
  '/api/recommendations/by-date',
  '/api/version',
];
expectedApiPaths.forEach((apiPath) => {
  if (!apiPaths.has(apiPath)) fail(`${apiPath} is no longer referenced by any public script.`);
  if (!server.includes(`'${apiPath}'`)) fail(`${apiPath} is called from public JS but has no route in server.js.`);
});
for (const apiPath of apiPaths.keys()) {
  if (!server.includes(`'${apiPath}'`)) fail(`${apiPath} is called from public JS but has no route in server.js.`);
}

// 별칭 경로도 라우트로 유지한다.
['/health', '/api/date/recommendations', '/api/molit/apt-trades', '/api/readiness'].forEach((route) => {
  if (!server.includes(`'${route}'`)) fail(`server route ${route} is missing.`);
});

// 2) index.html이 불러오는 스크립트·스타일·내부 링크 파일이 실제로 존재해야 한다.
const referenced = new Set();
for (const match of indexHtml.matchAll(/(?:src|href)="(\/[^"?#]+)/g)) {
  referenced.add(match[1]);
}
if (!referenced.size) fail('index.html has no local asset references.');
referenced.forEach((ref) => {
  if (ref.startsWith('//')) return;
  const filePath = path.join(PUBLIC_DIR, ref.replace(/^\//, ''));
  if (!fs.existsSync(filePath)) fail(`index.html references missing file ${ref}`);
});
frontFiles.forEach((name) => {
  if (!indexHtml.includes(`/${name}`)) fail(`public script ${name} is not loaded by index.html.`);
});

// 3) 매각기일 추천 오류 안내: 대법원 자동 조회 차단(ipcheck=false)을 일반 실패 문구로 뭉개지 않는다.
const dateSource = fs.readFileSync(path.join(PUBLIC_DIR, 'app-v2-date.js'), 'utf8');
requireIncludes(dateSource, '일시 차단', 'Date recommendations blocked message');
requireIncludes(dateSource, 'ipcheck=false', 'Date recommendations ipcheck detection');
requireIncludes(dateSource, 'PDF·텍스트 분석으로 이어가세요', 'Date recommendations fallback guidance');
const dateRecommendationsSource = fs.readFileSync(path.join(ROOT, 'src', 'dateRecommendations.js'), 'utf8');
requireIncludes(dateRecommendationsSource, "reasonCode: 'IPCHECK_FALSE'", 'Date recommendations blocked reason code');

// 4) 저장 후보·임시 비교 목록 금액 표기: 원화 포맷 헬퍼를 거쳐 표시한다.
const savedSource = fs.readFileSync(path.join(PUBLIC_DIR, 'app-v2-saved-tab.js'), 'utf8');
const candidateSource = fs.readFileSync(path.join(PUBLIC_DIR, 'app-v2-candidate-stack.js'), 'utf8');
requireIncludes(savedSource, '${esc(formatWon(item.minBid))}', 'Saved tab formatted min bid');
requireIncludes(savedSource, '${esc(formatWon(item.appraisal))}', 'Saved tab formatted appraisal');
requireIncludes(candidateSource, '<td>${esc(formatWon(item.minBid))}</td>', 'Candidate stack formatted min bid');
requireIncludes(candidateSource, '<td>${esc(formatWon(item.appraisal))}</td>', 'Candidate stack formatted appraisal');
[savedSource, candidateSource].forEach((source, index) => {
  if (source.includes('item.minBid || formatWon(item.minBid)')) fail(`unformatted minBid fallback still present (${index})`);
});

console.log(`Frontend connection audit passed (${apiPaths.size} API paths ↔ server routes, ${referenced.size} index assets, ${frontFiles.length} scripts).`);
