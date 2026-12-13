/**
 * ルームの賭けと進行のオラクル。参加、司会者の操作、チップ、取り消し、送り直し、時計、アラーム、休止からの復元を混ぜた
 * 履歴を本物の RoomCore に流し、端末に届くメッセージと局面（view）が、要件から書いたモデルと合うかを確かめる。
 * 持ち主は賭けの台帳（room/domain/）、本番とデモの機械（room/workflow/）と、それを通すユースケースと RoomCore（room/usecase/、room/service/room-core.ts）。
 *
 * ```ts
 * core.handle(m, { type: "bet.place", opId, wordId, amount }) // → 受付中で盤面にあり残高が足りれば全員へ bet.applied、残高が amount だけ減る
 * core.handle(m, { type: "bet.place", opId, wordId, amount }) // → 同じ opId のチップが置かれていれば、置き直さず同じ bet.applied を送った端末にだけ
 * core.handle(m, { type: "bet.undo", opId, target }) // → 自分のチップなら外して残高を戻す。ほかの人のなら notYours
 * core.handle(m, { type: "bet.undo", opId, target }) // → 同じ opId の取り消しを受け付けていれば、外し直さず同じ bet.applied を送った端末にだけ
 * core.handle(host, admin("reveal")) // → 当たりのワードのチップに額 × オッズを払い戻す。外れは戻らない
 * core.view() // → どのチームの残高も、本番もデモも 0 以上
 * ```
 *
 * なぜデモの中で置いたチップは本番の残高を変えないのか。デモは本番の局面の上に開く別の層で、練習用のコインと賭けを
 * 自分で持つ（例外43、44）。同じ「bet.place」が、デモを開いているかどうかで違う台帳に届く。開示から入ったデモの中でも
 * 開示は取り消せ（例外45）、下の本番だけが受付終了に戻る。
 *
 * 動く部分は3つある。台帳（チームごとの残高と、いまの曲に置かれたチップ）、局面（ロビー、待機、曲名表示、受付中、
 * 受付終了、結果発表、最終結果、閉じた）、デモの層。締切時刻 + 猶予の3秒を過ぎると、次の操作かアラームで受付終了になる。
 *
 * 法則（要件定義書の状態の表、例外の表、コインの持ち方と、要件にない実装の決定（賭けの返事）から）:
 * - 賭けの返事: どの賭けの操作にも、モデルと同じ知らせを、同じ宛先に返す（受け付けた、足りない、受付終了、ほかの人のチップ、
 *   盤面にない、送り直し）。締めた直後なら、その前に全員へ受付終了の局面を送る。送り直し（同じ opId）は、置くのも取り消すのも
 *   やり直さず、受け付けたときと同じ知らせを送った端末にだけ返す（休止から戻したあとも）。
 * - 残高と賭け: どの操作のあとも、チームごとの残高、いまの曲のチップ、デモの残高とチップがモデルと同じ。開示は当たりに額 × オッズ、
 *   中断と取り消しは戻し、救済は次の曲名表示で 100、開始で初期コインを配る。デモの中のチップは本番を変えない。
 * - 負にならない: どの操作のあとも、どのチームの残高も（デモも）0 以上。
 * - 進行: 局面、版番号、歌手、曲、流した曲、締切時刻、アラームの時刻、答え、設定、チーム、メンバーの名前とチーム、司会者、
 *   デモの局面と、賭け以外の操作への返事（参加の結果、司会者の操作の受付と却下、司会者モードのオン・オフ、名前の変更）が
 *   モデルと同じ。部屋の知らない ID からの名前とチームの変更には今の局面を返すだけ、メンバーのいない開始は断る。
 * - 司会者は1人: 司会者（view の hostId）は、いないか、参加したメンバーの1人。司会者の操作を受け付けるのは、その操作の前に
 *   司会者だった人からだけで、ほかの人からの操作は版番号によらず notHost で断る（12/8 決定）。
 * - チームの決まり: チームはいつも2〜5つ（12/8 決定）。どのチームにも入っていない人のチップは受け付けず、どのチップも
 *   （デモも）ルームにあるチームのもの。
 * - 最終結果: 最終結果と閉じた局面でだけ、最高配当のワードと1曲でいちばん増えたチームを出す。曲をまたいで同じ値なら先の曲。
 *   最高配当は、同じ曲の中で同じオッズを当てたチームをみな出す（同点）。
 *
 * オラクルの見方: モデル（room-model.ts）は純粋なステップ関数で、要件の数を自分で持ち、実装を読み込まない。履歴は「意図」の
 * 並びで、resolve がモデルの局面から具体的な操作を作る（進める操作を多めに引き、曲の流れの奥まで届かせる）。駆動は本物の
 * RoomCore を偽の時計と連番の ID で動かし、端末に届くメッセージと view を、メンバーを参加順の番号に読み替えて記録する。
 * 司会者の操作には、端末と同じく受け取った局面の版番号を付ける。
 *
 * 「司会者は1人」と「チームの決まり」は、モデルを使わずに観察だけで判定する不変条件で、モデルと本物が同じ間違い（たとえば
 * 6つ目のチームを足せる）をしたときにも断る、もう1つの書き方。
 *
 * 限界: スナップショットのメッセージは局面だけを見る（中身は同じ歩の view で比べる）。serverNow は比べない。
 * 1曲の増減が同じ曲の中で並んだときの最終結果の選び方は決まっていないので、どれも許す。
 * データセットはテストのもの（test/datasets.ts）と、room-model.ts の歌手C だけ。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import type { AdminAction, RoomView } from "../../src/shared/protocol";
import {
  ADMIN_KINDS,
  BETS,
  DECIDED_12_8,
  expectedOf,
  historyArb,
  intent,
  KINDS,
  loadProduction,
  OPENING,
  resolve,
  Room,
} from "./room-model";
import type { Expected, History, Intent, Msg, Plan, Step, ViewProjection } from "./room-model";

const MAX_INTENTS = 40;

// ---- Arrange: 履歴（意図の並び）と、局面に必ず届く作った履歴 ----

/** 1人が入って開始し、歌手C（2曲とも答えのワードがオッズ2）の1曲目で受付中にする。 */
const IN_C = [intent("go"), intent("go", 1), intent("admin", 0, 3, 2), intent("go"), intent("go")];
/** 待機か結果発表から1曲を流す: 曲名表示、BETスタート、締切 + 猶予ちょうどまで進めてアラームで締め、開示する。 */
const ROUND = [intent("go"), intent("go"), intent("go"), intent("alarm"), intent("go")];
/** 締切 + 猶予ちょうどまで進めて、アラームで締める。 */
const LOCK = [intent("go", 0), intent("alarm")];

