# 낙찰노트(GM) — 경매 권리분석 도구

대법원 경매정보 사건 조회, 등기부등본·매각물건명세서·감정평가서 PDF/텍스트 파싱, 권리분석(말소기준·대항력·소액임차인 최우선변제·배당 시뮬레이션), 매각기일 추천, 입찰가·필요 현금 계산까지 한 화면에서 다루는 Express 웹 앱입니다.

> 법적 판단과 입찰 결정은 반드시 법원 원문 서류와 현장 확인을 거쳐야 합니다. 서비스의 분석 결과는 입력값 기반 1차 참고 자료입니다.

## 기술 구성

- Node.js 20.16+ (또는 22.3+) / Express 4 / pdf-parse 2
- 서버: `src/server.js` (Express 라우트·정적 파일·보안 헤더·요청 제한)
- 크롤러: `src/crawler.js` (대법원 경매정보 세션 워밍업·사건 조회·기일/송달 조회)
- 권리분석: `src/analyzer.js` (말소기준·대항력·소액임차인 시행령 연혁·배당/인수 계산)
- 문서 파싱: `src/documentParser.js`, `src/pdfExtractor.js` (PDF 텍스트 추출 후 raw 변환)
- 매각기일 추천: `src/dateRecommendations.js`
- 데이터 출처 고지: `src/dataGovernance.js`
- 프론트엔드: `public/index.html`, `public/style.css`, `public/app-v2-*.js` (index.html에서 로드하는 스크립트만 운영)
- 과거 미사용 스크립트: `legacy/public-js/` (운영 정적 경로에서 제외, `legacy-public-cleanup` 테스트로 재유입 방지)

```
src/
  server.js              Express 서버·API 라우트
  crawler.js             대법원 경매정보 크롤러
  analyzer.js            권리분석·배당 시뮬레이션
  dateRecommendations.js 매각기일 추천
  documentParser.js      등기부·명세서 텍스트 파서
  pdfExtractor.js        PDF 텍스트 추출
  dataGovernance.js      공공데이터 출처·이용 안내
public/                  프론트엔드 정적 파일
tests/                   노드 assert 기반 회귀 테스트 (외부 의존성 없음)
docs/                    설계·리뷰 문서
legacy/public-js/        운영 미사용 과거 스크립트 아카이브
```

## 로컬 실행

```bash
npm ci
npm start          # http://localhost:3000  (PORT 변경 가능)
```

개발 모드도 같은 명령입니다: `npm run dev`.

## 테스트

```bash
npm test
```

`npm test`는 문법 검사(`test:syntax`, `test:public`, `test:final-judgment`) 뒤 전체 회귀 테스트를 순서대로 실행합니다.
일부 테스트(`pdf-upload`, `server-api-hardening`)는 임시 포트로 서버를 실제 기동하고, `tests/fixtures/mock-court-block.js` preload로 대법원 사이트 호출만 모의합니다.

개별 실행 예시:

```bash
npm run test:analyzer
npm run test:small-tenant-criteria
npm run test:crawler-warmup-fallback
npm run test:crawler-resilience
npm run test:date-recommendations-regression
npm run test:date-recommendations-security
npm run test:pdf-upload
npm run test:server-security
npm run test:server-api-hardening
npm run test:audit-analyzer
npm run test:step-flow-ux
```

CI(`.github/workflows/ci.yml`)는 `main` 대상 push·PR에서 Node 24로 `npm install && npm test`를 실행합니다.

## 환경변수

필수 값은 없으며, 외부 연동을 쓰려면 해당 키를 설정합니다. 키는 서버에서만 사용하고 `/api/config` 응답에는 설정 여부(`has*`)만 노출합니다.

| 변수 | 용도 | 기본값 |
| --- | --- | --- |
| `PORT` | 서버 포트 | `3000` |
| `ALLOWED_ORIGINS` | CORS 허용 출처(쉼표 구분). 비우면 CORS 비활성 | (없음) |
| `KAKAO_REST_API_KEY` (또는 `KAKAO_LOCAL_API_KEY`) | 카카오 주소 좌표 변환 `/api/location/geocode` | (없음) |
| `KAKAO_JS_KEY` (또는 `KAKAO_MAP_KEY`) | 카카오 지도 SDK 프록시 `/api/kakao/maps-sdk.js` | (없음) |
| `MOLIT_API_KEY` (또는 `DATA_GO_KR_KEY`) | 국토부 실거래가 `/api/molit/trades` | (없음) |
| `ONBID_API_KEY` | 온비드 공매 `/api/onbid/items`, `/api/onbid/detail` | (없음) |
| `ADSENSE_PUBLISHER_ID` | 설정 시 `/ads.txt` 동적 노출 (`pub-` + 숫자) | (없음) |
| `RATE_LIMIT_MAX` | IP당 분당 API 요청 수 | `30` |
| `DATE_RATE_LIMIT_MAX` | IP당 분당 매각기일 추천 요청 수 | `90` |
| `FEATURE_SEARCH` / `FEATURE_BULK_LOOKUP` / `FEATURE_DATE_RECOMMENDATIONS` / `FEATURE_SAVED_CANDIDATES` / `FEATURE_ONBID` / `FEATURE_DATA_SOURCE_NOTICE` | 기능 플래그(`/api/version` remoteConfig) | 각각 `true` (`FEATURE_ONBID`는 `ONBID_API_KEY` 유무) |
| `UPDATE_POLICY` | 클라이언트 버전 정책(`soft`/`force`/`silent`) | `soft` |
| `RELEASE_CHANNEL` | 배포 채널 표기 | `production` |
| `MIN_CLIENT_VERSION` | 최소 클라이언트 버전 | `package.json` version |
| `VERSION_CHECK_INTERVAL_SECONDS` | 버전 확인 주기(60~3600) | `300` |
| `RAILWAY_GIT_COMMIT_SHA` / `GIT_COMMIT_SHA` / `COMMIT_SHA` / `SOURCE_VERSION` | 빌드 ID 표기(첫 값 사용) | `package.json` version |

