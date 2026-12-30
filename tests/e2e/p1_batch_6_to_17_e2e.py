#!/usr/bin/env python3
"""12/30 낙찰노트 P1 6~17 + UX/UI 정리 Playwright 검증 (모바일 390x844 + 데스크톱 1440x900).

실행 예 (저장소 루트에서):
  NODE_BIN=$(which node) python3 tests/e2e/p1_batch_6_to_17_e2e.py

mock 대법원 fixture(preload)로 로컬 서버를 띄우고, 변경된 화면·회귀·콘솔 에러 0·가로 오버플로 0을 확인한다.
모바일 대표 스크린샷 3장을 /workspace/browser/pr58_*.png 로 저장한다.
"""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import time

os.environ.setdefault('LD_LIBRARY_PATH', '/workspace/.browserlibs/usr/lib/x86_64-linux-gnu:/workspace/.browserlibs/lib/x86_64-linux-gnu:/workspace/.libs/usr/lib/x86_64-linux-gnu')
os.environ.setdefault('PLAYWRIGHT_BROWSERS_PATH', '/workspace/.browsers')

from playwright.sync_api import sync_playwright  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHOT_DIR = pathlib.Path(os.environ.get('E2E_SCREENSHOT_DIR', '/workspace/browser'))
SHOT_DIR.mkdir(parents=True, exist_ok=True)
OUT_DIR = pathlib.Path(os.environ.get('E2E_OUT_DIR', '/workspace/work/GM-e2e'))
OUT_DIR.mkdir(parents=True, exist_ok=True)

CHECKS = []
CONSOLE_ERRORS = []
BAD_RESPONSES = []
SHOTS = []
BASE = ''


def check(name, ok, detail=''):
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:600]})
    print(('PASS ' if ok else 'FAIL ') + name + ((' :: ' + str(detail)[:300]) if detail != '' else ''), flush=True)
    return bool(ok)


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start_server(port):
    node_bin = os.environ.get('NODE_BIN') or shutil.which('node') or '/workspace/.local/node/bin/node'
    env = {
        **os.environ,
        'PORT': str(port),
        'RATE_LIMIT_MAX': '10000',
        'STATIC_RATE_LIMIT_MAX': '100000',
        'DOC_RATE_LIMIT_MAX': '10000',
        'DATE_RATE_LIMIT_MAX': '10000',
        'NODE_ENV': 'test',
        'FEATURE_ONBID': 'true',
        'ONBID_API_KEY': 'test-onbid-key',
    }
    log = open(OUT_DIR / f'server_{port}.log', 'w')
    proc = subprocess.Popen(
        [node_bin, '-r', './tests/fixtures/mock-court-114426.js', 'src/server.js'],
        cwd=str(ROOT), env=env, stdout=log, stderr=subprocess.STDOUT,
    )
    return proc


