const assert = require('assert');
const { analyzeCase, resolveSmallTenantCriteria, normalizeRegionKey, __test } = require('../src/analyzer');

function run(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

run('지역 문자열이 행정구역 전체 이름이어도 광역시·과밀억제권역·특례시를 매칭한다', () => {
  assert.strictEqual(normalizeRegionKey('서울특별시 강남구'), 'seoul');
  assert.strictEqual(normalizeRegionKey('부산광역시 해운대구'), 'metro');
  assert.strictEqual(normalizeRegionKey('대구광역시 수성구'), 'metro');
  assert.strictEqual(normalizeRegionKey('인천광역시 연수구'), 'metro');
  assert.strictEqual(normalizeRegionKey('세종특별자치시 한솔동'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('경기도 용인시 수지구'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('경기도 화성시 동탄동'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('경기도 김포시 장기동'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('경기도 수원시 영통구'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('경기도 성남시 분당구'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('경기도 광주시 오포읍'), 'metro');
  assert.strictEqual(normalizeRegionKey('경기도 파주시 운정동'), 'metro');
  assert.strictEqual(normalizeRegionKey('강원특별자치도 춘천시'), 'other');
  assert.strictEqual(normalizeRegionKey(''), 'other');
});

run('한글 날짜 형식과 경계일을 해석하고 잘못된 달력 날짜는 최신 표 폴백으로 안내한다', () => {
  assert.strictEqual(__test.normalizeDate('2023년 2월 21일'), '2023-02-21');
  const boundary = resolveSmallTenantCriteria({ date: '2023년 2월 21일', region: '서울특별시 강남구' });
  assert.strictEqual(boundary.effectiveFrom, '2023-02-21');
  assert.strictEqual(boundary.priorityLimit, 55_000_000);
  assert.strictEqual(boundary.region, 'seoul');

  const before = resolveSmallTenantCriteria({ date: '2023-02-20', region: '부산광역시' });
  assert.strictEqual(before.effectiveFrom, '2021-05-11');
  assert.strictEqual(before.priorityLimit, 23_000_000);

  const invalid = resolveSmallTenantCriteria({ date: '2023-02-30', region: 'seoul' });
  assert.strictEqual(invalid.basisSource, 'fallback');
  assert.strictEqual(invalid.basisDate, null);
  assert.strictEqual(invalid.effectiveFrom, '2023-02-21');
  assert.match(invalid.note, /최신 2023\.2\.21\./);
});

run('1984년 이전 설정일은 기준 없는 결과에도 일관된 지역·등급 필드를 남긴다', () => {
  const criteria = resolveSmallTenantCriteria({ date: '1980-01-01', region: '부산광역시' });
  assert.strictEqual(criteria.beforeFirstEffective, true);
  assert.strictEqual(criteria.depositLimit, 0);
  assert.strictEqual(criteria.priorityLimit, 0);
  assert.ok(Object.prototype.hasOwnProperty.call(criteria, 'tierLabel'));
  assert.match(criteria.note, /0원/);
});

run('배열이 아니거나 null인 권리·임차인 입력, 음수·비정상 금액에도 throw하지 않는다', () => {
  const empty = analyzeCase(null);
  assert.strictEqual(empty.malso, null);
  assert.strictEqual(empty.baedang.bidPrice, 100_000_000, '가격이 없으면 기본 추정가로 계산');
  assert.notStrictEqual(empty.risk.level, 'ok');

  const messy = analyzeCase({
    basic: { 최저매각가격: '-500000000', 감정평가액: '알수없음' },
    rights: 'not-an-array',
    tenants: [null, 5, { name: 123, deposit: {}, moveIn: ['x'] }],
  });
  assert.ok(messy.baedang.bidPrice >= 0, '음수 입찰가가 그대로 배당에 쓰이지 않는다');
  assert.strictEqual(__test.parseMoney('-500000000'), 0, '음수 금액은 0으로 보정');
  assert.strictEqual(__test.parseMoney('-3억'), 0);
  assert.ok(Array.isArray(messy.tenants));
  assert.strictEqual(messy.tenants.length, 1, '객체가 아닌 임차인 행은 무시');
  assert.strictEqual(messy.tenants[0].deposit, 0);

  const parsed = __test.parseMoney('1억 2천만원');
  assert.strictEqual(parsed, 120_000_000);
  assert.strictEqual(__test.parseMoney(undefined), 0);
});

run('자동으로 찾은 말소기준권리에도 isMalso 표시와 안내 문구를 남긴다', () => {
  const report = analyzeCase({
    basic: { 최저매각가격: '200000000' },
    rights: [
      { date: '2020.05.01', type: '근저당권', holder: 'OO은행', amount: '100000000' },
      { date: '2022.01.01', type: '가압류', holder: '국민건강보험공단', amount: '5000000' },
    ],
    tenants: [],
  });
  assert.strictEqual(report.malso.date, '2020-05-01');
  const malsoRight = report.rights.find((right) => right.isMalso);
  assert.ok(malsoRight);
  assert.strictEqual(malsoRight.type, '근저당권');
  assert.strictEqual(malsoRight.status, '소멸');
  assert.match(malsoRight.reason, /자동으로 찾은/);
  assert.strictEqual(report.rights.find((right) => right.type === '가압류').status, '소멸');
});

run('소액임차인 최우선변제는 전입신고가 있는 임차인에게만 적용하고 1/2 한도를 지킨다', () => {
  const criteria = { depositLimit: 165_000_000, priorityLimit: 55_000_000 };
  const tenants = [
    { name: '전입없음', deposit: 50_000_000, moveIn: '', moveInValid: true, fixed: '', fixedValid: true },
    { name: '임차인1', deposit: 50_000_000, moveIn: '2022-01-01', moveInValid: true, fixed: '', fixedValid: true },
    { name: '임차인2', deposit: 50_000_000, moveIn: '2022-01-02', moveInValid: true, fixed: '', fixedValid: true },
  ];
  const result = __test.simulateBaedang(10_000_000, [], tenants, 'seoul', criteria);
  const choi = result.allocations.filter((entry) => entry.label.includes('소액임차인 최우선변제'));
  assert.strictEqual(tenants[0]._choi, 0, '전입신고 없는 임차인은 최우선변제 대상에서 제외');
  assert.strictEqual(choi.reduce((sum, entry) => sum + entry.amount, 0), 5_000_000, '입찰가의 1/2을 넘지 않는다');
  assert.strictEqual(tenants[2]._choi, 0, '한도를 소진하면 다음 임차인은 0원');
});

run('같은 객체로 배당을 다시 계산해도 배당 누적이 두 배가 되지 않는다', () => {
  const rights = [{ date: '2020-01-01', dateValid: true, type: '근저당권', holder: '은행', amount: 20_000_000, status: '소멸' }];
  const tenants = [{ name: '임차인', deposit: 30_000_000, moveIn: '2022-01-01', moveInValid: true, fixed: '', fixedValid: true }];
  const criteria = { depositLimit: 165_000_000, priorityLimit: 55_000_000 };
  __test.simulateBaedang(100_000_000, rights, tenants, 'seoul', criteria);
  const firstRight = rights[0]._baedang;
  const firstTenant = tenants[0]._baedang;
  assert.strictEqual(rights[0]._baedang, 20_000_000);
  __test.simulateBaedang(100_000_000, rights, tenants, 'seoul', criteria);
  assert.strictEqual(rights[0]._baedang, firstRight, '권리 배당 누적이 초기화된다');
  assert.strictEqual(tenants[0]._baedang, firstTenant, '임차인 배당 누적이 초기화된다');
});

run('추천 입찰가는 비정상 입력에 null을 돌려주고 하한을 넘지 않는다', () => {
  assert.strictEqual(__test.recommendBid('알수없음', '100000000', 0), null);
  assert.strictEqual(__test.recommendBid('0', '100000000', 0), null);
  const rec = __test.recommendBid(300_000_000, 200_000_000, 150_000_000);
  assert.ok(rec);
  assert.ok(rec.upper >= rec.lower);
  assert.ok(Number.isFinite(rec.upper));
});

if (process.exitCode) process.exit(process.exitCode);
