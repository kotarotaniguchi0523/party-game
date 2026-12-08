/**
 * ルームの核（RoomCore）の、保存と復元、保存の要否、断り、入口のオラクル。履歴を2つの本物の RoomCore に同じように流し、
 * 片方だけ途中で「置いてある保存から戻す」。そのあとの返事が同じか、変わっていない操作で保存を書かないか、保存できなかった
 * 操作の断り方、参加の入口、合言葉、部屋番号の再利用、戻せない保存を確かめる。持ち主は `src/server/room/service/room-core.ts` と、それが呼ぶ usecase/ と domain/room.ts。
 *
 * ```ts
 * RoomCore.restore(deps, JSON.parse(JSON.stringify(core.save()))) // → そのあとどの操作にも、もとの core と同じ返事
 * core.dirty === false // → いま save() しても、置いてある保存と同じ中身
 * core.refuse(m, message) // → 送った人にだけ、bet.rejected（invalid）か admin.rejected（invalid）か今の局面。何も変えない
 * core.join(input) // → ロビーでなければ started、100人なら full、ないチームなら invalid
 * RoomCore.restore(deps, 機械の版が違う保存) // → null
 * ```
 *
 * なぜ戻した直後の view は比べないのか。戻すときに締切 + 猶予を過ぎていれば、戻したほうはその場で締めて、知らせを次の操作か
 * アラームまで取っておく。戻さなかったほうは、その操作かアラームで締める。だから届く知らせは同じだが、そのあいだの view、
 * peek、alarmAt は違って見える。比べるのは、どちらも締めの知らせを出し終えたあと（操作とアラームのあと）にする。
 *
 * 動く部分は3つある。置いてある保存（DO と同じく、操作とアラームのたびに変わっていれば書く）、そこから戻したルーム、
 * 偽の時計（締切を過ぎてから戻すと、戻したときに締める）。
 *
 * 法則（要件定義書の例外7、18、19、34、40、46 から）:
 * - 戻しても同じ: どこで保存から戻しても、そのあとのどの操作にも、戻さなかったルームと同じ知らせ（serverNow を除く）と戻り値を
 *   返す。操作とアラームのあとは、view、peek、alarmAt、保存の要否、書いた保存の中身も同じ。
 * - 変わったときだけ書く: 保存が要らない（dirty でない）ときに作った保存は、置いてある保存と同じ。モデルで何も変えない操作
 *   （却下、送り直し、同じ名前を選び直す）のあとは、保存が要らない。
 * - 断りと入口: refuse は送った人にだけ、賭けなら bet.rejected（invalid）、名前とチームと司会者のオン・オフなら今の局面（serverNow はいまの時刻）、
 *   司会者の操作なら admin.rejected（いまの版番号、invalid）を返し、何も変えない。参加はロビーでなければ started、100人で full、
 *   ないチームは invalid。合言葉は参加のときに渡したものだけ通す。部屋番号は、閉じたか、誰もいないまま10分、ほかは12時間
 *   操作がなければ使っていない。機械の版が違う保存、終わった局面の保存、機械の印のない保存は戻さない。先の版番号の司会者の
 *   操作は stale。端末に渡すデータセットに答えは入らない。
 *
 * オラクルの見方: モデルは room-model.ts の純粋なステップ関数（room.oracle.test.ts と同じ）。「戻しても同じ」は2つの本物を
 * 比べる関係の法則で、モデルは戻す場所だけを決める。
 *
 * 限界: 戻した直後から次の操作かアラームまでの view、peek、alarmAt は比べない（上の理由）。保存の失敗そのもの（DO の
 * 書き込みの例外）は扱わず、refuse は今の局面に対して呼ぶ。データセットはテストのもの（test/datasets.ts）と、room-model.ts の歌手C だけ。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { Outgoing } from "../../src/server/room/usecase/commands";
import type { RoomView, ServerMessage } from "../../src/shared/protocol";
import {
  BETS,
  CORE_KINDS,
  DATASETS,
  DECIDED_12_8,
  expectedOf,
  historyArb,
  initialState,
  intent,
  KINDS,
  OPENING,
  resolve,
  Room,
  step,
} from "./room-model";
import type { Expected, History, Intent, Msg, Plan, State, ViewProjection } from "./room-model";

const MAX_INTENTS = 40;

// ---- Arrange: 履歴と、保存から戻す場所 ----

/** 履歴（意図の並び）と、片方のルームだけ保存から戻す場所（具体的な操作の番号。操作の数より大きければ最後）。 */
type CoreHistory = { history: History; at: number };
type CorePlan = { plan: Plan; at: number };

