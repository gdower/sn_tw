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

if (typeof module !== 'undefined') module.exports = { parseRow, compareHistories };
