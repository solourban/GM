const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const official = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'official-courts.json'), 'utf8'));
const crawler = require(path.join(ROOT, 'src', 'crawler.js'));

const KEY_ALIASES = {
  // 대법원 공식 cortOfcNm은 부산지방법원 산하 지원을 '동부지원', '부산서부지원'으로 내려준다.
  '동부지원': '부산지방법원 동부지원',
  '부산서부지원': '부산지방법원 서부지원',
};

function crawlerKeyFor(officialName) {
  return KEY_ALIASES[officialName] || officialName;
}

// 1) 공식 60곳과 코드가 1:1로 정확히 일치해야 한다(과거 30곳 불일치 회귀 방지).
assert.strictEqual(official.courts.length, 60, 'official court fixture should contain 60 courts');
assert.strictEqual(Object.keys(crawler.COURT_CODES).length, 60, 'COURT_CODES should contain 60 courts');

official.courts.forEach((court) => {
  const key = crawlerKeyFor(court.name);
  assert.strictEqual(
    crawler.COURT_CODES[key],
    court.code,
    `${key} should map to official code ${court.code} (${court.name})`,
  );
});

const officialCodes = new Set(official.courts.map((court) => court.code));
const mappedCodes = Object.values(crawler.COURT_CODES);
assert.strictEqual(new Set(mappedCodes).size, mappedCodes.length, 'COURT_CODES values should be unique');
mappedCodes.forEach((code) => {
  assert(officialCodes.has(code), `${code} is not an official court office code`);
});

// 2) 과거에 사건 조회 404를 만들던 대표 법원의 코드가 바로잡혔는지 고정한다.
const expected = {
  '천안지원': 'B000283',
  '대전지방법원': 'B000280',
  '청주지방법원': 'B000270',
  '영동지원': 'B000273',
  '충주지원': 'B000271',
  '제천지원': 'B000272',
  '홍성지원': 'B000281',
  '논산지원': 'B000282',
  '공주지원': 'B000284',
  '서산지원': 'B000285',
  '울산지방법원': 'B000411',
  '창원지방법원': 'B000420',
  '마산지원': 'B000431',
  '진주지원': 'B000421',
  '통영지원': 'B000422',
  '밀양지원': 'B000423',
  '거창지원': 'B000424',
  '제주지방법원': 'B000530',
  '고양지원': 'B214807',
  '남양주지원': 'B214804',
  '부천지원': 'B000241',
  '안산지원': 'B250826',
  '안양지원': 'B000254',
  '대구서부지원': 'B000320',
  '포항지원': 'B000317',
  '김천지원': 'B000313',
  '상주지원': 'B000314',
  '의성지원': 'B000315',
  '영덕지원': 'B000316',
  '부산지방법원 동부지원': 'B000412',
  '부산지방법원 서부지원': 'B000414',
};
Object.entries(expected).forEach(([name, code]) => {
  assert.strictEqual(crawler.COURT_CODES[name], code, `${name} => ${code}`);
});

// 3) 사용자가 입력하는 짧은 이름도 같은 공식 코드로 정규화되어야 한다.
const aliases = [
  ['천안', '천안지원', 'B000283'],
  ['대전', '대전지방법원', 'B000280'],
  ['청주', '청주지방법원', 'B000270'],
  ['울산', '울산지방법원', 'B000411'],
  ['부산동부', '부산지방법원 동부지원', 'B000412'],
  ['부산서부', '부산지방법원 서부지원', 'B000414'],
  ['대구서부', '대구서부지원', 'B000320'],
  ['제주', '제주지방법원', 'B000530'],
];
aliases.forEach(([input, normalized, code]) => {
  const support = crawler.courtSupport(input);
  assert.strictEqual(support.normalized, normalized, `${input} should normalize to ${normalized}`);
  assert.strictEqual(support.code, code, `${input} support code should be ${code}`);
});

// 4) /api/courts가 내려주는 목록에도 공식 코드가 그대로 실린다.
const list = crawler.listCourts();
assert.strictEqual(list.length, 60);
const cheonan = list.find((item) => item.name === '천안지원');
assert.strictEqual(cheonan.code, 'B000283');

console.log('✓ 대법원 공식 법원사무소 코드 60곳 매핑·별칭 검증 통과');
