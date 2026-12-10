/**
 * assets-src/*.svg を src/assets/*.webp（透明つき）に描き出す。開発のときに手で流す道具で、ビルドには入らない。
 *
 *   node scripts/render-assets.mjs
 *
 * Playwright の Chromium で SVG を開いて透明のまま撮り、canvas の toBlob("image/webp") で WebP にする。
 * 斜めのチップ（chip-*-side.svg）は、チームの色の地（CSS の background-color）の上に重ねる絵にする。
 * SVG のまま（地 team は灰色の陰）と、team を黒にしたものの2枚を撮り、その差（地の色がどれだけ透けるか）を透け具合にする。
 * 陰は黒の透け具合に、白い帯やスペード、額面の色の輪は不透明のまま、照りは白の透け具合になる。
 * 絵を差し替えるときは SVG を直してこれを流すか、同じ名前と大きさの WebP を src/assets に直接置く。
 */
import { chromium } from "@playwright/test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SRC = path.resolve("assets-src");
const OUT = path.resolve("src/assets");

/** 描き出す幅（px）と WebP の画質。高さは SVG の viewBox の比で決める。画面での大きさの 3 倍（DPR 3）を目安にする。 */
const WIDTH = [
  [/^chip-\d+-side$/u, 96, 0.9],
  [/^chip-\d+$/u, 192, 0.9],
  [/^coin(?:-tilt|-edge)?$/u, 96, 0.9],
  [/^frame-gold$/u, 120, 0.92],
  [/^mic$/u, 96, 0.9],
  [/^crown$/u, 192, 0.9],
  [/^laurel$/u, 480, 0.88],
  [/^felt$/u, 192, 0.45],
  [/^sprig$/u, 72, 0.9],
  [/^curtain$/u, 270, 0.88],
  [/^chandelier$/u, 240, 0.88],
];

/** SVG の width と height にかかわらず、画面いっぱい（＝描き出す大きさ）に描く。 */
const FILL = "svg { width: 100vw; height: 100vh; }";
/** チームの色が黒のときの絵: 地（team）を黒で描く。 */
const TEAM_BLACK = `
  .team[fill]:not([fill="none"]), .team [fill]:not([fill="none"]) { fill: #000 !important; }
  .team[stroke]:not([stroke="none"]), .team [stroke]:not([stroke="none"]) { stroke: #000 !important; }
`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
// SVG を開いたページでは HTML の canvas を作れないので、WebP にするのは別の白紙のページで行う
const encoder = await browser.newPage();

/**
 * PNG を WebP にする。`black`（team を黒で描いた PNG）があれば、チームの色の地に重ねる絵にする。
 * 地が白のときの色 A と黒のときの色 B の差 A − B が、地の色の透ける割合。色は B を不透明度で割ったもの。
 * 形の外（どちらも透明）は透明のままにし、縁の丸めは CSS（border-radius）に任せる。
 */
async function toWebp(png, quality, black) {
  const out = await encoder.evaluate(
    async ([base64, webpQuality, blackBase64]) => {
      // ブラウザの中で動くので、外の関数は使えない。PNG（黒で描いた版があればそれも）を canvas に読む
      const [{ canvas, context, image }, blackLayer] = await Promise.all(
        [base64, blackBase64].map(async (data) => {
          if (data === undefined) return;
          const response = await fetch(`data:image/png;base64,${data}`);
          const bitmap = await createImageBitmap(await response.blob());
          const layer = document.createElement("canvas");
          layer.width = bitmap.width;
          layer.height = bitmap.height;
          const layerContext = layer.getContext("2d");
          layerContext.drawImage(bitmap, 0, 0);
          return {
            canvas: layer,
            context: layerContext,
            image: layerContext.getImageData(0, 0, layer.width, layer.height),
          };
        }),
      );
      if (blackLayer !== undefined) {
        const white = image.data;
        const dark = blackLayer.image.data;
        for (let i = 0; i < white.length; i += 4) {
          if (white[i + 3] !== 0) {
            const through = (white[i] + white[i + 1] + white[i + 2] - dark[i] - dark[i + 1] - dark[i + 2]) / 765;
            const alpha = Math.min(1, Math.max(0, 1 - through));
            for (let channel = 0; channel < 3; channel++) {
              white[i + channel] = alpha > 0 ? Math.min(255, Math.round(dark[i + channel] / alpha)) : 0;
            }
            white[i + 3] = Math.round(alpha * 255);
          }
        }
        context.putImageData(image, 0, 0);
      }
      const webp = await new Promise((resolve) => {
        canvas.toBlob(resolve, "image/webp", webpQuality);
      });
      const bytes = new Uint8Array(await webp.arrayBuffer());
      let text = "";
      for (const byte of bytes) text += String.fromCodePoint(byte);
      return btoa(text);
    },
    [png.toString("base64"), quality, black?.toString("base64")],
  );
  return Buffer.from(out, "base64");
}

/** SVG を描き出した大きさで撮る（透明のまま）。 */
async function shoot(file, width, css = "") {
  const [vw, vh] = /viewBox="(?<box>[^"]+)"/u
    .exec(readFileSync(file, "utf8"))
    .groups.box.split(/\s+/u)
    .slice(2)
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
  return { png: await page.screenshot({ omitBackground: true, type: "png" }), height };
}

/**
 * 横向きの絵（チームの色を黒にした版も描く）か。
 * @param {string} name 拡張子を除いたファイル名
 * @returns {boolean} 横向きなら true
 */
const isSide = (name) => name.endsWith("-side");

/**
 * SVG を1枚描き出して WebP に書く。
 * @param {string} entry SRC の中の SVG のファイル名
 * @returns {Promise<void>} 書き終わったら解ける
 */
async function render(entry) {
  const name = path.basename(entry, ".svg");
  const rule = WIDTH.find(([pattern]) => pattern.test(name) === true);
  if (rule === undefined) throw new Error(`${entry} の大きさが WIDTH にありません`);
  const [, width, quality] = rule;
  const file = path.join(SRC, entry);
  const { png, height } = await shoot(file, width);
  const black = isSide(name) ? await shoot(file, width, TEAM_BLACK).then((shot) => shot.png) : undefined;
  const webp = await toWebp(png, quality, black);
  writeFileSync(path.join(OUT, `${name}.webp`), webp);
  console.log(`${name}.webp ${width}x${height} ${webp.length} bytes`);
}

/**
 * 1つのページを使い回して撮るので、1枚ずつ順に描き出す（先頭を描き終えてから残りを描く）。
 * @param {readonly string[]} entries SVG のファイル名
 * @returns {Promise<void>} 全部書き終わったら解ける
 */
async function renderInOrder(entries) {
  if (entries.length === 0) return;
  const [first, ...rest] = entries;
  await render(first);
  await renderInOrder(rest);
}

await renderInOrder(
  readdirSync(SRC)
    .filter((each) => each.endsWith(".svg"))
    .toSorted(),
);
await browser.close();
