const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const core = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-core.js'), 'utf8');
const docAnalyze = fs.readFileSync(path.join(ROOT, 'public', 'app-v2-doc-analyze.js'), 'utf8');

// 1) 입력 중에는 분석 실행 버튼 상태만 즉시 갱신한다.
assert(core.includes('function syncAnalyzeButtonState()'), '입력 중 실행 버튼 상태 동기화 함수가 있어야 한다.');
assert(/root\.addEventListener\('input'[\s\S]{0,400}syncAnalyzeButtonState\(\);/.test(core), 'input 이벤트에서 실행 버튼 상태를 갱신해야 한다.');

// 2) blur(change) 때 전체 카드를 다시 그리면 이어진 '권리분석 실행' 클릭이 사라진다.
const changeSection = core.slice(core.indexOf("root.addEventListener('change'"), core.indexOf("function bindGlobal()"));
assert(changeSection.length > 0, 'change 핸들러 구간을 찾을 수 있어야 한다.');
const manualChangeIndex = changeSection.lastIndexOf("event.target.closest('[data-manual-path]')");
assert(manualChangeIndex > 0, '수동 입력 change 핸들러가 있어야 한다.');
const manualChangeTail = changeSection.slice(manualChangeIndex);
assert(!/renderResults\s*\(/.test(manualChangeTail), '수동 입력 change 핸들러는 카드를 다시 그리지 않아야 한다.');
assert(manualChangeTail.includes('syncAnalyzeButtonState()'), 'change 핸들러도 버튼 상태만 맞춘다.');

// 3) 분석 결과 카드는 리스크 단계에 속하므로 분석 후 해당 단계로 이동해야 보인다.
assert(core.includes("window.__auctionWorkflowShell.moveTo('risk')"), '분석 완료 후 리스크 단계로 이동해야 결과가 숨겨지지 않는다.');
assert(core.includes('options.keepStep !== true && (state.report || state.analyzeError)'), '성공·실패 모두 결과 카드가 보이는 단계로 이동한다(확인 체크 재분석은 입력 단계 유지).');

// 4) 문서 분석은 PDF·텍스트 오류 시 텍스트 입력으로 포커스를 옮긴다.
assert(docAnalyze.includes("data.fallback?.mode === 'text'"), 'PDF 오류 폴백 안내가 유지되어야 한다.');
assert(docAnalyze.includes('20MB 이하'), '업로드 크기 안내 문구가 유지되어야 한다.');

console.log('Step flow UX regression guard passed.');
