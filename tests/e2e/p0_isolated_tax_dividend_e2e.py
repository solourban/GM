#!/usr/bin/env python3
"""12/30 낙찰노트 P0 1~5 Playwright 회귀 테스트 (모바일 390x844 + 데스크톱).

실행 예 (저장소 루트에서):
  NODE_BIN=$(which node) PORT=4911 python3 tests/e2e/p0_isolated_tax_dividend_e2e.py

스크립트가 mock 대법원 fixture(preload)로 로컬 서버를 띄우고,
샘플(권리·임차인·확인체크 입력) → 실물(천안지원 2024타경114426 물건 6번) →
다른 물건(같은 사건 물건 7번) → 다시 물건 6번 → 새로고침 흐름을 자동 검증한다.
모바일에서는 주요 화면 스크린샷 3장을 /workspace/browser 에 저장한다(경로는 E2E_SCREENSHOT_DIR 로 변경 가능).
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


def check(name, ok, detail=''):
    CHECKS.append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:600]})
    print(('PASS ' if ok else 'FAIL ') + name + ((' :: ' + str(detail)[:300]) if detail else ''))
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


def no_horizontal_overflow(page):
    return page.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1')


def attach_error_tracking(page, label):
    # 로컬 테스트 서버에는 카카오 REST 키가 없어 /api/location/geocode가 400을 반환하므로
    # 외부 키 의존 지오코딩 경로만 200 빈 결과로 고정한다(앱 코드·콘솔 오류 검증 대상 아님).
    page.route('**/api/location/geocode**', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'ok': True, 'query': '', 'count': 0, 'documents': [], 'meta': {'totalCount': 0, 'pageableCount': 0, 'isEnd': True}})))
    page.on('console', lambda msg: CONSOLE_ERRORS.append(f'[{label}] console.{msg.type}: {msg.text}') if msg.type == 'error' else None)
    page.on('pageerror', lambda err: CONSOLE_ERRORS.append(f'[{label}] pageerror: {err}'))
    page.on('response', lambda res: BAD_RESPONSES.append(f'[{label}] {res.status} {res.url}') if res.status >= 400 and '/api/fetch' not in res.url else None)


def state_of(page, expr):
    return page.evaluate(f'() => {{ const s = window.__auctionV2?.state; return {expr}; }}')


def case_storage_keys(page):
    return page.evaluate("() => Object.keys(localStorage).filter((k) => k.startsWith('auction-note:v2.2:case:')).sort()")


def case_storage(page, key):
    return page.evaluate("(k) => localStorage.getItem(k)", key)


def load_sample(page, item_no='1'):
    page.click('[data-entry-path="sample"]')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.sample === true && window.__auctionV2?.state?.report", timeout=12000)
    if item_no != '1':
        page.wait_for_selector('#v2ItemNoSelect', timeout=6000)
        page.select_option('#v2ItemNoSelect', item_no)
        page.click('[data-action="pick-item"]')
        page.wait_for_function(f"() => window.__auctionV2?.state?.report?.itemNo === '{item_no}'", timeout=8000)
    page.wait_for_timeout(350)


def goto_step(page, step):
    page.evaluate("(step) => window.__auctionWorkflowShell?.moveTo?.(step)", step)
    page.wait_for_timeout(250)


def check_clean_manual(page, label):
    manual = page.evaluate("() => JSON.parse(JSON.stringify(window.__auctionV2.state.manual))")
    t = (manual.get('tenants') or [{}])[0]
    ok = (
        not manual['malso']['date'] and not manual['malso']['holder'] and not manual['malso']['amount']
        and len(manual['tenants']) == 1
        and all(not t.get(k) for k in ['name', 'moveIn', 'fixed', 'deposit', 'dividendClaim', 'claimDate', 'claimDeadlineMet', 'daehangDate'])
        and manual['specials'] == []
        and manual['specReview']['occupants'] == []
        and manual['confirmations'] == {'officialDocs': False, 'tenants': False, 'specials': False}
    )
    check(f'{label}: 권리·임차인·근저당·확인 완료 전체 초기화', ok, json.dumps(manual, ensure_ascii=False)[:400])
    return ok


def main_flow(browser, viewport_name, viewport, capture_shots):
    label = f'main/{viewport_name}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    base = BASE
    page.goto(base + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)

    # 1) 샘플 3번에 임차인 2명·배당요구 필드·확인 완료 체크 입력
    load_sample(page, '1')
    page.wait_for_selector('#v2ItemNoSelect', timeout=6000)
    page.select_option('#v2ItemNoSelect', '3')
    page.click('[data-action="pick-item"]')
    page.wait_for_function("() => window.__auctionV2?.state?.report?.itemNo === '3'", timeout=10000)
    page.wait_for_timeout(350)
    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    page.fill('[data-manual-path="tenants.0.name"]', '샘플누출임차인A')
    page.fill('[data-manual-path="tenants.0.moveIn"]', '2023.01.05')
    page.fill('[data-manual-path="tenants.0.fixed"]', '2023.01.06')
    page.fill('[data-manual-path="tenants.0.deposit"]', '90,000,000')
    page.select_option('[data-manual-path="tenants.0.dividendClaim"]', '있음')
    page.select_option('[data-manual-path="tenants.0.claimDeadlineMet"]', '충족')
    page.click('[data-action="add-tenant"]')
    page.wait_for_selector('[data-manual-path="tenants.1.name"]', state='visible', timeout=4000)
    page.fill('[data-manual-path="tenants.1.name"]', '샘플누출임차인B')
    page.fill('[data-manual-path="tenants.1.moveIn"]', '2023.02.05')
    page.fill('[data-manual-path="tenants.1.deposit"]', '90,000,000')
    page.select_option('[data-manual-path="tenants.1.dividendClaim"]', '없음')
    for key in ['officialDocs', 'tenants', 'specials']:
        page.check(f'[data-confirm-key="{key}"]')
    page.wait_for_timeout(400)
    sample_manual = page.evaluate("() => JSON.parse(JSON.stringify(window.__auctionV2.state.manual))")
    check(f'{label}: 샘플 3번 임차인 2명·보증금 9천만·확인 완료 입력', len(sample_manual['tenants']) == 2 and sample_manual['tenants'][0]['name'] == '샘플누출임차인A' and sample_manual['tenants'][1]['name'] == '샘플누출임차인B' and sample_manual['confirmations']['officialDocs'] is True and sample_manual['malso']['holder'] == '샘플은행', json.dumps(sample_manual, ensure_ascii=False)[:300])
    check(f'{label}: 샘플 입력값은 사건 저장소에 저장되지 않음', case_storage_keys(page) == [], case_storage_keys(page))
    check(f'{label}: 샘플 화면 가로 오버플로 0', no_horizontal_overflow(page))

    # 2) 일괄조회 → 천안지원 2024타경114426 물건 6번 → 기본정보 조회
    page.click('.v2-tab[data-tab="bulk"]')
    page.wait_for_selector('#v2BulkCases', state='visible', timeout=8000)
    page.select_option('#v2BulkCourt', '천안지원')
    page.fill('#v2BulkCases', '2024타경114426')
    page.click('#v2BulkRunBtn')
    page.wait_for_selector('[data-bulk-item-select]:visible', timeout=15000)
    page.locator('[data-bulk-item-select]:visible').first.select_option('6')
    page.wait_for_selector('[data-bulk-action="open"][data-item-no="6"]:visible', timeout=15000)
    page.locator('[data-bulk-action="open"][data-item-no="6"]:visible').first.click()
    page.wait_for_function("() => window.__auctionV2?.state?.activeTab === 'search' && document.getElementById('saSerV2')?.value === '114426'", timeout=8000)
    page.wait_for_timeout(250)
    page.click('#btnFetchV2')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.caseNo === '2024타경114426' && window.__auctionV2?.state?.raw?.selectedItemNo === '6'", timeout=15000)
    page.wait_for_timeout(1200)  # persist 1초 타이머가 지나도 샘플 값이 남지 않아야 한다
    check_clean_manual(page, f'{label} 샘플→실물(6번)')
    check(f'{label}: 실물(6번) 전환 후 샘플 임차인 문자열 없음', '샘플누출임차인' not in page.content())
    check(f'{label}: 샘플→실물 저장소에 샘플 데이터 없음', all('샘플누출임차인' not in (case_storage(page, k) or '') for k in case_storage_keys(page)), case_storage_keys(page))

    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    step2_text = page.locator('#step2InputCard').inner_text()
    step2_vals = page.evaluate("() => Array.from(document.querySelectorAll('#step2InputCard [data-manual-path]')).map((el) => el.value)")
    check(f'{label}: Step 2 입력칸 전부 빈 상태', all(v in ('', '근저당권', '미확인') for v in step2_vals) and '샘플누출임차인' not in step2_text, step2_vals[:6])
    check(f'{label}: 실물 6번 Step 2 배당요구 필드 UI 표시', page.locator('[data-manual-path="tenants.0.dividendClaim"]').is_visible() and page.locator('[data-manual-path="tenants.0.claimDate"]').is_visible() and page.locator('[data-manual-path="tenants.0.claimDeadlineMet"]').is_visible() and page.locator('[data-manual-path="tenants.0.daehangDate"]').is_visible())
    if capture_shots:
        page.evaluate("() => document.getElementById('step2InputCard')?.scrollIntoView({ block: 'start' })")
        page.wait_for_timeout(250)
        path = SHOT_DIR / '01_p0_step2_clean_after_sample_to_real_mobile.png'
        page.screenshot(path=str(path))
        SHOTS.append(str(path))
    check(f'{label}: 실물 6번 Step 2 가로 오버플로 0', no_horizontal_overflow(page))

    # 3) 실물 6번 입력값 저장 + 권리분석 실행
    page.fill('[data-manual-path="malso.date"]', '2024.01.01')
    page.fill('[data-manual-path="malso.holder"]', '실물은행6')
    page.fill('[data-manual-path="malso.amount"]', '100,000,000')
    page.fill('[data-manual-path="tenants.0.name"]', '실물임차인6')
    page.fill('[data-manual-path="tenants.0.moveIn"]', '2023.03.01')
    page.fill('[data-manual-path="tenants.0.fixed"]', '2023.03.02')
    page.fill('[data-manual-path="tenants.0.deposit"]', '50,000,000')
    page.select_option('[data-manual-path="tenants.0.dividendClaim"]', '있음')
    page.fill('[data-manual-path="tenants.0.claimDate"]', '2024.04.01')
    page.select_option('[data-manual-path="tenants.0.claimDeadlineMet"]', '충족')
    for key in ['officialDocs', 'tenants', 'specials']:
        if not page.is_checked(f'[data-confirm-key="{key}"]'):
            page.check(f'[data-confirm-key="{key}"]')
    page.wait_for_timeout(350)
    page.click('#step2InputCard [data-action="analyze"]')
    page.wait_for_function("() => window.__auctionV2?.state?.report?.itemNo === '6' && window.__auctionV2?.state?.report?.court === '천안지원'", timeout=12000)
    page.wait_for_timeout(1400)
    key6 = 'auction-note:v2.2:case:천안지원:2024타경114426#6'
    stored6 = case_storage(page, key6) or ''
    check(f'{label}: 실물 6번 저장 키(천안지원:2024타경114426#6) 분리 저장', bool(stored6) and '실물임차인6' in stored6 and '실물은행6' in stored6 and '샘플누출임차인' not in stored6, stored6[:200])

    # 4) 문서 연결 기준(법원·사건번호·물건번호): 일치 / 다른 호실 / 누락
    goto_step(page, 'basic')
    page.evaluate("() => window.__auctionV2?.setSearchMode?.('document')")
    page.wait_for_selector('#v2DocTextInput', state='visible', timeout=8000)
    doc_base = '매각물건명세서\n법원: 천안지원 2024타경114426\n{item}\n감정평가액 488,000,000원 최저매각가격 341,600,000원\n임차인: 문서임차인 전입일 2021.01.01 확정일자 2021.01.02 보증금 30,000,000 배당요구 없음'

    def run_doc(text, expected_relation):
        page.fill('#v2DocTextInput', text)
        page.click('#v2DocTextBtn')
        page.wait_for_selector(f'[data-doc-relation="{expected_relation}"]', timeout=12000)
        return page.locator('#v2DocReview').inner_text()

    matched_text = run_doc(doc_base.format(item='물건번호: 6'), 'matched')
    check(f'{label}: 문서 연결 물건번호 6 일치 → matched + 반영 버튼', '물건번호가 현재 물건과 모두 일치' in matched_text and page.locator('[data-doc-apply="matched"]').count() == 1, matched_text[:160])
    mismatch_text = run_doc(doc_base.format(item='물건번호: 7'), 'item_mismatch')
    check(f'{label}: 같은 사건 다른 호실(물건번호 7) → item_mismatch 차단·별도 분리', '다른 호실' in mismatch_text and page.locator('[data-doc-apply="matched"]').count() == 0 and page.locator('[data-doc-apply="separate"]').count() == 1, mismatch_text[:160])
    missing_text = run_doc(doc_base.format(item=''), 'item_missing')
    confirm_disabled = page.locator('[data-doc-apply="item-confirmed"]').is_disabled()
    page.check('#v2DocReview [data-doc-item-confirm]')
    confirm_enabled = not page.locator('[data-doc-apply="item-confirmed"]').is_disabled()
    check(f'{label}: 물건번호 누락 문서 → item_missing·직접 확인 체크해야 반영 가능', '물건번호가 없어' in missing_text and confirm_disabled and confirm_enabled and '원본 문서의 대상 물건이 현재 물건' in page.locator('#v2DocReview').inner_text(), missing_text[:160])
    page.click('#v2DocReview [data-doc-cancel]')
    check(f'{label}: 문서 반영 취소 후 현재 물건(6번) 입력값 유지', state_of(page, "s.raw?.selectedItemNo") == '6' and state_of(page, "s.manual?.tenants?.[0]?.name") == '실물임차인6')
    page.evaluate("() => window.__auctionV2?.setSearchMode?.('lookup')")
    page.wait_for_timeout(250)

    # 5) 다른 물건(같은 사건 7번) 전환 → 초기화, 7번 저장
    goto_step(page, 'basic')
    page.click('[data-action="open-item-picker"]')
    page.wait_for_selector('#v2ItemNoSelect', state='visible', timeout=6000)
    page.select_option('#v2ItemNoSelect', '7')
    page.click('[data-action="pick-item"]')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.selectedItemNo === '7' && window.__auctionV2?.state?.raw?.caseNo === '2024타경114426'", timeout=15000)
    page.wait_for_timeout(1200)
    check_clean_manual(page, f'{label} 다른 물건(7번) 전환')
    check(f'{label}: 7번 전환 후 이전 분석 결과 초기화', state_of(page, 's.report === null'))
    check(f'{label}: 6번 저장값 유지', '실물임차인6' in (case_storage(page, key6) or ''))
    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    vals7 = page.evaluate("() => Array.from(document.querySelectorAll('#step2InputCard [data-manual-path]')).map((el) => el.value)")
    check(f'{label}: 7번 Step 2 입력칸에 6번 값 없음', all('실물임차인6' not in v and '실물은행6' not in v for v in vals7), vals7[:6])
    page.fill('[data-manual-path="tenants.0.name"]', '실물임차인7')
    page.fill('[data-manual-path="tenants.0.moveIn"]', '2022.05.01')
    page.fill('[data-manual-path="tenants.0.fixed"]', '2022.05.02')
    page.fill('[data-manual-path="tenants.0.deposit"]', '30,000,000')
    page.select_option('[data-manual-path="tenants.0.dividendClaim"]', '없음')
    page.check('[data-confirm-key="officialDocs"]')
    page.wait_for_timeout(1400)
    key7 = 'auction-note:v2.2:case:천안지원:2024타경114426#7'
    stored7 = case_storage(page, key7) or ''
    check(f'{label}: 7번 저장 키 분리 저장(6번 값 미포함)', bool(stored7) and '실물임차인7' in stored7 and '실물임차인6' not in stored7 and '실물임차인6' in (case_storage(page, key6) or ''), stored7[:200])
    check(f'{label}: 7번 전환 후 저장소에 샘플 데이터 없음', all('샘플누출임차인' not in (case_storage(page, k) or '') for k in case_storage_keys(page)))

    # 6) 다시 기존 물건(6번) → 6번만 복원
    goto_step(page, 'basic')
    page.click('[data-action="open-item-picker"]')
    page.wait_for_selector('#v2ItemNoSelect', state='visible', timeout=6000)
    page.select_option('#v2ItemNoSelect', '6')
    page.click('[data-action="pick-item"]')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.selectedItemNo === '6' && window.__auctionV2?.state?.raw?.caseNo === '2024타경114426'", timeout=15000)
    page.wait_for_timeout(600)
    restored = page.evaluate("() => JSON.parse(JSON.stringify({ manual: window.__auctionV2.state.manual, report: window.__auctionV2.state.report && { itemNo: window.__auctionV2.state.report.itemNo, case: window.__auctionV2.state.report.case, tenants: (window.__auctionV2.state.report.tenants || []).map((t) => t.name) } }))")
    check(f'{label}: 기존 물건(6번) 복귀 시 6번 권리·임차인·근저당·확인 완료만 복원', restored['manual']['tenants'][0]['name'] == '실물임차인6' and restored['manual']['malso']['holder'] == '실물은행6' and restored['manual']['confirmations'] == {'officialDocs': True, 'tenants': True, 'specials': True} and '실물임차인7' not in json.dumps(restored, ensure_ascii=False), json.dumps(restored, ensure_ascii=False)[:300])
    check(f'{label}: 기존 물건(6번) 복귀 시 6번 분석 결과 복원', restored['report'] and restored['report']['itemNo'] == '6' and '실물임차인6' in restored['report']['tenants'], restored['report'])
    goto_step(page, 'risk')
    page.wait_for_selector('#analysisCard', state='visible', timeout=6000)
    check(f'{label}: 6번 분석 카드에 실물임차인6 표시(7번 데이터 없음)', '실물임차인6' in page.locator('#analysisCard').inner_text() and '실물임차인7' not in page.locator('#analysisCard').inner_text())

    # 7) 새로고침 후 다시 6번 조회 → 저장값 복원
    page.reload(wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    page.select_option('#jiwonNmV2', '천안지원')
    page.fill('#saYearV2', '2024')
    page.fill('#saSerV2', '114426')
    page.click('#btnFetchV2')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.caseNo === '2024타경114426' && window.__auctionV2?.state?.raw?.itemSelectionRequired === true", timeout=15000)
    page.wait_for_selector('#v2ItemNoSelect', state='visible', timeout=6000)
    page.select_option('#v2ItemNoSelect', '6')
    page.click('[data-action="pick-item"]')
    page.wait_for_function("() => window.__auctionV2?.state?.raw?.selectedItemNo === '6' && window.__auctionV2?.state?.raw?.caseNo === '2024타경114426'", timeout=15000)
    page.wait_for_timeout(600)
    after_reload = page.evaluate("() => JSON.parse(JSON.stringify({ manual: window.__auctionV2.state.manual, report: window.__auctionV2.state.report && { itemNo: window.__auctionV2.state.report.itemNo, case: window.__auctionV2.state.report.case } }))")
    check(f'{label}: 새로고침 후 6번 저장값 복원(임차인·근저당·확인 완료)', after_reload['manual']['tenants'][0]['name'] == '실물임차인6' and after_reload['manual']['malso']['holder'] == '실물은행6' and after_reload['manual']['confirmations'] == {'officialDocs': True, 'tenants': True, 'specials': True}, json.dumps(after_reload, ensure_ascii=False)[:250])
    check(f'{label}: 새로고침 후 6번 분석 결과 복원', after_reload['report'] and after_reload['report']['itemNo'] == '6')
    check(f'{label}: 새로고침 후 물건번호별 저장 키 분리 유지', key6 in case_storage_keys(page) and key7 in case_storage_keys(page) and '실물임차인7' in (case_storage(page, key7) or ''), case_storage_keys(page))
    check(f'{label}: 전체 흐름 가로 오버플로 0', no_horizontal_overflow(page))
    ctx.close()


def calc_flow(browser, viewport_name, viewport, capture_shots):
    """P0-3 자기자본 0원 이하 차단 + P0-4 양도세 이자 미공제 안내 (샘플 1번)"""
    label = f'calc/{viewport_name}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    load_sample(page, '1')
    goto_step(page, 'bid')
    page.wait_for_selector('#v2BidPlanCard', state='visible', timeout=8000)
    # 대출·이자·전용면적 입력은 '상세 비용·대출·세금 입력' 접기 영역 안에 있다.
    page.click('#v2BidPlanCard details.v2-bid-advanced-inputs > summary')
    page.wait_for_selector('#v2BidPlanCard [data-bid-plan-field="loanAmount"]', state='visible', timeout=4000)
    page.fill('#v2PlannedBidInput', '200900000')
    page.fill('[data-bid-plan-field="expectedSalePrice"]', '300000000')
    page.fill('[data-bid-plan-field="loanAmount"]', '300000000')
    page.fill('[data-bid-plan-field="exclusiveArea"]', '59.93')
    page.fill('[data-bid-plan-field="annualInterestRate"]', '4')
    page.fill('[data-bid-plan-field="holdingMonths"]', '6')
    page.wait_for_timeout(600)
    snap = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { requiredCash: s.requiredCash, equityCollapsed: s.equityCollapsed, roiAvailable: s.roiAvailable, roi: s.roi, bidDeposit: s.bidDeposit, loanAmount: s.loanAmount, totalBurden: s.totalBurden, holdingInterest: s.holdingInterest, nonDeductible: s.nonDeductibleHoldingInterest, taxDeductible: s.taxDeductibleHoldingInterest, deductibleCost: s.deductibleCost, totalCost: s.totalCost, maxBid: s.maxBid, message: s.message }; }")
    check(f'{label}: 대출 300,000,000 ≥ 총투입자금 → 자기자본 0원 이하', snap['requiredCash'] == 0 and snap['equityCollapsed'] is True and snap['bidDeposit'] == 20090000, json.dumps(snap, ensure_ascii=False)[:300])
    check(f'{label}: 수익률·최대 응찰가 산출 차단', snap['roiAvailable'] is False and snap['roi'] == 0 and snap['maxBid']['blocked'] is True and snap['maxBid']['amount'] == 0 and snap['maxBid']['feasible'] is False, json.dumps(snap['maxBid'], ensure_ascii=False)[:260])
    check(f'{label}: 자기자본 0원 이하·보증금 별도 현금 안내', '자기자본 0원 이하' in snap['message'] and '20,090,000원' in snap['message'] and '별도 현금' in snap['message'], snap['message'])
    conflict_text = page.locator('[data-bid-plan="equityConflictWarning"]').inner_text()
    check(f'{label}: 화면 경고 표시', '자기자본 0원 이하' in conflict_text and '20,090,000원' in conflict_text, conflict_text)
    check(f'{label}: 수익률/최대 응찰가 칸 산출 불가 표시', page.locator('[data-bid-plan="roi"]').inner_text() == '산출 불가' and page.locator('[data-bid-plan="maxBidAmount"]').inner_text() == '산출 불가' and page.locator('[data-bid-plan="maxBidLabel"]').inner_text() == '최대 응찰가(산출 불가)', page.locator('[data-bid-plan="maxBidAmount"]').inner_text())
    summary_note = page.locator('[data-bid-plan="holdingInterestNoteSummary"]').inner_text()
    highlight_note = page.locator('[data-bid-plan="roiHighlightNote"]').inner_text()
    check(f'{label}: 보유이자 필요경비 불산입 안내 표시', '보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)' in summary_note and '보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)' in highlight_note, f'{summary_note} / {highlight_note}')
    check(f'{label}: 보유기간 이자 현금 지출 반영(6,000,000원)', snap['holdingInterest'] == 6000000 and '6,000,000원' in summary_note, f"{snap['holdingInterest']} / {summary_note}")
    if capture_shots:
        page.evaluate("() => document.querySelector('[data-bid-roi-highlight]')?.scrollIntoView({ block: 'start' })")
        page.wait_for_timeout(250)
        path = SHOT_DIR / '02_p0_equity_zero_block_and_interest_nondeductible_mobile.png'
        page.screenshot(path=str(path))
        SHOTS.append(str(path))
    check(f'{label}: 입찰가 카드 가로 오버플로 0', no_horizontal_overflow(page))

    # P0-4: 자기자본 양수로 바꿔 이자 4,018,002원(대출 200,900,000 × 4% × 6/12) 미공제 검증
    page.fill('[data-bid-plan-field="loanAmount"]', '200900000')
    page.wait_for_timeout(500)
    snap2 = page.evaluate("() => { const s = window.__auctionBidPlan.currentSnapshot(); return { equityCollapsed: s.equityCollapsed, roiAvailable: s.roiAvailable, holdingInterest: s.holdingInterest, nonDeductible: s.nonDeductibleHoldingInterest, taxDeductible: s.taxDeductibleHoldingInterest, deductibleCost: s.deductibleCost, totalTax: s.totalTax, totalCost: s.totalCost, afterTaxProfit: s.afterTaxProfit, maxBidBlocked: s.maxBid && s.maxBid.blocked, maxBidFeeasible: s.maxBid && s.maxBid.feasible, note: s.taxAssumptionNotes.find((n) => n.includes('보유이자')) || '' }; }")
    check(f'{label}: 자기자본 양수이면 정상 산출(경고 해제)', snap2['equityCollapsed'] is False and snap2['roiAvailable'] is True and snap2['maxBidBlocked'] is not True and page.locator('[data-bid-plan="equityConflictWarning"]').inner_text() == '', str(snap2['equityCollapsed']))
    second_note = page.locator('[data-bid-plan="holdingInterestNoteSummary"]').inner_text()
    check(f'{label}: 보유이자 4,018,002원은 세법상 필요경비 불산입(공제 0)', snap2['holdingInterest'] == 4018002 and snap2['nonDeductible'] == 4018002 and snap2['taxDeductible'] == 0 and '4,018,002원' in second_note, f"{snap2['holdingInterest']} / {second_note}")
    check(f'{label}: 보유이자 현금 지출에는 반영·세법 가정 문구 명시', '보유이자: 세법상 필요경비 불산입(현금 지출에만 반영)' in snap2['note'], snap2['note'][:180])
    check(f'{label}: 계산 후 가로 오버플로 0', no_horizontal_overflow(page))
    ctx.close()


def dividend_flow(browser, viewport_name, viewport, capture_shots):
    """P0-5 임차인 배당요구 여부 입력·미확인 인수 차단 (샘플 1번)"""
    label = f'dividend/{viewport_name}'
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    attach_error_tracking(page, label)
    page.goto(BASE + '/', wait_until='networkidle')
    page.wait_for_selector('#v2EntryGrid', timeout=15000)
    load_sample(page, '1')
    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    page.fill('[data-manual-path="tenants.0.name"]', '선순위임차인')
    page.fill('[data-manual-path="tenants.0.moveIn"]', '2022.11.20')
    page.fill('[data-manual-path="tenants.0.fixed"]', '2022.11.21')
    page.fill('[data-manual-path="tenants.0.deposit"]', '90,000,000')
    for key in ['officialDocs', 'tenants', 'specials']:
        if not page.is_checked(f'[data-confirm-key="{key}"]'):
            page.check(f'[data-confirm-key="{key}"]')
    page.wait_for_timeout(350)
    opts = page.locator('[data-manual-path="tenants.0.dividendClaim"] option').all_inner_texts()
    meta_opts = page.locator('[data-manual-path="tenants.0.claimDeadlineMet"] option').all_inner_texts()
    check(f'{label}: 배당요구 여부·종기 충족 여부 선택지(있음/없음/미확인)', opts == ['미확인', '있음', '없음'] and meta_opts == ['미확인', '충족', '미충족'], f'{opts} / {meta_opts}')
    page.click('#step2InputCard [data-action="analyze"]')
    page.wait_for_function("() => window.__auctionV2?.state?.report?.tenants?.[0]?.name === '선순위임차인'", timeout=12000)
    page.wait_for_timeout(500)
    rep = page.evaluate("() => { const r = window.__auctionV2.state.report; return { daehang: r.tenants[0].daehang, dividendClaim: r.tenants[0].dividendClaim, dividendStatus: r.tenants[0].dividendStatus, dividendUnclear: r.tenants[0].dividendUnclear, inheritanceStatus: r.tenants[0].inheritanceStatus, inheritedTotal: r.inherited.total, inheritedStatus: r.inherited.status, confirmed: r.confirmation.confirmed, unconfirmed: r.confirmation.unconfirmed, judgment: r.judgment.label }; }")
    check(f'{label}: 배당요구 미확인 → 인수금액 0원 확정 금지(unclear·확인 불가·판단 보류)', rep['daehang'] == '있음' and rep['dividendStatus'] == '불명확' and rep['dividendUnclear'] is True and rep['inheritedStatus'] == 'unclear' and rep['confirmed'] is False and rep['judgment'] == '판단 보류 (미확인 항목 있음)' and rep['inheritedTotal'] == 90000000, json.dumps(rep, ensure_ascii=False)[:300])
    check(f'{label}: 미확인 항목에 배당요구·인수 가능성 확인 필요 포함', any('배당요구' in x and '미확인/인수 가능성 확인 필요' in x for x in rep['unconfirmed']), rep['unconfirmed'])
    goto_step(page, 'risk')
    page.wait_for_selector('#analysisCard', state='visible', timeout=6000)
    acard = page.locator('#analysisCard').inner_text()
    check(f'{label}: 분석 카드 차단 문구(미확인/인수 가능성 확인 필요·배당요구 미확인)', '미확인/인수 가능성 확인 필요' in acard and '배당요구' in acard and '종기 미확인' in acard and '90,000,000원' in acard, acard[:300])
    if capture_shots:
        page.wait_for_timeout(250)
        path = SHOT_DIR / '03_p0_dividend_claim_unknown_block_mobile.png'
        page.locator('#analysisCard').screenshot(path=str(path))
        SHOTS.append(str(path))
    check(f'{label}: 분석 화면 가로 오버플로 0', no_horizontal_overflow(page))

    # 배당요구 없음으로 바꾸면 배당으로 소멸하지 않고 보증금 전액 인수
    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    page.select_option('[data-manual-path="tenants.0.dividendClaim"]', '없음')
    page.wait_for_timeout(200)
    page.click('#step2InputCard [data-action="analyze"]')
    page.wait_for_function("() => window.__auctionV2?.state?.report?.tenants?.[0]?.dividendStatus === '없음'", timeout=12000)
    page.wait_for_timeout(400)
    rep_no = page.evaluate("() => { const r = window.__auctionV2.state.report; return { inheritedTotal: r.inherited.total, inheritedStatus: r.inherited.status, confirmed: r.confirmation.confirmed, judgment: r.judgment.label, risk: r.risk.level, items: r.inherited.items.map((i) => i.label) }; }")
    check(f'{label}: 배당요구 없음 → 배당으로 소멸하지 않고 전액 인수(90,000,000원)', rep_no['inheritedTotal'] == 90000000 and rep_no['confirmed'] is True and rep_no['judgment'] == '확인 완료' and rep_no['risk'] == 'danger' and any('배당요구 없는 대항력 임차인 인수 보증금' in x for x in rep_no['items']), json.dumps(rep_no, ensure_ascii=False)[:300])

    # 배당요구 있음 + 종기 충족으로 바꾸면 배당으로 전액 충당되어 인수 0원
    goto_step(page, 'input')
    page.wait_for_selector('#step2InputCard', state='visible', timeout=6000)
    page.select_option('[data-manual-path="tenants.0.dividendClaim"]', '있음')
    page.wait_for_timeout(200)
    page.select_option('[data-manual-path="tenants.0.claimDeadlineMet"]', '충족')
    page.wait_for_timeout(200)
    page.click('#step2InputCard [data-action="analyze"]')
    page.wait_for_function("() => window.__auctionV2?.state?.report?.tenants?.[0]?.dividendStatus === '있음'", timeout=12000)
    page.wait_for_timeout(400)
    rep_yes = page.evaluate("() => { const r = window.__auctionV2.state.report; return { inheritedTotal: r.inherited.total, inheritedStatus: r.inherited.status, confirmed: r.confirmation.confirmed, baedang: r.tenants[0]._baedang }; }")
    check(f'{label}: 배당요구 있음+종기 충족 → 배당 후 미배당 0원 확정', rep_yes['inheritedTotal'] == 0 and rep_yes['inheritedStatus'] == 'confirmed' and rep_yes['confirmed'] is True and rep_yes['baedang'] > 0, json.dumps(rep_yes, ensure_ascii=False))
    check(f'{label}: 마무리 가로 오버플로 0', no_horizontal_overflow(page))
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
                main_flow(browser, name, viewport, shots)
                calc_flow(browser, name, viewport, shots)
                dividend_flow(browser, name, viewport, shots)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    # favicon 등 정적 리소스 404는 콘솔 에러에서 제외하지 않고 그대로 보고한다(요구: 콘솔 에러 0).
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
    (OUT_DIR / 'p0_e2e_results.json').write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f"RESULT passed={out['passed']}/{out['total']} console_errors={len(console_errors)} bad_responses={len(BAD_RESPONSES)}")
    if console_errors:
        print('CONSOLE ERRORS:', json.dumps(console_errors[:10], ensure_ascii=False))
    if BAD_RESPONSES:
        print('BAD RESPONSES:', json.dumps(BAD_RESPONSES[:10], ensure_ascii=False))
    if out['passed'] != out['total'] or console_errors:
        sys.exit(1)


if __name__ == '__main__':
    main()
