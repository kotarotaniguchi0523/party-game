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
 * - 差分を入れると同じ局面: DO と同じく全員への局面を差分にして送ると（src/server/room/service/outgoing.ts）、はじめから
 *   つないでいる端末が順に入れた局面は、DO が持っている局面といつも同じ。保存から起きたあとも同じ。
 *
 * オラクルの見方: モデルは room-model.ts の純粋なステップ関数（room.oracle.test.ts と同じ）。「戻しても同じ」は2つの本物を
 * 比べる関係の法則で、モデルは戻す場所だけを決める。
 *
 * 限界: 戻した直後から、次に締切を見る操作（RoomCore.handle を通るもの）かアラームまでの view、peek、alarmAt は比べない（上の理由）。保存の失敗そのもの（DO の
 * 書き込みの例外）は扱わず、refuse は今の局面に対して呼ぶ。データセットはテストのもの（test/datasets.ts）と、room-model.ts の歌手C だけ。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { Outgoing } from "../../src/server/room/usecase/commands";
import type { applyBet, patched } from "../../src/client/view-update";
import type { Held, Prepared } from "../../src/server/room/service/outgoing";
import type { RoomView, ServerMessage, ServerTime } from "../../src/shared/protocol";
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
  loadProduction,
  OPENING,
  resolve,
  Room,
  step,
} from "./room-model";
import type { Expected, History, Intent, Msg, Plan, State, ViewProjection } from "./room-model";

const MAX_INTENTS = 40;

// ---- Arrange: 履歴と、保存から戻す場所 ----

/**
 * 履歴（意図の並び）と、片方のルームだけ保存から戻す場所（具体的な操作の番号。操作の数より大きければ最後）。
 * `upgraded` なら、そのときにはデータの新しい版を上げてある（ルームは一緒に置いた前の版のデータで戻す）。
 */
type CoreHistory = { history: History; at: number; upgraded: boolean };
type CorePlan = { plan: Plan; at: number; upgraded: boolean };

const arbitrary = fc.record({
  history: historyArb([...KINDS, ...CORE_KINDS], MAX_INTENTS),
  at: fc.nat({ max: MAX_INTENTS }),
  upgraded: fc.boolean(),
});

const build =
  (settings: number, at: number, ...intents: Intent[][]) =>
  (base: CoreHistory): CoreHistory => ({
    history: { settings, intents: [...intents.flat(), ...base.history.intents].slice(0, MAX_INTENTS) },
    at,
    upgraded: false,
  });