def wait_health(base, timeout=15):
    import urllib.request
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(base + '/api/health', timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def attach_error_tracking(page, label):
    page.route('**/api/location/geocode**', lambda route: route.fulfill(
        status=200, content_type='application/json',
        body=json.dumps({'ok': True, 'query': '', 'count': 0, 'documents': [], 'meta': {'totalCount': 0, 'pageableCount': 0, 'isEnd': True}}),
    ))
    page.on('console', lambda msg: CONSOLE_ERRORS.append(f'[{label}] console.{msg.type}: {msg.text[:300]}') if msg.type == 'error' else None)
    page.on('pageerror', lambda err: CONSOLE_ERRORS.append(f'[{label}] pageerror: {str(err)[:300]}'))
    page.on('response', lambda res: BAD_RESPONSES.append(f'[{label}] {res.status} {res.url}') if res.status >= 400 and '/api/fetch' not in res.url and '/api/onbid' not in res.url else None)


def overflow_ok(page):
    ov = page.evaluate('() => ({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, iw: window.innerWidth})')
    return ov['sw'] <= ov['cw'] + 1 and ov['sw'] <= ov['iw'] + 1, ov


def goto_step(page, step):
    page.evaluate("(step) => window.__auctionWorkflowShell?.moveTo?.(step)", step)
    page.wait_for_timeout(300)


def load_sample(page, item_no='1'):
    page.click('[data-entry-path="sample"]')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.sample === true && window.__auctionV2?.state?.report", timeout=15000)
    if item_no != '1':
        page.wait_for_selector('#v2ItemNoSelect', timeout=6000)
        page.select_option('#v2ItemNoSelect', item_no)
        page.click('[data-action="pick-item"]')
        page.wait_for_function(f"() => window.__auctionV2?.state?.report?.itemNo === '{item_no}'", timeout=8000)
    page.wait_for_timeout(350)


def home_flow(browser, vname, viewport, shots):
    label = f'home/{vname}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    page.wait_for_timeout(300)
    ok, ov = overflow_ok(page)
    check(f'{label}: 홈 로드·가로 오버플로 0', ok, ov)
    check(f'{label}: 영문 eyebrow 미표시', page.locator('.v2-eyebrow').count() == 0 or not page.locator('.v2-eyebrow').first.is_visible())
    body = page.locator('body').inner_text()
    check(f'{label}: 중복 Step 1 캡션 제거', 'Step 1 —' not in body)
    if shots:
        page.evaluate("() => window.scrollTo(0, 0)")
        page.screenshot(path=str(SHOT_DIR / 'pr58_01_home_clean_mobile.png'))
        SHOTS.append(str(SHOT_DIR / 'pr58_01_home_clean_mobile.png'))
    ctx.close()


def bid_flow(browser, vname, viewport, shots):
    label = f'bid/{vname}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    load_sample(page, '1')
    goto_step(page, 'bid')
    page.wait_for_selector('#v2BidPlanCard', state='visible', timeout=8000)
    page.click('#v2BidPlanCard details.v2-bid-advanced-inputs > summary')
    page.wait_for_selector('#v2BidPlanCard [data-bid-plan-field="loanAmount"]', state='visible', timeout=4000)
    page.fill('#v2PlannedBidInput', '520000000')
    page.fill('[data-bid-plan-field="expectedSalePrice"]', '300000000')
    page.fill('[data-bid-plan-field="loanAmount"]', '300000000')
    page.fill('[data-bid-plan-field="exclusiveArea"]', '59.93')
    page.fill('[data-bid-plan-field="annualInterestRate"]', '4')
    page.fill('[data-bid-plan-field="holdingMonths"]', '6')
    page.wait_for_timeout(500)

    # P1-6: 손익분기 매도가 단일 값
    snap = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { a: s.breakEvenSalePrice, b: s.breakEvenSalePriceSolved, total: s.breakEvenSalePriceTotalCost }; }")
    check(f'{label}: P1-6 손익분기 매도가 단일화(역산값)', snap['a'] == snap['b'] and snap['b'] > 0 and snap['a'] != snap['total'], json.dumps(snap))
    txt_a = (page.locator('[data-bid-plan="breakEvenSalePrice"]').first.text_content() or '').strip()
    expected = f"{round(snap['b']):,}원"
    check(f'{label}: P1-6 화면 표시값 = 역산값', txt_a == expected and txt_a != f"{round(snap['total']):,}원", f'{txt_a} vs {expected} (총비용 {snap["total"]})')

    # P1-7: 음수·범위 초과 입력 차단 + 계산 중단
    page.fill('[data-bid-plan-field="repairCost"]', '-10000000')
    page.wait_for_timeout(400)
    err = page.locator('.v2-bid-error').inner_text()
    msg = page.locator('[data-bid-plan="message"]').inner_text()
    blocked_snap = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { blocked: s.calculationBlocked === true, afterTax: s.afterTaxProfit, maxBlocked: s.maxBid && s.maxBid.blocked }; }")
    check(f'{label}: P1-7 음수 수리비 오류 표시·계산 중단', ('수리비' in err and '0원 이상' in err and '입력 오류' in msg and blocked_snap['blocked'] and blocked_snap['afterTax'] is None and blocked_snap['maxBlocked']), f'{err[:120]} | {blocked_snap}')
    check(f'{label}: P1-7 수익률 칸 계산 중단 표시', (page.locator('[data-bid-plan="roi"]').first.text_content() or '').strip() == '계산 중단' and (page.locator('[data-bid-plan="maxBidAmount"]').first.text_content() or '').strip() == '-')

    page.fill('[data-bid-plan-field="buildingRatio"]', '150')
    page.wait_for_timeout(300)
    err2 = page.locator('.v2-bid-error').inner_text()
    check(f'{label}: P1-7 건물 비율 150% 차단', '건물 비율' in err2 and '150%' in err2 and '0~100%' in err2, err2[:160])
    page.fill('[data-bid-plan-field="buildingRatio"]', '40')
    page.fill('[data-bid-plan-field="repairCost"]', '20000000')
    page.wait_for_timeout(400)
    check(f'{label}: P1-7 정상값 복구 시 오류 해제', page.locator('.v2-bid-error').is_hidden())

    # P1-8: 대출률 0% → 대출 불가
    page.fill('[data-bid-plan-field="loanAmount"]', '')
    page.fill('[data-bid-plan-field="appraisalLoanRate"]', '0')
    page.wait_for_timeout(400)
    loan8 = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { suggested: s.suggestedLoan, loan: s.loanAmount }; }")
    check(f'{label}: P1-8 감정가 기준 대출률 0% → 한도 0원(대출 불가)', loan8['suggested'] == 0 and loan8['loan'] == 0, json.dumps(loan8))
    page.fill('[data-bid-plan-field="appraisalLoanRate"]', '60')
    page.fill('[data-bid-plan-field="bidLoanRate"]', '0')
    page.wait_for_timeout(400)
    loan8b = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { suggested: s.suggestedLoan, loan: s.loanAmount }; }")
    check(f'{label}: P1-8 낙찰가 기준 대출률 0% → 한도 0원', loan8b['suggested'] == 0 and loan8b['loan'] == 0, json.dumps(loan8b))
    page.fill('[data-bid-plan-field="bidLoanRate"]', '80')
    page.fill('[data-bid-plan-field="loanAmount"]', '200900000')
    page.wait_for_timeout(400)

    # P1-9: 매매사업자 모드 세법 정밀화 + 취득세 조건/가정값 경고
    page.click('[data-bid-mode="dealer"]')
    page.wait_for_timeout(500)
    warn = page.locator('[data-bid-plan="acquisitionConditionWarning"]').inner_text()
    check(f'{label}: P1-9 취득세 가정값·미확정 경고 표시', '가정값 · 미확정' in warn, warn[:160])
    page.select_option('[data-bid-plan-field="housingCount"]', 'corp')
    page.wait_for_timeout(400)
    acq = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { rate: s.acquisitionTaxRate, assumed: s.acquisitionTaxAssumed, signal: s.acquisitionSignal }; }")
    check(f'{label}: P1-9 법인 주택 선택 시 6.4%·가정값 해제', acq['rate'] == 6.4 and acq['assumed'] is False, json.dumps(acq))
    page.select_option('[data-bid-plan-field="housingCount"]', '1')
    page.select_option('[data-bid-plan-field="regulatedArea"]', 'no')
    page.fill('[data-bid-plan-field="incomeTaxRate"]', '')
    page.select_option('[data-bid-plan-field="dealerTaxMode"]', 'art64')
    page.select_option('[data-bid-plan-field="otherIncomeType"]', 'salary')
    page.fill('[data-bid-plan-field="otherIncome"]', '80000000')
    page.wait_for_timeout(500)
    dealer = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { mode: s.dealerTaxMode, type: s.otherIncomeType, income: s.otherIncome, art: s.dealerArt64 && { comp: s.dealerArt64.comprehensiveTax, sep: s.dealerArt64.separateTax, applied: s.dealerArt64.appliedTax, which: s.dealerArt64.applied }, tax: s.incomeTax }; }")
    check(f'{label}: P1-9 제64조 비교과세 + 연봉 과세표준 환산', dealer['mode'] == 'art64' and dealer['type'] == 'salary' and dealer['income'] == 66250000 and bool(dealer['art']) and dealer['art']['applied'] == max(dealer['art']['comp'], dealer['art']['sep']), json.dumps(dealer, ensure_ascii=False)[:260])

    # P1-17: 월세 초과보증금
    page.click('[data-bid-mode="individual"]')
    page.fill('[data-bid-plan-field="incomeTaxRate"]', '20')
    page.fill('[data-bid-plan-field="loanAmount"]', '420000000')
    page.wait_for_timeout(300)
    page.click('#v2BidPlanCard details.v2-bid-advanced-inputs > summary') if not page.locator('[data-bid-plan-field="rentDeposit"]').is_visible() else None
    page.fill('[data-bid-plan-field="rentDeposit"]', '250000000')
    page.fill('[data-bid-plan-field="monthlyRent"]', '800000')
    page.wait_for_timeout(500)
    rent = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { net: s.rentNetInvestment, excess: s.rentExcessDeposit, avail: s.rentYieldAvailable, reason: s.rentYieldReason, monthly: s.monthlyRentNet }; }")
    check(f'{label}: P1-17 초과보증금 분리·수익률 계산 불가', rent['net'] == 0 and rent['excess'] > 0 and rent['avail'] is False and '초과보증금' in (rent['reason'] or ''), json.dumps(rent, ensure_ascii=False)[:260])
    check(f'{label}: P1-17 수익률 칸 계산 불가 표시', (page.locator('[data-bid-plan="rentYield"]').first.text_content() or '').strip() == '계산 불가')
    ok, ov = overflow_ok(page)
    check(f'{label}: 입찰가 화면 가로 오버플로 0', ok, ov)
    if shots:
        page.evaluate("() => { const d = document.querySelector('#v2BidPlanCard details.v2-bid-detail-panel'); if (d) d.open = true; }")
        page.wait_for_timeout(250)
        page.evaluate("() => { const el = [...document.querySelectorAll('[data-bid-plan=\"rentYieldReason\"]')].find((e) => e.getClientRects().length); el?.scrollIntoView({ block: 'center' }); }")
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOT_DIR / 'pr58_02_bid_validation_mobile.png'))
        SHOTS.append(str(SHOT_DIR / 'pr58_02_bid_validation_mobile.png'))
    ctx.close()


