// Runs on TaxonWorks pages (*.taxonworks.org and localhost:3000).
//
// - Finds the ScaleNet catalogue URL shown in the Identifiers section and
//   shows that page in a resizable pane beside the TaxonWorks page. The pane
//   is part of the TaxonWorks page, so find-in-page covers both.
// - Pairs the TaxonWorks History rows with ScaleNet's Nomenclatural History
//   in a compare panel at the bottom of the pane (see compare.js).
// - Applies the Browse nomenclature layout options (see taxonworks.css).

(() => {
  // Match patterns cannot be limited to a port, so check it here.
  if (location.hostname === 'localhost' && location.port !== '3000') return;

  const URL_PATTERN = /https?:\/\/(?:www\.)?scalenet\.info\/catalogue\/[^\s"'<>]+/;
  const RELATIONSHIP = 'taxon_name_relationship';

  // stack             - right-hand panels go under the navigation tree
  // right             - navigation tree and panels sit to the right of the history
  // collapsed         - navigation tree and panels are hidden
  // crumbs            - breadcrumbs shown (above the name when compact) instead of hidden
  // pane              - ScaleNet pane shown
  // paneRight         - ScaleNet pane on the right of the page instead of the left
  // paneWidth         - width of the pane in pixels
  // compare           - compare panel shown
  // compareHeight     - height of the compare panel in pixels
  // hideRelationships - leave taxon name relationship rows out of the comparison
  // align             - line the ScaleNet history up with the TaxonWorks history
  // compact           - Browse nomenclature buttons and search moved out of their bar
  const settings = {
    stack: true,
    right: true,
    collapsed: false,
    crumbs: false,
    pane: true,
    paneRight: false,
    paneWidth: 640,
    compare: false,
    compareHeight: 260,
    hideRelationships: true,
    align: true,
    compact: true
  };

  let shown = null; // ScaleNet URL currently displayed
  let taxonworksRows = [];
  let scalenetRows = null; // null while loading or when the page could not be read
  let scalenetError = null;
  let ui = null; // pane elements, built on first use
  let lastSeen;
  let lastTarget;
  let timer = null;
  let settingsLoaded = false;

  // --- Reading the TaxonWorks page -------------------------------------------

  function findScaleNetUrl() {
    const link = document.querySelector('a[href*="scalenet.info/catalogue/"]');
    if (link) return link.href;

    // Match within a single text node so text of neighbouring elements is not
    // appended to the URL.
    const nodes = document.evaluate(
      '//body//text()[contains(., "scalenet.info/catalogue/")]',
      document,
      null,
      XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
      null
    );
    for (let i = 0; i < nodes.snapshotLength; i++) {
      const match = nodes.snapshotItem(i).nodeValue.match(URL_PATTERN);
      if (match) return match[0];
    }
    return null;
  }

  // Each row as { name, rest, label, origin }: the name as marked up by
  // TaxonWorks, the text after it, any text before it (e.g. "protonym"), and
  // the kind of record the row comes from (e.g. "taxon_name_relationship").
  function findHistory() {
    const rows = document.querySelectorAll('#browse-nomenclature ul.taxonomic_history > li');
    const normalize = (text) => text.replace(/\s+/g, ' ').trim();

    return Array.from(rows, (row) => {
      const text = normalize(row.textContent);
      const nameElement = row.querySelector('.history__taxon_name a, .history__taxon_name');
      const name = nameElement ? normalize(nameElement.textContent) : '';
      const index = name ? text.indexOf(name) : -1;
      const origin = row.dataset.historyOrigin || '';
      if (index < 0) return { name: '', rest: text, label: '', origin };
      return {
        origin,
        name,
        rest: text.slice(index + name.length),
        label: text.slice(0, index).trim()
      };
    }).filter((row) => row.name || row.rest);
  }

  function report() {
    timer = null;
    ensureElements();

    const url = findScaleNetUrl();
    const history = findHistory();
    const signature = JSON.stringify({ url, history });
    if (signature === lastSeen) {
      sendAlign();
      return;
    }
    lastSeen = signature;

    taxonworksRows = history;
    // Keep the last ScaleNet page when the TaxonWorks page has no identifier.
    if (url && url !== shown) {
      shown = url;
      loadScaleNetHistory(url);
    }
    syncPane();
    render();
    sendAlign();
  }

  // Tells the ScaleNet frame (scalenet.js) how far below the top of the frame
  // its first history row should sit to line up with the TaxonWorks history.
  function sendAlign(force) {
    if (!ui) return;
    const list = document.querySelector('#browse-nomenclature ul.taxonomic_history');
    const target =
      settings.align && list
        ? Math.round(list.getBoundingClientRect().top + window.scrollY - ui.frame.getBoundingClientRect().top)
        : null;
    if (!force && target === lastTarget) return;
    lastTarget = target;
    browser.runtime.sendMessage({ type: 'align', target }).catch(() => {});
  }

  function schedule() {
    if (timer === null) timer = setTimeout(report, 300);
  }

  // --- Reading the ScaleNet page ---------------------------------------------

  // Rows of the "Nomenclatural History" section of a ScaleNet catalogue page.
  function extractHistory(doc) {
    const heading = Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6, b, strong')).find(
      (element) => /^nomenclatural history:?$/i.test(element.textContent.trim())
    );
    if (!heading) return null;

    const rows = [];
    for (let node = heading.nextElementSibling; node; node = node.nextElementSibling) {
      if (/^H[1-6]$/.test(node.tagName) || node.querySelector('h1, h2, h3, h4, h5, h6')) break;
      const items = node.matches('li') ? [node] : node.querySelectorAll('li');
      for (const item of items) rows.push(item.textContent.replace(/\s+/g, ' ').trim());
    }
    return rows.filter(Boolean);
  }

  function loadScaleNetHistory(url) {
    scalenetRows = null;
    scalenetError = null;

    browser.runtime
      .sendMessage({ type: 'fetch-scalenet', url })
      .then((response) => {
        if (url !== shown) return;
        if (!response || response.error) throw new Error((response && response.error) || 'No response');
        scalenetRows = extractHistory(new DOMParser().parseFromString(response.html, 'text/html'));
        if (!scalenetRows) scalenetError = 'No "Nomenclatural History" section found on the ScaleNet page';
        render();
      })
      .catch((error) => {
        if (url !== shown) return;
        scalenetError = error.message;
        render();
      });
  }

  // --- Pane --------------------------------------------------------------------

  const PANE_TEMPLATE = `
    <style>
      :host {
        --bar: #f4f4f4; --line: #bbb; --text: #222; --muted: #666; --link: #0a58ca;
        --sn: #e3f0ff; --tw: #fff3d6; --bad: #c62828; --warn: #b85c00; --mark: #ffd0d0;
      }
      @media (prefers-color-scheme: dark) {
        :host {
          --bar: #2b2b2b; --line: #666; --text: #e6e6e6; --muted: #aaa; --link: #8cb4ff;
          --sn: #1d3552; --tw: #4a3a12; --bad: #ff8a80; --warn: #ffb74d; --mark: #7a2b2b;
        }
      }
      #wrap {
        position: absolute; top: 0; bottom: 0; left: 0; right: 6px;
        display: flex; flex-direction: column;
        font: 13px system-ui, sans-serif; color: var(--text); background: var(--bar);
      }
      :host(.right) #wrap { left: 6px; right: 0; }
      #vsplit {
        position: absolute; top: 0; bottom: 0; right: 0; width: 6px;
        cursor: col-resize; background: var(--line);
      }
      :host(.right) #vsplit { right: auto; left: 0; }
      #hsplit { flex: 0 0 6px; cursor: row-resize; background: var(--line); }
      #vsplit:hover, #hsplit:hover { background: var(--link); }
      a { color: var(--link); }
      button { font: inherit; cursor: pointer; }
      #bar {
        display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center;
        padding: 4px 8px; border-bottom: 1px solid var(--line);
      }
      #current { flex: 1 1 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #frame { flex: 1; min-height: 0; border: 0; width: 100%; background: #fff; }
      #compare { flex: 0 0 auto; overflow-y: auto; padding: 6px 8px; font-size: 14px; line-height: 1.35; }
      #wrap:not(.with-compare) #compare, #wrap:not(.with-compare) #hsplit { display: none; }
      #summary { color: var(--muted); margin-bottom: 6px; }
      #relationships { float: right; margin-left: 10px; font-size: 12px; }
      .group { margin-bottom: 6px; border-left: 4px solid transparent; padding-left: 6px; }
      .group.sn-only, .group.tw-only { border-left-color: var(--bad); }
      .group.differs { border-left-color: var(--warn); }
      .head { font-weight: 600; }
      .flag { font-weight: 600; margin-left: 6px; }
      .sn-only .flag, .tw-only .flag { color: var(--bad); }
      .differs .flag { color: var(--warn); }
      .row { padding: 1px 4px; margin-top: 1px; border-radius: 3px; }
      .row.sn { background: var(--sn); }
      .row.tw { background: var(--tw); }
      .tag { display: inline-block; width: 24px; font-size: 10px; font-weight: 700; color: var(--muted); }
      .label { margin-left: 8px; font-size: 11px; color: var(--muted); }
      .name { font-style: italic; }
      mark { background: var(--mark); color: inherit; }
    </style>
    <div id="wrap">
      <div id="bar">
        <span id="current"></span>
        <button id="toggle-compare" type="button" title="Show ScaleNet and TaxonWorks history rows matched by citation">compare</button>
        <label title="Put the right-hand TaxonWorks panels under the navigation tree"><input type="checkbox" data-setting="stack"> stack panels</label>
        <label title="Put the TaxonWorks navigation tree and panels to the right of the history"><input type="checkbox" data-setting="right"> panels right</label>
        <label title="Show the TaxonWorks breadcrumbs (above the name when the header is compact)"><input type="checkbox" data-setting="crumbs"> breadcrumbs</label>
        <label title="Move the TaxonWorks buttons into the page header and the search box into the Navigate panel"><input type="checkbox" data-setting="compact"> compact header</label>
        <label title="Put this ScaleNet pane on the right of the page"><input type="checkbox" data-setting="paneRight"> pane right</label>
        <label title="Move the ScaleNet page so its first history row lines up with the TaxonWorks history"><input type="checkbox" data-setting="align"> align history</label>
        <a id="reload" href="#">reload</a>
        <a id="open" href="#" target="_blank" rel="noopener">open in tab</a>
        <button id="close" type="button" title="Hide this pane (the extension's toolbar button shows it again)">×</button>
      </div>
      <iframe id="frame"></iframe>
      <div id="hsplit" title="Drag to resize"></div>
      <div id="compare">
        <label id="relationships" title="Leave out TaxonWorks rows that come from taxon name relationships, which have no ScaleNet counterpart"><input type="checkbox" data-setting="hideRelationships"> hide relationships</label>
        <div id="summary"></div>
        <div id="groups"></div>
      </div>
    </div>
    <div id="vsplit" title="Drag to resize"></div>
  `;

  function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
  }

  // Calls onMove with each pointer position while the handle is dragged, then
  // saves the given setting.
  function makeDraggable(handle, key, onMove) {
    handle.addEventListener('pointerdown', (down) => {
      down.preventDefault();
      handle.setPointerCapture(down.pointerId);
      // Otherwise the ScaleNet frame swallows the pointer events.
      ui.frame.style.pointerEvents = 'none';

      const move = (event) => {
        onMove(event);
        applySizes();
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        ui.frame.style.pointerEvents = '';
        browser.storage.local.set({ [key]: settings[key] });
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }

  function buildPane() {
    const host = document.createElement('div');
    host.id = 'sn-pane';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = PANE_TEMPLATE; // static markup only

    const get = (id) => root.getElementById(id);
    ui = {
      host,
      wrap: get('wrap'),
      current: get('current'),
      frame: get('frame'),
      open: get('open'),
      compare: get('compare'),
      compareButton: get('toggle-compare'),
      summary: get('summary'),
      groups: get('groups'),
      boxes: Array.from(root.querySelectorAll('input[data-setting]'))
    };

    for (const box of ui.boxes) {
      box.addEventListener('change', () => browser.storage.local.set({ [box.dataset.setting]: box.checked }));
    }
    ui.compareButton.addEventListener('click', () => browser.storage.local.set({ compare: !settings.compare }));
    get('close').addEventListener('click', () => browser.storage.local.set({ pane: false }));
    get('reload').addEventListener('click', (event) => {
      event.preventDefault();
      if (!shown) return;
      ui.frame.src = shown;
      loadScaleNetHistory(shown);
      render();
    });

    makeDraggable(get('vsplit'), 'paneWidth', (event) => {
      settings.paneWidth = settings.paneRight ? window.innerWidth - event.clientX : event.clientX;
    });
    makeDraggable(get('hsplit'), 'compareHeight', (event) => {
      settings.compareHeight = window.innerHeight - event.clientY;
    });

    // Outside <body>, so it survives in-page navigation that replaces the body.
    document.documentElement.append(host);
  }

  function applySizes() {
    settings.paneWidth = clamp(settings.paneWidth, 240, Math.max(240, window.innerWidth - 300));
    settings.compareHeight = clamp(settings.compareHeight, 60, Math.max(60, window.innerHeight - 160));
    document.documentElement.style.setProperty('--sn-pane-width', `${settings.paneWidth}px`);
    if (ui) ui.compare.style.height = `${settings.compareHeight}px`;
  }

  function syncPane() {
    const visible = settings.pane && Boolean(shown);
    if (visible && !ui) buildPane();

    const classes = document.documentElement.classList;
    classes.toggle('sn-pane-left', visible && !settings.paneRight);
    classes.toggle('sn-pane-right', visible && settings.paneRight);
    applySizes();
    if (!ui) return;

    ui.host.classList.toggle('right', settings.paneRight);
    ui.wrap.classList.toggle('with-compare', settings.compare);
    for (const box of ui.boxes) box.checked = settings[box.dataset.setting];

    if (visible && ui.frame.dataset.url !== shown) {
      ui.frame.dataset.url = shown;
      ui.frame.src = shown;
      ui.open.href = shown;
      ui.current.textContent = decodeURIComponent(shown.replace(/^https?:\/\/[^/]+\/catalogue\//, ''));
      ui.current.title = shown;
    }
  }

  // --- Compare panel -----------------------------------------------------------

  const FLAGS = {
    'sn-only': 'missing in TaxonWorks',
    'tw-only': 'not in ScaleNet',
    differs: 'name differs'
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function renderRow(row, group) {
    const line = element('div', `row ${row.source}`);
    line.append(element('span', 'tag', row.source === 'sn' ? 'SN' : 'TW'));

    // In a group whose names differ, mark the words the other side lacks.
    const others = group.status === 'differs' ? group[row.source === 'sn' ? 'tw' : 'sn'] : null;
    const otherWords = others && new Set(others.flatMap((other) => other.name.split(' ')));
    const name = element('span', 'name');
    row.name.split(' ').forEach((word, index) => {
      if (index) name.append(' ');
      name.append(otherWords && !otherWords.has(word) ? element('mark', null, word) : word);
    });

    line.append(name, row.rest);
    if (row.label) line.append(element('span', 'label', row.label));
    return line;
  }

  function render() {
    if (!ui) return;
    ui.groups.replaceChildren();

    if (!scalenetRows) {
      ui.summary.textContent = scalenetError || 'Loading ScaleNet history…';
      ui.compareButton.textContent = scalenetError ? 'compare (!)' : 'compare';
      return;
    }

    const isRelationship = (row) => row.origin === RELATIONSHIP;
    const hidden = settings.hideRelationships ? taxonworksRows.filter(isRelationship).length : 0;
    const visibleRows = hidden ? taxonworksRows.filter((row) => !isRelationship(row)) : taxonworksRows;
    const result = compareHistories(scalenetRows, visibleRows);
    const { sn, tw, snOnly, twOnly, differs } = result.summary;
    const problems = snOnly + twOnly + differs;

    ui.summary.textContent =
      `${sn} ScaleNet / ${tw} TaxonWorks rows — ${snOnly} missing in TaxonWorks, ` +
      `${twOnly} not in ScaleNet, ${differs} name differs` +
      (hidden ? ` (${hidden} relationship rows hidden)` : '');
    ui.compareButton.textContent = problems ? `compare (${problems})` : 'compare (ok)';

    for (const group of result.groups) {
      const block = element('div', `group ${group.status}`);
      const citation = group.year ? `${group.year}${group.page ? `: ${group.page}` : ''}` : 'no year';
      const head = element('div', 'head', citation);
      if (FLAGS[group.status]) head.append(element('span', 'flag', FLAGS[group.status]));
      block.append(head);
      for (const row of [...group.tw, ...group.sn]) block.append(renderRow(row, group));
      ui.groups.append(block);
    }
  }

  // --- Browse nomenclature layout ----------------------------------------------

  function applySettings() {
    const classes = document.documentElement.classList;
    classes.add('sn-active');
    classes.toggle('sn-stack', settings.stack);
    classes.toggle('sn-right', settings.right);
    classes.toggle('sn-collapsed', settings.collapsed);
    classes.toggle('sn-crumbs', settings.crumbs);
    ensureElements();
    syncPane();
    render();
    sendAlign();
  }

  function makeButton(id, text, title, collapsed) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.className = 'sn-button';
    button.textContent = text;
    button.title = title;
    button.addEventListener('click', () => browser.storage.local.set({ collapsed }));
    return button;
  }

  // The breadcrumbs sit above the name when the header is compact (their bar
  // is hidden then) and in their original place otherwise. taxonworks.css
  // hides them unless the "breadcrumbs" option is on.
  function placeBreadcrumbs() {
    if (!settingsLoaded) return;

    let crumbs = document.getElementById('sn-crumb-list');
    if (!crumbs) {
      crumbs = document.querySelector('#browse-nomenclature .browse-nomenclature-navbar .breadcrumb_list');
      if (!crumbs) return;
      crumbs.id = 'sn-crumb-list';
      crumbs.parentElement.id = 'sn-crumbs-origin';
    }

    let wrapper = document.getElementById('sn-breadcrumbs');
    const name = document.getElementById('browse-nomenclature-taxon-name');
    if (!wrapper && name) {
      wrapper = document.createElement('div');
      wrapper.id = 'sn-breadcrumbs';
      name.before(wrapper);
    }

    const home = settings.compact ? wrapper : document.getElementById('sn-crumbs-origin');
    if (home && crumbs.parentElement !== home) home.append(crumbs);
  }

  // With the "compact header" option on, empties the bar above the history to
  // save vertical space: its OTU and annotation buttons go into the page
  // header and its search box into the Navigate panel, and taxonworks.css
  // hides the bar. With the option off, both are put back.
  function compactNavbar() {
    const navbar = document.querySelector('#browse-nomenclature .browse-nomenclature-navbar');
    if (!navbar || !settingsLoaded) return;

    // A newly rendered page brings a new set of buttons; drop the previous one.
    const fresh = navbar.querySelector('.right_float:not(#sn-actions)');
    if (fresh) {
      const stale = document.getElementById('sn-actions');
      if (stale) stale.remove();
      fresh.id = 'sn-actions';
    }

    const actions = document.getElementById('sn-actions');
    const search = document.getElementById('vue-browse-nomenclature-search');
    const bar = navbar.querySelector('.flex-separate');

    if (settings.compact) {
      const header = document.querySelector('#header_bar > .flex-col');
      const navLine = document.querySelector('#browse-nomenclature .nav-line');
      if (actions && header && actions.parentElement !== header) header.append(actions);
      if (search && navLine && search.previousElementSibling !== navLine) navLine.after(search);
    } else if (bar) {
      const left = bar.querySelector(':scope > .middle:not(#sn-actions)');
      if (actions && actions.parentElement !== bar) bar.append(actions);
      if (search && left && search.parentElement !== left) left.prepend(search);
    }

    const emptied =
      settings.compact && Boolean(actions) && !navbar.contains(actions) && !(search && navbar.contains(search));
    navbar.classList.toggle('sn-emptied', emptied);
  }

  // The page body is replaced on in-page navigation, so this is re-run from
  // the mutation observer.
  function ensureElements() {
    const options = document.querySelector('#browse-nomenclature .nav-line #navigate-options');
    if (options && !document.getElementById('sn-collapse')) {
      options.before(makeButton('sn-collapse', '–', 'Hide navigation and panels', true));
    }

    placeBreadcrumbs();

    compactNavbar();

    const actions = document.getElementById('sn-actions');
    if (actions && !document.getElementById('sn-expand')) {
      actions.append(makeButton('sn-expand', '☰ Navigate', 'Show navigation and panels', false));
    }
  }

  // --- Start -------------------------------------------------------------------

  browser.storage.local.get(Object.keys(settings)).then((stored) => {
    Object.assign(settings, stored);
    settingsLoaded = true;
    applySettings();
  });

  browser.storage.onChanged.addListener((changes) => {
    for (const key of Object.keys(settings)) {
      if (changes[key]) settings[key] = changes[key].newValue;
    }
    applySettings();
  });

  window.addEventListener('resize', () => {
    applySizes();
    sendAlign();
  });

  // The ScaleNet frame asks for its offset once it has loaded.
  browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'align-request') sendAlign(true);
  });

  // The pane's own changes happen inside its shadow tree and are not observed.
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true
  });

  report();
})();
