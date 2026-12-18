/* Loss landscape behind the header and hero.
   A contour map of a made up loss surface, new on every visit. Click or tap
   anywhere on it, or press "Drop a ball", and three optimisers start from that
   point and race downhill on the same noisy gradients: SGD, SGD with momentum,
   and Adam. The legend in the hero shows each one's loss as it goes.
   Colours come from the --land-* and --opt-* custom properties, so both themes
   restyle it. With reduced motion nothing animates: each race is drawn complete.
   Set data-seed on the canvas to get the same landscape every time. */
(function () {
  "use strict";
  var canvas = document.getElementById("hero-land");
  var hero = document.querySelector(".hero");
  if (!canvas || !hero || !canvas.getContext) { return; }
  var ctx = canvas.getContext("2d");
  var base = document.createElement("canvas");
  var bctx = base.getContext("2d");
  var mq = function (q) { return window.matchMedia ? window.matchMedia(q) : null; };
  var reduceMotion = mq("(prefers-reduced-motion: reduce)");
  var reduce = !!(reduceMotion && reduceMotion.matches);

  var CELL = 6;              /* px per grid cell for the contours */
  var LEVELS = 22;           /* contour lines; every 4th is an index line */
  var MAX_STEPS = 650;       /* optimiser steps per race */
  var STEPS_PER_SEC = 50;    /* animation speed */
  var HOLD = 3000;           /* ms a finished race stays */
  var FADE = 1500;           /* ms it takes to fade */
  var IDLE = 2400;           /* ms with no race before one starts by itself */
  var MAX_RACES = 3;
  var NOISE = 0.35;          /* gradient noise, the same sample for all three */
  var OPTS = ["sgd", "momentum", "adam"];

  var W = 0, H = 0, A = 1, dpr = 1;
  var feats = [], grid = null, nx = 0, ny = 0, fmin = 0, fspan = 1, minAt = null;
  var colors = {}, races = [], raf = null, visible = true, lastRaceEnd = 0, lastLegend = 0;
  var seed = parseInt(canvas.getAttribute("data-seed"), 10);
  if (!(seed > 0)) { seed = 1 + Math.floor(Math.random() * 2147483000); }

  function rng() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function gauss() {
    var u = 1 - Math.random(), v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function hexToRgb(h) {
    h = h.trim().replace("#", "");
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a.toFixed(3) + ")"; }
  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    var v = function (n) { return cs.getPropertyValue(n).trim(); };
    colors = {
      bg: hexToRgb(v("--bg") || "#F3F5F8"),
      text: hexToRgb(v("--text") || "#131C2E"),
      ramp: (v("--land-ramp") || "#1D3F6E, #C9C25A").split(",").map(hexToRgb),
      line: parseFloat(v("--land-line")) || 0.5,
      fill: parseFloat(v("--land-fill")) || 0,
      opt: { sgd: hexToRgb(v("--opt-sgd") || "#E5484D"), momentum: hexToRgb(v("--opt-momentum") || "#E8900C"), adam: hexToRgb(v("--opt-adam") || "#131C2E") }
    };
  }
  function ramp(t) {
    var r = colors.ramp, n = r.length - 1;
    t = Math.max(0, Math.min(1, t)) * n;
    var i = Math.min(n - 1, Math.floor(t)), f = t - i, a = r[i], b = r[i + 1];
    return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
  }

  /* The surface. A soft bowl keeps the balls on screen. Wells make minima,
     bumps make ridges and saddles. Each Gaussian is stretched and turned, so
     there are long narrow valleys where the three optimisers part ways.
     Positions are stored as fractions of the canvas, so a resize keeps the look. */
  function makeFeatures() {
    feats = [];
    var wells = 4, bumps = 5, i;
    for (i = 0; i < wells; i++) {
      feats.push({
        fx: (i + 0.15 + rng() * 0.7) / wells, fy: 0.12 + rng() * 0.55,
        h: -(i === 0 ? 1.15 : 0.45 + rng() * 0.45),
        sx: 0.16 + rng() * 0.22, sy: 0.07 + rng() * 0.12, th: rng() * Math.PI
      });
    }
    for (i = 0; i < bumps; i++) {
      feats.push({
        fx: rng(), fy: rng() * 0.8,
        h: 0.35 + rng() * 0.45,
        sx: 0.1 + rng() * 0.18, sy: 0.08 + rng() * 0.14, th: rng() * Math.PI
      });
    }
    feats.forEach(function (g) { g.c = Math.cos(g.th); g.s = Math.sin(g.th); });
  }
  /* World coordinates: y runs from -1 at the top to 1 at the bottom, x from -A to A. */
  function f(x, y, out) {
    var val = 0.16 * (x * x / Math.max(1, A * A) + y * y), gx = 0.32 * x / Math.max(1, A * A), gy = 0.32 * y;
    for (var i = 0; i < feats.length; i++) {
      var g = feats[i], dx = x - g.x, dy = y - g.y;
      var u = g.c * dx + g.s * dy, v = -g.s * dx + g.c * dy;
      var iu = u / (g.sx * g.sx), iv = v / (g.sy * g.sy);
      var e = g.h * Math.exp(-0.5 * (u * iu + v * iv));
      val += e;
      if (out) {
        gx -= e * (iu * g.c - iv * g.s);
        gy -= e * (iu * g.s + iv * g.c);
      }
    }
    if (out) { out[0] = gx; out[1] = gy; }
    return val;
  }
  function toWorld(px, py) { return [(px / W * 2 - 1) * A, py / H * 2 - 1]; }
  function toPx(x, y) { return [(x / A + 1) * W / 2, (y + 1) * H / 2]; }
  function loss(x, y) { return (f(x, y) - fmin) / fspan; }

  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = document.documentElement.clientWidth;
    H = Math.round(hero.getBoundingClientRect().bottom + window.pageYOffset + 24);
    A = W / H;
    canvas.width = base.width = Math.round(W * dpr);
    canvas.height = base.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    feats.forEach(function (g) {
      var p = toWorld(g.fx * W, g.fy * H);
      g.x = p[0]; g.y = p[1];
    });
    nx = Math.ceil(W / CELL); ny = Math.ceil(H / CELL);
    grid = new Float32Array((nx + 1) * (ny + 1));
    var lo = Infinity, hi = -Infinity, k = 0, i, j;
    for (j = 0; j <= ny; j++) {
      for (i = 0; i <= nx; i++, k++) {
        var p = toWorld(i * CELL, j * CELL), val = f(p[0], p[1]);
        grid[k] = val;
        if (val < lo) { lo = val; minAt = p; }
        if (val > hi) { hi = val; }
      }
    }
    var sorted = Array.prototype.slice.call(grid).sort(function (a, b) { return a - b; });
    fmin = lo;
    fspan = Math.max(1e-6, sorted[Math.floor(sorted.length * 0.95)] - lo);
    grid.sorted = sorted;
    races = [];
  }

  /* Marching squares, one path per level, drawn once into the base layer. */
  function drawBase() {
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, W, H);
    var sorted = grid.sorted, n = sorted.length, i, j, L;
    if (colors.fill > 0) {
      var img = bctx.createImageData(nx + 1, ny + 1), d = img.data;
      for (var k = 0; k < grid.length; k++) {
        var c = ramp((grid[k] - fmin) / fspan);
        d[k * 4] = c[0]; d[k * 4 + 1] = c[1]; d[k * 4 + 2] = c[2];
        d[k * 4 + 3] = Math.round(255 * colors.fill * (1 - Math.min(1, (grid[k] - fmin) / fspan) * 0.6));
      }
      var tmp = document.createElement("canvas");
      tmp.width = nx + 1; tmp.height = ny + 1;
      tmp.getContext("2d").putImageData(img, 0, 0);
      bctx.imageSmoothingEnabled = true;
      bctx.drawImage(tmp, 0, 0, (nx + 1) * CELL, (ny + 1) * CELL);
    }
    bctx.lineCap = "round";
    for (L = 0; L < LEVELS; L++) {
      var q = Math.pow((L + 0.5) / LEVELS, 1.6) * 0.97;
      var lv = sorted[Math.floor(q * (n - 1))], t = L / (LEVELS - 1);
      var index = L % 4 === 3;
      bctx.strokeStyle = rgba(ramp(t), colors.line * (1 - t * 0.6) * (index ? 1 : 0.8));
      bctx.lineWidth = index ? 1.5 : 0.9;
      bctx.beginPath();
      for (j = 0; j < ny; j++) {
        for (i = 0; i < nx; i++) {
          var k0 = j * (nx + 1) + i;
          var a = grid[k0], b = grid[k0 + 1], c2 = grid[k0 + nx + 2], d2 = grid[k0 + nx + 1];
          var cs = (a > lv ? 8 : 0) | (b > lv ? 4 : 0) | (c2 > lv ? 2 : 0) | (d2 > lv ? 1 : 0);
          if (cs === 0 || cs === 15) { continue; }
          var x = i * CELL, y = j * CELL;
          var top = [x + CELL * (lv - a) / (b - a), y];
          var right = [x + CELL, y + CELL * (lv - b) / (c2 - b)];
          var bottom = [x + CELL * (lv - d2) / (c2 - d2), y + CELL];
          var left = [x, y + CELL * (lv - a) / (d2 - a)];
          var segs = SEG[cs];
          for (var s = 0; s < segs.length; s += 2) {
            var p0 = pick(segs[s], top, right, bottom, left), p1 = pick(segs[s + 1], top, right, bottom, left);
            bctx.moveTo(p0[0], p0[1]);
            bctx.lineTo(p1[0], p1[1]);
          }
        }
      }
      bctx.stroke();
    }
    /* The lowest point of the whole map. */
    var m = toPx(minAt[0], minAt[1]);
    bctx.strokeStyle = rgba(colors.text, 0.55);
    bctx.lineWidth = 1.2;
    bctx.beginPath();
    bctx.moveTo(m[0] - 6, m[1]); bctx.lineTo(m[0] + 6, m[1]);
    bctx.moveTo(m[0], m[1] - 6); bctx.lineTo(m[0], m[1] + 6);
    bctx.stroke();
  }
  /* Edge pairs for each marching squares case: 0 top, 1 right, 2 bottom, 3 left. */
  var SEG = [[], [3, 2], [2, 1], [3, 1], [0, 1], [3, 0, 2, 1], [0, 2], [3, 0], [3, 0], [0, 2], [3, 2, 0, 1], [0, 1], [3, 1], [2, 1], [3, 2], []];
  function pick(e, t, r, b, l) { return e === 0 ? t : e === 1 ? r : e === 2 ? b : l; }

  /* One race: the same start and the same noise for all three. */
  function race(x, y) {
    var g = [0, 0], paths = {}, k;
    var noise = [];
    for (k = 0; k < MAX_STEPS; k++) { noise.push([gauss() * NOISE, gauss() * NOISE]); }
    OPTS.forEach(function (name) {
      var px = x, py = y, vx = 0, vy = 0, mx = 0, my = 0, sx = 0, sy = 0, pts = [x, y], best = Infinity, since = 0;
      for (var t = 1; t <= MAX_STEPS; t++) {
        var val = f(px, py, g);
        /* Stop once the loss has not improved by a visible amount for a while. */
        if (val < best - 0.002 * fspan) { best = val; since = 0; } else if (++since > 45) { break; }
        var gx = g[0] + noise[t - 1][0] * Math.min(1, Math.hypot(g[0], g[1]) + 0.15);
        var gy = g[1] + noise[t - 1][1] * Math.min(1, Math.hypot(g[0], g[1]) + 0.15);
        var dx, dy;
        if (name === "sgd") {
          dx = -0.006 * gx; dy = -0.006 * gy;
        } else if (name === "momentum") {
          vx = 0.9 * vx - 0.0035 * gx; vy = 0.9 * vy - 0.0035 * gy;
          dx = vx; dy = vy;
        } else {
          mx = 0.9 * mx + 0.1 * gx; my = 0.9 * my + 0.1 * gy;
          sx = 0.999 * sx + 0.001 * gx * gx; sy = 0.999 * sy + 0.001 * gy * gy;
          var c1 = 1 - Math.pow(0.9, t), c2 = 1 - Math.pow(0.999, t);
          dx = -0.008 * (mx / c1) / (Math.sqrt(sx / c2) + 1e-8);
          dy = -0.008 * (my / c1) / (Math.sqrt(sy / c2) + 1e-8);
        }
        px += dx; py += dy;
        px = Math.max(-A * 1.05, Math.min(A * 1.05, px));
        py = Math.max(-1.05, Math.min(1.05, py));
        pts.push(px, py);
      }
      paths[name] = pts;
    });
    var longest = 0;
    OPTS.forEach(function (n) { longest = Math.max(longest, paths[n].length / 2 - 1); });
    return { x: x, y: y, paths: paths, steps: longest, t0: now(), done: 0 };
  }
  function now() { return window.performance ? performance.now() : Date.now(); }

  function startRace(px, py) {
    var w = toWorld(px, py), r = race(w[0], w[1]);
    if (reduce) { r.t0 = -1e9; races = [r]; draw(now()); updateLegend(r, now(), true); return; }
    races.push(r);
    while (races.length > MAX_RACES) { races.shift(); }
    start();
  }
  /* A start point for a race nobody asked for: above the name, on a slope. */
  function idleStart() {
    var head = document.querySelector(".site-header"), id = document.querySelector(".hero-id");
    var y0 = head ? head.getBoundingClientRect().bottom + window.pageYOffset + 24 : H * 0.1;
    var y1 = id ? id.getBoundingClientRect().top + window.pageYOffset - 30 : H * 0.45;
    if (y1 < y0 + 40) { y1 = y0 + 40; }
    var best = null, bestL = -1;
    for (var k = 0; k < 30; k++) {
      var px = rand(W * 0.1, W * 0.9), py = rand(y0, y1);
      var w = toWorld(px, py), l = loss(w[0], w[1]);
      if (l > 0.45 && l < 1.3) { return [px, py]; }
      if (l > bestL && l < 1.3) { best = [px, py]; bestL = l; }
    }
    return best || [W * 0.7, y0 + 40];
  }

  function stepsShown(r, t) { return Math.min(r.steps, (t - r.t0) / 1000 * STEPS_PER_SEC); }
  function drawPath(pts, upto, c, alpha) {
    var last = Math.min(pts.length / 2 - 1, upto), whole = Math.floor(last), frac = last - whole, i, p;
    if (last <= 0) { return toPx(pts[0], pts[1]); }
    ctx.beginPath();
    p = toPx(pts[0], pts[1]);
    ctx.moveTo(p[0], p[1]);
    for (i = 1; i <= whole; i++) { p = toPx(pts[i * 2], pts[i * 2 + 1]); ctx.lineTo(p[0], p[1]); }
    if (frac > 0 && whole + 1 < pts.length / 2) {
      var x = pts[whole * 2] + (pts[whole * 2 + 2] - pts[whole * 2]) * frac;
      var y = pts[whole * 2 + 1] + (pts[whole * 2 + 3] - pts[whole * 2 + 1]) * frac;
      p = toPx(x, y); ctx.lineTo(p[0], p[1]);
    }
    ctx.strokeStyle = rgba(colors.bg, 0.75 * alpha);
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = rgba(c, 0.95 * alpha);
    ctx.lineWidth = 2;
    ctx.stroke();
    return p;
  }
  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(base, 0, 0, W, H);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    races.forEach(function (r) {
      var shown = stepsShown(r, t), alpha = 1;
      if (shown >= r.steps) {
        if (!r.done) { r.done = t; }
        alpha = 1 - Math.max(0, Math.min(1, (t - r.done - HOLD) / FADE));
        if (reduce) { alpha = 1; }
      }
      r.alpha = alpha;
      if (alpha <= 0) { return; }
      var s = toPx(r.x, r.y);
      ctx.strokeStyle = rgba(colors.text, 0.7 * alpha);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(s[0], s[1], 6, 0, Math.PI * 2); ctx.stroke();
      OPTS.forEach(function (name) {
        var c = colors.opt[name], p = drawPath(r.paths[name], shown, c, alpha);
        ctx.fillStyle = rgba(c, alpha);
        ctx.strokeStyle = rgba(colors.bg, alpha);
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
    });
    races = races.filter(function (r) { return r.alpha === undefined || r.alpha > 0; });
  }

  /* The legend: each optimiser's loss in the newest race. */
  var legend = {};
  OPTS.forEach(function (name) {
    var el = document.querySelector('[data-opt="' + name + '"] .val');
    if (el) { legend[name] = el; }
  });
  function updateLegend(r, t, force) {
    if (!r || (!force && t - lastLegend < 90)) { return; }
    lastLegend = t;
    var shown = stepsShown(r, t);
    OPTS.forEach(function (name) {
      if (!legend[name]) { return; }
      var pts = r.paths[name], i = Math.min(pts.length / 2 - 1, Math.floor(shown));
      legend[name].textContent = Math.max(0, loss(pts[i * 2], pts[i * 2 + 1])).toFixed(3);
    });
  }

  function frame(t) {
    raf = null;
    var live = races.filter(function (r) { return stepsShown(r, t) < r.steps; });
    if (live.length) { lastRaceEnd = t; }
    if (!live.length && t - lastRaceEnd > IDLE) {
      var p = idleStart();
      races.push(race.apply(null, toWorld(p[0], p[1])));
      while (races.length > MAX_RACES) { races.shift(); }
      lastRaceEnd = t;
    }
    draw(t);
    updateLegend(races[races.length - 1], t, false);
    start();
  }
  function start() { if (!raf && !reduce && !document.hidden && visible) { raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } }
  function debounce(fn, ms) { var tm; return function () { clearTimeout(tm); tm = setTimeout(fn, ms); }; }
  function onChange(m, fn) { if (!m) { return; } if (m.addEventListener) { m.addEventListener("change", fn); } else if (m.addListener) { m.addListener(fn); } }
  function local(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function restyle() { readColors(); drawBase(); draw(now()); }
  function firstRace() {
    var p = idleStart();
    startRace(p[0], p[1]);
  }

  makeFeatures();
  readColors();
  size();
  drawBase();
  lastRaceEnd = now() - IDLE + 700;
  if (reduce) { firstRace(); } else { draw(now()); start(); }

  window.addEventListener("resize", debounce(function () {
    var w = document.documentElement.clientWidth;
    var h = Math.round(hero.getBoundingClientRect().bottom + window.pageYOffset + 24);
    if (w === W && Math.abs(h - H) < 80) { return; }   /* phone toolbars resize the window while scrolling */
    size(); drawBase();
    if (reduce) { firstRace(); } else { draw(now()); }
  }, 150));
  /* Click or tap anywhere on the map (not on a link or button) to start a race there. */
  /* A click, not a pointerdown, so scrolling on a phone does not start races. */
  document.addEventListener("click", function (e) {
    if (e.button && e.button !== 0) { return; }
    if (window.getSelection && String(window.getSelection())) { return; }
    if (e.target.closest && e.target.closest("a, button, input, label, summary")) { return; }
    var p = local(e);
    if (p.y < 0 || p.y > H) { return; }
    startRace(p.x, p.y);
  });
  var box = document.querySelector(".race");
  if (box) { box.hidden = false; }
  var btn = document.getElementById("drop-ball");
  if (btn) {
    btn.addEventListener("click", function () { var p = idleStart(); startRace(p[0], p[1]); });
  }
  document.addEventListener("visibilitychange", function () { if (document.hidden) { stop(); } else { start(); } });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; if (visible) { start(); } else { stop(); } }).observe(canvas);
  }
  if ("MutationObserver" in window) {
    new MutationObserver(restyle).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  onChange(mq("(prefers-color-scheme: dark)"), restyle);
  onChange(reduceMotion, function (e) {
    reduce = e.matches;
    if (reduce) { stop(); firstRace(); } else { races = []; start(); }
  });
})();
