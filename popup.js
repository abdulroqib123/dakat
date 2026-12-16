const CSS_FILE = "dark.css";

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function getDomain(url) {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const toggle = document.getElementById("toggle");
  const errorNote = document.getElementById("error");
  const tab = await getCurrentTab();
  const domain = getDomain(tab?.url);

  if (domain) {
    document.getElementById("domain-label").textContent = `Dark mode for ${domain}`;
  }

  const stored = await chrome.storage.sync.get([
    domain, THEME_KEY, STYLE_KEY, PRIMARY_KEY
  ]);
  let settings = normalizeSettings(stored);
  toggle.checked = !!stored[domain];

  // Is the content script alive in this tab? If yes, it applies setting
  // changes itself via storage.onChanged (in every tab). If not — page
  // loaded before DakAt was installed — the popup swaps CSS directly.
  let hasContentScript = false;
  try {
    const reply = await chrome.tabs.sendMessage(tab.id, { action: "dakat-ping" });
    hasContentScript = !!reply?.ok;
  } catch {}

  async function swapSettingsCssDirectly(from, to) {
    const target = { tabId: tab.id };
    try {
      await chrome.scripting.removeCSS({ target, css: settingsCss(from) });
    } catch {}
    await chrome.scripting.insertCSS({ target, css: settingsCss(to) });
  }

  // Persist a settings change; storage.onChanged fans it out to all tabs.
  async function applySettings(patch) {
    const from = settings;
    settings = { ...settings, ...patch };
    refreshUI();
    await chrome.storage.sync.set({
      [THEME_KEY]: settings.theme,
      [STYLE_KEY]: settings.style,
      [PRIMARY_KEY]: settings.primary
    });
    if (!hasContentScript && toggle.checked) {
      try {
        await swapSettingsCssDirectly(from, settings);
      } catch {}
    }
  }

  // --- Theme swatches -------------------------------------------------
  const themeList = document.getElementById("themes");
  for (const [id, t] of Object.entries(THEMES)) {
    const btn = document.createElement("button");
    btn.className = "swatch";
    btn.dataset.id = id;
    btn.title = t.name;
    btn.style.background =
      `linear-gradient(135deg, ${t.preview[0]} 50%, ${t.preview[1]} 50%)`;
    btn.addEventListener("click", () => applySettings({ theme: id }));
    themeList.append(btn);
  }

  // --- Style chips ----------------------------------------------------
  const styleList = document.getElementById("styles");
  for (const [id, s] of Object.entries(STYLES)) {
    const btn = document.createElement("button");
    btn.className = "style-chip";
    btn.dataset.id = id;
    btn.title = s.hint;
    const shape = document.createElement("span");
    shape.className = "shape";
    shape.style.borderRadius = s.vars["--radius-btn"] || "6px";
    shape.style.boxShadow = s.vars["--shadow-btn"] || "none";
    btn.append(shape, document.createTextNode(s.name));
    btn.addEventListener("click", () => applySettings({ style: id }));
    styleList.append(btn);
  }

  // --- Primary color --------------------------------------------------
  const presetList = document.getElementById("presets");
  for (const hex of PRIMARY_PRESETS) {
    const btn = document.createElement("button");
    btn.className = "preset";
    btn.dataset.hex = hex;
    btn.title = hex;
    btn.style.background = hex;
    btn.addEventListener("click", () => applySettings({ primary: hex }));
    presetList.append(btn);
  }

  const picker = document.getElementById("primary-picker");
  let pickerTimer = null;
  picker.addEventListener("input", () => {
    // Preview instantly, persist (and restyle the page) once it settles.
    refreshUI(picker.value);
    clearTimeout(pickerTimer);
    pickerTimer = setTimeout(() => applySettings({ primary: picker.value }), 150);
  });

  document
    .getElementById("primary-reset")
    .addEventListener("click", () => applySettings({ primary: null }));

  function refreshUI(previewPrimary) {
    const primary = previewPrimary || effectivePrimary(settings);
    document.documentElement.style.setProperty("--primary", primary);
    // Style shadows reference --color-primary (same name as in dark.css).
    document.documentElement.style.setProperty("--color-primary", primary);
    themeList.querySelectorAll(".swatch").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.id === settings.theme));
    styleList.querySelectorAll(".style-chip").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.id === settings.style));
    presetList.querySelectorAll(".preset").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.hex === settings.primary));
    document
      .getElementById("primary-reset")
      .setAttribute("aria-pressed", settings.primary === null);
    if (document.activeElement !== picker) picker.value = primary;

    const preview = document.getElementById("preview");
    const styleVars = STYLES[settings.style].vars;
    preview.style.background = primary;
    preview.style.color = contrastText(primary);
    preview.style.borderRadius = styleVars["--radius-btn"] || "6px";
    preview.style.boxShadow = styleVars["--shadow-btn"] || "none";
  }
  refreshUI();

  // --- Dark mode toggle ----------------------------------------------
  if (!domain) {
    toggle.disabled = true;
    errorNote.hidden = false;
    return;
  }

  toggle.addEventListener("change", async () => {
    const enabled = toggle.checked;
    const target = { tabId: tab.id };
    errorNote.hidden = true;

    try {
      if (enabled) {
        // Tag floating panels first, while their original backgrounds
        // are still readable, then inject the stylesheet.
        if (hasContentScript) {
          await chrome.tabs.sendMessage(tab.id, {
            action: "dakat-set-enabled",
            enabled: true
          });
        }
        await chrome.scripting.insertCSS({ target, files: [CSS_FILE] });
        await chrome.scripting.insertCSS({ target, css: settingsCss(settings) });
      } else {
        await chrome.scripting.removeCSS({ target, files: [CSS_FILE] });
        try {
          await chrome.scripting.removeCSS({ target, css: settingsCss(settings) });
        } catch {}
        if (hasContentScript) {
          await chrome.tabs.sendMessage(tab.id, {
            action: "dakat-set-enabled",
            enabled: false
          });
        }
      }
      // Other open tabs pick this up via storage.onChanged; this tab is
      // already in the right state, so its listener no-ops.
      await chrome.storage.sync.set({ [domain]: enabled });
    } catch {
      toggle.checked = !enabled;
      errorNote.hidden = false;
    }
  });
});
