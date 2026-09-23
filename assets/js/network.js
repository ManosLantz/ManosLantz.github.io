/* Small interactive diagram of a dendritic layer.
   Builds an SVG into <figure id="net">. Hover or tap a node to trace its connections;
   the buttons switch between dendritic (sparse) and dense wiring. */
(function () {
  var fig = document.getElementById("net");
  if (!fig || !document.createElementNS) { return; }
  var NS = "http://www.w3.org/2000/svg";
  var W = 600, H = 250, TOP = 40, BOTTOM = 240;
  var layers = [
    { label: "Inputs", n: 12, x: 40, r: 5 },
    { label: "Dendrites", n: 8, x: 213, r: 7 },
    { label: "Somas", n: 4, x: 387, r: 8 },
    { label: "Output", n: 2, x: 560, r: 8 }
  ];

  function el(name, attrs) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) { e.setAttribute(k, attrs[k]); }
    return e;
  }
  function y(layer, i) { return TOP + (BOTTOM - TOP) * (i + 0.5) / layer.n; }

  /* Dendritic wiring: each dendrite reads three neighbouring inputs and feeds one soma.
     Somas connect to every output. Anything else only exists in dense mode. */
  function sparse(l, i, j) {
    if (l === 0) {
      var start = Math.round(j * (layers[0].n - 3) / (layers[1].n - 1));
      return i >= start && i < start + 3;
    }
    if (l === 1) { return Math.floor(i * layers[2].n / layers[1].n) === j; }
    return true;
  }

  var svg = el("svg", {
    viewBox: "0 0 " + W + " " + H,
    role: "img",
    "aria-label": "Diagram of a dendritic layer: twelve inputs, eight dendrites, four somas and two outputs. Each dendrite reads a few neighbouring inputs and feeds one soma."
  });
  var edges = el("g", { "class": "edges" });
  var nodes = el("g", { "class": "nodes" });
  var labels = el("g", { "class": "labels" });

  for (var l = 0; l < layers.length - 1; l++) {
    for (var i = 0; i < layers[l].n; i++) {
      for (var j = 0; j < layers[l + 1].n; j++) {
        edges.appendChild(el("line", {
          x1: layers[l].x, y1: y(layers[l], i), x2: layers[l + 1].x, y2: y(layers[l + 1], j),
          "class": "edge" + (sparse(l, i, j) ? " sparse" : ""),
          "data-a": l + ":" + i, "data-b": (l + 1) + ":" + j
        }));
      }
    }
  }
  layers.forEach(function (layer, l) {
    var t = el("text", { x: layer.x, y: 18, "text-anchor": "middle", "class": "net-label" });
    t.textContent = layer.label;
    labels.appendChild(t);
    for (var i = 0; i < layer.n; i++) {
      var id = l + ":" + i;
      nodes.appendChild(el("circle", { cx: layer.x, cy: y(layer, i), r: 14, "class": "hit", "data-id": id }));
      nodes.appendChild(el("circle", { cx: layer.x, cy: y(layer, i), r: layer.r, "class": "node", "data-id": id }));
    }
  });
  svg.appendChild(edges);
  svg.appendChild(nodes);
  svg.appendChild(labels);
  fig.insertBefore(svg, fig.querySelector("figcaption"));
  fig.hidden = false;

  var pinned = null;
  function nodeById(id) { return svg.querySelector('.node[data-id="' + id + '"]'); }
  function clear() {
    svg.classList.remove("tracing");
    var on = svg.querySelectorAll(".on");
    for (var k = 0; k < on.length; k++) { on[k].classList.remove("on"); }
  }
  function trace(id) {
    clear();
    svg.classList.add("tracing");
    var dense = fig.getAttribute("data-mode") === "dense";
    var all = edges.children;
    for (var k = 0; k < all.length; k++) {
      var e = all[k];
      if (!dense && !e.classList.contains("sparse")) { continue; }
      var a = e.getAttribute("data-a"), b = e.getAttribute("data-b");
      if (a === id || b === id) {
        e.classList.add("on");
        nodeById(a === id ? b : a).classList.add("on");
      }
    }
    nodeById(id).classList.add("on");
  }
  function idAt(ev) { var n = ev.target.closest ? ev.target.closest("[data-id]") : null; return n && n.getAttribute("data-id"); }

  svg.addEventListener("pointerover", function (ev) { var id = idAt(ev); if (id && !pinned) { trace(id); } });
  svg.addEventListener("pointerleave", function () { if (!pinned) { clear(); } });
  svg.addEventListener("click", function (ev) {
    var id = idAt(ev);
    if (!id || pinned === id) { pinned = null; clear(); return; }
    pinned = id;
    trace(id);
  });

  var buttons = fig.querySelectorAll(".net-btn");
  function setMode(btn) {
    fig.setAttribute("data-mode", btn.getAttribute("data-mode"));
    for (var k = 0; k < buttons.length; k++) { buttons[k].setAttribute("aria-pressed", String(buttons[k] === btn)); }
    if (pinned) { trace(pinned); } else { clear(); }
  }
  for (var b = 0; b < buttons.length; b++) {
    buttons[b].addEventListener("click", function () { setMode(this); });
  }
})();