/** 司会者（1人目）の操作を種類の名前で選ぶ。 */
const admin = (kind: AdminAction["kind"], choice = 0) => intent("admin", 0, ADMIN_KINDS.indexOf(kind), choice);

const build =
  (settings: number, ...intents: Intent[][]) =>
  (base: History): History => ({ settings, intents: [...intents.flat(), ...base.intents].slice(0, MAX_INTENTS) });

export const constructed = [
  { name: "置いて外す", enters: ["置いた", "外した"], build: build(1, OPENING, BETS, [intent("undo", 0, 0, 0, true)]) },
  {
    name: "残高が足りない",
    enters: ["足りない"],
    build: build(0, OPENING, [intent("place", 0, 0, 3), intent("place", 0, 0, 1)]),
  },
  { name: "ほかの人のチップを外す", enters: ["ほかの人"], build: build(1, OPENING, BETS, [intent("undo", 0, 1)]) },
  {
    name: "同じ操作番号でもう一度",
    enters: ["送り直し"],
    build: build(1, OPENING, BETS, [intent("resend", 0, 0, 1), intent("resend", 1, 0, 1)]),
  },
  {
    // 取り消しを、自分で同じ操作番号でもう一度送り、ほかの人も同じ番号で送る。休止から戻したあとにも送る
    name: "同じ取り消しをもう一度",
    enters: ["外した", "取り消しの送り直し"],
    build: build(1, OPENING, BETS, [
      intent("undo", 0, 0, 0, true),
      intent("reundo", 0, 0),
      intent("reundo", 1, 0),
      intent("restore"),
      intent("reundo", 0, 0),
    ]),
  },
  { name: "盤面にないワード", enters: ["盤面にない"], build: build(1, OPENING, [intent("place", 0, 3, 0)]) },
  {
    name: "締めたあとのチップ",
    enters: ["受付終了", "猶予を過ぎて締める"],
    build: build(1, OPENING, BETS, [intent("go", 0), intent("place", 0, 0, 0)]),
  },
  {
    name: "猶予のうちのチップ",
    enters: ["置いた"],
    build: build(1, OPENING, [intent("go", 1), intent("place", 0, 0, 0)]),
  },
  { name: "開示で払い戻す", enters: ["当たり"], build: build(1, OPENING, BETS, LOCK, [intent("go")]) },
  { name: "中断で戻す", enters: ["中断"], build: build(1, OPENING, BETS, [intent("admin", 0, 6)]) },
  // 締め切ったあと（受付終了）でも、開示の前なら中断してチップを戻せる
  {
    name: "締めてから中断",
    enters: ["中断", "締めてから中断"],
    build: build(1, OPENING, BETS, LOCK, [intent("admin", 0, 6)]),
  },
  {
    name: "開示の取り消し",
    enters: ["開示の取り消し"],
    build: build(1, OPENING, BETS, LOCK, [intent("go"), intent("admin", 0, 8)]),
  },
  {
    name: "尽きたチームに救済",
    enters: ["救済"],
    build: build(0, OPENING, [intent("place", 0, 1, 3)], LOCK, [intent("go"), intent("go")]),
  },
  {
    name: "受付中のデモは開けず、開示から入ったデモで置いて取り消す",
    enters: ["デモで置く", "デモの中で開示の取り消し"],
    build: build(1, OPENING, BETS, [intent("demo")], LOCK, [
      intent("go"),
      intent("demo"),
      intent("place", 0, 0, 0),
      intent("admin", 0, 8),
      intent("go", 0, 0, 0, true),
    ]),
  },
  {
    // 1曲目を開示したあと、終了で最終結果に進む（未決事項12）
    name: "当てて終了し最終結果",
    enters: ["最終結果"],
    build: build(1, OPENING, BETS, LOCK, [intent("go"), intent("admin", 0, 11)]),
  },
  {
    // 当たりの戻り（夏 50 → 110）と外れ（涙 50 と 10）がちょうど打ち消し、その曲でいちばん増えたチームが 0 で終了する
    // （増えたチームはないので、1曲でいちばん増えたチームは出さない）
    name: "当てても増えずに終了",
    enters: ["最終結果", "当てても増えずに終了"],
    build: build(1, OPENING, [intent("place", 0, 0, 1), intent("place", 0, 1, 1), intent("place", 0, 1, 0)], LOCK, [
      intent("go"),
      intent("admin", 0, 11),
    ]),
  },
  { name: "古い版番号", enters: ["古い版"], build: build(1, OPENING, [intent("stale", 0, 6)]) },
  {
    // 同じチームに上限ちょうどの名前で2人、上限より1つ短い名前で2人入る（例外33）
    name: "長い名前が重なる",
    enters: ["長い名前に番号"],
    build: build(1, [
      intent("go"),
      intent("join", 0, 2, 0),
      intent("join", 0, 2, 0),
      intent("join", 0, 5, 0),
      intent("join", 0, 5, 0),
    ]),
  },
  {
    // ロビーで曲数を変え、知らない歌手と流せない曲（ない曲、流した曲）は待機でも結果発表でも断る
    name: "設定を変え、知らない歌手と流せない曲を断る",
    enters: ["設定を変える", "知らない歌手と流せない曲"],
    build: build(
      0,
      [
        intent("go"),
        intent("admin", 0, 0, 4),
        intent("go", 1),
        intent("admin", 0, 3, 3),
        intent("go"),
        intent("admin", 0, 4, 10),
      ],
      ROUND,
      [intent("admin", 0, 9, 0), intent("admin", 0, 3, 3)],
    ),
  },
  {
    // 参加していない人の開始は、メンバーがいなければ断る。名前とチームの変更には今の局面を返すだけ
    name: "参加していない人の操作",
    enters: ["知らない人"],
    build: build(1, [intent("stranger"), intent("go"), intent("stranger", 0, 0, 1)]),
  },
  {
    // 救済で配った曲名表示を取り消すと、配る前の残高と曲のない待機に戻る
    name: "救済のあとで曲名表示を取り消す",
    enters: ["救済", "曲名表示の取り消し"],
    build: build(0, OPENING, [intent("place", 0, 1, 3)], LOCK, [intent("go"), intent("go"), intent("admin", 0, 8)]),
  },
  {
    // 残高がちょうど 10（いちばん小さいチップ1枚）のチームは、まだ置けるので救済しない
    name: "残高がちょうど10なら救済しない",
    enters: ["ちょうど10は救済しない"],
    build: build(
      0,
      OPENING,
      [
        intent("place", 0, 1, 2),
        intent("place", 0, 1, 2),
        intent("place", 0, 1, 2),
        intent("place", 0, 1, 2),
        intent("place", 0, 1, 1),
      ],
      [intent("place", 0, 1, 0), intent("place", 0, 1, 0), intent("place", 0, 1, 0), intent("place", 0, 1, 0)],
      LOCK,
      [intent("go"), intent("go")],
    ),
  },
  {
    // 曲が残っているうちの最終結果は断り、設定の曲数（5曲）を流し終えたら最終結果に進む
    name: "5曲を流し終えて最終結果",
    enters: ["最終結果", "曲数を流し終えて最終結果"],
    build: build(
      0,
      [intent("go"), intent("go", 1), intent("go")],
      [intent("go"), intent("go"), intent("place", 0, 0, 1), intent("go"), intent("alarm"), intent("go")],
      [intent("admin", 0, 10)],
      ROUND,
      ROUND,
      [intent("go")],
      ROUND,
      ROUND,
      [intent("go")],
    ),
  },
  {
    // ロビーで開いたデモの中でチームを足すと、足したチームにも練習用のコインを配る（決定18）
    name: "ロビーのデモでチームを足す",
    enters: ["デモ中にチームを足す"],
    build: build(1, [intent("go"), intent("demo"), intent("admin", 0, 1)]),
  },
  {
    // デモの開示のあとでやり直すと、練習用のコインを配り直す
    name: "デモを開示してやり直す",
    enters: ["デモで置く", "デモをやり直す"],
    build: build(1, [
      intent("go"),
      intent("demo"),
      intent("place", 0, 0, 3),
      intent("demo", 0, 0),
      intent("demo", 0, 1),
    ]),
  },
  {
    // チームは5つまで。足し続けても5つで止まる
    name: "チームを上限まで足す",
    enters: ["チームの上限"],
    build: build(1, [intent("go"), ...Array.from({ length: 3 }, () => intent("admin", 0, 1))]),
  },
  {
    // 歌手C の2曲で、同じオッズのワードに同じ額を当てる（同じ値なら先の曲）
    name: "2曲で同じ値を当てて終了",
    enters: ["最終結果"],
    build: build(
      1,
      IN_C,
      [intent("place", 0, 0, 1)],
      LOCK,
      [intent("go"), intent("go"), intent("go"), intent("place", 0, 1, 1)],
      LOCK,
      [intent("go"), intent("admin", 0, 11)],
    ),
  },
  {
    // 1曲目で当て、2曲目は外して終了（あとの曲の何もない記録で、先の記録を消さない）
    name: "当ててから外して終了",
    enters: ["最終結果"],
    build: build(
      1,
      IN_C,
      [intent("place", 0, 0, 1)],
      LOCK,
      [intent("go"), intent("go"), intent("go"), intent("place", 0, 0, 1)],
      LOCK,
      [intent("go"), intent("admin", 0, 11)],
    ),
  },
  {
    // 同じ曲で、2チームが同じ最高配当（自転車、14倍）を当てて終了する（同点はみな出す）
    name: "同じ曲で2チームが最高配当を当てて終了",
    enters: ["最終結果", "最高配当の同点"],
    build: build(1, OPENING, [intent("place", 0, 2, 0), intent("place", 1, 2, 0)], LOCK, [
      intent("go"),
      intent("admin", 0, 11),
    ]),
  },
  {
    name: "締切を過ぎてから戻す",
    enters: ["戻して締める"],
    build: build(1, OPENING, BETS, [intent("tick", 0, 4), intent("restore"), intent("place", 0, 0, 0)]),
  },
  {
    // チームは2つまで減らせる。減らし続けても2つで止まる（12/8 決定）
    name: "チームを下限まで減らす",
    enters: ["チームを減らす", "チームの下限"],
    build: build(1, [intent("go"), ...Array.from({ length: 3 }, () => intent("admin", 0, 18))]),
  },
  {
    // 司会者はルームに1人だけ。2人目がオンにすると今の司会者を知らされ、代わると前の司会者の操作は断る（12/8 決定）
    name: "司会者を代わる",
    enters: ["司会者がいる", "司会者を代わる", "司会者でない人の操作"],
    build: build(1, [
      intent("go"),
      intent("join", 0, 1, 1),
      intent("host", 0, 0),
      intent("host", 1, 0),
      intent("host", 1, 1),
      intent("admin", 0, 1, 0, true),
      intent("host", 1, 2),
    ]),
  },
  {
    // 司会者でない人の古い版番号（ひとつ前と先）の操作は、版番号より先に notHost で断る（12/8 決定）
    name: "司会者でない人の古い版",
    enters: ["司会者でない人の操作", "司会者でない人の古い版"],
    build: build(1, OPENING, [intent("stale", 1, 6, 16), intent("stale", 1, 6, 16, true)]),
  },
  {
    // チームに入らずに参加した人（司会だけ）は賭けられず、その人だけでは始められない
    name: "チームなしで参加",
    enters: ["チームなしで参加", "チームなしは賭けない"],
    build: build(1, [intent("join", 0, 0, 9), intent("go", 1), intent("join", 0, 1, 1), ...OPENING.slice(2), BETS[0]!]),
  },
  {
    // 締めてから歌唱を始め、ワードを手で光らせ、補正を戻し、歌唱を終える
    name: "歌唱中の操作",
    enters: ["手動発光", "補正を戻す", "歌唱を終える"],
    build: build(1, OPENING, BETS, LOCK, [
      admin("syncStart"),
      admin("syncAdjust", 1),
      admin("manualGlow", 0),
      admin("syncReset"),
      admin("syncEnd"),
    ]),
  },
  {
    // 同じワードを続けて手で光らせる。どちらの発光も別の ID で残る（F27、例外58）
    name: "同じワードを手で2回光らせる",
    enters: ["手動発光"],
    build: build(1, OPENING, BETS, LOCK, [admin("syncStart"), admin("manualGlow", 0), admin("manualGlow", 0)]),
  },
  {
    // 光り始めた2つの出現（山の前）のあとに +5秒、+1秒、+5秒と補正して3つ目を先に山まで進め、すぐ開示して取り消す。
    // 開示は山の前の2つだけを数えずに戻し、取り消したあとの同期では、その2つが1回ずつ光り、3つ目は光り直さない
    // （要件定義書の状態の表「開示の取り消し」、例外58、F26）
    name: "補正で追い越した出現を開示して取り消す",
    enters: ["開示の取り消し"],
    build: build(1, OPENING, BETS, LOCK, [
      admin("syncStart"),
      intent("go", 1),
      intent("go", 1),
      admin("syncAdjust", 3),
      admin("syncAdjust", 2),
      admin("syncAdjust", 3),
      admin("reveal"),
      admin("undo"),
      intent("go", 1),
    ]),
  },
];
export const states = [
  "置いた",
  "外した",
  "足りない",
  "ほかの人",
  "送り直し",
  "取り消しの送り直し",
  "盤面にない",
  "受付終了",
  "猶予を過ぎて締める",
  "当たり",
  "中断",
  "締めてから中断",
  "開示の取り消し",
  "救済",
  "デモで置く",
  "デモの中で開示の取り消し",
  "最終結果",
  "最高配当の同点",
  "古い版",
  "戻して締める",
  "長い名前に番号",
  "曲名表示の取り消し",
  "ちょうど10は救済しない",
  "曲数を流し終えて最終結果",
  "当てても増えずに終了",
  "デモ中にチームを足す",
  "デモをやり直す",
  "チームの上限",
  "知らない人",
  "設定を変える",
  "知らない歌手と流せない曲",
  "チームを減らす",
  "チームの下限",
  "司会者がいる",
  "司会者を代わる",
  "司会者でない人の操作",
  "司会者でない人の古い版",
  "チームなしで参加",
  "チームなしは賭けない",
  "手動発光",
  "補正を戻す",
  "歌唱を終える",
];

