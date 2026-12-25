// Element picker, injected at the start of <head> by the preview proxy.
// Inert until Kaimu's own window sends {type:"kaimu:pick", on:true}.
(function () {
  if (window === window.parent || window.__kaimuPick) return;
  window.__kaimuPick = true;

  // The only pages allowed to drive the picker: the app, and its dev server.
  var HOST = /^(tauri:\/\/localhost|https?:\/\/tauri\.localhost|http:\/\/localhost:1420)$/;

  // Astro's dev server annotates every element with its source position, but
  // the Astro dev toolbar strips the attributes once it loads. Record them
  // while the document is still being parsed.
  var sources = new WeakMap();
  function record(el) {
    var file = el.getAttribute("data-astro-source-file");
    // Library components are not the user's to edit; use what contains them.
    if (file && !/[\\/]node_modules[\\/]/.test(file)) sources.set(el, { file: file, loc: el.getAttribute("data-astro-source-loc") || "" });
  }
  new MutationObserver(function (records) {
    records.forEach(function (r) {
      r.addedNodes.forEach(function (node) {
        if (node.nodeType !== 1 || sources.has(node)) return;
        record(node);
        node.querySelectorAll("[data-astro-source-file]").forEach(record);
      });
    });
  }).observe(document, { childList: true, subtree: true });

  var active = false, box = null, host = null, current = null;

  // Nearest element with a known source; the element itself when none has one.
  function pickable(target) {
    for (var el = target; el; el = el.parentElement) if (sources.has(el)) return el;
    return target;
  }
  function isPage(target) {
    return target && target.nodeType === 1 && target.tagName !== "ASTRO-DEV-TOOLBAR";
  }

  // Rules that apply to the element, with the source file Vite recorded.
  function matchingRules(el) {
    var out = [];
    function walk(rules, file) {
      for (var i = 0; i < rules.length && out.length < 200; i++) {
        var rule = rules[i];
        if (rule.selectorText === undefined) {
          if (rule.cssRules) walk(rule.cssRules, file);
          continue;
        }
        try {
          if (el.matches(rule.selectorText)) out.push({ file: file, selector: rule.selectorText });
        } catch (_) { /* selector this browser cannot match */ }
      }
    }
    for (var i = 0; i < document.styleSheets.length; i++) {
      var node = document.styleSheets[i].ownerNode;
      var id = node && node.getAttribute && node.getAttribute("data-vite-dev-id");
      if (id) walk(document.styleSheets[i].cssRules, id.split("?")[0]);
    }
    return out;
  }

  function draw(el) {
    current = el;
    if (!el) { if (box) box.style.display = "none"; return; }
    if (!box) {
      box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:2px solid #007df0;background:rgba(0,125,240,.08);border-radius:2px";
    }
    if (!box.isConnected) document.documentElement.appendChild(box);
    var r = el.getBoundingClientRect();
    box.style.display = "block";
    box.style.left = r.left + "px";
    box.style.top = r.top + "px";
    box.style.width = r.width + "px";
    box.style.height = r.height + "px";
  }

  function swallow(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  // Outline exactly what was hit, even when its source is a parent's.
  function onMove(e) { draw(isPage(e.target) ? e.target : null); }
  function onScroll() { if (current) draw(current); }
  function onKey(e) {
    if (e.key !== "Escape") return;
    swallow(e);
    stop();
    window.parent.postMessage({ type: "kaimu:pick-cancel" }, host);
  }
  function onClick(e) {
    swallow(e);
    if (!isPage(e.target)) return;
    var hit = e.target, el = pickable(hit);
    var css = matchingRules(hit);
    var source = sources.get(el);
    stop();
    window.parent.postMessage({
      type: "kaimu:picked",
      file: source ? source.file : null,
      loc: source ? source.loc : null,
      tag: el.tagName.toLowerCase(),
      className: (el.getAttribute("class") || "").slice(0, 1000),
      text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200),
      inner: hit === el ? null : { tag: hit.tagName.toLowerCase(), alt: hit.getAttribute("alt") || "" },
      css: css,
    }, host);
  }

  var LISTENERS = [
    ["mousemove", onMove], ["click", onClick], ["keydown", onKey], ["scroll", onScroll],
    ["pointerdown", swallow], ["mousedown", swallow], ["pointerup", swallow],
    ["mouseup", swallow], ["dblclick", swallow], ["submit", swallow],
  ];
  function start() {
    if (active) return;
    active = true;
    LISTENERS.forEach(function (l) { window.addEventListener(l[0], l[1], true); });
    document.documentElement.style.cursor = "crosshair";
  }
  function stop() {
    if (!active) return;
    active = false;
    LISTENERS.forEach(function (l) { window.removeEventListener(l[0], l[1], true); });
    document.documentElement.style.cursor = "";
    draw(null);
  }

  window.addEventListener("message", function (e) {
    if (e.source !== window.parent || !HOST.test(e.origin)) return;
    if (!e.data || e.data.type !== "kaimu:pick") return;
    host = e.origin;
    if (e.data.on) start(); else stop();
  });
  // A reload lands here with the picker off; Kaimu answers if it was on.
  window.parent.postMessage({ type: "kaimu:ready" }, "*");
})();
