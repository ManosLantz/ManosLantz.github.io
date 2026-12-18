/* A small neuron culture behind the hero. Plain canvas, no library.
   Neurons drift and link to near neighbours. A few of them slowly grow a
   dendrite tree, hold it, pull it back and grow a new one. Neurons fire:
   now and then on their own, and whenever you click or tap the network or
   press "Fire a neuron". A spike runs along the links and may make the
   neighbours fire in turn, with a short rest after each spike, so a click
   sets off a small cascade that dies out.
   Pauses when the tab is hidden or the hero is scrolled away. With
   prefers-reduced-motion it draws one still frame, dendrites grown, no firing. */
(function () {
  var canvas = document.getElementById("hero-net");
  var hero = document.querySelector(".hero");
  if (!canvas || !hero || !canvas.getContext) { return; }
  var ctx = canvas.getContext("2d");
  var mq = function (q) { return window.matchMedia ? window.matchMedia(q) : null; };
  var reduceMotion = mq("(prefers-reduced-motion: reduce)");
  var reduce = !!(reduceMotion && reduceMotion.matches);

  var LINK = 132;          /* px: neurons closer than this are linked */
  var GRAB = 170;          /* px: link the cursor to neurons closer than this */
  var SPEED = 0.014;       /* px per ms of drift */
  var PULSE_SPEED = 0.42;  /* px per ms along a link */
  var REST = 1300;         /* ms a neuron cannot fire again after a spike */
  var GLOW = 650;          /* ms a spike glow lasts */
  var DENDRITE_SHARE = 0.32;
  var DEPTH = 4;           /* dendrite branch levels */

  var W = 0, H = 0, dpr = 1;
  var neurons = [], pulses = [];
  var mouse = { x: -1e4, y: -1e4 };
  var raf = null, visible = true, last = 0, now = 0, nextSpont = 0;
  var colors = { node: [0, 0, 0], link: [0, 0, 0], spike: [0, 0, 0], dendrite: [0, 0, 0], hues: [] };

  function rand(a, b) { return a + Math.random() * (b - a); }
  function hexToRgb(h) {
    h = (h || "").trim().replace("#", "");
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    var n = parseInt(h, 16);
    if (isNaN(n)) { return null; }
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a.toFixed(3) + ")"; }
  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    colors.node = hexToRgb(cs.getPropertyValue("--net-node")) || [75, 58, 134];
    colors.link = hexToRgb(cs.getPropertyValue("--net-link")) || [124, 110, 146];
    colors.spike = hexToRgb(cs.getPropertyValue("--net-spike")) || [210, 56, 124];
    colors.dendrite = hexToRgb(cs.getPropertyValue("--net-dendrite")) || colors.node;
    colors.hues = (cs.getPropertyValue("--net-hues") || "").split(",").map(hexToRgb).filter(Boolean);
  }
  function nodeColor(n) { return colors.hues.length ? colors.hues[n.hue % colors.hues.length] : colors.node; }

  /* A dendrite tree in coordinates relative to its neuron. */
  function makeTree() {
    var segs = [];
    function grow(x, y, a, d, len) {
      var x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
      segs.push({ x: x, y: y, x2: x2, y2: y2, d: d });
      if (d >= DEPTH - 1) { return; }
      var forks = Math.random() < (d === 0 ? 0.85 : 0.55) ? 2 : 1;
      for (var k = 0; k < forks; k++) {
        var spread = forks === 2 ? (k === 0 ? -1 : 1) * rand(0.3, 0.65) : rand(-0.35, 0.35);
        grow(x2, y2, a + spread, d + 1, len * rand(0.62, 0.82));
      }
    }
    var roots = 2 + Math.floor(Math.random() * 3), base = rand(0, Math.PI * 2);
    for (var i = 0; i < roots; i++) {
      grow(0, 0, base + (i / roots) * Math.PI * 2 + rand(-0.4, 0.4), 0, rand(11, 19));
    }
    return segs;
  }
  function startTree(n, grown) {
    n.tree = makeTree();
    n.g = grown ? DEPTH : 0;
    n.stage = grown ? "hold" : "grow";
    n.until = now + (grown ? rand(2000, 9000) : 0);
  }
  function lifeTree(n, dt) {
    if (!n.tree) { return; }
    if (n.stage === "grow") {
      n.g += dt * 0.0008;
      if (n.g >= DEPTH) { n.g = DEPTH; n.stage = "hold"; n.until = now + rand(6000, 12000); }
    } else if (n.stage === "hold") {
      if (now > n.until) { n.stage = "shrink"; }
    } else if (n.stage === "shrink") {
      n.g -= dt * 0.0013;
      if (n.g <= 0) { n.g = 0; n.stage = "rest"; n.until = now + rand(2500, 7000); }
    } else if (n.stage === "rest") {
      if (now > n.until) { startTree(n, false); }
    }
  }

  function spawn(i) {
    var a = rand(0, Math.PI * 2), s = SPEED * rand(0.5, 1.5);
    return {
      x: rand(0, W), y: rand(0, H), vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      r: rand(1.4, 2.8), hue: i, glow: 0, restUntil: 0, tree: null, g: 0, stage: "", until: 0
    };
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
    var target = Math.max(22, Math.min(72, Math.round(W * H / 11000)));
    while (neurons.length < target) { neurons.push(spawn(neurons.length)); }
    neurons.length = target;
    pulses = pulses.filter(function (p) { return neurons.indexOf(p.a) >= 0 && neurons.indexOf(p.b) >= 0; });
    var withTrees = 0;
    neurons.forEach(function (n) { if (n.tree) { withTrees++; } });
    var want = Math.max(3, Math.round(target * DENDRITE_SHARE));
    for (var i = 0; i < neurons.length && withTrees < want; i++) {
      if (!neurons[i].tree) {
        startTree(neurons[i], reduce || Math.random() < 0.5);
        if (!reduce && neurons[i].stage === "grow") { neurons[i].g = rand(0, DEPTH); }
        withTrees++;
      }
    }
  }

  function fire(n, strength) {
    if (now < n.restUntil) { return; }
    n.glow = 1;
    n.restUntil = now + REST;
    for (var i = 0; i < neurons.length; i++) {
      var m = neurons[i];
      if (m === n) { continue; }
      var dx = m.x - n.x, dy = m.y - n.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d < LINK) { pulses.push({ a: n, b: m, t: 0, len: d, s: strength }); }
    }
  }
  function nearest(x, y) {
    var best = null, bd = 1e9;
    for (var i = 0; i < neurons.length; i++) {
      var dx = neurons[i].x - x, dy = neurons[i].y - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = neurons[i]; }
    }
    return best;
  }

  function step(dt) {
    var i, n;
    for (i = 0; i < neurons.length; i++) {
      n = neurons[i];
      n.x += n.vx * dt; n.y += n.vy * dt;
      if (n.x < -20) { n.x = W + 20; } else if (n.x > W + 20) { n.x = -20; }
      if (n.y < -20) { n.y = H + 20; } else if (n.y > H + 20) { n.y = -20; }
      if (n.glow > 0) { n.glow = Math.max(0, n.glow - dt / GLOW); }
      lifeTree(n, dt);
    }
    for (i = pulses.length - 1; i >= 0; i--) {
      var p = pulses[i];
      p.t += (PULSE_SPEED * dt) / Math.max(p.len, 1);
      if (p.t >= 1) {
        pulses.splice(i, 1);
        if (Math.random() < p.s) { fire(p.b, p.s * 0.8); }
      }
    }
    if (now > nextSpont) {
      fire(neurons[Math.floor(Math.random() * neurons.length)], 0.5);
      nextSpont = now + rand(1800, 4200);
    }
  }

  function drawTree(n) {
    var c = n.glow > 0 ? colors.spike : (colors.hues.length ? nodeColor(n) : colors.dendrite);
    var base = 0.38 + n.glow * 0.5;
    for (var k = 0; k < n.tree.length; k++) {
      var s = n.tree[k], f = Math.min(1, Math.max(0, n.g - s.d));
      if (f <= 0) { continue; }
      ctx.lineWidth = Math.max(0.6, 1.7 - s.d * 0.35);
      ctx.strokeStyle = rgba(c, base * (1 - s.d * 0.12));
      ctx.beginPath();
      ctx.moveTo(n.x + s.x, n.y + s.y);
      ctx.lineTo(n.x + s.x + (s.x2 - s.x) * f, n.y + s.y + (s.y2 - s.y) * f);
      ctx.stroke();
    }
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    var i, j, n, m, dx, dy, d;
    ctx.lineWidth = 1;
    for (i = 0; i < neurons.length; i++) {
      n = neurons[i];
      for (j = i + 1; j < neurons.length; j++) {
        m = neurons[j];
        dx = n.x - m.x; dy = n.y - m.y; d = Math.sqrt(dx * dx + dy * dy);
        if (d < LINK) {
          ctx.strokeStyle = rgba(colors.link, (1 - d / LINK) * 0.3);
          ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(m.x, m.y); ctx.stroke();
        }
      }
      dx = n.x - mouse.x; dy = n.y - mouse.y; d = Math.sqrt(dx * dx + dy * dy);
      if (d < GRAB) {
        ctx.strokeStyle = rgba(nodeColor(n), (1 - d / GRAB) * 0.5);
        ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(mouse.x, mouse.y); ctx.stroke();
      }
    }
    for (i = 0; i < neurons.length; i++) { if (neurons[i].tree) { drawTree(neurons[i]); } }
    /* Spikes on their way along a link: a bright head with a short tail. */
    ctx.lineCap = "round";
    for (i = 0; i < pulses.length; i++) {
      var p = pulses[i], t0 = Math.max(0, p.t - 0.22);
      var hx = p.a.x + (p.b.x - p.a.x) * p.t, hy = p.a.y + (p.b.y - p.a.y) * p.t;
      ctx.lineWidth = 2;
      ctx.strokeStyle = rgba(colors.spike, 0.55 * p.s + 0.2);
      ctx.beginPath();
      ctx.moveTo(p.a.x + (p.b.x - p.a.x) * t0, p.a.y + (p.b.y - p.a.y) * t0);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillStyle = rgba(colors.spike, 0.9);
      ctx.beginPath(); ctx.arc(hx, hy, 2.1, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineCap = "butt";
    /* Somata, with a ring that opens out when a neuron fires. */
    for (i = 0; i < neurons.length; i++) {
      n = neurons[i];
      if (n.glow > 0) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = rgba(colors.spike, n.glow * 0.7);
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + (1 - n.glow) * 22, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = rgba(colors.spike, 0.5 + n.glow * 0.5);
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + n.glow * 2.2, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = rgba(nodeColor(n), n.tree ? 0.8 : 0.6);
        ctx.beginPath(); ctx.arc(n.x, n.y, n.tree ? n.r + 0.8 : n.r, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function frame(t) {
    now = t;
    var dt = Math.min(50, last ? t - last : 16);
    last = t;
    step(dt);
    draw();
    raf = requestAnimationFrame(frame);
  }
  function start() { if (!raf && !reduce && !document.hidden && visible) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  function onChange(m, fn) { if (!m) { return; } if (m.addEventListener) { m.addEventListener("change", fn); } else if (m.addListener) { m.addListener(fn); } }
  function local(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  now = window.performance ? performance.now() : 0;
  nextSpont = now + 1200;
  readColors();
  size();
  draw();
  start();

  window.addEventListener("resize", debounce(function () { size(); draw(); }, 150));
  window.addEventListener("mousemove", function (e) {
    var p = local(e);
    mouse.x = p.x; mouse.y = p.y;
    if (reduce) { draw(); }
  });
  document.addEventListener("mouseleave", function () { mouse.x = -1e4; mouse.y = -1e4; if (reduce) { draw(); } });
  /* Click or tap anywhere on the culture (not on a link or button) to fire the nearest neuron. */
  document.addEventListener("pointerdown", function (e) {
    if (reduce || !e.isPrimary) { return; }
    if (e.target.closest && e.target.closest("a, button, input, label, summary")) { return; }
    var p = local(e);
    if (p.y < 0 || p.y > H) { return; }
    var n = nearest(p.x, p.y);
    if (n) { n.restUntil = 0; fire(n, 1); }
  });
  var btn = document.getElementById("fire-neuron");
  if (btn) {
    btn.addEventListener("click", function () {
      if (reduce) { return; }
      var r = hero.getBoundingClientRect(), top = canvas.getBoundingClientRect().top;
      var n = nearest(rand(W * 0.2, W * 0.8), rand(r.top - top, r.top - top + r.height * 0.55));
      if (n) { n.restUntil = 0; fire(n, 1); }
    });
  }
  document.addEventListener("visibilitychange", function () { if (document.hidden) { stop(); } else { start(); } });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; if (visible) { start(); } else { stop(); } }).observe(canvas);
  }
  if ("MutationObserver" in window) {
    new MutationObserver(function () { readColors(); if (reduce || !raf) { draw(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  onChange(mq("(prefers-color-scheme: dark)"), function () { readColors(); if (reduce) { draw(); } });
  onChange(reduceMotion, function (e) {
    reduce = e.matches;
    if (reduce) {
      stop();
      pulses = [];
      neurons.forEach(function (n) { n.glow = 0; if (n.tree) { n.g = DEPTH; n.stage = "hold"; } });
      draw();
    } else { start(); }
  });
})();