// ---- Act: 本物の RoomCore に流す ----

export type Observed = { out: Msg[]; result: unknown; view: ViewProjection; final: RoomView["final"] };

export async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): Promise<void> {
  const room = new Room(await loadProduction(), plan.settings);
  for (const step of plan.steps) {
    const { out, result } = room.run(step);
    const value: Observed = { out, result, view: room.view(), final: room.core.view().final };
    observe("step", value);
  }
}
const stepsOf = (trace: readonly Observation[]) =>
  trace.filter((each) => each.checkpoint === "step").map((each) => each.value as Observed);

type BetKind = "place" | "undo";
/** 送った端末にだけ返した受付の知らせ（送り直し）の、操作ごとの局面の名前。 */
const RESENT: Record<BetKind, string> = { place: "送り直し", undo: "取り消しの送り直し" };

/** チームの増減、司会者、チームなしの人（12/8 決定）で入った局面を `reached` に足す。 */
function reachedHostAndTeams(
  action: Step,
  prev: ViewProjection | undefined,
  obs: Observed,
  reached: Set<string>,
): void {
  if (action.t === "admin" && action.action.kind === "removeTeam" && prev) {
    if (obs.view.teams.length < prev.teams.length) reached.add("チームを減らす");
    if (prev.teams.length === 2 && obs.view.teams.length === 2) reached.add("チームの下限");
  }
  if (obs.out.some((msg) => msg.type === "host.busy")) reached.add("司会者がいる");
  // ほかの人が司会者だったのを、この人が代わった
  const before = prev?.hostId ?? null;
  if (action.t === "host" && before !== null && before !== action.member && obs.view.hostId === action.member) {
    reached.add("司会者を代わる");
  }
  if (obs.out.some((msg) => msg.type === "admin.rejected" && msg.reason === "notHost")) {
    reached.add("司会者でない人の操作");
    if (action.t === "admin" && action.stale) reached.add("司会者でない人の古い版");
  }
  if (action.t === "join" && action.team === null && obs.view.members.at(-1)?.teamId === null) {
    reached.add("チームなしで参加");
  }
  if (
    action.t === "place" &&
    obs.view.members[action.member]?.teamId === null &&
    obs.out.some((msg) => msg.type === "bet.rejected")
  ) {
    reached.add("チームなしは賭けない");
  }
}

