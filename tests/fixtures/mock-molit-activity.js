/**
 * 테스트 전용 preload: 국토부 실거래가 API(apis.data.go.kr) 응답을 결정적 XML로 모의한다.
 * 서버 코드에 테스트 훅을 넣지 않기 위해 -r 옵션으로만 사용한다.
 */
const END_YMD = '202611';
const MONTHS = ['202512', '202601', '202602', '202603', '202604', '202605', '202606', '202607', '202608', '202609', '202610', '202611'];

const TYPE_CONFIG = {
  apt: { path: 'RTMSDataSvcAptTradeDev', nameTag: 'aptNm', name: '모의아파트', perMonth: 6, priceBase: 45000, priceStep: 3779, areaBase: 74.5, areaStep: 1.37 },
  officetel: { path: 'RTMSDataSvcOffiTrade', nameTag: 'offiNm', name: '모의오피스텔', perMonth: 2, priceBase: 9000, priceStep: 1117, areaBase: 24.2, areaStep: 2.11 },
  rh: { path: 'RTMSDataSvcRHTrade', nameTag: 'mhouseNm', name: '모의빌라', perMonth: 30, priceBase: 5000, priceStep: 137, areaBase: 25.0, areaStep: 0.71 },
};

function formatManwon(value) {
  return Number(value).toLocaleString('en-US');
}

const DONG_NAMES = ['모의동A', '모의동B', '모의동C'];

function generateTrades() {
  const trades = [];
  MONTHS.forEach((ymd, monthIndex) => {
    Object.entries(TYPE_CONFIG).forEach(([type, cfg]) => {
      for (let i = 0; i < cfg.perMonth; i += 1) {
        const seq = monthIndex * cfg.perMonth + i;
        const price = cfg.priceBase + ((seq * cfg.priceStep) % 4500);
        const area = Math.round((cfg.areaBase + ((seq * cfg.areaStep) % 30)) * 100) / 100;
        trades.push({
          tradeType: type,
          aptName: cfg.name,
          umdNm: DONG_NAMES[(monthIndex + i) % DONG_NAMES.length],
          dealAmount: formatManwon(price),
          dealYear: ymd.slice(0, 4),
          dealMonth: String(Number(ymd.slice(4, 6))),
          dealDay: String((i % 27) + 1).padStart(2, '0'),
          area: String(area),
          floor: String((i % 5) + 1),
          buildYear: '2016',
          dealingGbn: i % 4 === 0 ? '직거래' : '중개거래',
          cdealType: '',
          cdealDay: '',
        });
      }
    });
  });
  // 극단값(이상치): 가격·면적이 주 분포에서 크게 벗어난 거래
  trades.push({ tradeType: 'rh', aptName: '모의빌라', umdNm: '모의동A', dealAmount: '820', dealYear: '2026', dealMonth: '7', dealDay: '03', area: '12.5', floor: '1', buildYear: '1998', dealingGbn: '중개거래', cdealType: '', cdealDay: '' });
  trades.push({ tradeType: 'rh', aptName: '모의빌라', umdNm: '모의동B', dealAmount: '110,000', dealYear: '2026', dealMonth: '7', dealDay: '04', area: '118.0', floor: '5', buildYear: '2019', dealingGbn: '직거래', cdealType: '', cdealDay: '' });
  trades.push({ tradeType: 'apt', aptName: '모의아파트', umdNm: '모의동C', dealAmount: '300,000', dealYear: '2026', dealMonth: '8', dealDay: '11', area: '201.2', floor: '21', buildYear: '2010', dealingGbn: '중개거래', cdealType: '', cdealDay: '' });
  return trades;
}

function xmlFor(trade) {
  const cfg = TYPE_CONFIG[trade.tradeType] || TYPE_CONFIG.rh;
  return `<item><${cfg.nameTag}>${trade.aptName}</${cfg.nameTag}><umdNm>${trade.umdNm || ''}</umdNm><dealAmount>${trade.dealAmount}</dealAmount>`
    + `<dealYear>${trade.dealYear}</dealYear><dealMonth>${trade.dealMonth}</dealMonth><dealDay>${trade.dealDay}</dealDay>`
    + `<excluUseAr>${trade.area}</excluUseAr><floor>${trade.floor}</floor><buildYear>${trade.buildYear}</buildYear>`
    + `<dealingGbn>${trade.dealingGbn || ''}</dealingGbn><cdealType>${trade.cdealType || ''}</cdealType><cdealDay>${trade.cdealDay || ''}</cdealDay></item>`;
}

function typeFromUrl(target) {
  if (target.includes(TYPE_CONFIG.apt.path)) return 'apt';
  if (target.includes(TYPE_CONFIG.officetel.path)) return 'officetel';
  if (target.includes(TYPE_CONFIG.rh.path)) return 'rh';
  return '';
}

function xmlResponse(type, dealYmd) {
  const items = generateTrades().filter((trade) => trade.tradeType === type && `${trade.dealYear}${String(trade.dealMonth).padStart(2, '0')}` === dealYmd);
  const body = `<?xml version="1.0" encoding="UTF-8"?><response><header><resultCode>000</resultCode><resultMsg>OK</resultMsg></header>`
    + `<body><items>${items.map(xmlFor).join('')}</items><totalCount>${items.length}</totalCount></body></response>`;
  return new Response(body, { status: 200, headers: { 'content-type': 'text/xml; charset=utf-8' } });
}

if (typeof global !== 'undefined' && !global.__mockMolitActivityInstalled) {
  global.__mockMolitActivityInstalled = true;
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    const target = String(url || '');
    if (target.startsWith('https://apis.data.go.kr/1613000/')) {
      const type = typeFromUrl(target);
      if (type) {
        const parsed = new URL(target);
        return xmlResponse(type, String(parsed.searchParams.get('DEAL_YMD') || ''));
      }
    }
    return originalFetch(url, init);
  };
}

module.exports = { END_YMD, MONTHS, DONG_NAMES, generateTrades, typeFromUrl, xmlFor };
