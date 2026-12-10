// Works out which ScaleNet reference key a citation in "Nomenclatural
// History" refers to. The history gives citations as text, e.g.
// "Danzig & Gavrilov-Zamin 2012: 236", while the other sections of the page
// link the reference by key, e.g. "DanzigGa2012".
//
// A key is the first six letters of the first author's surname, two letters
// for each further author, the year and an optional letter.

function lettersOf(text) {
  return text.normalize('NFD').replace(/[^A-Za-z]/g, '');
}

// A year with its letter and pages. "Jones 2020" and "Jones, 2020" both
// occur; years inside parentheses, as in "(Author, 1875)", are skipped.
const CITED_YEAR = /\b(\d{4})([a-z]{0,2})\b(?:\s*:\s*(\d[\d\s,\u2013-]*))?/g;

function citedYear(text) {
  CITED_YEAR.lastIndex = 0;
  for (let match = CITED_YEAR.exec(text); match; match = CITED_YEAR.exec(text)) {
    const before = text.slice(0, match.index);
    const open = (before.match(/\(/g) || []).length - (before.match(/\)/g) || []).length;
    if (open <= 0) return match;
  }
  return null;
}

// Pages as cited, without surrounding spaces or trailing punctuation.
function cleanPages(text) {
  return (text || '').replace(/\s+/g, ' ').replace(/[\s,\u2013-]+$/, '').trim();
}

// The citation in the text of a history row that starts with the given name:
// { authors, etAl, year, letter, page, end } or null. "end" is the offset in
// the text just after the year and letter. In "Smith in Jones 2020" the
// reference is Jones's, so the authors are those after the last "in"; etAl is
// true when the further authors are left out as "et al.".
function parseCitation(text, name) {
  const match = citedYear(text);
  if (!match) return null;

  let before = text.slice(0, match.index).trimStart();
  if (before.includes(';')) before = before.slice(before.lastIndexOf(';') + 1);
  else if (name && before.startsWith(name.trim())) before = before.slice(name.trim().length);

  const inParts = before.split(/\sin\s/);
  before = inParts[inParts.length - 1];

  const etAl = /\bet\s*al\b\.?/.test(before);
  if (etAl) before = before.replace(/\bet\s*al\b\.?/, '');

  const authors = before
    .split(/,|&|\band\b/)
    .map((author) => author.trim())
    .filter((author) => lettersOf(author));
  if (!authors.length) return null;

  const page = match[3] ? parseInt(match[3], 10) : null;
  return {
    authors,
    etAl,
    year: match[1],
    letter: match[2],
    page: Number.isNaN(page) ? null : page,
    pages: cleanPages(match[3]),
    end: match.index + match[1].length + match[2].length
  };
}

// The key the citation would have by the usual pattern: the first six letters
// of the first author's surname without a leading particle ("van Aartrijk"
// gives "Aartri"), the first two letters of each of the next two authors with
// any particle ("van Driesche" gives "Va"), the year and the letter. About 94%
// of ScaleNet's keys follow it; most others belong to organisations.
// The letters of the first author's surname, without a leading particle.
function surnameLetters(author) {
  return lettersOf(author.replace(/^(?:[a-z]+['\u2019]?\s+|d['\u2019])+/, ''));
}

function keyPrefix(authors) {
  const [first, ...others] = authors;
  const start = surnameLetters(first).slice(0, 6);
  const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
  return capital(start) + others.slice(0, 2).map((author) => capital(lettersOf(author).slice(0, 2))).join('');
}

function expectedKey(citation) {
  return keyPrefix(citation.authors) + citation.year + citation.letter;
}

// Page numbers and ranges in the text that follows a key on the page.
function pageRanges(text) {
  const ranges = [];
  const pattern = /(\d+)(?:\s*[–-]\s*(\d+))?/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const from = parseInt(match[1], 10);
    ranges.push([from, match[2] ? parseInt(match[2], 10) : from]);
  }
  return ranges;
}

// references: [{ key, text }], every reference link on the page with the text
// that follows it. Returns { key, status, candidates }; status is
//   matched:   one reference on the page fits the citation;
//   ambiguous: several fit, or the only one fits less than fully (an "et al."
//              citation and a key without further authors, or other author
//              letters); key is the likeliest and candidates lists them all;
//   guessed:   none fits and key is the expected one.
function findKey(citation, references) {
  const expected = expectedKey(citation).toLowerCase();
  const prefix = keyPrefix(citation.authors).toLowerCase();
  const start = keyPrefix(citation.authors.slice(0, 1)).toLowerCase();

  const byKey = new Map();
  for (const reference of references) {
    const parts = reference.key.match(/^(.*?)(\d{4})(.*)$/);
    if (!parts || parts[2] !== citation.year || !parts[1].toLowerCase().startsWith(start)) continue;
    if (!byKey.has(reference.key)) {
      byKey.set(reference.key, { key: reference.key, prefix: parts[1].toLowerCase(), suffix: parts[3].toLowerCase(), ranges: [] });
    }
    byKey.get(reference.key).ranges.push(...pageRanges(reference.text || ''));
  }

  let candidates = Array.from(byKey.values());
  // A letter on the year has to match; without one, any letter may.
  if (citation.letter) candidates = candidates.filter((candidate) => candidate.suffix === citation.letter);

  const inRange = (candidate) => candidate.ranges.some(([from, to]) => from <= citation.page && citation.page <= to);
  let partial = false;
  const narrow = (test) => {
    const kept = candidates.filter(test);
    if (kept.length) candidates = kept;
    return kept.length > 0;
  };
  if (citation.etAl) {
    // The further authors are not named, so only the first is checked.
    partial = !narrow((candidate) => candidate.prefix.length > start.length);
  } else if (!narrow((candidate) => candidate.key.toLowerCase() === expected)) {
    // The first surname may be cut longer than usual ("Shiraiw" for
    // Shiraiwa); the further authors' letters still have to fit.
    const surname = surnameLetters(citation.authors[0]).toLowerCase();
    const others = prefix.slice(start.length);
    partial = !narrow((candidate) => {
      if (!candidate.prefix.endsWith(others)) return false;
      const own = candidate.prefix.slice(0, candidate.prefix.length - others.length);
      return own.length >= 3 && surname.startsWith(own);
    });
  }
  if (candidates.length > 1 && citation.page !== null) {
    narrow(inRange);
  }

  // A cited page outside the chosen reference but inside another one with a
  // different letter, e.g. "2012: 786" with 786 in the pages of "2012a".
  if (candidates.length === 1 && citation.page !== null && candidates[0].ranges.length && !inRange(candidates[0])) {
    const others = Array.from(byKey.values()).filter((other) => other.prefix === candidates[0].prefix && inRange(other));
    if (others.length) candidates = candidates.concat(others);
  }

  const keys = candidates.map((candidate) => candidate.key);
  if (!keys.length) return { key: expectedKey(citation), status: 'guessed', candidates: [] };
  return { key: keys[0], status: keys.length === 1 && !partial ? 'matched' : 'ambiguous', candidates: keys };
}

if (typeof module !== 'undefined') module.exports = { parseCitation, keyPrefix, expectedKey, findKey, cleanPages };
