// Runs on scalenet.info pages, but only acts when the page is displayed inside
// a frame (the pane on a TaxonWorks page). Moves the page so the first row of
// "Nomenclatural History" sits at the vertical offset requested by the
// TaxonWorks page, lining the two histories up, or so that its list of
// references is at the top. Also adds buttons that copy reference keys: one
// after each reference link, and one after each citation in the history,
// where the key is worked out from the links on the page (see citekeys.js).

(() => {
  if (window.top === window) return;

  const SPACER_ID = 'sn-align-spacer';

  function findHeading(pattern) {
    return Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, b, strong')).find((element) =>
      pattern.test(element.textContent.trim())
    );
  }

  function firstHistoryRow() {
    const heading = findHeading(/^nomenclatural history:?$/i);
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

  // The references are under "Associated References" on genus pages and
  // "Citations" on species pages.
  function jump() {
    spacer().style.height = '0';
    const heading = findHeading(/^(associated references|citations)\b/i);
    if (heading) heading.scrollIntoView({ block: 'start' });
  }

  // The last request is repeated once the page has finished loading, as
  // images arriving late move the sections down.
  let last = null;

  function apply(message) {
    if (message.type === 'align') align(message.target);
    else if (message.type === 'jump') jump();
    else return;
    last = message;
  }

  browser.runtime.onMessage.addListener(apply);
  browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'cite-result' && message.citations) showCitations(message.citations);
  });
  window.addEventListener('load', () => last && apply(last));

  // --- Copy buttons for reference keys ---------------------------------------

  const REFERENCE_LINK = 'a[href*="/references/"]';

  function keyOf(link) {
    const match = link.getAttribute('href').match(/\/references\/([^/?#]+)/);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch (error) {
      return match[1];
    }
  }

  function copy(text) {
    const fallback = () => {
      const box = document.createElement('textarea');
      box.value = text;
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.append(box);
      box.select();
      const done = document.execCommand('copy');
      box.remove();
      return done ? Promise.resolve() : Promise.reject(new Error('copy failed'));
    };
    return navigator.clipboard ? navigator.clipboard.writeText(text).catch(fallback) : fallback();
  }

  // label: text shown on the button, empty for the icon alone.
  // pages: pages cited with the key, if known; the TaxonWorks page puts them
  // on the clipboard once the key has been pasted there.
  // status: matched, ambiguous or guessed, as findKey in citekeys.js gives it.
  function copyButton(key, label, title, status, pages) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `sn-copy${status && status !== 'matched' ? ` sn-${status}` : ''}`;
    button.dataset.key = key;
    button.dataset.title =
      `${title}\nAlso shows its ScaleNet reference page below.` +
      (pages ? `\nAfter the key is pasted in TaxonWorks, the next paste gives the pages: ${pages}` : '');
    button.title = button.dataset.title;
    const text = `\u29C9${label ? ` ${label}` : ''}`;
    button.textContent = text;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      copy(key).then(
        () => (button.textContent = '\u2713 copied'),
        () => (button.textContent = 'copy failed')
      );
      setTimeout(() => (button.textContent = text), 1200);
      // The reference's ScaleNet page is shown under this one, for checking.
      browser.runtime.sendMessage({ type: 'show-reference', key, pages: pages || '' }).catch(() => {});
    });
    return button;
  }

  // Every reference link with the text between it and the next one, which
  // holds its pages.
  function pageReferences() {
    return Array.from(document.querySelectorAll(REFERENCE_LINK), (link) => {
      let text = '';
      for (let node = link.nextSibling; node; node = node.nextSibling) {
        if (node.nodeType === Node.ELEMENT_NODE && (node.matches(REFERENCE_LINK) || node.querySelector(REFERENCE_LINK))) break;
        if (!(node.nodeType === Node.ELEMENT_NODE && node.classList.contains('sn-copy'))) text += node.textContent;
      }
      return { key: keyOf(link), text };
    }).filter((reference) => reference.key);
  }

  function historyRows() {
    const heading = findHeading(/^nomenclatural history:?$/i);
    const rows = [];
    for (let node = heading && heading.nextElementSibling; node; node = node.nextElementSibling) {
      if (/^H[1-6]$/.test(node.tagName) || node.querySelector('h1, h2, h3, h4, h5, h6')) break;
      rows.push(...(node.matches('li') ? [node] : node.querySelectorAll('li')));
    }
    return rows;
  }

  // Puts the node at the given offset in the element's text.
  function insertAt(element, offset, node) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (offset <= seen + text.length) {
        const rest = text.splitText(offset - seen);
        rest.before(node);
        return;
      }
      seen += text.length;
    }
    element.append(node);
  }

  // Reference keys written out in the text, e.g. "discovered by
  // DanzigGa2012a: 786" or "Miller1975DR": letters run straight into a year,
  // with up to three letters after it. Surnames can be two letters ("Wu2007").
  const WRITTEN_KEY = /\b[A-Z][A-Za-z]+(?:1[6-9]|20)\d{2}[A-Za-z]{0,3}(?![A-Za-z0-9])/g;

  function addButtonsToWrittenKeys(row) {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.parentElement.closest(`.sn-copy, ${REFERENCE_LINK}`)) nodes.push(text);
    }
    for (const text of nodes) {
      // Last match first, so earlier offsets stay valid as the node is split.
      const matches = Array.from(text.nodeValue.matchAll(WRITTEN_KEY)).reverse();
      for (const match of matches) {
        const rest = text.splitText(match.index + match[0].length);
        // Pages follow the key as ": 786" or ", 83".
        const pages = cleanPages((rest.nodeValue.match(/^\s*[:,]\s*(\d[\d\s,\u2013-]*)/) || [])[1]);
        rest.before(copyButton(match[0], '', `Copy ${match[0]}`, 'matched', pages));
      }
    }
  }

  function addCopyButtons() {
    const style = document.createElement('style');
    style.textContent = `
      .sn-copy {
        margin: 0 4px; padding: 0 5px; border: 1px solid #9ab; border-radius: 4px;
        background: #eef4fb; color: #1f3f66; font: 12px system-ui, sans-serif;
        line-height: 1.5; cursor: pointer; vertical-align: baseline; white-space: nowrap;
      }
      .sn-copy:hover { background: #d6e6f8; }
      .sn-copy.sn-guessed { border-style: dashed; background: #fff6e0; color: #7a4a00; }
      .sn-copy.sn-ambiguous { border-style: dashed; border-color: #b46; background: #fbe8f0; color: #7a1f45; }
      .sn-copy.sn-missing { text-decoration: line-through; }
      html.sn-off .sn-copy { display: none; }
    `;
    document.head.append(style);

    const references = pageReferences();

    for (const row of historyRows()) {
      const name = row.querySelector('b, strong, i, em');
      const citation = parseCitation(row.textContent, name ? name.textContent : '');
      if (!citation) continue;
      const found = findKey(citation, references);
      const title = {
        matched: `Copy ${found.key} (matched to a reference linked on this page)`,
        ambiguous:
          `Copy ${found.key} (uncertain: ` +
          (found.candidates.length > 1
            ? `references on this page that may fit: ${found.candidates.join(', ')})`
            : 'the authors do not fully fit the key of the reference linked on this page)'),
        guessed: `Copy ${found.key} (worked out from the authors and year; no reference linked on this page fits)`
      }[found.status];
      const label = found.status === 'matched' ? found.key : `${found.key}?`;
      insertAt(row, citation.end, copyButton(found.key, label, title, found.status, citation.pages));
    }
    for (const row of historyRows()) addButtonsToWrittenKeys(row);

    for (const link of document.querySelectorAll(REFERENCE_LINK)) {
      const key = keyOf(link);
      if (key) link.after(copyButton(key, '', `Copy ${key}`, 'matched'));
    }
  }

  // The tooltip of each button gains the citation TaxonWorks holds for its
  // key. The TaxonWorks page looks the keys up and answers only for exact
  // matches (see sendCitations in content.js).
  function showCitations(citations) {
    for (const button of document.querySelectorAll('.sn-copy')) {
      const found = citations[button.dataset.key];
      if (!found) continue;
      const detail = found.text
        ? `TaxonWorks source with this key:\n${found.text}`
        : found.count
          ? `${found.count} TaxonWorks sources have this key; citation not shown.`
          : 'No TaxonWorks source has this key.';
      button.title = `${button.dataset.title}\n\n${detail}`;
      button.classList.toggle('sn-missing', !found.text);
    }
  }

  function requestCitations() {
    const keys = Array.from(new Set(Array.from(document.querySelectorAll('.sn-copy'), (button) => button.dataset.key)));
    if (keys.length) browser.runtime.sendMessage({ type: 'cite-request', keys }).catch(() => {});
  }

  // The buttons follow the extension's on/off switch.
  function showButtons(enabled) {
    document.documentElement.classList.toggle('sn-off', !enabled);
  }

  addCopyButtons();
  requestCitations();
  browser.storage.local.get({ enabled: true }).then(({ enabled }) => showButtons(enabled));
  browser.storage.onChanged.addListener((changes) => {
    if (changes.enabled) showButtons(changes.enabled.newValue);
  });

  browser.runtime.sendMessage({ type: 'align-request' }).catch(() => {});
})();
