// Pairs ScaleNet and TaxonWorks nomenclatural history rows by the year and
// page of the citation each row carries. Pure functions; no DOM access.

const NAME_PATTERN = /^[A-Z][a-z-]+(?: \([A-Z][a-z-]+\))?(?: [a-z-]+)*/;
const PAGED_CITATION = /(\d{4})[a-z]?\s*:\s*(\d+|[ivxlcdm]+)/;

function citationOf(rest, source) {
  const paged = rest.match(PAGED_CITATION);
  if (paged) return { year: paged[1], page: paged[2] };

  // No page: use the year of the citing work rather than the name's author.
  const segment = source === 'tw' ? rest.split(' in ').pop() : rest.split('.')[0].split(';').pop();
  const found = segment.match(/\d{4}/) || rest.match(/\d{4}/);
  return { year: found ? found[0] : '', page: '' };
}

// A row is either the full text of a history entry, or { name, rest, label }
// when the page marks up the name separately (TaxonWorks).
function parseRow(row, source) {
  let name;
  let rest;
  let label = '';

  if (typeof row === 'string') {
    const clean = row.replace(/\s+/g, ' ').trim().replace(/^[^A-Za-z]+/, '');
    const nameMatch = clean.match(NAME_PATTERN);
    name = nameMatch ? nameMatch[0] : '';
    rest = clean.slice(name.length);
  } else {
    ({ name, rest, label = '' } = row);
  }

  return { source, name, rest, label, ...citationOf(rest, source) };
}

// TaxonWorks marks misspellings with "[sic]"; ScaleNet does not.
function comparable(name) {
  return name.replace(/\s*\[sic\]/g, '').trim();
}

function compareHistories(scalenetRows, taxonworksRows) {
  const groups = new Map();
  const rows = [
    ...scalenetRows.map((text) => parseRow(text, 'sn')),
    ...taxonworksRows.map((text) => parseRow(text, 'tw'))
  ];

  for (const row of rows) {
    const key = `${row.year}:${row.page}`;
    if (!groups.has(key)) groups.set(key, { year: row.year, page: row.page, sn: [], tw: [] });
    groups.get(key)[row.source].push(row);
  }

  const result = [...groups.values()];
  for (const group of result) {
    const twNames = new Set(group.tw.map((row) => comparable(row.name)));
    if (!group.tw.length) group.status = 'sn-only';
    else if (!group.sn.length) group.status = 'tw-only';
    else if (group.sn.some((row) => !twNames.has(comparable(row.name)))) group.status = 'differs';
    else group.status = 'ok';
  }

  // Stable sort keeps the source order within a year; rows without a year go last.
  result.sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999'));

  const count = (status) => result.filter((group) => group.status === status).length;
  return {
    groups: result,
    summary: {
      sn: scalenetRows.length,
      tw: taxonworksRows.length,
      snOnly: count('sn-only'),
      twOnly: count('tw-only'),
      differs: count('differs')
    }
  };
}

// Splits the text after a ScaleNet reference key, e.g.
// "description, taxonomy, pp. 321, 331-351", into its topics and pages.
function parseReference(rest) {
  const parts = rest.split(',').map((part) => part.trim()).filter(Boolean);
  let count = 0;
  while (count < parts.length && !/\d/.test(parts[count]) && !/^pp?\b/i.test(parts[count])) count += 1;
  return { topics: parts.slice(0, count), pages: parts.slice(count).join(', ') };
}

function comparablePages(pages) {
  return (pages || '').toLowerCase().replace(/pp?\./g, '').replace(/\s+/g, '');
}