/** 歌唱中の司会者の操作（手動発光、補正を戻す、歌唱を終える）で入った局面を `reached` に足す。 */
function reachedSinging(action: Step, prev: ViewProjection | undefined, obs: Observed, reached: Set<string>): void {
  const before = prev?.sync;
  const after = obs.view.sync;
  if (action.t !== "admin" || !before || !after || before.ended) return;
  const { kind } = action.action;
  if (kind === "manualGlow" && after.glows.length > before.glows.length) reached.add("手動発光");
  if (kind === "syncReset" && after.offsetMs !== before.offsetMs) reached.add("補正を戻す");
  if (kind === "syncEnd" && after.ended) reached.add("歌唱を終える");
}

/** 最終結果で入った局面を `reached` に足す。 */
function reachedFinal(final: RoomView["final"], reached: Set<string>): void {
  if (!final || final.bestHits.length === 0) return;
  reached.add("最終結果");
  // 当たりはあったが、どのチームも増えなかった（いちばん増えたチームの増減がちょうど 0 か負）
  if (final.bestRound === null) reached.add("当てても増えずに終了");
  if (new Set(final.bestHits.map((hit) => hit.teamId)).size > 1) reached.add("最高配当の同点");
}

/** 履歴が入った局面。本物の出力（trace）から決める。 */
export function reachedOf(plan: Plan, trace: readonly Observation[]): string[] {
  const steps = stepsOf(trace);
  const reached = new Set<string>();
  for (const [i, obs] of steps.entries()) {
    const action = plan.steps[i]!;
    const prev = steps[i - 1]?.view;
    for (const msg of obs.out) {
      if (msg.type === "bet.applied" && msg.to === "all") {
        const { kind } = msg.op as { kind: string };
        reached.add(kind === "place" ? "置いた" : "外した");
        if (msg.demo && kind === "place") reached.add("デモで置く");
      }
      if (msg.type === "bet.applied" && msg.to !== "all") reached.add(RESENT[(msg.op as { kind: BetKind }).kind]);
      if (msg.type === "bet.rejected") {
        const names: Record<string, string> = { insufficient: "足りない", notYours: "ほかの人", closed: "受付終了" };
        reached.add(names[msg.reason] ?? (action.t === "place" ? "盤面にない" : "受付終了"));
        if (msg.reason === "closed" && obs.out[0]?.type === "room.snapshot" && obs.out[0].phase === "locked") {
          reached.add("猶予を過ぎて締める");
        }
      }
      if (msg.type === "admin.rejected" && msg.reason === "stale") reached.add("古い版");
    }
    if (
      obs.view.phase === "revealed" &&
      prev?.phase === "locked" &&
      obs.view.answers?.some((a) => prev.bets.some((b) => b.wordId === a))
    ) {
      reached.add("当たり");
    }
    if (
      action.t === "admin" &&
      action.action.kind === "abort" &&
      obs.view.phase === "titleShown" &&
      (prev?.bets.length ?? 0) > 0
    ) {
      reached.add("中断");
      if (prev?.phase === "locked") reached.add("締めてから中断");
    }
    if (
      action.t === "admin" &&
      action.action.kind === "undo" &&
      prev?.phase === "revealed" &&
      obs.view.phase === "locked"
    ) {
      reached.add("開示の取り消し");
      if (obs.view.demo) reached.add("デモの中で開示の取り消し");
    }
    if (
      obs.view.phase === "titleShown" &&
      prev?.teams.some((t, index) => t.coins < 10 && obs.view.teams[index]!.coins === 100)
    ) {
      reached.add("救済");
    }
    reachedFinal(obs.final, reached);
    if (
      action.t === "admin" &&
      action.action.kind === "undo" &&
      prev?.phase === "titleShown" &&
      obs.view.phase === "waiting"
    ) {
      reached.add("曲名表示の取り消し");
    }
    if (
      obs.view.phase === "titleShown" &&
      prev?.teams.some((t, index) => t.coins === 10 && obs.view.teams[index]!.coins === 10)
    ) {
      reached.add("ちょうど10は救済しない");
    }
    if (action.t === "admin" && action.action.kind === "final" && obs.view.phase === "finished") {
      reached.add("曲数を流し終えて最終結果");
    }
    if (
      action.t === "admin" &&
      action.action.kind === "addTeam" &&
      obs.view.demo &&
      prev &&
      obs.view.teams.length > prev.teams.length
    ) {
      reached.add("デモ中にチームを足す");
    }
    if (
      action.t === "admin" &&
      action.action.kind === "demoRetry" &&
      prev?.demo?.phase === "practiceRevealed" &&
      obs.view.demo?.phase === "practicing"
    ) {
      reached.add("デモをやり直す");
    }
    if (
      action.t === "admin" &&
      action.action.kind === "addTeam" &&
      prev?.teams.length === 5 &&
      obs.view.teams.length === 5
    ) {
      reached.add("チームの上限");
    }
    reachedHostAndTeams(action, prev, obs, reached);
    reachedSinging(action, prev, obs, reached);
    if (
      action.t === "admin" &&
      action.action.kind === "updateSettings" &&
      prev &&
      JSON.stringify(obs.view.settings) !== JSON.stringify(prev.settings)
    ) {
      reached.add("設定を変える");
    }
    if (
      action.t === "admin" &&
      ["changeArtist", "showTitle", "nextSong"].includes(action.action.kind) &&
      obs.out.some((msg) => msg.type === "admin.rejected" && msg.reason === "invalid")
    ) {
      reached.add("知らない歌手と流せない曲");
    }
    if (action.t === "stranger" && obs.out.some((msg) => msg.to === -1)) reached.add("知らない人");
    const joined = obs.view.members.at(-1);
    if (action.t === "join" && action.nickname.length >= 11 && joined && joined.nickname !== action.nickname) {
      reached.add("長い名前に番号");
    }
    if (plan.steps[i - 1]?.t === "restore" && obs.out[0]?.type === "room.snapshot" && obs.out[0].phase === "locked") {
      reached.add("戻して締める");
    }
  }
  return [...reached];
}

