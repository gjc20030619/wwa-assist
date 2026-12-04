// 生成 鸣潮跟跑助手 的 icon.ico（多尺寸，PNG 压缩条目）
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function segDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function draw(N) {
  const buf = Buffer.alloc(N * N * 4);
  const cx = N / 2, cy = N / 2;
  const radius = N * 0.235;
  const ringR = N * 0.30, ringW = Math.max(1, N * 0.035);
  // 指北针：从圆心指向右上 45°，带尾部
  const ang = -Math.PI / 4;
  const tipX = cx + Math.cos(ang) * N * 0.30, tipY = cy + Math.sin(ang) * N * 0.30;
  const tailX = cx - Math.cos(ang) * N * 0.17, tailY = cy - Math.sin(ang) * N * 0.17;
  const half = N * 0.085; // 箭头半宽
  const px1 = cx + Math.cos(ang + Math.PI / 2) * half, py1 = cy + Math.sin(ang + Math.PI / 2) * half;
  const px2 = cx + Math.cos(ang - Math.PI / 2) * half, py2 = cy + Math.sin(ang - Math.PI / 2) * half;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = Math.max(radius - x, x - (N - radius), 0);
      const dy = Math.max(radius - y, y - (N - radius), 0);
      const d = Math.hypot(dx, dy);
      let a = 1;
      if (d > radius) a = 0;
      else if (d > radius - 1.2) a = (radius - d) / 1.2;

      // 深蓝 → 青 对角渐变
      const t = Math.min(1, Math.max(0, (x / N) * 0.5 + (y / N) * 0.5));
      let r = Math.round(13 + (18 - 13) * t);
      let g = Math.round(27 + (177 - 27) * t);
      let b = Math.round(42 + (168 - 42) * t);

      // 外圈
      const dc = Math.hypot(x - cx, y - cy);
      const ring = Math.abs(dc - ringR);
      if (ring < ringW / 2 + 0.8) {
        const k = Math.min(1, (ringW / 2 + 0.8 - ring) / 1.4) * 0.55;
        r += (255 - r) * k; g += (255 - g) * k; b += (255 - b) * k;
      }

      // 箭头三角形（尖端 + 两翼 + 尾部）
      const dTip = segDist(x, y, px1, py1, tipX, tipY);
      const dTip2 = segDist(x, y, px2, py2, tipX, tipY);
      const dBody = segDist(x, y, tailX, tailY, cx, cy);
      let hit = 0;
      const inTri = pointInTri(x, y, tipX, tipY, px1, py1, px2, py2);
      if (inTri) hit = 1;
      else if (dTip < 0.9 || dTip2 < 0.9) hit = 0.85;
      if (dBody < half * 0.34) hit = Math.max(hit, 0.95);
      if (hit > 0) {
        r += (255 - r) * hit * 0.96;
        g += (255 - g) * hit * 0.96;
        b += (255 - b) * hit * 0.96;
      }

      const o = (y * N + x) * 4;
      buf[o] = Math.min(255, Math.round(r));
      buf[o + 1] = Math.min(255, Math.round(g));
      buf[o + 2] = Math.min(255, Math.round(b));
      buf[o + 3] = Math.round(a * 255);
    }
  }
  return png(N, N, buf);
}

function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((s) => draw(s));

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

let offset = 6 + 16 * images.length;
const entries = [];
images.forEach((img, i) => {
  const s = sizes[i];
  const e = Buffer.alloc(16);
  e[0] = s >= 256 ? 0 : s;
  e[1] = s >= 256 ? 0 : s;
  e[2] = 0; e[3] = 0;
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(img.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += img.length;
  entries.push(e);
});

const out = Buffer.concat([header, ...entries, ...images]);
const target = path.join(__dirname, '..', 'build', 'icon.ico');
fs.writeFileSync(target, out);
console.log('icon.ico', (out.length / 1024).toFixed(1), 'KB, 尺寸', sizes.join('/'));

// 同时输出一张 256 png 便于预览
fs.writeFileSync(path.join(__dirname, '..', 'icon-preview.png'), images[images.length - 1]);
