const assert = require('assert');
const {
  analyzeCase,
  resolveSmallTenantCriteria,
  normalizeRegionKey,
  SMALL_TENANT_SCHEDULE,
} = require('../src/analyzer');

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

function expectCriteria(date, region, expected) {
  const criteria = resolveSmallTenantCriteria({ date, region });
  assert.strictEqual(criteria.effectiveFrom, expected.effectiveFrom, `${date} ${region} effectiveFrom`);
  assert.strictEqual(criteria.depositLimit, expected.depositLimit, `${date} ${region} depositLimit`);
  assert.strictEqual(criteria.priorityLimit, expected.priorityLimit, `${date} ${region} priorityLimit`);
  assert.strictEqual(criteria.basisSource, 'malso', `${date} ${region} basisSource`);
  return criteria;
}

function baseBasic(overrides = {}) {
  return {
    감정평가액: '300000000',
    최저매각가격: '200000000',
    ...overrides,
  };
}

run('시행령 개정 연혁 12개 구간의 기준표를 모두 보유한다', () => {
  const expectedDates = [
    '1984-06-14', '1987-12-01', '1990-02-19', '1995-10-19', '2001-09-15',
    '2008-08-21', '2010-07-26', '2014-01-01', '2016-03-31', '2018-09-18',
    '2021-05-11', '2023-02-21',
  ];
  assert.deepStrictEqual(SMALL_TENANT_SCHEDULE.map((entry) => entry.effectiveFrom), expectedDates);
});

run('1984~1990년 특별시·직할시/기타 2구간 표를 적용한다', () => {
  expectCriteria('1984-06-14', 'seoul', { effectiveFrom: '1984-06-14', depositLimit: 3_000_000, priorityLimit: 3_000_000 });
  expectCriteria('1984-06-14', 'other', { effectiveFrom: '1984-06-14', depositLimit: 2_000_000, priorityLimit: 2_000_000 });
  expectCriteria('1985-03-01', 'metro', { effectiveFrom: '1984-06-14', depositLimit: 3_000_000, priorityLimit: 3_000_000 });
  expectCriteria('1987-12-01', 'seoul', { effectiveFrom: '1987-12-01', depositLimit: 5_000_000, priorityLimit: 5_000_000 });
  expectCriteria('1987-11-30', 'seoul', { effectiveFrom: '1984-06-14', depositLimit: 3_000_000, priorityLimit: 3_000_000 });
  expectCriteria('1990-02-19', 'seoul', { effectiveFrom: '1990-02-19', depositLimit: 20_000_000, priorityLimit: 7_000_000 });
  expectCriteria('1990-02-19', 'other', { effectiveFrom: '1990-02-19', depositLimit: 15_000_000, priorityLimit: 5_000_000 });
});

run('1995~2001년 특별시·광역시/기타 표를 적용한다', () => {
  expectCriteria('1995-10-19', 'seoul', { effectiveFrom: '1995-10-19', depositLimit: 30_000_000, priorityLimit: 12_000_000 });
  expectCriteria('1995-10-19', 'metro', { effectiveFrom: '1995-10-19', depositLimit: 30_000_000, priorityLimit: 12_000_000 });
  expectCriteria('1995-10-19', 'other', { effectiveFrom: '1995-10-19', depositLimit: 20_000_000, priorityLimit: 8_000_000 });
  expectCriteria('1995-10-19', 'overcrowded', { effectiveFrom: '1995-10-19', depositLimit: 20_000_000, priorityLimit: 8_000_000 });
});

