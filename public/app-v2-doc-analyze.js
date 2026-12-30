(() => {
  const MAX_BYTES = 20 * 1024 * 1024;
  const state = {
    file: null,
    text: '',
    status: '',
    statusType: 'info',
    warnings: [],
    busy: false,
    pending: null,
    relation: null,
  };

  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));

  function formatBytes(bytes) {
    const size = Number(bytes || 0);
    if (!size) return '';
    if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024)).toLocaleString('ko-KR')}KB`;
    return `${(size / (1024 * 1024)).toFixed(1)}MB`;
  }

  function host() {
    return document.getElementById('v2DocumentPane');
  }

  function injectStyles() {
    if (document.getElementById('v2DocAnalyzeStyles')) return;
    const style = document.createElement('style');
    style.id = 'v2DocAnalyzeStyles';
    style.textContent = `
      .v2-doc { margin-top:14px; }
      .v2-doc-head h3 { margin:6px 0 6px; font-size:19px; letter-spacing:0; }
      .v2-doc-head p { margin:0; color:var(--ink-3); font-size:13px; line-height:1.6; }
      .v2-doc-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; margin-top:14px; }
      .v2-doc-box { min-width:0; display:flex; flex-direction:column; gap:10px; border:1px solid var(--line); border-radius:14px; background:var(--bg); padding:14px; }
      .v2-doc-box.v2-doc-highlight { border-color:var(--accent); box-shadow:0 0 0 3px rgba(11,61,46,.12); }
      .v2-doc-box h4 { margin:0; font-size:14px; letter-spacing:0; }
      .v2-doc-drop { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; min-height:96px; padding:14px; border:1px dashed var(--line-2); border-radius:12px; background:#fff; text-align:center; cursor:pointer; outline:none; }
      .v2-doc-drop:hover, .v2-doc-drop:focus { border-color:var(--accent); }
      .v2-doc-drop.v2-doc-dragover { border-color:var(--accent); background:var(--accent-soft); }
      .v2-doc-drop strong { font-size:14px; color:var(--ink); }
      .v2-doc-drop small { color:var(--ink-3); font-size:12px; line-height:1.45; }
      .v2-doc-file { min-height:18px; color:var(--ink-3); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
      .v2-doc-text { width:100%; min-height:96px; max-height:180px; resize:vertical; border:1px solid var(--line-2); border-radius:12px; padding:11px 12px; color:var(--ink); background:#fff; font:500 13px/1.6 var(--font-body); outline:none; }
      .v2-doc-text:focus { border-color:var(--accent); box-shadow:0 0 0 3px rgba(11,61,46,.12); }
      .v2-doc-box .v2-btn, .v2-doc-box .v2-secondary-btn { width:100%; }
      .v2-doc-warnings { margin:10px 0 0; padding-left:18px; color:var(--warn); font-size:12px; line-height:1.6; }
      .v2-doc-warnings[hidden] { display:none; }
      .v2-doc-review { margin-top:14px; border:1px solid var(--line); border-radius:14px; background:#fff; padding:14px; }
      .v2-doc-review[hidden] { display:none; }
      .v2-doc-review h4 { margin:0 0 8px; font-size:15px; letter-spacing:0; }
      .v2-doc-review-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
      .v2-doc-review-grid div { min-width:0; border:1px solid var(--line); border-radius:10px; background:var(--bg); padding:9px 11px; }
      .v2-doc-review-grid .k { display:block; margin-bottom:3px; color:var(--ink-3); font-size:11px; }
      .v2-doc-review-grid .v { display:block; font-size:13px; font-weight:700; overflow-wrap:anywhere; }
      .v2-doc-review-grid .wide { grid-column:span 2; }
      .v2-doc-review-msg { margin:10px 0; font-size:13px; line-height:1.55; font-weight:700; }
      .v2-doc-review-msg.ok { color:var(--accent); }
      .v2-doc-review-msg.warn { color:var(--warn); }
      .v2-doc-review-actions { display:flex; flex-wrap:wrap; gap:8px; }
      .v2-doc-review-actions .v2-btn, .v2-doc-review-actions .v2-secondary-btn { width:auto; flex:1 1 160px; }
      @media (max-width:720px) {
        .v2-doc-grid { grid-template-columns:1fr; }
      }
    `;
    document.head.appendChild(style);
  }

  function template() {
    return `
      <div class="v2-doc">
        <div class="v2-doc-head">
          <span class="v2-eyebrow">문서 분석</span>
          <h3>PDF·텍스트로 권리분석</h3>
          <p>등기부등본·매각물건명세서·감정평가서 PDF를 올리거나 원문을 붙여넣으면 서버에서 텍스트를 추출해 같은 권리분석 흐름으로 넘깁니다.</p>
        </div>
        <div class="v2-doc-grid">
          <section class="v2-doc-box" data-doc-box="pdf">
            <h4>PDF 업로드</h4>
            <label class="v2-doc-drop" data-doc-drop tabindex="0" role="button" aria-label="PDF 파일 선택">
              <input id="v2PdfFileInput" type="file" accept="application/pdf,.pdf" hidden>
              <strong>PDF 파일 선택 또는 끌어다 놓기</strong>
              <small>등기부등본 · 매각물건명세서 · 감정평가서 · 20MB 이하</small>
            </label>
            <div id="v2PdfFileInfo" class="v2-doc-file"></div>
            <button type="button" id="v2PdfExtractBtn" class="v2-btn" disabled>PDF 텍스트 추출·분석</button>
          </section>
          <section class="v2-doc-box" data-doc-box="text">
            <h4>텍스트 붙여넣기</h4>
            <textarea id="v2DocTextInput" class="v2-doc-text" placeholder="등기부등본·매각물건명세서 원문을 붙여넣으세요."></textarea>
            <button type="button" id="v2DocTextBtn" class="v2-secondary-btn">붙여넣은 텍스트로 분석</button>
          </section>
        </div>
        <div id="v2DocStatus" class="v2-form-message"></div>
        <ul id="v2DocWarnings" class="v2-doc-warnings" hidden></ul>
        <div id="v2DocReview" class="v2-doc-review" hidden></div>
        <p class="v2-note">업로드한 PDF는 서버에서 텍스트만 추출하며 파일을 저장하지 않습니다. 자동 추출값은 참고용이므로 원본 서류와 대조하세요. 문서의 법원·사건번호가 현재 물건과 일치한다고 확인된 경우에만 현재 물건에 반영하고, 식별 정보가 없는 문서는 현재 금액을 사용하지 않고 별도 문서 사건으로 분리해 분석합니다.</p>
      </div>
    `;
  }

  function setStatus(message, type = 'info') {
    state.status = String(message || '');
    state.statusType = type;
    updateStatus();
  }

  function updateStatus() {
    const el = document.getElementById('v2DocStatus');
    if (!el) return;
    const className = state.status ? `v2-form-message show ${state.statusType}` : 'v2-form-message';
    if (el.className !== className) el.className = className;
    if (el.textContent !== state.status) el.textContent = state.status;
  }

  function updateWarnings() {
    const el = document.getElementById('v2DocWarnings');
    if (!el) return;
    const signature = state.warnings.join('|');
    if (el.dataset.warningSignature === signature) return;
    el.dataset.warningSignature = signature;
    el.textContent = '';
    if (!state.warnings.length) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    state.warnings.forEach((warning) => {
      const item = document.createElement('li');
      item.textContent = String(warning || '');
      el.appendChild(item);
    });
  }

  function updateFileInfo() {
    const el = document.getElementById('v2PdfFileInfo');
    if (!el) return;
    if (!state.file) {
      if (el.textContent !== '선택된 PDF가 없습니다.') el.textContent = '선택된 PDF가 없습니다.';
      return;
    }
    const size = formatBytes(state.file.size);
    const text = `${state.file.name}${size ? ` · ${size}` : ''}`;
    if (el.textContent !== text) el.textContent = text;
  }

  function updateButtons() {
    const pdfBtn = document.getElementById('v2PdfExtractBtn');
    const textBtn = document.getElementById('v2DocTextBtn');
    if (pdfBtn) {
      pdfBtn.disabled = state.busy || !state.file;
      pdfBtn.textContent = state.busy ? '텍스트 추출 중...' : 'PDF 텍스트 추출·분석';
    }
    if (textBtn) {
      textBtn.disabled = state.busy;
      textBtn.textContent = state.busy ? '텍스트 분석 중...' : '붙여넣은 텍스트로 분석';
    }
  }

  function setBusy(busy) {
    state.busy = Boolean(busy);
    updateButtons();
  }

  function acceptFile(file) {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if (!isPdf) {
      state.file = null;
      state.warnings = [];
      setStatus('PDF 파일만 업로드할 수 있습니다.', 'error');
      updateFileInfo();
      updateWarnings();
      updateButtons();
      return;
    }
    if (Number(file.size || 0) > MAX_BYTES) {
      state.file = null;
      state.warnings = [];
      setStatus('PDF 파일은 20MB 이하만 업로드할 수 있습니다.', 'error');
      updateFileInfo();
      updateWarnings();
      updateButtons();
      return;
    }
    state.file = file;
    state.warnings = [];
    setStatus(`${file.name} 파일을 선택했습니다. PDF 텍스트 추출·분석을 눌러 주세요.`, 'info');
    updateFileInfo();
    updateWarnings();
    updateButtons();
  }

  function relationMessage(relation) {
    if (relation === 'matched') return { tone: 'ok', text: '문서의 법원·사건번호·물건번호가 현재 물건과 모두 일치합니다. 추출값을 검토한 뒤 현재 물건에 명시적으로 반영하세요.' };
    if (relation === 'item_missing') return { tone: 'warn', text: '문서에 물건번호가 없어(또는 현재 물건번호가 선택되지 않아) 같은 사건의 어느 물건인지 자동으로 확인할 수 없습니다. 자동 연결하지 않으며, 원본에서 현재 물건과 같음을 직접 확인한 경우에만 반영할 수 있습니다.' };
    if (relation === 'item_mismatch') return { tone: 'warn', text: '문서의 물건번호가 현재 물건과 다릅니다. 같은 사건의 다른 호실 문서일 수 있어 자동 반영하지 않으며, 별도 문서 사건으로 분리해 분석합니다.' };
    if (relation === 'mismatch') return { tone: 'warn', text: '문서의 법원·사건번호가 현재 물건과 다릅니다. 현재 물건에 자동 반영하지 않으며, 별도 문서 사건으로 분리해 분석합니다.' };
    if (relation === 'no_identity') return { tone: 'warn', text: '문서에서 법원·사건번호를 확인할 수 없습니다. 현재 물건의 금액·입력값을 사용하지 않고 별도 문서 사건으로 분리해 분석합니다.' };
    if (relation === 'current_is_sample') return { tone: 'warn', text: '현재 화면은 체험용 샘플입니다. 샘플에는 반영하지 않고 별도 문서 사건으로 분리해 분석합니다.' };
    return { tone: 'warn', text: '현재 화면에 연결된 물건이 없습니다. 문서 기준 별도 사건으로 분리해 분석합니다.' };
  }

  function updateReview() {
    const el = document.getElementById('v2DocReview');
    if (!el) return;
    if (!state.pending || !state.relation) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const r = state.relation;
    const docId = r.docIdentity || {};
    const cur = r.current || {};
    const rawBasic = state.pending.raw?.basic || state.pending.document || {};
    const msg = relationMessage(r.relation);
    const matched = r.relation === 'matched';
    const itemMissing = r.relation === 'item_missing' && !r.docItemNo && Boolean(r.currentItemNo);
    const extracted = {
      caseNo: clean(docId.caseNo) || '확인 안 됨',
      court: clean(docId.court) || '확인 안 됨',
      itemNo: clean(docId.itemNo) || '확인 안 됨(물건번호 누락)',
      appraisal: clean(rawBasic['감정평가액']) || '미추출',
      minBid: clean(rawBasic['최저매각가격']) || '미추출',
    };
    const currentLine = (cur.court && cur.caseNo) ? `${clean(cur.court)} ${clean(cur.caseNo)}${cur.itemNo ? ` · 물건 ${clean(cur.itemNo)}번` : ' · 물건번호 미선택'}` : '없음';
    el.hidden = false;
    el.innerHTML = `
      <h4>문서 연결 확인 · 추출값 검토</h4>
      <div class="v2-doc-review-grid">
        <div><span class="k">문서에서 추출한 법원</span><span class="v">${esc(extracted.court)}</span></div>
        <div><span class="k">문서에서 추출한 사건번호</span><span class="v">${esc(extracted.caseNo)}</span></div>
        <div><span class="k">문서에서 추출한 물건번호</span><span class="v">${esc(extracted.itemNo)}</span></div>
        <div><span class="k">문서 감정가</span><span class="v">${esc(extracted.appraisal)}</span></div>
        <div><span class="k">문서 최저가</span><span class="v">${esc(extracted.minBid)}</span></div>
        <div class="wide"><span class="k">현재 화면 물건 (${esc(r.currentIsSample ? '체험용 샘플' : '현재 물건')})</span><span class="v">${esc(currentLine)}</span></div>
      </div>
      <p class="v2-doc-review-msg ${msg.tone}" data-doc-relation="${esc(r.relation)}">${esc(msg.text)}</p>
      ${itemMissing ? `<label class="v2-doc-item-confirm" style="display:flex;gap:8px;align-items:flex-start;margin:8px 0;font-size:13px;font-weight:750;"><input type="checkbox" data-doc-item-confirm> <span>원본 문서의 대상 물건이 현재 물건(${esc(clean(cur.caseNo))} · 물건 ${esc(clean(cur.itemNo))}번)과 같음을 직접 확인했습니다.</span></label>` : ''}
      <div class="v2-doc-review-actions">
        ${matched
          ? `<button type="button" class="v2-btn" data-doc-apply="matched">추출값을 현재 물건에 반영</button>`
          : (itemMissing
            ? `<button type="button" class="v2-btn" data-doc-apply="item-confirmed" disabled>물건번호 직접 확인 후 현재 물건에 반영</button><button type="button" class="v2-secondary-btn" data-doc-apply="separate">별도 문서 사건으로 분석 (현재 물건과 분리)</button>`
            : `<button type="button" class="v2-btn" data-doc-apply="separate">별도 문서 사건으로 분석 (현재 물건과 분리)</button>`)}
        <button type="button" class="v2-secondary-btn" data-doc-cancel>취소</button>
      </div>
    `;
  }

  function confirmApply(button) {
    if (!state.pending) return;
    const mode = button?.dataset?.docApply || 'separate';
    const relation = state.relation?.relation;
    const itemConfirmChecked = Boolean(document.querySelector('#v2DocReview [data-doc-item-confirm]')?.checked);
    const matched = (mode === 'matched' && relation === 'matched')
      || (mode === 'item-confirmed' && relation === 'item_missing' && itemConfirmChecked);
    if (button) button.disabled = true;
    const applied = window.__auctionV2?.applyDocumentResult?.(state.pending, {
      analyze: true,
      relationConfirmed: matched,
      itemConfirmed: matched && relation === 'item_missing',
      forceSeparate: !matched,
    });
    if (!applied) {
      if (button) button.disabled = false;
      setStatus('추출한 텍스트를 분석 입력에 반영하지 못했습니다. 다시 시도해 주세요.', 'error');
      return;
    }
    state.pending = null;
    state.relation = null;
    updateReview();
    setStatus(matched
      ? '추출값을 현재 물건에 반영했습니다. 자동 추출값은 원본 서류와 대조하세요.'
      : '문서를 별도 문서 사건으로 분리해 분석했습니다. 현재 물건의 금액·입력값은 사용하지 않았습니다. 추출값은 원본과 대조하세요.', 'info');
  }

  function handleSuccess(data) {
    const extraction = data?.extraction || {};
    const doc = data?.document || {};
    const length = Number(extraction.textLength || 0);
    const pagesText = extraction.pages ? `PDF ${extraction.pages}쪽` : '문서';
    const typeText = clean(doc.docType) ? `${clean(doc.docType)} · ` : '';
    state.warnings = Array.isArray(data?.warnings) ? data.warnings : [];
    updateWarnings();
    state.pending = data;
    state.relation = window.__auctionV2?.documentRelation?.(data) || null;
    updateReview();
    setStatus(`${typeText}${pagesText}에서 텍스트 ${length.toLocaleString('ko-KR')}자를 추출했습니다. 아래 문서 연결 확인을 검토한 뒤 버튼으로 반영하세요.`, 'info');
  }

  function documentErrorMessage(res, data, fallback) {
    if (res?.status === 429) {
      const sec = Number(data?.retryAfterSeconds) || Number(res.headers?.get?.('Retry-After')) || 0;
      return sec > 0 ? `요청이 너무 많습니다. 약 ${sec}초 후 다시 시도해 주세요.` : '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
    }
    return data.error || fallback;
  }

  async function extractPdf() {
    if (!state.file || state.busy) return;
    setBusy(true);
    state.warnings = [];
    setStatus(`"${state.file.name}" PDF에서 텍스트를 추출하고 있습니다...`, 'info');
    try {
      const res = await fetch(`/api/analyze/pdf?filename=${encodeURIComponent(state.file.name)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent(state.file.name),
        },
        body: state.file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        state.warnings = Array.isArray(data.warnings) ? data.warnings : [];
        updateWarnings();
        setStatus(documentErrorMessage(res, data, 'PDF 텍스트 추출에 실패했습니다.'), 'error');
        if (data.fallback?.mode === 'text') document.getElementById('v2DocTextInput')?.focus();
        return;
      }
      handleSuccess(data);
    } catch (_) {
      setStatus('PDF 업로드 중 네트워크 오류가 발생했습니다. 잠시 후 다시 시도하거나 텍스트를 붙여넣어 주세요.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function analyzeText() {
    if (state.busy) return;
    const area = document.getElementById('v2DocTextInput');
    const value = String(area?.value || state.text || '').trim();
    if (!value) {
      setStatus('분석할 문서 텍스트를 입력해 주세요.', 'error');
      area?.focus();
      return;
    }
    if (value.length < 10) {
      setStatus('분석할 수 있는 텍스트가 너무 짧습니다. 문서 원문을 더 붙여넣어 주세요.', 'error');
      area?.focus();
      return;
    }
    setBusy(true);
    state.warnings = [];
    setStatus('붙여넣은 텍스트에서 권리분석 입력을 추출하고 있습니다...', 'info');
    try {
      const res = await fetch('/api/analyze/text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value, filename: state.file?.name || '붙여넣은 텍스트' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setStatus(documentErrorMessage(res, data, '텍스트 분석에 실패했습니다.'), 'error');
        return;
      }
      handleSuccess(data);
    } catch (_) {
      setStatus('텍스트 분석 중 네트워크 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function bind(el) {
    const input = el.querySelector('#v2PdfFileInput');
    const drop = el.querySelector('[data-doc-drop]');
    const pdfBtn = el.querySelector('#v2PdfExtractBtn');
    const textBtn = el.querySelector('#v2DocTextBtn');
    const area = el.querySelector('#v2DocTextInput');

    input?.addEventListener('change', () => {
      acceptFile(input.files?.[0] || null);
      input.value = '';
    });
    pdfBtn?.addEventListener('click', extractPdf);
    textBtn?.addEventListener('click', analyzeText);
    area?.addEventListener('input', () => { state.text = area.value; });
    el.addEventListener('click', (event) => {
      const applyBtn = event.target.closest?.('[data-doc-apply]');
      if (applyBtn) { confirmApply(applyBtn); return; }
      if (event.target.closest?.('[data-doc-cancel]')) {
        state.pending = null;
        state.relation = null;
        updateReview();
        setStatus('문서 반영을 취소했습니다. 현재 물건은 그대로 유지됩니다.', 'info');
      }
    });
    el.addEventListener('change', (event) => {
      if (!event.target.closest?.('[data-doc-item-confirm]')) return;
      const confirmBtn = el.querySelector('[data-doc-apply="item-confirmed"]');
      if (confirmBtn) confirmBtn.disabled = !event.target.checked;
    });

    if (drop) {
      drop.addEventListener('dragover', (event) => {
        event.preventDefault();
        drop.classList.add('v2-doc-dragover');
      });
      drop.addEventListener('dragleave', () => drop.classList.remove('v2-doc-dragover'));
      drop.addEventListener('drop', (event) => {
        event.preventDefault();
        drop.classList.remove('v2-doc-dragover');
        const file = event.dataTransfer?.files?.[0];
        if (file) acceptFile(file);
      });
      drop.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          input?.click();
        }
      });
    }
  }

  function mount() {
    injectStyles();
    const el = host();
    if (!el) return false;
    if (el.dataset.docReady === '1') {
      updateStatus();
      updateWarnings();
      updateFileInfo();
      updateButtons();
      updateReview();
      return true;
    }
    el.dataset.docReady = '1';
    el.innerHTML = template();
    const area = document.getElementById('v2DocTextInput');
    if (area) area.value = state.text;
    bind(el);
    updateStatus();
    updateWarnings();
    updateFileInfo();
    updateButtons();
    updateReview();
    return true;
  }

  function open(mode = 'pdf') {
    window.__auctionV2?.setSearchMode?.('document');
    mount();
    document.querySelector('.hero')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => {
      if (mode === 'text') {
        const area = document.getElementById('v2DocTextInput');
        area?.focus();
        const box = area?.closest('.v2-doc-box');
        box?.classList.add('v2-doc-highlight');
        window.setTimeout(() => box?.classList.remove('v2-doc-highlight'), 1600);
      } else {
        const drop = document.querySelector('[data-doc-drop]');
        drop?.focus();
        const box = drop?.closest('.v2-doc-box');
        box?.classList.add('v2-doc-highlight');
        window.setTimeout(() => box?.classList.remove('v2-doc-highlight'), 1600);
      }
    }, 90);
  }

  function observeHomePanels() {
    const panels = document.getElementById('v2HomePanels');
    if (!panels || !window.MutationObserver) return;
    const observer = new MutationObserver(() => {
      const el = host();
      if (el && el.dataset.docReady !== '1') mount();
    });
    observer.observe(panels, { childList: true, subtree: true });
  }

  document.addEventListener('DOMContentLoaded', () => {
    injectStyles();
    mount();
    observeHomePanels();
  });

  window.__auctionDocAnalyze = { mount, open, state };
})();
