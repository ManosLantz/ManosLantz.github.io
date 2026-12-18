/* Loss landscape behind the whole page.
   A made up loss surface, new on every visit, drawn in WebGL as a 3D terrain
   that fills the screen and stays put while the page scrolls over it. It turns
   slowly and can be dragged to orbit. Scrolling glides the camera down from an
   overview to the lowest point of the map, so the contact section sits on the
   valley floor. Click or tap the terrain, press "Drop a ball", or hover a
   project, and three optimisers start from that point and race downhill on the
   same noisy gradients: SGD, SGD with momentum, and Adam. The legend in the
   hero shows each one's loss. Each ball shows its final loss when it settles,
   and a small note keeps the best loss so far while someone is playing. As
   the camera goes down, every section gets a marker on the terrain (education
   on a ridge, projects on a slope, contact on the valley floor) and a dotted
   route links the ones passed. A small CV flag stands in the second lowest
   minimum. On load the terrain rises out of a flat plane, then the name fades
   in. "Save image" makes a picture of the current view with the name on it.
   With reduced motion, without WebGL, or on a device too slow for it, the same
   surface is drawn as a flat contour map instead, and with reduced motion each
   race is drawn complete with no animation.
   Colours come from the --land-* and --opt-* custom properties, so both themes
   restyle it. Set data-seed on #hero-land to get the same surface every time. */
