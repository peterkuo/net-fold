// Original minimalist cross-net cube fold icon for net-fold (180, 192, 512 px).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([number(data.length), input, number(crc32(input))]);
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t)
  ];
}

// Cells of a classic 1-4-1 cross net (3 cols x 4 rows vertical orientation looks balanced in a square icon)
const cells = [
  [1, 0],
  [0, 1], [1, 1], [2, 1],
  [1, 2],
  [1, 3]
];
const cellColors = [
  [245, 243, 236], // warm paper
  [208, 220, 211], // soft sage
  [255, 254, 249], // root center bright paper
  [208, 220, 211], // soft sage
  [226, 217, 200], // kraft tint
  [245, 243, 236]  // warm paper
];

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  const bg = [52, 87, 71]; // moss green #345747
  const line = [44, 56, 47]; // deep ink #2c382f
  const fold = [96, 128, 110]; // soft fold crease
  const cellSize = n * 0.165;
  const startX = (n - cellSize * 3) / 2;
  const startY = (n - cellSize * 4) / 2;
  const border = Math.max(1.5, n * 0.011);

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let col = bg;
      const cx = (x + 0.5 - startX) / cellSize;
      const cy = (y + 0.5 - startY) / cellSize;
      const gx = Math.floor(cx);
      const gy = Math.floor(cy);
      const idx = cells.findIndex(([a, b]) => a === gx && b === gy);

      if (idx !== -1) {
        col = cellColors[idx];
        const fx = cx - gx;
        const fy = cy - gy;
        const distLeft = fx * cellSize;
        const distRight = (1 - fx) * cellSize;
        const distTop = fy * cellSize;
        const distBottom = (1 - fy) * cellSize;

        const hasL = cells.some(([a, b]) => a === gx - 1 && b === gy);
        const hasR = cells.some(([a, b]) => a === gx + 1 && b === gy);
        const hasT = cells.some(([a, b]) => a === gx && b === gy - 1);
        const hasB = cells.some(([a, b]) => a === gx && b === gy + 1);

        // Outer solid edge
        if ((!hasL && distLeft < border) || (!hasR && distRight < border) ||
            (!hasT && distTop < border) || (!hasB && distBottom < border)) {
          col = line;
        }
        // Dashed internal fold lines
        const dashOnY = Math.floor(fy * 5) % 2 === 0;
        const dashOnX = Math.floor(fx * 5) % 2 === 0;
        if ((hasL && distLeft < border * 0.65 && dashOnY) ||
            (hasR && distRight < border * 0.65 && dashOnY) ||
            (hasT && distTop < border * 0.65 && dashOnX) ||
            (hasB && distBottom < border * 0.65 && dashOnX)) {
          col = fold;
        }
      } else {
        // Subtle outer soft vignette frame for tactile paper badge feel
        const edgeDist = Math.min(x, n - 1 - x, y, n - 1 - y);
        if (edgeDist < n * 0.03) col = mix(bg, [38, 66, 54], 0.35);
      }
      data.writeUIntBE((col[0] << 16) | (col[1] << 8) | col[2], y * (n * 3 + 1) + 1 + x * 3, 3);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([number(n), number(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated icons/app-{180,192,512}.png');
