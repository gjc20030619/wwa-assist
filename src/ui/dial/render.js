"use strict";
(() => {
  const WEDGE_STEP = Math.PI / 4;
  const WEDGE_HALF = WEDGE_STEP / 2;
  const SECTORS = ["e", "se", "s", "sw", "w", "nw", "n", "ne"];
  const PIGMENT = "rgba(238,242,236,0.9)";
  const PIGMENT_DIM = "rgba(238,242,236,0.52)";
  const MARK = "240,180,41";
  const FROST = "rgba(14,18,15,0.78)";
  function settleFont(ctx, text, maxWidth) {
    for (let size = 15; size >= 9; size -= 1) {
      ctx.font = `600 ${size}px "Microsoft YaHei", system-ui, sans-serif`;
      if (ctx.measureText(text).width <= maxWidth) return size;
    }
    ctx.font = `600 9px "Microsoft YaHei", system-ui, sans-serif`;
    return 9;
  }
  function sketchDial(ctx, options) {
    const {width, height, highlight: highlight = "", hold: hold = false, labels: labels = {}, hint: hint = "推杆选择"} = options;
    const cx = width / 2;
    const cy = height / 2;
    const outer = Math.min(cx, cy) * 0.9;
    const inner = outer * 0.34;
    ctx.clearRect(0, 0, width, height);
    ctx.beginPath();
    ctx.arc(cx, cy, outer, 0, Math.PI * 2);
    ctx.fillStyle = FROST;
    ctx.fill();
    for (let i = 0; i < SECTORS.length; i += 1) {
      const direction = SECTORS[i];
      const mid = i * WEDGE_STEP;
      const active = highlight === direction;
      wedgePath(ctx, cx, cy, mid, inner, outer - (active ? 0 : 2));
      if (active) {
        const glow = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
        glow.addColorStop(0, `rgba(${MARK},0.42)`);
        glow.addColorStop(1, `rgba(${MARK},0.16)`);
        ctx.fillStyle = glow;
        ctx.fill();
        ctx.strokeStyle = `rgba(${MARK},0.95)`;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.04)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.16)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    for (let i = 0; i < SECTORS.length; i += 1) {
      const direction = SECTORS[i];
      const mid = i * WEDGE_STEP;
      const active = highlight === direction;
      const text = labels[direction] || direction;
      const radius = (inner + outer) / 2;
      const tx = cx + Math.cos(mid) * radius;
      const ty = cy + Math.sin(mid) * radius;
      const size = settleFont(ctx, text, (outer - inner) * 0.82);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = active ? "#fff8e6" : PIGMENT_DIM;
      ctx.fillText(text, tx, ty + (size >= 12 ? 0 : 1));
    }
    ctx.beginPath();
    ctx.arc(cx, cy, inner * 0.82, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(8,11,9,0.86)";
    ctx.fill();
    ctx.strokeStyle = highlight ? `rgba(${MARK},0.8)` : "rgba(255,255,255,0.2)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 12px "Microsoft YaHei", system-ui, sans-serif`;
    ctx.fillStyle = highlight ? PIGMENT : PIGMENT_DIM;
    ctx.fillText(highlight ? hold ? "回中恢复" : "松杆触发" : hint, cx, cy);
  }
  function wedgePath(ctx, cx, cy, mid, inner, outer) {
    ctx.beginPath();
    ctx.arc(cx, cy, outer, mid - WEDGE_HALF, mid + WEDGE_HALF);
    ctx.arc(cx, cy, inner, mid + WEDGE_HALF, mid - WEDGE_HALF, true);
    ctx.closePath();
  }
  window.GdiscDraw = {
    SECTORS,
    drawDisc: sketchDial
  };
})();