def docs_and_spec_flow(browser, vname, viewport, shots):
    label = f'docs/{vname}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    # 무료 공고문: 12/29처럼 3종 모두 '아직 공개 전'인 응답
    page.route('**/api/case-documents**', lambda route: route.fulfill(
        status=200, content_type='application/json',
        body=json.dumps({
            'ok': True, 'court': '천안지원', 'caseNo': '2026타경90001', 'cached': False,
            'availability': {'saleSpec': 'not_yet', 'siteReport': 'not_yet', 'appraisal': 'not_yet'},
            'saleSpec': None, 'siteReport': None, 'appraisal': None,
            'links': {'officialSearch': 'https://www.courtauction.go.kr/', 'saleSpecViewer': 'https://www.courtauction.go.kr/'},
            'errors': None,
            'notices': ['현황조사서·감정평가서는 매각기일 2주 전, 매각물건명세서는 7일 전부터 공개되는 사건이 많아 아직 공개 전일 수 있습니다.'],
        }),
    ))
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    load_sample(page, '1')
    goto_step(page, 'risk')
    page.wait_for_timeout(600)
    # P1-11: 무료 공고문 상태 분리
    if page.locator('[data-essential-fetch="documents"]').count():
        page.locator('[data-essential-fetch="documents"]').first.scroll_into_view_if_needed()
        page.locator('[data-essential-fetch="documents"]').first.click()
        page.wait_for_selector('#v2EssentialDocumentsResult [data-essential-status-summary]', timeout=8000)
        summary = page.locator('#v2EssentialDocumentsResult [data-essential-status-summary]').inner_text()
        sec = page.locator('#v2EssentialDocumentsResult [data-essential-section="sale-spec"]').inner_text()
        check(f'{label}: P1-11 공개 전 3종 → 조회 성공·요약 미수집 분리 표시', ('조회 성공' in summary and '공고문 요약 미수집' in summary and '원문 공개 전 3종' in summary and '요약을 불러왔습니다' not in summary), summary)
        check(f'{label}: P1-11 문서별 상태 "조회 성공 · 원문 공개 전"', '조회 성공 · 원문 공개 전' in sec and '미수집' in sec, sec[:120])
    else:
        check(f'{label}: P1-11 무료 공고문 카드 존재', False, 'data-essential-fetch button not found')

    # P1-14: 명세서 추출 오인식 수정
    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    page.wait_for_timeout(600)
    src = page.locator('#v2SpecSourceText')
    if src.count():
        src.scroll_into_view_if_needed()
        src.fill('대항할 수 있는 임차인 있음\n임차인: 김OO 전입일 2022.02.25 보증금 2억')
        page.wait_for_timeout(300)
        page.locator('[data-spec-action="extract"]').click()
        page.wait_for_selector('[data-spec-risk-note="1"]', timeout=8000)
        review = page.locator('#v2SpecExtractorMount').inner_text()
        check(f'{label}: P1-14 "있음"을 임차인명으로 인식하지 않음', '대항할 수 있는 임차인 있음' in review and '위험 참고 문구' in review and '임차인명' in review)
        occupant_card = page.locator('.v2-spec-candidate.occupant').first.inner_text() if page.locator('.v2-spec-candidate.occupant').count() else ''
        check(f'{label}: P1-14 이름 후보는 김OO만', '김OO' in occupant_card and '있음' not in occupant_card, occupant_card[:120])
    else:
        check(f'{label}: P1-14 명세서 추출기 마운트', False, '#v2SpecSourceText not found')
    ok, ov = overflow_ok(page)
    check(f'{label}: 문서·명세서 화면 가로 오버플로 0', ok, ov)
    ctx.close()