const constructed = [
  // 締切 + 猶予を過ぎるまで時計を進めてから（10個目の操作のあと。開始の前に司会者モードをオンにする1つを含む）戻し、チップを置く
  {
    name: "締切を過ぎてから戻す",
    enters: ["締切を過ぎて戻す"],
    build: build(1, 10, OPENING, BETS, [intent("tick", 0, 4), intent("place", 0, 0, 0), intent("alarm")]),
  },
  // 同じく締切 + 猶予を過ぎてから戻し、次の操作の前に、局面を運ぶ断り（司会者のオン・オフ、名前）と合言葉と部屋番号を通す
  {
    name: "締めて戻した直後に局面を聞く",
    enters: ["締切を過ぎて戻す", "戻した直後に局面を聞く"],
    build: build(1, 10, OPENING, BETS, [
      intent("tick", 0, 4),
      intent("refuse", 0, 4, 0, true),
      intent("refuse", 0, 5),
      intent("refuse", 0, 2),
      intent("auth", 0, 0, 0, true),
      intent("inUse", 0, 0),
      intent("place", 0, 0, 0),
      intent("auth", 0, 0, 0, true),
    ]),
  },
  // 同じく締切 + 猶予を過ぎてから戻し、司会者モードをオンにして（ここで締める）から合言葉と部屋番号を通す
  {
    name: "締めて戻し、司会者をオンにしてから局面を聞く",
    enters: ["締切を過ぎて戻す"],
    build: build(1, 10, OPENING, BETS, [intent("tick", 0, 4), intent("host", 0, 0), intent("auth", 0, 0, 0, true)]),
  },
  // 締切 + 猶予を過ぎてから戻し、締めを書く前に端末がつなぎ直し、そのまま休止してもう一度起きる
  {
    name: "締めて戻し、つなぎ直してから休止する",
    enters: ["締切を過ぎて戻す"],
    build: build(1, 10, OPENING, BETS, [
      intent("tick", 0, 4),
      intent("crowd"),
      intent("restore"),
      intent("undo", 0, 0, 0, true),
      intent("alarm"),
    ]),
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
    enters: ["戻せない保存", "形の合わないデータ", "検査に通らないデータ"],
    build: build(1, 0, [intent("go"), intent("demo"), ...[0, 1, 2, 3, 4, 5, 6].map((b) => intent("restoreBad", 0, b))]),
  },
  { name: "先の版番号", enters: ["先の版番号"], build: build(1, 0, OPENING, [intent("stale", 0, 4, 0, true)]) },
  {
    // データの新しい版を上げたあとに起きても、ルームは作ったときのデータセットで続ける
    name: "版を上げてから戻す",
    enters: ["保存して戻す", "版を上げてから戻す"],
    build: (base: CoreHistory) => ({ ...build(1, 8, OPENING, BETS)(base), upgraded: true }),
  },
  {
    // 最終結果から閉じたルームの部屋番号は、操作したばかりでも使っていない
    name: "閉じた部屋番号",
    enters: ["使っていない部屋番号", "閉じた部屋番号"],
    build: build(1, 0, OPENING, [
      intent("go"),
      intent("alarm"),
      intent("go"),
      intent("admin", 0, 11),
      intent("go", 0),
      intent("inUse", 0, 0),
    ]),
  },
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
  "版を上げてから戻す",
  "閉じた部屋番号",
  "形の合わないデータ",
  "検査に通らないデータ",
  "戻した直後に局面を聞く",
];

const histories = { arbitrary, runs: 40, fixedSeeds: [20_261_206], constructed, states, bases: 2 };

function resolveCore({ history, at, upgraded }: CoreHistory): CorePlan {
  const plan = resolve(history);
  return { plan, at: Math.min(at, plan.steps.length), upgraded };
}

// ---- Act: 2つの本物の RoomCore に流し、片方だけ途中で保存から戻す ----

/** 締めの知らせを出し終える操作（RoomCore.handle とアラーム）。司会者のオン・オフと知らない人の操作も handle を通る。 */
const FLUSHES = new Set(["place", "undo", "update", "admin", "host", "stranger", "alarm"]);
/** 断るときに今の局面を運ぶ知らせ（名前とチーム、司会者のオン・オフ）。 */
const SCENE_REFUSALS = new Set(["member.update", "host.claim", "host.release"]);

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
    each.message.type === "room.snapshot"
      ? { ...each, message: { ...each.message, serverNow: 0 as ServerTime } }
      : each,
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

/**
 * 1歩ごとに全員へ送った文と、そのあと DO が持っている局面（端末が持っているはずの局面）。`resent` は、送った最後の局面を
 * もう一度渡したときに送る文の数。
 */
type Patched = { sent: ServerMessage[]; shared: RoomView | null; resent: number; client: Client };
/** 端末が持っている局面と番号。続かない差分が届いたら、その訳 */
type Client = { view: RoomView | null; rev: number } | string;
type ViewUpdate = { applyBet: typeof applyBet; patched: typeof patched };
type Prepare = (out: readonly Outgoing[], held: Held) => Prepared;

