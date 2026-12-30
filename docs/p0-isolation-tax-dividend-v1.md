# 12/30 낙찰노트 검수 P0 1~5 수정 정리

브랜치: `fix/p0-isolation-tax-dividend-v1` (base `origin/main` `e37e82de2d48`)
범위: P0 1~5 수정 + 자동 회귀 테스트만 포함. P1 6~17·디자인 변경·새 기능은 다음 PR로 분리.

## P0-1 샘플 권리정보가 실제 사건으로 넘어감

**원인**
- 샘플 체험 중에는 `prepareForSearchCase()`가 `s.raw?.sample`을 이유로 조기 반환해 사건 초기화를 건너뛰었다.
- 실제 사건 `/api/fetch` 응답이 `state.raw`를 교체하는 순간과 `app-v2-case-reset.js`의 250ms 감시 타이머 사이에 `app-v2-persist.js`의 1초 저장 타이머가 먼저 돌면, 샘플 `state.manual`(임차인·근저당·확인 완료)이 새 실물 사건 키로 저장될 수 있었다(race). 그 뒤 감시 타이머가 그 저장값을 복원해 샘플 값이 Step 2에 남았다.
- 샘플→실물뿐 아니라 같은 사건의 다른 물건번호(#6↔#7) 전환에서도 같은 race가 가능했다.

**수정**
- `state.__caseDataKey`(현재 `manual`·`report`가 귀속된 물건 키)와 `state.__caseDataIsSample`을 도입했다. 샘플 로드 시 샘플 물건 키로 표시한다.
- `core.fetchCase`가 새 `raw`를 넣은 직후 같은 동기 실행 안에서 `window.__auctionCaseScope.onRawReplaced()`를 호출한다. 새 물건 키(법원+사건번호+물건번호)가 기존 귀속 키와 다르면 `resetCaseRuntimeState()`로 권리·임차인·근저당·확인 완료·가정값(`documentMeta` 포함)을 완전히 초기화하고, 새 물건의 저장값이 있을 때만 복원한다.
- `prepareForSearchCase(overrideItemNo)`에서 샘플 조기 반환을 제거하고, 조회 시작 시점에 폼/물건번호 기준으로 다른 사건이면 먼저 비운다.
- `persist.saveCaseState()`는 `raw.sample`·`__caseDataIsSample`이거나 `__caseDataKey !== identity.key`면 저장하지 않는다. `run()`도 귀속 키가 다르면 전환 처리를 기다린다.
- 같은 물건을 다시 조회한 경우(귀속 키 동일)에만 기존 입력값을 유지한다.

**테스트**
- `tests/p0-isolation-tax-dividend.test.js` P0-1: 샘플 3번 입력 → 실물 6번 도착 직후 저장 타이머 선행(race)에도 저장 0 → `onRawReplaced` 완전 초기화 → 6번 저장 → 7번 초기화·저장 → 6번 복귀 시 6번만 복원 → 새로고침 복원 → 샘플→새 사건 누출 차단.
- Playwright `tests/e2e/p0_isolated_tax_dividend_e2e.py` main flow(모바일·데스크톱): 일괄조회→`천안지원 2024타경114426` 물건 6번→기본정보 조회→Step 2 깨끗한 초기화 확인 → 문서 연결 확인 → 물건 7번 → 6번 복귀 → 새로고침.

## P0-2 문서 연결 기준에 물건번호 누락

**원인**
- `documentRelation()`이 법원·사건번호만 비교해 같은 사건 다물건(예: 59개)에서 다른 호실 문서도 `matched`로 붙었다.
- 문서 파서가 물건번호를 추출하지 않았다.

**수정**
- `documentRelation()`이 `meta.itemNo` / `raw.basic['물건번호']` / `raw.mokmulSer`·`maemulSer`까지 비교한다.
  - 법원·사건번호·물건번호 모두 같음 → `matched`
  - 같은 사건이지만 물건번호가 다름 → `item_mismatch` (자동·수동 모두 현재 물건에 붙이지 않고 별도 문서 사건)
  - 문서 물건번호 누락 또는 현재 물건번호 미선택 → `item_missing` (자동 연결 차단)
- `documentApplyPolicy()`로 반영 정책을 분리: `matched` + 명시적 반영만 허용하고, `item_missing`은 문서에 물건번호가 없고 현재 물건번호가 있을 때 **사용자가 "물건번호 직접 확인" 체크박스를 선택한 경우에만** 반영한다. 불일치는 체크로도 반영 불가.
- 문서 분석 UI(`app-v2-doc-analyze.js`)에 추출 물건번호 표시, 관계별 안내, `data-doc-item-confirm` 체크박스와 수동 확인 버튼을 추가했다.
- `src/documentParser.js`가 `물건번호`/`mokmulSer`/`maemulSer` 라벨에서 물건번호를 추출해 `raw.basic['물건번호']`, `raw.selectedItemNo`, `meta.itemNo`에 넣는다.
- 별도 문서 사건은 저장 키에 `~doc`를 붙여 실제 경매 물건 저장소(`...#6`)와 충돌하지 않게 했다.

**테스트**
- P0-2 단위 테스트: 일치 / 다른 호실(불일치) / 물건번호 누락 / 다른 사건 / `mokmulSer` / 현재 물건번호 미선택 경계 + 문서 파서 물건번호 유무.
- Playwright: 실물 6번에서 문서 텍스트로 `matched` / `item_mismatch` / `item_missing` UI와 체크박스 활성화·취소 후 현재 입력값 유지 확인.

## P0-3 대출 한도 입력과 목표 수익률 충돌

**원인**
- 대출이 총투입자금(입찰가+취득비용+인수금) 이상이면 `requiredCash=0`인데도 ROI를 0%로 표시하고, `solveMaxBid`가 "requiredCash ≤ 0이면 세후수익 ≥ 0"으로 통과시켜 목표 수익률과 무관한 손익분기 수준 응찰가를 목표 수익률 최대 응찰가처럼 보여 줬다.

**수정**
- `equityCollapsed = hasPlannedBid && requiredCash <= 0`과 `roiAvailable`을 snapshot에 추가했다.
- 자기자본 0원 이하이면 ROI·수익률 강조·수익 등급을 `산출 불가`로 막고, `computePlan`에서 `maxBid.blocked=true`(금액 0)로 최대 응찰가 추천과 손익분기 응찰가 역산을 중단한다.
- 안내 문구: `자기자본 0원 이하 — 대출 반영액 ≥ 총투입자금이라 수익률·최대 응찰가를 산출할 수 없습니다. 입찰보증금 X원은 입찰 시 별도 현금이 필요합니다.`
- 수익률 강조 카드·핵심 결과 경고(`equityConflictWarning`)·최대 응찰가 라벨에 같은 차단 문구를 표시한다.

**테스트**
- P0-3 단위 테스트: 샘플 1번 입찰 200,900,000 / 매도 300,000,000 / 대출 300,000,000 → 필요 현금 0, 수익률·최대 응찰가 차단, 보증금 20,090,000원 별도 현금 안내. 대출 = 총투입자금 경계(차단) / 1원 적음(정상) 검증.

## P0-4 개인 양도세 필요경비에서 보유기간 대출 이자 제거

**원인**
- `deductibleCost`에 `holdingInterest`가 포함되어 일반 개인 양도소득세 양도차익에서 주택담보대출 이자를 필요경비로 공제했다(국세청 양도소득세 안내상 일반 개인 주택담보대출 이자는 필요경비 불산입).

**수정**
- **현금 지출(총취득비용·총비용·세후 순수익)** 과 **세법상 양도소득세 필요경비** 를 분리했다.
  - `totalAcquisitionCost`·`totalBurden`·`totalCost`·`afterTaxProfit`에는 `holdingInterest`를 그대로 반영.
  - 개인 모드 `deductibleCost`에서는 `holdingInterest` 제외(`nonDeductibleHoldingInterest`, `taxDeductibleHoldingInterest` 노출).
  - 매매사업자(단타) 모드는 차입금 이자를 사업소득 필요경비로 반영(기존 동작 유지).
- UI: 핵심 결과·상세 영역·세금 가정 노트에 `보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)`을 명시하고, 필요경비 항목 라벨을 `양도세 필요경비(공제 가능)`으로 바꿨다.

**테스트**
- P0-4 단위 테스트: 샘플 1번 대출 200,900,000·연 4%·6개월 → 보유이자 4,018,002원. 이자 유무로 `deductibleCost`·`taxableBase`·`totalTax` 동일(미공제), `totalCost`·`afterTaxProfit` 차이 4,018,002원(현금 반영). 기존 공제식 대비 세금 차이 3,093,861원(주택 70%+지방세 10%, 약 309만 원).
- 기존 입찰가 계산 테스트 기대값을 보유이자 불산입 기준으로 갱신했다.

## P0-5 배당요구 여부가 입력·계산에 없음

**원인**
- 임차인 모델에 배당요구 여부·배당요구일·종기 충족·대항력 발생일이 없어, 배당요구 '없음' 임차인도 배당으로 전액 충당되고 인수금액 0원으로 표시됐다. 배당요구 미확인도 0원으로 확정됐다.

**수정**
- **명세서 후보 추출**(`app-v2-spec-extractor-parser.js`): 임차·점유 후보에 `배당요구 여부(있음/없음/미확인)`, `배당요구일`, `배당요구종기`, `종기 충족 여부`, `대항력 발생일`, `점유개시일`을 포함. 문장형 `배당요구 없음`도 추출하며, 문서의 `배당요구종기`와 배당요구일을 비교해 충족 여부를 자동 판정한다. (문서 문장의 `없음`을 미확인으로 버리던 UNKNOWN 필터 예외 처리)
- **수동 입력/편집 UI**(`app-v2-core.js`): 임차인 카드에 `배당요구 여부`(미확인/있음/없음), `배당요구일`, `배당요구종기 충족 여부`(미확인/충족/미충족), `대항력 발생일`(비우면 전입일 기준·미확인 허용) 추가. `validate`·`persist`·`case-reset`·`spec-extractor` 저장/복원/반영 경로에 새 필드를 보존한다.
- **분석 엔진**(`src/analyzer.js`):
  - 대항력 있음 + `배당요구 없음`(또는 종기 미충족) → 배당 시뮬레이션에서 제외하고 **보증금 전액을 인수금액**으로 계산(위험도 danger, 인수 항목 라벨 `배당요구 없는 대항력 임차인 인수 보증금`).
  - 대항력 있음 + `배당요구 있음·종기 충족` → 기존처럼 배당 참여, 미배당 금액만 인수.
  - 배당요구 미확인·종기 미확인·대항력 불명확(또는 말소기준 미확정) → **인수금액 0원으로 확정하지 않음**. `inherited.status='unclear'`·`unclear=true`, `confirmation.confirmed=false`, 판단 보류(`판단 보류 (미확인 항목 있음)`), 인수 항목·화면에 `미확인/인수 가능성 확인 필요`를 표시하고 보수적으로 보증금 잔액을 인수 가능액에 반영한다.
  - 소액임차인 최우선변제도 배당요구 자격이 있을 때만 적용한다.
- **입찰가 카드**(`app-v2-bid-plan.js`): 입찰 예정가 기준 배당 재계산(`recomputeAllocationAtBid`)에도 같은 규칙을 적용하고, unclear 보고서는 `inheritedUnconfirmed`로 가정 시뮬레이션 처리한다.
- **화면**: 분석 카드·임차인 상세·배당 계산 근거 카드·요약 복사에 배당요구 상태와 차단 문구를 표시한다. PICK 분류도 배당요구 불명확 건을 권리클린으로 분류하지 않는다.
- 샘플 2번 시나리오에 배당요구 있음·종기 충족을 넣어 기존 인수금액 46,115,000원 산식이 유지되게 했다.

**테스트**
- P0-5 단위 테스트: 명세서 후보 추출(배당요구 없음/있음/종기 충족·미충족·대항력 발생일·점유개시일), 수동 입력·저장 경로 필드 가드, `배당요구 없음`→전액 인수(배당 제외), `종기 미충족`→전액 인수, `있음+충족`→0원 확정, `미확인`/`종기 미확인`/`대항력 불명확`→unclear·판단 보류·0원 확정 금지, PICK 권리클린 차단.
- Playwright: 샘플 1번 임차인에 배당요구 미확인 → `미확인/인수 가능성 확인 필요`·판단 보류 확인 → `없음` → 전액 인수 90,000,000원 → `있음`+`충족` → 배당 후 0원 확정.

## 검증 결과

- `npm test`: 72개 스텝 전부 통과(신규 `tests/p0-isolation-tax-dividend.test.js` 포함).
- Playwright 회귀 `tests/e2e/p0_isolated_tax_dividend_e2e.py`: 모바일 390×844 + 데스크톱 1440×900 전체 **94/94 통과**, 콘솔 에러 0, 실패 응답 0, 가로 오버플로 0.
  - 로컬 테스트 서버에 카카오 REST 키가 없어 발생하는 `/api/location/geocode` 400만 테스트 하네스에서 200 빈 결과로 고정했다(앱 로직 변경 아님).
- 모바일 스크린샷(`/workspace/browser/`):
  1. `01_p0_step2_clean_after_sample_to_real_mobile.png` — 샘플→실물(6번) 전환 후 깨끗이 초기화된 Step 2
  2. `02_p0_equity_zero_block_and_interest_nondeductible_mobile.png` — 자기자본 0원 이하 충돌 차단 + 보유이자 세법상 필요경비 불산입 안내
  3. `03_p0_dividend_claim_unknown_block_mobile.png` — 임차인 배당요구 미확인·인수 가능성 확인 필요 차단

## 미검증 한계
- 실제 PDF 파일 업로드(`/api/analyze/pdf`)와 실제 대법원/Kakao 실서버 호출은 로컬 mock fixture로 대체해 검증하지 않았다. 문서 파서의 `물건번호` 추출은 텍스트 문서 샘플로 검증했다.
- 실제 양도세·배당은 세무사·법원 배당표 확인이 필요하며 이 계산은 참고 추정이다.
- Playwright e2e는 Python Playwright가 있는 환경에서 별도 실행한다(CI의 `npm test`에는 포함하지 않음).
