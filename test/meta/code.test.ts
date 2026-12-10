/**
 * コードの形の決まり（依存、色、形と型、保存の形、デプロイ）。
 */
import { describe, expect, it } from "vite-plus/test";
import { deployRefusal } from "../../scripts/deploy-guard.ts";
import { readText } from "../../scripts/repo-files.ts";
import { SavedRoomSchema } from "../../src/server/room/usecase/saved";
import { ClientReportsSchema } from "../../src/shared/report";
import { demoMachine } from "../../src/server/room/workflow/demo-machine";
import { createRoomMachine } from "../../src/server/room/workflow/room-machine";
import { added, readLock, removed } from "./locks.ts";
import { explain } from "./rule.ts";
import { describeShape, keyPaths } from "./shape.ts";
import type { Shape } from "./shape.ts";
import { colorLiterals, dependencyNames, handWrittenSchemaTypes, loadedModules } from "./sources.ts";

type Allowed = Record<string, { reason: string; decidedAt: string }>;

/** 形があるのに型を手で書いてよいものと、その訳。 */
const HAND_WRITTEN: Record<string, string> = {
  "src/server/room/usecase/saved.ts: SavedRoom":
    "書くときの形。XState の getPersistedSnapshot が作るもので、読むときの形（XState が足す項目を通す）より狭く書く",
  "src/server/room/service/stored.ts: Stored": "書くときの形。saved が SavedRoom（上）なので、形から作れない",
  "src/server/room/service/stored.ts: StoredData":
    "書くときの形は Dataset の配列。読むときは前の版のデータもあるので unknown で受けて検査し直す",
};

describe("依存", () => {
  const allowed = readLock("deps.json") as Allowed;

  it("package.json の依存は、どれも許した一覧（test/locks/deps.json）に訳と日付がある", () => {
    // Act
    const unlisted = dependencyNames().filter((name) => {
      const entry = allowed[name];
      return entry === undefined || entry.reason.trim() === "" || !/^\d{4}-\d{2}-\d{2}$/u.test(entry.decidedAt);
    });

    // Assert
    expect(
      unlisted,
      explain({
        id: "deps/allow-list",
        what: `許した一覧にない依存がある（${unlisted.join("、")}）`,
        why: "依存は1つ足すごとに、乗っ取られた版が入る口が増える。足すのは人が決める",
        instead: "足す前に人に聞き、決まったら訳と日付を一覧に書いてもらう（例: test/locks/deps.json）",
      }),
    ).toEqual([]);
  });

  it("使わなくなった依存は、許した一覧からも消す", () => {
    // Act
    const names = dependencyNames();
    const stale = Object.keys(allowed).filter((name) => !names.includes(name));

    // Assert
    expect(
      stale,
      explain({
        id: "deps/allow-list",
        what: `package.json にない依存が一覧に残っている（${stale.join("、")}）`,
        why: "残すと、あとで同じ名前を足したときに、人に聞かずに通ってしまう",
        instead: "一覧から消す（例: test/locks/deps.json）",
      }),
    ).toEqual([]);
  });
});

describe("色", () => {
  it("色の値をじかに書いた数は、ファイルごとに鍵（test/locks/color-literals.json）より増えない", () => {
    // Arrange
    const lock = readLock("color-literals.json") as Record<string, number>;

    // Act
    const grown = Object.entries(colorLiterals()).flatMap(([file, count]) =>
      count > (lock[file] ?? 0) ? [`${file}: ${count}（鍵は ${lock[file] ?? 0}）`] : [],
    );

    // Assert
    expect(
      grown,
      explain({
        id: "ui/color-tokens",
        what: `色の値をじかに書いたところが増えた（${grown.join("、")}）`,
        why: "色がばらばらに書いてあると、合わせたい色を直すときに漏れ、似ているが違う色が増える",
        instead: "src/styles/app.css の :root の色（var(--…)）を使う（例: src/styles/app.css）",
      }),
    ).toEqual([]);
  });

  it("色の値を減らしたら、鍵の数も減らす", () => {
    // Arrange
    const lock = readLock("color-literals.json") as Record<string, number>;
    const current = colorLiterals();

    // Act
    const shrunk = Object.entries(lock).flatMap(([file, count]) =>
      (current[file] ?? 0) < count ? [`${file}: ${current[file] ?? 0}（鍵は ${count}）`] : [],
    );

    // Assert
    expect(
      shrunk,
      explain({
        id: "ui/color-tokens",
        what: `色の値が減ったのに、鍵の数が前のまま（${shrunk.join("、")}）`,
        why: "鍵を減らさないと、あとで同じ数だけ増やしても気付けない",
        instead: "鍵の数をいまの数にする（例: test/locks/color-literals.json）",
      }),
    ).toEqual([]);
  });
});

