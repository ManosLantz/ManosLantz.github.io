/* Theme toggle (remembers the choice) and the email copy button. */
(function () {
  var KEY = "theme";
  var root = document.documentElement;
  var stored = null;
  try { stored = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
  if (stored === "light" || stored === "dark") { root.setAttribute("data-theme", stored); }

  /* The name fades in after the landscape rises (hero-descent.js adds intro-done).
     If that script never runs, the name shows anyway. */
  if (!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    root.classList.add("intro");
    setTimeout(function () { root.classList.add("intro-done"); }, 2600);
  }

  function isDark() {
    var t = root.getAttribute("data-theme");
    if (t === "dark" || t === "light") { return t === "dark"; }
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function initToggle() {
    var btn = document.getElementById("theme-toggle");
    if (!btn) { return; }
    btn.setAttribute("aria-pressed", String(isDark()));
    btn.addEventListener("click", function () {
      var next = isDark() ? "light" : "dark";
      root.setAttribute("data-theme", next);
      btn.setAttribute("aria-pressed", String(next === "dark"));
      try { localStorage.setItem(KEY, next); } catch (e) { /* storage blocked */ }
    });
  }

  function initCopy() {
    var btn = document.getElementById("copy-email");
    var status = document.getElementById("copy-status");
    if (!btn) { return; }
    btn.addEventListener("click", function () {
      var text = btn.getAttribute("data-copy") || "";
      var report = function (msg) {
        if (!status) { return; }
        status.textContent = msg;
        setTimeout(function () { status.textContent = ""; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { report("Copied"); }, function () { report("Could not copy"); });
      } else {
        report("Could not copy");
      }
    });
  }

  function init() { initToggle(); initCopy(); }
  if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", init); } else { init(); }
})();