run('2001~2010년 과밀억제권역/광역시/기타 3구간 표를 적용한다', () => {
  expectCriteria('2001-09-15', 'seoul', { effectiveFrom: '2001-09-15', depositLimit: 40_000_000, priorityLimit: 16_000_000 });
  expectCriteria('2001-09-15', 'overcrowded', { effectiveFrom: '2001-09-15', depositLimit: 40_000_000, priorityLimit: 16_000_000 });
  expectCriteria('2001-09-15', 'metro', { effectiveFrom: '2001-09-15', depositLimit: 35_000_000, priorityLimit: 14_000_000 });
  expectCriteria('2001-09-15', 'other', { effectiveFrom: '2001-09-15', depositLimit: 30_000_000, priorityLimit: 12_000_000 });
  expectCriteria('2008-08-21', 'seoul', { effectiveFrom: '2008-08-21', depositLimit: 60_000_000, priorityLimit: 20_000_000 });
  expectCriteria('2008-08-20', 'seoul', { effectiveFrom: '2001-09-15', depositLimit: 40_000_000, priorityLimit: 16_000_000 });
  expectCriteria('2008-08-21', 'metro', { effectiveFrom: '2008-08-21', depositLimit: 50_000_000, priorityLimit: 17_000_000 });
  expectCriteria('2008-08-21', 'other', { effectiveFrom: '2008-08-21', depositLimit: 40_000_000, priorityLimit: 14_000_000 });
});

run('2010년 이후 4구간 표와 개정 경계일을 정확히 적용한다', () => {
  expectCriteria('2010-07-26', 'seoul', { effectiveFrom: '2010-07-26', depositLimit: 75_000_000, priorityLimit: 25_000_000 });
  expectCriteria('2010-07-25', 'seoul', { effectiveFrom: '2008-08-21', depositLimit: 60_000_000, priorityLimit: 20_000_000 });
  expectCriteria('2010-07-26', 'overcrowded', { effectiveFrom: '2010-07-26', depositLimit: 65_000_000, priorityLimit: 22_000_000 });
  expectCriteria('2010-07-26', 'metro', { effectiveFrom: '2010-07-26', depositLimit: 55_000_000, priorityLimit: 19_000_000 });
  expectCriteria('2010-07-26', 'other', { effectiveFrom: '2010-07-26', depositLimit: 40_000_000, priorityLimit: 14_000_000 });

  expectCriteria('2013-12-31', 'seoul', { effectiveFrom: '2010-07-26', depositLimit: 75_000_000, priorityLimit: 25_000_000 });
  expectCriteria('2014-01-01', 'seoul', { effectiveFrom: '2014-01-01', depositLimit: 95_000_000, priorityLimit: 32_000_000 });
  expectCriteria('2014-01-01', 'overcrowded', { effectiveFrom: '2014-01-01', depositLimit: 80_000_000, priorityLimit: 27_000_000 });
  expectCriteria('2014-01-01', 'metro', { effectiveFrom: '2014-01-01', depositLimit: 60_000_000, priorityLimit: 20_000_000 });
  expectCriteria('2014-01-01', 'other', { effectiveFrom: '2014-01-01', depositLimit: 45_000_000, priorityLimit: 15_000_000 });

  expectCriteria('2016-03-30', 'seoul', { effectiveFrom: '2014-01-01', depositLimit: 95_000_000, priorityLimit: 32_000_000 });
  expectCriteria('2016-03-31', 'seoul', { effectiveFrom: '2016-03-31', depositLimit: 100_000_000, priorityLimit: 34_000_000 });
  expectCriteria('2016-03-31', 'other', { effectiveFrom: '2016-03-31', depositLimit: 50_000_000, priorityLimit: 17_000_000 });

  expectCriteria('2018-09-18', 'seoul', { effectiveFrom: '2018-09-18', depositLimit: 110_000_000, priorityLimit: 37_000_000 });
  expectCriteria('2018-09-18', 'overcrowded', { effectiveFrom: '2018-09-18', depositLimit: 100_000_000, priorityLimit: 34_000_000 });
  expectCriteria('2018-09-18', 'metro', { effectiveFrom: '2018-09-18', depositLimit: 60_000_000, priorityLimit: 20_000_000 });

  expectCriteria('2021-05-11', 'seoul', { effectiveFrom: '2021-05-11', depositLimit: 150_000_000, priorityLimit: 50_000_000 });
  expectCriteria('2021-05-11', 'overcrowded', { effectiveFrom: '2021-05-11', depositLimit: 130_000_000, priorityLimit: 43_000_000 });
  expectCriteria('2021-05-11', 'metro', { effectiveFrom: '2021-05-11', depositLimit: 70_000_000, priorityLimit: 23_000_000 });
  expectCriteria('2021-05-11', 'other', { effectiveFrom: '2021-05-11', depositLimit: 60_000_000, priorityLimit: 20_000_000 });

  expectCriteria('2023-02-20', 'seoul', { effectiveFrom: '2021-05-11', depositLimit: 150_000_000, priorityLimit: 50_000_000 });
  expectCriteria('2023-02-21', 'seoul', { effectiveFrom: '2023-02-21', depositLimit: 165_000_000, priorityLimit: 55_000_000 });
  expectCriteria('2023-02-21', 'overcrowded', { effectiveFrom: '2023-02-21', depositLimit: 145_000_000, priorityLimit: 48_000_000 });
  expectCriteria('2023-02-21', 'metro', { effectiveFrom: '2023-02-21', depositLimit: 85_000_000, priorityLimit: 28_000_000 });
  expectCriteria('2023-02-21', 'other', { effectiveFrom: '2023-02-21', depositLimit: 75_000_000, priorityLimit: 25_000_000 });
  expectCriteria('2026-12-21', 'seoul', { effectiveFrom: '2023-02-21', depositLimit: 165_000_000, priorityLimit: 55_000_000 });
});

