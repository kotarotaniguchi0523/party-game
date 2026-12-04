import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    // Worker の設定は cloudflare.config.ts から読む。Start のサーバー側（ssr）を Worker の中で動かす
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tanstackStart({ prerender: { enabled: true } }),
    viteReact(),
  ],
  fmt: {
    printWidth: 120,
    ignorePatterns: ["src/routeTree.gen.ts", ".spec/**"],
  },
  lint: {
    ignorePatterns: ["src/routeTree.gen.ts"],
    options: { typeAware: true, typeCheck: true },
  },
});