/** 端末と同じく入れる（room-link.ts）。続きでない差分か、局面より先の差分なら、その訳。 */
function received(client: Client, message: ServerMessage, update: ViewUpdate): Client {
  if (typeof client === "string") return client;
  if (message.type === "room.snapshot") return { view: message.view, rev: message.rev ?? -1 };
  if (message.type === "bet.applied" && client.view !== null) {
    return { ...client, view: update.applyBet(client.view, message) };
  }
  if (message.type !== "room.patch") return client;
  if (client.view === null) return "局面より先に差分が届いた";
  if (message.base !== client.rev || message.rev !== message.base + 1) {
    return `番号が続かない（${client.rev} の次に ${message.base}→${message.rev}）`;
  }
  return { view: update.patched(client.view, message), rev: message.rev };
}

/** DO と同じく送る（room-service.ts）。知らせを差分にし、保存したら持っている局面をいまの局面にする。 */
function wired(
  room: Room,
  { held, client }: { held: Held; client: Client },
  commits: number,
  { prepare, update }: { prepare: Prepare; update: ViewUpdate },
): { held: Held; seen: Patched } {
  const prepared = prepare(room.raw, held);
  const sent = prepared.texts.flatMap(({ to, text }) => (to === "all" ? [JSON.parse(text) as ServerMessage] : []));
  const last = room.raw.findLast(({ to, message }) => to === "all" && message.type === "room.snapshot");
  const again = last ? prepare([last], { shared: (last.message as { view: RoomView }).view, rev: 0 }).texts : [];
  const shared = room.commits.length > commits ? room.core.view() : prepared.shared;
  let next = client;
  for (const message of sent) next = received(next, message, update);
  return { held: { shared, rev: prepared.rev }, seen: { sent, shared, resent: again.length, client: next } };
}

/**
 * 大勢の参加は最後の1人の知らせしか残らないので、端末はつなぎ直したことにする。参加を書いたなら、DO は全員にいまの局面を
 * 送ってある。つないだ端末は DO の connect と同じく、いまの局面をいまの番号で受け取る。その局面は、DO が持っている局面と
 * 発光のほかは同じでなければならない（発光は、次に届く差分で重ならずに入る）。
 */
function rejoined(
  room: Room,
  held: Held,
  commits: number,
  heldOnWake: (saved: RoomView, view: RoomView) => RoomView | null,
): { held: Held; seen: Patched } {
  const view = room.core.view();
  const after = room.commits.length > commits ? { shared: view, rev: held.rev } : held;
  const expected = after.shared === null || heldOnWake(after.shared, view) === null ? after.shared : view;
  const sent: ServerMessage[] = [{ type: "room.snapshot", serverNow: 0 as ServerTime, view, rev: after.rev }];
  return { held: after, seen: { sent, shared: expected, resent: 0, client: { view, rev: after.rev } } };
}

