// 生成占位图标:assets/icon.png (32x32 托盘用) 和 assets/icon-256.png (256x256 安装包/exe 用)。正式图标以后替换。
import fs from 'node:fs';
import zlib from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

// 圆角紫色方块,中间一个白色"话筒"形状(胶囊 + 底座)
function makePng(S) {
  const row = S * 4 + 1;
  const raw = Buffer.alloc(row * S);
  const r = S * 0.22, m = S * 0.06;
  const inRound = (x, y) => {
    if (x < m || y < m || x > S - m || y > S - m) return false;
    const cx = Math.min(Math.max(x, m + r), S - m - r), cy = Math.min(Math.max(y, m + r), S - m - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const capW = S * 0.14, capTop = S * 0.2, capBot = S * 0.55;
  const inMic = (x, y) => {
    const dx = Math.abs(x - S / 2);
    if (dx <= capW && y >= capTop + capW && y <= capBot) return true;
    if ((x - S / 2) ** 2 + (y - (capTop + capW)) ** 2 <= capW * capW) return true;
    if ((x - S / 2) ** 2 + (y - capBot) ** 2 <= capW * capW) return true;
    // 拾音弧
    const d = Math.hypot(x - S / 2, y - capBot);
    if (y >= capBot && d >= S * 0.2 && d <= S * 0.2 + S * 0.035) return true;
    // 底座
    if (y >= S * 0.80 && y <= S * 0.80 + S * 0.035 && dx <= S * 0.13) return true;
    if (dx <= S * 0.017 && y >= capBot + S * 0.2 && y <= S * 0.8) return true;
    return false;
  };
  for (let y = 0; y < S; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < S; x++) {
      const o = y * row + 1 + x * 4;
      if (!inRound(x + 0.5, y + 0.5)) { raw[o + 3] = 0; continue; }
      const mic = inMic(x + 0.5, y + 0.5);
      raw[o] = mic ? 255 : 0x4f; raw[o + 1] = mic ? 255 : 0x46; raw[o + 2] = mic ? 255 : 0xe5; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(new URL('../assets/', import.meta.url), { recursive: true });
for (const [name, size] of [['icon.png', 32], ['icon-256.png', 256]]) {
  const png = makePng(size);
  fs.writeFileSync(new URL(`../assets/${name}`, import.meta.url), png);
  console.log(`assets/${name} written (${size}x${size}, ${png.length} bytes)`);
}