def pick_flow(browser, vname, viewport, shots):
    label = f'pick/{vname}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    saved = [
        {'caseNo': '2026타경7001', 'court': '천안지원', 'itemNo': '1', 'address': '충남 천안시 서북구 쌍용동 1', 'usage': '아파트', 'minBid': '200,000,000원', 'appraisal': '300,000,000원', 'saleDate': '2026.12.29', 'savedAt': '2026-12-29T10:00:00Z'},
        {'caseNo': '2026타경7002', 'court': '천안지원', 'itemNo': '1', 'address': '충남 천안시 서북구 쌍용동 2', 'usage': '아파트', 'minBid': '210,000,000원', 'appraisal': '300,000,000원', 'saleDate': '2027.01.15', 'savedAt': '2026-12-30T01:00:00Z'},
        {'caseNo': '2025타경706', 'court': '천안지원', 'itemNo': '1', 'address': '충남 천안시 서북구 쌍용동 3', 'usage': '아파트', 'minBid': '250,000,000원', 'appraisal': '400,000,000원', 'saleDate': '2027.01.20', 'savedAt': '2026-12-30T02:00:00Z', 'maemulSer': '9', 'batchGroup': True, 'batchGroupCount': 2, 'batchGroupItemNos': ['1', '2'], 'batchGroupLabel': '일괄매각 묶음 2개(물건 1~2)'},
        {'caseNo': '2025타경706', 'court': '천안지원', 'itemNo': '2', 'address': '충남 천안시 서북구 쌍용동 3', 'usage': '아파트', 'minBid': '250,000,000원', 'appraisal': '400,000,000원', 'saleDate': '2027.01.20', 'savedAt': '2026-12-30T02:00:00Z', 'maemulSer': '9', 'batchGroup': True, 'batchGroupCount': 2, 'batchGroupItemNos': ['1', '2'], 'batchGroupLabel': '일괄매각 묶음 2개(물건 1~2)'},
    ]
    page.evaluate("(items) => localStorage.setItem('auction-note:v2:saved-candidates', JSON.stringify(items))", saved)
    page.reload(wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    page.click('.v2-tab[data-tab="pick"]')
    page.wait_for_timeout(1200)
    html = page.evaluate("() => document.getElementById('v2TabResultsSection')?.innerHTML || ''")
    excluded = page.locator('[data-pick-excluded-card]').all_inner_texts()
    top_cards = page.locator('[data-pick-card]').all_inner_texts()
    fresh_cards = page.locator('[data-pick-fresh-card]').all_inner_texts()
    check(f'{label}: P1-10 기일 경과(12/29) 물건 별도 표시·추천 제외', any('2026타경7001' in t for t in excluded) and not any('2026타경7001' in t for t in top_cards + fresh_cards), f'excluded={len(excluded)}')
    check(f'{label}: P1-10 진행 중 물건(2027.01.15)은 신규 추천 유지', any('2026타경7002' in t for t in top_cards + fresh_cards), f'top={len(top_cards)} fresh={len(fresh_cards)} html={page.locator("#v2PickView").inner_text()[:400] if page.locator("#v2PickView").count() else html[:400]}')
    bundle_hits = [t for t in top_cards + fresh_cards if '2025타경706' in t]
    check(f'{label}: P1-13 일괄매각 1·2번은 한 건으로 묶여 표시', len(bundle_hits) == 1 and '일괄매각 묶음 2개' in bundle_hits[0] and '물건 1·2번' in bundle_hits[0], f'hits={len(bundle_hits)} :: {(bundle_hits[0] if bundle_hits else "")[:160]}')
    check(f'{label}: P1-10 요약 문구에 제외 건수 표시', '기일 경과·종결 제외' in page.locator('#v2PickSummary').inner_text())
    ok, ov = overflow_ok(page)
    check(f'{label}: PICK 화면 가로 오버플로 0', ok, ov)
    if shots:
        page.evaluate("() => document.getElementById('v2PickView')?.scrollIntoView({ block: 'start' }) || window.scrollTo(0, 0)")
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOT_DIR / 'pr58_03_pick_excluded_bundle_mobile.png'), full_page=False)
        SHOTS.append(str(SHOT_DIR / 'pr58_03_pick_excluded_bundle_mobile.png'))
    ctx.close()


