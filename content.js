// Runs on TaxonWorks pages (*.taxonworks.org and localhost:3000).
//
// - Finds the ScaleNet catalogue URL shown in the Identifiers section and
//   shows that page in a resizable pane beside the TaxonWorks page. The pane
//   is part of the TaxonWorks page, so find-in-page covers both.
// - Pairs the TaxonWorks History rows with ScaleNet's Nomenclatural History
//   in a compare panel at the bottom of the pane (see compare.js).
// - Applies the Browse nomenclature layout options (see taxonworks.css).
//
// The toolbar button switches all of this on and off ("enabled" setting).

(() => {
  // Match patterns cannot be limited to a port, so check it here.
  if (location.hostname === 'localhost' && location.port !== '3000') return;

  // Spaces are allowed: some identifiers hold the name unencoded.
  const URL_PATTERN = /https?:\/\/(?:www\.)?scalenet\.info\/catalogue\/[^"'<>\n]+/;
  const RELATIONSHIP = 'taxon_name_relationship';

  // Pages the pane is shown on. Only Browse nomenclature displays the ScaleNet
  // identifier; for the others it is looked up or remembered (see below).
  const SOURCES_PATH = '/tasks/sources/filter';
  const PANE_PATHS = [
    '/tasks/nomenclature/browse',
    '/tasks/nomenclature/new_taxon_name',
    '/tasks/otus/browse',
    '/tasks/shared/related_data',
    SOURCES_PATH
  ];
  const STORE_KEY = 'sn-side-by-side';

  // enabled           - extension switched on (toolbar button)
  // stack             - right-hand panels go under the navigation tree
  // right             - navigation tree and panels sit to the right of the history
  // collapsed         - navigation tree and panels are hidden
  // crumbs            - breadcrumbs shown (above the name when compact) instead of hidden
  // paneRight         - ScaleNet pane on the right of the page instead of the left
  // paneWidth         - width of the pane in pixels
  // compare           - compare panel for names shown
  // compareSources    - compare panel for sources shown (on the source list)
  // compareTaxa       - compare panel for the species of a genus shown
  // sourceDiffs       - only differences listed in the sources and taxa panels
  // compareHeight     - height of the compare panel in pixels
  // hideRelationships - leave taxon name relationship rows out of the comparison
  // align             - line the ScaleNet history up with the TaxonWorks history
  // compact           - Browse nomenclature buttons and search moved out of their bar
  // rows              - less vertical space between TaxonWorks history rows
  // notes             - notes on the names in the history shown under their rows
  const settings = {
    enabled: true,
    stack: true,
    right: true,
    collapsed: false,
    crumbs: false,
    paneRight: false,
    paneWidth: 640,
    compare: false,
    compareSources: false,
    compareTaxa: false,
    sourceDiffs: true,
    compareHeight: 260,
    hideRelationships: true,
    align: true,
    compact: true,
    rows: true,
    notes: true
  };

  let shown = null; // ScaleNet URL currently displayed
  let guessed = false; // that URL was built from a name, not read from an identifier
  let browseLookup = null; // taxon name on Browse nomenclature last looked up for a ScaleNet page
  let otuIds = []; // OTUs of the name the ScaleNet page belongs to
  let nameId = null; // that taxon name
  let lookupKey = null; // page the record was last looked up for
  let taxonworksRows = [];
  let scalenetRows = null; // null while loading or when the page could not be read
  let scalenetError = null;
  let scalenetRefs = null; // ScaleNet's reference list, null when not read
  let sourceRows = []; // sources listed on the TaxonWorks source filter
  let sourcesPending = false; // some of their ScaleNet keys still requested
  let sourcesSeen = '';
  let pendingPages = null; // { key, pages } of the key last copied in the ScaleNet frame
  let referenceKey = null; // ScaleNet reference shown in the bottom panel
  let scalenetSpecies = null; // species ScaleNet lists for a genus, else null
  let taxa = null; // species-group names TaxonWorks has under the genus
  let taxaKey = null; // genus they were last requested for
  let otuCitations = null; // source id -> [{ topics, pages }] cited for the OTUs
  let citationsKey = null; // OTUs the citations were last requested for
  let ui = null; // pane elements, built on first use
  let lastSeen;
  let lastTarget;
  let timer = null;
  let settingsLoaded = false;
  let notesKey = null; // history objects the notes were last requested for
  let notes = [];

  // --- Reading the TaxonWorks page -------------------------------------------

  function findScaleNetUrl() {
    const link = document.querySelector('a[href*="scalenet.info/catalogue/"]');
    if (link) return cleanScaleNetUrl(link.href);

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
      if (match) return cleanScaleNetUrl(match[0]);
    }
    return null;
  }

  // Some imported URLs include a subgenus, e.g. "Aus (Bus) cus", which
  // ScaleNet cannot resolve; its pages are under the name without it.
  function cleanScaleNetUrl(url) {
    const match = url.trim().match(/^(https?:\/\/[^/]+\/catalogue\/)([^?#]*)/);
    if (!match) return url;

    let name;
    try {
      name = decodeURIComponent(match[2]);
    } catch (error) {
      return url;
    }
    name = name
      .replace(/\/+$/, '')
      .replace(/\s+\([^)]*\)\s+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return match[1] + encodeURIComponent(name);
  }

  // Each row as { name, rest, label, origin }: the name as marked up by
  // TaxonWorks, the text after it, any text before it (e.g. "protonym"), and
  // the kind of record the row comes from (e.g. "taxon_name_relationship").
  function findHistory() {
    const rows = document.querySelectorAll('#browse-nomenclature ul.taxonomic_history > li:not(.sn-note)');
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

  // OTUs linked to the name, listed in the Summary panel.
  function findOtuIds() {
    const links = document.querySelectorAll('#browse-nomenclature #summary-panel a[href*="/otus/"]');
    const ids = Array.from(links, (link) => (link.getAttribute('href').match(/\/otus\/(\d+)\/?$/) || [])[1]);
    return Array.from(new Set(ids.filter(Boolean)));
  }

  // The ScaleNet page and OTUs are kept for the tab, so the pane can follow to
  // pages that do not display them.
  function remember() {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify({ url: shown, guessed, otuIds, nameId }));
    } catch (error) {
      // Storage unavailable; the pane then only shows on Browse nomenclature.
    }
  }

  function recall() {
    try {
      const stored = JSON.parse(sessionStorage.getItem(STORE_KEY)) || {};
      if (typeof stored.url === 'string' && URL_PATTERN.test(stored.url)) show(stored.url, stored.guessed === true);
      if (Array.isArray(stored.otuIds)) otuIds = stored.otuIds.filter((id) => /^\d+$/.test(id));
      if (/^\d+$/.test(stored.nameId || '')) nameId = stored.nameId;
    } catch (error) {
      // Nothing remembered.
    }
  }

  // guess: the URL was built from a name and may not be the right page.
  function show(url, guess = false) {
    if (!url) return;
    guessed = guess;
    if (url === shown) return;
    shown = url;
    loadScaleNetHistory(url);
  }

  // Requested as the page, so the TaxonWorks session applies.
  function getJson(path) {
    const pageFetch =
      typeof content !== 'undefined' && content.fetch ? content.fetch.bind(content) : fetch.bind(window);
    return pageFetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(
      (response) => (response.ok ? response.json() : Promise.reject(new Error(`TaxonWorks returned ${response.status}`)))
    );
  }

  // The OTU or taxon name a page other than Browse nomenclature is about,
  // from its address.
  function pageRecord() {
    const params = new URLSearchParams(location.search);
    if (/^\d+$/.test(params.get('otu_id') || '')) return { type: 'Otu', id: params.get('otu_id') };
    if (/^\d+$/.test(params.get('taxon_name_id') || '')) return { type: 'TaxonName', id: params.get('taxon_name_id') };
    const match = (params.get('object_global_id') || '').match(/\/(Otu|TaxonName|Protonym|Combination|Hybrid)\/(\d+)$/);
    if (!match) return null;
    return { type: match[1] === 'Otu' ? 'Otu' : 'TaxonName', id: match[2] };
  }

  // The ScaleNet URL among a record's identifiers, or null.
  function scaleNetUrlIn(identifiers) {
    for (const identifier of Array.isArray(identifiers) ? identifiers : []) {
      // Each field on its own: the pattern allows spaces, so joined fields
      // would be read as one address.
      const match = [identifier.identifier, identifier.cached]
        .map((value) => (value || '').match(URL_PATTERN))
        .find(Boolean);
      if (match) return cleanScaleNetUrl(match[0]);
    }
    return null;
  }

  function nameIdentifiers(id) {
    return getJson(`/identifiers.json?identifier_object_type[]=TaxonName&identifier_object_id[]=${id}`);
  }

  // On Browse nomenclature, for a name without a ScaleNet URL identifier
  // (often an invalid name): the ScaleNet page of its valid name or, failing
  // that, the page under the name itself, marked as guessed. ScaleNet finds
  // pages by name, so the guess is not made for a name TaxonWorks has under
  // more than one valid name (homonyms), where it could open the other's page.
  function lookUpBrowsed(id) {
    if (!id || id === browseLookup) return;
    browseLookup = id;

    getJson(`/taxon_names/${id}.json`)
      .then((name) => {
        if (browseLookup !== id) return null;
        const validId = name.cached_valid_taxon_name_id ? String(name.cached_valid_taxon_name_id) : null;
        const valid = validId && validId !== String(id) ? nameIdentifiers(validId).then(scaleNetUrlIn) : Promise.resolve(null);
        return valid.then((url) => {
          if (url) return { url, guess: false };
          const spelling = (name.cached || '').replace(/\s*\[[^\]]*\]/g, '').trim();
          if (!spelling) return null;
          const query = new URLSearchParams({ per: '50' });
          query.append('cached[]', name.cached);
          return getJson(`/taxon_names.json?${query}`).then((list) => {
            const validIds = new Set([validId]);
            for (const other of Array.isArray(list) ? list : []) validIds.add(String(other.cached_valid_taxon_name_id));
            if (validIds.size > 1) return null;
            return { url: cleanScaleNetUrl(`https://scalenet.info/catalogue/${encodeURIComponent(spelling)}`), guess: true };
          });
        });
      })
      .then((found) => {
        if (browseLookup !== id || !found) return;
        show(found.url, found.guess);
        remember();
        syncPane();
        render();
        sendPosition();
      })
      .catch(() => {
        if (browseLookup === id) browseLookup = null;
      });
  }

  // On Browse OTU and Related data, finds the ScaleNet identifier of the
  // record's taxon name. Pages about anything else keep what was last shown.
  function lookUpRecord() {
    if (!settings.enabled || !settingsLoaded) return;
    const key = location.pathname + location.search;
    if (key === lookupKey) return;
    lookupKey = key;

    const record = pageRecord();
    if (!record) return;

    const otus =
      record.type === 'Otu'
        ? getJson(`/otus/${record.id}.json`).then((otu) => ({ ids: [record.id], nameId: otu.taxon_name_id }))
        : getJson(`/otus.json?taxon_name_id[]=${record.id}`).then((list) => ({
            ids: Array.isArray(list) ? list.map((otu) => String(otu.id)) : [],
            nameId: record.id
          }));

    otus
      .then(({ ids, nameId: found }) => {
        if (key !== lookupKey || !found) return null;
        otuIds = ids;
        nameId = String(found);
        return getJson(`/identifiers.json?identifier_object_type[]=TaxonName&identifier_object_id[]=${found}`);
      })
      .then((identifiers) => {
        if (key !== lookupKey || !Array.isArray(identifiers)) return;
        const url = scaleNetUrlIn(identifiers);
        if (url) show(url);
        remember();
        syncPane();
        render();
        sendPosition();
      })
      .catch(() => {});
  }

  function report() {
    timer = null;
    ensureElements();
    loadNotes();
    loadCitnos();
    loadCitnoBadge();

    const browsing = Boolean(document.getElementById('browse-nomenclature'));
    const url = browsing ? findScaleNetUrl() : null;
    const otus = browsing ? findOtuIds() : otuIds;
    const history = findHistory();
    if (!browsing) lookUpRecord();

    const signature = JSON.stringify({ url, otus, history, page: location.pathname + location.search });
    if (signature === lastSeen) {
      sendPosition();
      return;
    }
    lastSeen = signature;

    taxonworksRows = history;
    if (browsing) {
      const browsedId = document.getElementById('browse-nomenclature').dataset.taxonId || null;
      // Without an identifier, the last ScaleNet page stays until another is found.
      if (url) {
        browseLookup = null;
        show(url);
      } else {
        lookUpBrowsed(browsedId);
      }
      otuIds = otus;
      nameId = browsedId;
      lookupKey = null;
      remember();
    }
    syncPane();
    render();
    sendPosition();
  }

  // Tells the ScaleNet frame (scalenet.js) where to scroll: on the source
  // list, to its references; elsewhere, so that its first history row sits as
  // far below the top of the frame as the TaxonWorks history does.
  function sendPosition(force) {
    if (!ui) return;
    let message;
    if (location.pathname.startsWith(SOURCES_PATH)) {
      message = { type: 'jump' };
    } else {
      const list = document.querySelector('#browse-nomenclature ul.taxonomic_history');
      const target =
        settings.align && list
          ? Math.round(list.getBoundingClientRect().top + window.scrollY - ui.frame.getBoundingClientRect().top)
          : null;
      message = { type: 'align', target };
    }
    const key = JSON.stringify(message);
    if (!force && key === lastTarget) return;
    lastTarget = key;
    browser.runtime.sendMessage(message).catch(() => {});
  }

  function schedule() {
    if (timer === null) timer = setTimeout(report, 300);
  }

  // --- Notes in the TaxonWorks history -----------------------------------------

  // Each history row names the record it comes from (a taxon name or a taxon
  // name relationship). The page itself only lists notes for the name being
  // browsed, so the notes of every record in the history are requested from
  // TaxonWorks and shown under the first row of the record they belong to.

  function historyRows() {
    return Array.from(
      document.querySelectorAll('#browse-nomenclature ul.taxonomic_history > li[data-history-object-id]')
    );
  }

  function noteType(row) {
    return row.dataset.historyOrigin === RELATIONSHIP ? 'TaxonNameRelationship' : 'TaxonName';
  }

  function placeNotes() {
    const seen = new Set();
    for (const row of historyRows()) {
      const type = noteType(row);
      const id = row.dataset.historyObjectId;
      if (seen.has(`${type}:${id}`)) continue;
      seen.add(`${type}:${id}`);

      let anchor = row;
      for (const note of notes) {
        if (note.note_object_type !== type || String(note.note_object_id) !== id) continue;
        let item = document.getElementById(`sn-note-${note.id}`);
        if (!item) {
          item = document.createElement('li');
          item.id = `sn-note-${note.id}`;
          item.className = 'sn-note';
          const label = document.createElement('span');
          label.className = 'sn-note-label';
          label.textContent = 'Notes:';
          item.append(label, ` ${note.text}`);
          anchor.after(item);
        }
        anchor = item;
      }
    }
  }

  function loadNotes() {
    if (!settings.enabled || !settings.notes || !settingsLoaded) return;

    const rows = historyRows();
    const ids = Array.from(new Set(rows.map((row) => row.dataset.historyObjectId))).sort();
    const key = ids.join(',');
    if (key === notesKey) {
      placeNotes();
      return;
    }
    notesKey = key;
    notes = [];
    if (!ids.length) return;

    const query = new URLSearchParams({ per: '500' });
    for (const type of ['TaxonName', 'TaxonNameRelationship']) query.append('note_object_type[]', type);
    for (const id of ids) query.append('note_object_id[]', id);

    getJson(`/notes.json?${query}`)
      .then((list) => {
        if (key !== notesKey) return;
        notes = Array.isArray(list) ? list : [];
        placeNotes();
      })
      .catch(() => {});
  }

  // --- ScaleNet reference numbers in the source list -----------------------------

  // The source filter's table does not show identifiers. The ScaleNet "citno"
  // identifier of each listed source is requested from TaxonWorks and added
  // before its citation.

  const citnos = new Map(); // source id -> citnos, or null while requested

  function placeCitnos(cells) {
    for (const cell of cells) {
      const values = citnos.get(cell.getAttribute('value'));
      const text = values && values.length ? values.join(', ') : '';
      const row = cell.parentElement;
      const target = row.querySelector('td[name="cached"]') || cell;
      let tag = row.querySelector('.sn-citno');
      if (!text) {
        if (tag) tag.remove();
        continue;
      }
      if (!tag || tag.parentElement !== target) {
        if (tag) tag.remove();
        tag = document.createElement('span');
        tag.className = 'sn-citno';
        target.prepend(tag);
      }
      if (tag.textContent !== text) tag.textContent = text;
    }
  }

  // Sorts a source list opened for an OTU by citation, once per page, by
  // pressing the "Cached" column's sort button when the rows have arrived.
  // The filter rewrites the address after loading, so "once" is per visit.
  let sourcesSorted = false;
  const SORT_BUTTON = 'button[aria-label="Sort alphabetically"], button[title="Sort alphabetically"]';

  function sortSources() {
    if (sourcesSorted || !location.search.includes('otu_query')) return;

    const column = document.querySelector('th[data-th-column="cached"]');
    const table = column && column.closest('table');
    if (!table) return;
    const button = Array.from(table.querySelectorAll('thead tr'))
      .map((row) => row.cells[column.cellIndex])
      .map((cell) => cell && cell.querySelector(SORT_BUTTON))
      .find(Boolean);
    if (!button) return;

    sourcesSorted = true;
    button.click();
  }

  // The listed sources and their ScaleNet keys, for the compare panel.
  function collectSources(cells) {
    const rows = cells.map((cell) => {
      const cached = cell.parentElement.querySelector('td[name="cached"]');
      const copy = cached ? cached.cloneNode(true) : null;
      if (copy) copy.querySelectorAll('.sn-citno').forEach((tag) => tag.remove());
      return {
        keys: citnos.get(cell.getAttribute('value')) || [],
        citations: otuCitations ? otuCitations.get(cell.getAttribute('value')) || [] : undefined,
        text: copy ? copy.textContent.replace(/\s+/g, ' ').trim() : `Source ${cell.getAttribute('value')}`
      };
    });
    const pending = cells.some((cell) => !citnos.get(cell.getAttribute('value')));
    const signature = JSON.stringify([rows, pending]);
    if (signature === sourcesSeen) return;
    sourcesSeen = signature;
    sourceRows = rows;
    sourcesPending = pending;
    render();
  }

  // The OTUs' citations with their topics and pages, by source. The source
  // list shows only the sources, so these are requested from TaxonWorks.
  function loadCitations() {
    const ids = new URLSearchParams(location.search).getAll('otu_query[otu_id][]').filter((id) => /^\d+$/.test(id));
    const key = ids.join(',');
    if (key === citationsKey) return;
    citationsKey = key;
    otuCitations = null;
    if (!ids.length) return;

    const found = new Map();
    const per = 1000;
    const page = (number) => {
      const query = new URLSearchParams({ citation_object_type: 'Otu', per: String(per), page: String(number) });
      for (const id of ids) query.append('citation_object_id[]', id);
      query.append('extend[]', 'citation_topics');
      return getJson(`/citations.json?${query}`).then((list) => {
        if (key !== citationsKey || !Array.isArray(list)) return null;
        for (const citation of list) {
          const source = String(citation.source_id);
          if (!found.has(source)) found.set(source, []);
          found.get(source).push({
            pages: citation.pages || '',
            topics: (citation.citation_topics || []).map((item) => (item.topic && item.topic.name) || '').filter(Boolean)
          });
        }
        return list.length === per && number < 20 ? page(number + 1) : found;
      });
    };
    page(1)
      .then((result) => {
        if (!result || key !== citationsKey) return;
        otuCitations = result;
        schedule();
      })
      .catch(() => {});
  }

  function loadCitnos() {
    if (!location.pathname.startsWith(SOURCES_PATH)) sourcesSorted = false;
    if (!settings.enabled || !settingsLoaded || !location.pathname.startsWith(SOURCES_PATH)) return;

    const cells = Array.from(document.querySelectorAll('tbody td[name="id"][value]')).filter((cell) =>
      /^\d+$/.test(cell.getAttribute('value'))
    );
    if (cells.length) sortSources();
    placeCitnos(cells);
    loadCitations();
    collectSources(cells);

    const wanted = Array.from(new Set(cells.map((cell) => cell.getAttribute('value')))).filter(
      (id) => !citnos.has(id)
    );
    for (let start = 0; start < wanted.length; start += 100) {
      const ids = wanted.slice(start, start + 100);
      const query = new URLSearchParams({ per: '1000' });
      query.append('identifier_object_type[]', 'Source');
      for (const id of ids) {
        citnos.set(id, null);
        query.append('identifier_object_id[]', id);
      }
      getJson(`/identifiers.json?${query}`)
        .then((list) => {
          for (const id of ids) citnos.set(id, []);
          for (const identifier of Array.isArray(list) ? list : []) {
            if (!/citno/i.test(identifier.cached || '')) continue;
            const found = citnos.get(String(identifier.identifier_object_id));
            if (found) found.push(identifier.identifier);
          }
          loadCitnos();
        })
        .catch(() => {
          for (const id of ids) citnos.delete(id);
        });
    }
  }

  // --- Citno badge on the new source task --------------------------------------

  // Every source is meant to have a ScaleNet "citno" identifier, added in the
  // radial annotator. Beside the annotator of a saved source, a badge shows
  // the source's citno (green) or, when it has none, the key the usual pattern
  // gives with the next free letter (red). Clicking the badge copies the key.

  const NEW_SOURCE_PATH = '/tasks/sources/new_source';
  let citnoBadge = null; // { signature, status, key, title }; status: loading, set, free, none
  let annotatorOpen = false;

  // Letters after the year in ScaleNet's order: none, a to z, then aa, bb, cc.
  // Other endings are not counted.
  function suffixRank(suffix) {
    if (!suffix) return 0;
    if (/^[a-z]$/.test(suffix)) return suffix.charCodeAt(0) - 96;
    if (/^([a-z])\1$/.test(suffix)) return 26 + suffix.charCodeAt(0) - 96;
    return -1;
  }

  function suffixOfRank(rank) {
    if (rank === 0) return '';
    if (rank <= 26) return String.fromCharCode(96 + rank);
    if (rank <= 52) return String.fromCharCode(70 + rank).repeat(2);
    return null;
  }

  function isCitno(identifier) {
    return /citno/i.test(identifier.cached || '');
  }

  // Surnames in byline order. The first author's prefix ("van") is left out
  // and the others keep it, as in most ScaleNet keys (see keyPrefix).
  function sourceAuthors(source) {
    const roles = (source.author_roles || []).slice().sort((a, b) => a.position - b.position);
    if (roles.length) {
      return roles.map((role, index) => {
        const person = role.person || {};
        return index === 0 || !person.prefix ? person.last_name || '' : `${person.prefix} ${person.last_name || ''}`;
      });
    }
    return (source.author || '').split(/\s+and\s+/).map((author) => author.split(',')[0].trim()).filter(Boolean);
  }

  function badgeAnchor() {
    const button = document.querySelector('.horizontal-right-content button[aria-label="Radial annotator"]');
    return button && button.closest('.horizontal-right-content > *');
  }

  function placeCitnoBadge() {
    const anchor = citnoBadge && citnoBadge.status !== 'loading' ? badgeAnchor() : null;
    let tag = document.querySelector('.sn-citno-badge');
    if (!anchor) {
      if (tag) tag.remove();
      return;
    }
    if (!tag) {
      tag = document.createElement('button');
      tag.type = 'button';
      tag.addEventListener('click', (event) => {
        event.preventDefault();
        const key = tag.dataset.key;
        if (!key) return;
        navigator.clipboard.writeText(key).then(
          () => showToast(`Copied ${key}`),
          () => showToast('Copy failed')
        );
      });
    }
    if (tag.nextElementSibling !== anchor) anchor.before(tag);
    const { status, key, title } = citnoBadge;
    const className = `sn-citno-badge sn-citno-${status}`;
    const text = status === 'none' ? 'no citno' : status === 'free' ? `${key}?` : key;
    if (tag.className !== className) tag.className = className;
    if (tag.textContent !== text) tag.textContent = text;
    if (tag.title !== title) tag.title = title;
    tag.dataset.key = key || '';
  }

  function loadCitnoBadge() {
    const params = new URLSearchParams(location.search);
    const id = params.get('source_id');
    const onPage = settings.enabled && settingsLoaded && location.pathname.startsWith(NEW_SOURCE_PATH) && /^\d+$/.test(id || '');

    // Closing the radial annotator may have added or removed a citno.
    const open = Boolean(document.querySelector('.radial-annotator'));
    const closed = annotatorOpen && !open;
    annotatorOpen = open;

    if (!onPage) {
      citnoBadge = null;
      placeCitnoBadge();
      return;
    }
    // The title in the bar changes when the source is saved.
    const anchor = badgeAnchor();
    const bar = anchor && anchor.closest('.horizontal-right-content');
    const titleText = bar && bar.previousElementSibling ? bar.previousElementSibling.textContent : '';
    const signature = `${id}\n${titleText}`;
    if (citnoBadge && citnoBadge.signature === signature && !closed) {
      placeCitnoBadge();
      return;
    }

    citnoBadge = { signature, status: 'loading' };
    const current = citnoBadge;
    const settle = (status, key, title) => {
      if (citnoBadge !== current) return;
      citnoBadge = { signature, status, key, title };
      placeCitnoBadge();
    };

    const own = new URLSearchParams({ per: '100' });
    own.append('identifier_object_type[]', 'Source');
    own.append('identifier_object_id[]', id);
    Promise.all([getJson(`/sources/${id}.json?extend[]=roles`), getJson(`/identifiers.json?${own}`)])
      .then(([source, identifiers]) => {
        const set = (Array.isArray(identifiers) ? identifiers : []).filter(isCitno).map((identifier) => identifier.identifier);
        if (set.length) {
          settle('set', set[0], `citno: ${set.join(', ')}\nClick to copy.`);
          return null;
        }
        const authors = sourceAuthors(source);
        const year = String(source.year || '');
        if (!authors.length || !lettersOf(authors[0]) || /^anonymous$/i.test(authors[0]) || !/^\d{4}$/.test(year)) {
          settle('none', '', 'No citno yet, and no key can be suggested without authors and a year.');
          return null;
        }
        const base = keyPrefix(authors) + year;
        const query = new URLSearchParams({ query_string: base, per: '500' });
        query.append('identifier_object_type[]', 'Source');
        return getJson(`/identifiers.json?${query}`).then((list) => {
          const taken = [];
          for (const identifier of Array.isArray(list) ? list : []) {
            const value = identifier.identifier || '';
            if (!isCitno(identifier) || value.slice(0, base.length).toLowerCase() !== base.toLowerCase()) continue;
            const rank = suffixRank(value.slice(base.length));
            if (rank >= 0) taken.push({ value, rank });
          }
          taken.sort((a, b) => a.rank - b.rank);
          const next = suffixOfRank(taken.length ? taken[taken.length - 1].rank + 1 : 0);
          if (next === null) {
            settle('none', '', `No citno yet, and every letter after ${base} is taken.`);
            return;
          }
          const key = base + next;
          settle(
            'free',
            key,
            `No citno yet. Suggested: ${key}, from the authors and year with the next free letter` +
              (taken.length ? ` (taken: ${taken.map((item) => item.value).join(', ')})` : '') +
              '.\nClick to copy, then add it as a citno identifier in the radial annotator.'
          );
        });
      })
      .catch(() => {
        if (citnoBadge === current) citnoBadge = null;
        placeCitnoBadge();
      });
  }

  // --- Citations for ScaleNet reference keys ------------------------------------

  // The ScaleNet frame asks which source each reference key on its page stands
  // for. A key is answered only from a TaxonWorks source that holds exactly
  // that key as its ScaleNet identifier:
  //   { text }  - the one source with the key
  //   { count } - no source (0) or more than one has it
  // Keys whose request failed are left out of the answer.
  function sendCitations(keys) {
    if (!settings.enabled || !Array.isArray(keys)) return;
    const wanted = Array.from(new Set(keys.filter((key) => typeof key === 'string' && /^[\w.-]{1,60}$/.test(key))));

    for (let start = 0; start < wanted.length; start += 50) {
      const chunk = wanted.slice(start, start + 50);
      const query = new URLSearchParams({ per: '1000' });
      query.append('identifier_object_type[]', 'Source');
      for (const key of chunk) query.append('identifier[]', key);
      getJson(`/identifiers.json?${query}`)
        .then((list) => {
          if (!Array.isArray(list)) return;
          const sources = new Map(chunk.map((key) => [key, new Map()]));
          for (const identifier of list) {
            if (identifier.identifier_object_type !== 'Source' || !/citno/i.test(identifier.cached || '')) continue;
            const found = sources.get(identifier.identifier);
            if (!found) continue;
            const object = identifier.identifier_object || {};
            const html = new DOMParser().parseFromString(object.object_tag || '', 'text/html');
            const text = (html.body.textContent || object.object_label || '').replace(/\s+/g, ' ').trim();
            found.set(String(identifier.identifier_object_id), text);
          }
          const citations = {};
          for (const [key, found] of sources) {
            const text = found.size === 1 ? Array.from(found.values())[0] : '';
            citations[key] = text ? { text } : { count: found.size };
          }
          browser.runtime.sendMessage({ type: 'cite-result', citations }).catch(() => {});
        })
        .catch(() => {});
    }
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

  // Entries of the "Associated References" (genus) or "Citations" (species)
  // section as { key, rest }: the reference key and the text after it.
  function extractReferences(doc) {
    const heading = Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6, b, strong')).find((element) =>
      /^(associated references|citations)\b/i.test(element.textContent.trim())
    );
    if (!heading) return null;

    const entries = [];
    for (let node = heading.nextElementSibling; node; node = node.nextElementSibling) {
      if (/^H[1-6]$/.test(node.tagName) || node.querySelector('h1, h2, h3, h4, h5, h6')) break;
      const items = node.matches('li') ? [node] : node.querySelectorAll('li');
      for (const item of items) {
        const text = item.textContent.replace(/\s+/g, ' ').trim();
        const link = item.querySelector('a[href*="/references/"]');
        const key = (link ? link.textContent : text.split(':')[0]).trim();
        if (!key) continue;
        const rest = text.startsWith(key) ? text.slice(key.length).replace(/^\s*:\s*/, '') : text;
        entries.push({ key, rest });
      }
    }
    return entries;
  }

  // Names in the "N Species" list at the end of a ScaleNet genus page.
  function extractSpecies(doc) {
    const heading = Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6, b, strong')).find((element) =>
      /^\d+\s+species\b/i.test(element.textContent.trim())
    );
    if (!heading) return null;

    const names = [];
    for (let node = heading.nextElementSibling; node; node = node.nextElementSibling) {
      if (/^H[1-6]$/.test(node.tagName)) break;
      for (const link of node.querySelectorAll('a[href*="/catalogue/"]')) {
        const match = link.textContent.replace(/\s+/g, ' ').trim().match(/^[A-Z][a-z-]+(?: \([A-Z][a-z-]+\))?(?: [a-z-]+)+/);
        if (match) names.push(match[0]);
      }
    }
    return names.length ? names : null;
  }

  // Species-group names under the genus being browsed, valid or not, for the
  // taxa comparison.
  function loadTaxa() {
    const browsing = document.getElementById('browse-nomenclature');
    if (!settings.enabled || !browsing || !scalenetSpecies) return;
    const genus = browsing.dataset.taxonId;
    if (!genus || genus === taxaKey) return;
    taxaKey = genus;
    taxa = null;

    const found = [];
    const per = 1000;
    const page = (number) => {
      const query = new URLSearchParams({ descendants: 'true', per: String(per), page: String(number) });
      query.append('taxon_name_id[]', genus);
      query.append('nomenclature_group', 'Species');
      return getJson(`/taxon_names.json?${query}`).then((list) => {
        if (genus !== taxaKey || !Array.isArray(list)) return null;
        found.push(...list);
        return list.length === per && number < 20 ? page(number + 1) : found;
      });
    };
    page(1)
      .then((list) => {
        if (!list || genus !== taxaKey) return;
        const names = new Map(list.map((name) => [name.id, name.cached]));
        taxa = list
          .filter((name) => name.cached)
          .map((name) => ({
            name: name.cached,
            author: name.cached_author_year || '',
            valid: Boolean(name.cached_is_valid),
            available: name.cached_is_available,
            validName: name.cached_is_valid ? '' : names.get(name.cached_valid_taxon_name_id) || ''
          }));
        syncPane();
        render();
      })
      .catch(() => {});
  }

  function loadScaleNetHistory(url) {
    scalenetRows = null;
    scalenetError = null;
    scalenetRefs = null;
    scalenetSpecies = null;

    browser.runtime
      .sendMessage({ type: 'fetch-scalenet', url })
      .then((response) => {
        if (url !== shown) return;
        if (!response || response.error) throw new Error((response && response.error) || 'No response');
        const doc = new DOMParser().parseFromString(response.html, 'text/html');
        scalenetRows = extractHistory(doc);
        scalenetRefs = extractReferences(doc);
        scalenetSpecies = extractSpecies(doc);
        loadTaxa();
        syncPane();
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
      #reference { flex: 0 0 auto; display: flex; flex-direction: column; }
      #wrap:not(.reference) #reference, #wrap.reference #compare { display: none; }
      #reference-bar { display: flex; gap: 10px; align-items: center; padding: 2px 8px; border-bottom: 1px solid var(--line); }
      #reference-key { flex: 1; font-weight: 600; }
      #reference-frame { flex: 1; min-height: 0; border: 0; width: 100%; background: #fff; }
      #summary { color: var(--muted); margin-bottom: 6px; }
      .option { float: right; margin-left: 10px; font-size: 12px; }
      #wrap:not(.names) #relationships, #wrap.names #differences { display: none; }
      .plus, .minus { display: inline-block; width: 16px; font-weight: 700; }
      .plus { color: #1b7a2f; }
      .minus { color: var(--bad); }
      button.on { font-weight: 700; }
      .key { font-family: ui-monospace, monospace; }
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
      .tag::before { content: attr(data-tag); }
      .copy {
        margin: 0 3px; padding: 0 2px; border: none; background: none; color: var(--muted);
        font-size: 10px; line-height: 1; cursor: pointer; opacity: 0.5; user-select: none;
      }
      .copy:hover { opacity: 1; }
      .label { margin-left: 8px; font-size: 11px; color: var(--muted); }
      .name { font-style: italic; }
      mark { background: var(--mark); color: inherit; }
    </style>
    <div id="wrap">
      <div id="bar">
        <span id="current"></span>
        <span id="comparers">Compare:
          <button id="toggle-compare" type="button" title="Show ScaleNet and TaxonWorks history rows matched by citation">names</button>
          <button id="taxa" type="button" title="Compare the species ScaleNet lists for this genus with the valid species TaxonWorks has under it">taxa</button>
          <button id="sources" type="button" title="List the sources cited for this OTU in TaxonWorks, move the ScaleNet page to its references and show the two lists matched by ScaleNet reference key">sources</button>
        </span>
        <label title="Put the right-hand TaxonWorks panels under the navigation tree"><input type="checkbox" data-setting="stack"> stack panels</label>
        <label title="Put the TaxonWorks navigation tree and panels to the right of the history"><input type="checkbox" data-setting="right"> panels right</label>
        <label title="Show the TaxonWorks breadcrumbs (above the name when the header is compact)"><input type="checkbox" data-setting="crumbs"> breadcrumbs</label>
        <label title="Move the TaxonWorks buttons into the page header and the search box into the Navigate panel"><input type="checkbox" data-setting="compact"> compact header</label>
        <label title="Reduce the space between TaxonWorks history rows"><input type="checkbox" data-setting="rows"> compact rows</label>
        <label title="Show notes on the names in the TaxonWorks history under their rows"><input type="checkbox" data-setting="notes"> inline notes</label>
        <label title="Put this ScaleNet pane on the right of the page"><input type="checkbox" data-setting="paneRight"> pane right</label>
        <label title="Move the ScaleNet page so its first history row lines up with the TaxonWorks history"><input type="checkbox" data-setting="align"> align history</label>
        <a id="reload" href="#">reload</a>
        <a id="open" href="#" target="_blank" rel="noopener">open in tab</a>
        <button id="close" type="button" title="Switch the extension off (its toolbar button switches it on again)">×</button>
      </div>
      <iframe id="frame" allow="clipboard-write"></iframe>
      <div id="hsplit" title="Drag to resize"></div>
      <div id="compare">
        <label id="relationships" class="option" title="Leave out TaxonWorks rows that come from taxon name relationships, which have no ScaleNet counterpart"><input type="checkbox" data-setting="hideRelationships"> hide relationships</label>
        <label id="differences" class="option" title="List only the entries that differ"><input type="checkbox" data-setting="sourceDiffs"> only differences</label>
        <div id="summary"></div>
        <div id="groups"></div>
      </div>
      <div id="reference">
        <div id="reference-bar">
          <span id="reference-key"></span>
          <a id="reference-open" href="#" target="_blank" rel="noopener">open in tab</a>
          <button id="reference-close" type="button" title="Close the reference">×</button>
        </div>
        <iframe id="reference-frame"></iframe>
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
      ui.referenceFrame.style.pointerEvents = 'none';

      const move = (event) => {
        onMove(event);
        applySizes();
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        ui.frame.style.pointerEvents = '';
        ui.referenceFrame.style.pointerEvents = '';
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
      sources: get('sources'),
      taxa: get('taxa'),
      reference: get('reference'),
      referenceFrame: get('reference-frame'),
      referenceKey: get('reference-key'),
      referenceOpen: get('reference-open'),
      compare: get('compare'),
      compareButton: get('toggle-compare'),
      summary: get('summary'),
      groups: get('groups'),
      boxes: Array.from(root.querySelectorAll('input[data-setting]'))
    };

    for (const box of ui.boxes) {
      box.addEventListener('change', () => browser.storage.local.set({ [box.dataset.setting]: box.checked }));
    }
    // On Browse nomenclature, shows or hides the comparison. Elsewhere there
    // is no history to compare, so the name is opened there with it shown.
    // Any of the compare buttons puts its comparison back in place of a
    // reference shown in the bottom panel.
    const closeReference = () => {
      if (!referenceKey) return false;
      referenceKey = null;
      syncPane();
      render();
      return true;
    };
    get('reference-close').addEventListener('click', closeReference);

    ui.compareButton.addEventListener('click', () => {
      if (closeReference() && compareMode() === 'names') return;
      if (document.getElementById('browse-nomenclature')) {
        browser.storage.local.set({ compare: compareMode() !== 'names', compareTaxa: false });
        return;
      }
      // When the name is not known, it is found from the OTU.
      const otu = knownOtuIds()[0];
      const name = nameId
        ? Promise.resolve(nameId)
        : otu
          ? getJson(`/otus/${otu}.json`).then((record) => record.taxon_name_id)
          : Promise.resolve(null);
      name
        .then((id) => {
          if (!id) return;
          return browser.storage.local
            .set({ compare: true })
            .then(() => location.assign(`/tasks/nomenclature/browse?taxon_name_id=${id}`));
        })
        .catch(() => {});
    });
    get('close').addEventListener('click', () => browser.storage.local.set({ enabled: false }));
    get('reload').addEventListener('click', (event) => {
      event.preventDefault();
      if (!shown) return;
      ui.frame.src = shown;
      loadScaleNetHistory(shown);
      render();
    });

    ui.taxa.addEventListener('click', () => {
      if (closeReference() && compareMode() === 'taxa') return;
      browser.storage.local.set({ compareTaxa: compareMode() !== 'taxa' });
    });

    // On the source list, shows or hides the comparison. Elsewhere, moves the
    // ScaleNet page to its references and opens the source list with the
    // comparison shown.
    ui.sources.addEventListener('click', () => {
      if (closeReference() && compareMode() === 'sources') return;
      if (onSourceList()) {
        browser.storage.local.set({ compareSources: !settings.compareSources });
        return;
      }
      lastTarget = null;
      browser.runtime.sendMessage({ type: 'jump' }).catch(() => {});
      browser.storage.local.set({ compareSources: true }).then(() => location.assign(sourcesUrl()));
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

  // The OTUs the source list was opened for, or those last seen.
  function knownOtuIds() {
    const listed = new URLSearchParams(location.search).getAll('otu_query[otu_id][]').filter((id) => /^\d+$/.test(id));
    return listed.length ? listed : otuIds;
  }

  function onSourceList() {
    return location.pathname.startsWith(SOURCES_PATH);
  }

  // The taxa comparison is for genus pages: ScaleNet lists species there.
  function taxaAvailable() {
    return Boolean(scalenetSpecies) && Boolean(document.getElementById('browse-nomenclature'));
  }

  // Which comparison the panel shows: sources on the source list, names
  // elsewhere, or null when it is closed.
  function compareMode() {
    if (onSourceList()) return settings.compareSources ? 'sources' : null;
    if (settings.compareTaxa && taxaAvailable()) return 'taxa';
    return settings.compare && document.getElementById('browse-nomenclature') ? 'names' : null;
  }

  // Sources cited for the OTUs, as listed by the TaxonWorks source filter.
  // The filter sorts only the rows it has loaded, so all are requested.
  function sourcesUrl() {
    const query = new URLSearchParams({ per: '2500' });
    for (const id of otuIds) query.append('otu_query[otu_id][]', id);
    for (const extend of ['documents', 'serial']) query.append('extend[]', extend);
    query.append('paginate', 'true');
    return `${SOURCES_PATH}?${query}`;
  }

  function applySizes() {
    settings.paneWidth = clamp(settings.paneWidth, 240, Math.max(240, window.innerWidth - 300));
    settings.compareHeight = clamp(settings.compareHeight, 60, Math.max(60, window.innerHeight - 160));
    document.documentElement.style.setProperty('--sn-pane-width', `${settings.paneWidth}px`);
    if (ui) {
      ui.compare.style.height = `${settings.compareHeight}px`;
      ui.reference.style.height = `${settings.compareHeight}px`;
    }
  }

  function syncPane() {
    const visible =
      settings.enabled && Boolean(shown) && PANE_PATHS.some((path) => location.pathname.startsWith(path));
    if (visible && !ui) buildPane();

    const classes = document.documentElement.classList;
    classes.toggle('sn-pane-left', visible && !settings.paneRight);
    classes.toggle('sn-pane-right', visible && settings.paneRight);
    applySizes();
    if (!ui) return;

    ui.host.classList.toggle('right', settings.paneRight);
    const mode = compareMode();
    ui.wrap.classList.toggle('with-compare', Boolean(mode) || Boolean(referenceKey));
    ui.wrap.classList.toggle('reference', Boolean(referenceKey));
    if (referenceKey && ui.referenceFrame.dataset.key !== referenceKey) {
      const url = `https://scalenet.info/references/${encodeURIComponent(referenceKey)}/`;
      ui.referenceFrame.dataset.key = referenceKey;
      ui.referenceFrame.src = url;
      ui.referenceOpen.href = url;
      ui.referenceKey.textContent = referenceKey;
    }
    ui.wrap.classList.toggle('names', mode === 'names');
    ui.taxa.classList.toggle('on', !referenceKey && mode === 'taxa');
    ui.taxa.hidden = !taxaAvailable();
    ui.compareButton.classList.toggle('on', !referenceKey && mode === 'names');
    ui.sources.classList.toggle('on', !referenceKey && mode === 'sources');
    ui.compareButton.disabled =
      !document.getElementById('browse-nomenclature') && !nameId && !knownOtuIds().length;
    ui.sources.disabled = !onSourceList() && !otuIds.length;
    for (const box of ui.boxes) box.checked = settings[box.dataset.setting];


    if (visible && ui.frame.dataset.url !== shown) {
      ui.frame.dataset.url = shown;
      ui.frame.src = shown;
      ui.open.href = shown;
    }
    if (visible) {
      const label =
        decodeURIComponent(shown.replace(/^https?:\/\/[^/]+\/catalogue\//, '')) + (guessed ? ' (guessed from the name)' : '');
      const title = guessed
        ? `${shown}\nNo ScaleNet identifier on this name or its valid name; the page is the one ScaleNet gives for the name.`
        : shown;
      if (ui.current.textContent !== label) ui.current.textContent = label;
      if (ui.current.title !== title) ui.current.title = title;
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

  // The TW or SN tag of a row, drawn by CSS so that it is not selected or
  // copied with the name.
  function sourceTag(source) {
    const tag = element('span', 'tag');
    tag.dataset.tag = source === 'sn' ? 'SN' : 'TW';
    return tag;
  }

  function copyIcon(text, title) {
    const button = element('button', 'copy', '\u29C9');
    button.type = 'button';
    button.title = title;
    button.addEventListener('click', () => {
      navigator.clipboard.writeText(text).then(
        () => {
          button.textContent = '\u2713';
          setTimeout(() => (button.textContent = '\u29C9'), 1000);
        },
        () => {}
      );
    });
    return button;
  }

  // The authorship at the start of the text after a name, e.g. " Signoret,
  // 1869" in " Signoret, 1869: 851." or " (Comstock, 1881)": up to the first
  // year, with a closing parenthesis. A year letter ("1897i") is shown but
  // not copied. Rows citing a later use ("; Cockerell 1896b: 334") have none.
  const AUTHORSHIP = /^\s*(\(?[A-Z\u00C0-\u024F][^:;()]*?\b\d{4})([a-z]?)(\)?)/;

  function renderRow(row, group) {
    const line = element('div', `row ${row.source}`);
    line.append(sourceTag(row.source), ' ');

    // In a group whose names differ, mark the words the other side lacks.
    const others = group.status === 'differs' ? group[row.source === 'sn' ? 'tw' : 'sn'] : null;
    const otherWords = others && new Set(others.flatMap((other) => other.name.split(' ')));
    const name = element('span', 'name');
    row.name.split(' ').forEach((word, index) => {
      if (index) name.append(' ');
      name.append(otherWords && !otherWords.has(word) ? element('mark', null, word) : word);
    });

    line.append(name, copyIcon(row.name, `Copy ${row.name}`));

    const authorship = row.rest.match(AUTHORSHIP);
    if (authorship) {
      const withAuthor = `${row.name} ${authorship[1].trim()}${authorship[3]}`;
      line.append(authorship[0], copyIcon(withAuthor, `Copy ${withAuthor}`), row.rest.slice(authorship[0].length));
    } else {
      line.append(row.rest);
    }
    if (row.label) line.append(element('span', 'label', row.label));
    return line;
  }

  function renderSources() {
    ui.sources.textContent = 'sources';
    if (!scalenetRefs) {
      ui.summary.textContent =
        scalenetError || (scalenetRows ? 'No reference list found on the ScaleNet page' : 'Loading ScaleNet references…');
      return;
    }
    if (sourcesPending || !sourceRows.length) {
      ui.summary.textContent = 'Loading TaxonWorks sources…';
      return;
    }

    const result = compareSources(scalenetRefs, sourceRows);
    const { sn, tw, snOnly, twOnly, topics, pages } = result.summary;
    const problems = result.groups.filter((group) => group.status !== 'ok').length;
    ui.summary.textContent =
      `${sn} ScaleNet / ${tw} TaxonWorks sources — ${snOnly} missing in TaxonWorks, ${twOnly} not in ScaleNet, ` +
      (otuCitations ? `${topics} topics differ, ${pages} pages differ` : 'topics and pages not loaded');
    ui.sources.textContent = problems ? `sources (${problems})` : 'sources (ok)';

    for (const group of result.groups) {
      if (settings.sourceDiffs && group.status === 'ok') continue;
      const block = element('div', `group ${group.status}`);
      const head = element('div', 'head');
      head.append(element('span', 'key', group.key || 'no ScaleNet key'));
      const flag =
        group.status === 'differs'
          ? [group.topics && 'topics differ', group.pages && 'pages differ'].filter(Boolean).join(', ')
          : FLAGS[group.status];
      if (flag) head.append(element('span', 'flag', flag));
      block.append(head);
      for (const row of [...group.tw, ...group.sn]) {
        const line = element('div', `row ${row.source}`);
        line.append(sourceTag(row.source), ' ');
        // Topics the other side lacks are marked.
        const others = group.status === 'differs' ? (row.source === 'sn' ? group.twTopics : group.snTopics) : null;
        (row.citations || []).forEach((citation, index) => {
          const cited = element('span', 'cited');
          if (index) cited.append(' | ');
          citation.topics.forEach((topic, position) => {
            if (position) cited.append(', ');
            cited.append(others && !others.has(topic.toLowerCase()) ? element('mark', null, topic) : topic);
          });
          if (citation.pages) cited.append(`${citation.topics.length ? ': ' : ''}${citation.pages}`);
          line.append(cited);
        });
        if (row.text) line.append(element('span', 'label', row.text));
        block.append(line);
      }
      ui.groups.append(block);
    }
  }

  function renderTaxa() {
    if (!taxa) {
      ui.taxa.textContent = 'taxa';
      ui.summary.textContent = 'Loading TaxonWorks species…';
      return null;
    }
    const result = compareTaxa(scalenetSpecies, taxa);
    const { sn, tw, snOnly, twOnly, invalid } = result.summary;
    ui.taxa.textContent = snOnly + twOnly ? `taxa (+${twOnly} −${snOnly})` : 'taxa (ok)';
    return {
      result,
      text:
        `${sn} ScaleNet / ${tw} TaxonWorks valid species — +${twOnly} only in TaxonWorks, −${snOnly} only in ScaleNet` +
        (invalid ? ` (${invalid} of them invalid names in TaxonWorks)` : '')
    };
  }

  function render() {
    if (!ui) return;
    ui.groups.replaceChildren();

    if (onSourceList()) {
      renderSources();
      return;
    }
    ui.sources.textContent = 'sources';

    // The count on the taxa button is kept up to date in every mode.
    const taxaResult = taxaAvailable() ? renderTaxa() : null;
    if (compareMode() === 'taxa') {
      if (!taxaResult) return;
      ui.summary.textContent = taxaResult.text;
      for (const row of taxaResult.result.rows) {
        if (settings.sourceDiffs && row.status === 'ok') continue;
        const line = element('div', `row ${row.status === 'tw-only' ? 'tw' : row.status === 'sn-only' ? 'sn' : ''}`);
        const sign = row.status === 'tw-only' ? '+' : row.status === 'sn-only' ? '−' : '';
        line.append(element('span', sign === '+' ? 'plus' : 'minus', sign || ' '), element('span', 'name', row.name));
        if (row.note) line.append(element('span', 'label', row.note));
        ui.groups.append(line);
      }
      return;
    }

    if (!scalenetRows) {
      ui.summary.textContent = scalenetError || 'Loading ScaleNet history…';
      ui.compareButton.textContent = scalenetError ? 'names (!)' : 'names';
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
    ui.compareButton.textContent = problems ? `names (${problems})` : 'names (ok)';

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

  const LAYOUT_CLASSES = {
    'sn-stack': 'stack',
    'sn-right': 'right',
    'sn-collapsed': 'collapsed',
    'sn-crumbs': 'crumbs',
    'sn-rows': 'rows',
    'sn-notes': 'notes'
  };

  function applySettings() {
    const classes = document.documentElement.classList;
    const on = settings.enabled;
    classes.toggle('sn-active', on);
    for (const [name, key] of Object.entries(LAYOUT_CLASSES)) classes.toggle(name, on && settings[key]);
    ensureElements();
    loadNotes();
    loadCitnos();
    loadCitnoBadge();
    if (!document.getElementById('browse-nomenclature')) lookUpRecord();
    syncPane();
    render();
    sendPosition();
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

    const home = settings.enabled && settings.compact ? wrapper : document.getElementById('sn-crumbs-origin');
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
    const compact = settings.enabled && settings.compact;

    if (compact) {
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
      compact && Boolean(actions) && !navbar.contains(actions) && !(search && navbar.contains(search));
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
    recall();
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
    sendPosition();
  });

  // After a key copied in the ScaleNet frame is pasted into this page, the
  // clipboard is given the pages cited with it, so the next paste enters them.
  function showToast(text) {
    const toast = document.createElement('div');
    toast.className = 'sn-toast';
    toast.textContent = text;
    document.documentElement.append(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  document.addEventListener(
    'paste',
    (event) => {
      if (!pendingPages || !settings.enabled || !event.clipboardData) return;
      if (event.clipboardData.getData('text/plain').trim() !== pendingPages.key) return;
      const { pages } = pendingPages;
      pendingPages = null;
      navigator.clipboard.writeText(pages).then(
        () => showToast(`Next paste: pages ${pages}`),
        () => {}
      );
    },
    true
  );

  // The ScaleNet frame asks for its offset once it has loaded.
  browser.runtime.onMessage.addListener((message) => {
    if (message.type === 'align-request') sendPosition(true);
    if (message.type === 'cite-request') sendCitations(message.keys);
    if (message.type === 'show-reference' && /^[\w.-]{1,60}$/.test(message.key || '')) {
      referenceKey = message.key;
      // Pages go on the clipboard, so only page numbers and ranges are taken.
      const pages = typeof message.pages === 'string' && /^[\d\s,–-]{1,80}$/.test(message.pages) ? message.pages : '';
      pendingPages = pages ? { key: message.key, pages } : null;
      syncPane();
    }
  });

  // The pane's own changes happen inside its shadow tree and are not observed.
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true
  });

  report();
})();
