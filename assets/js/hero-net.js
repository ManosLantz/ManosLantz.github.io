/* Drifting particle network behind the hero: dots that wander slowly, link to
   near neighbours, and reach for the cursor. Plain canvas, no library.
   Pauses when the tab is hidden or the hero is scrolled away. With
   prefers-reduced-motion it draws one still frame instead of animating. */
(function () {
  var canvas = document.getElementById("hero-net");
  var hero = document.querySelector(".hero");
  if (!canvas || !hero || !canvas.getContext) { return; }
  var ctx = canvas.getContext("2d");
  var mq = function (q) { return window.matchMedia ? window.matchMedia(q) : null; };
  var reduceMotion = mq("(prefers-reduced-motion: reduce)");
  var reduce = !!(reduceMotion && reduceMotion.matches);

  var LINK = 130;   /* px: link particles closer than this */
  var GRAB = 170;   /* px: link the cursor to particles closer than this */
  var SPEED = 0.22; /* px per frame */
  var W = 0, H = 0, dpr = 1;
  var particles = [];
  var mouse = { x: -1e4, y: -1e4 };
  var raf = null, visible = true;
  var colors = { node: [0, 0, 0], link: [0, 0, 0] };

  function hexToRgb(h) {
    h = h.trim().replace("#", "");
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }
  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    colors.node = hexToRgb(cs.getPropertyValue("--accent") || "#1F5C99");
    colors.link = hexToRgb(cs.getPropertyValue("--muted") || "#5E6166");
  }
  function spawn() {
    var a = Math.random() * Math.PI * 2, s = SPEED * (0.5 + Math.random());
    return { x: Math.random() * W, y: Math.random() * H, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: 1.2 + Math.random() * 1.6 };
  }
  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = document.documentElement.clientWidth;
    H = Math.round(hero.getBoundingClientRect().bottom + window.pageYOffset + 24);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var target = Math.max(18, Math.min(60, Math.round(W * H / 12000)));
    while (particles.length < target) { particles.push(spawn()); }
    particles.length = target;
  }
  function step() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      p.x += p.vx; p.y += p.vy;
      if (p.x < -12) { p.x = W + 12; } else if (p.x > W + 12) { p.x = -12; }
      if (p.y < -12) { p.y = H + 12; } else if (p.y > H + 12) { p.y = -12; }
    }
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = 1;
    var i, j, p, q, dx, dy, d;
    for (i = 0; i < particles.length; i++) {
      p = particles[i];
      for (j = i + 1; j < particles.length; j++) {
        q = particles[j];
        dx = p.x - q.x; dy = p.y - q.y; d = Math.sqrt(dx * dx + dy * dy);
        if (d < LINK) {
          ctx.strokeStyle = rgba(colors.link, (1 - d / LINK) * 0.28);
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        }
      }
      dx = p.x - mouse.x; dy = p.y - mouse.y; d = Math.sqrt(dx * dx + dy * dy);
      if (d < GRAB) {
        ctx.strokeStyle = rgba(colors.node, (1 - d / GRAB) * 0.45);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(mouse.x, mouse.y); ctx.stroke();
      }
    }
    ctx.fillStyle = rgba(colors.node, 0.55);
    for (i = 0; i < particles.length; i++) {
      p = particles[i];
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
  }
  function frame() { step(); draw(); raf = requestAnimationFrame(frame); }
  function start() { if (!raf && !reduce && !document.hidden && visible) { raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  function onChange(m, fn) { if (!m) { return; } if (m.addEventListener) { m.addEventListener("change", fn); } else if (m.addListener) { m.addListener(fn); } }

  readColors();
  size();
  draw();
  start();

  window.addEventListener("resize", debounce(function () { size(); draw(); }, 150));
  window.addEventListener("mousemove", function (e) {
    var r = canvas.getBoundingClientRect();
    mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
    if (reduce) { draw(); }
  });
  document.addEventListener("mouseleave", function () { mouse.x = -1e4; mouse.y = -1e4; if (reduce) { draw(); } });
  document.addEventListener("visibilitychange", function () { if (document.hidden) { stop(); } else { start(); } });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; if (visible) { start(); } else { stop(); } }).observe(canvas);
  }
  if ("MutationObserver" in window) {
    new MutationObserver(function () { readColors(); if (reduce) { draw(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  onChange(mq("(prefers-color-scheme: dark)"), function () { readColors(); if (reduce) { draw(); } });
  onChange(reduceMotion, function (e) { reduce = e.matches; if (reduce) { stop(); draw(); } else { start(); } });
})();
