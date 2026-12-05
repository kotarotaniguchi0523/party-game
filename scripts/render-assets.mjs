/**
 * assets-src/*.svg を src/assets/*.webp（透明つき）に描き出す。開発のときに手で流す道具で、ビルドには入らない。
 *
 *   node scripts/render-assets.mjs
 *
 * Playwright の Chromium で SVG を開いて透明のまま撮り、canvas の toBlob("image/webp") で WebP にする。
 * 斜めのチップ（chip-*-side.svg）からは、チームの色を乗せるところ（class="team"）の型（chip-*-tint.webp）も作る。
 * 型は、team を白、ほかを黒で描いてから、明るさを不透明度にしたもの（上に重なる白い帯や照りのところは透ける）。
 * 絵を差し替えるときは SVG を直してこれを流すか、同じ名前と大きさの WebP を src/assets に直接置く。
 */
import { chromium } from "@playwright/test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = resolve("assets-src");
const OUT = resolve("src/assets");

/** 描き出す幅（px）と WebP の画質。高さは SVG の viewBox の比で決める。画面での大きさの 3 倍（DPR 3）を目安にする。 */
const WIDTH = [
  [/^chip-\d+-side$/, 96, 0.9],
  [/^chip-\d+$/, 192, 0.9],
  [/^coin(-tilt|-edge)?$/, 96, 0.9],
  [/^frame-gold$/, 120, 0.92],
  [/^emblem$/, 288, 0.88],
  [/^crown$/, 192, 0.9],
  [/^laurel$/, 480, 0.88],
  [/^felt$/, 192, 0.45],
  [/^sprig$/, 72, 0.9],
  [/^curtain$/, 270, 0.88],
  [/^chandelier$/, 240, 0.88],
];

/** SVG の width と height にかかわらず、画面いっぱい（＝描き出す大きさ）に描く。 */
const FILL = "svg { width: 100vw; height: 100vh; }";
/** 型を描くとき: team は白、ほかは黒。グラデーションは色だけ黒にして、透け具合（照り）は残す。 */
const TINT = `
  stop { stop-color: #000 !important; }
  [fill]:not([fill="none"], [fill^="url"]) { fill: #000 !important; }
  [stroke]:not([stroke="none"], [stroke^="url"]) { stroke: #000 !important; }
  .team[fill]:not([fill="none"]), .team [fill]:not([fill="none"]) { fill: #fff !important; }
  .team[stroke]:not([stroke="none"]), .team [stroke]:not([stroke="none"]) { stroke: #fff !important; }
`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
// SVG を開いたページでは HTML の canvas を作れないので、WebP にするのは別の白紙のページで行う
const encoder = await browser.newPage();

/** `mask` が true なら、明るさを不透明度にした黒い型にする（CSS の mask は不透明度を見る）。 */
async function toWebp(png, quality, mask = false) {
  const out = await encoder.evaluate(
    async ([base64, q, mask]) => {
      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      if (mask) {
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        const px = image.data;
        for (let i = 0; i < px.length; i += 4) {
          px[i + 3] = Math.round((px[i] * px[i + 3]) / 255);
          px[i] = px[i + 1] = px[i + 2] = 0;
        }
        context.putImageData(image, 0, 0);
      }
      const webp = await new Promise((done) => canvas.toBlob(done, "image/webp", q));
      const bytes = new Uint8Array(await webp.arrayBuffer());
      let text = "";
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    },
    [png.toString("base64"), quality, mask],
  );
  return Buffer.from(out, "base64");
}

async function render(file, name, width, quality, css = "", mask = false) {
  const [, , vw, vh] = readFileSync(file, "utf8")
    .match(/viewBox="([^"]+)"/)[1]
    .split(/\s+/)
    .map(Number);
  const height = Math.round((width * vh) / vw);
  await page.setViewportSize({ width, height });
  await page.goto(pathToFileURL(file).href);
  await page.evaluate((text) => {
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent = text;
    document.documentElement.appendChild(style);
  }, FILL + css);
  await page.waitForLoadState("load");
  const png = await page.screenshot({ omitBackground: true, type: "png" });
  const webp = await toWebp(png, quality, mask);
  writeFileSync(join(OUT, `${name}.webp`), webp);
  console.log(`${name}.webp ${width}x${height} ${webp.length} bytes`);
}

for (const entry of readdirSync(SRC)
  .filter((each) => each.endsWith(".svg"))
  .sort()) {
  const name = basename(entry, ".svg");
  const rule = WIDTH.find(([pattern]) => pattern.test(name));
  if (!rule) throw new Error(`${entry} の大きさが WIDTH にありません`);
  const [, width, quality] = rule;
  const file = join(SRC, entry);
  await render(file, name, width, quality);
  if (name.endsWith("-side")) await render(file, name.replace(/-side$/, "-tint"), width, quality, TINT, true);
}
await browser.close();
