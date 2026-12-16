// Tags floating elements so dark.css can give them a solid background:
// .dakat-surface / .dakat-backdrop / .dakat-bar / .dakat-bg / .dakat-cover-img
(function () {
  if (window.__dakatLoaded) return;
  window.__dakatLoaded = true;

  const domain = location.hostname;
  const CANDIDATES =
    "div, section, article, aside, nav, header, footer, dialog, ul, li, img, thead, " +
    '[role="dialog"], [role="alertdialog"], [role="menu"], [popover]';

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
    const parts = m[1]
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number);
    if (parts.length < 3 || parts.some(Number.isNaN)) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }

  const luminance = ({ r, g, b }) =>
    (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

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

  // Cover <img> behind text: dim it. Normal photos untouched.
  function classifyImg(el, rect, cs) {
    const parent = el.parentElement;
    let cover = false;
    if (
      parent &&
      rect.width >= 240 &&
      rect.height >= 90 &&
      (cs.position === "absolute" || cs.position === "fixed")
    ) {
      const pr = parent.getBoundingClientRect();
      cover =
        rect.width >= pr.width * 0.6 &&
        rect.height >= pr.height * 0.6 &&
        (parent.textContent || "").trim().length > 0;
    }
    el.classList.toggle("dakat-cover-img", cover);
  }

  function classify(el) {
    if (!el || el.nodeType !== 1) return;
    const tagName = el.tagName.toLowerCase();
    if (["html", "body", "script", "style", "link", "svg"].includes(tagName))
      return;

    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 24) {
      el.classList.remove("dakat-bg", "dakat-cover-img");
      return tag(el, null);
    }

    const cs = getComputedStyle(el);
    if (
      cs.display === "none" ||
      cs.visibility === "hidden" ||
      Number(cs.opacity) === 0
    ) {
      el.classList.remove("dakat-bg", "dakat-cover-img");
      return tag(el, null);
    }

    if (tagName === "img") return classifyImg(el, rect, cs);

    // Background image/gradient behind text: dim it.
    el.classList.toggle(
      "dakat-bg",
      cs.backgroundImage !== "none" &&
        rect.width >= 200 &&
        rect.height >= 60 &&
        (el.textContent || "").trim().length > 0,
    );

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

    // Full-screen layer = backdrop, never a solid surface.
    if (floating && coversViewport) {
      if (
        SKIP_RE.test(name) ||
        el.querySelector(":scope > video, :scope > canvas")
      ) {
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
      return tag(el, null);
    }

    // Sticky scrolls over content: always needs a background.
    if (
      (cs.position === "sticky" && rect.width >= 120 && rect.height >= 32) ||
      (cs.position === "fixed" &&
        rect.width >= vw * 0.65 &&
        rect.height >= 32 &&
        rect.height <= 190 &&
        (rect.top <= 2 || rect.bottom >= vh - 2))
    ) {
      return tag(el, "bar");
    }

    let surface = semantic && rect.width >= 100 && rect.height >= 40;

    // Floating + content = surface. Absolute needs one extra signal;
    // fixed floats over the whole page, so size is enough.
    if (
      !surface &&
      floating &&
      rect.width >= 120 &&
      rect.height >= 40 &&
      rect.width <= vw * 0.98 &&
      rect.height <= vh * 0.98 &&
      hasContent(el) &&
      !SKIP_RE.test(name)
    ) {
      const big = rect.width >= 160 && rect.height >= 56;
      const portal = el.parentElement === document.body;
      const bordered =
        parseFloat(cs.borderTopWidth) > 0 &&
        parseFloat(cs.borderTopLeftRadius) > 0;
      const shadowed = cs.boxShadow && !/(^|\s)none(\s|$)/.test(cs.boxShadow);
      surface =
        SURFACE_RE.test(name) ||
        shadowed ||
        z >= 10 ||
        (big && cs.position === "fixed") ||
        (big && portal) ||
        (big && z >= 1) ||
        (big && bordered);
    }

    // Card capture only works before dark.css lands, so keep the verdict.
    if (!surface) {
      if (el.dataset.dakatKeep === "1") {
        surface = true;
      } else {
        const bg = parseColor(cs.backgroundColor);
        if (
          bg &&
          bg.a > 0.85 &&
          luminance(bg) > 0.55 &&
          rect.width >= 180 &&
          rect.width <= Math.min(960, vw * 0.95) &&
          rect.height >= 56 &&
          rect.height <= 420 &&
          (parseFloat(cs.borderTopLeftRadius) > 0 || cs.boxShadow !== "none") &&
          CARD_RE.test(name) &&
          el.querySelectorAll("a, li").length <= 8 &&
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
      if (roots.length > 40) scan(document);
      else roots.forEach(scan);
    }, 120);
  }

  function startWatching() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList")
          m.addedNodes.forEach((n) => scheduleScan(n));
        else scheduleScan(m.target);
      }
    });
    const observe = () =>
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "class",
          "style",
          "hidden",
          "role",
          "aria-modal",
          "open",
        ],
      });
    if (document.documentElement) observe();
    else document.addEventListener("DOMContentLoaded", observe, { once: true });
    window.addEventListener("resize", () => scheduleScan(document), {
      passive: true,
    });
  }

  function enable() {
    if (enabled) return;
    enabled = true;
    startWatching();
    if (document.body) scan(document);
    else
      document.addEventListener("DOMContentLoaded", () => scan(document), {
        once: true,
      });
  }

  function disable() {
    if (!enabled) return;
    enabled = false;
    observer?.disconnect();
    observer = null;
    clearTimeout(scanTimer);
    pending.clear();
    document
      .querySelectorAll(
        ".dakat-surface, .dakat-backdrop, .dakat-bar, .dakat-bg, .dakat-cover-img",
      )
      .forEach((el) => {
        tag(el, null);
        el.classList.remove("dakat-bg", "dakat-cover-img");
        delete el.dataset.dakatKeep;
      });
  }

  // Site report: hostname + element info only, no page text.
  const TAGS = [
    "dakat-surface",
    "dakat-backdrop",
    "dakat-bar",
    "dakat-bg",
    "dakat-cover-img",
  ];

  function describe(el) {
    const classes = [...el.classList]
      .filter((c) => !c.startsWith("dakat-"))
      .slice(0, 4)
      .map((c) => "." + c.slice(0, 40))
      .join("");
    const id = el.id ? "#" + String(el.id).slice(0, 40) : "";
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const bits = [
      `${Math.round(r.width)}x${Math.round(r.height)}`,
      `pos=${cs.position}`,
    ];
    if (cs.zIndex !== "auto") bits.push(`z=${cs.zIndex}`);
    if (cs.backgroundImage !== "none") bits.push("bg-image=yes");
    if (cs.boxShadow !== "none") bits.push("shadow=yes");
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg.a > 0) bits.push(`bg=rgb(${bg.r},${bg.g},${bg.b})`);
    return `${el.tagName.toLowerCase()}${id}${classes} ${bits.join(" ")}`;
  }

  function buildReport(meta = {}) {
    const counts = Object.fromEntries(
      TAGS.map((t) => [
        t.replace("dakat-", ""),
        document.querySelectorAll("." + t).length,
      ]),
    );

    const taggedExamples = [];
    for (const t of TAGS) {
      [...document.querySelectorAll("." + t)]
        .slice(0, 3)
        .forEach((el) =>
          taggedExamples.push(`- ${t.replace("dakat-", "")}: ${describe(el)}`),
        );
    }

    const misses = [...document.querySelectorAll(CANDIDATES)]
      .filter((el) => !TAGS.some((t) => el.classList.contains(t)))
      .map((el) => ({
        el,
        r: el.getBoundingClientRect(),
        cs: getComputedStyle(el),
      }))
      .filter(
        ({ r, cs }) =>
          r.width >= 180 &&
          r.height >= 48 &&
          cs.display !== "none" &&
          cs.visibility !== "hidden" &&
          (cs.backgroundImage !== "none" ||
            cs.position === "fixed" ||
            cs.position === "absolute" ||
            cs.position === "sticky" ||
            cs.boxShadow !== "none" ||
            SURFACE_RE.test(nameOf(el)) ||
            CARD_RE.test(nameOf(el))),
      )
      .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)
      .slice(0, 10)
      .map(({ el }) => `- ${describe(el)}`);

    const frames = [...document.querySelectorAll("iframe")].map((f) => {
      const r = f.getBoundingClientRect();
      let host = "inline/srcdoc";
      try {
        if (f.src) host = new URL(f.src).hostname || host;
      } catch {}
      return `- iframe ${Math.round(r.width)}x${Math.round(r.height)} host=${host}`;
    });

    const shadowHosts = [...document.querySelectorAll("*")].filter(
      (el) => el.shadowRoot,
    );

    const s = meta.settings || settings;
    return [
      "DakAt site report",
      `Site: ${domain} (URL path/query omitted)`,
      `DakAt: v${meta.version || "?"} · enabled on this site: ${enabled ? "yes" : "no"}`,
      `Settings: theme=${s.theme} style=${s.style} primary=${s.primary || "auto"}`,
      `Viewport: ${window.innerWidth}x${window.innerHeight}`,
      `Tagged: ${Object.entries(counts)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ")}`,
      `Iframes: ${frames.length} (DakAt does not run inside iframes yet)`,
      `Shadow DOM hosts: ${shadowHosts.length} (shadow content is not tagged yet)`,
      "",
      "Tagged examples:",
      ...(taggedExamples.length ? taggedExamples : ["- none"]),
      "",
      "Largest untagged elements (possible misses):",
      ...(misses.length ? misses : ["- none"]),
      ...(frames.length ? ["", "Iframes:", ...frames.slice(0, 8)] : []),
      ...(shadowHosts.length
        ? [
            "",
            "Shadow hosts:",
            ...shadowHosts.slice(0, 5).map((el) => `- ${describe(el)}`),
          ]
        : []),
      "",
      "No page text, URL path, or form values are included in this report.",
    ].join("\n");
  }

  function send(action, extra = {}) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ action, ...extra }, (response) => {
        void chrome.runtime.lastError;
        resolve(response);
      });
    });
  }

  // Popup messages. Enable scans before CSS is injected.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "dakat-ping") {
      sendResponse({ ok: true, enabled });
    } else if (msg.action === "dakat-report") {
      sendResponse({ ok: true, report: buildReport(msg) });
    } else if (msg.action === "dakat-set-enabled") {
      if (msg.enabled) enable();
      else disable();
      sendResponse({ ok: true });
    }
  });

  // Sync toggle/settings across tabs.
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "sync") return;

    if (changes[domain]) {
      const on = !!changes[domain].newValue;
      if (on && !enabled) {
        enable();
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
          PRIMARY_KEY in changes ? changes[PRIMARY_KEY].newValue : from.primary,
      });
      if (enabled) await send("swapSettingsCss", { from, to: settings });
    }
  });

  chrome.storage.sync.get(
    [domain, THEME_KEY, STYLE_KEY, PRIMARY_KEY],
    (data) => {
      settings = normalizeSettings(data);
      if (data[domain]) {
        enable();
        send("injectCSS");
      }
    },
  );
})();