def onbid_flow(browser, vname, viewport):
    label = f'onbid/{vname}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    page.click('.v2-tab[data-tab="onbid"]')
    page.wait_for_timeout(500)
    items = [
        {'cltrMngNo': '2026-0001-001', 'pbctCdtnNo': '1회', 'onbidCltrNm': '서울 아파트 A', 'minBidPrc': '500000000', 'bidStrtDtm': '20260101', 'bidEndDtm': '20260110', 'bidStatNm': '마감'},
        {'cltrMngNo': '2026-0001-001', 'pbctCdtnNo': '2회', 'onbidCltrNm': '서울 아파트 A', 'minBidPrc': '400000000', 'bidStrtDtm': '20260201', 'bidEndDtm': '20260210', 'bidStatNm': '입찰중'},
        {'cltrMngNo': '2026-0002-002', 'pbctCdtnNo': '1회', 'onbidCltrNm': '서울 아파트 B', 'minBidPrc': '300000000', 'bidStrtDtm': '20260101', 'bidEndDtm': '20260110', 'bidStatNm': '입찰중'},
    ]
    page.evaluate("""(items) => {
      const api = window.__auctionOnbid; if (!api) return;
      Object.assign(api.state, { status: 'success', items, pageNo: 1, totalCount: 3, totalPages: 1, numOfRows: 20, error: '' });
    }""", items)
    page.click('.v2-tab[data-tab="onbid"]')
    page.wait_for_timeout(900)
    cards = page.locator('#v2OnbidMobileCards .v2-mobile-item-card')
    n = cards.count()
    text = page.locator('#v2OnbidMobileCards').inner_text() if n else ''
    check(f'{label}: P1-16 물건관리번호 기준 2건으로 묶음', n == 2 and '회차 2개' in text, f'cards={n}')
    check(f'{label}: P1-16 회차별 가격·일정 펼침', '회차별 가격·일정 2건 펼치기' in text and '400,000,000원' in text)
    check(f'{label}: P1-16 요약에 묶음 안내', '물건 2건 표시' in page.locator('#v2OnbidResultArea').inner_text())
    ok, ov = overflow_ok(page)
    check(f'{label}: 온비드 화면 가로 오버플로 0', ok, ov)
    ctx.close()


