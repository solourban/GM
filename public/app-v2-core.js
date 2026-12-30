(() => {
  const state = {
    activeTab: 'search',
    searchMode: 'lookup',
    status: 'idle',
    requestId: 0,
    raw: null,
    elapsed: '',
    error: '',
    fetchFallback: null,
    fetchReasonCode: '',
    fetchBlocked: false,
    documentMeta: null,
    region: 'other',
    courtOptions: [],
    courtSupportCount: 0,
    courtSupportLoaded: false,
    courtLoadWarning: '',
    searchCourt: '',
    pendingSearchCourt: '',
    pendingItemNo: '',
    selectedItemNo: '',
    itemPickerOpen: false,
    formMessage: '',
    formMessageType: 'info',
    interestedExpanded: false,
    step2Visible: false,
    analyzing: false,
    analyzeError: '',
    report: null,
    reportAt: '',
    manual: {
      malso: { date: '', type: '근저당권', holder: '', amount: '' },
      tenants: [{ name: '', moveIn: '', fixed: '', deposit: '', dividendClaim: '', claimDate: '', claimDeadlineMet: '', daehangDate: '' }],
      specials: [],
      specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
      confirmations: { officialDocs: false, tenants: false, specials: false },
    },
  };

  const $ = (id) => document.getElementById(id);
  const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (v) => `${Number(v || 0).toLocaleString('ko-KR')}원`;
  const hasValue = (obj, keys) => keys.some((k) => clean(obj?.[k]));

  function injectStyles() {
    const old = $('v2Styles');
    if (old) old.remove();
    const oldA = $('v2AnalyzeStyles');
    if (oldA) oldA.remove();
    const style = document.createElement('style');
    style.id = 'v2CoreStyles';
    style.textContent = `
      :root { --v2-card-width: 920px; }
      .site-header { position: sticky; top: 0; z-index: 100; background: rgba(250,249,245,.98); backdrop-filter: blur(14px); border-bottom:1px solid rgba(209,207,197,.74); box-shadow:0 10px 28px rgba(11,15,20,.05); max-width:100%; overflow:visible; }
      .header-inner { width:100%; min-width:0; max-width:100%; min-height:76px; display:flex; justify-content:space-between; gap:18px; align-items:center; }
      .brand { cursor:pointer; text-decoration:none; min-width:0; max-width:100%; }
      .brand-text { min-width:0; }
      .brand-text h1, .brand-text p { overflow-wrap:anywhere; }
      .v2-tabs { display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end; max-width:100%; min-width:0; box-sizing:border-box; padding:4px; border:1px solid rgba(229,228,222,.88); border-radius:999px; background:rgba(255,255,255,.68); box-shadow:inset 0 1px 0 rgba(255,255,255,.9); }
      .v2-tab { min-width:0; max-width:100%; box-sizing:border-box; border:0; background:transparent; color:var(--ink-2); border-radius:999px; padding:8px 13px; font-size:13px; font-weight:900; cursor:pointer; white-space:nowrap; overflow-wrap:anywhere; }
      .v2-tab.active { background:var(--accent); color:#fff; box-shadow:0 8px 18px rgba(11,61,46,.18); }
      .hero { min-height:auto; padding:32px 0 28px; display:flex; align-items:flex-start; background:linear-gradient(180deg,#074332 0%,#053525 100%); max-width:100%; overflow:hidden; }
      .hero-inner { width:100%; min-width:0; max-width:100%; }
      .hero-copy { display:none; }
      #v2HomePanels { width:100%; min-width:0; max-width:100%; min-height:0; }
      .v2-panel { display:none; width:100%; min-width:0; max-width:var(--v2-card-width); margin:0 auto; }
      .v2-panel.active { display:block; }
      .v2-card, .v2-result-card { width:100%; min-width:0; max-width:100%; background:#fff; color:var(--ink); border:1px solid rgba(229,228,222,.96); border-radius:18px; padding:20px; box-shadow:0 16px 38px rgba(11,15,20,.09); overflow-wrap:anywhere; }
      .v2-card { min-height:0; }
      .v2-card-head { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; }
      .v2-eyebrow { display:inline-flex; align-items:center; min-height:22px; padding:0 8px; border-radius:999px; background:var(--accent-soft); color:var(--accent); font-size:11px; font-weight:950; }
      .v2-card h3, .v2-result-card h3 { margin:4px 0 8px; font-size:21px; letter-spacing:0; }
      .v2-card p, .v2-note { margin:0; color:var(--ink-3); font-size:13px; line-height:1.6; }
      .v2-note { margin-top:10px; }
      .v2-form { width:100%; min-width:0; display:grid; grid-template-columns:minmax(220px,1.4fr) minmax(90px,.55fr) minmax(180px,1fr) auto; gap:12px; align-items:end; margin-top:16px; padding-top:14px; border-top:1px solid var(--line); }
      .v2-field { display:flex; flex-direction:column; gap:6px; min-width:0; max-width:100%; }
      .v2-field span { color:var(--ink-3); font-size:12px; font-weight:750; }
      .v2-field input, .v2-field select { width:100%; min-width:0; max-width:100%; background:#fff; border:1px solid var(--line-2); color:var(--ink); padding:13px 14px; border-radius:12px; font-size:15px; font-weight:650; outline:none; }
      .v2-field input:focus, .v2-field select:focus { border-color:var(--accent); box-shadow:0 0 0 3px rgba(11,61,46,.12); }
      .v2-btn, .v2-secondary-btn, .v2-small-btn, .v2-danger-btn { min-width:0; max-width:100%; min-height:42px; border-radius:11px; padding:0 16px; font-weight:900; cursor:pointer; border:1px solid var(--line); white-space:normal; line-height:1.25; text-align:center; }
      .v2-btn { background:var(--accent); color:#fff; border-color:var(--accent); box-shadow:0 10px 22px rgba(11,61,46,.18); }
      .v2-secondary-btn, .v2-small-btn { background:#fff; color:var(--ink-2); }
      .v2-danger-btn { background:#fff7f7; color:#b42318; border-color:#fecdca; min-height:34px; font-size:12px; }
      .v2-btn:disabled, .v2-secondary-btn:disabled { opacity:.6; cursor:not-allowed; }
      .v2-form-message { display:none; margin-top:12px; border-radius:12px; padding:11px 12px; font-size:13px; font-weight:750; line-height:1.45; }
      .v2-form-message.show { display:block; }
      .v2-form-message.info { background:var(--accent-soft); color:var(--accent); }
      .v2-form-message.warn { background:#fff7e6; color:#9a6700; border:1px solid #fedf89; }
      .v2-form-message.error { background:#fff1f0; color:#b42318; border:1px solid #fecdca; }
      .v2-tab-results-section { display:none; padding-top:22px; scroll-margin-top:100px; }
      .v2-tab-results-section.active { display:block; }
      .v2-tab-results-section:empty { display:none; }
      .results-section { display:block !important; padding-top:22px; scroll-margin-top:100px; }
      .results-section:empty { min-height:0; padding-top:0; padding-bottom:0; }
      .results-section.v2-results-hidden-for-tab { display:none !important; }
      .v2-current-case-bar { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:12px; padding:10px 14px; border:1px solid var(--line); border-radius:12px; background:var(--bg); }
      .v2-current-case-label { min-width:0; font-size:13px; line-height:1.5; overflow-wrap:anywhere; color:var(--ink-2); }
      .v2-current-case-label b { display:inline-block; margin-right:6px; color:var(--accent); font-size:11px; font-weight:950; }
      .v2-bulk-item-field { min-width:220px; margin-top:8px; }
      .v2-bulk-item-field select { padding:9px 10px; font-size:12.5px; }
      .v2-bulk-need-item { color:#9a6700; font-weight:800; }
      .v2-result-card { border-radius:18px; margin-bottom:16px; box-shadow:0 12px 28px rgba(0,0,0,.05); }
      .v2-result-card.step2, .v2-result-card.analysis { border-left:4px solid var(--accent); }
      .v2-case-overview-card { padding:0; overflow:hidden; }
      .v2-case-hero { display:grid; gap:12px; padding:18px 20px; background:linear-gradient(135deg,#0b3d2e 0%,#052f21 100%); color:#fff; }
      .v2-case-hero .v2-badge { width:max-content; background:rgba(255,255,255,.12); color:#fff; border:1px solid rgba(255,255,255,.2); }
      .v2-case-title { margin:0; color:#fff; font-size:24px; line-height:1.3; letter-spacing:0; }
      .v2-case-meta { margin:0; color:rgba(255,255,255,.76); font-size:13px; line-height:1.55; }
      .v2-case-chip-row { display:flex; flex-wrap:wrap; gap:7px; }
      .v2-case-chip { display:inline-flex; align-items:center; min-height:28px; padding:0 9px; border-radius:999px; background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.18); color:rgba(255,255,255,.86); font-size:12px; font-weight:850; }
      .v2-case-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; padding:14px 20px 0; }
      .v2-case-metric { min-width:0; border:1px solid var(--line); border-radius:12px; background:var(--bg); padding:12px; }
      .v2-case-metric span { display:block; color:var(--ink-3); font-size:12px; font-weight:850; }
      .v2-case-metric strong { display:block; margin-top:4px; color:var(--ink); font-size:18px; line-height:1.35; overflow-wrap:anywhere; }
      .v2-case-detail-grid { padding:0 20px 20px; }
      .v2-error { background:#fff7f7; border-color:#fecdca; }
      .v2-error h3 { color:#b42318; }
      .v2-result-head, .v2-table-head, .v2-repeat-head { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
      .v2-result-head { align-items:flex-start; }
      .v2-badge, .v2-risk-badge, .v2-pill { display:inline-flex; border-radius:999px; padding:6px 10px; font-size:12px; font-weight:900; }
      .v2-badge { background:var(--accent-soft); color:var(--accent); }
      .v2-risk-badge.ok, .v2-pill.no { background:var(--ok-bg); color:var(--ok); }
      .v2-risk-badge.warn, .v2-pill.unknown { background:var(--warn-bg); color:var(--warn); }
      .v2-risk-badge.danger, .v2-pill.yes { background:var(--danger-bg); color:var(--danger); }
      .v2-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:10px; margin-top:14px; }
      .v2-grid.compact { grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); }
      .v2-info { background:var(--bg); border:1px solid var(--line); border-radius:12px; padding:12px; min-width:0; }
      .v2-info.wide { grid-column:1 / -1; }
      .v2-info .k { color:var(--ink-3); font-size:12px; margin-bottom:4px; }
      .v2-info .v { font-weight:900; font-size:16px; line-height:1.45; overflow-wrap:anywhere; }
      .v2-address span { display:block; line-height:1.5; }
      .v2-address .sub { color:var(--ink-2); font-size:.92em; margin-top:3px; }
      .v2-table-wrap, .v2-detail-table-wrap { overflow:auto; margin-top:12px; border:1px solid var(--line); border-radius:14px; }
      .v2-table, .v2-detail-table { width:100%; border-collapse:collapse; font-size:13px; min-width:620px; }
      .v2-detail-table { min-width:760px; }
      .v2-table th, .v2-detail-table th { text-align:left; color:var(--ink-3); background:var(--bg); border-bottom:1px solid var(--line); padding:10px 9px; white-space:nowrap; }
      .v2-table td, .v2-detail-table td { border-bottom:1px solid var(--line); padding:10px 9px; vertical-align:top; }
      .v2-table tr:last-child td, .v2-detail-table tr:last-child td { border-bottom:0; }
      .v2-analysis-mobile-list { display:none; }
      .v2-analysis-mobile-card { border:1px solid var(--line); border-radius:14px; background:#fff; padding:12px; }
      .v2-analysis-mobile-head { display:flex; justify-content:space-between; align-items:flex-start; gap:10px; margin-bottom:10px; }
      .v2-analysis-mobile-head h5 { margin:0; font-size:15px; line-height:1.35; overflow-wrap:anywhere; }
      .v2-analysis-mobile-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
      .v2-analysis-mobile-grid span, .v2-analysis-mobile-reason { min-width:0; border:1px solid var(--line); border-radius:10px; background:var(--bg); padding:9px; }
      .v2-analysis-mobile-grid small, .v2-analysis-mobile-reason small { display:block; color:var(--ink-3); font-size:11px; font-weight:800; margin-bottom:3px; }
      .v2-analysis-mobile-grid b, .v2-analysis-mobile-reason b { display:block; font-size:13px; line-height:1.4; overflow-wrap:anywhere; }
      .v2-analysis-mobile-reason { margin-top:8px; }
      .v2-date-card-list { display:none; }
      .v2-date-item-card { border:1px solid var(--line); border-radius:14px; padding:14px; background:#fff; }
      .v2-date-item-card[data-selected-candidate="1"] { border-color:var(--accent); box-shadow:0 0 0 3px rgba(11,61,46,.08); }
      .v2-date-item-head { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; }
      .v2-date-item-head h4 { margin:7px 0 0; font-size:16px; letter-spacing:0; }
      .v2-date-item-head strong { font-size:13px; white-space:nowrap; color:var(--ink-2); }
      .v2-date-item-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin-top:12px; }
      .v2-date-item-grid span { min-width:0; border:1px solid var(--line); background:var(--bg); border-radius:10px; padding:9px; }
      .v2-date-item-grid small { display:block; color:var(--ink-3); font-size:11px; font-weight:800; margin-bottom:3px; }
      .v2-date-item-grid b { display:block; font-size:13px; overflow-wrap:anywhere; }
      .v2-date-item-reasons { margin:10px 0 12px; color:var(--ink-3); font-size:12px; line-height:1.5; }
      .v2-mobile-card-list { display:none; }
      .v2-mobile-item-card { border:1px solid var(--line); border-radius:14px; padding:14px; background:#fff; }
      .v2-mobile-item-head { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; }
      .v2-mobile-item-head h4 { margin:7px 0 0; font-size:16px; letter-spacing:0; overflow-wrap:anywhere; }
      .v2-mobile-item-head strong { font-size:12px; color:var(--ink-3); white-space:nowrap; }
      .v2-mobile-item-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin-top:12px; }
      .v2-mobile-item-grid span { min-width:0; border:1px solid var(--line); background:var(--bg); border-radius:10px; padding:9px; }
      .v2-mobile-item-grid small { display:block; color:var(--ink-3); font-size:11px; font-weight:800; margin-bottom:3px; }
      .v2-mobile-item-grid b { display:block; font-size:13px; overflow-wrap:anywhere; }
      .v2-mobile-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
      .v2-mobile-actions .v2-small-btn { min-height:34px; }
      .v2-row-actions { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
      .v2-loading { display:flex; align-items:center; gap:12px; }
      .v2-spinner { width:22px; height:22px; border-radius:50%; border:3px solid var(--line); border-top-color:var(--accent); animation:v2spin .9s linear infinite; }
      @keyframes v2spin { to { transform:rotate(360deg); } }
      .v2-cta-row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:14px; }
      .v2-step-section { margin-top:18px; padding-top:16px; border-top:1px solid var(--line); }
      .v2-step-section:first-of-type { margin-top:10px; padding-top:0; border-top:0; }
      .v2-step-section h4, .v2-detail-title { margin:0 0 10px; font-size:16px; letter-spacing:-.03em; }
      .v2-step2-card { display:grid; gap:16px; }
      .v2-step2-head .v2-note { max-width:640px; }
      .v2-step2-guide { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; }
      .v2-step2-guide-item { min-width:0; border:1px solid var(--line); border-radius:13px; background:var(--bg); padding:12px; }
      .v2-step2-guide-item span { display:block; color:var(--accent); font-size:11px; font-weight:950; margin-bottom:5px; }
      .v2-step2-guide-item strong { display:block; font-size:15px; line-height:1.35; overflow-wrap:anywhere; }
      .v2-step2-guide-item small { display:block; margin-top:5px; color:var(--ink-3); font-size:12px; line-height:1.45; }
      .v2-step2-card .v2-step-section { margin-top:0; border:1px solid var(--line); border-radius:14px; padding:14px; }
      .v2-step2-card .v2-step-section:first-of-type { margin-top:0; padding-top:14px; border-top:1px solid var(--line); }
      .v2-search-mode { display:inline-flex; gap:4px; margin-top:14px; padding:4px; border:1px solid var(--line); border-radius:999px; background:var(--bg); max-width:100%; }
      .v2-search-mode-btn { border:0; background:transparent; color:var(--ink-3); padding:8px 13px; border-radius:999px; font-size:12.5px; font-weight:900; cursor:pointer; white-space:nowrap; }
      .v2-search-mode-btn.active { background:var(--accent); color:#fff; }
      .v2-search-pane[hidden] { display:none !important; }
      .v2-fallback-box { margin-top:14px; border:1px solid #fedf89; background:#fff9ec; border-radius:14px; padding:14px; display:grid; gap:10px; }
      .v2-fallback-box strong { font-size:15px; color:#7a4d00; }
      .v2-fallback-box p { margin:0; color:#7a4d00; font-size:13px; line-height:1.55; }
      .v2-fallback-actions { display:flex; gap:8px; flex-wrap:wrap; }
      @media (max-width:720px){ .v2-search-mode{width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-radius:14px}.v2-search-mode-btn{width:100%;white-space:normal} }
      .v2-entry-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; margin-bottom:14px; }
      .v2-entry-card { min-width:0; text-align:left; border:1px solid var(--line); border-radius:14px; background:var(--bg); padding:12px; cursor:pointer; display:grid; gap:5px; font:inherit; color:var(--ink); }
      .v2-entry-card:hover { border-color:var(--accent); }
      .v2-entry-card.is-current { border-color:var(--accent); box-shadow:0 0 0 3px rgba(11,61,46,.08); background:#fff; }
      .v2-entry-step { color:var(--accent); font-size:11px; font-weight:950; }
      .v2-entry-card strong { display:block; font-size:14px; line-height:1.35; overflow-wrap:anywhere; }
      .v2-entry-card small { display:block; color:var(--ink-3); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
      .v2-item-guard { border-color:#fecdca; background:#fffafa; }
      .v2-item-guard h3 { color:#b42318; }
      @media (max-width:720px){ .v2-entry-grid{grid-template-columns:1fr;gap:8px} .v2-entry-card{padding:11px 12px} }
      .v2-step-section-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:10px; }
      .v2-step-section-head h4 { margin-bottom:4px; }
      .v2-step-section-head .v2-note { margin-top:0; }
      .v2-step2-required { background:#fff8e6; border-color:#fedf89; }
      .v2-step2-optional { background:#fff; }
      .v2-step2-actions { align-items:center; justify-content:space-between; border-top:1px solid var(--line); padding-top:14px; }
      .v2-step2-confirm { border-color:#fedf89; background:#fffbf2; }
      .v2-confirm-grid { display:grid; gap:8px; }
      .v2-confirm-item { display:grid; grid-template-columns:22px minmax(0,1fr) auto; gap:10px; align-items:start; border:1px solid var(--line); border-radius:12px; background:#fff; padding:12px; cursor:pointer; }
      .v2-confirm-item.is-checked { border-color:rgba(11,61,46,.35); background:#f6fbf8; }
      .v2-confirm-item input[type="checkbox"] { width:18px; height:18px; margin:2px 0 0; accent-color:var(--accent); }
      .v2-confirm-item strong { display:block; font-size:14px; line-height:1.4; }
      .v2-confirm-item small { display:block; margin-top:3px; color:var(--ink-3); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
      .v2-confirm-item .v2-pill { white-space:nowrap; }
      @media (max-width:720px){ .v2-confirm-item{grid-template-columns:22px minmax(0,1fr);} .v2-confirm-item .v2-pill{grid-column:2;width:max-content;} }
      .v2-input-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px; }
      .v2-input-grid .v2-field input, .v2-input-grid .v2-field select { padding:11px 12px; font-size:14px; }
      .v2-repeat-card { border:1px solid var(--line); border-radius:14px; padding:12px; background:var(--bg); margin-top:10px; }
      .v2-analysis-list { margin:12px 0 0; padding-left:18px; color:var(--ink-2); font-size:13px; line-height:1.7; }
      @media (max-width:900px){ .site-header{padding:8px 0;} .header-inner{align-items:stretch; flex-direction:column; gap:10px; min-height:0; padding:0 18px; overflow:visible;} .brand{align-self:flex-start}.brand-mark{width:34px;height:34px;border-radius:9px;font-size:17px}.brand-text h1{font-size:17px}.brand-text p{font-size:10.5px}.v2-tabs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));justify-content:stretch;width:100%;max-width:100%;border-radius:16px}.v2-tab{width:100%;min-width:0;max-width:100%;white-space:normal}.hero{min-height:auto; padding:24px 0 24px;} .v2-form{grid-template-columns:minmax(0,1fr) minmax(0,110px)}.v2-court,.v2-case,.v2-btn{grid-column:1/-1}.v2-btn{width:100%;} }
      @media (max-width:720px){ .container{width:100%;max-width:100%;padding-left:14px;padding-right:14px}.site-header{padding:6px 0;overflow:visible}.header-inner{width:100%;gap:8px;padding:0 12px;max-width:100%;min-width:0;overflow:visible;align-items:stretch}.brand{max-width:100%;min-width:0;align-self:flex-start}.v2-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%;min-width:0;max-width:100%;gap:5px;align-items:stretch;overflow:visible;padding:3px}.v2-tab{width:100%;min-width:0;max-width:100%;min-height:34px;padding:7px 5px;font-size:11.5px;line-height:1.2;text-align:center;white-space:normal;display:flex;align-items:center;justify-content:center}.hero{min-height:auto; padding:14px 0 18px;} .hero-copy{text-align:left;margin-bottom:18px;} #v2HomePanels{min-height:0}.v2-card{min-height:0;padding:16px;border-radius:16px}.v2-card h3,.v2-result-card h3{font-size:19px}.v2-form{grid-template-columns:minmax(0,1fr);gap:9px;margin-top:12px;padding-top:12px}.v2-field input,.v2-field select{padding:12px 13px;font-size:14px}.v2-cta-row{display:flex;flex-wrap:wrap;align-items:stretch;gap:8px}.v2-cta-row>.v2-btn,.v2-cta-row>.v2-secondary-btn,.v2-cta-row>.v2-small-btn,.v2-cta-row>.v2-danger-btn,.v2-cta-row>a.v2-btn,.v2-cta-row>a.v2-secondary-btn,.v2-cta-row>a.v2-small-btn{flex:1 1 140px;width:auto;max-width:100%;min-height:44px;display:inline-flex;align-items:center;justify-content:center;text-align:center;white-space:nowrap;word-break:keep-all;text-decoration:none;padding-left:10px;padding-right:10px}.v2-tab-results-section{padding-top:18px;scroll-margin-top:118px}.v2-date-card-list,.v2-mobile-card-list,.v2-analysis-mobile-list{display:grid;gap:10px;margin-top:12px}.v2-date-table-wrap,.v2-bulk-table-wrap,.v2-saved-table-wrap,.v2-onbid-table-wrap,.v2-analysis-detail-table-wrap{display:none}.v2-result-card{border-radius:16px;padding:16px}.v2-case-overview-card{padding:0}.v2-case-hero{padding:16px}.v2-case-title{font-size:21px}.v2-case-metrics{grid-template-columns:repeat(2,minmax(0,1fr));padding:12px 16px 0}.v2-case-metric{padding:10px}.v2-case-metric strong{font-size:15px}.v2-case-detail-grid{padding:0 16px 16px} }
      @media (max-width:360px){ .v2-tabs{grid-template-columns:repeat(2,minmax(0,1fr))}.v2-tab{min-height:34px;font-size:11px;padding-left:5px;padding-right:5px} }
    `;
    document.head.appendChild(style);
  }

  function ensureHeaderTabs() {
    const header = document.querySelector('.header-inner');
    if (!header) return;
    const old = header.querySelector('.v2-tabs');
    if (old) old.remove();
    const nav = document.createElement('nav');
    nav.className = 'v2-tabs';
    nav.innerHTML = [
      ['pick', '오늘의 PICK'],
      ['search', '물건 검색'],
      ['bulk', '여러 사건 일괄조회'],
      ['date', '매각기일 추천'],
      ['saved', '저장 후보 TOP 5'],
      ['onbid', '온비드 공매'],
    ].map(([tab, label]) => `<button class="v2-tab ${state.activeTab === tab ? 'active' : ''}" data-tab="${tab}">${label}</button>`).join('');
    header.appendChild(nav);
  }

  function ensureHomePanels() {
    const heroInner = document.querySelector('.hero-inner');
    if (!heroInner) return;
    const oldSearch = document.querySelector('.search-box');
    if (oldSearch) oldSearch.remove();
    let panels = $('v2HomePanels');
    if (!panels) {
      panels = document.createElement('div');
      panels.id = 'v2HomePanels';
      heroInner.appendChild(panels);
    }
    panels.innerHTML = `
      <section class="v2-panel ${state.activeTab === 'pick' ? 'active' : ''}" data-panel="pick"><div class="v2-card"><div class="v2-card-head"><div><span class="v2-eyebrow">PICK</span><h3>오늘의 PICK</h3><p>권리클린과 시세·예상 수익률을 기준으로 내 분석·저장·일괄조회 후보 중 최대 5건을 골라 보여줍니다.</p></div></div></div></section>
      <section class="v2-panel ${state.activeTab === 'search' ? 'active' : ''}" data-panel="search">
        <div class="v2-card">
          <div class="v2-entry-grid" id="v2EntryGrid" aria-label="시작 경로 선택">
            <button type="button" class="v2-entry-card" data-entry-path="region">
              <span class="v2-entry-step">1 지역·조건으로 찾기</span>
              <strong>매각기일·지역 조건으로 물건 찾기</strong>
              <small>법원·기간·용도를 골라 입찰 전에 볼 물건 후보를 먼저 골라봅니다.</small>
            </button>
            <button type="button" class="v2-entry-card is-current" data-entry-path="case">
              <span class="v2-entry-step">2 사건번호로 검토하기</span>
              <strong>사건번호로 바로 기본정보·권리 검토</strong>
              <small>법원·연도·사건번호를 넣고 물건번호별 감정가·최저가·권리를 확인합니다.</small>
            </button>
            <button type="button" class="v2-entry-card" data-entry-path="sample">
              <span class="v2-entry-step">3 샘플 물건 체험</span>
              <strong>결과물 먼저 체험하기</strong>
              <small>실제 경매가 아닌 체험용 다물건 샘플로 물건번호 선택·권리분석·입찰가를 열어봅니다.</small>
            </button>
          </div>
          <div class="v2-card-head"><div><span class="v2-eyebrow">Step 1</span><h3>물건 검색</h3><p>사건번호로 대법원 경매정보의 기본정보를 조회하거나, PDF·텍스트 문서로 바로 권리분석을 시작합니다.</p></div></div>
          <div class="v2-search-mode" role="tablist" aria-label="분석 입력 방식">
            <button type="button" class="v2-search-mode-btn ${state.searchMode === 'lookup' ? 'active' : ''}" data-search-mode="lookup" role="tab" aria-selected="${state.searchMode === 'lookup' ? 'true' : 'false'}">사건번호 조회</button>
            <button type="button" class="v2-search-mode-btn ${state.searchMode === 'document' ? 'active' : ''}" data-search-mode="document" role="tab" aria-selected="${state.searchMode === 'document' ? 'true' : 'false'}">PDF·텍스트 분석</button>
          </div>
          <div class="v2-search-pane" data-search-pane="lookup" ${state.searchMode === 'document' ? 'hidden' : ''}>
            <div class="v2-form">
              <label class="v2-field v2-court"><span>법원</span><select id="jiwonNmV2"></select></label>
              <label class="v2-field"><span>연도</span><input id="saYearV2" type="text" value="2024" inputmode="numeric"></label>
              <label class="v2-field v2-case"><span>사건번호</span><input id="saSerV2" type="text" placeholder="예: 110754" inputmode="numeric"></label>
              <button id="btnFetchV2" class="v2-btn">물건 기본정보 조회</button>
            </div>
            <p id="v2CourtCoverageNote" class="v2-note" data-court-coverage>지원 법원 목록을 확인 중입니다.</p>
            <div id="v2FormMessage" class="v2-form-message"></div>
            <p class="v2-note">Step 1 — 조회 결과는 아래 결과 영역에 고정 표시됩니다.</p>
          </div>
          <div class="v2-search-pane" data-search-pane="document" ${state.searchMode === 'lookup' ? 'hidden' : ''}>
            <div id="v2DocumentPane"></div>
          </div>
        </div>
      </section>
      <section class="v2-panel ${state.activeTab === 'bulk' ? 'active' : ''}" data-panel="bulk"><div class="v2-card"><div class="v2-card-head"><div><span class="v2-eyebrow">Batch</span><h3>여러 사건 일괄조회</h3><p>기본 조회 안정화 이후 연결합니다.</p></div></div></div></section>
      <section class="v2-panel ${state.activeTab === 'date' ? 'active' : ''}" data-panel="date"><div class="v2-card"><div class="v2-card-head"><div><span class="v2-eyebrow">Date</span><h3>매각기일 추천</h3><p>대법원 목록 API 검증 후 다시 연결합니다.</p></div></div></div></section>
      <section class="v2-panel ${state.activeTab === 'saved' ? 'active' : ''}" data-panel="saved"><div class="v2-card"><div class="v2-card-head"><div><span class="v2-eyebrow">Saved</span><h3>저장 후보 TOP 5</h3><p>저장 구조 안정화 이후 연결합니다.</p></div></div></div></section>
    `;
    bindHomeControls();
    loadCourts();
    renderFormMessage();
    syncTabResultsVisibility();
    setSearchMode(state.searchMode);
    window.__auctionDocAnalyze?.mount?.();
  }

  function setSearchMode(mode) {
    state.searchMode = mode === 'document' ? 'document' : 'lookup';
    document.querySelectorAll('[data-search-mode]').forEach((btn) => {
      const active = btn.dataset.searchMode === state.searchMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-search-pane]').forEach((pane) => {
      pane.hidden = pane.dataset.searchPane !== state.searchMode;
    });
    if (state.searchMode === 'document') window.__auctionDocAnalyze?.mount?.();
  }

  function ensureTabResultsSection() {
    let section = $('v2TabResultsSection');
    if (section) return section;
    section = document.createElement('section');
    section.id = 'v2TabResultsSection';
    section.className = 'container v2-tab-results-section';
    section.setAttribute('aria-live', 'polite');
    const hero = document.querySelector('.hero');
    const results = $('resultsSection');
    if (hero) hero.insertAdjacentElement('afterend', section);
    else if (results?.parentNode) results.parentNode.insertBefore(section, results);
    else document.body.appendChild(section);
    return section;
  }

  // 현재 검토 중인 경매 물건 요약(탭 전환 시 상단 바에 표시).
  function currentCaseLabelText() {
    const raw = state.raw || {};
    const basic = raw.basic || {};
    const court = clean(raw.court || basic['법원']);
    const caseNo = clean(raw.caseNo || basic['사건번호']);
    const itemNo = clean(raw.selectedItemNo || basic['물건번호'] || state.selectedItemNo);
    if (!caseNo && !court) return '';
    const itemCount = Number(raw.itemCount || 0);
    const itemText = itemNo
      ? ` · 물건 ${itemNo}번${itemCount > 1 ? ` / ${itemCount}개` : ''}`
      : (itemCount > 1 ? ` · 물건 ${itemCount}개 (물건번호 미선택)` : '');
    const sampleText = raw.sample ? ' (체험용 샘플)' : '';
    return `${court ? `${court} ` : ''}${caseNo}${itemText}${sampleText}`.trim();
  }

  // 독립 조회 화면(온비드·일괄조회 등)에서 이전 물건 분석 카드가 그대로 보이지 않도록
  // 검색 탭이 아닐 때는 결과 영역을 숨기고, 현재 검토 중인 물건으로 돌아가는 버튼만 사람들에게 보여 준다.
  function syncResultsVisibilityForTab() {
    const results = $('resultsSection');
    if (!results) return;
    const hideForTab = (state.activeTab || 'search') !== 'search';
    results.classList.toggle('v2-results-hidden-for-tab', hideForTab);
    if (hideForTab) results.setAttribute('aria-hidden', 'true');
    else results.removeAttribute('aria-hidden');
  }

  function ensureCurrentCaseBar() {
    const label = currentCaseLabelText();
    const show = (state.activeTab || 'search') !== 'search' && Boolean(label);
    const existingBar = $('v2CurrentCaseBar');
    if (!show) {
      existingBar?.remove();
      return;
    }
    const section = ensureTabResultsSection();
    if (!section || !section.parentNode) return;
    let bar = existingBar;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'v2CurrentCaseBar';
      bar.className = 'container v2-current-case-bar';
      section.parentNode.insertBefore(bar, section);
    }
    const sig = `${state.activeTab}|${label}`;
    if (bar.dataset.sig !== sig) {
      bar.dataset.sig = sig;
      bar.innerHTML = `<span class="v2-current-case-label"><b>현재 검토 중인 물건</b>${esc(label)}</span><button type="button" class="v2-secondary-btn v2-small-btn" data-action="back-to-current-case">이 물건으로 돌아가기</button>`;
    }
  }

  function syncTabResultsVisibility() {
    const section = ensureTabResultsSection();
    if (!section) return null;
    const previousTab = section.dataset.activeTab || '';
    const activeTab = state.activeTab || 'search';
    const show = activeTab !== 'search';
    if (!show || (previousTab && previousTab !== activeTab)) section.innerHTML = '';
    section.dataset.activeTab = activeTab;
    section.classList.toggle('active', show);
    syncResultsVisibilityForTab();
    ensureCurrentCaseBar();
    return section;
  }

  function normalizeCourtToken(value) {
    return clean(value).replace(/\s+/g, '').replace(/지방법원|법원/g, '');
  }

  function courtMatchTokens(value) {
    const base = normalizeCourtToken(value);
    const tokens = new Set();
    if (!base) return tokens;
    tokens.add(base);
    if (base === '부산동부') tokens.add('부산동부지원');
    if (base === '부산서부') tokens.add('부산서부지원');
    if (base === '동부지원') tokens.add('부산동부지원');
    if (!base.endsWith('지원')) tokens.add(`${base}지원`);
    return tokens;
  }

  function applySearchCourtSelection(select, court) {
    const target = clean(court);
    if (!select || !target) return '';
    const options = Array.from(select.options || []);
    const targetTokens = courtMatchTokens(target);
    const option = options.find((opt) => clean(opt.value) === target || clean(opt.textContent) === target)
      || options.find((opt) => targetTokens.has(normalizeCourtToken(opt.value)) || targetTokens.has(normalizeCourtToken(opt.textContent)));
    if (!option) return '';
    select.value = option.value;
    state.searchCourt = option.value;
    return option.value;
  }

  // ── 설정·법원 목록 캐시 & 429(Retry-After) 안내 공통 헬퍼 ──────────────────
  // /api/config·/api/courts 같은 정적·준정적 응답을 세션에 캐시해 탭 이동·샘플 전환마다 다시 부르지 않는다.
  const CONFIG_CACHE_KEY = 'auction-note:v2:config-cache';
  const CONFIG_CACHE_TTL_MS = 5 * 60 * 1000;
  const COURTS_CACHE_KEY = 'auction-note:v2:courts-cache';
  const COURTS_CACHE_TTL_MS = 30 * 60 * 1000;
  let configMemory = null;
  let configInflight = null;
  let courtsMemory = null;
  let courtsInflight = null;

  function readSessionJson(key) {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeSessionJson(key, value) {
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }

  function retryAfterSecondsFrom(response, data) {
    const fromBody = Number(data?.retryAfterSeconds);
    if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
    const header = response?.headers?.get?.('Retry-After');
    const fromHeader = Number(header);
    if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader);
    return 0;
  }

  function rateLimitMessage(response, data, fallback) {
    if (response?.status === 429 || data?.reasonCode === 'RATE_LIMITED') {
      const sec = retryAfterSecondsFrom(response, data);
      return sec > 0
        ? `요청이 너무 많습니다. 약 ${sec}초 후 다시 시도해주세요.`
        : '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.';
    }
    return clean(data?.error || data?.message || fallback || '요청에 실패했습니다.');
  }

  async function fetchConfigCached(force = false) {
    if (!force) {
      if (configMemory && Date.now() - configMemory.at < CONFIG_CACHE_TTL_MS) return configMemory.data;
      const cached = readSessionJson(CONFIG_CACHE_KEY);
      if (cached?.data && Date.now() - Number(cached.at || 0) < CONFIG_CACHE_TTL_MS) {
        configMemory = cached;
        return cached.data;
      }
    }
    if (configInflight) return configInflight;
    configInflight = (async () => {
      try {
        const res = await fetch('/api/config', { headers: { Accept: 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(rateLimitMessage(res, data, '설정을 불러오지 못했습니다.'));
          err.status = res.status;
          err.response = data;
          err.retryAfterSeconds = retryAfterSecondsFrom(res, data);
          throw err;
        }
        configMemory = { at: Date.now(), data };
        writeSessionJson(CONFIG_CACHE_KEY, configMemory);
        return data;
      } finally {
        configInflight = null;
      }
    })();
    return configInflight;
  }

  async function fetchCourtsCached(force = false) {
    if (!force) {
      if (courtsMemory && Date.now() - courtsMemory.at < COURTS_CACHE_TTL_MS) return courtsMemory.data;
      const cached = readSessionJson(COURTS_CACHE_KEY);
      if (cached?.data && Date.now() - Number(cached.at || 0) < COURTS_CACHE_TTL_MS) {
        courtsMemory = cached;
        return cached.data;
      }
    }
    if (courtsInflight) return courtsInflight;
    courtsInflight = (async () => {
      try {
        const res = await fetch('/api/courts', { headers: { Accept: 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(rateLimitMessage(res, data, '법원 목록을 불러오지 못했습니다.'));
          err.status = res.status;
          err.response = data;
          err.retryAfterSeconds = retryAfterSecondsFrom(res, data);
          throw err;
        }
        courtsMemory = { at: Date.now(), data };
        writeSessionJson(COURTS_CACHE_KEY, courtsMemory);
        return data;
      } finally {
        courtsInflight = null;
      }
    })();
    return courtsInflight;
  }

  window.__auctionHttp = {
    fetchConfig: fetchConfigCached,
    fetchCourts: fetchCourtsCached,
    retryAfterSecondsFrom,
    rateLimitMessage,
  };

  async function loadCourts() {
    const select = $('jiwonNmV2');
    if (!select || select.options.length) return;
    const fallback = ['서울중앙지방법원','서울동부지방법원','서울서부지방법원','서울남부지방법원','서울북부지방법원','수원지방법원','인천지방법원','대전지방법원','천안지원','청주지방법원','부산지방법원','대구지방법원','광주지방법원','전주지방법원','제주지방법원'];
    try {
      const data = await fetchCourtsCached();
      const courts = Array.isArray(data.courts) ? data.courts.map((x) => x.name) : fallback;
      state.courtOptions = courts;
      state.courtSupportCount = Number(data.count || courts.length || 0);
      state.courtSupportLoaded = true;
      state.courtLoadWarning = '';
      select.innerHTML = courts.map((name) => `<option>${esc(name)}</option>`).join('');
      applySearchCourtSelection(select, state.pendingSearchCourt || state.searchCourt || '서울중앙지방법원')
        || applySearchCourtSelection(select, '서울중앙지방법원');
      state.pendingSearchCourt = '';
    } catch (_) {
      state.courtOptions = fallback;
      state.courtSupportCount = fallback.length;
      state.courtSupportLoaded = false;
      state.courtLoadWarning = '법원 목록을 불러오지 못해 기본 목록으로 조회 준비 중입니다.';
      select.innerHTML = fallback.map((name) => `<option>${esc(name)}</option>`).join('');
      applySearchCourtSelection(select, state.pendingSearchCourt || state.searchCourt || '서울중앙지방법원');
      state.pendingSearchCourt = '';
      setFormMessage('법원 목록을 불러오지 못해 기본 목록을 표시했습니다.', 'warn');
    } finally {
      renderCourtCoverage();
    }
  }

  // 다른 탭(일괄조회·임시 비교·저장 후보)의 '조회하기'가 법원 select가 준비될 때까지 기다렸다가
  // 법원·연도·사건번호를 한 번에 채운다. 탭 재렌더/비동기 법원 목록 로드가 값을 덮어쓰지 않게 한다.
  function fillSearchForm(options = {}) {
    const court = clean(options.court);
    const year = clean(options.year);
    const serial = clean(options.serial);
    state.activeTab = 'search';
    if (court) state.pendingSearchCourt = court;
    if (options.itemNo !== undefined) state.pendingItemNo = clean(options.itemNo);
    ensureHeaderTabs();
    ensureHomePanels();
    syncTabResultsVisibility();
    setSearchMode('lookup');
    let attempts = 0;
    const apply = () => {
      const select = $('jiwonNmV2');
      const yearEl = $('saYearV2');
      const serialEl = $('saSerV2');
      if (!select || !yearEl || !serialEl) {
        if (attempts++ < 40) setTimeout(apply, 100);
        return;
      }
      let courtApplied = true;
      if (court) {
        if (!select.options.length) {
          if (attempts++ < 40) {
            setTimeout(apply, 100);
            return;
          }
          courtApplied = false;
        } else {
          const applied = applySearchCourtSelection(select, court);
          state.pendingSearchCourt = '';
          courtApplied = Boolean(applied);
          if (applied) select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      if (year) yearEl.value = year;
      if (serial) serialEl.value = serial;
      yearEl.dispatchEvent(new Event('input', { bubbles: true }));
      serialEl.dispatchEvent(new Event('input', { bubbles: true }));
      if (serial && options.focusSerial !== false) serialEl.focus();
      if (options.message) setFormMessage(options.message, courtApplied || !court ? 'info' : 'warn');
      renderCourtCoverage();
    };
    setTimeout(apply, 0);
    return true;
  }

  function renderCourtCoverage() {
    const el = $('v2CourtCoverageNote');
    if (!el) return;
    const count = state.courtSupportCount || state.courtOptions.length || 0;
    if (state.courtLoadWarning) {
      el.textContent = `${state.courtLoadWarning} 현재 ${count}곳을 표시합니다.`;
      return;
    }
    if (!state.courtSupportLoaded) {
      el.textContent = '지원 법원 목록을 확인 중입니다.';
      return;
    }
    el.textContent = `지원 법원 ${count}곳 기준으로 조회합니다. 목록에 없는 법원은 조회 전에 안내됩니다.`;
  }

  function isSelectedCourtSupported(court) {
    if (!state.courtOptions.length) return true;
    return state.courtOptions.includes(court);
  }

  function renderFormMessage() {
    const el = $('v2FormMessage');
    if (!el) return;
    el.className = `v2-form-message ${state.formMessage ? 'show' : ''} ${state.formMessageType}`;
    el.textContent = state.formMessage || '';
  }

  function setFormMessage(message, type = 'info') {
    state.formMessage = message || '';
    state.formMessageType = type;
    renderFormMessage();
  }

  function validateSearch() {
    const court = clean($('jiwonNmV2')?.value);
    const year = clean($('saYearV2')?.value);
    const serial = clean($('saSerV2')?.value);
    if (!court) return '법원을 선택해주세요.';
    if (!isSelectedCourtSupported(court)) return '지원 법원 목록에서 법원을 다시 선택해주세요.';
    if (!/^\d{4}$/.test(year)) return '사건연도는 4자리 숫자로 입력해주세요.';
    if (!serial) return '사건번호를 입력해주세요.';
    if (!/^\d+$/.test(serial)) return '사건번호는 숫자만 입력해주세요.';
    return '';
  }

  async function fetchCase(options = {}) {
    const explicitItemNo = options && options.itemNo !== undefined ? clean(options.itemNo) : '';
    // 체험용 샘플 사건(천안지원 2026타경90001)은 대법원 조회 없이 샘플 모듈에서 물건번호별로 다시 연다.
    const formCourt = clean($('jiwonNmV2')?.value);
    const formYear = clean($('saYearV2')?.value);
    const formSerial = clean($('saSerV2')?.value);
    const sampleFormMatch = formCourt === '천안지원' && formYear === '2026' && formSerial === '90001';
    const sampleLoadedWithEmptyForm = state.raw?.sample === true && !formSerial;
    if ((sampleFormMatch || sampleLoadedWithEmptyForm) && window.__auctionSample?.load) {
      state.pendingItemNo = '';
      window.__auctionSample.load(explicitItemNo || clean(state.selectedItemNo) || '1');
      return;
    }
    // 실제 사건 조회를 시작하기 전에 이전 사건(샘플 포함)의 입력값을 먼저 비운다.
    window.__auctionCaseScope?.prepareForSearchCase?.(explicitItemNo);
    const error = validateSearch();
    if (error) {
      setFormMessage(error, 'error');
      $('saSerV2')?.focus();
      return;
    }
    const itemNo = explicitItemNo || clean(state.pendingItemNo);
    state.pendingItemNo = '';
    const requestId = ++state.requestId;
    const btn = $('btnFetchV2');
    if (btn) { btn.disabled = true; btn.textContent = '조회 중...'; }
    setFormMessage(itemNo ? `대법원 경매정보에서 물건번호 ${itemNo}번 기본정보를 조회하고 있습니다.` : '대법원 경매정보에서 기본정보를 조회하고 있습니다.', 'info');
    state.status = 'loading';
    state.error = '';
    state.fetchFallback = null;
    state.fetchReasonCode = '';
    state.fetchBlocked = false;
    renderResults({ preserveSuccess: true });

    try {
      const payload = { jiwonNm: clean($('jiwonNmV2').value), saYear: clean($('saYearV2').value), saSer: clean($('saSerV2').value) };
      if (itemNo) payload.itemNo = itemNo;
      const res = await fetch('/api/fetch', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (requestId !== state.requestId) return;
      const rawStatus = clean(data?.raw?.status);
      const lookupFailed = !res.ok || !data.ok || (rawStatus && rawStatus !== 'ok');
      if (lookupFailed) {
        state.fetchReasonCode = clean(data.reasonCode || data?.raw?.reasonCode || '');
        state.fetchFallback = data.fallback || data?.raw?.fallback || null;
        state.fetchBlocked = Boolean(data.blocked || rawStatus === 'blocked' || state.fetchReasonCode === 'IPCHECK_FALSE');
        throw new Error(window.__auctionHttp?.rateLimitMessage
          ? window.__auctionHttp.rateLimitMessage(res, data, data?.raw?.error || data.detail || '조회에 실패했습니다.')
          : (data.error || data?.raw?.error || data.detail || '조회에 실패했습니다.'));
      }
      state.status = 'success';
      state.raw = data.raw;
      state.selectedItemNo = clean(data.raw?.selectedItemNo || '');
      state.itemPickerOpen = Boolean(data.raw?.itemSelectionRequired || data.raw?.itemNotFound);
      state.elapsed = data.elapsed || '';
      state.error = '';
      state.fetchFallback = null;
      state.fetchReasonCode = '';
      state.fetchBlocked = false;
      state.interestedExpanded = false;
      state.step2Visible = false;
      state.report = null;
      state.analyzeError = '';
      // 새 물건(법원+사건번호+물건번호)으로 전환됐으면 여기서 동기적으로 완전 초기화 후 저장값만 복원한다.
      window.__auctionCaseScope?.onRawReplaced?.();
      if (data.raw?.itemSelectionRequired) setFormMessage(`다물건 사건입니다. 물건 ${data.raw.itemCount}개 중 조회할 물건번호를 선택해 주세요.`, 'warn');
      else if (data.raw?.itemNotFound) setFormMessage(`요청한 물건번호 ${itemNo}번을 이 사건에서 찾지 못했습니다. 아래 물건 목록에서 다시 선택해 주세요.`, 'error');
      else if (data.raw?.itemCount > 1) setFormMessage(`물건번호 ${state.selectedItemNo}번 / 전체 ${data.raw.itemCount}개 물건을 조회했습니다.`, 'info');
      else setFormMessage('기본정보 조회가 완료되었습니다.', 'info');
      renderResults();
    } catch (err) {
      if (requestId !== state.requestId) return;
      state.error = err.message || String(err);
      setFormMessage(state.error, 'error');
      if (state.raw) state.status = 'success';
      else state.status = 'error';
      renderResults({ keepScroll: true });
    } finally {
      if (requestId === state.requestId && btn) { btn.disabled = false; btn.textContent = '물건 기본정보 조회'; }
    }
  }

  function renderResults(options = {}) {
    if (state.manual) normalizeManual();
    const root = $('resultsSection');
    if (!root) return;
    if (state.status === 'idle') { root.innerHTML = ''; return; }
    if (state.status === 'loading' && !(options.preserveSuccess && state.raw)) {
      root.innerHTML = `<div class="v2-result-card"><div class="v2-loading"><span class="v2-spinner"></span><div><h3>기본정보를 가져오는 중...</h3><p class="v2-note">조회 결과가 나오면 이 영역에 표시됩니다.</p></div></div></div>`;
    } else if (state.status === 'error') {
      root.innerHTML = renderFetchFailureCard();
    } else {
      root.innerHTML = renderCaseResults();
    }
    bindResultControls();
    if (!options.keepScroll) root.scrollIntoView({ behavior:'smooth', block:'start' });
  }

  function splitAddress(value) {
    const s = clean(value);
    if (!s) return '-';
    const m = s.match(/\(([^()]+)\)\s*$/);
    const building = m ? m[0] : '';
    const body = building ? s.slice(0, s.length - building.length).trim() : s;
    const parts = body.split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length <= 1 && !building) return esc(s);
    return `<span class="v2-address"><span>${esc(parts[0] || body)}</span>${parts.slice(1).map((p) => `<span class="sub">${esc(p)}</span>`).join('')}${building ? `<span class="sub">${esc(building)}</span>` : ''}</span>`;
  }

  function info(k, v, extra = '') {
    return `<div class="v2-info ${extra}"><div class="k">${esc(k)}</div><div class="v">${esc(clean(v) || '-')}</div></div>`;
  }
  function infoHtml(k, html, extra = '') {
    return `<div class="v2-info ${extra}"><div class="k">${esc(k)}</div><div class="v">${html || '-'}</div></div>`;
  }

  function searchSnapshot() {
    const court = clean($('jiwonNmV2')?.value);
    const year = clean($('saYearV2')?.value);
    const serial = clean($('saSerV2')?.value);
    return {
      court,
      year,
      serial,
      caseNo: year && serial ? `${year}타경${serial}` : '',
    };
  }

  function renderFetchFallbackBox() {
    const fallback = state.fetchFallback;
    const blocked = state.fetchBlocked || state.fetchReasonCode === 'IPCHECK_FALSE';
    if (!fallback && !blocked) return '';
    const title = clean(fallback?.title) || (blocked ? '대법원 자동 조회 일시 차단' : 'PDF·텍스트로 바로 분석');
    const message = clean(fallback?.message) || '등기부등본·매각물건명세서 PDF 파일을 업로드하거나 문서 텍스트를 붙여넣어 바로 권리분석을 이어갈 수 있습니다.';
    const retryHint = clean(fallback?.retryHint) || (blocked ? '같은 IP에서 반복 호출하면 차단이 연장될 수 있어 자동으로 재시도하지 않습니다. 약 1시간 후 다시 시도하세요.' : '');
    return `
      <div class="v2-fallback-box" data-fetch-fallback>
        <strong>${esc(title)}</strong>
        <p>${esc(message)}</p>
        ${retryHint ? `<p class="v2-note" style="margin-top:0;">${esc(retryHint)}</p>` : ''}
        <div class="v2-fallback-actions">
          <button type="button" class="v2-btn" data-action="fallback-pdf">PDF 업로드로 분석</button>
          <button type="button" class="v2-secondary-btn" data-action="fallback-text">텍스트 붙여넣기로 분석</button>
        </div>
      </div>
    `;
  }

  function renderFetchFailureCard(mode = 'full') {
    const query = searchSnapshot();
    const recent = mode === 'recent';
    const title = recent ? '최근 조회 실패' : (state.fetchBlocked ? '자동 조회 일시 차단' : '조회 실패');
    const queryText = [query.court, query.caseNo].filter(Boolean).join(' · ') || '입력값 확인 필요';
    const supportText = state.courtSupportLoaded ? `${state.courtSupportCount || state.courtOptions.length}곳` : '확인 중';
    const hasFallback = Boolean(state.fetchFallback || state.fetchBlocked || state.fetchReasonCode);
    return `
      <section class="v2-result-card v2-error" data-fetch-failure-card>
        <div class="v2-result-head">
          <div>
            <span class="v2-badge">조회 확인</span>
            <h3>${title}</h3>
            <p>${esc(state.error || '사건 조회 중 오류가 발생했습니다.')}</p>
            ${recent ? '<p class="v2-note">아래에는 마지막 성공 결과를 유지했습니다.</p>' : ''}
          </div>
          <div class="v2-cta-row" style="margin-top:0;">
            <button class="v2-secondary-btn" data-action="retry-fetch">다시 조회</button>
            <button class="v2-small-btn" data-action="focus-search">입력값 확인</button>
            ${hasFallback ? '' : '<button class="v2-small-btn" data-action="fallback-pdf">PDF·텍스트로 분석</button>'}
          </div>
        </div>
        ${renderFetchFallbackBox()}
        <div class="v2-grid compact">
          ${info('현재 입력값', queryText, 'wide')}
          ${info('법원', query.court || '미선택')}
          ${info('사건연도', query.year || '-')}
          ${info('사건번호', query.serial || '-')}
          ${info('지원 법원', supportText)}
          ${state.fetchReasonCode ? info('사유 코드', state.fetchReasonCode) : ''}
          <div class="v2-info wide">
            <div class="k">다음 확인 순서</div>
            <div class="v">법원·연도·사건번호를 원문 기준으로 다시 맞춰보세요.</div>
            <ul class="v2-note" style="margin:8px 0 0 18px;line-height:1.7;">
              <li>사건번호는 숫자만 입력하고, 연도는 사건 접수연도 4자리로 입력</li>
              <li>대법원 경매정보 원문에서 같은 법원·사건번호가 조회되는지 확인</li>
              <li>일시적인 외부 조회 실패일 수 있으므로 잠시 후 다시 조회</li>
            </ul>
          </div>
        </div>
      </section>
    `;
  }

  function firstValue(source, keys, fallback = '') {
    const found = keys.map((key) => clean(source?.[key])).find(Boolean);
    return found || clean(fallback);
  }

  function caseMetric(label, value) {
    return `<div class="v2-case-metric"><span>${esc(label)}</span><strong>${esc(clean(value) || '-')}</strong></div>`;
  }

  function caseChip(value) {
    const text = clean(value);
    return text ? `<span class="v2-case-chip">${esc(text)}</span>` : '';
  }

  const DATE_CANDIDATE_KEY = 'auction-note:v2:selected-date-candidate';
  const OFFICIAL_COURT_URL = 'https://www.courtauction.co.kr/pgj/index.on?w2xPath=/pgj/ui/pgj100/PGJ159M00.xml&pgjId=159M00';

  function caseNoKey(value) {
    const raw = clean(value).replace(/\s+/g, '');
    const m = raw.match(/((?:19|20)\d{2})타경(\d{1,10})/);
    return m ? `${m[1]}타경${m[2]}` : raw;
  }

  function readDateCandidate() {
    try {
      const raw = sessionStorage.getItem(DATE_CANDIDATE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function wonNumber(value) {
    const digits = clean(value).replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  }

  function formatFetchedAt(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return clean(iso);
    return d.toLocaleString('ko-KR');
  }

  // 동일 물건으로 확인되지 않았거나, 선택 후보와 조회 금액·물건번호가 다를면 후속 분석·수익률 산출을 막는다.
  function itemGuardState() {
    const raw = state.raw;
    if (!raw) return { blocked: false, status: 'none', reasons: [], itemNo: '', itemCount: 0 };
    const reasons = [];
    if (raw.itemNotFound) reasons.push('요청한 물건번호가 이 사건 물건 목록에 없습니다.');
    if (raw.itemSelectionRequired) reasons.push('다물건 사건입니다. 물건번호를 선택해야 개별 물건으로 확인됩니다.');
    if (raw.itemIdentity?.status === 'mismatch') reasons.push(...(Array.isArray(raw.itemIdentity.reasons) ? raw.itemIdentity.reasons : ['조회 물건이 일치하지 않습니다.']));
    if (raw.requestedItemNo && raw.selectedItemNo && String(raw.requestedItemNo) !== String(raw.selectedItemNo)) {
      reasons.push(`요청 물건번호(${raw.requestedItemNo})와 조회 물건번호(${raw.selectedItemNo})가 다릅니다.`);
    }
    const candidate = readDateCandidate();
    if (candidate?.caseNo && raw.caseNo && caseNoKey(candidate.caseNo) === caseNoKey(raw.caseNo)) {
      const candItem = clean(candidate.itemNo);
      const fetchedItem = clean(raw.selectedItemNo);
      if (candItem && fetchedItem && candItem !== fetchedItem) {
        reasons.push(`매각기일 후보의 물건번호(${candItem})와 조회 결과의 물건번호(${fetchedItem})가 다릅니다.`);
      }
      const candMin = wonNumber(candidate.minBid);
      const fetchedMin = wonNumber(raw.basic?.['최저매각가격']);
      if (candMin && fetchedMin && candMin !== fetchedMin) {
        reasons.push(`후보 최저가 ${won(candMin)} / 조회 최저가 ${won(fetchedMin)}가 다릅니다.`);
      }
      const candAppraisal = wonNumber(candidate.appraisal);
      const fetchedAppraisal = wonNumber(raw.basic?.['감정평가액']);
      if (candAppraisal && fetchedAppraisal && candAppraisal !== fetchedAppraisal) {
        reasons.push(`후보 감정가 ${won(candAppraisal)} / 조회 감정가 ${won(fetchedAppraisal)}가 다릅니다.`);
      }
    }
    const unique = [...new Set(reasons)];
    return { blocked: unique.length > 0, status: unique.length ? 'blocked' : 'ok', reasons: unique, itemNo: clean(raw.selectedItemNo), itemCount: Number(raw.itemCount || 0) };
  }

  function itemOptionLabel(item) {
    const where = clean(item.buildingDetail) || clean(item.address) || '주소 확인 필요';
    const shortWhere = where.length > 34 ? `${where.slice(0, 34)}…` : where;
    // 유찰횟수는 대법원 물건상세 flbdNcnt 하나만 쓴다. 물건상세로 확인하지 못한 물건은
    // 사건내역 회차(dspslDxdyDnum)를 유찰횟수처럼 보여 주지 않고 '유찰 확인 전'으로 표시한다.
    const failText = item.officialFailCount === true ? `유찰 ${Number(item.failCount || 0)}회` : '유찰 확인 전';
    const parts = [
      `${item.itemNo}번`,
      item.usage || '용도 미확인',
      shortWhere,
      item.appraisalAmount ? `감정 ${Number(item.appraisalAmount).toLocaleString('ko-KR')}원` : '감정가 미확인',
      item.minPrice ? `최저 ${Number(item.minPrice).toLocaleString('ko-KR')}원` : '최저가 미확인',
      failText,
    ];
    if (item.batchSale) parts.push(`일괄매각 ${Number(item.groupItemCount || 0)}개 묶음(물건 ${batchGroupRange(item)} · 묶음 전체 기준)`);
    if (!item.saleScheduled) parts.push('매각기일 없음');
    return parts.join(' · ');
  }

  function batchGroupRange(item) {
    const nos = Array.isArray(item?.groupItemNos) ? item.groupItemNos.map((v) => clean(v)).filter(Boolean) : [];
    if (!nos.length) return clean(item?.itemNo) || '-';
    return nos.length > 1 ? `${nos[0]}~${nos[nos.length - 1]}` : nos[0];
  }

  function batchSaleSummary(raw) {
    const items = Array.isArray(raw?.items) ? raw.items : [];
    const selected = items.find((item) => String(item.itemNo) === String(raw?.selectedItemNo || state.selectedItemNo));
    if (selected?.batchSale) {
      const remark = clean(selected.remark);
      return `일괄매각 묶음 · 물건 ${batchGroupRange(selected)} (${Number(selected.groupItemCount || 0)}개) · 감정가·최저가는 묶음 전체 기준${remark ? ` · ${remark}` : ''}`;
    }
    const groups = items.filter((item) => item?.batchSale);
    if (groups.length) {
      const seen = new Set();
      const summaries = [];
      groups.forEach((item) => {
        const key = clean(item.gdsGroupSeq) || batchGroupRange(item);
        if (seen.has(key)) return;
        seen.add(key);
        summaries.push(`물건 ${batchGroupRange(item)} (${Number(item.groupItemCount || 0)}개)`);
      });
      return `일괄매각 묶음 있음 — ${summaries.join(', ')} · 물건별 감정가·최저가가 아니라 묶음 전체 기준 금액입니다.`;
    }
    return '';
  }

  function renderItemPicker(raw) {
    const items = Array.isArray(raw.items) ? raw.items : [];
    if (!items.length) return '';
    const selected = clean(state.selectedItemNo || state.pendingItemNo);
    const scheduled = items.filter((item) => item.saleScheduled !== false);
    return `
      <section class="v2-result-card" id="v2ItemPickerCard" data-item-picker>
        <span class="v2-badge">물건번호 선택</span>
        <h3>${esc(raw.caseNo || '')} · 물건 ${items.length}개</h3>
        <p class="v2-note">한 사건에 물건이 여러 개면 물건번호마다 감정가·최저가·유찰횟수가 다를 수 있습니다. 하나를 골라야 권리분석과 수익률 계산을 이어갈 수 있습니다.</p>
        <p class="v2-note" data-failcount-note>유찰횟수는 대법원 물건상세 flbdNcnt와 매각기일 목록 yuchalCnt 공식 값 기준입니다. 공식 확인 전 물건은 '유찰 확인 전'으로 표시하며, 물건을 선택해 조회하면 공식 유찰횟수로 다시 확인합니다.</p>
        ${batchSaleSummary(raw) ? `<p class="v2-note" data-batch-sale-note>${esc(batchSaleSummary(raw))}</p>` : ''}
        <div class="v2-form" style="grid-template-columns:minmax(220px,1.7fr) auto;">
          <label class="v2-field"><span>물건번호</span><select id="v2ItemNoSelect">
            ${items.map((item) => `<option value="${esc(item.itemNo)}" ${String(item.itemNo) === String(selected) ? 'selected' : ''}>${esc(itemOptionLabel(item))}</option>`).join('')}
          </select></label>
          <button type="button" class="v2-btn" data-action="pick-item">이 물건 조회</button>
        </div>
        <p class="v2-note">매각기일이 잡힌 물건 ${scheduled.length}개 · 매각기일 없는 물건 ${items.length - scheduled.length}개</p>
      </section>
    `;
  }

  function renderItemGuardBanner(guard) {
    if (!guard?.blocked) return '';
    return `
      <section class="v2-result-card v2-item-guard" id="v2ItemGuardBanner" data-item-guard="blocked">
        <span class="v2-badge" style="background:#fff1f0;color:#b42318;">물건 확인 필요</span>
        <h3>같은 물건임을 확인하지 못해 분석을 제한합니다</h3>
        <ul class="v2-list">${guard.reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>
        <p class="v2-note">물건번호를 다시 선택해 조회하거나, 매각기일 후보의 안내를 지우고 동일 물건을 확인한 뒤 계속하세요.</p>
      </section>
    `;
  }

  function renderCaseResults() {
    const raw = state.raw || {};
    const basic = raw.basic || {};
    const objects = Array.isArray(raw.objects) ? raw.objects : [];
    const schedule = Array.isArray(raw.schedule) ? raw.schedule : [];
    const interested = Array.isArray(raw.interested) ? raw.interested : [];
    const tenants = interested.filter((x) => x.type === '임차인');
    const address = firstValue(basic, ['소재지', '주소'], objects[0]?.address || '');
    const itemType = firstValue(basic, ['물건종별', '물건종류']);
    const caseTitle = firstValue(basic, ['사건명', '물건명'], itemType || address || '물건 기본정보');
    const court = firstValue(basic, ['법원'], raw.court || '');
    const caseNo = firstValue(basic, ['사건번호'], raw.caseNo || '');
    const minPrice = firstValue(basic, ['최저매각가격', '최저가']);
    const appraisal = firstValue(basic, ['감정평가액', '감정가']);
    const saleDate = firstValue(basic, ['매각기일', '기일']);
    const statusText = raw.status === 'ok' ? '정상 수집' : clean(raw.status || '');
    const itemCount = Number(raw.itemCount || objects.length || 1);
    const itemNo = clean(raw.selectedItemNo || basic['물건번호']);
    const guard = itemGuardState();
    const needsItemSelection = Boolean(raw.itemSelectionRequired || raw.itemNotFound);
    const sourceProvider = clean(raw.source?.provider || '대법원 법원경매정보');
    const sourceUrl = clean(raw.source?.url || OFFICIAL_COURT_URL);
    const fetchedAtText = formatFetchedAt(raw.fetchedAt || raw.source?.fetchedAt);
    const sourceHtml = `<a href="${esc(/^https?:/i.test(sourceUrl) ? sourceUrl : OFFICIAL_COURT_URL)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);text-decoration:underline;">${esc(sourceProvider)}에서 원문 보기</a>`;

    if (needsItemSelection) {
      return `
        ${state.status === 'loading' ? `<section class="v2-result-card"><div class="v2-loading"><span class="v2-spinner"></span><div><h3>새 조회를 진행 중입니다.</h3><p class="v2-note">기존 결과는 유지하고 최신 응답 도착 후 교체합니다.</p></div></div></section>` : ''}
        ${state.error ? renderFetchFailureCard('recent') : ''}
        ${renderItemGuardBanner(guard)}
        <section class="v2-result-card v2-case-overview-card">
          <div class="v2-case-hero">
            <span class="v2-badge">Step 1 — 물건번호 선택</span>
            <div>
              <h3 class="v2-case-title">${esc(court)} ${esc(caseNo)}</h3>
              <p class="v2-case-meta">사건 전체 물건 ${itemCount}개 · 물건번호를 선택하면 개별 물건 기준으로 조회됩니다.</p>
            </div>
            <div class="v2-case-chip-row">${caseChip(formatFetchedAt(raw.fetchedAt) ? `조회 ${formatFetchedAt(raw.fetchedAt)}` : '')}</div>
          </div>
        </section>
        ${renderItemPicker(raw)}
      `;
    }

    return `
      ${state.status === 'loading' ? `<section class="v2-result-card"><div class="v2-loading"><span class="v2-spinner"></span><div><h3>새 조회를 진행 중입니다.</h3><p class="v2-note">기존 결과는 유지하고 최신 응답 도착 후 교체합니다.</p></div></div></section>` : ''}
      ${state.error ? renderFetchFailureCard('recent') : ''}
      ${renderItemGuardBanner(guard)}
      ${state.itemPickerOpen && itemCount > 1 ? renderItemPicker(raw) : ''}
      <section class="v2-result-card v2-case-overview-card">
        <div class="v2-case-hero">
          <span class="v2-badge">Step 1 완료</span>
          <div>
            <h3 class="v2-case-title">${esc(caseTitle)}</h3>
            <p class="v2-case-meta">${esc([court, caseNo].filter(Boolean).join(' '))}${itemNo ? ` · 물건번호 ${esc(itemNo)}${itemCount > 1 ? ` / ${itemCount}개` : ''}` : ''}${state.elapsed ? ` · ${esc(state.elapsed)}` : ''}</p>
          </div>
          <div class="v2-case-chip-row">${caseChip(itemType)}${itemNo ? caseChip(`물건번호 ${itemNo}`) : ''}${caseChip(basic['담당계'])}${caseChip(statusText)}</div>
        </div>
        <div class="v2-case-metrics">
          ${caseMetric('최저매각가격', minPrice)}
          ${caseMetric('감정평가액', appraisal)}
          ${caseMetric('매각기일', saleDate)}
          ${caseMetric('입찰보증금률', basic['입찰보증금률'])}
        </div>
        ${batchSaleSummary(raw) ? `<div class="v2-grid v2-case-detail-grid" style="padding-top:0;">${info('일괄매각', batchSaleSummary(raw), 'wide')}</div>` : ''}
        <div class="v2-grid v2-case-detail-grid">
          ${info('사건번호', caseNo)}
          ${info('물건번호', itemNo ? `${itemNo}${itemCount > 1 ? ` / 전체 ${itemCount}개` : ''}` : '-')}
          ${info('법원', court)}
          ${info('담당계', basic['담당계'])}
          ${info('사건명', basic['사건명'])}
          ${infoHtml('소재지', splitAddress(address), 'wide')}
          ${info('물건종별', itemType)}
          ${info('감정평가액', appraisal)}
          ${info('최저매각가격', minPrice)}
          ${info('매각기일', saleDate)}
          ${info('유찰횟수', basic['유찰횟수'])}
          ${info('배당요구종기', basic['배당요구종기'])}
          ${info('입찰보증금률', basic['입찰보증금률'])}
          ${info('물건 수', `${itemCount}개`)}
          ${info('이해관계인', `${interested.length}명`)}
          ${info('임차인', `${tenants.length}명`)}
          ${info('조회 상태', raw.status === 'ok' ? '정상 수집' : clean(raw.status || '-'))}
          ${infoHtml('출처', sourceHtml)}
          ${info('조회 시점', fetchedAtText || '-')}
          ${info('권리 자동조회', raw.dataNotes?.rights ? '미확인 — 등기부·명세서 입력 필요' : '미확인')}
        </div>
        ${itemCount > 1 ? `<div class="v2-cta-row" style="padding:0 20px 18px;"><button type="button" class="v2-secondary-btn" data-action="open-item-picker">${state.itemPickerOpen ? '물건 목록 접기' : '다른 물건번호 선택'}</button></div>` : ''}
      </section>
      ${renderSchedule(schedule)}
      ${renderInterested(interested)}
      ${state.step2Visible ? renderStep2() : ''}
      ${renderAnalysis()}
    `;
  }

  function renderSchedule(rows) {
    if (!rows.length) return `<section class="v2-result-card"><h3>진행일정 / 매각기일</h3><p class="v2-note">자동 수집된 기일내역이 없습니다. 원문에서 재확인하세요.</p></section>`;
    const visible = rows.slice(0, 12);
    return `<section class="v2-result-card"><div class="v2-table-head"><h3>진행일정 / 매각기일</h3><span class="v2-badge">${rows.length}건</span></div><div class="v2-table-wrap"><table class="v2-table"><thead><tr><th>일자</th><th>시간</th><th>장소</th><th>구분</th><th>결과</th><th>최저가</th></tr></thead><tbody>${visible.map((r) => `<tr>${[0,1,2,3,4,5].map((i) => `<td>${esc(r[i] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  }

  function renderInterested(rows) {
    if (!rows.length) return `<section class="v2-result-card"><h3>이해관계인</h3><p class="v2-note">자동 수집된 이해관계인 정보가 없습니다.</p></section>`;
    const limit = 8;
    const visible = state.interestedExpanded ? rows : rows.slice(0, limit);
    return `<section class="v2-result-card"><div class="v2-table-head"><h3>이해관계인</h3><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="v2-badge">${rows.length}명</span>${rows.length > limit ? `<button class="v2-small-btn" data-action="toggle-interested">${state.interestedExpanded ? '상세 목록 접기' : '상세 목록 펼치기'}</button>` : ''}</div></div><div class="v2-table-wrap"><table class="v2-table"><thead><tr><th>구분</th><th>이름</th><th>순번</th></tr></thead><tbody>${visible.map((r) => `<tr><td>${esc(r.type || '')}</td><td>${esc(r.name || '')}</td><td>${esc(r.seq || '')}</td></tr>`).join('')}</tbody></table></div>${rows.length > limit && !state.interestedExpanded ? `<p class="v2-note">전체 ${rows.length}명 중 ${limit}명만 우선 표시합니다.</p>` : ''}</section>`;
  }

  function getManual(path) {
    const [group, indexOrKey, key] = path.split('.');
    if (group === 'malso') return state.manual.malso[indexOrKey] || '';
    if (group === 'tenants') return state.manual.tenants[Number(indexOrKey)]?.[key] || '';
    if (group === 'specials') return state.manual.specials[Number(indexOrKey)]?.[key] || '';
    return '';
  }

  function input(path, label, placeholder = '') {
    return `<label class="v2-field"><span>${esc(label)}</span><input value="${esc(getManual(path))}" placeholder="${esc(placeholder)}" data-manual-path="${esc(path)}"></label>`;
  }
  function select(path, label, options) {
    const value = getManual(path);
    return `<label class="v2-field"><span>${esc(label)}</span><select data-manual-path="${esc(path)}">${options.map((o) => `<option value="${esc(o)}" ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
  }

  function renderTenant(tenant, index) {
    return `<div class="v2-repeat-card" data-tenant-card><div class="v2-repeat-head"><b>임차인 ${index + 1}</b>${state.manual.tenants.length > 1 ? `<button class="v2-danger-btn" data-action="remove-tenant" data-index="${index}">삭제</button>` : ''}</div><div class="v2-input-grid">${input(`tenants.${index}.name`, '임차인명', '예: 김OO')}${input(`tenants.${index}.moveIn`, '전입일', '예: 2023.01.15')}${input(`tenants.${index}.fixed`, '확정일자', '예: 2023.01.16')}${input(`tenants.${index}.deposit`, '보증금', '예: 50,000,000')}${select(`tenants.${index}.dividendClaim`, '배당요구 여부', ['미확인','있음','없음'])}${input(`tenants.${index}.claimDate`, '배당요구일', '예: 2024.04.10')}${select(`tenants.${index}.claimDeadlineMet`, '배당요구종기 충족 여부', ['미확인','충족','미충족'])}${input(`tenants.${index}.daehangDate`, '대항력 발생일', '비우면 전입일 기준 (미확인 가능)')}</div></div>`;
  }

  function renderSpecial(special, index) {
    return `<div class="v2-repeat-card"><div class="v2-repeat-head"><b>특수권리 ${index + 1}</b><button class="v2-danger-btn" data-action="remove-special" data-index="${index}">삭제</button></div><div class="v2-input-grid">${select(`specials.${index}.type`, '권리 유형', ['유치권','법정지상권','분묘기지권','예고등기','가처분','가압류','기타'])}${input(`specials.${index}.holder`, '권리자', '예: 김OO')}${input(`specials.${index}.date`, '신고/접수일', '예: 2024.01.01')}${input(`specials.${index}.amount`, '금액/비고', '예: 10,000,000')}</div></div>`;
  }

  function filledRows(rows, keys) {
    return rows.filter((row) => hasValue(row, keys)).length;
  }

  function stepStatusPill(ready, readyText = '입력됨', waitingText = '대기') {
    return `<span class="v2-pill ${ready ? 'no' : 'unknown'}">${ready ? readyText : waitingText}</span>`;
  }

  function renderStepGuideItem(label, title, note, ready) {
    return `<div class="v2-step2-guide-item"><span>${esc(label)}</span><strong>${esc(title)}</strong><small>${esc(note)}</small>${stepStatusPill(ready)}</div>`;
  }

  function renderStep2Guide() {
    const malsoReady = hasValue(state.manual.malso, ['date','holder','amount']);
    const tenantCount = filledRows(state.manual.tenants, ['name','moveIn','fixed','deposit']);
    const specialCount = filledRows(state.manual.specials, ['holder','date','amount']);
    return `<div class="v2-step2-guide">
      ${renderStepGuideItem('필수 확인', '최선순위 권리', '등기부의 말소기준권리 후보를 먼저 입력합니다.', malsoReady)}
      ${renderStepGuideItem('점유 확인', `임차인 ${tenantCount}명`, '전입일·확정일자·보증금은 대항력 판단의 기준입니다.', tenantCount > 0)}
      ${renderStepGuideItem('선택 입력', `특수권리 ${specialCount}건`, '유치권·법정지상권 등 별도 위험 문구가 있을 때만 추가합니다.', specialCount > 0)}
    </div>`;
  }

  function renderStepSectionHead(title, note, ready, action = '') {
    return `<div class="v2-step-section-head"><div><h4>${esc(title)}</h4><p class="v2-note">${esc(note)}</p></div><div class="v2-row-actions">${stepStatusPill(ready)}${action}</div></div>`;
  }

  function hasManualInput() {
    return hasValue(state.manual.malso, ['date','holder','amount']) || state.manual.tenants.some((t) => hasValue(t, ['name','moveIn','fixed','deposit','dividendClaim','claimDate','claimDeadlineMet','daehangDate'])) || state.manual.specials.some((s) => hasValue(s, ['holder','date','amount']));
  }

  function canAnalyze() {
    return hasManualInput() && !itemGuardState().blocked;
  }

  // 입력 중에는 전체 카드를 다시 그리지 않고 실행 버튼 활성 상태만 맞춘다.
  function syncAnalyzeButtonState() {
    const btn = document.querySelector('#step2InputCard [data-action="analyze"]');
    if (!btn || state.analyzing) return;
    const ready = canAnalyze();
    if (btn.disabled === !ready) return;
    btn.disabled = !ready;
    const hint = btn.closest('.v2-step2-actions')?.querySelector('.v2-note');
    if (hint) hint.textContent = ready ? '' : '최선순위·임차인·특수권리 중 하나 이상 입력하면 실행할 수 있습니다.';
  }

  const REGION_OPTIONS = [
    ['other', '그 밖의 지역'],
    ['seoul', '서울특별시'],
    ['overcrowded', '과밀억제권역(서울 제외)·세종·용인·화성·김포'],
    ['metro', '광역시(과밀·군 제외)·안산·광주·파주·이천·평택'],
  ];

  function renderRegionSelect() {
    const current = state.region || 'other';
    return `<label class="v2-field" style="grid-column:1 / -1;"><span>지역 구분 (소액임차인 최우선변제 기준)</span><select id="v2RegionSelect" data-region-select>${REGION_OPTIONS.map(([value, label]) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;
  }

  const CONFIRMATION_FIELDS = [
    { key: 'officialDocs', title: '공식 서류 확인 완료', note: '등기부등본·매각물건명세서·현황조사서 원문을 확인했습니다.' },
    { key: 'tenants', title: '임차인 확인 완료', note: '임차인 유무를 확인했습니다. 임차인이 없으면 “없음”으로 체크하세요.' },
    { key: 'specials', title: '특수권리 확인 완료', note: '유치권·법정지상권 등 특수권리 유무를 확인했습니다. 없으면 “없음”으로 체크하세요.' },
  ];

  function confirmationState() {
    const c = state.manual.confirmations || {};
    return { officialDocs: c.officialDocs === true, tenants: c.tenants === true, specials: c.specials === true };
  }

  function renderConfirmationItem(field) {
    const checked = confirmationState()[field.key] === true;
    return `<label class="v2-confirm-item ${checked ? 'is-checked' : ''}" data-confirm-item="${esc(field.key)}">
      <input type="checkbox" data-confirm-key="${esc(field.key)}" ${checked ? 'checked' : ''}>
      <span><strong>${esc(field.title)}</strong><small>${esc(field.note)}</small></span>
      <span class="v2-pill ${checked ? 'no' : 'unknown'}">${checked ? '확인 완료' : '미확인'}</span>
    </label>`;
  }

  function renderConfirmationSection() {
    const c = confirmationState();
    const allConfirmed = c.officialDocs && c.tenants && c.specials;
    return `<div class="v2-step-section v2-step2-confirm" id="v2ConfirmationSection">
      ${renderStepSectionHead('4. 확인 완료 체크', '공식 서류·임차인·특수권리를 모두 확인해야 위험도·권리클린·인수금액을 확정으로 표시합니다. 하나라도 미확인이면 “판단 보류 (미확인 항목 있음)”로 남습니다.', allConfirmed)}
      <div class="v2-confirm-grid">${CONFIRMATION_FIELDS.map(renderConfirmationItem).join('')}</div>
      ${allConfirmed ? '' : `<p class="v2-note" style="color:#9a6700;">미확인 항목이 있어도 분석은 가능하지만, 결과는 확정이 아닌 <b>판단 보류</b>로 표시됩니다.</p>`}
    </div>`;
  }

  function renderStep2() {
    const malsoReady = hasValue(state.manual.malso, ['date','holder','amount']);
    const tenantCount = filledRows(state.manual.tenants, ['name','moveIn','fixed','deposit']);
    const specialCount = filledRows(state.manual.specials, ['holder','date','amount']);
    return `<section class="v2-result-card step2 v2-step2-card" id="step2InputCard">
      <div class="v2-result-head v2-step2-head">
        <div>
          <span class="v2-badge">Step 2 입력</span>
          <h3>명세서·권리 입력</h3>
          <p class="v2-note">등기부와 매각물건명세서에서 확인한 내용만 넣으세요. 입력값은 화면 상태에 즉시 저장되고, 분석 실패 시에도 유지됩니다.</p>
        </div>
        <button class="v2-small-btn" data-action="close-step2">입력 닫기</button>
      </div>
      ${renderStep2Guide()}
      <div id="v2SpecExtractorMount"></div>
      <div class="v2-step-section v2-step2-required">
        ${renderStepSectionHead('1. 최선순위 권리', '말소기준권리 판단의 기준입니다. 접수일자와 권리종류를 원본 기준으로 입력하세요. 설정일과 지역으로 소액임차인 시행령 표가 자동 적용됩니다.', malsoReady)}
        <div class="v2-input-grid">${renderRegionSelect()}${input('malso.date','접수일자','예: 2020.05.01')}${select('malso.type','권리종류',['근저당권','저당권','압류','가압류','담보가등기','전세권','기타'])}${input('malso.holder','권리자','예: OO은행')}${input('malso.amount','채권금액','예: 120,000,000')}</div>
      </div>
      <div class="v2-step-section">
        ${renderStepSectionHead('2. 임차인', '매각물건명세서의 점유자·전입일·확정일자·보증금과 배당요구 여부(있음/없음/미확인)·배당요구일·종기 충족 여부·대항력 발생일을 입력합니다. 배당요구 여부가 미확인이면 인수금액을 0원으로 확정하지 않습니다.', tenantCount > 0, '<button class="v2-small-btn" data-action="add-tenant">임차인 추가</button>')}
        ${state.manual.tenants.map(renderTenant).join('')}
      </div>
      <div class="v2-step-section v2-step2-optional">
        ${renderStepSectionHead('3. 특수권리', '유치권·법정지상권처럼 별도 확인이 필요한 권리가 있으면 추가하세요.', specialCount > 0, '<button class="v2-small-btn" data-action="add-special">특수권리 추가</button>')}
        ${state.manual.specials.length ? state.manual.specials.map(renderSpecial).join('') : '<p class="v2-note">특수권리 문구가 없으면 비워둬도 됩니다.</p>'}
      </div>
      ${renderConfirmationSection()}
      <div class="v2-cta-row v2-step2-actions">
        <button class="v2-btn" data-action="analyze" ${state.analyzing || !canAnalyze() ? 'disabled' : ''}>${state.analyzing ? '분석 중...' : '권리분석 실행'}</button>
        ${!canAnalyze() ? '<span class="v2-note">최선순위·임차인·특수권리 중 하나 이상 입력하면 실행할 수 있습니다.</span>' : '<button class="v2-secondary-btn" data-action="scroll-analysis">결과 영역 보기</button>'}
      </div>
    </section>`;
  }

  let confirmReanalyzeTimer = null;
  function scheduleConfirmReanalyze() {
    clearTimeout(confirmReanalyzeTimer);
    confirmReanalyzeTimer = setTimeout(() => {
      if (state.report && canAnalyze() && !state.analyzing) runAnalyze({ keepStep: true });
      else renderResults({ keepScroll: true });
    }, 120);
  }

  function setManual(path, value) {
    const [group, indexOrKey, key] = path.split('.');
    if (group === 'malso') { state.manual.malso[indexOrKey] = value; return; }
    const index = Number(indexOrKey);
    if (group === 'tenants' && state.manual.tenants[index]) state.manual.tenants[index][key] = value;
    if (group === 'specials' && state.manual.specials[index]) state.manual.specials[index][key] = value;
  }

  function normalizeManual() {
    state.manual.malso = { date: clean(state.manual.malso.date), type: clean(state.manual.malso.type) || '근저당권', holder: clean(state.manual.malso.holder), amount: clean(state.manual.malso.amount) };
    state.manual.tenants = state.manual.tenants.map((t) => ({ name: clean(t.name), moveIn: clean(t.moveIn), fixed: clean(t.fixed), deposit: clean(t.deposit), dividendClaim: clean(t.dividendClaim), claimDate: clean(t.claimDate), claimDeadlineMet: clean(t.claimDeadlineMet), daehangDate: clean(t.daehangDate) }));
    if (!state.manual.tenants.length) state.manual.tenants = [{ name:'', moveIn:'', fixed:'', deposit:'', dividendClaim:'', claimDate:'', claimDeadlineMet:'', daehangDate:'' }];
    state.manual.specials = state.manual.specials.map((s) => ({ type: clean(s.type) || '유치권', holder: clean(s.holder), date: clean(s.date), amount: clean(s.amount) }));
    const review = state.manual.specReview && typeof state.manual.specReview === 'object' ? state.manual.specReview : {};
    state.manual.specReview = {
      occupants: Array.isArray(review.occupants) ? review.occupants : [],
      specialRights: Array.isArray(review.specialRights) ? review.specialRights : [],
      takeoverNotes: Array.isArray(review.takeoverNotes) ? review.takeoverNotes : [],
    };
    const c = state.manual.confirmations && typeof state.manual.confirmations === 'object' ? state.manual.confirmations : {};
    state.manual.confirmations = {
      officialDocs: c.officialDocs === true,
      tenants: c.tenants === true,
      specials: c.specials === true,
    };
  }

  function manualForAnalyze() {
    return {
      malso: state.manual.malso,
      tenants: state.manual.tenants,
      specials: state.manual.specials,
      confirmations: state.manual.confirmations || { officialDocs: false, tenants: false, specials: false },
    };
  }

  async function runAnalyze(options = {}) {
    if (!state.raw || state.analyzing || !canAnalyze()) return;
    const guard = itemGuardState();
    if (guard.blocked) {
      state.analyzeError = `같은 물건임을 확인하지 못해 권리분석을 제한했습니다. ${guard.reasons[0] || ''}`.trim();
      renderResults({ keepScroll: true });
      return;
    }
    normalizeManual();
    state.analyzing = true;
    state.analyzeError = '';
    renderResults({ keepScroll:true });
    try {
      const res = await fetch('/api/analyze', { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ raw: state.raw, manual: manualForAnalyze(), region: state.region || 'other' }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(window.__auctionHttp?.rateLimitMessage
        ? window.__auctionHttp.rateLimitMessage(res, data, data.detail || '권리분석에 실패했습니다.')
        : (data.error || data.detail || '권리분석에 실패했습니다.'));
      state.report = data.report;
      state.reportAt = new Date().toLocaleString('ko-KR');
      state.analyzeError = '';
    } catch (err) {
      state.analyzeError = err.message || String(err);
    } finally {
      state.analyzing = false;
      renderResults({ keepScroll:true });
      // 분석 결과 카드는 리스크 단계에 속하므로, 단계 전환 없이 카드만 추가하면 숨겨진 채로 남는다.
      // 다만 Step 2 확인 체크 변경 등으로 재분석할 때는 입력 단계를 유지한다.
      if (options.keepStep !== true && (state.report || state.analyzeError)) {
        if (typeof window.__auctionWorkflowShell?.moveTo === 'function') {
          window.__auctionWorkflowShell.moveTo('risk');
        } else {
          $('analysisCard')?.scrollIntoView({ behavior:'smooth', block:'start' });
        }
      }
    }
  }

  function riskLabel(level) {
    const v = clean(level || 'warn');
    if (v === 'ok') return ['ok','낮음'];
    if (v === 'danger') return ['danger','높음'];
    return ['warn','주의'];
  }
  function tenantStatusClass(v) { return v === '있음' ? 'yes' : v === '없음' ? 'no' : 'unknown'; }
  function tenantUnpaid(t) {
    const deposit = Number(t?.deposit || 0);
    const paid = Number(t?._choi || 0) + Number(t?._baedang || 0);
    if (t?.daehang !== '있음') return 0;
    return Math.max(0, deposit - paid);
  }

  function analysisMobileField(label, value) {
    return `<span><small>${esc(label)}</small><b>${esc(value || '-')}</b></span>`;
  }

  function analysisMobileReason(reason) {
    return `<div class="v2-analysis-mobile-reason"><small>판단 사유</small><b>${esc(reason || '-')}</b></div>`;
  }

  function renderAnalysis() {
    if (state.analyzing) return `<section class="v2-result-card analysis"><div class="v2-loading"><span class="v2-spinner"></span><div><h3>권리분석 중...</h3><p class="v2-note">입력값은 유지됩니다.</p></div></div></section>`;
    if (state.analyzeError) return `<section class="v2-result-card v2-error" id="analysisCard"><h3>권리분석 실패</h3><p>${esc(state.analyzeError)}</p><p class="v2-note">Step 2 입력값은 유지됩니다.</p></section>`;
    const r = state.report;
    if (!r) return '';
    const confirmed = r.confirmation?.confirmed === true;
    const unconfirmedLabels = Array.isArray(r.confirmation?.unconfirmed) ? r.confirmation.unconfirmed : [];
    const [cls, label] = riskLabel(r.risk?.level);
    const riskText = confirmed ? `위험도 ${label}` : '판단 보류 (미확인 항목 있음)';
    const riskClass = confirmed ? cls : 'warn';
    const tenants = Array.isArray(r.tenants) ? r.tenants : [];
    const rights = Array.isArray(r.rights) ? r.rights : [];
    const inherited = Number(r.inherited?.total || 0);
    const inheritedUnclear = r.inherited?.status === 'unclear' || r.inherited?.unclear === true || tenants.some((t) => t?.dividendUnclear || t?.inheritanceStatus === 'unclear');
    const inheritedText = inheritedUnclear
      ? `미확인/인수 가능성 확인 필요${inherited > 0 ? ` (인수 가능성 ${won(inherited)})` : ''}`
      : (confirmed ? won(inherited) : (inherited > 0 ? `${won(inherited)} (입력 기준 · 미확인 항목 있음)` : '미확인'));
    const rightsCount = Array.isArray(r.rights) ? r.rights.length : 0;
    const rightsLabel = rightsCount ? `${rightsCount}건` : '미확인 (입력 없음)';
    const rightsUnconfirmedNote = rightsCount ? '' : '<p class="v2-note" style="color:#9a6700;">등기부 권리 목록은 자동 조회되지 않습니다. 권리를 입력하지 않아 0건으로 표시하는 것이 아니라 <b>권리 없음으로 단정할 수 없는 상태(미확인)</b>입니다.</p>';
    const items = [];
    if (!confirmed) items.push(`미확인 항목(${unconfirmedLabels.join(', ') || '확인 정보 없음'})이 있어 위험도·권리클린·인수금액을 확정하지 않고 판단을 보류했습니다.`);
    if (r.priceAssumed) items.push('최저가·감정가를 확인하지 못해 배당 시뮬레이션 기준금액을 가정치(1억 원)로 계산했습니다. 실제 금액 확인이 필요하고, 이전 물건의 금액은 사용하지 않았습니다.');
    if (inheritedUnclear) items.push('임차인 배당요구 여부·배당요구종기 충족·대항력이 미확인이라 인수금액을 0원으로 확정하지 않았습니다(미확인/인수 가능성 확인 필요).');
    items.push(`입력 임차인 ${tenants.length}명 기준으로 대항력 여부를 1차 판단했습니다.`);
    if (confirmed) items.push(inherited > 0 ? `인수 가능 금액이 ${inherited.toLocaleString('ko-KR')}원으로 계산되었습니다.` : '확인 완료된 입력값 기준으로 인수금액은 0원입니다.');
    else items.push(inherited > 0 ? `입력 기준 인수 추정액은 ${inherited.toLocaleString('ko-KR')}원이지만 미확인 항목이 있어 확정 금액이 아닙니다.` : '미확인 항목이 남아 있어 인수금액을 0원으로 확정하지 않았습니다(미확인).');
    const choiAllocations = (Array.isArray(r.baedang?.allocations) ? r.baedang.allocations : []).filter((a) => clean(a?.label).includes('소액임차인 최우선변제') && Number(a?.amount) > 0);
    choiAllocations.forEach((a) => items.push(`${a.label}: ${Number(a.amount).toLocaleString('ko-KR')}원`));
    const criteriaNote = clean(r.smallTenantCriteria?.note);
    const criteriaHtml = criteriaNote ? `<div class="v2-info wide" style="margin-top:10px;"><div class="k">소액임차인 최우선변제 기준</div><div class="v" style="font-size:13px;font-weight:750;line-height:1.55">${esc(criteriaNote)}</div></div>` : '';
    const pickInfo = window.__auctionPick?.classifyReport?.(r) || { status: 'unknown', label: '분석 전', reason: '' };
    const pickTone = ['clean', 'review', 'pending'].includes(pickInfo.status) ? pickInfo.status : 'unknown';
    return `<section class="v2-result-card analysis" id="analysisCard"><div class="v2-analysis-badge-row"><span class="v2-risk-badge ${riskClass}" data-analysis-risk-badge>${esc(riskText)}</span><span class="v2-clean-badge ${esc(pickTone)}" data-analysis-clean-badge>${esc(pickInfo.label)}</span></div><h3>권리분석 결과</h3><p class="v2-note">${esc(state.reportAt)} 기준 실행 결과입니다.</p><p class="v2-analysis-clean-reason">${esc(pickInfo.reason || '')}</p><div class="v2-grid compact">${info('위험 등급', confirmed ? label : '판단 보류 (미확인 항목 있음)')}${info('권리클린', pickInfo.label)}${info('인수금액', inheritedText)}${info('임차인', `${tenants.length}명`)}${info('권리', rightsLabel)}</div>${rightsUnconfirmedNote}${criteriaHtml}<ul class="v2-analysis-list">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${renderTenantDetails(tenants)}${renderRightDetails(rights)}<div class="v2-analysis-next"><h4>분석 후 확인 순서</h4><ol><li>매각물건명세서·등기부 원문과 입력값이 일치하는지 재확인</li><li>인수금액과 명도·수리·체납 비용을 입찰가 계산에 반영</li><li>입찰가·필요 현금 계산 카드에서 보수적으로 수익성을 점검</li></ol><div class="v2-cta-row"><button class="v2-secondary-btn" data-action="scroll-bid-plan">입찰가·자금 계산 보기</button><button class="v2-secondary-btn" data-action="scroll-essential-docs">필수 문서 확인 보기</button></div></div><p class="v2-note">이 결과는 입력값 기반 1차 판단입니다. 실제 입찰 전 등기부, 매각물건명세서, 전입세대열람, 현장조사를 다시 확인해야 합니다.</p></section>`;
  }

  function renderTenantDetails(tenants) {
    if (!tenants.length) return '';
    const dividendLabel = (t) => {
      const claim = clean(t.dividendClaim) || '미확인';
      const status = clean(t.dividendStatus);
      const met = clean(t.claimDeadlineMet) || '미확인';
      return `배당요구 ${claim}${status && status !== claim ? `(${status})` : ''} · 종기 ${met}`;
    };
    const mobile = `<div class="v2-analysis-mobile-list" aria-label="임차인별 판단 카드">${tenants.map((t, index) => `<article class="v2-analysis-mobile-card"><div class="v2-analysis-mobile-head"><h5>${esc(t.name || `임차인 ${index + 1}`)}</h5><span class="v2-pill ${tenantStatusClass(t.daehang)}">${esc(t.daehang || '확인필요')}</span></div><div class="v2-analysis-mobile-grid">${analysisMobileField('전입일', t.moveIn)}${analysisMobileField('확정일자', t.fixed)}${analysisMobileField('보증금', won(t.deposit))}${analysisMobileField('인수 가능액', won(tenantUnpaid(t)))}${analysisMobileField('배당요구', `${clean(t.dividendClaim) || '미확인'} · 종기 ${clean(t.claimDeadlineMet) || '미확인'}`)}${analysisMobileField('배당요구일', t.claimDate)}${analysisMobileField('대항력 발생일', t.daehangDate || t.moveIn)}</div>${analysisMobileReason(t.reason)}</article>`).join('')}</div>`;
    return `<h4 class="v2-detail-title">임차인별 판단 근거</h4>${mobile}<div class="v2-detail-table-wrap v2-analysis-detail-table-wrap"><table class="v2-detail-table"><thead><tr><th>임차인</th><th>전입일</th><th>확정일자</th><th>보증금</th><th>배당요구</th><th>대항력</th><th>인수 가능액</th><th>판단 사유</th></tr></thead><tbody>${tenants.map((t) => `<tr><td>${esc(t.name || '임차인')}</td><td>${esc(t.moveIn || '-')}</td><td>${esc(t.fixed || '-')}</td><td>${won(t.deposit)}</td><td>${esc(dividendLabel(t))}</td><td><span class="v2-pill ${tenantStatusClass(t.daehang)}">${esc(t.daehang || '확인필요')}</span></td><td>${won(tenantUnpaid(t))}</td><td>${esc(t.reason || '-')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function renderRightDetails(rights) {
    if (!rights.length) return '';
    const mobile = `<div class="v2-analysis-mobile-list" aria-label="권리별 판단 카드">${rights.map((r, index) => `<article class="v2-analysis-mobile-card"><div class="v2-analysis-mobile-head"><h5>${esc(r.type || `권리 ${index + 1}`)} ${r.isMalso ? '<span class="v2-badge">말소기준</span>' : ''}</h5><span class="v2-pill ${r.status === '인수' ? 'yes' : r.status === '소멸' ? 'no' : 'unknown'}">${esc(r.status || '?')}</span></div><div class="v2-analysis-mobile-grid">${analysisMobileField('접수일', r.date)}${analysisMobileField('권리자', r.holder)}${analysisMobileField('금액', won(r.amount))}${analysisMobileField('말소기준', r.isMalso ? '해당' : '-')}</div>${analysisMobileReason(r.reason)}</article>`).join('')}</div>`;
    return `<h4 class="v2-detail-title">권리별 판단 근거</h4>${mobile}<div class="v2-detail-table-wrap v2-analysis-detail-table-wrap"><table class="v2-detail-table"><thead><tr><th>접수일</th><th>권리</th><th>권리자</th><th>금액</th><th>판단</th><th>사유</th></tr></thead><tbody>${rights.map((r) => `<tr><td>${esc(r.date || '-')}</td><td>${esc(r.type || '-')} ${r.isMalso ? '<span class="v2-badge">말소기준</span>' : ''}</td><td>${esc(r.holder || '-')}</td><td>${won(r.amount)}</td><td><span class="v2-pill ${r.status === '인수' ? 'yes' : r.status === '소멸' ? 'no' : 'unknown'}">${esc(r.status || '?')}</span></td><td>${esc(r.reason || '-')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function openStep2(options = {}) {
    const guard = itemGuardState();
    if (guard.blocked) {
      setFormMessage(`물건을 먼저 확인해야 합니다. ${guard.reasons[0] || ''}`.trim(), 'error');
      $('v2ItemGuardBanner')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    }
    state.step2Visible = true;
    renderResults({ keepScroll: true });
    const shouldMoveWorkflow = options.workflow !== false && window.__auctionWorkflowShell?.activeStep?.() !== 'input';
    if (shouldMoveWorkflow && typeof window.__auctionWorkflowShell?.moveTo === 'function') {
      setTimeout(() => window.__auctionWorkflowShell.moveTo('input'), 0);
      return true;
    }
    if (options.scroll !== false) {
      setTimeout(() => $('step2InputCard')?.scrollIntoView({ behavior:'smooth', block:'start' }), 50);
    }
    return true;
  }

  function closeStep2() {
    state.step2Visible = false;
    renderResults({ keepScroll: true });
  }

  function bindHomeControls() {
    $('btnFetchV2')?.addEventListener('click', () => fetchCase());
    $('saSerV2')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchCase(); });
    ['jiwonNmV2','saYearV2','saSerV2'].forEach((id) => {
      $(id)?.addEventListener('input', () => { if (state.formMessageType === 'error') setFormMessage('', 'info'); renderCourtCoverage(); });
      $(id)?.addEventListener('change', () => {
        if (id === 'jiwonNmV2') state.searchCourt = clean($('jiwonNmV2')?.value);
        if (state.formMessageType === 'error') setFormMessage('', 'info');
        renderCourtCoverage();
      });
    });
    document.querySelectorAll('[data-search-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setSearchMode(btn.dataset.searchMode));
    });
    document.querySelectorAll('[data-entry-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const path = btn.dataset.entryPath;
        if (path === 'region') {
          document.querySelector('.v2-tab[data-tab="date"]')?.click();
          return;
        }
        if (path === 'case') {
          document.querySelector('.v2-panel[data-panel="search"] .v2-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          $('saSerV2')?.focus();
          return;
        }
        if (path === 'sample' && window.__auctionSample?.load) window.__auctionSample.load('1');
      });
    });
  }

  // 워크플로 단계 CTA: 대상 단계를 실제로 활성화한 뒤 그 단계의 카드로 이동한다.
  function focusWorkflowCard(stepId, cardId) {
    const shell = window.__auctionWorkflowShell;
    const target = cardId ? $(cardId) : null;
    if (shell?.moveTo) {
      shell.moveTo(stepId);
      if (target) setTimeout(() => target.scrollIntoView({ behavior:'smooth', block:'start' }), 80);
      return;
    }
    target?.scrollIntoView({ behavior:'smooth', block:'start' });
  }

  function bindResultControls() {
    const root = $('resultsSection');
    if (!root || root.__v2Bound) return;
    root.__v2Bound = true;
    root.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'toggle-interested') state.interestedExpanded = !state.interestedExpanded;
      if (action === 'open-step2') { openStep2(); return; }
      if (action === 'pick-item') {
        const picked = clean($('v2ItemNoSelect')?.value);
        if (picked) {
          // 샘플 모드에서는 대법원 조회 없이 샘플 물건번호만 즉시 바꿔 연다.
          if (state.raw?.sample && window.__auctionSample?.load) {
            window.__auctionSample.load(picked);
            return;
          }
          fetchCase({ itemNo: picked });
        }
        return;
      }
      if (action === 'open-item-picker') {
        state.itemPickerOpen = !state.itemPickerOpen;
        renderResults({ keepScroll: true });
        return;
      }
      if (action === 'close-step2') { closeStep2(); return; }
      if (action === 'retry-fetch') { fetchCase(); return; }
      if (action === 'fallback-pdf' || action === 'fallback-text') {
        const fallbackMode = action === 'fallback-pdf' ? 'pdf' : 'text';
        state.activeTab = 'search';
        ensureHeaderTabs();
        ensureHomePanels();
        syncTabResultsVisibility();
        setSearchMode('document');
        document.querySelector('.hero')?.scrollIntoView({ behavior:'smooth', block:'start' });
        setTimeout(() => window.__auctionDocAnalyze?.open?.(fallbackMode), 30);
        return;
      }
      if (action === 'focus-search') {
        $('saSerV2')?.focus();
        document.querySelector('.hero')?.scrollIntoView({ behavior:'smooth', block:'start' });
        return;
      }
      if (action === 'add-tenant') state.manual.tenants.push({ name:'', moveIn:'', fixed:'', deposit:'', dividendClaim:'', claimDate:'', claimDeadlineMet:'', daehangDate:'' });
      if (action === 'remove-tenant' && state.manual.tenants.length > 1) state.manual.tenants.splice(Number(btn.dataset.index), 1);
      if (action === 'add-special') state.manual.specials.push({ type:'유치권', holder:'', date:'', amount:'' });
      if (action === 'remove-special') state.manual.specials.splice(Number(btn.dataset.index), 1);
      if (action === 'analyze') { runAnalyze(); return; }
      if (action === 'scroll-analysis') { focusWorkflowCard('risk', 'analysisCard'); return; }
      if (action === 'scroll-bid-plan') {
        // 리스크 탭의 CTA가 리스크 탭에 머물지 않고 입찰가 단계를 활성화한 뒤 첫 카드로 이동한다.
        focusWorkflowCard('bid', 'v2BiddingSummaryCard');
        return;
      }
      if (action === 'scroll-essential-docs') {
        focusWorkflowCard('risk', $('v2EssentialDocumentsCard') ? 'v2EssentialDocumentsCard' : 'analysisCard');
        return;
      }
      renderResults({ keepScroll:true });
      if (['open-step2','add-tenant','add-special'].includes(action)) setTimeout(() => $('step2InputCard')?.scrollIntoView({ behavior:'smooth', block:'start' }), 50);
    });
    root.addEventListener('input', (event) => {
      const inputEl = event.target.closest('[data-manual-path]');
      if (!inputEl) return;
      setManual(inputEl.dataset.manualPath, inputEl.value);
      syncAnalyzeButtonState();
    });
    root.addEventListener('change', (event) => {
      const regionEl = event.target.closest('[data-region-select]');
      if (regionEl) {
        state.region = clean(regionEl.value) || 'other';
        renderResults({ keepScroll:true });
        return;
      }
      const confirmEl = event.target.closest('[data-confirm-key]');
      if (confirmEl) {
        const key = clean(confirmEl.dataset.confirmKey);
        if (['officialDocs', 'tenants', 'specials'].includes(key)) {
          state.manual.confirmations = { ...(state.manual.confirmations || {}), [key]: Boolean(confirmEl.checked) };
          scheduleConfirmReanalyze();
        }
        return;
      }
      const inputEl = event.target.closest('[data-manual-path]');
      if (!inputEl) return;
      setManual(inputEl.dataset.manualPath, inputEl.value);
      // blur(change) 시점에 전체 카드를 다시 그리면 이어지는 버튼 클릭이 사라진다.
      // 입력값은 이미 input 핸들러에서 상태에 반영되므로 여기서는 버튼 상태만 맞춘다.
      syncAnalyzeButtonState();
    });
  }

  function bindGlobal() {
    document.addEventListener('click', (event) => {
      const backBtn = event.target.closest?.('[data-action="back-to-current-case"]');
      if (backBtn) {
        state.activeTab = 'search';
        ensureHeaderTabs();
        ensureHomePanels();
        syncTabResultsVisibility();
        const results = $('resultsSection');
        results?.scrollIntoView({ behavior:'smooth', block:'start' });
        return;
      }
      const tab = event.target.closest('.v2-tab');
      if (tab?.dataset.tab) {
        state.activeTab = tab.dataset.tab;
        ensureHeaderTabs();
        ensureHomePanels();
        syncTabResultsVisibility();
      }
    });
    document.querySelector('.brand')?.addEventListener('click', (event) => {
      event.preventDefault();
      state.activeTab = 'search';
      ensureHeaderTabs();
      ensureHomePanels();
      syncTabResultsVisibility();
      window.scrollTo({ top:0, behavior:'smooth' });
    });
  }

  function toInputDate(value) {
    const text = clean(value);
    const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[1]}.${m[2]}.${m[3]}.` : text;
  }

  function formatManualAmount(value) {
    const text = clean(value);
    if (!text) return '';
    const digits = text.replace(/[^0-9]/g, '');
    if (digits && /^[0-9,]+$/.test(text.replace(/원/g, ''))) return Number(digits).toLocaleString('ko-KR');
    return text;
  }

  function firstMalsoFromRaw(raw) {
    const keywords = ['근저당', '저당', '가압류', '압류', '담보가등기', '경매개시결정'];
    const list = (Array.isArray(raw?.rights) ? raw.rights : [])
      .map((r) => ({
        date: clean(r?.['접수일자'] || r?.date),
        type: clean(r?.['권리종류'] || r?.type) || '근저당권',
        holder: clean(r?.['권리자'] || r?.holder),
        amount: clean(r?.['채권금액'] ?? r?.amount ?? ''),
      }))
      .filter((r) => r.date && keywords.some((keyword) => r.type.includes(keyword)))
      .sort((a, b) => a.date.localeCompare(b.date));
    return list[0] || null;
  }

  function rawTenantsForManual(raw) {
    return (Array.isArray(raw?.tenants) ? raw.tenants : [])
      .map((t) => ({
        name: clean(t?.['임차인'] || t?.['성명'] || t?.name),
        moveIn: toInputDate(t?.['전입신고일자'] || t?.['전입일'] || t?.['전입'] || t?.moveIn),
        fixed: toInputDate(t?.['확정일자'] || t?.fixed),
        deposit: formatManualAmount(t?.['보증금'] || t?.['임차보증금'] || t?.deposit),
        dividendClaim: clean(t?.['배당요구여부'] || t?.['배당요구'] || t?.dividendClaim),
        claimDate: toInputDate(t?.['배당요구일'] || t?.['배당요구일자'] || t?.claimDate),
        claimDeadlineMet: clean(t?.['배당요구종기충족'] || t?.claimDeadlineMet),
        daehangDate: toInputDate(t?.['대항력발생일'] || t?.daehangDate),
      }))
      .filter((t) => hasValue(t, ['name', 'moveIn', 'fixed', 'deposit', 'dividendClaim', 'claimDate', 'claimDeadlineMet', 'daehangDate']));
  }

  function prefillManualFromDocument(raw, { onlyEmpty = true } = {}) {
    const malso = firstMalsoFromRaw(raw);
    const malsoEmpty = !hasValue(state.manual.malso, ['date', 'holder', 'amount']);
    if (malso && (!onlyEmpty || malsoEmpty)) {
      state.manual.malso = {
        date: toInputDate(malso.date),
        type: malso.type || '근저당권',
        holder: malso.holder,
        amount: formatManualAmount(malso.amount),
      };
    }
    const parsedTenants = rawTenantsForManual(raw);
    if (parsedTenants.length) {
      const tenantsEmpty = !state.manual.tenants.some((t) => hasValue(t, ['name', 'moveIn', 'fixed', 'deposit', 'dividendClaim', 'claimDate', 'claimDeadlineMet', 'daehangDate']));
      if (!onlyEmpty || tenantsEmpty) state.manual.tenants = parsedTenants;
    }
  }

  function applyDocumentTextToSpec(text) {
    const trimmed = String(text || '').slice(0, 100000);
    if (!trimmed) return false;
    const api = window.__auctionSpecExtractor;
    try {
      if (api && typeof api.setRawText === 'function') return api.setRawText(trimmed, { render: true });
      if (!api) return false;
      const caseKey = window.__auctionCaseScope?.currentCaseKey?.() || '';
      const prefix = api.STORAGE_PREFIX || 'auction-note:v2:spec-extraction:';
      if (!caseKey) return false;
      const draft = { version: 1, rawText: trimmed, result: null, selected: {}, replace: {}, lastApply: null, savedAt: new Date().toISOString() };
      sessionStorage.setItem(`${prefix}${caseKey}`, JSON.stringify(draft));
      api.renderMount?.(true);
      return true;
    } catch (_) {
      return false;
    }
  }

  function resetManualForDocument() {
    state.manual = {
      malso: { date: '', type: '근저당권', holder: '', amount: '' },
      tenants: [{ name: '', moveIn: '', fixed: '', deposit: '', dividendClaim: '', claimDate: '', claimDeadlineMet: '', daehangDate: '' }],
      specials: [],
      specReview: { occupants: [], specialRights: [], takeoverNotes: [] },
      confirmations: { officialDocs: false, tenants: false, specials: false },
    };
  }

  // 문서에서 추출한 법원·사건번호·물건번호와 현재 물건의 식별 정보를 비교한다.
  // 일치(법원·사건번호·물건번호가 모두 있고 같음)일 때만 현재 물건에 자동 연결할 수 있다.
  // 물건번호가 문서에 누락됐거나 현재 물건과 다르면 자동 연결하지 않는다.
  function documentRelation(payload) {
    const parsedRaw = payload?.raw && typeof payload.raw === 'object' ? payload.raw : {};
    const meta = payload?.document && typeof payload.document === 'object' ? payload.document : {};
    const scope = window.__auctionItemScope;
    const docBasic = parsedRaw.basic || {};
    const docIdentity = scope?.fromSource?.({
      court: parsedRaw.court || docBasic['법원'] || meta.court || '',
      caseNo: parsedRaw.caseNo || docBasic['사건번호'] || meta.caseNo || '',
      itemNo: meta.itemNo || docBasic['물건번호'] || parsedRaw.selectedItemNo || parsedRaw.mokmulSer || parsedRaw.maemulSer || '',
    }) || { court: clean(parsedRaw.court || meta.court || ''), caseNo: clean(parsedRaw.caseNo || meta.caseNo || ''), itemNo: '', key: '' };
    const current = scope?.fromState?.(state) || { court: clean(state.raw?.court || ''), caseNo: clean(state.raw?.caseNo || ''), itemNo: clean(state.raw?.selectedItemNo || ''), key: '' };
    const hasDocIdentity = Boolean(docIdentity.court && docIdentity.caseNo);
    const hasCurrent = Boolean(current.court && current.caseNo);
    const currentIsSample = state.raw?.sample === true || Boolean(scope?.isSample?.(state.raw));
    const docItemNo = clean(docIdentity.itemNo).replace(/[^0-9]/g, '');
    const currentItemNo = clean(current.itemNo).replace(/[^0-9]/g, '');
    let relation = 'no_identity';
    if (hasDocIdentity && hasCurrent) {
      if (docIdentity.court !== current.court || docIdentity.caseNo !== current.caseNo) {
        relation = 'mismatch';
      } else if (!docItemNo || !currentItemNo) {
        relation = 'item_missing';
      } else if (docItemNo !== currentItemNo) {
        relation = 'item_mismatch';
      } else {
        relation = 'matched';
      }
    } else if (hasDocIdentity) {
      relation = 'no_current';
    }
    if (relation === 'matched' && currentIsSample) relation = 'current_is_sample';
    if (relation === 'item_missing' && currentIsSample) relation = 'current_is_sample';
    return { relation, docIdentity, current, currentIsSample, hasDocIdentity, hasCurrent, docItemNo, currentItemNo };
  }

  function documentApplyPolicy(relation, options = {}) {
    const manualItemConfirmed = relation.relation === 'item_missing'
      && options.itemConfirmed === true
      && !relation.docItemNo && Boolean(relation.currentItemNo);
    const applyToCurrent = (relation.relation === 'matched' || manualItemConfirmed)
      && options.relationConfirmed === true
      && options.forceSeparate !== true;
    return { manualItemConfirmed, applyToCurrent };
  }

  function applyDocumentResult(payload, options = {}) {
    const parsedRaw = payload?.raw && typeof payload.raw === 'object' ? payload.raw : null;
    if (!parsedRaw) return false;
    const extraction = payload.extraction && typeof payload.extraction === 'object' ? payload.extraction : {};
    const meta = payload.document && typeof payload.document === 'object' ? payload.document : {};
    const relation = documentRelation(payload);
    // 현재 물건에 반영하는 경우는 (1) 법원·사건번호·물건번호가 모두 일치하고 사용자가 명시적으로 반영을 선택했거나,
    // (2) 문서에 물건번호가 누락된 경우에 한해 사용자가 '물건번호 직접 확인' 체크를 한 경우뿐이다.
    // 물건번호 불일치·다른 사건·샘플이면 현재 물건의 금액·입력값·권리정보를 절대 재사용하지 않고 별도 문서 사건으로 분리한다.
    const { applyToCurrent } = documentApplyPolicy(relation, options);

    if (!applyToCurrent) {
      const stamp = new Date();
      const fallbackCaseNo = parsedRaw.caseNo || meta.caseNo || `문서-${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}-${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`;
      const fallbackCourt = parsedRaw.court || meta.court || '문서분석';
      const docItemNo = clean(parsedRaw.selectedItemNo || parsedRaw.basic?.['물건번호'] || meta.itemNo || '1').replace(/[^0-9]/g, '') || '1';
      state.raw = {
        ...parsedRaw,
        source: parsedRaw.source || extraction.source || 'document',
        status: 'ok',
        sample: false,
        documentSeparated: true,
        caseNo: fallbackCaseNo,
        court: fallbackCourt,
        selectedItemNo: docItemNo,
        itemCount: Number(parsedRaw.itemCount || 1),
        itemIdentity: { status: 'matched', expectedItemNo: docItemNo, selectedItemNo: docItemNo, itemCount: Number(parsedRaw.itemCount || 1), reasons: [] },
        fetchedAt: stamp.toISOString(),
        basic: {
          ...(parsedRaw.basic || {}),
          '사건번호': parsedRaw.basic?.['사건번호'] || fallbackCaseNo,
          '법원': parsedRaw.basic?.['법원'] || fallbackCourt,
          '물건번호': parsedRaw.basic?.['물건번호'] || docItemNo,
        },
      };
      state.status = 'success';
      state.error = '';
      state.elapsed = '';
      state.fetchFallback = null;
      state.fetchReasonCode = '';
      state.fetchBlocked = false;
      state.interestedExpanded = false;
      state.itemPickerOpen = false;
      state.report = null;
      state.reportAt = '';
      state.analyzeError = '';
      state.step2Visible = true;
      state.documentMeta = {
        ...meta,
        relation: relation.relation,
        documentIdentity: relation.docIdentity,
        extraction: { filename: extraction.filename || '', pages: extraction.pages ?? null, textLength: extraction.textLength || 0 },
      };
      resetManualForDocument();
      normalizeManual();
      prefillManualFromDocument(parsedRaw, { onlyEmpty: false });
      window.__auctionCaseScope?.adoptCurrentCase?.();
      renderResults({ keepScroll: true });
      if (extraction.text) applyDocumentTextToSpec(extraction.text);
      setTimeout(() => window.__auctionWorkflowShell?.moveTo?.('input'), 0);
      if (options.analyze !== false && canAnalyze()) {
        setTimeout(async () => {
          try { await runAnalyze(); } catch (_) {}
          if (state.report) window.__auctionWorkflowShell?.moveTo?.('risk');
        }, 60);
      }
      return true;
    }

    prefillManualFromDocument(parsedRaw, { onlyEmpty: true });
    state.documentMeta = { ...meta, relation: relation.relation, documentIdentity: relation.docIdentity, extraction: { filename: extraction.filename || '', pages: extraction.pages ?? null, textLength: extraction.textLength || 0 } };
    window.__auctionCaseScope?.adoptCurrentCase?.();
    state.step2Visible = true;
    state.analyzeError = '';
    renderResults({ keepScroll: true });
    if (extraction.text) applyDocumentTextToSpec(extraction.text);
    setTimeout(() => window.__auctionWorkflowShell?.moveTo?.('input'), 0);
    if (options.analyze !== false && canAnalyze()) {
      setTimeout(async () => {
        try { await runAnalyze(); } catch (_) {}
        if (state.report) window.__auctionWorkflowShell?.moveTo?.('risk');
      }, 60);
    }
    return true;
  }

  // 단위 테스트용 순수 정책 확인 훅(화면 동작에는 관여하지 않는다).
  if (typeof window !== 'undefined') {
    window.__auctionDocumentPolicyTest = {
      setCurrentRaw(raw) { state.raw = raw; },
      relation(payload) { return documentRelation(payload); },
      policy(relation, options) { return documentApplyPolicy(relation, options); },
    };
  }

  function boot() {
    injectStyles();
    ensureHeaderTabs();
    ensureHomePanels();
    bindGlobal();
    renderResults();
    window.__auctionV2 = { state, renderResults, openStep2, closeStep2, tabResultsRoot: ensureTabResultsSection, syncTabResultsVisibility, setSearchMode, applyDocumentResult, documentRelation, runAnalyze, fillSearchForm };
    window.__auctionV2.itemGuardState = itemGuardState;
    // 케이스가 바뀌면 탭 상단의 '현재 검토 중인 물건' 표시도 따라 갱신한다.
    setInterval(() => { if ((state.activeTab || 'search') !== 'search') ensureCurrentCaseBar(); }, 600);
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