describe("形と型", () => {
  it("形（XxxSchema）のある型は、形から作る（v.InferOutput）", () => {
    // Act
    const handWritten = handWrittenSchemaTypes().filter((name) => !(name in HAND_WRITTEN));

    // Assert
    expect(
      handWritten,
      explain({
        id: "boundary/schema-types",
        what: `形があるのに、型を手で書いている（${handWritten.join("、")}）`,
        why: "形と型を別々に書くと、片方だけ変えたときに、検査を通った値が型と合わなくなる",
        instead: "export type Xxx = v.InferOutput<typeof XxxSchema> と書く（例: src/shared/report.ts）",
      }),
    ).toEqual([]);
  });
});

describe("保存の形", () => {
  it("保存の形（SavedRoomSchema）が変わったら、機械の版も変わっている", () => {
    // Arrange
    const lock = readLock("saved-shape.json") as { versions: { room: string; demo: string }; shape: Shape };
    const versions = { room: createRoomMachine([]).version, demo: demoMachine.version };
    const shape = describeShape(SavedRoomSchema);

    // Act
    const sameVersions = JSON.stringify(versions) === JSON.stringify(lock.versions);
    const sameShape = JSON.stringify(shape) === JSON.stringify(lock.shape);

    // Assert
    expect(
      !sameVersions || sameShape,
      explain({
        id: "server/saved-version",
        what: "保存の形が変わったのに、機械の版（room-machine と demo-machine の version）が前のまま",
        why: "版が同じだと、古い形で置いたルームを新しい形として読み、遊んでいる途中のルームが壊れる",
        instead:
          "機械の version を上げ、置いてあるルームを捨ててよいか人に聞き、鍵を作り直す（例: src/server/room/workflow/room-machine.ts）",
      }),
    ).toBe(true);
  });

  it("機械の版を上げたら、鍵（test/locks/saved-shape.json）も作り直す", () => {
    // Arrange
    const lock = readLock("saved-shape.json") as { versions: { room: string; demo: string } };

    // Act
    const versions = { room: createRoomMachine([]).version, demo: demoMachine.version };

    // Assert
    expect(
      versions,
      explain({
        id: "server/saved-version",
        what: "機械の版が鍵と違う",
        why: "鍵が古いままだと、次に形を変えたときに版の上げ忘れに気付けない",
        instead: "鍵の versions と shape をいまの値にする（例: test/locks/saved-shape.json）",
      }),
    ).toEqual(lock.versions);
  });
});

describe("本番へのデプロイ", () => {
  it("pnpm run deploy は、Workers Builds の外では止まる", () => {
    // Act
    const script = (JSON.parse(readText("package.json")) as { scripts: Record<string, string> }).scripts.deploy ?? "";

    // Assert
    expect(
      script.startsWith("node scripts/deploy-guard.ts && ") && deployRefusal({}) !== null,
      explain({
        id: "ops/no-prod-deploy",
        what: "package.json の deploy が、Workers Builds の外かを確かめずに本番へ出す",
        why: "手元から本番へ出すと、確かめていない版が遊んでいる人に届く",
        instead: "deploy を node scripts/deploy-guard.ts && cf deploy にする（例: scripts/deploy-guard.ts）",
      }),
    ).toBe(true);
  });

  it("Workers Builds の中（WORKERS_CI=1）では止めない", () => {
    // Act
    const refusal = deployRefusal({ WORKERS_CI: "1" });

    // Assert
    expect(
      refusal,
      explain({
        id: "ops/no-prod-deploy",
        what: "Workers Builds の中なのに、デプロイを止めた",
        why: "止めると、main へのマージで本番へ出なくなる",
        instead: "WORKERS_CI が 1 なら通す（例: scripts/deploy-guard.ts）",
      }),
    ).toBeNull();
  });
});

