# ScaleNet side-by-side

<img width="200" height="200" alt="taxonworks_labs_logo_black" src="https://github.com/user-attachments/assets/aed6a9d3-e737-4954-861c-99dfc3f89040" />

TaxonWorks Labs Product

A Firefox extension for ScaleNet data curators. It shows the ScaleNet catalogue
page beside the matching TaxonWorks record, to help check the ScaleNet data
imported into TaxonWorks.

This is an internal tool for a small group of curators. It is not listed on
addons.mozilla.org and is not intended for general use.

## What it does

On TaxonWorks pages (`*.taxonworks.org`):

- Shows the ScaleNet page of the taxon name in a resizable pane beside the
  TaxonWorks page. The page is found from the name's ScaleNet identifier. For
  a name without one, it uses the valid name's page, or the ScaleNet page with
  the same spelling. A page found from the spelling is marked as guessed,
  because ScaleNet gives homonyms the same address.
- Lines up ScaleNet's Nomenclatural History with the TaxonWorks history, and
  pairs the rows of the two histories in a compare panel. The panel can also
  compare the species of a genus, and the sources on the source filter. Small
  buttons copy a name, or a name with its authorship.
- On the new source task, shows the source's ScaleNet reference key and
  suggests one when it has none (see below).
- Offers layout options for Browse nomenclature (compact header, stacked
  panels, closer history rows).

On ScaleNet pages shown in the pane:

- Adds a button after each reference and each citation in the history that
  copies the ScaleNet reference key. The key of a citation is worked out from
  the reference links on the page. The button's colour shows how sure the
  match is:
  - blue: matched
  - pink, dashed: a key was found but may be the wrong one
  - yellow, dashed: no key on the page fits; the key shown is the expected one
  - struck through: no TaxonWorks source has this key

The toolbar button switches the extension on and off.

## Reference key (citno) suggestions

Each source imported from ScaleNet carries its ScaleNet reference key, the
"citno", as an identifier. New sources should get one too. The new source
task, which is also used to edit a source, shows a badge beside the radial
annotator once the source is saved:

- green, e.g. `Cocker1899`: the source has a citno.
- red with a question mark, e.g. `SmithJo2020a?`: the source has no citno, and
  this is the suggested key.
- red, "no citno": the source has no citno, and no key can be suggested
  because it has no authors or no year.

The suggested key follows the pattern of most ScaleNet keys: the first six
letters of the first author's surname (without a leading particle such as
"van"), the first two letters of the second and third authors' surnames, the
year, and the next letter not yet used by another source in TaxonWorks (none,
then a to z, then aa, bb, cc...).

Clicking the badge copies the key. To use it, add it as a citno identifier in
the radial annotator. The extension does not save identifiers itself. The
badge updates when the radial annotator is closed.

## Install

1. Download the `.xpi` file from the latest release on the
   [Releases](https://github.com/gdower/sn_tw/releases) page.
2. Open it in Firefox (140 or later) and accept the prompt.

Later versions install automatically.

We recommend a separate Firefox profile for TaxonWorks work (`about:profiles`),
with this extension installed only there, and no other browsing in that
profile.

## Permissions and privacy

- The extension collects no data. It only makes requests to TaxonWorks and
  ScaleNet, and sends nothing to any other site.
- It only reads from TaxonWorks. It never creates, changes or deletes
  TaxonWorks records.
- To show ScaleNet inside the pane, it removes the headers that stop
  scalenet.info from being displayed in a frame. It does this only when the
  ScaleNet page is framed by a TaxonWorks page.
- Settings are kept in Firefox's extension storage on your computer.

## Development

Load the extension unsigned for testing: in `about:debugging`, choose
"This Firefox", then "Load Temporary Add-on", and select `manifest.json`.

```sh
npm install      # installs web-ext
npm run lint
npm run build    # unsigned zip in web-ext-artifacts/
```

## Releasing

Releases are signed by Mozilla as an unlisted add-on and published as GitHub
Releases by `.github/workflows/release.yml`.

One-time setup: create an API key at
<https://addons.mozilla.org/developers/addon/api/key/> and add it to the
repository's Actions secrets as `AMO_JWT_ISSUER` (JWT issuer) and
`AMO_JWT_SECRET` (JWT secret).

For each release:

1. Set `"version"` in `manifest.json`, commit and push.
2. Tag the commit with the same version and push the tag:
   `git tag v0.0.2 && git push origin v0.0.2`.

The workflow checks that the tag matches the manifest, lints, signs, and
attaches the signed `.xpi` and an `updates.json` to a new release. Installed
copies read `updates.json` from the latest release through the manifest's
`update_url`. Mozilla signs each version only once, so a failed release after
signing needs a new version number.