const arbitrary = fc.record({
  history: historyArb([...KINDS, ...CORE_KINDS], MAX_INTENTS),
  at: fc.nat({ max: MAX_INTENTS }),
});

const build =
  (settings: number, at: number, ...intents: Intent[][]) =>
  (base: CoreHistory): CoreHistory => ({
    history: { settings, intents: [...intents.flat(), ...base.history.intents].slice(0, MAX_INTENTS) },
    at,
  });

const constructed = [
  // 締切 + 猶予を過ぎるまで時計を進めてから（10個目の操作のあと。開始の前に司会者モードをオンにする1つを含む）戻し、チップを置く
  {
    name: "締切を過ぎてから戻す",
    enters: ["締切を過ぎて戻す"],
    build: build(1, 10, OPENING, BETS, [intent("tick", 0, 4), intent("place", 0, 0, 0), intent("alarm")]),
  },
  {
    name: "受付中に戻して続ける",
    enters: ["保存して戻す", "書かない操作"],
    build: build(1, 8, OPENING, BETS, [intent("resend", 0, 0, 1), intent("undo", 0, 0, 0, true)]),
  },
  {
    name: "ロビーで戻して参加",
    enters: ["保存して戻す"],
    build: build(0, 1, [intent("go"), intent("join", 0, 2, 2), intent("update", 1, 0, 1, true)]),
  },
  { name: "100人で満員", enters: ["満員"], build: build(1, 0, [intent("go"), intent("crowd"), intent("crowd")]) },
  { name: "始まってから参加", enters: ["始まってから参加"], build: build(1, 0, OPENING, [intent("join", 0, 0, 0)]) },
  {
    name: "保存できずに断る",
    enters: ["保存できず断る"],
    build: build(1, 0, OPENING, [
      intent("refuse", 0, 0),
      intent("refuse", 1, 1),
      intent("refuse", 0, 2),
      intent("refuse", 1, 3),
      intent("refuse", 0, 4),
      intent("refuse", 1, 5),
    ]),
  },
  {
    name: "合言葉と部屋番号",
    enters: ["合わない合言葉", "使っていない部屋番号"],
    build: build(1, 0, [
      intent("inUse", 0, 1),
      intent("inUse", 0, 2),
      intent("go"),
      intent("auth", 0, 0, 0, true),
      intent("auth"),
      intent("inUse", 0, 3),
      intent("inUse", 0, 4),
    ]),
  },
  {
    name: "戻せない保存",
    enters: ["戻せない保存"],
    build: build(1, 0, [intent("go"), intent("demo"), ...[0, 1, 2, 3, 4].map((b) => intent("restoreBad", 0, b))]),
  },
  { name: "先の版番号", enters: ["先の版番号"], build: build(1, 0, OPENING, [intent("stale", 0, 4, 0, true)]) },
];
const states = [
  "締切を過ぎて戻す",
  "保存して戻す",
  "書かない操作",
  "満員",
  "始まってから参加",
  "保存できず断る",
  "合わない合言葉",
  "使っていない部屋番号",
  "戻せない保存",
  "先の版番号",
];

const histories = { arbitrary, runs: 40, fixedSeeds: [20_261_206], constructed, states, bases: 2 };

function resolveCore({ history, at }: CoreHistory): CorePlan {
  const plan = resolve(history);
  return { plan, at: Math.min(at, plan.steps.length) };
}