export const histories = {
  arbitrary: historyArb(KINDS, MAX_INTENTS),
  runs: 40,
  fixedSeeds: [20_261_206],
  constructed,
  states,
  bases: 2,
};

const REQUIREMENTS = "docs/requirements.md（ルームの状態、例外の表、コインの持ち方、F6〜F22）";
const LIMITS =
  "スナップショットは局面だけを見る。serverNow は比べない。データセットは test/datasets.ts のものと歌手C だけ。";
const law = (statement: string, limits = LIMITS, authority = REQUIREMENTS) => ({ statement, authority, limits });

// ---- Assert ----

/** 1歩ずつ、law の観察を比べる。 */
const eachStep =
  (
    pickObserved: (obs: Observed, i: number, plan: Plan) => unknown,
    pickExpected: (exp: Expected, i: number, plan: Plan) => unknown,
    name: string,
  ) =>
  (plan: Plan, trace: readonly Observation[], expected: Expected[]) => {
    const steps = stepsOf(trace);
    for (const [i, obs] of steps.entries()) {
      const verdict = differs(
        "step",
        name,
        pickObserved(obs, i, plan),
        pickExpected(expected[i]!, i, plan),
        `${i} 歩目（${JSON.stringify(plan.steps[i])}）で違う`,
      );
      if (verdict) return verdict;
    }
    return pass;
  };

const isBet = (plan: Plan, i: number) => plan.steps[i]!.t === "place" || plan.steps[i]!.t === "undo";
/** 1歩目の観察の、ある値をすり替えた trace（較正）。 */
const corruptStep =
  (at: (obs: Observed, i: number) => boolean, change: (obs: Observed) => Observed) =>
  (trace: readonly Observation[]) => {
    let done = false;
    return trace.map((each, i) => {
      if (done || each.checkpoint !== "step" || !at(each.value as Observed, i)) return each;
      done = true;
      return { ...each, value: change(structuredClone(each.value as Observed)) };
    });
  };

const common = {
  histories,
  resolve,
  model: (plan: Plan) => expectedOf(plan),
  driver,
  reached: (plan: Plan, trace: readonly Observation[]) => reachedOf(plan, trace),
  // 計算の量の法則（work bound）: 同じ履歴で、本物より多く計算しない。速さのための作り置き（機械、曲ごとの盤面）を
  // 消した壊し方は、返事も局面も同じなので、計算の量でだけ見分けられる
  work: { ratio: 1 },
};

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/ledger.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/events.ts",
      "src/server/room/workflow/demo-machine.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/service/room-core.ts",
      "src/shared/rules.ts",
    ],
    id: "room: 賭けの返事",
    law: law(
      "どの bet.place と bet.undo にも、モデルと同じ知らせを同じ宛先に返す。受け付けたら全員へ bet.applied（操作、チーム、そのチームの受け付けたあとの残高、デモか）。断るなら送った端末にだけ bet.rejected（insufficient、closed、notYours、invalid）。同じ opId の操作（チップか取り消し）を同じ層でいまの曲に受け付けていれば、やり直さず同じ bet.applied（そのチームのいまの残高）を送った端末にだけ返し、ほかの人の操作の opId なら invalid（休止から戻したあとも同じ）。締めた直後なら、その前に全員へ受付終了の局面。",
    ),
    check: eachStep(
      (obs, i, plan) => (isBet(plan, i) ? obs.out : null),
      (exp, i, plan) => (isBet(plan, i) ? exp.out : null),
      "賭けの返事",
    ),
    calibrations: [
      {
        name: "残高が足りないのに受け付ける",
        law: "賭けの返事",
        history: { constructed: "残高が足りない" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "bet.rejected" && message.reason === "insufficient"),
          (obs) => ({
            ...obs,
            out: obs.out.map((message) =>
              message.type === "bet.rejected" ? { ...message, reason: "closed" } : message,
            ),
          }),
        ),
      },
      {
        name: "取り消しの送り直しを断る",
        law: "賭けの返事",
        history: { constructed: "同じ取り消しをもう一度" },
        corrupt: corruptStep(
          (obs) =>
            obs.out.some(
              (message) =>
                message.type === "bet.applied" &&
                message.to !== "all" &&
                (message.op as { kind: string }).kind === "undo",
            ),
          (obs) => ({ ...obs, out: [{ to: 0, type: "bet.rejected", opId: "u8", reason: "invalid" }] }),
        ),
      },
      {
        name: "送り直しを全員に配る",
        law: "賭けの返事",
        history: { constructed: "同じ操作番号でもう一度" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "bet.applied" && message.to !== "all"),
          (obs) => ({ ...obs, out: obs.out.map((message) => ({ ...message, to: "all" })) }),
        ),
      },
    ],
  }),
);

