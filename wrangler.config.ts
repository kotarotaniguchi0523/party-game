import { defineWranglerConfig } from "wrangler/experimental-config";

// cf が内部で使うバンドラー（Wrangler）向けの設定。Worker 自体の設定は cloudflare.config.ts に書く。
export default defineWranglerConfig(() => ({
	// スタックトレースを元の TypeScript の行番号に戻す。解決できないマップがあればデプロイを失敗させる
	uploadSourceMaps: true,
	assetsDirectory: "./public",
}));