async function driver({ plan, at, upgraded }: CorePlan, observe: (checkpoint: string, value: unknown) => void) {
  const room = await loadProduction();
  const { heldOnWake, prepare } = await import("../../src/server/room/service/outgoing");
  const update = await import("../../src/client/view-update");
  const kept = new Room(room, plan.settings);
  const restored = new Room(room, plan.settings);
  // つないだ端末は、そのときの局面を番号 0 で受け取る
  const first = kept.core.view();
  const connected: Patched = {
    sent: [{ type: "room.snapshot", serverNow: 0 as ServerTime, view: first, rev: 0 }],
    shared: null,
    resent: 0,
    client: { view: first, rev: 0 },
  };
  observe("wire-kept", connected);
  observe("wire-restored", connected);
  const helds: Record<"kept" | "restored", { held: Held; client: Client }> = {
    kept: { held: { shared: null, rev: 0 }, client: connected.client },
    restored: { held: { shared: null, rev: 0 }, client: connected.client },
  };
  /** 1歩を通して、DO と同じく送る。起きたら、保存した局面を持ち直す（番号は保存したもの） */
  const relay = (name: "kept" | "restored", target: Room, action: Plan["steps"][number], woke: boolean) => {
    const commits = target.commits.length;
    const reloaded = (held: Held): Held => ({
      ...held,
      shared: heldOnWake(target.core.savedView(), target.core.view()),
    });
    const before = woke ? reloaded(helds[name].held) : helds[name].held;
    const seen = runStep(target, action);
    const held = action.t === "restore" ? reloaded(before) : before;
    const next =
      action.t === "crowd"
        ? rejoined(target, held, commits, heldOnWake)
        : wired(target, { held, client: helds[name].client }, commits, { prepare, update });
    helds[name] = { held: next.held, client: next.seen.client };
    observe(`wire-${name}`, next.seen);
    return seen;
  };
  observe("data", kept.core.data());
  for (const [i, action] of plan.steps.entries()) {
    if (i === at) restored.restore(upgraded);
    // 断りと入口は、ほかの操作と同じく戻さなかったほうで見る
    observe("kept", { ...relay("kept", kept, action, false), projection: kept.view() });
    observe("restored", relay("restored", restored, action, i === at));
  }
  // ルームを作ったときのデータセット（DO はこれを保存と一緒に置く）。戻したあとも同じ
  observe("datasets", {
    kept: kept.core.datasets,
    restored: restored.core.datasets,
    reloads: { kept: kept.reloads, restored: restored.reloads },
  });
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

function reachedOf({ plan, at, upgraded }: CorePlan, trace: readonly Observation[]): string[] {
  const reached = new Set<string>();
  const modelStates = statesOf(plan);
  if (at < plan.steps.length) {
    reached.add("保存して戻す");
    if (upgraded) reached.add("版を上げてから戻す");
    const current = at > 0 ? modelStates[at - 1]! : initialState(plan.settings);
    if (step(current, { t: "restore" }).accepted) {
      reached.add("締切を過ぎて戻す");
      // 締めて戻してから、局面を進める次の操作の前に、局面を返す入口か局面を運ぶ断りを通した
      const settling = plan.steps.slice(at);
      const settled = settling.findIndex((action) => FLUSHES.has(action.t));
      const asked = settling
        .slice(0, settled === -1 ? undefined : settled)
        .some(
          (action) =>
            action.t === "inUse" ||
            action.t === "auth" ||
            (action.t === "refuse" && SCENE_REFUSALS.has(action.message.type)),
        );
      if (asked) reached.add("戻した直後に局面を聞く");
    }
  }
  for (const [i, seen] of seenOf(trace, "kept").entries()) {
    const action = plan.steps[i]!;
    if (seen.commits.some((commit) => !commit.dirty)) reached.add("書かない操作");
    if (action.t === "crowd" && (seen.result as string[]).includes("full")) reached.add("満員");
    if (action.t === "join" && seen.result === "started") reached.add("始まってから参加");
    if (action.t === "refuse") reached.add("保存できず断る");
    if (action.t === "auth" && !(seen.result as { ok: boolean }).ok) reached.add("合わない合言葉");
    if (action.t === "inUse") {
      const { inUse, phase } = seen.result as { inUse: boolean; phase: string };
      if (!inUse) reached.add("使っていない部屋番号");
      if (phase === "closed") reached.add("閉じた部屋番号");
    }
    if (action.t === "restoreBad" && seen.result === null) {
      reached.add("戻せない保存");
      if (action.corrupt === "noData") reached.add("形の合わないデータ");
      if (action.corrupt === "brokenData") reached.add("検査に通らないデータ");
    }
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

/** 合言葉が通り、auth が局面（snapshot）を返した。 */
const sentScene = (seen: Seen) => {
  const { snapshot } = (seen.result ?? {}) as { snapshot?: unknown };
  return typeof snapshot === "object" && snapshot !== null;
};

/** auth が返した局面の版番号を1つ戻す（前の局面を送ったことにする）。 */
const olderScene = (seen: Seen): Seen => {
  const result = seen.result as { snapshot: { version: number } };
  return { ...seen, result: { ...result, snapshot: { ...result.snapshot, version: result.snapshot.version - 1 } } };
};

/** 知らせの宛先と種類だけ。 */
const addressed = (raw: Outgoing[]) => raw.map(({ to, message }) => ({ to, type: message.type }));

/** inUse と auth の戻り値から局面（phase と snapshot）を除く。戻した直後はまだ締切を見ていないので比べない。 */
const withoutScene = (result: unknown) => {
  if (typeof result !== "object" || result === null) return result;
  const { phase: _phase, snapshot: _snapshot, ...rest } = result as Record<string, unknown>;
  return rest;
};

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
      "戻した直後から、次に締切を見る操作（RoomCore.handle を通るもの）かアラームまでの view、peek、alarmAt は比べない（締切を過ぎていれば、戻したほうはもう受付終了に見える）。同じ理由で、その間の inUse が返す局面（phase）と auth が返す局面（snapshot）も比べず、名前とチーム、司会者のオン・オフを断る知らせ（refuse）は局面を運ぶので宛先と種類だけを比べる。serverNow は比べない。",
    ),
    check: ({ plan, at }, trace) => {
      const kept = seenOf(trace, "kept");
      const restored = seenOf(trace, "restored");
      // 戻してから、次に局面を進める操作（FLUSHES）を終えるまで
      let settling = false;
      for (const [i, a] of kept.entries()) {
        const b = restored[i]!;
        const taken = plan.steps[i]!;
        if (i === at) settling = true;
        const where = `${i} 歩目（${JSON.stringify(taken)}）`;
        // 名前とチーム、司会者のオン・オフを断る知らせは今の局面（view）を運ぶ。戻した直後の view は比べないので、宛先と種類だけを比べる
        const told =
          settling && taken.t === "refuse" && SCENE_REFUSALS.has(taken.message.type)
            ? addressed
            : (raw: Outgoing[]) => raw;
        const returned =
          settling && (taken.t === "inUse" || taken.t === "auth") ? withoutScene : (result: unknown) => result;
        const verdict =
          differs("restored", "同じ知らせ", told(b.raw), told(a.raw), where) ??
          differs("restored", "同じ戻り値", returned(b.result), returned(a.result), where) ??
          differs("restored", "同じ保存の要否", b.commits, a.commits, where) ??
          differs("restored", "同じ局面と保存", b.after, a.after === null ? null : { ...a.after }, where);
        if (verdict) return verdict;
        if (FLUSHES.has(taken.t)) settling = false;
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
        // 戻した直後の局面は比べないが、次の操作のあとの局面は比べる
        name: "チップを置いたあとも戻したほうは前の局面を送る",
        law: "同じ戻り値",
        history: { constructed: "締めて戻した直後に局面を聞く" },
        corrupt: (trace) => {
          // 2つ目の auth（チップを置いたあと）の局面をずらす
          const [, afterPlace] = seenOf(trace, "restored").filter((seen) => sentScene(seen));
          return corruptAt("restored", (seen) => seen === afterPlace, olderScene)(trace);
        },
      },
      {
        // 司会者のオン・オフも締める操作なので、そのあとの局面は比べる
        name: "司会者をオンにしたあとも戻したほうは前の局面を送る",
        law: "同じ戻り値",
        history: { constructed: "締めて戻し、司会者をオンにしてから局面を聞く" },
        corrupt: corruptAt("restored", sentScene, olderScene),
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

/** 局面を持っている歩で、端末の局面から1つめの項目を落とす。 */
const droppedKey = (trace: readonly Observation[]) => {
  let done = false;
  return trace.map((each) => {
    const seen = each.value as Patched;
    if (done || each.checkpoint !== "wire-kept" || seen.shared === null || typeof seen.client === "string") return each;
    done = true;
    const [, ...rest] = Object.entries(seen.client.view ?? {});
    return { ...each, value: { ...seen, client: { ...seen.client, view: Object.fromEntries(rest) as RoomView } } };
  });
};

/** 2つめの文から、端末に続かない差分が届いたことにする。 */
const skipped = (trace: readonly Observation[]) => {
  let count = 0;
  return trace.map((each) => {
    if (each.checkpoint !== "wire-kept") return each;
    count += 1;
    return count < 2 ? each : { ...each, value: { ...(each.value as Patched), client: "番号が続かない" } };
  });
};

/** 1つの端末の側から確かめる。 */
function wireVerdict(trace: readonly Observation[], checkpoint: string) {
  for (const [i, each] of trace.filter((observed) => observed.checkpoint === checkpoint).entries()) {
    const { shared, resent, client } = each.value as Patched;
    const where = `${checkpoint} の ${i} 番目`;
    const verdict =
      (typeof client === "string" ? differs(checkpoint, "続く番号", client, "続く差分", where) : undefined) ??
      differs(checkpoint, "同じ局面は送らない", resent, 0, where) ??
      differs(checkpoint, "同じ局面", shared === null ? null : (client as Exclude<Client, string>).view, shared, where);
    if (verdict) return verdict;
  }
  return null;
}

oracleProperty(
  guarded({
    ...common,
    owns: ["src/server/room/service/outgoing.ts"],
    id: "room-core: 差分を入れると同じ局面",
    law: law(
      "つないだときに番号付きの局面を受け取った端末が、そのあと全員へ届いた文（番号付きの局面、前の番号から1つ進む差分、賭けの知らせ）を順に入れると、DO が局面を持っている歩のあとはいつも、DO が持っている局面（保存したときのいまの局面）と同じになる。保存から起きたあとも（持つのは保存した局面、番号は続き）同じ。同じ局面をもう一度渡しても何も送らない。",
      "端末は1つで、はじめからつないでいる（途中からつなぐ端末と、1人へ送る局面や断りは扱わない）。大勢の参加（crowd）は最後の1人の知らせしか残らないので、そこでは端末がつなぎ直したことにする。時刻（serverNow）は比べない。起きたときに保存した番号は、DO と同じく最後に送った番号とする。",
      "docs/requirements.md（例外18、40）と、第2弾の通信の要望（局面を毎回全部送らない）",
    ),
    check: (_plan, trace) => wireVerdict(trace, "wire-kept") ?? wireVerdict(trace, "wire-restored") ?? pass,
    calibrations: [
      {
        name: "差分から変わった項目を落とす",
        law: "同じ局面",
        history: { constructed: "受付中に戻して続ける" },
        corrupt: droppedKey,
      },
      {
        name: "差分の番号を飛ばす",
        law: "続く番号",
        history: { constructed: "受付中に戻して続ける" },
        corrupt: skipped,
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
      "src/server/room/workflow/room-machine.ts",
      "src/shared/rules.ts",
    ],
    id: "room-core: 断りと入口",
    law: law(
      "refuse は送った人にだけ、賭けなら bet.rejected（同じ opId、invalid）、名前とチームと司会者のオン・オフなら今の局面（serverNow はいまの時刻）、司会者の操作なら admin.rejected（いまの版番号、invalid）を返し、局面も残高も変えない。参加はロビーでなければ started、100人で full、ないチームは invalid。合言葉は参加のときに渡したものだけ通す。つないだ端末に送る局面（snapshot）は今の局面。部屋番号は、閉じたか、誰もいないまま10分、ほかは12時間操作がなければ使っていない（その長さ idleLimit と、いまの局面 phase も返す）。機械の版が違う保存、終わった局面の保存、機械の印のない保存、一緒に置いたデータが形に合わないか検査に通らない保存は戻さない。端末に渡すデータセットの知らせ（room.data）は、答えを空にし、歌唱中のタイムラインを除いたほかは、ルームを作ったときのデータセットと同じ。ルームは、戻したあとも作ったときのデータセットを返し、データの版がそのときのままなら読み込み済みのデータセットをそのまま使う（版を上げたあとなら、一緒に置いたデータを検査し直して使う）。",
      "保存の失敗そのもの（DO の書き込みの例外）は扱わず、refuse は今の局面に対して呼ぶ。部屋番号の時間は、ちょうど、1ms 前だけを見る。断った司会者のオン・オフに今の局面を返すのは、名前とチームの断り方にそろえたもので、決めた記録はまだない（持ち主に確かめる）。",
      `${REQUIREMENTS}。司会者のオン・オフがあることは ${DECIDED_12_8}`,
    ),
    check: ({ plan, at, upgraded }, trace, { expected }) => {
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
        differs(
          "data",
          "答えは入らない",
          withAnswers,
          DATASETS.map((dataset) => ({
            ...dataset,
            songs: dataset.songs.map(({ timeline: _timeline, ...song }) => song),
          })),
        );
      if (dataVerdict) return dataVerdict;
      const own = trace.find((each) => each.checkpoint === "datasets")!.value;
      // 戻すたびの記録。版を上げる前は読み込み済みのデータセットを使い、上げたあと（片方だけ戻す場所 at で upgraded なら、
      // そこから先のどの戻しも）は一緒に置いたデータを検査し直す
      const reload = (raised: boolean) => ({ upgraded: raised, reused: !raised });
      const restoresIn = (raised: boolean, from: number, to?: number) =>
        plan.steps.slice(from, to).flatMap((action) => (action.t === "restore" ? [reload(raised)] : []));
      const restoredReloads =
        at < plan.steps.length
          ? [...restoresIn(false, 0, at), reload(upgraded), ...restoresIn(upgraded, at)]
          : restoresIn(false, 0);
      const ownVerdict = differs("datasets", "作ったときのデータセット", own, {
        kept: DATASETS,
        restored: DATASETS,
        reloads: { kept: restoresIn(false, 0), restored: restoredReloads },
      });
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
        name: "版を上げたあとは新しい版のデータで戻す",
        law: "作ったときのデータセット",
        history: { constructed: "版を上げてから戻す" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "datasets"
              ? { ...each, value: { ...(each.value as object), restored: DATASETS.slice(1) } }
              : each,
          ),
      },
      {
        name: "同じ版でもデータを読み直す",
        law: "作ったときのデータセット",
        history: { constructed: "受付中に戻して続ける" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "datasets") return each;
            const value = each.value as { reloads: { restored: { upgraded: boolean; reused: boolean }[] } };
            const restored = value.reloads.restored.map((reload) => ({ ...reload, reused: false }));
            return { ...each, value: { ...value, reloads: { ...value.reloads, restored } } };
          }),
      },
      {
        name: "閉じた部屋番号を使っていることにする",
        law: "断りと入口",
        history: { constructed: "閉じた部屋番号" },
        corrupt: corruptAt(
          "kept",
          (seen) => (seen.result as { phase?: string } | null)?.phase === "closed",
          (seen) => ({ ...seen, result: { ...(seen.result as object), inUse: true } }),
        ),
      },
      {
        name: "つないだ端末に前の局面を送る",
        law: "断りと入口",
        history: { constructed: "合言葉と部屋番号" },
        corrupt: corruptAt("kept", sentScene, olderScene),
      },
      {
        name: "誰もいない部屋と人のいる部屋の待つ長さを入れ替える",
        law: "断りと入口",
        history: { constructed: "合言葉と部屋番号" },
        corrupt: corruptAt(
          "kept",
          (seen) => typeof (seen.result as { idleLimit?: unknown } | null)?.idleLimit === "number",
          (seen) => {
            const result = seen.result as { idleLimit: number };
            return { ...seen, result: { ...result, idleLimit: result.idleLimit === 600_000 ? 43_200_000 : 600_000 } };
          },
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
