/**
 * assets-src/*.svg を src/assets/*.webp（透明つき）に描き出す。開発のときに手で流す道具で、ビルドには入らない。
 *
 *   node scripts/render-assets.mjs
 *
 * Playwright の Chromium で SVG を開いて透明のまま撮り、canvas の toBlob("image/webp") で WebP にする。
 * 斜めのチップ（chip-*-side.svg）からは、チームの色を乗せる溝（#team）だけを描いた型（chip-*-stripe.webp）も作る。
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
  [/^coin$/, 96, 0.9],
  [/^frame-gold$/, 120, 0.92],
  [/^emblem$/, 288, 0.88],
  [/^crown$/, 192, 0.9],
  [/^laurel$/, 480, 0.88],
  [/^felt$/, 192, 0.45],
];

/** SVG の width と height にかかわらず、画面いっぱい（＝描き出す大きさ）に描く。 */
const FILL = "svg { width: 100vw; height: 100vh; }";
const ONLY_TEAM = "svg > :not(#team):not(defs) { visibility: hidden !important; }";

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
// SVG を開いたページでは HTML の canvas を作れないので、WebP にするのは別の白紙のページで行う
const encoder = await browser.newPage();

async function toWebp(png, quality) {
  const out = await encoder.evaluate(
    async ([base64, q]) => {
      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      const webp = await new Promise((done) => canvas.toBlob(done, "image/webp", q));
      const bytes = new Uint8Array(await webp.arrayBuffer());
      let text = "";
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    },
    [png.toString("base64"), quality],
  );
  return Buffer.from(out, "base64");
}

async function render(file, name, width, quality, css = "") {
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
  const webp = await toWebp(png, quality);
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
  if (name.endsWith("-side")) await render(file, name.replace(/-side$/, "-stripe"), width, quality, ONLY_TEAM);
}
await browser.close();