const ledgerOf = (v: ViewProjection) => ({
  coins: v.teams.map((t) => [t.id, t.coins]),
  bets: v.bets,
  demo: v.demo && { coins: v.demo.coins, bets: v.demo.bets },
});

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/ledger.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/events.ts",
      "src/server/room/workflow/demo-machine.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/service/room-core.ts",
      "src/shared/rules.ts",
    ],
    id: "room: 残高と賭け",
    law: law(
      "どの操作のあとも、チームごとの残高、いまの曲のチップ、デモの残高とチップがモデルと同じ。置くと減り、外すと戻り、開示で当たりのチップに額 × オッズを足し、中断で全部戻し、開示の取り消しで開示の前に戻し、次の曲名表示で残高が 10 未満のチームに 100 を配り（曲名表示の取り消しで戻す）、開始で初期コインを配る。デモの中のチップはデモの残高だけを変える。",
    ),
    check: eachStep(
      (obs) => ledgerOf(obs.view),
      (exp) => ledgerOf(exp.view),
      "残高と賭け",
    ),
    calibrations: [
      {
        name: "開示で外れにも払い戻す",
        law: "残高と賭け",
        history: { constructed: "開示で払い戻す" },
        corrupt: corruptStep(
          (obs) => obs.view.phase === "revealed",
          (obs) => ({
            ...obs,
            view: {
              ...obs.view,
              teams: obs.view.teams.map((t) => (t.id === "t2" ? { ...t, coins: t.coins + 500 } : t)),
            },
          }),
        ),
      },
      {
        name: "デモのチップで本番の残高が減る",
        law: "残高と賭け",
        history: { constructed: "受付中のデモは開けず、開示から入ったデモで置いて取り消す" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "bet.applied" && message.demo),
          (obs) => ({
            ...obs,
            view: {
              ...obs.view,
              teams: obs.view.teams.map((t) => (t.id === "t1" ? { ...t, coins: t.coins - 10 } : t)),
            },
          }),
        ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/ledger.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/events.ts",
      "src/server/room/workflow/demo-machine.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/service/room-core.ts",
    ],
    id: "room: 残高は負にならない",
    law: law(
      "どの操作のあとも、どのチームの残高も、デモの練習用の残高も 0 以上。",
      "モデルは使わない（どの局面でも成り立つ不変条件）。",
    ),
    model: () => 0,
    check: (plan, trace) => {
      for (const [i, obs] of stepsOf(trace).entries()) {
        const negative = [
          ...obs.view.teams.filter((t) => t.coins < 0).map((t) => ["本番", t.id, t.coins]),
          ...Object.entries(obs.view.demo?.coins ?? {})
            .filter(([, coins]) => coins < 0)
            .map(([id, coins]) => ["デモ", id, coins]),
        ];
        const verdict = differs("step", "負にならない", negative, [], `${i} 歩目（${JSON.stringify(plan.steps[i])}）`);
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "残高を超えて置ける",
        law: "負にならない",
        history: { constructed: "残高が足りない" },
        corrupt: corruptStep(
          (obs) => obs.view.phase === "betting",
          (obs) => ({ ...obs, view: { ...obs.view, teams: obs.view.teams.map((t) => ({ ...t, coins: -50 })) } }),
        ),
      },
    ],
  }),
);