(function () {
  "use strict";
  var canvas = document.getElementById("hero-land");   /* the map in 2D, the trails over the terrain in 3D */
  var glCanvas = document.getElementById("hero-gl");
  var hero = document.querySelector(".hero");
  if (!canvas || !hero || !canvas.getContext) { return; }
  var ctx = canvas.getContext("2d");
  var base = document.createElement("canvas");
  var bctx = base.getContext("2d");
  var root = document.documentElement;
  var mq = function (q) { return window.matchMedia ? window.matchMedia(q) : null; };
  var reduceMotion = mq("(prefers-reduced-motion: reduce)");
  var reduce = !!(reduceMotion && reduceMotion.matches);

  var CELL = 6;              /* 2D: px per grid cell for the contours */
  var LEVELS = 22;           /* 2D: contour lines; every 4th is an index line */
  var MESH = 129;            /* 3D: vertices along each side of the terrain */
  var HEIGHT = 1.0;          /* 3D: height of the terrain for a loss of 1, before easing */
  var FOV = 0.56;            /* 3D: vertical field of view, radians */
  var SPIN = 0.05;           /* 3D: radians per second when nobody is dragging */
  var MAX_STEPS = 650;       /* optimiser steps per race */
  var STEPS_PER_SEC = 50;    /* animation speed */
  var HOLD = 3000;           /* ms a finished race stays */
  var FADE = 1500;           /* ms it takes to fade */
  var IDLE = 2600;           /* ms with no race before one starts by itself */
  var MAX_RACES = 4;
  var NOISE = 0.35;          /* gradient noise, the same sample for all three */
  var OPTS = ["sgd", "momentum", "adam"];
  var NAMES = { sgd: "SGD", momentum: "Momentum", adam: "Adam" };
  var INTRO = 1100;          /* ms for the terrain to rise on load */
  /* Section markers, in page order, and the kind of ground each one stands on. */
  var LANDS = [["about", "About"], ["research", "Research"], ["projects", "Projects"], ["experience", "Education"], ["outside", "Outside research"], ["contact", "Contact"]];
  var FONT = "Archivo, system-ui, -apple-system, \"Segoe UI\", sans-serif";

  var mode = "2d";
  var W = 0, H = 0, A = 1, dpr = 1;
  var feats = [], grid = null, nx = 0, ny = 0, fmin = 0, fspan = 1, minAt = null, cvAt = null;
  var colors = {}, races = [], raf = null, lastRaceEnd = 0, lastLegend = 0;
  var rise = 1, introT0 = 0, introDone = false;
  var marks = [], route = [], keyY = [0], states = [], side = 0;
  var best = null, drops = 0, chip = document.getElementById("best");
  var paused = false;        /* the pause button: no turning and no races by themselves */
  try { paused = localStorage.getItem("landscape") === "paused"; } catch (e) { paused = false; }
  var seed = parseInt(canvas.getAttribute("data-seed"), 10);
  if (!(seed > 0)) { seed = 1 + Math.floor(Math.random() * 2147483000); }

  function rng() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function gauss() {
    var u = 1 - Math.random(), v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  function now() { return window.performance ? performance.now() : Date.now(); }
  function hexToRgb(h) {
    h = h.trim().replace("#", "");
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a.toFixed(3) + ")"; }
  function readColors() {
    var cs = getComputedStyle(root);
    var v = function (n) { return cs.getPropertyValue(n).trim(); };
    colors = {
      bg: hexToRgb(v("--bg") || "#F3F5F8"),
      text: hexToRgb(v("--text") || "#131C2E"),
      muted: hexToRgb(v("--muted") || "#526073"),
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

  /* The surface. A soft bowl keeps the balls in. Wells make minima, bumps make
     ridges and saddles. Each Gaussian is stretched and turned, so there are long
     narrow valleys where the three optimisers part ways. Positions are stored as
     fractions, so a resize keeps the look. */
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
  /* World coordinates: x from -A to A, y from -1 to 1. In 2D, y runs down the
     screen; in 3D the terrain is the square A = 1 and its height is z. */
  function f(x, y, out) {
    var k = 1 / Math.max(1, A * A);
    var val = 0.16 * (x * x * k + y * y), gx = 0.32 * x * k, gy = 0.32 * y;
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
  function loss(x, y) { return (f(x, y) - fmin) / fspan; }
  function zOf(l) { l = Math.max(0, l); return HEIGHT * l / (1 + 0.35 * l); }
  function placeFeatures() {
    feats.forEach(function (g) {
      if (mode === "3d") {
        g.x = (g.fx * 2 - 1) * 0.85;
        g.y = (g.fy - 0.4) / 0.4 * 0.8;
      } else {
        g.x = (g.fx * 2 - 1) * A;
        g.y = g.fy * 2 - 1;
      }
    });
  }
  function normalise(values) {
    var lo = Infinity, at = 0;
    for (var k = 0; k < values.length; k++) { if (values[k] < lo) { lo = values[k]; at = k; } }
    var sorted = Array.prototype.slice.call(values).sort(function (a, b) { return a - b; });
    fmin = lo;
    fspan = Math.max(1e-6, sorted[Math.floor(sorted.length * 0.95)] - lo);
    return { sorted: sorted, at: at };
  }
  function measure() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = root.clientWidth;
    H = window.innerHeight;
  }
  function sizeCanvas(c, scale) {
    c.width = Math.round(W * scale);
    c.height = Math.round(H * scale);
    c.style.width = "100%";
    c.style.height = H + "px";
  }

  /* ---------- 2D: a contour map ---------- */
  function toWorld(px, py) { return [(px / W * 2 - 1) * A, py / H * 2 - 1]; }
  function toPx(x, y) { return [(x / A + 1) * W / 2, (y + 1) * H / 2]; }
  function size2d() {
    measure();
    A = W / H;
    sizeCanvas(canvas, dpr); sizeCanvas(base, dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    placeFeatures();
    nx = Math.ceil(W / CELL); ny = Math.ceil(H / CELL);
    grid = new Float32Array((nx + 1) * (ny + 1));
    var k = 0, i, j;
    for (j = 0; j <= ny; j++) {
      for (i = 0; i <= nx; i++, k++) {
        var p = toWorld(i * CELL, j * CELL);
        grid[k] = f(p[0], p[1]);
      }
    }
    var n = normalise(grid);
    grid.sorted = n.sorted;
    minAt = toWorld((n.at % (nx + 1)) * CELL, Math.floor(n.at / (nx + 1)) * CELL);
    races = [];
  }
  /* Marching squares, one path per level, drawn once into the base layer. */
  var SEG = [[], [3, 2], [2, 1], [3, 1], [0, 1], [3, 0, 2, 1], [0, 2], [3, 0], [3, 0], [0, 2], [3, 2, 0, 1], [0, 1], [3, 1], [2, 1], [3, 2], []];
  function pick(e, t, r, b, l) { return e === 0 ? t : e === 1 ? r : e === 2 ? b : l; }
  function drawBase() {
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, W, H);
    var sorted = grid.sorted, n = sorted.length, i, j, L;
    if (colors.fill > 0) {
      var img = bctx.createImageData(nx + 1, ny + 1), d = img.data;
      for (var k = 0; k < grid.length; k++) {
        var t0 = (grid[k] - fmin) / fspan, c = ramp(t0);
        d[k * 4] = c[0]; d[k * 4 + 1] = c[1]; d[k * 4 + 2] = c[2];
        d[k * 4 + 3] = Math.round(255 * colors.fill * (1 - Math.min(1, t0) * 0.6));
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
    var m = toPx(minAt[0], minAt[1]);
    cross(bctx, m[0], m[1], 1);
  }
  function cross(c, x, y, alpha) {
    c.strokeStyle = rgba(colors.text, 0.55 * alpha);
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(x - 6, y); c.lineTo(x + 6, y);
    c.moveTo(x, y - 6); c.lineTo(x, y + 6);
    c.stroke();
  }

  /* ---------- 3D: a WebGL terrain ---------- */
  var gl = null, prog = null, uni = {}, nIndex = 0, glScale = 1, glCap = 1.5;
  /* Where the camera is now (cur) and where scrolling wants it (the goal is worked out each frame). */
  var cam = { yaw: rand(0, Math.PI * 2), pitchUser: 0, dist0: 6, sx0: 0, sy0: 0, eye: [0, 0, 0], fwd: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], mvp: new Float32Array(16) };
  var cur = { s: 0, p: 0, tx: 0, ty: 0, tz: 0.3, dist: 6, pitch: 0.6, sx: 0, sy: 0 };
  var spinVel = 0, lastDrag = -1e9, frameTimes = [];

  var VS = [
    "attribute vec3 aPos; attribute vec3 aNor; attribute float aL;",
    "uniform mat4 uMVP; uniform float uRise;",
    "varying float vL; varying vec3 vNor; varying vec2 vXY;",
    "void main() { vL = aL; vNor = mix(vec3(0.0, 0.0, 1.0), aNor, uRise); vXY = aPos.xy; gl_Position = uMVP * vec4(aPos.xy, aPos.z * uRise, 1.0); }"
  ].join("\n");
  var FS = [
    "#extension GL_OES_standard_derivatives : enable",
    "precision mediump float;",
    "uniform vec3 uRamp[5]; uniform float uFill; uniform float uLine; uniform float uGrid; uniform vec3 uLight;",
    "varying float vL; varying vec3 vNor; varying vec2 vXY;",
    "vec3 ramp(float t) {",
    "  t = clamp(t, 0.0, 1.0) * 4.0;",
    "  if (t < 1.0) return mix(uRamp[0], uRamp[1], t);",
    "  if (t < 2.0) return mix(uRamp[1], uRamp[2], t - 1.0);",
    "  if (t < 3.0) return mix(uRamp[2], uRamp[3], t - 2.0);",
    "  return mix(uRamp[3], uRamp[4], t - 3.0);",
    "}",
    "float iso(float v) { float d = abs(fract(v - 0.5) - 0.5); return 1.0 - smoothstep(0.0, fwidth(v) * 1.3, d); }",
    "void main() {",
    "  float t = clamp(vL / 1.25, 0.0, 1.0);",
    "  vec3 n = normalize(vNor);",
    "  float diff = clamp(dot(n, uLight), 0.0, 1.0);",
    "  vec3 c = ramp(t) * (0.72 + 0.28 * diff);",
    "  float v = pow(max(vL, 0.0), 0.62) * 10.0;",
    "  float lines = max(iso(v) * 0.5, iso(v / 4.0)) * (1.0 - 0.5 * t);",
    "  float g = max(iso(vXY.x * 8.0), iso(vXY.y * 8.0)) * n.z * n.z * n.z;",
    "  float a = clamp(uFill * (0.3 + 0.7 * diff) * (1.0 - 0.7 * t) + uLine * lines + uGrid * g, 0.0, 1.0);",
    "  gl_FragColor = vec4(c * a, a);",
    "}"
  ].join("\n");

  function initGL() {
    if (!glCanvas || reduce || !window.WebGLRenderingContext) { return false; }
    if (navigator.hardwareConcurrency && navigator.hardwareConcurrency < 3) { return false; }
    try {
      gl = glCanvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: "low-power" });
    } catch (e) { gl = null; }
    if (!gl || !gl.getExtension("OES_standard_derivatives")) { gl = null; return false; }
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    }
    var vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) { gl = null; return false; }
    prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; return false; }
    ["uMVP", "uRise", "uRamp", "uFill", "uLine", "uGrid", "uLight"].forEach(function (n) { uni[n] = gl.getUniformLocation(prog, n); });
    glCanvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); fallback(); });
    return true;
  }
  function buildMesh() {
    var N = MESH, pos = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3), ls = new Float32Array(N * N);
    var raw = new Float32Array(N * N), i, j, k;
    for (j = 0, k = 0; j < N; j++) {
      for (i = 0; i < N; i++, k++) { raw[k] = f(-1 + 2 * i / (N - 1), -1 + 2 * j / (N - 1)); }
    }
    normalise(raw);
    /* Local minima, lowest first: the lowest is the valley floor, the next one holds the CV flag. */
    var mins = [];
    for (j = 2; j < N - 2; j++) {
      for (i = 2; i < N - 2; i++) {
        k = j * N + i;
        var v0 = raw[k], low = true;
        for (var dj = -2; dj <= 2 && low; dj++) {
          for (var di = -2; di <= 2; di++) { if ((di || dj) && raw[k + dj * N + di] < v0) { low = false; break; } }
        }
        if (low) { mins.push([v0, -1 + 2 * i / (N - 1), -1 + 2 * j / (N - 1)]); }
      }
    }
    mins.sort(function (a, b) { return a[0] - b[0]; });
    var kept = [];
    mins.forEach(function (m) {
      if (kept.every(function (q) { return Math.hypot(q[1] - m[1], q[2] - m[2]) > 0.25; })) { kept.push(m); }
    });
    minAt = kept.length ? [kept[0][1], kept[0][2]] : [0, 0];
    cvAt = kept.length > 1 ? [kept[1][1], kept[1][2]] : null;
    var z = new Float32Array(N * N);
    for (k = 0; k < N * N; k++) { ls[k] = (raw[k] - fmin) / fspan; z[k] = zOf(ls[k]); }
    pickLandmarks(ls);
    var h = 2 / (N - 1);
    for (j = 0, k = 0; j < N; j++) {
      for (i = 0; i < N; i++, k++) {
        pos[k * 3] = -1 + i * h; pos[k * 3 + 1] = -1 + j * h; pos[k * 3 + 2] = z[k];
        var dzx = (z[j * N + Math.min(N - 1, i + 1)] - z[j * N + Math.max(0, i - 1)]) / (2 * h);
        var dzy = (z[Math.min(N - 1, j + 1) * N + i] - z[Math.max(0, j - 1) * N + i]) / (2 * h);
        var len = Math.sqrt(dzx * dzx + dzy * dzy + 1);
        nor[k * 3] = -dzx / len; nor[k * 3 + 1] = -dzy / len; nor[k * 3 + 2] = 1 / len;
      }
    }
    var idx = new Uint16Array((N - 1) * (N - 1) * 6), m = 0;
    for (j = 0; j < N - 1; j++) {
      for (i = 0; i < N - 1; i++) {
        var a = j * N + i, b = a + 1, c = a + N, d = c + 1;
        idx[m++] = a; idx[m++] = b; idx[m++] = d; idx[m++] = a; idx[m++] = d; idx[m++] = c;
      }
    }
    nIndex = m;
    gl.useProgram(prog);
    function attr(name, data, size) {
      var buf = gl.createBuffer(), loc = gl.getAttribLocation(prog, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    attr("aPos", pos, 3); attr("aNor", nor, 3); attr("aL", ls, 1);
    var ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  function glColors() {
    if (!gl) { return; }
    gl.useProgram(prog);
    var r = [], dark = colors.bg[0] + colors.bg[1] + colors.bg[2] < 300;
    for (var i = 0; i < 5; i++) {
      var c = colors.ramp[Math.min(i, colors.ramp.length - 1)];
      r.push(c[0] / 255, c[1] / 255, c[2] / 255);
    }
    gl.uniform3fv(uni.uRamp, r);
    gl.uniform1f(uni.uFill, colors.fill * (dark ? 3.2 : 5));
    gl.uniform1f(uni.uLine, Math.min(1, colors.line * 1.05));
    gl.uniform1f(uni.uGrid, dark ? 0.07 : 0.06);
    var l = [0.45, -0.35, 0.82], n = Math.sqrt(l[0] * l[0] + l[1] * l[1] + l[2] * l[2]);
    gl.uniform3f(uni.uLight, l[0] / n, l[1] / n, l[2] / n);
  }
  function size3d() {
    measure();
    A = 1;
    glScale = Math.min(dpr, glCap);
    sizeCanvas(canvas, dpr); sizeCanvas(glCanvas, glScale);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    /* At the top the terrain fills the screen, a little right of the name on wide screens. */
    var aspect = W / H, th = Math.tan(FOV / 2);
    if (aspect >= 0.9) {
      cam.sx0 = 0.1; cam.sy0 = 0.08;
      cam.dist0 = 1.45 / (1.35 * th * aspect);
    } else {
      cam.sx0 = 0; cam.sy0 = 0.3;
      cam.dist0 = 1.45 / (1.7 * th * aspect);
    }
  }
  /* How far down the page we are, from 0 at the top to 1 at the bottom. */
  function scrollShare() {
    var max = Math.max(1, root.scrollHeight - window.innerHeight);
    return Math.max(0, Math.min(1, (window.pageYOffset || root.scrollTop) / max));
  }
  function scrollTop() { return window.pageYOffset || root.scrollTop || 0; }
  /* Where the camera should be for each section: the overview for the hero,
     then each section's marker, held beside the text panels where there is
     room, and last the valley floor below the contact panel. */
  function buildKeys() {
    if (mode !== "3d" || !marks.length) { return; }
    var max = Math.max(1, root.scrollHeight - H), y0 = scrollTop();
    var first = document.querySelector(".section"), R = first ? first.getBoundingClientRect().right : W;
    side = W - R >= 110 ? (R + W) / W - 1 : 0;
    keyY = [0];
    states = [{ tx: 0, ty: 0, tz: 0.3, dist: cam.dist0, pitch: 0.6, sx: cam.sx0, sy: cam.sy0 }];
    marks.forEach(function (m, j) {
      var last = j === marks.length - 1, y = max;
      if (!last && m.el) {
        var r = m.el.getBoundingClientRect();
        y = r.top + y0 + r.height / 2 - H / 2;
      }
      keyY.push(Math.min(max, Math.max(keyY[keyY.length - 1] + 40, y)));
      states.push(last ?
        { tx: m.x, ty: m.y, tz: 0.04, dist: cam.dist0 * 0.42, pitch: 1.02, sx: 0, sy: -0.36 } :
        { tx: m.x, ty: m.y, tz: m.z, dist: cam.dist0 * (side ? 0.5 : 0.6), pitch: 0.82, sx: side, sy: side ? 0.1 : 0.45 });
    });
  }
  /* How far along the sections we are: 0 at the top, 1 at the first section, and so on. */
  function routeParam() {
    var y = scrollTop(), n = keyY.length;
    if (n < 2 || y <= keyY[0]) { return 0; }
    for (var i = 0; i < n - 1; i++) {
      if (y < keyY[i + 1]) { return i + (y - keyY[i]) / Math.max(1, keyY[i + 1] - keyY[i]); }
    }
    return n - 1;
  }
  /* Glide toward the camera that this scroll position asks for. */
  function steer(dt) {
    var k = dt < 0 ? 1 : 1 - Math.exp(-dt / 260);
    cur.s += (scrollShare() - cur.s) * k;
    cur.p += (routeParam() - cur.p) * k;
    if (!states.length) { states = [{ tx: 0, ty: 0, tz: 0.3, dist: cam.dist0, pitch: 0.6, sx: cam.sx0, sy: cam.sy0 }]; }
    var n = states.length - 1, p = Math.max(0, Math.min(n, cur.p)), i = Math.max(0, Math.min(n - 1, Math.floor(p))), f = Math.max(0, Math.min(1, p - i));
    f = f * f * (3 - 2 * f);
    var a = states[i], b = states[i + 1] || a, goal = {}, key;
    for (key in a) { goal[key] = lerp(a[key], b[key], f); }
    goal.pitch = Math.max(0.3, Math.min(1.3, goal.pitch + cam.pitchUser));
    goal.dist *= 1 + 0.18 * (1 - rise);
    for (key in goal) { cur[key] = dt < 0 ? goal[key] : cur[key] + (goal[key] - cur[key]) * Math.min(1, k * 1.4); }
  }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function norm(a) { var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); return [a[0] / l, a[1] / l, a[2] / l]; }
  function crossv(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function camera() {
    var target = [cur.tx, cur.ty, cur.tz], cp = Math.cos(cur.pitch);
    var eye = [target[0] + cur.dist * cp * Math.cos(cam.yaw), target[1] + cur.dist * cp * Math.sin(cam.yaw), target[2] + cur.dist * Math.sin(cur.pitch)];
    var fw = norm(sub(target, eye)), rt = norm(crossv(fw, [0, 0, 1])), up = crossv(rt, fw);
    cam.eye = eye; cam.fwd = fw; cam.right = rt; cam.up = up;
    var near = 0.3, far = cur.dist * 3 + 3, fy = 1 / Math.tan(FOV / 2), aspect = W / H;
    var view = [rt[0], up[0], -fw[0], 0, rt[1], up[1], -fw[1], 0, rt[2], up[2], -fw[2], 0, -dot(rt, eye), -dot(up, eye), dot(fw, eye), 1];
    var proj = [fy / aspect, 0, 0, 0, 0, fy, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    var m = cam.mvp;
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        m[c * 4 + r] = proj[r] * view[c * 4] + proj[4 + r] * view[c * 4 + 1] + proj[8 + r] * view[c * 4 + 2] + proj[12 + r] * view[c * 4 + 3];
      }
      m[c * 4] += cur.sx * m[c * 4 + 3];       /* shift the picture off centre */
      m[c * 4 + 1] += cur.sy * m[c * 4 + 3];
    }
  }
  /* World to screen. The third value is the clip w, negative behind the camera. */
  function project(x, y, z) {
    var m = cam.mvp;
    z *= rise;
    var cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    var cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    var cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [(cx / cw + 1) * W / 2, (1 - cy / cw) * H / 2, cw];
  }
  /* From a point on screen to the point of the terrain under it, or null. */
  function pickTerrain(px, py) {
    var th = Math.tan(FOV / 2), nxp = (px / W * 2 - 1 - cur.sx) * th * W / H, nyp = (1 - py / H * 2 - cur.sy) * th;
    var d = norm([cam.fwd[0] + cam.right[0] * nxp + cam.up[0] * nyp, cam.fwd[1] + cam.right[1] * nxp + cam.up[1] * nyp, cam.fwd[2] + cam.right[2] * nxp + cam.up[2] * nyp]);
    var e = cam.eye, step = cur.dist / 300, prev = 0;
    function below(t) {
      var x = e[0] + d[0] * t, y = e[1] + d[1] * t, z = e[2] + d[2] * t;
      return Math.abs(x) <= 1 && Math.abs(y) <= 1 && z <= zOf(loss(x, y)) * rise;
    }
    for (var t = 0.2; t < cur.dist * 2.2; t += step) {
      if (below(t)) {
        var lo = prev, hi = t;
        for (var k = 0; k < 12; k++) { var mid = (lo + hi) / 2; if (below(mid)) { hi = mid; } else { lo = mid; } }
        return [e[0] + d[0] * hi, e[1] + d[1] * hi];
      }
      prev = t;
    }
    return null;
  }
  function drawTerrain() {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(uni.uMVP, false, cam.mvp);
    gl.uniform1f(uni.uRise, rise);
    /* Depth first, then colour only where the surface is nearest, so the
       see through terrain never shows its own back side in stripes. */
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.LESS);
    gl.drawElements(gl.TRIANGLES, nIndex, gl.UNSIGNED_SHORT, 0);
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.LEQUAL);
    gl.drawElements(gl.TRIANGLES, nIndex, gl.UNSIGNED_SHORT, 0);
  }
  /* The plot box: the terrain's footprint and its corner posts, and the lowest point. */
  function drawBox() {
    var corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]], b = [], i;
    for (i = 0; i < 4; i++) { b.push(project(corners[i][0], corners[i][1], -0.06)); }
    if (b.every(function (p) { return p[2] > 0; })) {
      ctx.strokeStyle = rgba(colors.text, 0.22);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(b[0][0], b[0][1]);
      for (i = 1; i <= 4; i++) { ctx.lineTo(b[i % 4][0], b[i % 4][1]); }
      for (i = 0; i < 4; i++) {
        var top = project(corners[i][0], corners[i][1], zOf(loss(corners[i][0], corners[i][1])));
        ctx.moveTo(b[i][0], b[i][1]); ctx.lineTo(top[0], top[1]);
      }
      ctx.stroke();
    }
    var m = project(minAt[0], minAt[1], 0.01);
    if (m[2] > 0) {
      cross(ctx, m[0], m[1], 1);
      /* The valley floor glows a little more the closer the camera gets. */
      var g = ctx.createRadialGradient(m[0], m[1], 0, m[0], m[1], 70);
      g.addColorStop(0, rgba(ramp(0), 0.28 * cur.s));
      g.addColorStop(1, rgba(ramp(0), 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(m[0], m[1], 70, 0, Math.PI * 2); ctx.fill();
    }
  }
  /* Section markers. Each one is put on the kind of ground that fits it, apart
     from the others: education on the highest ridge, research in another
     valley, projects on a steep slope, about on high ground near the middle,
     outside research on a flat shelf, contact on the valley floor. */
  function pickLandmarks(ls) {
    var N = MESH, h = 2 / (N - 1), g = new Float32Array(N * N), i, j, k;
    for (j = 1; j < N - 1; j++) {
      for (i = 1; i < N - 1; i++) {
        k = j * N + i;
        g[k] = Math.hypot(ls[k + 1] - ls[k - 1], ls[k + N] - ls[k - N]) / (2 * h);
      }
    }
    var chosen = [minAt].concat(cvAt ? [cvAt] : []);
    function xy(k) { return [-1 + (k % N) * h, -1 + Math.floor(k / N) * h]; }
    function bestPoint(score, ok) {
      for (var d = 0.34; d > 0.1; d -= 0.08) {
        var bk = -1, bs = -Infinity;
        for (var k = 0; k < N * N; k += 2) {
          var q = xy(k);
          if (Math.abs(q[0]) > 0.72 || Math.abs(q[1]) > 0.72 || !ok(k)) { continue; }
          if (!chosen.every(function (c) { return Math.hypot(c[0] - q[0], c[1] - q[1]) > d; })) { continue; }
          var sc = score(k, q);
          if (sc > bs) { bs = sc; bk = k; }
        }
        if (bk >= 0) { chosen.push(xy(bk)); return xy(bk); }
      }
      return [0, 0];
    }
    var all = function () { return true; };
    var at = {
      experience: bestPoint(function (k) { return ls[k]; }, all),
      research: bestPoint(function (k) { return -ls[k]; }, all),
      projects: bestPoint(function (k) { return g[k]; }, function (k) { return ls[k] > 0.25 && ls[k] < 1; }),
      about: bestPoint(function (k, q) { return ls[k] - 1.2 * Math.hypot(q[0], q[1]); }, all),
      outside: bestPoint(function (k) { return -g[k] + 0.3 * ls[k]; }, function (k) { return ls[k] > 0.3 && ls[k] < 0.9; }),
      contact: minAt
    };
    marks = LANDS.map(function (l) {
      var q = at[l[0]];
      return { id: l[0], label: l[1], x: q[0], y: q[1], z: zOf(loss(q[0], q[1])), el: document.getElementById(l[0]) };
    });
    /* The route between markers, draped over the surface. */
    route = [];
    for (i = 0; i < marks.length - 1; i++) {
      var a = marks[i], b = marks[i + 1], seg = new Float32Array(48 * 3);
      for (j = 0; j < 48; j++) {
        var t = j / 47, x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t);
        seg[j * 3] = x; seg[j * 3 + 1] = y; seg[j * 3 + 2] = zOf(loss(x, y)) + 0.01;
      }
      route.push(seg);
    }
  }
  function haloText(c, text, x, y, alpha, fill) {
    c.lineJoin = "round";
    c.strokeStyle = rgba(colors.bg, 0.9 * alpha);
    c.lineWidth = 4;
    c.strokeText(text, x, y);
    c.fillStyle = rgba(fill, alpha);
    c.fillText(text, x, y);
  }
  /* The dotted route under the races, the markers and their names over them. */
  function drawRoute() {
    if (!marks.length || rise < 1) { return; }
    var i, q;
    ctx.setLineDash([2, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(colors.text, 0.45);
    for (i = 0; i < route.length; i++) {
      var prog = Math.max(0, Math.min(1, cur.p - (i + 1)));
      if (prog <= 0) { break; }
      var seg = route[i], upto = Math.round(prog * 47), started = false;
      ctx.beginPath();
      for (q = 0; q <= upto; q++) {
        var s = project(seg[q * 3], seg[q * 3 + 1], seg[q * 3 + 2]);
        if (s[2] <= 0) { started = false; continue; }
        if (started) { ctx.lineTo(s[0], s[1]); } else { ctx.moveTo(s[0], s[1]); started = true; }
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  function drawMarks() {
    if (!marks.length || rise < 1) { return; }
    ctx.font = "650 12px " + FONT;
    ctx.textAlign = "center";
    marks.forEach(function (m, j) {
      var d = cur.p - (j + 1), a = d >= 0 ? Math.max(0.45, 1 - d * 0.5) : Math.max(0, 1 + d / 0.7);
      if (a <= 0.02) { return; }
      var s = project(m.x, m.y, m.z + 0.01);
      if (s[2] <= 0) { return; }
      ctx.strokeStyle = rgba(colors.text, 0.75 * a);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(s[0], s[1]); ctx.lineTo(s[0], s[1] - 20); ctx.stroke();
      ctx.fillStyle = rgba(colors.text, a);
      ctx.beginPath(); ctx.arc(s[0], s[1], 3.2, 0, Math.PI * 2); ctx.fill();
      haloText(ctx, m.label, s[0], s[1] - 26, a, colors.text);
    });
    ctx.textAlign = "start";
  }
  /* The CV flag stands in the second lowest minimum and follows it on screen. */
  var flag = null;
  function makeFlag() {
    if (flag || !cvAt) { return; }
    var cvLink = document.querySelector('a[href$=".pdf"]');
    if (!cvLink) { return; }
    flag = document.createElement("a");
    flag.className = "cv-flag";
    flag.href = cvLink.getAttribute("href");
    flag.textContent = "CV";
    flag.setAttribute("aria-label", "CV (PDF)");
    /* Right after the hero, so it comes after the landscape buttons when tabbing. */
    hero.parentNode.insertBefore(flag, hero.nextSibling);
  }
  function placeFlag() {
    if (!flag) { return; }
    if (mode !== "3d" || !cvAt) { flag.style.display = "none"; return; }
    var p = project(cvAt[0], cvAt[1], zOf(loss(cvAt[0], cvAt[1])));
    /* With keyboard focus it stays in view, so focus never vanishes. */
    var focused = document.activeElement === flag;
    var on = focused || (rise >= 1 && p[2] > 0 && p[0] > 20 && p[0] < W - 20 && p[1] > 60 && p[1] < H - 10 && open(p[0] + 8, p[1] - 30) && open(p[0], p[1] - 4));
    flag.style.display = on ? "" : "none";
    if (on) {
      var x = Math.max(20, Math.min(W - 60, p[0])), y = Math.max(60, Math.min(H - 10, p[1]));
      flag.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
    }
  }
  function switchTo3d() {
    mode = "3d";
    root.classList.add("land-3d");
    glCanvas.hidden = false;
    placeFeatures();
    size3d();
    buildMesh();
    glColors();
    buildKeys();
    if (!reduce && !introDone && !paused) { rise = 0; introT0 = now(); } else { finishIntro(); }
    steer(-1);
    makeFlag();
    races = [];
  }
  function finishIntro() {
    rise = 1;
    if (introDone) { return; }
    introDone = true;
    root.classList.add("intro-done");
  }
  function fallback() {
    if (mode !== "3d") { return; }
    mode = "2d";
    gl = null;
    root.classList.remove("land-3d");
    if (glCanvas) { glCanvas.hidden = true; }
    finishIntro();
    placeFlag();
    size2d(); drawBase();
    if (reduce) { firstRace(); } else { draw(now()); }
  }

  /* ---------- Races ---------- */
  /* The same start and the same noise for all three. */
  function race(x, y) {
    var g = [0, 0], paths = {}, zs = {}, final = {}, k;
    var noise = [];
    for (k = 0; k < MAX_STEPS; k++) { noise.push([gauss() * NOISE, gauss() * NOISE]); }
    var lim = mode === "3d" ? 1 : 1.05;
    OPTS.forEach(function (name) {
      var px = x, py = y, vx = 0, vy = 0, mx = 0, my = 0, sx = 0, sy = 0, pts = [x, y], best = Infinity, since = 0;
      for (var t = 1; t <= MAX_STEPS; t++) {
        var val = f(px, py, g);
        /* Stop once the loss has not improved by a visible amount for a while. */
        if (val < best - 0.002 * fspan) { best = val; since = 0; } else if (++since > 45) { break; }
        var gn = Math.min(1, Math.hypot(g[0], g[1]) + 0.15);
        var gx = g[0] + noise[t - 1][0] * gn, gy = g[1] + noise[t - 1][1] * gn;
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
        px = Math.max(-A * lim, Math.min(A * lim, px + dx));
        py = Math.max(-lim, Math.min(lim, py + dy));
        pts.push(px, py);
      }
      paths[name] = pts;
      final[name] = Math.max(0, loss(px, py));
      if (mode === "3d") {
        var z = new Float32Array(pts.length / 2);
        for (var i = 0; i < z.length; i++) { z[i] = zOf(loss(pts[i * 2], pts[i * 2 + 1])) + 0.012; }
        zs[name] = z;
      }
    });
    var longest = 0, low = "sgd";
    OPTS.forEach(function (n) {
      longest = Math.max(longest, paths[n].length / 2 - 1);
      if (final[n] < final[low]) { low = n; }
    });
    return { x: x, y: y, paths: paths, zs: zs, final: final, low: low, settled: {}, steps: longest, t0: now(), done: 0 };
  }
  function startRace(w, user) {
    if (!w) { return; }
    var r = race(w[0], w[1]);
    r.user = !!user;
    if (reduce) { r.t0 = -1e9; races = [r]; draw(now()); updateLegend(r, now(), true); return; }
    races.push(r);
    while (races.length > MAX_RACES) { races.shift(); }
    start();
  }
  /* World point under a screen point, in either mode. */
  function under(px, py) { return mode === "3d" ? pickTerrain(px, py) : toWorld(px, py); }
  /* True where nothing but the landscape is on screen. */
  var COVER = ".section, .site-footer, .site-header, .hero-id, .headline, .subline, .hero-actions, .best-chip";
  function open(px, py) {
    var list = document.elementsFromPoint ? document.elementsFromPoint(px, py) : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] !== flag) { return !list[i].closest || !list[i].closest(COVER); }
    }
    return true;
  }
  /* A start point for a race nobody asked for: somewhere in view, on a slope. */
  function idleStart() {
    var best = null, bestL = -1;
    for (var k = 0; k < 30; k++) {
      var px = rand(W * 0.06, W * 0.94), py = rand(H * 0.1, H * 0.9);
      if (k < 24 && !open(px, py)) { continue; }
      var w = under(px, py);
      if (!w) { continue; }
      var l = loss(w[0], w[1]);
      if (l > 0.4 && l < 1.3) { return w; }
      if (l > bestL && l < 1.3) { best = w; bestL = l; }
    }
    return best;
  }

  function pt(r, name, i) {
    var p = r.paths[name];
    return mode === "3d" ? project(p[i * 2], p[i * 2 + 1], r.zs[name][i]) : toPx(p[i * 2], p[i * 2 + 1]);
  }
  function stepsShown(r, t) { return Math.max(0, Math.min(r.steps, (t - r.t0) / 1000 * STEPS_PER_SEC)); }
  function drawPath(r, name, upto, c, alpha) {
    var n = r.paths[name].length / 2, last = Math.min(n - 1, upto), whole = Math.floor(last), frac = last - whole, i, p;
    p = pt(r, name, 0);
    if (last <= 0) { return p; }
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (i = 1; i <= whole; i++) { p = pt(r, name, i); ctx.lineTo(p[0], p[1]); }
    if (frac > 0 && whole + 1 < n) {
      var a = p, b = pt(r, name, whole + 1);
      p = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
      ctx.lineTo(p[0], p[1]);
    }
    ctx.strokeStyle = rgba(colors.bg, 0.75 * alpha);
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = rgba(c, 0.95 * alpha);
    ctx.lineWidth = 2;
    ctx.stroke();
    return p;
  }
  function drawLabels(list) {
    if (!list.length) { return; }
    list.sort(function (a, b) { return a.y - b.y; });
    for (var i = 1; i < list.length; i++) {
      var a = list[i - 1], b = list[i];
      if (Math.abs(a.x - b.x) < 60 && b.y - a.y < 14) { b.y = a.y + 14; }
    }
    ctx.font = "650 11px " + FONT;
    ctx.textAlign = "start";
    /* The number in ink for contrast, a short bar in the ball's colour to tell them apart. */
    list.forEach(function (l) {
      if (l.a <= 0.02) { return; }
      ctx.fillStyle = rgba(colors.bg, 0.9 * l.a);
      ctx.fillRect(l.x + 7, l.y - 2.5, 12, 5);
      ctx.fillStyle = rgba(l.c, l.a);
      ctx.fillRect(l.x + 8, l.y - 1.5, 10, 3);
      haloText(ctx, l.text, l.x + 22, l.y + 4, l.a, colors.text);
    });
  }
  /* The best loss any ball reached in the races this visitor started. It
     appears under the legend after their first ball stops and stays. */
  function noteBest(r) {
    drops++;
    if (!best || r.final[r.low] < best.val) { best = { val: r.final[r.low], opt: r.low }; }
    if (!chip) {
      chip = document.createElement("p");
      chip.className = "best-chip";
      chip.setAttribute("role", "status");
      (box || document.body).appendChild(chip);
    }
    chip.textContent = bestText(true);
  }
  function bestText(count) {
    var tail = count && drops > 1 ? " in " + drops + " drops" : "";
    if (best.val < 0.0005) { return "Global minimum found by " + NAMES[best.opt] + tail; }
    return "Best so far " + best.val.toFixed(3) + " (" + NAMES[best.opt] + ")" + tail;
  }
  function drawRaces(t) {
    var labels = [];
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    races.forEach(function (r) {
      var shown = stepsShown(r, t), alpha = 1;
      if (shown >= r.steps) {
        if (!r.done) { r.done = t; if (r.user) { noteBest(r); } }
        alpha = reduce ? 1 : 1 - Math.max(0, Math.min(1, (t - r.done - HOLD) / FADE));
      }
      r.alpha = alpha;
      if (alpha <= 0) { return; }
      var s = mode === "3d" ? project(r.x, r.y, zOf(loss(r.x, r.y)) + 0.012) : toPx(r.x, r.y);
      ctx.strokeStyle = rgba(colors.text, 0.7 * alpha);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(s[0], s[1], 6, 0, Math.PI * 2); ctx.stroke();
      OPTS.forEach(function (name) {
        var c = colors.opt[name], p = drawPath(r, name, shown, c, alpha);
        ctx.fillStyle = rgba(c, alpha);
        ctx.strokeStyle = rgba(colors.bg, alpha);
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        /* Once this ball has stopped, its final loss appears beside it. */
        if (shown >= r.paths[name].length / 2 - 1) {
          if (!r.settled[name]) { r.settled[name] = t; }
          var la = reduce ? alpha : alpha * Math.min(1, (t - r.settled[name]) / 300);
          labels.push({ x: p[0], y: p[1], c: c, a: la, text: r.final[name].toFixed(3) });
        }
      });
    });
    drawLabels(labels);
    races = races.filter(function (r) { return r.alpha === undefined || r.alpha > 0; });
  }
  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    if (mode === "3d") {
      camera();
      drawTerrain();
      drawBox();
      drawRoute();
      placeFlag();
    } else {
      ctx.drawImage(base, 0, 0, W, H);
    }
    drawRaces(t);
    if (mode === "3d") { drawMarks(); }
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

  var lastFrame = 0, drag = null;
  function frame(t) {
    raf = null;
    var dt = lastFrame ? Math.min(100, t - lastFrame) : 16;
    lastFrame = t;
    if (mode === "3d") {
      /* If this device cannot keep up, draw the terrain at fewer pixels, then give up on 3D. */
      if (frameTimes.length < 150) {
        frameTimes.push(dt);
        if (frameTimes.length === 150) {
          var s = frameTimes.slice(30).sort(function (a, b) { return a - b; });
          if (s[Math.floor(s.length / 2)] > 40) {
            if (glCap > 1 && dpr > 1) { glCap = 1; frameTimes = []; size3d(); buildKeys(); }
            else { fallback(); start(); return; }
          }
        }
      }
      if (rise < 1) {
        var u = Math.min(1, (t - introT0) / INTRO);
        rise = 1 - Math.pow(1 - u, 3);
        if (u >= 1) { finishIntro(); }
      }
      /* The terrain holds still while the CV flag has keyboard focus. */
      if (!drag && !(flag && document.activeElement === flag)) {
        cam.yaw += spinVel * dt;
        spinVel *= Math.exp(-dt / 450);
        if (t - lastDrag > 2500 && !paused) { cam.yaw += SPIN * dt / 1000; }
      }
      steer(dt);
    }
    var live = races.filter(function (r) { return stepsShown(r, t) < r.steps; });
    if (live.length) { lastRaceEnd = t; }
    if (!live.length && t - lastRaceEnd > IDLE && !paused) {
      var w = idleStart();
      if (w) {
        var r0 = race(w[0], w[1]);
        r0.t0 = t;
        races.push(r0);
        while (races.length > MAX_RACES) { races.shift(); }
      }
      lastRaceEnd = t;
    }
    draw(t);
    updateLegend(races[races.length - 1], t, false);
    /* When paused and nothing is moving, let the loop sleep until scroll or a click wakes it. */
    if (paused && !races.length && !drag && rise >= 1 && Math.abs(spinVel) < 1e-5 && (mode !== "3d" || Math.abs(routeParam() - cur.p) < 0.002)) { return; }
    start();
  }
  function start() { if (!raf && !reduce && !document.hidden) { raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } lastFrame = 0; }
  function debounce(fn, ms) { var tm; return function () { clearTimeout(tm); tm = setTimeout(fn, ms); }; }
  function onChange(m, fn) { if (!m) { return; } if (m.addEventListener) { m.addEventListener("change", fn); } else if (m.addListener) { m.addListener(fn); } }
  function restyle() {
    readColors();
    if (mode === "3d") { glColors(); } else { drawBase(); }
    draw(now());
  }
  function firstRace() { startRace(idleStart() || (mode === "3d" ? [0.5, 0.5] : toWorld(W * 0.7, H * 0.3))); }

  makeFeatures();
  readColors();
  if (initGL()) {
    switchTo3d();
  } else {
    size2d(); drawBase();
  }
  lastRaceEnd = now() - IDLE + 700 + (mode === "3d" && !reduce ? INTRO : 0);
  if (mode !== "3d") { setTimeout(finishIntro, 120); }
  if (reduce) { firstRace(); } else { draw(now()); start(); }
  /* Section positions move once fonts and images settle. */
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(buildKeys); }
  window.addEventListener("load", buildKeys);

  window.addEventListener("resize", debounce(function () {
    var w = root.clientWidth, h = window.innerHeight;
    /* Phone toolbars change the height while scrolling: grow at once, shrink only for big changes. */
    if (w === W && h <= H && H - h < 120) { return; }
    if (mode === "3d") { size3d(); buildKeys(); draw(now()); return; }
    size2d(); drawBase();
    if (reduce) { firstRace(); } else { draw(now()); }
  }, 150));

  /* Press and release without moving to start a race there. In 3D, drag to turn
     the terrain. A move that turns into a page scroll cancels both. Text panels
     keep their normal behaviour. */
  function interactive(e) { return e.target.closest && e.target.closest("a, button, input, label, summary, .section, .site-footer, .best-chip"); }
  document.addEventListener("pointerdown", function (e) {
    if (!e.isPrimary || (e.button && e.button !== 0) || interactive(e)) { return; }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, lt: now(), moved: false };
  });
  document.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) { return; }
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) {
      drag.moved = true;
      if (mode === "3d") { root.classList.add("land-dragging"); }
    }
    if (drag.moved && mode === "3d") {
      var t = now(), dx = e.clientX - drag.lx, dy = e.clientY - drag.ly;
      cam.yaw -= dx * 0.006;
      cam.pitchUser = Math.max(-0.35, Math.min(0.45, cam.pitchUser + dy * 0.004));
      spinVel = -dx * 0.006 / Math.max(8, t - drag.lt);
      drag.lx = e.clientX; drag.ly = e.clientY; drag.lt = t;
      lastDrag = t;
      start();
    }
  });
  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) { return; }
    var d = drag;
    drag = null;
    root.classList.remove("land-dragging");
    if (d.moved) { lastDrag = now(); return; }
    if (cancelled || (window.getSelection && String(window.getSelection()))) { return; }
    startRace(under(e.clientX, e.clientY), true);
  }
  document.addEventListener("pointerup", function (e) { endDrag(e, false); });
  document.addEventListener("pointercancel", function (e) { endDrag(e, true); });

  /* Hovering a project drops a ball on the open ground beside its panel. */
  var lastHover = 0;
  Array.prototype.forEach.call(document.querySelectorAll(".project"), function (el) {
    el.addEventListener("pointerenter", function (e) {
      if (e.pointerType !== "mouse" || now() - lastHover < 1200) { return; }
      var r = el.getBoundingClientRect(), s = (el.closest(".section") || el).getBoundingClientRect();
      var right = W - s.right, left = s.left;
      if (right < 80 && left < 80) { return; }
      lastHover = now();
      startRace(under(right >= left ? s.right + right * 0.55 : left * 0.45, r.top + Math.min(r.height / 2, 60)), true);
    });
  });

  var box = document.querySelector(".race");
  if (box) { box.hidden = false; }
  var pauseBtn = document.getElementById("pause-land");
  function setPaused(v) {
    paused = v;
    root.classList.toggle("land-paused", v);
    if (pauseBtn) { pauseBtn.setAttribute("aria-pressed", String(v)); }
    if (!v) { lastRaceEnd = now(); start(); }
  }
  if (pauseBtn && !reduce) {
    pauseBtn.hidden = false;
    setPaused(paused);
    pauseBtn.addEventListener("click", function () {
      setPaused(!paused);
      try { localStorage.setItem("landscape", paused ? "paused" : "moving"); } catch (e) { /* storage blocked */ }
    });
  }
  var btn = document.getElementById("drop-ball");
  if (btn) { btn.addEventListener("click", function () { startRace(idleStart(), true); }); }

  /* "Save image": the current view with the name on it, as a PNG. Wide screens
     get a 1200 by 630 card, tall ones a 1080 by 1350 picture. On phones it
     opens the share sheet, elsewhere it downloads. */
  function snapshot() {
    var wide = W >= H, cw = wide ? 1200 : 1080, ch = wide ? 630 : 1350;
    var c = document.createElement("canvas"), x = c.getContext("2d");
    c.width = cw; c.height = ch;
    x.fillStyle = rgba(colors.bg, 1);
    x.fillRect(0, 0, cw, ch);
    draw(now());   /* the terrain must be copied in the same task it was drawn in */
    var sc = Math.max(cw / W, ch / H), dw = W * sc, dh = H * sc, dx = (cw - dw) / 2, dy = (ch - dh) * (wide ? 0.5 : 0.3);
    if (mode === "3d") { x.drawImage(glCanvas, dx, dy, dw, dh); }
    x.drawImage(canvas, dx, dy, dw, dh);
    var g = x.createLinearGradient(0, ch * 0.42, 0, ch);
    g.addColorStop(0, rgba(colors.bg, 0));
    g.addColorStop(1, rgba(colors.bg, 0.9));
    x.fillStyle = g;
    x.fillRect(0, 0, cw, ch);
    var left = wide ? 64 : 60, base = ch - (wide ? 64 : 90);
    x.font = "650 " + (wide ? 30 : 34) + "px " + FONT;
    if ("fontStretch" in x) { x.fontStretch = "semi-expanded"; }
    haloText(x, "Emmanouil (Manos)", left + 4, base - (wide ? 96 : 110), 1, colors.muted);
    x.font = "800 " + (wide ? 92 : 104) + "px " + FONT;
    if ("fontStretch" in x) { x.fontStretch = "expanded"; }
    haloText(x, "Lantzourakis", left, base, 1, colors.text);
    x.font = "550 " + (wide ? 22 : 26) + "px " + FONT;
    x.textAlign = "right";
    haloText(x, "manoslantz.github.io", cw - left, wide ? 56 : 72, 1, colors.muted);
    if (best) { haloText(x, bestText(false), cw - left, wide ? 90 : 110, 1, colors.muted); }
    return c.toDataURL("image/png");
  }
  var save = document.getElementById("save-image");
  if (save) {
    save.addEventListener("click", function () {
      var url = snapshot(), name = "lantzourakis-loss-landscape.png";
      var bin = atob(url.split(",")[1]), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
      var blob = new Blob([bytes], { type: "image/png" }), file = null;
      try { file = new File([blob], name, { type: "image/png" }); } catch (e) { file = null; }
      var coarse = mq("(pointer: coarse)");
      if (file && coarse && coarse.matches && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: "Loss landscape" }).catch(function () { /* closed the sheet */ });
        return;
      }
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      var label = save.querySelector(".label");
      if (label) {
        label.textContent = "Saved";
        setTimeout(function () { label.textContent = "Save image"; }, 1800);
      }
    });
  }
  document.addEventListener("visibilitychange", function () { if (document.hidden) { stop(); } else { start(); } });
  window.addEventListener("scroll", function () { if (mode === "3d") { start(); } }, { passive: true });
  window.addEventListener("resize", start);
  if ("MutationObserver" in window) {
    new MutationObserver(restyle).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  }
  onChange(mq("(prefers-color-scheme: dark)"), restyle);
  onChange(reduceMotion, function (e) {
    reduce = e.matches;
    if (reduce) { stop(); fallback(); firstRace(); } else { races = []; start(); }
  });
})();
