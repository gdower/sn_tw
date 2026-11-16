// Runs on scalenet.info pages, but only acts when the page is displayed inside
// a frame (the pane on a TaxonWorks page). Moves the page so the first row of
// "Nomenclatural History" sits at the vertical offset requested by the
// TaxonWorks page, lining the two histories up.

(() => {
  if (window.top === window) return;

  const SPACER_ID = 'sn-align-spacer';

  function firstHistoryRow() {
    const heading = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, b, strong')).find(
      (element) => /^nomenclatural history:?$/i.test(element.textContent.trim())
    );
    for (let node = heading && heading.nextElementSibling; node; node = node.nextElementSibling) {
      if (/^H[1-6]$/.test(node.tagName)) break;
      const row = node.matches('li') ? node : node.querySelector('li');
      if (row) return row;
    }
    return heading || null;
  }

  function spacer() {
    let node = document.getElementById(SPACER_ID);
    if (!node) {
      node = document.createElement('div');
      node.id = SPACER_ID;
      document.body.prepend(node);
    }
    return node;
  }

  // target: wanted distance in pixels from the top of the frame to the first
  // history row, or null to leave the page as it is.
  function align(target) {
    const pad = spacer();
    pad.style.height = '0';
    if (target === null || target === undefined) return;

    const row = firstHistoryRow();
    if (!row) return;

    const top = row.getBoundingClientRect().top + window.scrollY;
    if (target > top) {
      pad.style.height = `${target - top}px`;
      window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, top - target);
    }
  }

  browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'align') align(message.target);
  });

  browser.runtime.sendMessage({ type: 'align-request' }).catch(() => {});
})();