/** 進行の観察: 台帳（別の法則）以外の view と、賭け以外の操作への返事。 */
const progressOf = (v: ViewProjection) => ({
  phase: v.phase,
  version: v.version,
  settings: v.settings,
  teams: v.teams.map((t) => [t.id, t.name]),
  members: v.members,
  hostId: v.hostId,
  artistId: v.artistId,
  songId: v.songId,
  played: v.played,
  playedSongIds: v.playedSongIds,
  playedSongs: v.playedSongs,
  deadline: v.deadline,
  answers: v.answers,
  demo: v.demo?.phase ?? null,
  alarmAt: v.alarmAt,
  peek: v.peek,
});

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/ledger.ts",
      "src/server/room/domain/karaoke.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/events.ts",
      "src/server/room/workflow/demo-machine.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/usecase/saved.ts",
      "src/server/room/service/room-core.ts",
      "src/server/room/service/stored.ts",
      "src/shared/rules.ts",
    ],
    id: "room: 進行",
    law: law(
      "どの操作のあとも、局面、版番号（局面か歌手が変わったときだけ上がる）、設定、チーム、メンバーの名前とチーム、司会者、歌手、曲、流した曲、締切時刻、アラームの時刻、答え（結果発表のときだけ）、デモの局面、部屋の一覧（peek）がモデルと同じ。賭け以外の操作には、モデルと同じ結果（参加の結果、司会者の操作の受け付けと却下の理由、司会者モードのオン・オフの配り方といまの司会者の知らせ、名前の変更の配り方、アラームで締めた知らせ）を返す。部屋の知らない ID からの操作は、名前とチームなら送った ID に今の局面を返すだけで、メンバーのいない開始は断る。",
      LIMITS,
      `${REQUIREMENTS}。司会者とチームの数は ${DECIDED_12_8}`,
    ),
    check: eachStep(
      (obs, i, plan) => ({
        view: progressOf(obs.view),
        ...(isBet(plan, i) ? {} : { out: obs.out, result: obs.result }),
      }),
      (exp, i, plan) => ({
        view: progressOf(exp.view),
        ...(isBet(plan, i) ? {} : { out: exp.out, result: exp.result }),
      }),
      "進行",
    ),
    calibrations: [
      {
        name: "古い版番号の操作を受け付ける",
        law: "進行",
        history: { constructed: "古い版番号" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "admin.rejected"),
          (obs) => ({ ...obs, out: [{ to: 0, type: "admin.accepted" }] }),
        ),
      },
      {
        name: "開示の取り消しで版番号を上げない",
        law: "進行",
        history: { constructed: "開示の取り消し" },
        corrupt: corruptStep(
          (obs) => obs.view.phase === "revealed",
          (obs) => ({ ...obs, view: { ...obs.view, version: obs.view.version - 1, peek: obs.view.peek } }),
        ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/karaoke.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/usecase/view.ts",
    ],
    id: "room: 歌唱の同期",
    law: law(
      "どの操作のあとも、歌唱の同期（始めた時刻、補正、曲の長さ、終えたか、発光の並びと時刻、発光の ID が重ならないこと）がモデルと同じ。タイムラインの出現は1回ずつ光り、開示で取り下げた出現は、開示を取り消したあとに1回だけ光り直す。",
      "発光の ID は作り方を要件が決めていないので、重ならないことだけを見る。",
      "docs/requirements.md（F24〜F28、状態の表「開示の取り消し」、例外53〜59）",
    ),
    check: eachStep(
      (obs) => obs.view.sync,
      (exp) => exp.view.sync,
      "同期",
    ),
    calibrations: [
      {
        name: "同じ出現を2回光らせる",
        law: "同期",
        history: { constructed: "補正で追い越した出現を開示して取り消す" },
        corrupt: corruptStep(
          (obs) => (obs.view.sync?.glows.length ?? 0) > 0,
          (obs) => ({
            ...obs,
            view: {
              ...obs.view,
              sync: { ...obs.view.sync!, glows: [...obs.view.sync!.glows, obs.view.sync!.glows[0]!] },
            },
          }),
        ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/ledger.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/events.ts",
      "src/server/room/workflow/demo-machine.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/service/room-core.ts",
    ],
    id: "room: 最終結果",
    law: law(
      "最終結果（finished）と閉じた局面でだけ final を出す。bestHits は、当たったチップのうちオッズがいちばん高いものを最初に出した曲で、そのオッズのワードを当てたチームとワードの組の全部（同点のチームはみな出す。組ごとに1つ、ワードはデータセットの並び、同じワードはチームの並び順。当たりがなければ空）。bestRound は1曲の増減（正のもの）のいちばん大きいチームとその曲の番号（なければ null）。どちらも曲をまたいで同じ値なら先の曲を採る。",
      "1曲の増減が同じ曲の中で並んだときの選び方は決まっていないので、どれも許す。",
    ),
    check: (plan, trace, expected) => {
      for (const [i, obs] of stepsOf(trace).entries()) {
        const allowed = expected[i]!.final;
        const ok = allowed.shown
          ? obs.final !== null &&
            differs("x", "x", obs.final.bestHits, allowed.bestHits) === undefined &&
            (allowed.bestRound.length === 0
              ? obs.final.bestRound === null
              : allowed.bestRound.some((r) => differs("x", "x", obs.final!.bestRound, r) === undefined))
          : obs.final === null;
        if (!ok) {
          return differs(
            "step",
            "最終結果",
            obs.final,
            allowed,
            `${i} 歩目（${JSON.stringify(plan.steps[i])}）で、許される値にない`,
          )!;
        }
      }
      return pass;
    },
    calibrations: [
      {
        name: "最高配当に外れのワードを出す",
        law: "最終結果",
        history: { constructed: "当てて終了し最終結果" },
        corrupt: corruptStep(
          (obs) => obs.final !== null,
          (obs) => ({
            ...obs,
            final: { ...obs.final!, bestHits: [{ teamId: "t2", artistId: "artist-a", wordId: "a-tears", odds: 4.2 }] },
          }),
        ),
      },
      {
        name: "最高配当の同点で先のチームだけ出す",
        law: "最終結果",
        history: { constructed: "同じ曲で2チームが最高配当を当てて終了" },
        corrupt: corruptStep(
          (obs) => (obs.final?.bestHits.length ?? 0) > 1,
          (obs) => ({ ...obs, final: { ...obs.final!, bestHits: obs.final!.bestHits.slice(0, 1) } }),
        ),
      },
    ],
  }),
);

/** 締切 + 猶予を過ぎていて、操作の前に全員へ送る受付終了の局面。 */
const isLock = (message: Msg) => message.type === "room.snapshot" && message.phase === "locked";

/** 賭けの返事の宛先と、どの操作への返事か（断りなら opId、送り直しなら置いたチップの opId。ほかの知らせは種類）。 */
const replyOf = (message: Msg) => ({
  to: message.to,
  opId:
    message.type === "bet.rejected"
      ? message.opId
      : message.type === "bet.applied"
        ? (message.op as { bet?: { opId: string } }).bet?.opId
        : message.type,
});

/** 司会者でない人への notHost の断りを、版番号の断り（stale）にすり替える（較正）。 */
const notHostAsStale = corruptStep(
  (obs) => obs.out.some((message) => message.type === "admin.rejected" && message.reason === "notHost"),
  (obs) => ({
    ...obs,
    out: obs.out.map((message) => (message.type === "admin.rejected" ? { ...message, reason: "stale" } : message)),
  }),
);

/** 歩ごとの観察と、その前の view（最初の歩の前は、誰もいない部屋）。 */
const withBefore = (trace: readonly Observation[]) => {
  const steps = stepsOf(trace);
  return steps.map((obs, i) => ({ obs, before: steps[i - 1]?.view ?? null }));
};

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/service/room-core.ts",
    ],
    id: "room: 司会者は1人",
    law: law(
      "どの操作のあとも、司会者（view の hostId）は null か、参加したメンバーの1人。司会者の操作（admin）を受け付ける（admin.accepted を返す）のは、その操作の前に司会者だった人からだけ。その前に司会者でなかった人の司会者の操作は、版番号が古くても新しくても、送った人にだけ admin.rejected（notHost）で断り、版番号を変えない（締切 + 猶予を過ぎていれば受付終了にするのは、ほかの操作と同じ）。いまの司会者の知らせ（host.busy）は、その前の司会者を指す。",
      "モデルは使わない（どの局面でも成り立つ不変条件）。司会者の判定は、司会者モードのオンとオフ（host.claim、host.release）と司会者の操作だけで見る。",
      DECIDED_12_8,
    ),
    model: () => 0,
    check: (plan, trace) => {
      for (const [i, { obs, before }] of withBefore(trace).entries()) {
        const action = plan.steps[i]!;
        const where = `${i} 歩目（${JSON.stringify(action)}）`;
        const host = before?.hostId ?? null;
        const { hostId, members } = obs.view;
        const verdict =
          differs(
            "step",
            "司会者は1人",
            hostId === null || (Number.isInteger(hostId) && hostId >= 0 && hostId < members.length),
            true,
            `${where}: 司会者 ${hostId ?? "なし"} がメンバーにいない`,
          ) ??
          (action.t === "admin" && obs.out.some((message) => message.type === "admin.accepted")
            ? differs("step", "司会者は1人", action.member, host, `${where}: 司会者でない人の操作を受け付けた`)
            : undefined) ??
          (action.t === "admin" && action.member !== host
            ? differs(
                "step",
                "司会者でない人の操作",
                { out: obs.out.filter((message) => !isLock(message)), version: obs.view.version },
                {
                  out: [
                    { to: action.member, type: "admin.rejected", version: before?.version ?? 0, reason: "notHost" },
                  ],
                  version: before?.version ?? 0,
                },
                where,
              )
            : undefined) ??
          differs(
            "step",
            "司会者は1人",
            obs.out
              .flatMap((message) => (message.type === "host.busy" ? [message.hostId] : []))
              .filter((id) => id !== host),
            [],
            `${where}: いまの司会者の知らせが、その前の司会者を指さない`,
          );
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "メンバーにいない人を司会者にする",
        law: "司会者は1人",
        history: { constructed: "司会者を代わる" },
        corrupt: corruptStep(
          (obs) => obs.view.hostId !== null,
          (obs) => ({ ...obs, view: { ...obs.view, hostId: obs.view.members.length } }),
        ),
      },
      {
        name: "いまの司会者の知らせが、代わった人を指す",
        law: "司会者は1人",
        history: { constructed: "司会者を代わる" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "host.busy"),
          (obs) => ({
            ...obs,
            out: obs.out.map((message) =>
              message.type === "host.busy" ? { ...message, hostId: message.hostId + 1 } : message,
            ),
          }),
        ),
      },
      {
        name: "代わられた司会者の操作を受け付ける",
        law: "司会者は1人",
        history: { constructed: "司会者を代わる" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "admin.rejected" && message.reason === "notHost"),
          (obs) => ({ ...obs, out: [{ to: 0, type: "admin.accepted" }] }),
        ),
      },
      {
        name: "司会者でない人の古い版を、版番号で断る",
        law: "司会者でない人の操作",
        history: { constructed: "司会者でない人の古い版" },
        corrupt: notHostAsStale,
      },
      {
        name: "司会者でない人の操作を stale で断る",
        law: "司会者でない人の操作",
        history: { constructed: "司会者を代わる" },
        corrupt: notHostAsStale,
      },
    ],
  }),
);

