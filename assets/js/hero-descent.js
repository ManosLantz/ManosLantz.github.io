/* Loss landscape behind the header and hero.
   A made up loss surface, new on every visit, drawn as a 3D terrain in WebGL
   that turns slowly and can be dragged to orbit. Click or tap the surface, or
   press "Drop a ball", and three optimisers start from that point and race
   downhill on the same noisy gradients: SGD, SGD with momentum, and Adam.
   The legend in the hero shows each one's loss as it goes.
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
  var SPIN = 0.07;           /* 3D: radians per second when nobody is dragging */
  var MAX_STEPS = 650;       /* optimiser steps per race */
  var STEPS_PER_SEC = 50;    /* animation speed */
  var HOLD = 3000;           /* ms a finished race stays */
  var FADE = 1500;           /* ms it takes to fade */
  var IDLE = 2400;           /* ms with no race before one starts by itself */
  var MAX_RACES = 3;
  var NOISE = 0.35;          /* gradient noise, the same sample for all three */
  var OPTS = ["sgd", "momentum", "adam"];

  var mode = "2d";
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

  /* ---------- 2D: a contour map ---------- */
  function toWorld(px, py) { return [(px / W * 2 - 1) * A, py / H * 2 - 1]; }
  function toPx(x, y) { return [(x / A + 1) * W / 2, (y + 1) * H / 2]; }

  function measure() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = root.clientWidth;
    H = Math.round(hero.getBoundingClientRect().bottom + window.pageYOffset + 24);
  }
  function sizeCanvas(c) {
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    c.style.width = W + "px";
    c.style.height = H + "px";
  }
  function size2d() {
    measure();
    A = W / H;
    sizeCanvas(canvas); sizeCanvas(base);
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
  var gl = null, prog = null, uni = {}, nIndex = 0;
  var cam = { yaw: rand(0, Math.PI * 2), pitch: 0.6, dist: 6, sx: 0, sy: 0, eye: [0, 0, 0], fwd: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], mvp: new Float32Array(16) };
  var spinVel = 0, lastDrag = -1e9, frameTimes = [];

  var VS = [
    "attribute vec3 aPos; attribute vec3 aNor; attribute float aL;",
    "uniform mat4 uMVP;",
    "varying float vL; varying vec3 vNor; varying vec2 vXY;",
    "void main() { vL = aL; vNor = aNor; vXY = aPos.xy; gl_Position = uMVP * vec4(aPos, 1.0); }"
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
    ["uMVP", "uRamp", "uFill", "uLine", "uGrid", "uLight"].forEach(function (n) { uni[n] = gl.getUniformLocation(prog, n); });
    glCanvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); fallback(); });
    return true;
  }
  function buildMesh() {
    var N = MESH, pos = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3), ls = new Float32Array(N * N);
    var raw = new Float32Array(N * N), i, j, k;
    for (j = 0, k = 0; j < N; j++) {
      for (i = 0; i < N; i++, k++) { raw[k] = f(-1 + 2 * i / (N - 1), -1 + 2 * j / (N - 1)); }
    }
    var n = normalise(raw);
    minAt = [-1 + 2 * (n.at % N) / (N - 1), -1 + 2 * Math.floor(n.at / N) / (N - 1)];
    var z = new Float32Array(N * N);
    for (k = 0; k < N * N; k++) { ls[k] = (raw[k] - fmin) / fspan; z[k] = zOf(ls[k]); }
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
    gl.depthFunc(gl.LEQUAL);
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
    gl.uniform1f(uni.uFill, colors.fill * (dark ? 3.2 : 3.6));
    gl.uniform1f(uni.uLine, Math.min(1, colors.line * 1.05));
    gl.uniform1f(uni.uGrid, dark ? 0.07 : 0.06);
    var l = [0.45, -0.35, 0.82], n = Math.sqrt(l[0] * l[0] + l[1] * l[1] + l[2] * l[2]);
    gl.uniform3f(uni.uLight, l[0] / n, l[1] / n, l[2] / n);
  }
  function size3d() {
    measure();
    A = 1;
    sizeCanvas(canvas); sizeCanvas(glCanvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    /* Frame the terrain above and right of the name on wide screens, above it on phones. */
    var aspect = W / H, th = Math.tan(FOV / 2);
    if (aspect >= 0.9) {
      cam.sx = 0.36; cam.sy = 0.27;
      cam.dist = Math.max(1.45 / (0.54 * th * aspect), 1.45 / (0.7 * th));
    } else {
      cam.sx = 0; cam.sy = 0.36;
      cam.dist = Math.max(1.45 / (1.0 * th * aspect), 1.45 / (0.55 * th));
    }
  }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function norm(a) { var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); return [a[0] / l, a[1] / l, a[2] / l]; }
  function crossv(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function camera() {
    var target = [0, 0, 0.3], cp = Math.cos(cam.pitch);
    var eye = [target[0] + cam.dist * cp * Math.cos(cam.yaw), target[1] + cam.dist * cp * Math.sin(cam.yaw), target[2] + cam.dist * Math.sin(cam.pitch)];
    var fw = norm(sub(target, eye)), rt = norm(crossv(fw, [0, 0, 1])), up = crossv(rt, fw);
    cam.eye = eye; cam.fwd = fw; cam.right = rt; cam.up = up;
    var near = 0.5, far = cam.dist * 3, fy = 1 / Math.tan(FOV / 2), aspect = W / H;
    var view = [rt[0], up[0], -fw[0], 0, rt[1], up[1], -fw[1], 0, rt[2], up[2], -fw[2], 0, -dot(rt, eye), -dot(up, eye), dot(fw, eye), 1];
    var proj = [fy / aspect, 0, 0, 0, 0, fy, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    var m = cam.mvp;
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        m[c * 4 + r] = proj[r] * view[c * 4] + proj[4 + r] * view[c * 4 + 1] + proj[8 + r] * view[c * 4 + 2] + proj[12 + r] * view[c * 4 + 3];
      }
      m[c * 4] += cam.sx * m[c * 4 + 3];       /* shift the picture off centre */
      m[c * 4 + 1] += cam.sy * m[c * 4 + 3];
    }
  }
  function project(x, y, z) {
    var m = cam.mvp;
    var cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    var cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    var cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [(cx / cw + 1) * W / 2, (1 - cy / cw) * H / 2];
  }
  /* From a point on screen to the point of the terrain under it, or null. */
  function pickTerrain(px, py) {
    var th = Math.tan(FOV / 2), nxp = (px / W * 2 - 1 - cam.sx) * th * W / H, nyp = (1 - py / H * 2 - cam.sy) * th;
    var d = norm([cam.fwd[0] + cam.right[0] * nxp + cam.up[0] * nyp, cam.fwd[1] + cam.right[1] * nxp + cam.up[1] * nyp, cam.fwd[2] + cam.right[2] * nxp + cam.up[2] * nyp]);
    var e = cam.eye, step = cam.dist / 300, prev = 0;
    function below(t) {
      var x = e[0] + d[0] * t, y = e[1] + d[1] * t, z = e[2] + d[2] * t;
      return Math.abs(x) <= 1 && Math.abs(y) <= 1 && z <= zOf(loss(x, y));
    }
    for (var t = cam.dist * 0.4; t < cam.dist * 1.8; t += step) {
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
    /* Depth first, then colour only where the surface is nearest, so the
       see through terrain never shows its own back side in stripes. */
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.LESS);
    gl.drawElements(gl.TRIANGLES, nIndex, gl.UNSIGNED_SHORT, 0);
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.LEQUAL);
    gl.drawElements(gl.TRIANGLES, nIndex, gl.UNSIGNED_SHORT, 0);
  }
  /* The plot box: the terrain's footprint and its corner posts. */
  function drawBox() {
    var corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]], b = [], i;
    for (i = 0; i < 4; i++) { b.push(project(corners[i][0], corners[i][1], -0.06)); }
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
    var m = project(minAt[0], minAt[1], zOf(0) + 0.01);
    cross(ctx, m[0], m[1], 1);
  }
  function switchTo3d() {
    mode = "3d";
    root.classList.add("land-3d");
    glCanvas.hidden = false;
    placeFeatures();
    size3d();
    buildMesh();
    glColors();
    races = [];
  }
  function fallback() {
    if (mode !== "3d") { return; }
    mode = "2d";
    gl = null;
    root.classList.remove("land-3d");
    if (glCanvas) { glCanvas.hidden = true; }
    size2d(); drawBase();
    if (reduce) { firstRace(); } else { draw(now()); }
  }

  /* ---------- Races ---------- */
  /* The same start and the same noise for all three. */
  function race(x, y) {
    var g = [0, 0], paths = {}, zs = {}, k;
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
      if (mode === "3d") {
        var z = new Float32Array(pts.length / 2);
        for (var i = 0; i < z.length; i++) { z[i] = zOf(loss(pts[i * 2], pts[i * 2 + 1])) + 0.012; }
        zs[name] = z;
      }
    });
    var longest = 0;
    OPTS.forEach(function (n) { longest = Math.max(longest, paths[n].length / 2 - 1); });
    return { x: x, y: y, paths: paths, zs: zs, steps: longest, t0: now(), done: 0 };
  }
  function startRace(w) {
    if (!w) { return; }
    var r = race(w[0], w[1]);
    if (reduce) { r.t0 = -1e9; races = [r]; draw(now()); updateLegend(r, now(), true); return; }
    races.push(r);
    while (races.length > MAX_RACES) { races.shift(); }
    start();
  }
  /* A start point for a race nobody asked for, on a slope. In 2D it sits above
     the name, in 3D anywhere on the terrain. Returns world coordinates. */
  function idleStart() {
    var k, w, l, best = null, bestL = -1;
    if (mode === "3d") {
      for (k = 0; k < 40; k++) {
        w = [rand(-0.85, 0.85), rand(-0.85, 0.85)]; l = loss(w[0], w[1]);
        if (l > 0.45 && l < 1.3) { return w; }
        if (l > bestL && l < 1.3) { best = w; bestL = l; }
      }
      return best || [0.6, 0.6];
    }
    var head = document.querySelector(".site-header"), id = document.querySelector(".hero-id");
    var y0 = head ? head.getBoundingClientRect().bottom + window.pageYOffset + 24 : H * 0.1;
    var y1 = id ? id.getBoundingClientRect().top + window.pageYOffset - 30 : H * 0.45;
    if (y1 < y0 + 40) { y1 = y0 + 40; }
    for (k = 0; k < 30; k++) {
      w = toWorld(rand(W * 0.1, W * 0.9), rand(y0, y1)); l = loss(w[0], w[1]);
      if (l > 0.45 && l < 1.3) { return w; }
      if (l > bestL && l < 1.3) { best = w; bestL = l; }
    }
    return best || toWorld(W * 0.7, y0 + 40);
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
  function drawRaces(t) {
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    races.forEach(function (r) {
      var shown = stepsShown(r, t), alpha = 1;
      if (shown >= r.steps) {
        if (!r.done) { r.done = t; }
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
      });
    });
    races = races.filter(function (r) { return r.alpha === undefined || r.alpha > 0; });
  }
  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    if (mode === "3d") {
      camera();
      drawTerrain();
      drawBox();
    } else {
      ctx.drawImage(base, 0, 0, W, H);
    }
    drawRaces(t);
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
      /* Give up on 3D if this device cannot keep up. */
      if (frameTimes.length < 150) {
        frameTimes.push(dt);
        if (frameTimes.length === 150) {
          var s = frameTimes.slice(30).sort(function (a, b) { return a - b; });
          if (s[Math.floor(s.length / 2)] > 40) { fallback(); start(); return; }
        }
      }
      if (!drag) {
        cam.yaw += spinVel * dt;
        spinVel *= Math.exp(-dt / 450);
        if (t - lastDrag > 2500) { cam.yaw += SPIN * dt / 1000; }
      }
    }
    var live = races.filter(function (r) { return stepsShown(r, t) < r.steps; });
    if (live.length) { lastRaceEnd = t; }
    if (!live.length && t - lastRaceEnd > IDLE) {
      var w = idleStart(), r0 = race(w[0], w[1]);
      r0.t0 = t;
      races.push(r0);
      while (races.length > MAX_RACES) { races.shift(); }
      lastRaceEnd = t;
    }
    draw(t);
    updateLegend(races[races.length - 1], t, false);
    start();
  }
  function start() { if (!raf && !reduce && !document.hidden && visible) { raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } lastFrame = 0; }
  function debounce(fn, ms) { var tm; return function () { clearTimeout(tm); tm = setTimeout(fn, ms); }; }
  function onChange(m, fn) { if (!m) { return; } if (m.addEventListener) { m.addEventListener("change", fn); } else if (m.addListener) { m.addListener(fn); } }
  function local(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function restyle() {
    readColors();
    if (mode === "3d") { glColors(); } else { drawBase(); }
    draw(now());
  }
  function firstRace() { startRace(idleStart()); }

  makeFeatures();
  readColors();
  if (initGL()) {
    switchTo3d();
  } else {
    size2d(); drawBase();
  }
  lastRaceEnd = now() - IDLE + 700;
  if (reduce) { firstRace(); } else { draw(now()); start(); }

  window.addEventListener("resize", debounce(function () {
    var w = root.clientWidth;
    var h = Math.round(hero.getBoundingClientRect().bottom + window.pageYOffset + 24);
    if (w === W && Math.abs(h - H) < 80) { return; }   /* phone toolbars resize the window while scrolling */
    if (mode === "3d") { size3d(); draw(now()); return; }
    size2d(); drawBase();
    if (reduce) { firstRace(); } else { draw(now()); }
  }, 150));

  /* Press and release without moving to start a race there. In 3D, drag to turn
     the terrain. A move that turns into a page scroll cancels both. */
  function interactive(e) { return e.target.closest && e.target.closest("a, button, input, label, summary"); }
  document.addEventListener("pointerdown", function (e) {
    if (!e.isPrimary || (e.button && e.button !== 0) || interactive(e)) { return; }
    var p = local(e);
    if (p.y < 0 || p.y > H) { return; }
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
      cam.pitch = Math.max(0.32, Math.min(1.25, cam.pitch + dy * 0.004));
      spinVel = -dx * 0.006 / Math.max(8, t - drag.lt);
      drag.lx = e.clientX; drag.ly = e.clientY; drag.lt = t;
      lastDrag = t;
      if (!raf) { draw(t); }
    }
  });
  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) { return; }
    var d = drag;
    drag = null;
    root.classList.remove("land-dragging");
    if (d.moved) { lastDrag = now(); return; }
    if (cancelled || (window.getSelection && String(window.getSelection()))) { return; }
    var p = local(e);
    startRace(mode === "3d" ? pickTerrain(p.x, p.y) : toWorld(p.x, p.y));
  }
  document.addEventListener("pointerup", function (e) { endDrag(e, false); });
  document.addEventListener("pointercancel", function (e) { endDrag(e, true); });

  var box = document.querySelector(".race");
  if (box) { box.hidden = false; }
  var btn = document.getElementById("drop-ball");
  if (btn) { btn.addEventListener("click", function () { startRace(idleStart()); }); }
  document.addEventListener("visibilitychange", function () { if (document.hidden) { stop(); } else { start(); } });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; if (visible) { start(); } else { stop(); } }).observe(canvas);
  }
  if ("MutationObserver" in window) {
    new MutationObserver(restyle).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  }
  onChange(mq("(prefers-color-scheme: dark)"), restyle);
  onChange(reduceMotion, function (e) {
    reduce = e.matches;
    if (reduce) { stop(); fallback(); firstRace(); } else { races = []; start(); }
  });
})();