// ---- Act: 2つの本物の RoomCore に流し、片方だけ途中で保存から戻す ----

/** 締めの知らせを出し終える操作（RoomCore.handle とアラーム）。 */
const FLUSHES = new Set(["place", "undo", "update", "admin", "alarm"]);

type Seen = {
  out: Msg[];
  /** 送ったメッセージそのもの（スナップショットの serverNow は 0 にする）。 */
  raw: Outgoing[];
  result: unknown;
  /** 時計のいまの時刻と、送ったスナップショットの serverNow。 */
  now: number;
  serverNows: number[];
  /** 操作とアラームのあとだけ: view、peek、alarmAt と、書いた保存。 */
  after: { view: RoomView; projection: ViewProjection; stored: unknown } | null;
  commits: { dirty: boolean; same: boolean }[];
};

const withoutNow = (out: readonly Outgoing[]): Outgoing[] =>
  out.map((each) =>
    each.message.type === "room.snapshot" ? { ...each, message: { ...each.message, serverNow: 0 } } : each,
  );

function runStep(room: Room, action: Plan["steps"][number]): Seen {
  const before = room.commits.length;
  const { out, result } = room.run(action);
  const flushed = FLUSHES.has(action.t);
  return {
    out,
    raw: withoutNow(room.raw),
    result,
    now: room.clock.now,
    serverNows: room.raw.flatMap((outgoing) =>
      outgoing.message.type === "room.snapshot" ? [outgoing.message.serverNow] : [],
    ),
    after: flushed ? { view: room.core.view(), projection: room.view(), stored: JSON.parse(room.stored) } : null,
    commits: room.commits.slice(before),
  };
}

/** 本物の RoomCore と、DO が置いてあるものを読むときの検査（stored.ts）。読み込みで投げた例外も観察にするため、駆動の中で読み込む。 */
const production = async () => ({
  ...(await import("../../src/server/room/service/room-core")),
  ...(await import("../../src/server/room/service/stored")),
});

async function driver({ plan, at }: CorePlan, observe: (checkpoint: string, value: unknown) => void) {
  const room = await production();
  const kept = new Room(room, plan.settings);
  const restored = new Room(room, plan.settings);
  observe("data", kept.core.data());
  for (const [i, action] of plan.steps.entries()) {
    if (i === at) restored.restore();
    // 断りと入口は、ほかの操作と同じく戻さなかったほうで見る
    observe("kept", { ...runStep(kept, action), projection: kept.view() });
    observe("restored", runStep(restored, action));
  }
  // ルームを作ったときのデータセット（DO はこれを保存と一緒に置く）。戻したあとも同じ
  observe("datasets", { kept: kept.core.datasets, restored: restored.core.datasets });
}

const seenOf = (trace: readonly Observation[], checkpoint: string) =>
  trace
    .filter((each) => each.checkpoint === checkpoint)
    .map((each) => each.value as Seen & { projection: ViewProjection });

// ---- Assert ----

/** モデルの1歩ごとの状態（保存の要否と、届いた局面の判定に使う）。 */
function statesOf(plan: Plan): State[] {
  let current = initialState(plan.settings);
  return plan.steps.map((action) => (current = step(current, action).state));
}

/** 置いてある保存に入る分（時計と、まだ知らせていない締めの印を除く）。 */
const durableOf = (current: State) => JSON.stringify({ ...current, now: 0, pendingClose: false });

/**
 * 保存を書く操作（参加、操作、アラーム）ごとに、前に書いてから何も変わっていないか。変わっていなければ true、
 * 受け付けた操作など保存の要否が決まっていなければ null（書かない操作も null）。
 */
function cleanOf(plan: Plan): (boolean | null)[] {
  let current = initialState(plan.settings);
  let written = durableOf(current);
  return plan.steps.map((action) => {
    const r = step(current, action);
    current = r.state;
    const writes = FLUSHES.has(action.t) || (action.t === "join" && typeof r.result === "number");
    if (!writes) return null;
    const unchanged = !r.accepted && durableOf(current) === written;
    written = durableOf(current);
    return unchanged ? true : null;
  });
}