IP 요청 제한은 Railway처럼 TLS를 종료하는 단일 프록시 홉(`trust proxy = 1`)을 기준으로 계산합니다. 다른 프록시 구조로 옮기면 `src/server.js`의 `trust proxy` 설정을 함께 조정하세요.

## 주요 API

| 경로 | 설명 |
| --- | --- |
| `GET /api/health`, `GET /health` | 헬스 체크(버전·업타임) |
| `GET /api/version` | 서비스 버전·빌드 ID·기능 플래그 |
| `GET /api/config` | 외부 연동 키 설정 여부(키 값 미노출) |
| `GET /api/readiness` | 배포 준비도 점검 |
| `GET /api/data-sources` | 공공데이터 출처·이용 안내 |
| `GET /api/courts` | 지원 법원 목록과 법원명 조회 진단 |
| `POST /api/fetch` | `{ jiwonNm, saYear, saSer }` 대법원 사건 조회. 차단(`ipcheck=false`) 시 `503`과 `reasonCode: IPCHECK_FALSE`, PDF·텍스트 폴백 안내 반환 |
| `POST /api/analyze` | `{ raw, manual, region }` 권리분석 실행. `result`/`report` 동일 alias 반환 |
| `POST /api/analyze/pdf` | PDF 원문(20MB 이하, `application/pdf`) → 텍스트 추출 → 문서 파싱 |
| `POST /api/analyze/text` | 문서 텍스트 붙여넣기 → 문서 파싱 |
| `GET /api/recommendations/by-date` (`/api/date/recommendations`) | `court`, `start`, `end`, `usage`, `maxBidRate`, `limit` 매각기일 추천 |
| `GET /api/location/geocode` | 카카오 주소 좌표 변환(10초 타임아웃, 504 반환) |
| `GET /api/kakao/maps-sdk.js` | 카카오 지도 SDK 로더 프록시 |
| `GET /api/molit/trades` (`/api/molit/apt-trades`) | 국토부 실거래가 참고지표 |
| `GET /api/onbid/items`, `/api/onbid/detail` | 온비드 공매 목록·상세 |

모든 API 응답에는 `requestId`가 포함되며(파일 응답 제외), 내부 크롤러 필드(`rawApis`, `debug`, `_internalCsNo`)는 응답에서 제거됩니다.

## 권리분석 메모

- 소액임차인 최우선변제 기준은 말소기준권리 설정일 시점의 주택임대차보호법 시행령(1984.6.14 ~ 2023.2.21, 12개 구간)을 적용합니다. 설정일이 없거나 해석할 수 없으면 최신 기준표로 폴백하고 응답의 안내 문구(`smallTenantCriteria.note`)에 남깁니다.
- 지역 구분은 `seoul`, `overcrowded`, `metro`, `other` 키를 받으며, `서울특별시 강남구`, `부산광역시 해운대구`, `세종특별자치시`, `경기도 용인시` 같은 전체 행정구역명도 서버에서 보조 매칭합니다. 시행령 별표·수도권정비계획법상 세부 경계가 걸린 물건은 원문에서 확인하세요.
- 소액임차인 최우선변제 시뮬레이션은 전입신고가 있는 임차인을 대상으로 하며 입찰가의 1/2 한도를 적용합니다.
- PDF 자동 추출값은 참고용이며 화면에서 직접 보정할 수 있습니다.

## 배포 (Railway)

- `railway.json`은 Dockerfile 빌더, `npm start`, 실패 시 재시작(최대 3회), 헬스 체크 `/api/health`(30초)로 설정돼 있습니다.
- `Dockerfile`은 `node:24-slim`에서 `npm ci --omit=dev` 후 `USER node`로 실행합니다.
- **`main`에 push하면 Railway(`unique-expression / production`) 자동 배포가 실행됩니다.** 변경은 새 브랜치에서 작업하고 PR 검토 후 머지하세요.
- 로컬 도커 확인:

```bash
docker build -t gm .
docker run -p 3000:3000 gm
```

## 설계·리뷰 문서

- [매각물건명세서 원문 붙여넣기 후보 추출 설계](docs/auction-specification-text-extraction-design.md)
- [API 계약 점검표](docs/api-contract-review.md)
- [입찰가 계산 명세](docs/bid-plan-calculation-spec.md)
- [전체 코드 리뷰표](docs/codex-review-checklist.md)
- [탭 레이아웃 리뷰](docs/tab-layout-review.md)
- [AdSense 준비 계획](docs/adsense-plan.md)
