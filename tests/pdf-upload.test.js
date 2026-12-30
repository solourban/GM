const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FIXTURE_PDF = path.join(__dirname, 'fixtures', 'sample-auction-notice.pdf');
const PRELOAD = path.join(__dirname, 'fixtures', 'mock-court-block.js');
const PORT = String(4100 + Math.floor(Math.random() * 300));
const BASE_URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(child) {
  const deadline = Date.now() + 20_000;
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${output}`);
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch (_) {
      // 기동 대기
    }
    await sleep(150);
  }
  throw new Error(`server did not start: ${output}`);
}

async function postJson(route, body) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function postPdf(buffer, filename = 'sample-auction-notice.pdf', contentType = 'application/pdf') {
  const res = await fetch(`${BASE_URL}/api/analyze/pdf?filename=${encodeURIComponent(filename)}`, {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      'X-File-Name': encodeURIComponent(filename),
    },
    body: buffer,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function main() {
  const child = spawn(process.execPath, ['-r', PRELOAD, 'src/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT, RATE_LIMIT_MAX: '500', DATE_RATE_LIMIT_MAX: '500', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer(child);

    const pdfBuffer = fs.readFileSync(FIXTURE_PDF);

    // 1) PDF 업로드 → 서버 텍스트 추출 → 기존 분석 입력(raw) 구조로 변환
    const pdfRes = await postPdf(pdfBuffer, 'sample-auction-notice.pdf');
    assert.strictEqual(pdfRes.status, 200, JSON.stringify(pdfRes.data));
    assert.strictEqual(pdfRes.data.ok, true);
    assert.strictEqual(pdfRes.data.extraction.pages, 1);
    assert.strictEqual(pdfRes.data.extraction.source, 'pdf');
    assert.ok(pdfRes.data.extraction.text.includes('매각물건명세서'), '텍스트 추출 결과에 문서 내용이 포함');
    assert.strictEqual(pdfRes.data.document.docType, '매각물건명세서');
    assert.strictEqual(pdfRes.data.document.caseNo, '2024타경110754');
    assert.strictEqual(pdfRes.data.document.court, '서울중앙지방법원');
    assert.strictEqual(pdfRes.data.raw.basic['감정평가액'], '242000000');
    assert.strictEqual(pdfRes.data.raw.basic['최저매각가격'], '8514000');
    assert.strictEqual(pdfRes.data.raw.tenants.length, 1);
    assert.strictEqual(pdfRes.data.raw.tenants[0]['임차인'], '김예슬');
    assert.strictEqual(pdfRes.data.raw.tenants[0]['전입신고일자'], '2022-02-25');
    assert.strictEqual(pdfRes.data.raw.tenants[0]['확정일자'], '2022-02-03');
    assert.strictEqual(Number(pdfRes.data.raw.tenants[0]['보증금']), 267000000);
    assert.ok(Array.isArray(pdfRes.data.warnings) && pdfRes.data.warnings.length >= 1);
    console.log('✓ PDF 업로드 시 텍스트 추출과 문서 파싱이 동작한다');

    // 1-2) 등기부등본(2015년 근저당) PDF에서 권리·임차인까지 추출
    const registryPdf = await postPdf(fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-registry-2015.pdf')), 'sample-registry-2015.pdf');
    assert.strictEqual(registryPdf.status, 200, JSON.stringify(registryPdf.data));
    assert.strictEqual(registryPdf.data.document.docType, '등기부등본');
    assert.strictEqual(registryPdf.data.raw.rights.length, 2);
    assert.strictEqual(registryPdf.data.raw.rights[0]['접수일자'], '2015-06-01');
    assert.strictEqual(registryPdf.data.raw.rights[0]['권리종류'], '근저당권');
    assert.strictEqual(registryPdf.data.raw.rights[0]['권리자'], 'OO은행');
    assert.strictEqual(Number(registryPdf.data.raw.rights[0]['채권금액']), 100000000);
    assert.strictEqual(registryPdf.data.raw.tenants.length, 1);
    assert.strictEqual(registryPdf.data.raw.tenants[0]['임차인'], '김예슬');
    assert.strictEqual(Number(registryPdf.data.raw.basic['최저매각가격']), 200000000);
    const registryAnalyzed = await postJson('/api/analyze', {
      raw: registryPdf.data.raw,
      manual: {
        malso: { date: registryPdf.data.raw.rights[0]['접수일자'], type: registryPdf.data.raw.rights[0]['권리종류'], holder: registryPdf.data.raw.rights[0]['권리자'], amount: String(registryPdf.data.raw.rights[0]['채권금액']) },
        tenants: [{ name: '김예슬', moveIn: registryPdf.data.raw.tenants[0]['전입신고일자'], fixed: registryPdf.data.raw.tenants[0]['확정일자'], deposit: String(registryPdf.data.raw.tenants[0]['보증금']), dividendClaim: '있음', claimDeadlineMet: '충족' }],
        specials: [],
      },
      region: 'seoul',
    });
    assert.strictEqual(registryAnalyzed.status, 200);
    assert.strictEqual(registryAnalyzed.data.result.smallTenantCriteria.effectiveFrom, '2014-01-01');
    assert.strictEqual(registryAnalyzed.data.result.tenants[0]._choi, 32_000_000);
    console.log('✓ 등기부등본 PDF에서 과거 설정일 권리·임차인을 추출해 과거 시행령 표로 분석한다');

    // 2) 추출된 raw + 과거 설정일을 기존 /api/analyze 파이프라인에 전달
    const analyzeRaw = {
      ...pdfRes.data.raw,
      basic: { ...pdfRes.data.raw.basic, 최저매각가격: '200000000' },
    };
    const analyzed = await postJson('/api/analyze', {
      raw: analyzeRaw,
      manual: {
        malso: { date: '2015.06.01', type: '근저당권', holder: 'OO은행', amount: '100000000' },
        tenants: [{ name: '김예슬', moveIn: '2022.02.25', fixed: '2022.02.03', deposit: '70000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
        specials: [],
      },
      region: 'seoul',
    });
    assert.strictEqual(analyzed.status, 200);
    assert.strictEqual(analyzed.data.ok, true);
    const report = analyzed.data.result;
    assert.strictEqual(report.smallTenantCriteria.effectiveFrom, '2014-01-01');
    assert.strictEqual(report.smallTenantCriteria.priorityLimit, 32_000_000);
    assert.strictEqual(report.tenants[0]._choi, 32_000_000);
    assert.ok(report.baedang.allocations.some((entry) => entry.label.includes('소액임차인 최우선변제') && entry.amount === 32_000_000));
    assert.match(report.explanation, /2014\.1\.1\. 시행령/);
    console.log('✓ PDF에서 추출한 raw를 기존 권리분석 파이프라인에 넘기면 과거 설정일 기준표가 적용된다');

    // 3) 텍스트 붙여넣기 엔드포인트 — 등기부등본 권리 추출
    const registryText = [
      '등기사항전부증명서(말소사항 포함)',
      '서울중앙지방법원 2024타경110754',
      '1. 표제부 서울특별시 종로구 관철동',
      '2. 갑구',
      '2020년 5월 1일 소유권이전 제1234호 소유자 홍길동',
      '3. 을구',
      '2015년 6월 1일 근저당권설정 계약을 원인으로 근저당권자 OO은행 채권최고액 금 100,000,000원',
      '2022년 3월 24일 가압류 결정 가압류권자 국민건강보험공단 청구금액 금 5,000,000원',
      '2023년 1월 10일 근저당권설정 근저당권자 다른은행 채권최고액 금 120,000,000원 말소',
    ].join('\n');
    const textRes = await postJson('/api/analyze/text', { text: registryText, filename: 'registry.txt' });
    assert.strictEqual(textRes.status, 200, JSON.stringify(textRes.data));
    assert.strictEqual(textRes.data.ok, true);
    assert.strictEqual(textRes.data.document.docType, '등기부등본');
    assert.strictEqual(textRes.data.raw.caseNo, '2024타경110754');
    assert.strictEqual(textRes.data.raw.court, '서울중앙지방법원');
    assert.strictEqual(textRes.data.raw.rights.length, 2, '말소된 근저당은 제외');
    assert.strictEqual(textRes.data.raw.rights[0]['접수일자'], '2015-06-01');
    assert.strictEqual(textRes.data.raw.rights[0]['권리종류'], '근저당권');
    assert.strictEqual(textRes.data.raw.rights[0]['권리자'], 'OO은행');
    assert.strictEqual(Number(textRes.data.raw.rights[0]['채권금액']), 100000000);
    assert.strictEqual(textRes.data.raw.rights[1]['권리종류'], '가압류');
    console.log('✓ 텍스트 붙여넣기로 등기부등본 권리를 추출한다');

    // 4) 잘못된 PDF / 빈 본문 / 텍스트 오류 처리
    const invalid = await postPdf(Buffer.from('not a pdf'), 'bad.pdf');
    assert.strictEqual(invalid.status, 422);
    assert.strictEqual(invalid.data.ok, false);
    assert.strictEqual(invalid.data.reasonCode, 'PDF_INVALID');
    assert.strictEqual(invalid.data.fallback.mode, 'text');
    assert.ok(invalid.data.fallback.actions.some((action) => action.id === 'paste_text'));

    const plainText = await postPdf(Buffer.from('hello'), 'hello.txt', 'text/plain');
    assert.strictEqual(plainText.status, 400);
    assert.strictEqual(plainText.data.ok, false);
    assert.strictEqual(plainText.data.reasonCode, 'PDF_EMPTY');

    const emptyText = await postJson('/api/analyze/text', { text: '   ' });
    assert.strictEqual(emptyText.status, 400);
    assert.strictEqual(emptyText.data.reasonCode, 'TEXT_EMPTY');
    console.log('✓ 잘못된 PDF·빈 텍스트 오류가 명확한 사유 코드와 폴백을 반환한다');

    // 5) 크롤러 ipcheck=false 차단 시 /api/fetch 응답과 폴백 계약
    const blocked = await postJson('/api/fetch', { jiwonNm: '서울중앙', saYear: '2024', saSer: '110754' });
    assert.strictEqual(blocked.status, 503);
    assert.strictEqual(blocked.data.ok, false);
    assert.strictEqual(blocked.data.reasonCode, 'IPCHECK_FALSE');
    assert.strictEqual(blocked.data.blocked, true);
    assert.strictEqual(blocked.data.retryAfterSeconds, 3600);
    assert.match(blocked.data.error, /차단/);
    assert.ok(blocked.data.diagnosis && Array.isArray(blocked.data.diagnosis.hints));
    assert.strictEqual(blocked.data.fallback.mode, 'pdf_or_text');
    assert.ok(blocked.data.fallback.message.includes('PDF'));
    assert.ok(blocked.data.fallback.message.includes('텍스트'));
    assert.deepStrictEqual(blocked.data.fallback.actions.map((action) => action.id), ['upload_pdf', 'paste_text']);
    assert.strictEqual(blocked.data.raw.status, 'blocked');
    assert.strictEqual(blocked.data.raw.reasonCode, 'IPCHECK_FALSE');
    const serialized = JSON.stringify(blocked.data);
    assert.ok(!serialized.includes('rawApis'), 'internal rawApis must be stripped');
    assert.ok(!Object.prototype.hasOwnProperty.call(blocked.data.raw, 'debug'), 'internal debug must be stripped');
    assert.ok(blocked.data.requestId, 'requestId is present');
    console.log('✓ 크롤러 ipcheck=false 차단 시 /api/fetch가 사유 코드·폴백을 구조화해 반환한다');

    // 6) 일반 실패(사건 없음)도 서버가 죽지 않고 폴백을 반환하는지 — 잘못된 법원 입력은 400
    const unsupported = await postJson('/api/fetch', { jiwonNm: '없는법원', saYear: '2024', saSer: '110754' });
    assert.strictEqual(unsupported.status, 400);
    assert.strictEqual(unsupported.data.ok, false);
    console.log('✓ 잘못된 법원 입력은 기존 400 검증 응답을 유지한다');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 1500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