describe("端末の知らせ", () => {
  const lock = readLock("report-keys.json") as string[];
  const keys = keyPaths(describeShape(ClientReportsSchema));

  it("知らせの項目は、鍵（test/locks/report-keys.json）より増えない", () => {
    // Act
    const grown = added(keys, lock);

    // Assert
    expect(
      grown,
      explain({
        id: "report/privacy",
        what: `知らせに項目が増えた（${grown.join("、")}）`,
        why: "端末や人を見分けられる値を外へ送らない。項目が増えるたびに、何が外へ出るかを人が確かめる",
        instead: "足すなら人に確かめ、決まったら鍵に足してもらう（例: test/locks/report-keys.json）",
      }),
    ).toEqual([]);
  });

  it("知らせから消した項目は、鍵からも消す", () => {
    // Act
    const gone = removed(keys, lock);

    // Assert
    expect(
      gone,
      explain({
        id: "report/privacy",
        what: `知らせにない項目が鍵に残っている（${gone.join("、")}）`,
        why: "残すと、あとで同じ名前を足したときに、人に確かめずに通ってしまう",
        instead: "鍵から消す（例: test/locks/report-keys.json）",
      }),
    ).toEqual([]);
  });
});

describe("ルームの状態の置き場", () => {
  /** ルームの状態（atoms.ts）。ルームの画面とつながりだけが読み、トップのページや端末の store には載せない。 */
  const ROOM_ATOMS = "src/client/atoms.ts";
  /** ページの一覧。ここから先は各ページの読み込みで、ルームの画面はそこで読む。 */
  const ROUTE_TREE = "src/routeTree.gen.ts";

  it.for([
    "src/client/store.ts",
    "src/client/dom.ts",
    "src/client/hooks.ts",
    "src/client/tutorial-atoms.ts",
    "src/router.tsx",
    "src/routes/index.tsx",
    "src/routes/new.tsx",
  ])("%s を読み込んでも、ルームの状態（atoms.ts）は読み込まない", (entry) => {
    // Act
    const leaked = loadedModules(entry, [ROUTE_TREE]).filter((file) => file === ROOM_ATOMS);

    // Assert
    expect(
      leaked,
      explain({
        id: "code/room-atoms-split",
        what: `${entry} を読み込むと ${ROOM_ATOMS} まで読み込まれる`,
        why: "ルームの状態がトップのページや端末の store に載り、ルームの外で古い局面が読める",
        instead: "ルームの store は src/client/room-store.ts で作り、端末の側からは atoms.ts を読まない",
      }),
    ).toEqual([]);
  });

  it("ルームのページは、ルームの状態を読み込む（たどり方が読み込みを見落としていない）", () => {
    // Act
    const loaded = loadedModules("src/routes/room.$code.tsx", [ROUTE_TREE]);
    const missed = [ROOM_ATOMS, "src/client/room-store.ts"].filter((file) => !loaded.includes(file));

    // Assert
    expect(
      missed,
      explain({
        id: "code/room-atoms-split",
        what: "ルームのページから atoms.ts と room-store.ts までたどれない",
        why: "たどり方が読み込みを見落とすと、上のテストが何も確かめずに通る",
        instead: "test/meta/sources.ts の loadedModules が import の書き方を読めているか直す",
      }),
    ).toEqual([]);
  });
});