run('설정일이 없거나 형식이 틀리면 최신 표로 폴백하고 기준일 안내를 남긴다', () => {
  const noDate = resolveSmallTenantCriteria({ date: '', region: 'seoul' });
  assert.strictEqual(noDate.basisSource, 'fallback');
  assert.strictEqual(noDate.basisDate, null);
  assert.strictEqual(noDate.effectiveFrom, '2023-02-21');
  assert.strictEqual(noDate.depositLimit, 165_000_000);
  assert.match(noDate.note, /말소기준권리 설정일이 없어/);
  assert.match(noDate.note, /2023\.2\.21\./);

  const invalidDate = resolveSmallTenantCriteria({ date: '20201399', region: 'other' });
  assert.strictEqual(invalidDate.basisSource, 'fallback');
  assert.strictEqual(invalidDate.basisDate, null);
  assert.strictEqual(invalidDate.effectiveFrom, '2023-02-21');
  assert.match(invalidDate.note, /최신 2023\.2\.21\./);
  assert.match(invalidDate.note, /보증금/);
});

run('1984년 6월 14일 이전 설정일은 소액임차인 기준 없음(0원)으로 계산한다', () => {
  const criteria = resolveSmallTenantCriteria({ date: '1982-01-01', region: 'seoul' });
  assert.strictEqual(criteria.beforeFirstEffective, true);
  assert.strictEqual(criteria.depositLimit, 0);
  assert.strictEqual(criteria.priorityLimit, 0);
  assert.match(criteria.note, /1984\.6\.14\./);
});

run('지역 키와 한글 별칭을 정규화한다', () => {
  assert.strictEqual(normalizeRegionKey('seoul'), 'seoul');
  assert.strictEqual(normalizeRegionKey('서울특별시'), 'seoul');
  assert.strictEqual(normalizeRegionKey('과밀억제권역'), 'overcrowded');
  assert.strictEqual(normalizeRegionKey('광역시'), 'metro');
  assert.strictEqual(normalizeRegionKey('unknown'), 'other');
});

