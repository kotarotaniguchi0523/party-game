/**
 * 本番へのデプロイ（pnpm run deploy）の前に流す。Workers Builds（main へのマージで動く）の中でなければ止める。
 * Workers Builds はビルドの環境に WORKERS_CI=1 を入れる。
 */
import { pathToFileURL } from "node:url";
import { say } from "../lint/say.ts";

/** 本番へ出してよくなければ、止める訳の文。出してよければ null。 */
export function deployRefusal(env: Readonly<Record<string, string | undefined>>): string | null {
  if (env.WORKERS_CI === "1") return null;
  return say(
    "ops/no-prod-deploy",
    "Workers Builds の外から本番へデプロイしようとした",
    "本番へ出すのは main へのマージで動く Workers Builds だけ。手元から出すと、確かめていない版が遊んでいる人に届く",
    "PR を出して main へマージする。検証環境は人に頼まれたときだけ pnpm deploy:staging（例: README.md）",
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const refusal = deployRefusal(process.env);
  if (refusal !== null) {
    console.error(refusal);
    process.exit(1);
  }
}
