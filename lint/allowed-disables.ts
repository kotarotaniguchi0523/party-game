/**
 * lint を外してよい行。道具がその書き方しか読まない所だけで、これ以外はどこで外しても lint/party.ts の no-disable が落とす。
 * エージェントのコミットはこのファイルを変えられない（.vite-hooks/commit-msg、scripts/agent-guard.ts）。
 */
export type AllowedDisable = { file: string; rule: string; reason: string };

export const ALLOWED_DISABLES: readonly AllowedDisable[] = [
  { file: "lint/party.ts", rule: "import/no-default-export", reason: "oxlint は jsPlugins を default export で読む" },
];