run('analyzeCase는 말소기준권리 설정일의 시행령을 자동 적용해 최우선변제금을 계산한다', () => {
  const report = analyzeCase({
    basic: baseBasic(),
    rights: [{ date: '2015-06-01', type: '근저당권', holder: 'OO은행', amount: '100000000', _userMalso: true }],
    tenants: [{ name: '김예슬', moveIn: '2022-02-25', fixed: '2022-02-03', deposit: '80000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
  }, 'seoul');

  assert.strictEqual(report.smallTenantCriteria.effectiveFrom, '2014-01-01');
  assert.strictEqual(report.smallTenantCriteria.depositLimit, 95_000_000);
  assert.strictEqual(report.smallTenantCriteria.priorityLimit, 32_000_000);
  assert.strictEqual(report.tenants[0]._choi, 32_000_000, '2015년 설정 근저당에는 2014년 기준 3,200만 원 적용');
  const choiAllocation = report.baedang.allocations.find((entry) => entry.label.includes('소액임차인 최우선변제'));
  assert.ok(choiAllocation);
  assert.strictEqual(choiAllocation.amount, 32_000_000);
  assert.match(report.explanation, /2014\.1\.1\. 시행령/);
  assert.match(report.explanation, /소액임차인 기준/);
});

run('같은 보증금이라도 2023년 설정일은 최신 표(5,500만 원)를 적용한다', () => {
  const report = analyzeCase({
    basic: baseBasic(),
    rights: [{ date: '2023-05-01', type: '근저당권', holder: 'OO은행', amount: '100000000', _userMalso: true }],
    tenants: [{ name: '김예슬', moveIn: '2023-06-01', fixed: '2023-06-02', deposit: '80000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
  }, 'seoul');

  assert.strictEqual(report.smallTenantCriteria.effectiveFrom, '2023-02-21');
  assert.strictEqual(report.smallTenantCriteria.priorityLimit, 55_000_000);
  assert.strictEqual(report.tenants[0]._choi, 55_000_000, '현행 기준 5,500만 원 적용');
});

run('과거 설정일 물건에서 신규 기준표라면 과다 계산되던 보증금을 소액임차인에서 제외한다', () => {
  const report = analyzeCase({
    basic: baseBasic(),
    rights: [{ date: '2015-06-01', type: '근저당권', holder: 'OO은행', amount: '100000000', _userMalso: true }],
    tenants: [{ name: '김예슬', moveIn: '2022-02-25', fixed: '2022-02-03', deposit: '100000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
  }, 'seoul');

  assert.strictEqual(report.smallTenantCriteria.depositLimit, 95_000_000);
  assert.strictEqual(report.tenants[0]._choi, 0, '2014년 기준 상한 9,500만 원 초과 → 최우선변제 없음');
  assert.ok(!report.baedang.allocations.some((entry) => entry.label.includes('소액임차인 최우선변제')));
});

run('지역별 과거 표와 설정일이 없는 폴백을 analyzeCase 결과에 반영한다', () => {
  const other = analyzeCase({
    basic: baseBasic(),
    rights: [{ date: '2015-06-01', type: '근저당권', holder: 'OO은행', amount: '100000000', _userMalso: true }],
    tenants: [{ name: '김예슬', moveIn: '2022-02-25', fixed: '2022-02-03', deposit: '40000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
  }, 'other');
  assert.strictEqual(other.smallTenantCriteria.effectiveFrom, '2014-01-01');
  assert.strictEqual(other.smallTenantCriteria.depositLimit, 45_000_000);
  assert.strictEqual(other.smallTenantCriteria.priorityLimit, 15_000_000);
  assert.strictEqual(other.tenants[0]._choi, 15_000_000);

  const fallback = analyzeCase({
    basic: baseBasic(),
    rights: [{ date: '2020-05-01', type: '소유권이전', holder: '소유자', amount: '' }],
    tenants: [{ name: '김예슬', moveIn: '2022-02-25', fixed: '2022-02-03', deposit: '50000000', dividendClaim: '있음', claimDeadlineMet: '충족' }],
  }, 'seoul');
  assert.strictEqual(fallback.smallTenantCriteria.basisSource, 'fallback');
  assert.strictEqual(fallback.smallTenantCriteria.effectiveFrom, '2023-02-21');
  assert.match(fallback.smallTenantCriteria.note, /말소기준권리 설정일이 없어/);
  assert.strictEqual(fallback.tenants[0]._choi, 50_000_000, '폴백 최신 표: 5,000만 원 이하 → 5,000만 원');
});

if (process.exitCode) process.exit(process.exitCode);
