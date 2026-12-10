// Background tasks for the in-page ScaleNet pane: fetching ScaleNet pages for
// the compare panel, relaying positioning messages, switching the extension
// on and off from the toolbar button, and allowing scalenet.info to be
// displayed inside a frame.

const SCALENET_URL = /^https?:\/\/(?:www\.)?scalenet\.info\//;
const RELAYED = ['align', 'jump', 'align-request', 'cite-request', 'cite-result', 'show-reference'];

browser.runtime.onMessage.addListener((message, sender) => {
  // Positioning messages pass between the TaxonWorks page and the ScaleNet
  // frame inside it; relay them to every frame of the same tab.
  if (RELAYED.includes(message.type) && sender.tab) {
    browser.tabs.sendMessage(sender.tab.id, message).catch(() => {});
    return;
  }

  if (message.type !== 'fetch-scalenet' || !SCALENET_URL.test(message.url)) return;

  return fetch(message.url, { credentials: 'omit' })
    .then((response) => {
      if (!response.ok) return { error: `ScaleNet returned ${response.status}` };
      return response.text().then((html) => ({ html }));
    })
    .catch((error) => ({ error: error.message }));
});

// The toolbar button switches the whole extension on and off; its icon and
// tooltip show the current state.
function showState(enabled) {
  browser.browserAction.setIcon({ path: enabled ? 'icons/on.svg' : 'icons/off.svg' });
  browser.browserAction.setTitle({ title: `ScaleNet side-by-side: ${enabled ? 'on' : 'off'} (click to switch)` });
}

browser.browserAction.onClicked.addListener(() => {
  browser.storage.local
    .get({ enabled: true })
    .then(({ enabled }) => browser.storage.local.set({ enabled: !enabled }));
});

browser.storage.onChanged.addListener((changes) => {
  if (changes.enabled) showState(changes.enabled.newValue);
});

browser.storage.local.get({ enabled: true }).then(({ enabled }) => showState(enabled));

// Lets scalenet.info be displayed in the pane's frame. Firefox only passes a
// frame's request to this listener when the extension has host permission for
// the page containing the frame as well, hence the TaxonWorks hosts in the
// manifest permissions. The headers are also left alone unless the frame sits
// in a TaxonWorks page, so other sites cannot frame scalenet.info.
const TAXONWORKS_PAGE = /^(?:https:\/\/[\w.-]+\.taxonworks\.org|http:\/\/localhost:3000)\//;

function inTaxonWorksPage(details) {
  const ancestors = details.frameAncestors || [];
  if (!ancestors.length || !TAXONWORKS_PAGE.test(ancestors[ancestors.length - 1].url)) return false;
  return ancestors.every((ancestor) => TAXONWORKS_PAGE.test(ancestor.url) || SCALENET_URL.test(ancestor.url));
}

browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (!inTaxonWorksPage(details)) return {};
    const responseHeaders = [];
    for (const header of details.responseHeaders) {
      const name = header.name.toLowerCase();
      if (name === 'x-frame-options') continue;
      if (name === 'content-security-policy') {
        header.value = header.value
          .split(';')
          .filter((directive) => !/^\s*frame-ancestors\b/i.test(directive))
          .join(';');
        if (!header.value.trim()) continue;
      }
      responseHeaders.push(header);
    }
    return { responseHeaders };
  },
  { urls: ['*://scalenet.info/*', '*://*.scalenet.info/*'], types: ['sub_frame'] },
  ['blocking', 'responseHeaders']
);