type Model = { expected: Expected[]; clean: (boolean | null)[]; at: number };
const model = ({ plan, at }: CorePlan): Model => ({ expected: expectedOf(plan), clean: cleanOf(plan), at });

function reachedOf({ plan, at }: CorePlan, trace: readonly Observation[]): string[] {
  const reached = new Set<string>();
  const modelStates = statesOf(plan);
  if (at < plan.steps.length) {
    reached.add("保存して戻す");
    const current = at > 0 ? modelStates[at - 1]! : initialState(plan.settings);
    if (step(current, { t: "restore" }).accepted) reached.add("締切を過ぎて戻す");
  }
  for (const [i, seen] of seenOf(trace, "kept").entries()) {
    const action = plan.steps[i]!;
    if (seen.commits.some((commit) => !commit.dirty)) reached.add("書かない操作");
    if (action.t === "crowd" && (seen.result as string[]).includes("full")) reached.add("満員");
    if (action.t === "join" && seen.result === "started") reached.add("始まってから参加");
    if (action.t === "refuse") reached.add("保存できず断る");
    if (action.t === "auth" && seen.result === false) reached.add("合わない合言葉");
    if (action.t === "inUse" && seen.result === false) reached.add("使っていない部屋番号");
    if (action.t === "restoreBad" && seen.result === null) reached.add("戻せない保存");
    if (
      action.t === "admin" &&
      action.ahead &&
      seen.out.some((message) => message.type === "admin.rejected" && message.reason === "stale")
    ) {
      reached.add("先の版番号");
    }
  }
  return [...reached];
}

const REQUIREMENTS = "docs/requirements.md（例外7、18、19、34、40、46）";
const law = (statement: string, limits: string, authority = REQUIREMENTS) => ({ statement, authority, limits });
const common = {
  histories,
  resolve: resolveCore,
  model,
  driver,
  reached: (plan: CorePlan, trace: readonly Observation[]) => reachedOf(plan, trace),
  // 計算の量の法則（work bound）: 同じ履歴で、本物より多く計算しない。速さのための作り置き（機械、曲ごとの盤面）を
  // 消した壊し方は、返事も局面も同じなので、計算の量でだけ見分けられる
  work: { ratio: 1 },
};

const corruptAt =
  (checkpoint: string, at: (seen: Seen) => boolean, change: (seen: Seen) => Seen) =>
  (trace: readonly Observation[]) => {
    let done = false;
    return trace.map((each) => {
      if (done || each.checkpoint !== checkpoint || !at(each.value as Seen)) return each;
      done = true;
      return { ...each, value: change(structuredClone(each.value as Seen)) };
    });
  };

