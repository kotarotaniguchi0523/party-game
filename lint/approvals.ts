/**
 * lint を外す行（disables）と、lint の設定を緩める変更（config）の承認。
 * エージェントは approvedBy と approvedAt を null にした「頼む行」だけを足せる。承認の2つは人が書く
 * （コミットとプッシュのフックが、エージェントのコミットの承認を落とし、承認待ちのまま main へ送るのを落とす）。
 */
export type Approval = {
  /** なぜ外すか（コードで直せない訳）。 */
  reason: string;
  /** 承認した人。頼んでいるあいだは null。 */
  approvedBy: string | null;
  /** 承認した日（YYYY-MM-DD）。頼んでいるあいだは null。 */
  approvedAt: string | null;
};

/** 1つの `oxlint-disable` の行の、1つの規則。同じファイルで同じ規則を2回外すなら2行書く。 */
export type DisableApproval = Approval & { file: string; rule: string };

/** lint の設定（lint/config.ts）を緩める変更。lint/config-lock.json にある形からの差。 */
export type ConfigApproval = Approval & { change: string };

export const disables: DisableApproval[] = [
  {
    file: "lint/party.ts",
    rule: "import/no-default-export",
    reason: "oxlint は jsPlugins を default export で読む（名前つきの export では読み込めない）",
    approvedBy: null,
    approvedAt: null,
  },
];

export const config: ConfigApproval[] = [
  {
    change: 'rules["party/disable-pending"]: "warn" で足した',
    reason:
      "承認を待つ外す行は、手元の lint では知らせ（warn）にとどめて作業を止めない。main へ送るのはプッシュのフックが承認を確かめてから",
    approvedBy: null,
    approvedAt: null,
  },
];