def main():
    global BASE
    port = int(os.environ.get('PORT', '0') or '0') or free_port()
    BASE = f'http://127.0.0.1:{port}'
    proc = start_server(port)
    try:
        if not wait_health(BASE):
            raise RuntimeError('mock server did not start')
        with sync_playwright() as p:
            browser = p.chromium.launch(args=['--no-sandbox'])
            for name, viewport, shots in [
                ('mobile', {'width': 390, 'height': 844}, True),
                ('desktop', {'width': 1440, 'height': 900}, False),
            ]:
                home_flow(browser, name, viewport, shots)
                bid_flow(browser, name, viewport, shots)
                docs_and_spec_flow(browser, name, viewport, shots)
                pick_flow(browser, name, viewport, shots)
                onbid_flow(browser, name, viewport)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    console_errors = [e for e in CONSOLE_ERRORS if 'favicon' not in e]
    out = {
        'base': BASE,
        'checks': CHECKS,
        'passed': sum(1 for c in CHECKS if c['ok']),
        'total': len(CHECKS),
        'console_errors': console_errors,
        'bad_responses': BAD_RESPONSES,
        'screenshots': SHOTS,
    }
    (OUT_DIR / 'p1_batch_6_to_17_e2e_results.json').write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f"RESULT passed={out['passed']}/{out['total']} console_errors={len(console_errors)} bad_responses={len(BAD_RESPONSES)}")
    if console_errors:
        print('CONSOLE ERRORS:', json.dumps(console_errors[:10], ensure_ascii=False))
    if BAD_RESPONSES:
        print('BAD RESPONSES:', json.dumps(BAD_RESPONSES[:10], ensure_ascii=False))
    if out['passed'] != out['total'] or console_errors:
        sys.exit(1)


if __name__ == '__main__':
    main()
