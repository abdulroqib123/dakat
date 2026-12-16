importScripts("themes.js");

const CSS_FILE = "dark.css";

async function currentSettings() {
  const data = await chrome.storage.sync.get([THEME_KEY, STYLE_KEY, PRIMARY_KEY]);
  return normalizeSettings(data);
}

async function inject(tabId) {
  const target = { tabId };
  await chrome.scripting.insertCSS({ target, files: [CSS_FILE] });
  await chrome.scripting.insertCSS({ target, css: settingsCss(await currentSettings()) });
}

async function remove(tabId) {
  const target = { tabId };
  try {
    await chrome.scripting.removeCSS({ target, files: [CSS_FILE] });
  } catch {}
  try {
    await chrome.scripting.removeCSS({ target, css: settingsCss(await currentSettings()) });
  } catch {}
}

// Remove the old settings rule, insert the new one.
// removeCSS needs the exact string that was inserted.
async function swap(tabId, from, to) {
  const target = { tabId };
  try {
    await chrome.scripting.removeCSS({ target, css: settingsCss(from) });
  } catch {}
  await chrome.scripting.insertCSS({ target, css: settingsCss(to) });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (tabId == null) return;

  const actions = {
    injectCSS: () => inject(tabId),
    removeCSS: () => remove(tabId),
    swapSettingsCss: () => swap(tabId, msg.from, msg.to)
  };
  if (!actions[msg.action]) return;

  actions[msg.action]()
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: String(error) }));
  return true; // keep the message channel open for the async reply
});
