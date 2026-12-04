"use strict";
const {drawDisc: sketchDial} = window.GdiscDraw;
const canvas = document.getElementById("disc");
const ctx = canvas.getContext("2d");
let state = {
  highlight: "",
  labels: {},
  hold: false
};

function setup() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sketch();
}

function sketch() {
  sketchDial(ctx, {
    width: window.innerWidth,
    height: window.innerHeight,
    highlight: state.highlight,
    labels: state.labels,
    hold: state.hold
  });
}
window.discApi.onState(envelope => {
  if (!envelope) return;
  state = {
    highlight: typeof envelope.highlight === "string" ? envelope.highlight : "",
    labels: envelope.labels && typeof envelope.labels === "object" ? envelope.labels : state.labels,
    hold: !!envelope.hold
  };
  sketch();
});
window.addEventListener("resize", setup);
setup();