oracleProperty(
  guarded({
    ...common,
    owns: [
      "src/server/room/domain/ledger.ts",
      "src/server/room/domain/room.ts",
      "src/server/room/workflow/demo-machine.ts",
      "src/server/room/workflow/room-machine.ts",
      "src/server/room/workflow/drive.ts",
      "src/server/room/usecase/commands.ts",
      "src/server/room/usecase/view.ts",
      "src/server/room/service/room-core.ts",
      "src/shared/rules.ts",
    ],
    id: "room: チームの決まり",
    law: law(
      "どの操作のあとも、チームは2〜5つで、部屋の一覧（peek）のチームと同じ。どのチームにも入っていない人（その操作の前の view で teamId が null）の bet.place は、全員へ何も送らず（締切 + 猶予を過ぎて受付終了にする局面のほかは）、チップを増やさない。返事は送った人にだけ（チームにいたときに置いたチップの送り直しなら、置いたときと同じ知らせ）。どのチップも、本番もデモも、ルームにあるチームのもの。",
      "モデルは使わない（どの局面でも成り立つ不変条件）。",
      DECIDED_12_8,
    ),
    model: () => 0,
    check: (plan, trace) => {
      for (const [i, { obs, before }] of withBefore(trace).entries()) {
        const action = plan.steps[i]!;
        const where = `${i} 歩目（${JSON.stringify(action)}）`;
        const teams = obs.view.teams.map((t) => t.id);
        const chips = [...obs.view.bets, ...(obs.view.demo?.bets ?? [])];
        const teamless =
          action.t === "place" && before?.members.find((member) => member.id === action.member)?.teamId === null;
        const chipsBefore = new Set([...(before?.bets ?? []), ...(before?.demo?.bets ?? [])].map((chip) => chip.opId));
        const verdict =
          differs(
            "step",
            "チームの数",
            teams.length >= 2 && teams.length <= 5,
            true,
            `${where}: チームが ${teams.length} つ`,
          ) ??
          differs(
            "step",
            "チームの数",
            obs.view.peek.teams.map((t) => t.id),
            teams,
            where,
          ) ??
          differs(
            "step",
            "チームのチップ",
            chips.filter((chip) => !teams.includes(chip.teamId)).map((chip) => chip.opId),
            [],
            `${where}: ルームにないチームのチップ`,
          ) ??
          (teamless
            ? differs(
                "step",
                "チームなしは賭けない",
                {
                  all: obs.out.filter((message) => message.to === "all" && !isLock(message)),
                  added: chips.map((chip) => chip.opId).filter((opId) => !chipsBefore.has(opId)),
                  replies: obs.out.filter((message) => message.to !== "all").map((message) => replyOf(message)),
                },
                { all: [], added: [], replies: [{ to: action.member, opId: action.opId }] },
                `${where}: どのチームにも入っていない人のチップを受け付けた`,
              )
            : undefined);
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "部屋の一覧からチームを1つ落とす",
        law: "チームの数",
        history: { constructed: "チームを下限まで減らす" },
        corrupt: corruptStep(
          (obs) => obs.view.peek.teams.length > 0,
          (obs) => ({ ...obs, view: { ...obs.view, peek: { ...obs.view.peek, teams: obs.view.peek.teams.slice(1) } } }),
        ),
      },
      {
        name: "下限より少なく減らす",
        law: "チームの数",
        history: { constructed: "チームを下限まで減らす" },
        corrupt: corruptStep(
          (obs) => obs.view.teams.length === 2,
          (obs) => ({ ...obs, view: { ...obs.view, teams: obs.view.teams.slice(0, 1) } }),
        ),
      },
      {
        name: "ルームにないチームのチップを残す",
        law: "チームのチップ",
        history: { constructed: "置いて外す" },
        corrupt: corruptStep(
          (obs) => obs.view.bets.length > 0,
          (obs) => ({
            ...obs,
            view: { ...obs.view, bets: obs.view.bets.map((chip, i) => (i === 0 ? { ...chip, teamId: "t9" } : chip)) },
          }),
        ),
      },
      {
        name: "チームなしの人のチップを置く",
        law: "チームなしは賭けない",
        history: { constructed: "チームなしで参加" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "bet.rejected"),
          (obs) => ({
            ...obs,
            view: {
              ...obs.view,
              bets: [
                ...obs.view.bets,
                { opId: "置いてはいけないチップ", member: 0, teamId: obs.view.teams[0]!.id, wordId: "w1", amount: 10 },
              ],
            },
          }),
        ),
      },
      {
        name: "チームなしの人のチップを受け付ける",
        law: "チームなしは賭けない",
        history: { constructed: "チームなしで参加" },
        corrupt: corruptStep(
          (obs) => obs.out.some((message) => message.type === "bet.rejected"),
          (obs) => ({
            ...obs,
            out: [{ to: "all", type: "bet.applied", op: { kind: "place" }, teamId: "t1", coins: 0, demo: false }],
          }),
        ),
      },
    ],
  }),
);
