// Renders every app icon from the master, public/icon.svg (a calendar page on a peach-to-coral squircle, drawn like
// the icons of the developer's other apps). Run after changing the master:   node scripts/icons.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (p) => path.join(root, p);
const master = fs.readFileSync(at("public/icon.svg"), "utf8").trim();
const defs = master.match(/<defs>([\s\S]*?)<\/defs>/)[1];
const glyph = master.match(/<g filter="url\(#s\)">([\s\S]*)<\/g><\/svg>$/)[1];
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${defs}</defs>${inner}</svg>`;
// the glyph, scaled about the middle so it fits a circle of the given share of the side
const art = (k) => `<g filter="url(#s)" transform="translate(256 256) scale(${k}) translate(-256 -256)">${glyph}</g>`;
const bg = '<rect width="512" height="512" fill="url(#g)"/>';

const icons = {
  full: master,
  // PWA maskable: full-bleed colour, the glyph inside the inner 80% circle
  maskable: svg(bg + art(0.8)),
  // Android adaptive layers (108dp canvas, 66dp safe circle)
  background: svg(bg),
  foreground: svg(art(0.66)),
  // Android 7.1 round launcher
  round: svg(`<clipPath id="disc"><circle cx="256" cy="256" r="256"/></clipPath><g clip-path="url(#disc)">${bg}${art(0.84)}</g>`),
};

function png(text, size, out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = new Resvg(text, { fitTo: { mode: "width", value: Math.round(size) }, background: "rgba(0,0,0,0)" });
  fs.writeFileSync(out, r.render().asPng());
}

// web / PWA (notifications use icon-192)
png(icons.full, 192, at("public/icon-192.png"));
png(icons.full, 512, at("public/icon-512.png"));
png(icons.maskable, 512, at("public/icon-maskable-512.png"));
// desktop: electron-builder makes the Windows .ico and the Mac .icns from icon.png, Linux takes icons/
png(icons.full, 1024, at("desktop/icon.png"));
for (const n of [16, 24, 32, 48, 64, 128, 256, 512]) png(icons.full, n, at(`desktop/icons/${n}x${n}.png`));
// Android launcher: 48dp legacy icons, 108dp adaptive layers
const res = "android/android/app/src/main/res";
for (const [d, k] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  png(icons.full, 48 * k, at(`${res}/mipmap-${d}/ic_launcher.png`));
  png(icons.round, 48 * k, at(`${res}/mipmap-${d}/ic_launcher_round.png`));
  png(icons.foreground, 108 * k, at(`${res}/mipmap-${d}/ic_launcher_foreground.png`));
  png(icons.background, 108 * k, at(`${res}/mipmap-${d}/ic_launcher_background.png`));
}
// Android splash (before Android 12): the icon at 30% of the short side on the app's dark background
for (const dir of fs.readdirSync(at(res)).filter((d) => d.startsWith("drawable"))) {
  const file = at(`${res}/${dir}/splash.png`);
  if (!fs.existsSync(file)) continue;
  const head = fs.readFileSync(file);
  const w = head.readUInt32BE(16), h = head.readUInt32BE(20), n = Math.round(Math.min(w, h) * 0.3);
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#111218"/><svg x="${(w - n) / 2}" y="${(h - n) / 2}" width="${n}" height="${n}" viewBox="0 0 512 512">${master.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</svg></svg>`;
  png(s, w, file);
}
console.log("icons written");
