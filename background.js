// Background tasks for the in-page ScaleNet pane: fetching ScaleNet pages for
// the compare panel, relaying alignment messages, toggling the pane from the
// toolbar button, and allowing scalenet.info to be displayed inside a frame.

const SCALENET_URL = /^https?:\/\/(?:www\.)?scalenet\.info\//;

browser.runtime.onMessage.addListener((message, sender) => {
  // Alignment messages pass between the TaxonWorks page and the ScaleNet
  // frame inside it; relay them to every frame of the same tab.
  if ((message.type === 'align' || message.type === 'align-request') && sender.tab) {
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

browser.browserAction.onClicked.addListener(() => {
  browser.storage.local.get({ pane: true }).then(({ pane }) => browser.storage.local.set({ pane: !pane }));
});

// Lets scalenet.info be displayed in the pane's frame. Firefox only passes a
// frame's request to this listener when the extension has host permission for
// the page containing the frame as well, hence the TaxonWorks hosts in the
// manifest permissions.
browser.webRequest.onHeadersReceived.addListener(
  (details) => {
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
