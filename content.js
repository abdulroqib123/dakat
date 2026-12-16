// DakAt content script.
//
// The modal problem: dark.css makes every background transparent so layout
// divs don't block the page — but that also makes modal/dropdown divs
// see-through, so page content shows through them.
//
// The fix is NOT to paint all divs. This script watches the page and tags
// only the divs that are actually floating above the content:
//
//   .dakat-surface   modal, dialog, dropdown, drawer, toast, popover...
//   .dakat-backdrop  the dimmed layer behind a modal
//   .dakat-bar       sticky/fixed header or footer bar
//
// dark.css gives those three classes a solid background. Everything else
// stays transparent, exactly as before.
(function () {
  if (window.__dakatLoaded) return;
  window.__dakatLoaded = true;

  const domain = location.hostname;
  const CANDIDATES =
    'div, section, article, aside, nav, header, footer, dialog, ul, ' +
    '[role="dialog"], [role="alertdialog"], [role="menu"], [popover]';

  // Names frameworks give to floating panels.
  const SURFACE_RE =
    /(modal|dialog|popup|popover|dropdown|drawer|sheet|toast|tooltip|lightbox|menu|overlay[-_]?(content|panel|card|box))/i;
  const BACKDROP_RE =
    /(backdrop|scrim|overlay|mask|modal[-_]?(bg|background|wrapper|container|root))/i;
  const CARD_RE = /(card|panel|tile|box)/i;
  const SKIP_RE = /(player|video|canvas|game|map)/i;

  let enabled = false;
  let observer = null;
  let settings = normalizeSettings({});
  const pending = new Set();
  let scanTimer = null;

  const nameOf = (el) =>
    `${el.id || ""} ${typeof el.className === "string" ? el.className : ""}`;

  function parseColor(value) {
    const m = /rgba?\(([^)]+)\)/.exec(value || "");
    if (!m) return null;
    const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some(Number.isNaN)) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }

  const luminance = ({ r, g, b }) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

  function tag(el, kind) {
    el.classList.toggle("dakat-surface", kind === "surface");
    el.classList.toggle("dakat-backdrop", kind === "backdrop");
    el.classList.toggle("dakat-bar", kind === "bar");
  }

  function hasContent(el) {
    return (
      (el.textContent || "").trim().length > 0 ||
      el.querySelector("button, a, input, select, textarea, [role='button']")
    );
  }

  // The card inside a full-screen modal wrapper, if there is one.
  function prominentChild(el, vw, vh) {
    let best = null;
    let bestArea = 0;
    for (const child of el.children) {
      const r = child.getBoundingClientRect();
      if (r.width < 200 || r.height < 80) continue;
      if (r.width >= vw * 0.92 || r.height >= vh * 0.92) continue;
      if (r.width * r.height > bestArea && hasContent(child)) {
        best = child;
        bestArea = r.width * r.height;
      }
    }
    return best;
  }

  function classify(el) {
    if (!el || el.nodeType !== 1) return;
    const tagName = el.tagName.toLowerCase();
    if (["html", "body", "script", "style", "link", "svg", "img"].includes(tagName)) return;

    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 24) return tag(el, null);

    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) {
      return tag(el, null);
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const name = nameOf(el);
    const role = el.getAttribute("role");
    const semantic =
      tagName === "dialog" ||
      role === "dialog" ||
      role === "alertdialog" ||
      role === "menu" ||
      role === "listbox" ||
      role === "tooltip" ||
      el.getAttribute("aria-modal") === "true" ||
      el.hasAttribute("popover");
    const floating = cs.position === "fixed" || cs.position === "absolute";
    const z = parseInt(cs.zIndex, 10) || 0;
    const coversViewport = rect.width >= vw * 0.92 && rect.height >= vh * 0.92;

    // Full-screen fixed layer: a modal backdrop (maybe wrapping the card),
    // never a surface itself — painting it solid would hide the page.
    if (floating && coversViewport) {
      if (SKIP_RE.test(name) || el.querySelector(":scope > video, :scope > canvas")) {
        return tag(el, null);
      }
      const child = prominentChild(el, vw, vh);
      if (child && (BACKDROP_RE.test(name) || semantic || z >= 100)) {
        tag(el, "backdrop");
        child.dataset.dakatKeep = "1";
        tag(child, "surface");
        return;
      }
      if (BACKDROP_RE.test(name)) return tag(el, "backdrop");
      if (semantic) return tag(el, "surface");
      return tag(el, null); // app shell, splash screen, etc. — leave it
    }

    // Sticky/fixed header or footer bar scrolling over content.
    if (
      (cs.position === "sticky" || cs.position === "fixed") &&
      rect.width >= vw * 0.65 &&
      rect.height >= 32 &&
      rect.height <= 190 &&
      (rect.top <= 2 || rect.bottom >= vh - 2)
    ) {
      return tag(el, "bar");
    }

    let surface = semantic && rect.width >= 100 && rect.height >= 40;

    if (!surface && floating && rect.width >= 120 && rect.height >= 40 &&
        rect.width <= vw * 0.98 && rect.height <= vh * 0.98 && hasContent(el)) {
      surface =
        SURFACE_RE.test(name) ||
        (z >= 100 && rect.width >= 160 && rect.height >= 60) ||
        (z >= 10 && cs.boxShadow !== "none");
    }

    // Cards/panels that had their own light background before dark.css
    // made everything transparent. Only visible on the scan that runs
    // before the CSS is injected (toggling on, or another tab enabling),
    // so remember the verdict — afterwards the background reads transparent.
    if (!surface) {
      if (el.dataset.dakatKeep === "1") {
        surface = true;
      } else {
        const bg = parseColor(cs.backgroundColor);
        if (
          bg && bg.a > 0.85 && luminance(bg) > 0.55 &&
          rect.width >= 180 && rect.width <= Math.min(960, vw * 0.95) &&
          rect.height >= 56 && rect.height <= vh * 1.2 &&
          (parseFloat(cs.borderTopLeftRadius) > 0 || cs.boxShadow !== "none") &&
          (CARD_RE.test(name) || floating) &&
          !el.parentElement?.closest(".dakat-surface")
        ) {
          el.dataset.dakatKeep = "1";
          surface = true;
        }
      }
    }

    tag(el, surface ? "surface" : null);
  }

  function scan(root) {
    if (!enabled || !root) return;
    if (root.nodeType === 1 && root.matches?.(CANDIDATES)) classify(root);
    root.querySelectorAll?.(CANDIDATES).forEach(classify);
  }

  function scheduleScan(root) {
    if (root) pending.add(root);
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      const roots = [...pending];
      pending.clear();
      // A flood of mutations is cheaper as one full scan.
      if (roots.length > 40) scan(document);
      else roots.forEach(scan);
    }, 120);
  }

  function startWatching() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList") m.addedNodes.forEach((n) => scheduleScan(n));
        else scheduleScan(m.target); // class/style/hidden changed: may open a modal
      }
    });
    const observe = () =>
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "role", "aria-modal", "open"]
      });
    if (document.documentElement) observe();
    else document.addEventListener("DOMContentLoaded", observe, { once: true });
    window.addEventListener("resize", () => scheduleScan(document), { passive: true });
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    startWatching();
    if (document.body) scan(document);
    else document.addEventListener("DOMContentLoaded", () => scan(document), { once: true });
  }

  function disable() {
    if (!enabled) return;
    enabled = false;
    observer?.disconnect();
    observer = null;
    clearTimeout(scanTimer);
    pending.clear();
    document
      .querySelectorAll(".dakat-surface, .dakat-backdrop, .dakat-bar")
      .forEach((el) => {
        tag(el, null);
        delete el.dataset.dakatKeep;
      });
  }

  function send(action, extra = {}) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ action, ...extra }, (response) => {
        void chrome.runtime.lastError; // restricted pages simply don't answer
        resolve(response);
      });
    });
  }

  // Popup toggle: scan BEFORE the CSS lands so original card backgrounds
  // are still readable, then let the popup inject/remove the stylesheet.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "dakat-ping") {
      sendResponse({ ok: true, enabled });
    } else if (msg.action === "dakat-set-enabled") {
      if (msg.enabled) enable();
      else disable();
      sendResponse({ ok: true });
    }
  });

  // Keep every open tab in sync: toggling or restyling in one place
  // applies everywhere, not just the tab the popup was opened on.
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "sync") return;

    if (changes[domain]) {
      const on = !!changes[domain].newValue;
      if (on && !enabled) {
        enable(); // scan first, while backgrounds are still original
        await send("injectCSS");
      } else if (!on && enabled) {
        await send("removeCSS");
        disable();
      }
      return;
    }

    if (changes[THEME_KEY] || changes[STYLE_KEY] || changes[PRIMARY_KEY]) {
      const from = settings;
      settings = normalizeSettings({
        [THEME_KEY]: changes[THEME_KEY]?.newValue ?? from.theme,
        [STYLE_KEY]: changes[STYLE_KEY]?.newValue ?? from.style,
        [PRIMARY_KEY]:
          PRIMARY_KEY in changes ? changes[PRIMARY_KEY].newValue : from.primary
      });
      if (enabled) await send("swapSettingsCss", { from, to: settings });
    }
  });

  chrome.storage.sync.get([domain, THEME_KEY, STYLE_KEY, PRIMARY_KEY], (data) => {
    settings = normalizeSettings(data);
    if (data[domain]) {
      enable();
      send("injectCSS");
    }
  });
})();
