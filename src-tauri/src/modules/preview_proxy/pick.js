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
    if (file) sources.set(el, { file: file, loc: el.getAttribute("data-astro-source-loc") || "" });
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
    if (!target || target.nodeType !== 1 || target.tagName === "ASTRO-DEV-TOOLBAR") return null;
    for (var el = target; el; el = el.parentElement) if (sources.has(el)) return el;
    return target;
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
  function onMove(e) { draw(pickable(e.target)); }
  function onScroll() { if (current) draw(current); }
  function onKey(e) {
    if (e.key !== "Escape") return;
    swallow(e);
    stop();
    window.parent.postMessage({ type: "kaimu:pick-cancel" }, host);
  }
  function onClick(e) {
    swallow(e);
    var el = pickable(e.target);
    if (!el) return;
    var source = sources.get(el);
    stop();
    window.parent.postMessage({
      type: "kaimu:picked",
      file: source ? source.file : null,
      loc: source ? source.loc : null,
      tag: el.tagName.toLowerCase(),
      className: (el.getAttribute("class") || "").slice(0, 1000),
      text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200),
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
