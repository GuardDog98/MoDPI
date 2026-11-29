#!/usr/bin/env node
'use strict';

/*
 * MoDPI simge üretici — kullanıcının mlogo.png dosyasından tüm türevleri üretir.
 * Çalıştırma: node_modules/.bin/electron scripts/make-icons.js
 * (nativeImage için Electron gerekir)
 *
 * Girdi : public/mlogo.png  (1254x1254, kullanıcı logosu)
 * Çıktılar:
 *   public/mlogo.ico      — 16/32/48/256 (Windows exe / kurulum)
 *   public/tray-on.ico    — 16/32 (koruma açık; logo aynen)
 *   public/tray-off.ico   — 16/32 (koruma kapalı; gri tonlu)
 *   public/tray-on.png    — 32 (önizleme / hata ayıklama)
 *   public/tray-off.png   — 32 (gri tonlu)
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { app, nativeImage } = require('electron');

const OUT = path.join(__dirname, '..', 'public');
const SRC = path.join(OUT, 'mlogo.png');

function crc32(buf) {
  let c, table = crc32.table;
  if (!table) {
    table = crc32.table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function pngBuffer(rgba, w, h) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 4);
    raw[row] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, row + 1);
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}
function writePng(file, rgba, w, h) { fs.writeFileSync(file, pngBuffer(rgba, w, h)); }
function writeIco(file, images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  const entries = [], blobs = [];
  let offset = 6 + images.length * 16;
  for (const img of images) {
    const png = pngBuffer(img.rgba, img.size, img.size);
    const e = Buffer.alloc(16);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 0);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 1);
    e.writeUInt8(0, 2); e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8); e.writeUInt32LE(offset, 12);
    entries.push(e); blobs.push(png);
    offset += png.length;
  }
  fs.writeFileSync(file, Buffer.concat([header, ...entries, ...blobs]));
}

function toGray(rgba) {
  const out = Buffer.alloc(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const y = Math.round(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
    out[i] = y; out[i + 1] = y; out[i + 2] = y; out[i + 3] = rgba[i + 3];
  }
  return out;
}

app.whenReady().then(() => {
  const src = nativeImage.createFromPath(SRC);
  if (src.isEmpty()) { console.error('[ikonlar] mlogo.png okunamadı'); app.exit(1); }
  const size = src.getSize();
  console.log(`[ikonlar] kaynak: ${size.width}x${size.height}`);

  // Tepsi için: logonun M + WiFi bölgesini kırp (yazı bölgesi hariç) — 16/32 px'te okunur
  const crop = {
    x: Math.floor(size.width * 0.16),
    y: Math.floor(size.height * 0.065),
    width: Math.floor(size.width * 0.68),
    height: Math.floor(size.width * 0.68),
  };
  const glyph = src.crop(crop);
  console.log(`[ikonlar] tepsi kırpımı: ${crop.x},${crop.y} ${crop.width}x${crop.height}`);

  const scaled = (px, img) => {
    const r = (img || src).resize({ width: px, height: px, quality: 'best' });
    return Buffer.from(r.toBitmap()); // BGRA
  };
  const toRGBA = (bgra) => {
    const out = Buffer.alloc(bgra.length);
    for (let i = 0; i < bgra.length; i += 4) {
      out[i] = bgra[i + 2]; out[i + 1] = bgra[i + 1]; out[i + 2] = bgra[i]; out[i + 3] = bgra[i + 3];
    }
    return out;
  };
  /*
   * Alfa ağırlıklı kutu filtresi ile küçültme (RGBA giriş/çıkış).
   * nativeImage.resize() şeffaf (alfa=0) piksellerin RGB'sini yeniden alfaya
   * karıştırdığı için maskelenen yazı küçük boyutlarda geri beliriyordu.
   * Burada her hedef piksel, kaynak kutudaki piksellerin alfa ağırlıklı
   * ortalamasıdır; alfa=0 pikseller katkı vermez.
   */
  const downscale = (rgba, sw, sh, dw) => {
    const dh = dw;
    const out = Buffer.alloc(dw * dh * 4);
    for (let dy = 0; dy < dh; dy++) {
      const sy0 = Math.floor((dy * sh) / dh);
      const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * sh) / dh));
      for (let dx = 0; dx < dw; dx++) {
        const sx0 = Math.floor((dx * sw) / dw);
        const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * sw) / dw));
        let sa = 0, sr = 0, sg = 0, sb = 0, n = 0;
        for (let y = sy0; y < sy1; y++) {
          let idx = (y * sw + sx0) * 4;
          for (let x = sx0; x < sx1; x++, idx += 4) {
            const a = rgba[idx + 3];
            sa += a; sr += rgba[idx] * a; sg += rgba[idx + 1] * a; sb += rgba[idx + 2] * a;
            n++;
          }
        }
        const o = (dy * dw + dx) * 4;
        if (sa > 0) {
          out[o] = Math.round(sr / sa);
          out[o + 1] = Math.round(sg / sa);
          out[o + 2] = Math.round(sb / sa);
          out[o + 3] = Math.round(sa / n);
        }
      }
    }
    return out;
  };

  const sizes = [16, 32, 48, 256];
  // Görev çubuğu/küçük boyutlar: tam logo 16-48 px'te okunmuyor. Küçük
  // kareler için:
  //   1) "MoDPI" yazı bandı maskelenir (yazı tam olarak h*0.622'de başlıyor),
  //   2) geri kalan amblemin (M + WiFi + halka + kilit) sınırlayıcı kutusu
  //      ölçülür ve kare kutunun TAM merkezine oturtulur.
  // Böylece simge kutuda görsel olarak tam hizalı olur. 256 px'te tam logo kalır.
  const w0 = size.width, h0 = size.height;
  const rgbaOrig = toRGBA(Buffer.from(src.toBitmap()));   // maskelenmemiş (256 px için)
  const rgbaFull = Buffer.from(rgbaOrig);                 // kopya: yazı maskelenecek
  const textTop = Math.round(h0 * 0.622);            // 1254 -> 780
  for (let y = textTop; y < h0; y++) {
    for (let x = 0; x < w0; x++) rgbaFull[(y * w0 + x) * 4 + 3] = 0;
  }
  let bx0 = w0, bx1 = -1, by0 = h0, by1 = -1;
  for (let y = 0; y < h0; y++) {
    for (let x = 0; x < w0; x++) {
      if (rgbaFull[(y * w0 + x) * 4 + 3] > 40) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
  }
  const bcx = Math.round((bx0 + bx1) / 2);
  const bcy = Math.round((by0 + by1) / 2);
  // Kare kenarı: içerik + %6 pay; ancak merkezden görüntü kenarına olan en
  // kısa mesafeyle sınırlanır, böylece kare görüntü dışına taşmaz.
  const side = Math.min(
    w0,
    Math.round(Math.max(bx1 - bx0 + 1, by1 - by0 + 1) * 1.06),
    2 * bcx, 2 * (w0 - bcx), 2 * bcy, 2 * (h0 - bcy)
  );
  const x0 = bcx - (side >> 1);
  const y0 = bcy - (side >> 1);
  const markRgba = Buffer.alloc(side * side * 4);
  for (let y = 0; y < side; y++) {
    const from = ((y0 + y) * w0 + x0) * 4;
    rgbaFull.copy(markRgba, y * side * 4, from, from + side * 4);
  }
  console.log(`[ikonlar] amblem bbox: x=[${bx0},${bx1}] y=[${by0},${by1}] merkez=(${bcx},${bcy})`);
  console.log(`[ikonlar] küçük boyut kırpımı: ${x0},${y0} ${side}x${side} (yazı üstü: ${textTop})`);
  const imgs = {};
  // Küçültme kendi alfa ağırlıklı filtremizle yapılır (nativeImage.resize
  // maskelenen şeffaf piksellerin rengini alfaya taşıyordu).
  for (const s of [16, 32, 48]) imgs[s] = downscale(markRgba, side, side, s);
  imgs[256] = downscale(rgbaOrig, w0, h0, 256);
  const trayImgs = {};
  for (const s of [16, 32]) trayImgs[s] = toRGBA(scaled(s, glyph));

  writeIco(path.join(OUT, 'mlogo.ico'), sizes.map((s) => ({ size: s, rgba: imgs[s] })));
  console.log('[ikonlar] mlogo.ico (16/32/48/256)');

  writeIco(path.join(OUT, 'tray-on.ico'), [
    { size: 16, rgba: trayImgs[16] },
    { size: 32, rgba: trayImgs[32] },
  ]);
  console.log('[ikonlar] tray-on.ico');

  const gray32 = toGray(trayImgs[32]);
  const gray16 = toGray(trayImgs[16]);
  writeIco(path.join(OUT, 'tray-off.ico'), [
    { size: 16, rgba: gray16 },
    { size: 32, rgba: gray32 },
  ]);
  console.log('[ikonlar] tray-off.ico (gri)');

  writePng(path.join(OUT, 'tray-on.png'), trayImgs[32], 32, 32);
  writePng(path.join(OUT, 'tray-off.png'), gray32, 32, 32);
  writePng(path.join(OUT, 'icon.png'), toRGBA(scaled(256, src)), 256, 256);
  console.log('[ikonlar] tamam');
  app.quit();
});
