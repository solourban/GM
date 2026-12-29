# PR #55 — 미확인 권리 저장분리·샘플 체험 정비 (검증 문서)

- 기준 `main`: `af98c0ff64fb` (PR #54)
- 브랜치: `fix/unconfirmed-rights-and-sample-v1`
- 대상: ① 미확인(미입력) vs 확인 완료 분리, ② 물건번호별 저장 키 분리·매각기일 목록 건수, ③ 샘플 체험(1~3 전환·시나리오·유찰/할인 정합성), ④ 일괄매각 동일 금액 표시·문서화

## 1. 미확인 vs 확인 완료 (판단 보류 규칙)

### 데이터 모델
- `state.manual.confirmations = { officialDocs, tenants, specials }` (boolean, 기본 `false`).
  - `officialDocs`: 등기부등본·매각물건명세서·현황조사서(공식 서류) 확인 완료
  - `tenants`: 임차인 유무 확인 완료(없으면 '없음'으로 체크)
  - `specials`: 특수권리(유치권·법정지상권 등) 유무 확인 완료(없으면 '없음'으로 체크)
- `POST /api/analyze` 요청의 `manual.confirmations`로 전달되고, `src/analyzer.js`가 report에 다음을 만든다.
  - `report.confirmation = { officialDocs, tenants, specials, confirmed, items[], unconfirmed[] }`
  - `report.judgment = { status: 'confirmed' | 'pending', label, verdict, inheritedStatus }`
  - 셋 중 하나라도 `false`(또는 값 없음)면 `judgment.label = '판단 보류 (미확인 항목 있음)'`.
  - `report.risk.flags`의 `ok`(위험 없음) 문구는 지우고 `미확인 항목이 있어 판단을 보류했습니다: ...` 경고로 대체.
  - `report.inherited.status = 'unconfirmed'`, `report.explanation` 총평도 `총평 · 판단 보류`로 표시.

### 화면 표시 규칙
| 위치 | 미확인 항목 있음 | 확인 완료 |
|---|---|---|
| 권리분석 배지·위험등급 | `판단 보류 (미확인 항목 있음)` | `위험도 낮음/주의/높음` |
| 권리클린 배지(PICK·저장 후보·일괄조회·검색 결과 공통 `classifyRights`) | `판단 보류 (미확인 항목 있음)` (clean=false, `cleanOnly` 필터에서 제외) | 조건 충족 시 `권리클린` |
| 인수금액 | 입력 기준 인수액이 0이면 `미확인` (양수면 `N원 (입력 기준 · 미확인 항목 있음)`) | `0원` 또는 계산액 |
| 입찰 전 핵심 요약·위험 판단 근거·종합 판단·배당 근거·복사 요약 | `판단 보류 (미확인 항목 있음)` / `미확인` | 확정 수치 |
| 입찰가·필요 현금 계산(`app-v2-bid-plan.js`) | `data-bid-plan="confirmationWarning"` 경고 + `message`·최대 응찰가 note에 **"인수금액 0원을 가정한 가정 시뮬레이션"** 명시 | 경고 없음 |

- 실제 위험(대항력 임차인·특수권리 등)이 확인 완료된 입력에서 발견되면 기존처럼 `위험도 높음`/`주의/인수검토`로 표시된다(샘플 2번).
- 미확인 상태에서 위험 징후가 보이면 `판단 보류`를 유지하되, 요약 문구에 "고위험 징후는 보이지만 미확인 항목 때문에 확정 판단을 보류"임을 함께 안내한다.
- Step 2의 "4. 확인 완료 체크" 체크박스를 바꾸면 120ms 디바운스 후 자동 재분석하며, 입력 단계를 유지한다(`runAnalyze({ keepStep: true })`).

## 2. 저장 키 물건번호(itemNo) 분리 전수 점검

| 저장소/키 | 범위 | 조치 |
|---|---|---|
| `auction-note:v2.2:case:{법원}:{연도}:{사건번호}#{물건번호}` | 사건 초안(manual·report·확인 체크) | 기존 유지(persist.js) + case-reset.js 키를 동일 형식으로 맞춤 |
| `auction-note:v2:spec-extraction:{caseKey}` | 명세서 추출 초안 | `__auctionCaseScope.currentCaseKey()`가 `#물건번호` 포함하도록 수정 |
| `auction-note:v2.2:bid-plan:{법원}:{사건번호}#{물건번호}` | 입찰가 입력 | bid-plan·molit-trades 기존 유지 + case-reset 삭제 후보 키·copy-summary 조회 키에 `#물건번호` 추가 |
| `auction-note:v2:external-verification:{법원}:{사건번호}#{물건번호}` | 외부 검증 메모 | caseKey에 `#물건번호` 추가 |
| `auction-note:v2:location-geocode` (단일 슬롯, `caseKey`로 검증) | 입지 좌표 | `rawCaseKey()`를 `법원:사건번호#물건번호`로 수정 |
| `auction-note:v2:molit-trades` (단일 슬롯, `location.caseKey`로 검증) | 실거래가 결과 | location caseKey가 물건번호를 포함하므로 물건별로 분리 |
| `auction-note:v2:molit-area:{caseKey}` / `molit-subject:{caseKey}` | 거래 활발도 입력 | 기존 `stateCaseIdentity()`에 itemNo 포함 유지 |
| `auction-note:v2:date-candidate-memo:{사건번호}#{물건번호}` | 후보 메모 | copy-summary 메모 키에도 `#물건번호` 추가 (candidate-stack·saved-tab·date-source 기존 유지) |
| `auction-note:v2:saved-candidates` / `date-candidate-stack` | 후보 목록 | 각 항목 `caseNo + itemNo` 키 유지 |
| `auction-note:v2:selected-date-candidate` | 일회성 후보 전달 | itemNo 포함, 샘플/새 선택 시 초기화 |
| `auction-note:v2:final-judgment` | 현재 report에서 900ms마다 파생되는 요약 캐시(입력 저장 아님) | report 변경 시 즉시 재계산 |
| `auction-note:v2:pick-filters` | 전역 필터 | 물건별 데이터 아님 |
| `auction-note:v2:active-case-key` | 세션 활성 키 | 물건번호 포함 키로 동기화 |

- 안내 문구 수정: `입력값은 법원·연도·사건번호·물건번호 기준으로 자동 저장됩니다. 다른 사건·물건 입력값은 표시하지 않습니다.` (persist.js 상태 문구, case-reset.js 초기화 안내).
- 샘플 모드(`state.raw.sample === true`)는 persist 저장·case-reset 사건 전환·초기화를 건너뛴다(체험 데이터가 실제 사건 저장영역을 건드리지 않음).

## 3. 매각기일 목록 건수·0% 할인율

- `src/dateRecommendations.js`:
  - `applyFiltersWithMeta()`가 `items(표시 목록)`, `matchedCount(조건 충족 전체 물건)`, `extractedCount(응답에서 중복 제거한 물건)`, `limit`, `maxItemsPerCase`를 반환.
  - 응답에 `matchedCount`, `extractedCount`, `limit`을 포함(기존 `applyFilters()` 배열 반환은 유지).
- 목록 상단: `전체 {matchedCount}개 물건 중 {표시}건 표시 (사건당 최대 {maxItemsPerCase}건)` — 기존 "표시 10건 · 전체 10건"처럼 잘린 목록을 전체로 오인하게 표시하던 문제 수정. 출처 줄의 잘못된 "같은 사건은 물건번호별 최대 3건" 문구도 제거(사건당 최대 3건).
- 할인율 0%: `percent()`가 0을 `0.0%`로 표시하고, 값이 없거나 계산 불가일 때만 `-`.
  - `app-v2-date.js`, `app-v2-candidate-stack.js`, `app-v2-saved-tab.js`, `app-v2-bulk-tab.js` 모두 동일 규칙으로 정리(미확인은 NaN → `-`).
  - 대법원 fixture `2024타경4291`: 감정가 = 최저가 `1,177,143,000원` → 최저가율 100.0% / 할인율 0.0%로 표시 확인.

## 4. 대법원 동일 금액 반복(일괄매각) 대조 — 2026-12-29 캡처 fixture 기준

> 별도 실서버 호출 없이, 2026-12-29 대법원 법원경매정보 실제 응답을 캡처해 둔 `tests/fixtures/court-2024-114426.json`, `tests/fixtures/court-date-list-cheonan-20261229.json`을 1차 근거로 대조했다.

### 사건내역(PGJ15A) 응답
- `dlt_dspslGdsDspslObjctLst`의 각 행은 **물건번호 `dspslObjctSeq`** 와 **평가그룹 `dspslGdsSeq`** 를 함께 내려준다. 일괄매각이면 여러 물건번호가 같은 `dspslGdsSeq`와 같은 `aeeEvlAmt`(묶음 전체 감정가)를 공유하고 `dspslGdsRmk`에 `일괄매각` 문구가 들어온다.
- `2024타경114426` 실측:

| 묶음 | 물건번호 | 감정가(묶음 전체) | 비고 |
|---|---|---|---|
| group 32 | 32(토지)·33(건물) | 792,146,520원 | `dspslGdsRmk = 일괄매각`, 매각기일·최저가 없음 |
| group 34 | 35~47 (13개) | 12,692,733,170원 | `일괄매각, 제시외 ... 목록41,46,47 ...` |
| group 35 | 48·49 | 1,158,852,480원 | `일괄매각, 감정평가서 ...` |
| group 37 | 51~59 (9개) | 9,664,728,840원 | `일괄매각, 목록56 건물 ...` |

- 개별 물건번호는 각각 `dspslObjctSeq`(물건번호) 순으로 분리되고, 같은 묶음이면 감정가·최저가·유찰횟수가 동일하게 반복된다.
- 표시 보완: `src/crawler.js`가 item에 `remark`, `groupItemCount`, `groupItemNos`, `batchSale`, `batchSaleBasis`를 추가.
  - 물건번호 선택 목록: `35번 · ... · 감정 12,692,733,170원 · 최저가 미확인 · 유찰 0회 · 일괄매각 13개 묶음(물건 35~47 · 묶음 전체 기준)`
  - 선택 카드: `일괄매각 묶음 · 물건 35~47 (13개) · 감정가·최저가는 묶음 전체 기준 · 일괄매각, 제시외 ...`
  - `dataNotes.items`에도 일괄매각 공유 평가그룹 안내 추가.

### 매각기일 목록(searchControllerMain) 응답
- `maemulSer`(매물/평가 묶음 번호)가 같고 `mokmulSer`(물건번호)만 1..N으로 다르게 내려오며 감정가·최저가가 반복된다.
- 실측: `2024타경1780` — `maemulSer=1`, `mokmulSer 1~6`, 감정가 518,995,750 / 최저가 254,308,000 동일. `2024타경5560` — `maemulSer=1`, `mokmulSer 1~6` 동일 금액. `2024타경114426` 목록(27행)은 `mokmulSer`별로 `maemulSer`가 달라 묶음 아님.
- 표시 보완: `annotateDateBatchGroups()`가 사건+`maemulSer` 묶음을 계산해 `batchGroup`, `batchGroupCount`, `batchGroupLabel`을 추가. 행/카드에 `일괄매각 묶음 6개(물건 1~6)` 표시.

## 5. 샘플 체험 (체험용 가상 데이터 · 실제 경매 아님)

| 샘플 | 시나리오 | 입력/확인 상태 | 기대 결과 |
|---|---|---|---|
| 1번 | 확인 완료 · 선순위 없음 | 말소기준 근저당 2023.05.02 / 임차인 없음 / 특수권리 없음 / 확인 3종 체크 | `위험도 낮음`, `권리클린`, 인수금액 `0원` |
| 2번 | 대항력 임차인 · 인수금액 있음 | 말소기준 근저당 2024.03.15 / 임차인 전입 2022.11.20·확정 2022.11.21·보증금 260,000,000 / 확인 3종 체크 | `위험도 높음`, `주의/인수검토`, 인수금액 `46,115,000원` |
| 3번 | 공식 서류·권리 미확인 → 판단 보류 | 말소기준 근저당 2023.08.10 / 임차인·특수권리 없음 / 확인 3종 미체크 | `판단 보류 (미확인 항목 있음)`, 인수금액 `미확인`, 입찰가 카드 가정 시뮬레이션 경고 |

- 유찰/할인 정합성: 모든 샘플 `failCount=1`, `minBidRatePct=70`, `discountRatePct=30`, `minPrice = appraisal × 70%`(유찰 1회 = 70% 최저가율/30% 할인). 기존 "유찰 0회인데 할인 30%" 모순 제거.
- 전환 버그 수정:
  - 원인 1: 샘플 `load()`가 검색 탭을 클릭하기 전에 폼을 채워, 탭 클릭이 홈 패널을 다시 그리면서 사건번호가 지워짐 → **탭 전환 → 폼 채우기** 순서로 수정하고 250ms 뒤 한 번 더 맞춤(비동기 법원 목록 대응).
  - 원인 2: 물건 선택 "이 물건 조회"가 `/api/fetch`로 대법원 조회를 시도 → 샘플이면 `window.__auctionSample.load(picked)`로 로컬 전환. 샘플 사건 폼으로 조회 버튼을 눌러도 `/api/fetch`를 호출하지 않음.
  - 샘플 모드에서는 persist/case-reset이 개입하지 않아 1→2→3 전환이 즉시 반영된다.

## 6. 검증

- 단위·통합: `npm test` 전체 PASS (`tests/unconfirmed-rights-and-sample.test.js` 추가, `test:unconfirmed-rights`).
- Playwright 로컬 검증(`/workspace/work/GM-verify/verify_pr55.py`, mock court fixture):
  - 데스크톱 1280×900 / 모바일 390×844
  - 결과: **43/43 PASS**, 콘솔 에러 0
  - 확인 항목: 미확인→판단 보류·인수금액 미확인·권리클린 미노출, 확인 3종 체크 후에만 권리클린/0원, 샘플 1→2→3 전환 시 `/api/fetch` 0회·`사건번호를 입력해주세요` 미발생, 전체 40개 물건 중 10건 표시(사건당 최대 3건), 할인율 0.0% 표시, 일괄매각 묶음 표시, 동일 사건 물건번호 1·9 입력 분리 저장
- 스크린샷:
  - `browser/pr55_unconfirmed_guard_mobile.png`
  - `browser/pr55_sample_switch_mobile.png`
  - `browser/pr55_date_counts_mobile.png`

---

## 7. 추가 QA P0 1~6 (12/29 16:28~16:34) 반영

같은 브랜치·같은 PR #55에 포함. P1(7~11번: 일괄조회 `-`·필터 잔류, 2024타경4291 유찰횟수, 근린시설 아파트 실거래, 온비드 502 상태, 상단 메뉴 전환 시 카드 잔류/리스크 CTA)은 이번 PR에 섞지 않고 다음 PR로 분리한다.

### P0-1 동기화·물건번호 기준 통일
- 공용 헬퍼 `public/app-v2-item-scope.js` 추가(모든 스크립트보다 먼저 로드).
  - 정본 물건 키 = `법원:사건번호#물건번호` (예: `천안지원:2026타경90001#1`).
  - `parseStoredKey`/`canonicalKey`가 구 키 `법원:연도:사건번호#물건번호`(`auction-note:v2.2:case:천안지원:2026:2026타경90001#1`)도 같은 정본 키로 정규화한다.
  - `activeKey()`는 `active-case-key`에 prefix가 붙어 저장돼 있어도 정본 키로 비교한다.
- 저장 키 통일: 사건 초안(`auction-note:v2.2:case:`), 초안 삭제 후보, `active-case-key`, spec-extraction 초안이 모두 `법원:사건번호#물건번호` 형식으로 동작한다. 구 키는 읽기 시 자동 폴백(`legacyKeys`)으로 복원하고, 다음 저장 때 정본 키로 옮긴다.
- 입찰가·외부검증·입지 캐시·실거래 캐시·복사요약·PICK/저장 후보/날짜 후보/후보 메모는 `__auctionItemScope`를 통해 같은 정본 키를 사용한다.
- 샘플 모드에서도 `active-case-key`를 현재 물건 키(`천안지원:2026타경90001#1`)로 갱신하고, 물건번호가 바뀌면 이전 입지·실거래·최종판단 임시값을 비운다.
- 불일치 차단:
  - 최종판단 카드: report key와 활성 key가 다르면 `판단 보류`로 덮고 "불일치(이전 결과 사용 차단)" 문구 표시. 다른 물건의 입지(`location.caseKey`)·실거래(`molit-trades.location.caseKey`) 캐시는 로드하지 않는다.
  - 실거래 캐시(`loadCachedTradeResult`): `cached.location.caseKey !== 현재 물건 키`면 무조건 폐기.
  - 입지 캐시: 기존처럼 `caseKey !== rawCaseKey()`면 폐기(이제 정본 키).
  - 복사 요약 2종: 불일치 시 입지·실거래·종합판단 섹션을 빼고 경고 줄을 남긴다.
- 검증: 샘플 1번 동기화 카드에서 현재 key·임시 key가 모두 `천안지원:2026타경90001#1`, 상태 "정상/일치".

### P0-2 입찰 가능 범위 검증
- `computeCoreSnapshot`: `hasPlannedBid`, `belowMinBid = plannedBid < 최저매각가격`, `bidEligible` 추가.
- 최저가 미만 입찰 예정가:
  - `message` = `입찰 불가: 입찰 예정가 100,000,000원가 최저매각가격 200,900,000원보다 낮습니다...`
  - 상단 ROI 강조 `입찰 불가`, 세후수익 `입찰 불가`, 수익 등급 없음(`-`), 손익분기 `입찰 불가`.
  - 최종판단 = `입찰 불가`(danger), 판단 근거에 "입찰 불가 · 수익·수익률 계산 제외".
  - PICK `roiForEntry` → `bidInvalid: true`, `available:false`, `basisLabel: 입찰 불가 · 최저가 N원 미만`; `filterPicks`에서 입찰 불가 후보 제외(요약·추천에서도 제외).
- 최대 응찰가 역산가가 최저가보다 낮으면 `maxBid.feasible=false`, `belowMinBid=true`, 표시 `가능한 입찰 구간 없음`, note `목표 수익을 만족하면서 최저매각가격 N원 이상으로 입찰할 수 있는 구간이 없습니다(역산가 ... < 최저가)`.
- 검증: 샘플 1번 최저가 200,900,000원에 100,000,000원 입력 → 모든 표시 `입찰 불가`; 목표 매도가 150,000,000원 → `가능한 입찰 구간 없음`(역산가 127,951,504원).

### P0-3 계산 가정 일관성
- 핵심 수익성(세후수익·수익률·수익등급)은 **예상 매도가** 기준으로 계산하고, 목표 매도가는 **최대 응찰가 역산에만** 사용한다.
  - `roiHighlightOf`: 예상 매도가 우선(기존 목표 매도가 우선 → 변경). `basis`에 `예상 매도가 300,000,000원 기준 · 현재 입찰가 수익성 계산` 표시, note에 "목표 매도가 150,000,000원는 최대 응찰가 역산에만 사용".
  - `profitSaleBasis` 줄 추가: `적용 매도가: 예상 매도가 300,000,000원 (현재 입찰가 수익성 계산용) · 목표 매도가 ...는 최대 응찰가 역산에만 사용 · 양도세: ...`.
  - 최종판단·복사요약 2종의 입찰가 산정 근거에 적용 매도가와 목적을 명시.
  - PICK `roiForEntry`: 예상 매도가 > 목표 매도가 > 실거래 평균 순으로 적용하고 `예상 매도가 기준(현재 입찰가 수익성)`을 가정 문구에 표시.
- 입찰가 공란 버그: `plannedBid <= 0`이면 `suggestedLoan=0`, `loanAmount=0`, `requiredCash=0`으로 계산하고 화면은 `-`(대출 출처 `입찰가 미입력 — 계산 안 함`). 감정가 기준 대출(172,200,000원)이 혼자 표시되던 문제 제거.
- 검증: 예상 매도가 300,000,000원 + 목표 매도가 150,000,000원 동시 입력 시 상단 ROI·핵심 세후수익·최종판단이 모두 예상 매도가 기준으로 일치(세후수익 22,037,351원), old 387.2% 미표시; 입찰가 공란 시 대출·필요현금 `-`.

### P0-4 세율 검증 (소득세법 제104조)
- `SHORT_TERM_RATE`를 용도별로 분리:
  - 주택(조합원입주권·분양권 포함): 1년 미만 **70%**, 1~2년 **60%**.
  - 그 밖의 자산(토지·상가 등 비주택): 1년 미만 **50%**, 1~2년 **40%**.
  - 2년 이상: 누진세율(6~45% + 누진공제).
  - 물건종별 미확인: 주택 특례를 임의 적용하지 않고 비주택 기준(50%/40%)으로 계산하되 라벨에 `물건종별 미확인(비주택 기준)`을 표시하고 안내 문구에 주택 70/60% 가능성을 함께 명시.
- `holdingTaxRule(months, propertyKind)`로 실제 계산 함수 분기, `computeCoreSnapshot`이 `detectPropertyKind` 결과를 전달.
- 안내 문구(동적 `taxModeNoteText`, 정적 요약 문구, 상세 가정 노트, 매매사업자 안내) 모두 70/60%·50/40%로 정정.
- 단위 테스트: 6/12/23/24개월 × housing/non_housing/unknown, 아파트 6개월 70%·근린생활시설 6개월 50% 계산 확인.

### P0-5 문서 분석과 현재 물건 분리
- `documentRelation(payload)` 추가: 문서 추출 법원·사건번호 vs 현재 물건(법원·사건번호) 비교 → `matched` / `mismatch` / `no_identity` / `no_current` / `current_is_sample`.
- `applyDocumentResult`는 `relation === 'matched' && options.relationConfirmed === true && forceSeparate !== true`일 때만 현재 물건에 추출값을 반영한다.
- 그 외(식별 정보 없음·다른 사건·현재가 샘플)는 **별도 문서 사건**으로 분리:
  - `state.manual`을 초기화(`resetManualForDocument`)하고 문서에서 추출된 값만 반영.
  - `state.raw`는 문서 파싱 결과만 사용. 법원·사건번호가 없으면 `문서-YYYYMMDD-HHMM` / `문서분석`, 물건번호 1, `sample:false`. 기존 물건의 감정가·최저가·권리·입력값을 전혀 가져오지 않는다.
  - 문서에서 최저가·감정가를 찾지 못하면 `report.priceAssumed=true`로 표시하고 분석 카드에 "가정치(1억 원)로 계산, 실제 금액 확인 필요, 이전 물건 금액 미사용" 안내.
- UI(`app-v2-doc-analyze.js`): PDF/텍스트 추출 후 자동 반영하지 않고 "문서 연결 확인 · 추출값 검토" 패널을 띄운다. 문서 추출 법원·사건번호·감정가·최저가와 현재 화면 물건을 나란히 보여 주고, 일치하면 `추출값을 현재 물건에 반영`, 아니면 `별도 문서 사건으로 분석 (현재 물건과 분리)` 버튼을 명시적으로 눌러야 반영된다.
- 검증: 샘플 1번이 열린 상태에서 사건번호·법원 없는 가상 문서를 입력 → relation `no_identity`, 자동 반영 없음(샘플 유지) → 별도 문서 분석 클릭 → `문서-...`/`문서분석`, 최저가·감정가 빈값, 샘플 금액 미사용, 분석 카드에 가정치 경고 표시.

### P0-6 샘플이 실제 추천에 포함되는 문제
- 분석 report에 `sample` 플래그 기록(`analyzer.js`).
- PICK `collectPool`·`filterPicks`에서 `sample===true` 또는 샘플 사건번호(`2026타경90001`)를 항상 제외 → 오늘의 PICK·지역 통계·추천에서 빠짐. 기존 브라우저에 남아 있던 구 샘플 저장분도 자동 배제.
- 저장 후보(`saved-tab`, `candidate-stack`): 샘플 항목 로드 시 제외, 샘플 후보 저장 금지. 기존 `persist`/`case-reset` 샘플 저장 스킵과 함께 실제 저장 영역을 건드리지 않는다.
- 두 종류 요약 복사(`app-v2-copy-summary.js`, `app-v2-final-copy-bridge.js`)에 공통으로 다음을 포함:
  - `물건번호: N번`
  - 샘플이면 `샘플: 체험용 가상 데이터 — 실제 경매 물건 아님 · 저장·추천·지역 통계 제외`
  - `동기화: 현재 key ... / 임시 key ... → 일치/확인 중/불일치(이전 입지·시세·판단 결과 사용 차단)`
  - `판단 근거: 확인 완료된 입력 기준` 또는 `미확인 항목 있음(...) → 판단 보류`
- 검증: 샘플 1번 분석 상태에서 오늘의 PICK에 샘플 미노출, 두 요약 복사 모두 샘플 표시·물건번호 1번·동기화 key(`천안지원:2026타경90001#1`)·판단 근거 포함.

### 추가 검증 결과
- `npm test`: 전체 PASS (`tests/unconfirmed-rights-and-sample.test.js`에 P0 1~6 단위·소스 가드 추가).
- Playwright `/workspace/work/GM-verify/verify_pr55.py`: **67/67 PASS**, 콘솔 에러 0.
  - 추가 스크린샷: `browser/pr55_p0_bid_guard_desktop.png`, `browser/pr55_p0_doc_separate_desktop.png`, `browser/pr55_date_zero_discount_mobile.png`.
- P1은 다음 PR로 분리.
