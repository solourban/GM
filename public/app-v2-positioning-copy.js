(() => {
  // 장식성 홍보 캡션은 넣지 않는다. 예전에 붙은 안내 문구가 있으면 제거만 한다.
  function alignCopy() {
    document.getElementById('v2PositioningNote')?.remove();
  }

  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('.brand, .v2-tab, [data-tab]')) return;
    window.setTimeout(alignCopy, 0);
  }, true);

  setInterval(alignCopy, 1200);
  alignCopy();
  window.__auctionPositioningCopy = { alignCopy };
})();