// Pairs ScaleNet's reference list with the TaxonWorks source list by
// ScaleNet reference key, which TaxonWorks holds as an identifier on the
// source, and compares the topics and pages cited for each.
//
// scalenetEntries:   [{ key, rest }]
// taxonworksEntries: [{ keys: [key, ...], text, citations: [{ topics, pages }] }]
//                    (citations omitted when not known)
// Returns { groups: [{ key, sn, tw, status, topics, pages }], summary } where
// sn and tw rows are { source, text, citations }, status is "ok", "sn-only",
// "tw-only" or "differs", and topics/pages tell which of the two differ.
function compareSources(scalenetEntries, taxonworksEntries) {
  const groups = new Map();
  const group = (key) => {
    if (!groups.has(key)) groups.set(key, { key, sn: [], tw: [] });
    return groups.get(key);
  };

  for (const entry of scalenetEntries) {
    group(entry.key).sn.push({ source: 'sn', text: '', citations: [parseReference(entry.rest)] });
  }
  for (const entry of taxonworksEntries) {
    const keys = entry.keys.length ? entry.keys : [''];
    for (const key of keys) group(key).tw.push({ source: 'tw', text: entry.text, citations: entry.citations });
  }

  const cited = (rows) => rows.flatMap((row) => row.citations || []);
  const topicsOf = (rows) => new Set(cited(rows).flatMap((citation) => citation.topics.map((topic) => topic.toLowerCase())));
  const pagesOf = (rows) => cited(rows).map((citation) => comparablePages(citation.pages)).sort().join('|');
  const sameSet = (a, b) => a.size === b.size && Array.from(a).every((item) => b.has(item));

  const list = Array.from(groups.values()).sort((a, b) =>
    a.key.toLowerCase() < b.key.toLowerCase() ? -1 : a.key.toLowerCase() > b.key.toLowerCase() ? 1 : 0
  );
  const summary = { sn: 0, tw: taxonworksEntries.length, snOnly: 0, twOnly: 0, topics: 0, pages: 0 };
  for (const item of list) {
    item.topics = false;
    item.pages = false;
    item.snTopics = topicsOf(item.sn);
    item.twTopics = topicsOf(item.tw);
    if (!item.tw.length) item.status = 'sn-only';
    else if (!item.sn.length) item.status = 'tw-only';
    else {
      if (item.tw.every((row) => row.citations)) {
        item.topics = !sameSet(item.snTopics, item.twTopics);
        item.pages = pagesOf(item.sn) !== pagesOf(item.tw);
      }
      item.status = item.topics || item.pages ? 'differs' : 'ok';
    }
    if (item.sn.length) summary.sn += 1;
    if (item.status === 'sn-only') summary.snOnly += 1;
    if (item.status === 'tw-only') summary.twOnly += item.tw.length;
    if (item.topics) summary.topics += 1;
    if (item.pages) summary.pages += 1;
  }
  return { groups: list, summary };
}

// Compares the species ScaleNet lists for a genus with the species-group
// names TaxonWorks has under it. Names are matched without subgenus.
//
// scalenetNames:   ["Aus bus", ...]
// taxonworksNames: [{ name, author, valid, available, validName }]
// Returns { rows: [{ name, status, note }], summary } with status "ok",
// "tw-only" (valid in TaxonWorks, not listed by ScaleNet) or "sn-only"
// (listed by ScaleNet, not valid in TaxonWorks). For "sn-only" rows the note
// tells whether TaxonWorks has the name as an invalid one.
function taxonKey(name) {
  return name.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

function compareTaxa(scalenetNames, taxonworksNames) {
  const valid = new Map();
  const invalid = new Map();
  for (const entry of taxonworksNames) {
    const target = entry.valid ? valid : invalid;
    if (!target.has(taxonKey(entry.name))) target.set(taxonKey(entry.name), entry);
  }

  const rows = [];
  const listed = new Set();
  const summary = { sn: 0, tw: valid.size, snOnly: 0, twOnly: 0, invalid: 0 };
  for (const name of scalenetNames) {
    const key = taxonKey(name);
    if (listed.has(key)) continue;
    listed.add(key);
    summary.sn += 1;
    if (valid.has(key)) {
      rows.push({ name, status: 'ok', note: '' });
      continue;
    }
    summary.snOnly += 1;
    const other = invalid.get(key);
    let note = '';
    if (other) {
      summary.invalid += 1;
      note =
        (other.available === false ? 'unavailable name in TaxonWorks (e.g. nomen nudum)' : 'invalid name in TaxonWorks') +
        (other.validName ? `, valid name ${other.validName}` : '');
    }
    rows.push({ name, status: 'sn-only', note });
  }
  for (const [key, entry] of valid) {
    if (listed.has(key)) continue;
    summary.twOnly += 1;
    rows.push({ name: entry.name, status: 'tw-only', note: entry.author || '' });
  }

  rows.sort((a, b) => (taxonKey(a.name) < taxonKey(b.name) ? -1 : taxonKey(a.name) > taxonKey(b.name) ? 1 : 0));
  return { rows, summary };
}

if (typeof module !== 'undefined') module.exports = { parseRow, compareHistories, compareSources, parseReference, compareTaxa };