/** 知らせの宛先と種類だけ。 */
const addressed = (raw: Outgoing[]) => raw.map(({ to, message }) => ({ to, type: message.type }));

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/service/room-core.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/saved.ts",
      "src/server/room/service/stored.ts",
      "src/server/room/usecase/view.ts",
    ],
    id: "room-core: 戻しても同じ",
    law: law(
      "どこで置いてある保存から戻しても、そのあとのどの操作にも、戻さなかったルームと同じ知らせ（serverNow を除く）と戻り値を返す。操作とアラームのあとは、view、peek、alarmAt、保存の要否、書いた保存の中身も同じ。",
      "戻した直後から次の操作かアラームまでの view、peek、alarmAt は比べない（締切を過ぎていれば、戻したほうはもう受付終了に見える）。名前とチームの変更を断る知らせ（refuse）が運ぶ局面も同じ理由で比べず、宛先と種類だけを比べる。serverNow は比べない。",
    ),
    check: ({ plan }, trace) => {
      const kept = seenOf(trace, "kept");
      const restored = seenOf(trace, "restored");
      for (const [i, a] of kept.entries()) {
        const b = restored[i]!;
        const taken = plan.steps[i]!;
        const where = `${i} 歩目（${JSON.stringify(taken)}）`;
        // 名前とチームの変更を断る知らせは今の局面（view）を運ぶ。戻した直後の view は比べないので、宛先と種類だけを比べる
        const told =
          taken.t === "refuse" && taken.message.type === "member.update" ? addressed : (raw: Outgoing[]) => raw;
        const verdict =
          differs("restored", "同じ知らせ", told(b.raw), told(a.raw), where) ??
          differs("restored", "同じ戻り値", b.result, a.result, where) ??
          differs("restored", "同じ保存の要否", b.commits, a.commits, where) ??
          differs("restored", "同じ局面と保存", b.after, a.after === null ? null : { ...a.after }, where);
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "戻すと締めの知らせを落とす",
        law: "同じ知らせ",
        history: { constructed: "締切を過ぎてから戻す" },
        corrupt: corruptAt(
          "restored",
          (seen) => seen.raw.some((outgoing) => outgoing.message.type === "room.snapshot"),
          (seen) => ({ ...seen, raw: seen.raw.filter((outgoing) => outgoing.message.type !== "room.snapshot") }),
        ),
      },
      {
        name: "戻すと合言葉を忘れる",
        law: "同じ局面と保存",
        history: { constructed: "受付中に戻して続ける" },
        corrupt: corruptAt(
          "restored",
          (seen) => seen.after !== null,
          (seen) => ({ ...seen, after: { ...seen.after!, stored: { ...(seen.after!.stored as object), tokens: {} } } }),
        ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/service/room-core.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/saved.ts",
      "src/server/room/service/stored.ts",
      "src/server/room/usecase/view.ts",
    ],
    id: "room-core: 変わったときだけ書く",
    law: law(
      "保存が要らない（dirty でない）ときに作った保存は、置いてある保存と同じ。参加、操作、アラームのうち、モデルで何も変えないもの（却下、送り直し、同じ名前とチームを選び直す、締めるものがないアラーム）のあとは、保存が要らない。",
      "受け付けたが中身が変わらない操作（同じ設定を選び直すなど）は、書いても書かなくてもよい。保存の失敗そのものは扱わない。",
    ),
    check: ({ plan }, trace, expected) => {
      for (const [name, list] of [
        ["kept", seenOf(trace, "kept")],
        ["restored", seenOf(trace, "restored")],
      ] as const) {
        for (const [i, seen] of list.entries()) {
          const where = `${i} 歩目（${JSON.stringify(plan.steps[i])}）`;
          const verdict =
            differs(
              name,
              "書かないなら同じ",
              seen.commits.filter((commit) => !commit.dirty && !commit.same),
              [],
              where,
            ) ??
            (name === "kept" && expected.clean[i]
              ? differs(name, "変わらないなら書かない", seen.commits.at(-1)?.dirty, false, where)
              : undefined);
          if (verdict) return verdict;
        }
      }
      return pass;
    },
    calibrations: [
      {
        name: "変わったのに書かない",
        law: "書かないなら同じ",
        history: { constructed: "受付中に戻して続ける" },
        corrupt: corruptAt(
          "kept",
          (seen) => seen.commits.some((commit) => commit.dirty),
          (seen) => ({ ...seen, commits: seen.commits.map(() => ({ dirty: false, same: false })) }),
        ),
      },
      {
        name: "送り直しで書く",
        law: "変わらないなら書かない",
        history: { constructed: "受付中に戻して続ける" },
        corrupt: corruptAt(
          "kept",
          (seen) => seen.commits.some((commit) => !commit.dirty),
          (seen) => ({ ...seen, commits: seen.commits.map(() => ({ dirty: true, same: false })) }),
        ),
      },
    ],
  }),
);

/** 断りと入口の操作（room.oracle.test.ts が見ない操作）。 */
const GATES = new Set(["refuse", "inUse", "auth", "crowd", "restoreBad", "join"]);

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/service/room-core.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/saved.ts",
      "src/server/room/service/stored.ts",
      "src/server/room/usecase/view.ts",
      "src/shared/rules.ts",
    ],
    id: "room-core: 断りと入口",
    law: law(
      "refuse は送った人にだけ、賭けなら bet.rejected（同じ opId、invalid）、名前とチームと司会者のオン・オフなら今の局面（serverNow はいまの時刻）、司会者の操作なら admin.rejected（いまの版番号、invalid）を返し、局面も残高も変えない。参加はロビーでなければ started、100人で full、ないチームは invalid。合言葉は参加のときに渡したものだけ通す。部屋番号は、閉じたか、誰もいないまま10分、ほかは12時間操作がなければ使っていない。機械の版が違う保存、終わった局面の保存、機械の印のない保存は戻さない。端末に渡すデータセットの知らせ（room.data）は、答えを空にしたほかはルームを作ったときのデータセットと同じ。ルームは、戻したあとも作ったときのデータセットを返す。",
      "保存の失敗そのもの（DO の書き込みの例外）は扱わず、refuse は今の局面に対して呼ぶ。部屋番号の時間は、ちょうど、1ms 前だけを見る。",
      `${REQUIREMENTS}。司会者のオン・オフは ${DECIDED_12_8}`,
    ),
    check: ({ plan }, trace, { expected }) => {
      const data = trace.find((each) => each.checkpoint === "data")!.value as Extract<
        ServerMessage,
        { type: "room.data" }
      >;
      const withAnswers = data.datasets.map((dataset, index) => ({
        ...dataset,
        songs: dataset.songs.map((song, j) => ({ ...song, answers: DATASETS[index]?.songs[j]?.answers })),
      }));
      const dataVerdict =
        differs("data", "答えは入らない", data.type, "room.data", "知らせの種類") ??
        differs(
          "data",
          "答えは入らない",
          data.datasets.flatMap((dataset) =>
            dataset.songs.filter((song) => song.answers.length > 0).map((song) => song.id),
          ),
          [],
        ) ??
        differs("data", "答えは入らない", withAnswers, DATASETS);
      if (dataVerdict) return dataVerdict;
      const own = trace.find((each) => each.checkpoint === "datasets")!.value;
      const ownVerdict = differs("datasets", "作ったときのデータセット", own, { kept: DATASETS, restored: DATASETS });
      if (ownVerdict) return ownVerdict;
      const gated = [...seenOf(trace, "kept").entries()].filter(([i]) => GATES.has(plan.steps[i]!.t));
      for (const [i, seen] of gated) {
        const action = plan.steps[i]!;
        const exp = expected[i]!;
        const where = `${i} 歩目（${JSON.stringify(action)}）`;
        const verdict =
          differs(
            "kept",
            "断りと入口",
            { out: seen.out, result: seen.result },
            { out: exp.out, result: exp.result },
            where,
          ) ??
          differs("kept", "何も変えない", seen.projection, exp.view, where) ??
          (action.t === "refuse"
            ? differs(
                "kept",
                "いまの時刻",
                seen.serverNows.filter((t) => t !== seen.now),
                [],
                where,
              )
            : undefined);
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "保存できなかった賭けを全員に断る",
        law: "断りと入口",
        history: { constructed: "保存できずに断る" },
        corrupt: corruptAt(
          "kept",
          (seen) => seen.out.some((message) => message.type === "bet.rejected"),
          (seen) => ({ ...seen, out: seen.out.map((message) => ({ ...message, to: "all" })) }),
        ),
      },
      {
        name: "101人目も入れる",
        law: "断りと入口",
        history: { constructed: "100人で満員" },
        corrupt: corruptAt(
          "kept",
          (seen) => Array.isArray(seen.result) && seen.result.includes("full"),
          (seen) => ({ ...seen, result: ["ok"] }),
        ),
      },
      {
        name: "端末に答えを渡す",
        law: "答えは入らない",
        history: { constructed: "合言葉と部屋番号" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "data") return each;
            const data = structuredClone(each.value as Extract<ServerMessage, { type: "room.data" }>);
            data.datasets[0]!.songs[0]!.answers = ["a-summer"];
            return { ...each, value: data };
          }),
      },
    ],
  }),
);
