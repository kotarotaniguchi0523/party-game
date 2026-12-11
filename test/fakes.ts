/**
 * 外の境界の偽物。テストは本物のモジュールと本物のデータで書き、ここにある偽物だけを、本番がつながる外のもの
 * （時計、ID の出どころ、ログの出口、端末の保存先、ルームの保存先とアラームと接続、Workers のバインディング、演出の描き手、
 * 効果音の出口）の代わりに渡す。
 * どれも本番のコードが頼っている形（型）をそのまま満たし、渡されたものを覚えておくか、決めたとおりに答えるだけ。
 * ルールや計算は持たない。端末とルームのあいだの WebSocket の偽物は、本物の store と RoomCore をつなぐので test/fixtures.ts にある。
 *
 * 本物のコード（RoomCore など）は型しか読み込まない（オラクルは本物を駆動の中で読み込むため）。
 */
import { Container, ParticleContainer, Texture } from "pixi.js";
import type { Particle } from "pixi.js";
import type { FrameClock } from "../src/client/effects/frames";
import type { Scene } from "../src/client/effects/runner";
import type { EffectStage, SceneParts } from "../src/client/effects/stage";
import type { Log, LogOrigin } from "../src/server/log.server";
import type { Alarm, Outbox, Peer, RoomStore, Who } from "../src/server/room/service/ports";
import type { RoomDeps } from "../src/server/room/service/room-core";
import type { Stored, StoredData } from "../src/server/room/service/stored";
import type { Dataset } from "../src/shared/dataset";

/** 偽の時計の始まり（ミリ秒）。 */
const START = 1_000_000;

/** 偽の時計。`now` を書き換えて時間を進める。`read` は本番の `Date.now` と同じ形。 */
export class FakeClock {
  now: number;
  constructor(start = START) {
    this.now = start;
  }
  readonly read = (): number => this.now;
}

/** 連番の ID（id1、id2、…）。本番の `crypto.randomUUID` の代わり。 */
function sequentialIds(prefix = "id"): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}${n}`;
  };
}

/** RoomCore の外の境界（時計と ID）を偽物にした deps。データセットは検査を通したもの（test/datasets.ts）。 */
export function roomDeps(datasets: readonly Dataset[], start = START): { deps: RoomDeps; clock: FakeClock } {
  const clock = new FakeClock(start);
  return { deps: { datasets, now: clock.read, newId: sequentialIds() }, clock };
}

/** console に出した1行（Workers Logs が拾うもの）。 */
type ConsoleLine = { level: "log" | "warn" | "error"; entry: unknown };

/**
 * ログの出口（console）の偽物。`act` を流すあいだだけ console の log、warn、error を、出したものを覚える偽物に替え、
 * 出した行を順に返す。終わったら（投げても）本物に戻す。
 */
export async function captureConsole(act: () => unknown): Promise<ConsoleLine[]> {
  const real = globalThis.console;
  const lines: ConsoleLine[] = [];
  const record = (level: ConsoleLine["level"]) => (entry: unknown) => {
    lines.push({ level, entry });
  };
  globalThis.console = { ...real, log: record("log"), warn: record("warn"), error: record("error") };
  try {
    await act();
  } finally {
    globalThis.console = real;
  }
  return lines;
}

/**
 * 端末の保存先（localStorage）の偽物。メモリに置き、置いたものは `items` で見える。
 * `blocked` にすると、保存を切った端末（プライベートブラウズなど）のように、触るたびに SecurityError を投げる。
 */
export class FakeStorage implements Storage {
  readonly items = new Map<string, string>();
  private readonly blocked: boolean;
  constructor({ blocked = false }: { blocked?: boolean } = {}) {
    this.blocked = blocked;
  }
  get length(): number {
    this.guard();
    return this.items.size;
  }
  key(index: number): string | null {
    this.guard();
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    this.guard();
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.guard();
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.guard();
    this.items.delete(key);
  }
  clear(): void {
    this.guard();
    this.items.clear();
  }
  private guard() {
    if (this.blocked) throw new DOMException("storage is blocked", "SecurityError");
  }
}

/** `act` を流すあいだだけ、`globalThis` の名前ごとの値を `values` にする。終わったら（投げても）元に戻す。 */
function withGlobals<T>(values: Record<string, unknown>, act: () => T): T {
  const names = Object.keys(values);
  const real = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  for (const name of names) {
    Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
  }
  try {
    return act();
  } finally {
    for (const [i, name] of names.entries()) {
      const descriptor = real[i];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * `act` を流すあいだだけ、端末の保存先（globalThis.localStorage）を `storage` にする。終わったら（投げても）元に戻す。
 * Node には localStorage がないので、ふだんは置かれていない。
 */
export const withLocalStorage = <T>(storage: Storage, act: () => T): T => withGlobals({ localStorage: storage }, act);

/** トップのページ（document）の偽物。`main` の中に名前が `field` の欄が1つあり、`focused` なら焦点はその欄、でなければ main。 */
export function fakeHomeDocument(
  field: string,
  { typed, focused }: { typed: string; focused: boolean },
): { input: { value: string }; act: <T>(act: () => T) => T } {
  const input = { value: typed };
  const main = { contains: (element: unknown) => element === input || element === main };
  const document = {
    activeElement: focused ? input : main,
    querySelector: (selector: string) =>
      selector === "main" ? main : selector === `input[name="${field}"]` ? input : null,
  };
  return { input, act: <T>(act: () => T): T => withGlobals({ document }, act) };
}

/** 端末の「動きを減らす」の偽物（fakeMedia）。 */
export type FakeMedia = {
  /** matchMedia が返す条件の偽物。 */
  query: {
    matches: boolean;
    addEventListener: (type: string, listener: () => void) => void;
    removeEventListener: (type: string, listener: () => void) => void;
  };
  /** 聞かれた条件。 */
  asked: string[];
  /** change を聞いている相手。 */
  listeners: Set<() => void>;
  set: (matches: boolean) => void;
};

/**
 * 端末の「動きを減らす」の偽物。`set` で切り替えると、change を聞いている相手に知らせる。聞かれた条件は `asked` に残す
 * （どの条件を聞かれても同じ答えを返すので、「動きを減らす」の条件を聞いたかは `asked` で確かめる）。
 */
export function fakeMedia(initial: boolean): FakeMedia {
  const listeners = new Set<() => void>();
  const asked: string[] = [];
  const query = {
    matches: initial,
    addEventListener: (type: string, listener: () => void) => {
      if (type === "change") listeners.add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => {
      if (type === "change") listeners.delete(listener);
    },
  };
  return {
    query,
    asked,
    listeners,
    set: (matches: boolean) => {
      query.matches = matches;
      for (const listener of listeners) listener();
    },
  };
}

/** `act` を流すあいだだけ、ページ（document）を `document` にする（Node には document がない）。 */
export const withDocument = <T>(document: unknown, act: () => T): T => withGlobals({ document }, act);

/** `act` を流すあいだだけ、端末の matchMedia を `media` にする（Node には matchMedia がない）。 */
export function withMedia<T>(media: FakeMedia, act: () => T): T {
  const matchMedia = (condition: string) => {
    media.asked.push(condition);
    return media.query;
  };
  return withGlobals({ matchMedia }, act);
}

/**
 * Workers の Rate Limiting バインディング（RateLimit）の偽物。キーごとに `allowance` 回まで通し、それを超えたら断る。
 * `down` にすると、バインディングの障害のように投げる。
 */
export class FakeRateLimiter implements RateLimit {
  private readonly counts = new Map<string, number>();
  private readonly allowance: number;
  private readonly down: boolean;
  constructor({ allowance, down = false }: { allowance: number; down?: boolean }) {
    this.allowance = allowance;
    this.down = down;
  }
  async limit({ key }: RateLimitOptions): Promise<RateLimitOutcome> {
    if (this.down) throw new Error("rate limiter is down");
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return { success: count <= this.allowance };
  }
}

/**
 * Workers Analytics Engine のバインディング（AnalyticsEngineDataset）の偽物。書かれた点を書かれた順に `points` に残す。
 * `down` にすると、バインディングの障害のように投げる。
 */
export class FakeAnalyticsEngine implements AnalyticsEngineDataset {
  readonly points: AnalyticsEngineDataPoint[] = [];
  private readonly down: boolean;
  constructor({ down = false }: { down?: boolean } = {}) {
    this.down = down;
  }
  writeDataPoint(point?: AnalyticsEngineDataPoint): void {
    if (this.down) throw new Error("analytics engine is down");
    if (point !== undefined) this.points.push(point);
  }
}

/** 偽の描き手が受け取った指示。 */
type SceneCommand = "play" | "finish" | "destroy";

/**
 * 演出の描き手（PixiJS の canvas）の偽物。runEffect から届いた指示（再生、仕上げ、片付け）を届いた順に `commands` に残す。
 * 描き終わりは `end()`、context lost で描けなくなったことは `end(failure)` で知らせる。`fails` に挙げた指示では、描けない端末のように投げる。
 */
export class FakeScene implements Scene {
  readonly info = { particles: 10, kept: 10, renderer: "fake" };
  readonly commands: SceneCommand[] = [];
  private done: ((failure?: Error) => void) | undefined;
  private readonly fails: readonly SceneCommand[];
  constructor({ fails = [] }: { fails?: readonly SceneCommand[] } = {}) {
    this.fails = fails;
  }
  play(done: (failure?: Error) => void): void {
    this.take("play");
    this.done = done;
  }
  finish(): void {
    this.take("finish");
  }
  destroy(): void {
    this.take("destroy");
  }
  /** 描き終わった（`failure` があれば、描けなくなった）と知らせる。 */
  end(failure?: Error): void {
    this.done?.(failure);
  }
  private take(command: SceneCommand) {
    this.commands.push(command);
    if (this.fails.includes(command)) throw new Error(`描けない（${command}）`);
  }
}

/**
 * タイマー（setTimeout）の偽物。`after(ms, fire)` は本番の setTimeout と同じく、`advance` で時間が `ms` 進んだら `fire` を呼ぶ。
 * 返す関数で取り消す（clearTimeout）。
 */
export class FakeTimers {
  now = 0;
  private waiting: { at: number; fire: () => void }[] = [];
  readonly after = (ms: number, fire: () => void): (() => void) => {
    const entry = { at: this.now + ms, fire };
    this.waiting.push(entry);
    return () => {
      this.waiting = this.waiting.filter((each) => each !== entry);
    };
  };
  /** まだ来ていない（取り消されていない）タイマーの数。 */
  get pending(): number {
    return this.waiting.length;
  }
  /** 時間を `ms` 進め、その時刻までに来たタイマーを、来た順に呼ぶ。 */
  advance(ms: number): void {
    this.now += ms;
    const due = this.waiting.filter((each) => each.at <= this.now).toSorted((a, b) => a.at - b.at);
    this.waiting = this.waiting.filter((each) => each.at > this.now);
    for (const each of due) each.fire();
  }
}

/** ルームの WebSocket（PartySocket）の偽物。送った文字、つなぎ直した回数、閉じた回数を覚える。 */
export class FakeSocket {
  readonly sent: string[] = [];
  reconnects = 0;
  closes = 0;
  readonly send = (data: string): void => {
    this.sent.push(data);
  };
  readonly reconnect = (): void => {
    this.reconnects += 1;
  };
  readonly close = (): void => {
    this.closes += 1;
  };
}

/**
 * 演出の canvas（stage.ts の openStage）の偽物。WebGL の canvas は作らず、PixiJS の入れ物（Container、ParticleContainer）を
 * そのまま持つ。足された粒の層は `layers`（足した順）、図形は `root` で見える。演出の中身は `parts` に残り、テストは
 * `parts.step(ms, slow)` でコマを進める（本番では frames.ts が requestAnimationFrame で呼ぶ）。
 */
export class FakeStage implements EffectStage {
  readonly screen: { width: number; height: number };
  readonly root = new Container();
  /** 絵。大きさ（px）は `textureWidth`。 */
  readonly textures: Texture[];
  readonly layers: ParticleContainer<Particle>[] = [];
  parts: SceneParts | undefined;
  constructor({ width = 390, height = 844, textures = 2, textureWidth = 64 } = {}) {
    this.screen = { width, height };
    this.textures = Array.from({ length: textures }, () => {
      const texture = Texture.from({ resource: new Uint8Array(textureWidth * 4), width: textureWidth, height: 1 });
      return texture;
    });
  }
  readonly particles = (texture: Texture): ParticleContainer<Particle> => {
    const layer = new ParticleContainer<Particle>({ texture });
    this.layers.push(layer);
    this.root.addChild(layer);
    return layer;
  };
  readonly scene = (parts: SceneParts): Scene => {
    this.parts = parts;
    const info = { particles: parts.particles, kept: parts.particles, renderer: "fake" };
    return {
      info,
      play: () => {
        // コマはテストが parts.step で進める
      },
      finish: parts.finish,
      destroy: () => {
        info.kept = parts.kept();
      },
    };
  };
}

/**
 * コマの頼み先（requestAnimationFrame と cancelAnimationFrame）の偽物。頼まれたコマは `draw(now)` で描く。
 * 取り消されたコマと、頼まれていないときの `draw` は何もしない。
 */
export class FakeFrames implements FrameClock {
  private pending: { id: number; tick: (now: number) => void } | undefined;
  private lastId = 0;
  readonly request = (tick: (now: number) => void): number => {
    this.lastId += 1;
    this.pending = { id: this.lastId, tick };
    return this.lastId;
  };
  readonly cancel = (id: number): void => {
    if (this.pending?.id === id) this.pending = undefined;
  };
  /** 次のコマを頼まれているか。 */
  get waiting(): boolean {
    return this.pending !== undefined;
  }
  /** 頼まれたコマを、時刻 `now` で描く。 */
  draw(now: number): void {
    const due = this.pending;
    this.pending = undefined;
    due?.tick(now);
  }
}

/** 付いている知らせの受け手を数える EventTarget。DOM と同じく、種類、受け手、capture の組を1つと数える。 */
class ListenerCount extends EventTarget {
  readonly #added = new Set<string>();
  readonly #ids = new Map<EventListenerOrEventListenerObject, number>();
  get count(): number {
    return this.#added.size;
  }
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    super.addEventListener(type, listener, options);
    if (listener) this.#added.add(this.#key(type, listener, options));
  }
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void {
    super.removeEventListener(type, listener, options);
    if (listener) this.#added.delete(this.#key(type, listener, options));
  }
  #key(type: string, listener: EventListenerOrEventListenerObject, options?: EventListenerOptions | boolean): string {
    if (!this.#ids.has(listener)) this.#ids.set(listener, this.#ids.size);
    const capture = typeof options === "boolean" ? options : (options?.capture ?? false);
    return `${type}:${this.#ids.get(listener)}:${capture}`;
  }
}

/** 主な指（1本目の指か、マウスの左ボタン）の pointer の知らせに載る値。 */
export const PRIMARY = { pointerId: 1, isPrimary: true, button: 0 } as const;

/**
 * ブラウザの画面（document と window のイベント）の偽物。`hide`、`show` で画面を隠した、出した知らせ（visibilitychange）を、
 * `tap` で画面のタップ（同じ場所での pointerdown と pointerup）を、`scroll` でスクロール（pointerdown と pointercancel）を、
 * `fire` で window へ好きな知らせ（error、unhandledrejection、online、pagehide）を送る。
 * `withPage` のあいだだけ、globalThis の document と addEventListener に置く。
 */
export class FakePage {
  readonly document = Object.assign(new ListenerCount(), { visibilityState: "visible" });
  readonly window = new ListenerCount();
  /** document と window に付いている知らせの受け手の数（付けたまま忘れていないかを確かめる）。 */
  get listening(): number {
    return this.document.count + this.window.count;
  }
  hide(): void {
    this.document.visibilityState = "hidden";
    this.document.dispatchEvent(new Event("visibilitychange"));
  }
  show(): void {
    this.document.visibilityState = "visible";
    this.document.dispatchEvent(new Event("visibilitychange"));
  }
  tap(): void {
    this.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
    this.fire("pointerup", { ...PRIMARY, clientX: 10, clientY: 400 });
  }
  scroll(): void {
    this.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
    this.fire("pointercancel", PRIMARY);
  }
  /**
   * window へ `type` の知らせを送る。`fields` は知らせに載る値（ErrorEvent の error、message、filename など、
   * PromiseRejectionEvent の reason）。Node には ErrorEvent がないので、Event に値を載せる。
   */
  fire(type: string, fields: Record<string, unknown> = {}): void {
    this.window.dispatchEvent(Object.assign(new Event(type), fields));
  }
}

/** `act` を流すあいだだけ、`page` を画面（globalThis の document、addEventListener、removeEventListener）にする。 */
export function withPage<T>(page: FakePage, act: () => T): T {
  const fake = {
    document: page.document,
    addEventListener: page.window.addEventListener.bind(page.window),
    removeEventListener: page.window.removeEventListener.bind(page.window),
  };
  return withGlobals(fake, act);
}

/** AudioParam に組んだ変化。`set` は時刻 `at` に `value` にし、`linear`、`exponential` は `at` までに直線で、指数で `value` にする。 */
export type ParamChange = { kind: "set" | "linear" | "exponential"; value: number; at: number };

/** AudioParam の偽物。始めの値は `value`、組んだ変化は組んだ順に `changes` に残る（値を時間で動かしはしない）。 */
class FakeAudioParam {
  value: number;
  readonly changes: ParamChange[] = [];
  constructor(value: number) {
    this.value = value;
  }
  setValueAtTime(value: number, at: number): this {
    this.changes.push({ kind: "set", value, at });
    return this;
  }
  linearRampToValueAtTime(value: number, at: number): this {
    this.changes.push({ kind: "linear", value, at });
    return this;
  }
  exponentialRampToValueAtTime(value: number, at: number): this {
    this.changes.push({ kind: "exponential", value, at });
    return this;
  }
}

/** 音のノードの種類（出口、音量、発振、音の切れ端の再生、フィルター、コンプレッサー）。 */
type AudioNodeKind = "destination" | "gain" | "oscillator" | "buffer" | "filter" | "compressor";

/** AudioNode の偽物。つないだ先を `outputs` に残し（disconnect で外す）、作った AudioContext の `nodes` に作った順に並ぶ。 */
export class FakeAudioNode {
  readonly kind: AudioNodeKind;
  readonly outputs: FakeAudioNode[] = [];
  constructor(context: FakeAudioContext, kind: AudioNodeKind) {
    this.kind = kind;
    context.nodes.push(this);
  }
  /** 本物と同じく、つないだ先を返す（続けてつなげる）。 */
  connect<T extends FakeAudioNode>(destination: T): T {
    this.outputs.push(destination);
    return destination;
  }
  disconnect(): void {
    this.outputs.splice(0);
  }
}

/** GainNode の偽物。 */
export class FakeGainNode extends FakeAudioNode {
  readonly gain: FakeAudioParam;
  constructor(context: FakeAudioContext, { gain = 1 }: GainOptions = {}) {
    super(context, "gain");
    this.gain = new FakeAudioParam(gain);
  }
}

/** OscillatorNode の偽物。鳴らし始めと止める時刻（秒）を `startAt`、`stopAt` に残す。 */
export class FakeOscillatorNode extends FakeAudioNode {
  readonly type: OscillatorType;
  readonly frequency: FakeAudioParam;
  startAt: number | undefined;
  stopAt: number | undefined;
  constructor(context: FakeAudioContext, { type = "sine", frequency = 440 }: OscillatorOptions = {}) {
    super(context, "oscillator");
    this.type = type;
    this.frequency = new FakeAudioParam(frequency);
  }
  start(when = 0): void {
    this.startAt = when;
  }
  stop(when = 0): void {
    this.stopAt = when;
  }
}

/** AudioBuffer の偽物。チャンネルごとの中身は書き込めるだけの配列。 */
export class FakeAudioBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly #channels: Float32Array[];
  constructor({ length, sampleRate, numberOfChannels = 1 }: AudioBufferOptions) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.#channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.#channels[channel]!;
  }
}

/** AudioBufferSourceNode の偽物。鳴らし始め（start の時刻、切れ端の中の位置、長さ）を `played` に残す。 */
export class FakeAudioBufferSourceNode extends FakeAudioNode {
  readonly buffer: FakeAudioBuffer | undefined;
  played: { at: number; offset: number | undefined; duration: number | undefined } | undefined;
  constructor(context: FakeAudioContext, { buffer }: { buffer?: FakeAudioBuffer } = {}) {
    super(context, "buffer");
    this.buffer = buffer;
  }
  start(at = 0, offset?: number, duration?: number): void {
    this.played = { at, offset, duration };
  }
}

/** BiquadFilterNode の偽物。 */
export class FakeBiquadFilterNode extends FakeAudioNode {
  readonly type: BiquadFilterType;
  readonly frequency: FakeAudioParam;
  readonly Q: FakeAudioParam;
  constructor(context: FakeAudioContext, { type = "lowpass", frequency = 350, Q = 1 }: BiquadFilterOptions = {}) {
    super(context, "filter");
    this.type = type;
    this.frequency = new FakeAudioParam(frequency);
    this.Q = new FakeAudioParam(Q);
  }
}

/** DynamicsCompressorNode の偽物。 */
export class FakeDynamicsCompressorNode extends FakeAudioNode {
  readonly threshold: FakeAudioParam;
  readonly knee: FakeAudioParam;
  readonly ratio: FakeAudioParam;
  constructor(context: FakeAudioContext, { threshold = -24, knee = 30, ratio = 12 }: DynamicsCompressorOptions = {}) {
    super(context, "compressor");
    this.threshold = new FakeAudioParam(threshold);
    this.knee = new FakeAudioParam(knee);
    this.ratio = new FakeAudioParam(ratio);
  }
}

/** AudioContext の偽物。時計（currentTime）は `FakeAudio` の `time`。作ったノードは `nodes` に作った順に並ぶ。 */
export class FakeAudioContext {
  state: AudioContextState;
  readonly sampleRate = 48_000;
  readonly nodes: FakeAudioNode[] = [];
  readonly destination: FakeAudioNode;
  readonly #audio: FakeAudio;
  constructor(audio: FakeAudio) {
    this.#audio = audio;
    this.state = audio.state;
    this.destination = new FakeAudioNode(this, "destination");
    audio.contexts.push(this);
  }
  get currentTime(): number {
    return this.#audio.time;
  }
  /** 本物と同じく、返した Promise が済んでから running になる。 */
  async resume(): Promise<void> {
    await Promise.resolve();
    this.state = "running";
  }
}

/**
 * 端末の Web Audio の偽物。`withAudio` のあいだだけ、globalThis の AudioContext と音のノードの作り手をこれにする。
 * 作られた AudioContext は `contexts`、その時計（currentTime、秒）は `time`。ノードはつないだ先と組んだ変化を覚えるだけで、
 * 音は作らない。AudioContext は `state` で始まり（既定は suspended。最初のタップの前の端末）、resume で running になる。
 */
export class FakeAudio {
  time = 0;
  readonly state: AudioContextState;
  readonly contexts: FakeAudioContext[] = [];
  constructor({ state = "suspended" }: { state?: AudioContextState } = {}) {
    this.state = state;
  }
}

const AUDIO_GLOBALS = [
  "AudioContext",
  "AudioBuffer",
  "AudioBufferSourceNode",
  "BiquadFilterNode",
  "DynamicsCompressorNode",
  "GainNode",
  "OscillatorNode",
] as const;

/** `audio` を時計と作り先にする、Web Audio のグローバル（AudioContext と音のノードの作り手）。 */
function audioGlobals(audio: FakeAudio): Record<(typeof AUDIO_GLOBALS)[number], unknown> {
  return {
    AudioContext: class extends FakeAudioContext {
      constructor() {
        super(audio);
      }
    },
    AudioBuffer: FakeAudioBuffer,
    AudioBufferSourceNode: FakeAudioBufferSourceNode,
    BiquadFilterNode: FakeBiquadFilterNode,
    DynamicsCompressorNode: FakeDynamicsCompressorNode,
    GainNode: FakeGainNode,
    OscillatorNode: FakeOscillatorNode,
  };
}

/**
 * `act` を流すあいだだけ（`act` の返す Promise が済むまで）、`audio` を端末の Web Audio にする。終わったら（投げても）元に戻す。
 * `audio` が null なら、Web Audio のない端末にする（Node にはもともとない）。
 */
export async function withAudio<T>(audio: FakeAudio | null, act: () => T | Promise<T>): Promise<T> {
  const real = AUDIO_GLOBALS.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const fake = audio && audioGlobals(audio);
  for (const name of AUDIO_GLOBALS) {
    if (fake) Object.defineProperty(globalThis, name, { value: fake[name], configurable: true, writable: true });
    else Reflect.deleteProperty(globalThis, name);
  }
  try {
    return await act();
  } finally {
    for (const [i, name] of AUDIO_GLOBALS.entries()) {
      const descriptor = real[i];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * ルームの保存先（DO の SQLite）の偽物。置いたものは `room` と `data` で見える。本物と同じく、置いた値は複製して持つ。
 * `fail` にすると、書くたびに書かずに投げる（無料枠を使い切ったときの「rows written limit」）。`writes` は書いた行の数、
 * `cleared` は全部消した回数。
 */
export class FakeRoomStore implements RoomStore {
  room: unknown;
  data: unknown;
  writes = 0;
  cleared = 0;
  fail = false;
  /** 読むたびに投げる（保存先が壊れている）。 */
  unreadable = false;
  constructor(stored: { room?: unknown; data?: unknown } = {}) {
    this.room = stored.room;
    this.data = stored.data;
  }
  read = (): { room: unknown; data: unknown } => {
    if (this.unreadable) throw new Error("storage unavailable");
    return { room: structuredClone(this.room), data: structuredClone(this.data) };
  };
  write = (room: Stored): void => {
    this.guard();
    this.room = structuredClone(room);
    this.writes += 1;
  };
  create = (data: StoredData, room: Stored): void => {
    this.guard();
    this.data = structuredClone(data);
    this.room = structuredClone(room);
    this.writes += 2;
  };
  clear = async (): Promise<void> => {
    this.guard();
    this.room = undefined;
    this.data = undefined;
    this.cleared += 1;
  };
  private guard(): void {
    if (this.fail) throw new Error("rows written limit");
  }
}

/** アラームの偽物。入れてある時刻を `at`（なければ null）に、入れた順に `calls` に残す。`fail` にすると入れずに投げる。 */
export class FakeAlarm implements Alarm {
  at: number | null = null;
  readonly calls: number[] = [];
  fail = false;
  set = async (at: number): Promise<void> => {
    this.calls.push(at);
    if (this.fail) throw new Error("alarm unavailable");
    this.at = at;
  };
}

/**
 * つないだ端末1台の偽物。送られた文字を `sent` に、閉じた理由を `closed` に残す。
 * `broken` にすると、送るたびに投げる（切れかけの回線）。
 */
export class FakePeer implements Peer {
  who: Who | null = null;
  open = true;
  broken = false;
  readonly sent: string[] = [];
  closed: { code: number; reason: string } | null = null;
  remember = (who: Who): void => {
    this.who = who;
  };
  send = (text: string): void => {
    if (this.broken) throw new Error("socket broken");
    this.sent.push(text);
  };
  close = (code: number, reason: string): void => {
    this.open = false;
    this.closed = { code, reason };
  };
  /** 届いたメッセージ（JSON を読んだもの）。 */
  get received(): unknown[] {
    return this.sent.map((text) => JSON.parse(text));
  }
}

/** つないでいる端末の全部の偽物。全員に送ると、つないでいる端末（`peers`）の全部に届く。 */
export class FakeOutbox implements Outbox {
  readonly list: FakePeer[] = [];
  broadcast = (text: string): void => {
    for (const peer of this.list) peer.send(text);
  };
  peers = (): Iterable<Peer> => this.list;
  /** 端末を1台つなぐ。 */
  attach(peer = new FakePeer()): FakePeer {
    this.list.push(peer);
    return peer;
  }
}

/** ログに書いた1行。`origin` はその行を書かせたもの。 */
type LogLine = {
  origin: LogOrigin;
  level: keyof Log;
  message: string;
  fields?: Record<string, unknown>;
  error?: unknown;
};

/** ログの出口の偽物。書いた行を、書いた順に `lines` に残す（レベルで絞らない）。 */
export class FakeLog {
  readonly lines: LogLine[] = [];
  readonly log = (origin: LogOrigin): Log => {
    const write = (line: Omit<LogLine, "origin">) => {
      this.lines.push({ origin, ...line });
    };
    return {
      debug: (message, fields) => write({ level: "debug", message, fields }),
      info: (message, fields) => write({ level: "info", message, fields }),
      warn: (message, fields) => write({ level: "warn", message, fields }),
      error: (message, error, fields) => write({ level: "error", message, fields, error }),
    };
  };

  /** 見出しだけを、書いた順に。 */
  get messages(): string[] {
    return this.lines.map((line) => line.message);
  }
}

/**
 * 端末の時計とタイマーの偽物（atoms.ts の `atoms.clock`、tutorial-playback-atoms.ts の `device`。本番は Date.now か performance.now と、setInterval と setTimeout）。
 * `read` は `now` を返す。`repeat(ms, tick)` は `advance` で時間が `ms` 進むたびに `tick` を呼び、`wait(ms, run)` は一度だけ呼ぶ。返す関数で止める（clearInterval、clearTimeout）。
 */
export class FakeTicker {
  now: number;
  private repeating: { ms: number; next: number; tick: () => void; once: boolean }[] = [];
  constructor(start = START) {
    this.now = start;
  }

  readonly read = (): number => this.now;
  readonly repeat = (ms: number, tick: () => void): (() => void) => this.add(ms, tick, false);
  /** `ms` 待って一度だけ `run` を呼ぶ（本番の setTimeout と同じ形）。止める関数を返す。 */
  readonly wait = (ms: number, run: () => void): (() => void) => this.add(ms, run, true);

  private add(ms: number, tick: () => void, once: boolean): () => void {
    const entry = { ms, next: this.now + ms, tick, once };
    this.repeating.push(entry);
    return () => {
      this.repeating = this.repeating.filter((each) => each !== entry);
    };
  }

  /** 動いている（止めていない）くり返しと、まだ来ていない待ちの数。 */
  get running(): number {
    return this.repeating.length;
  }

  /** 時間を `ms` 進める。そのあいだに来た刻みを、来た時刻に時計を合わせて、来た順に呼ぶ。 */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const [due] = this.repeating.filter((each) => each.next <= end).toSorted((a, b) => a.next - b.next);
      if (!due) break;
      this.now = due.next;
      if (due.once) this.repeating = this.repeating.filter((each) => each !== due);
      due.next += due.ms;
      due.tick();
    }
    this.now = end;
  }
}

/**
 * トップのページの偽物（tutorial-atoms.ts の `homePage`。本物は dom.ts で、事前生成した HTML の入力欄と入力の的を読む）。
 * `field` は部屋番号の欄の文字、`focused` は <main> の中の部品に入力の的があるか。`showCode` は欄の文字を書き直す。
 */
export class FakeHomePage {
  field: string;
  focused: boolean;
  constructor({ field = "", focused = false }: { field?: string; focused?: boolean } = {}) {
    this.field = field;
    this.focused = focused;
  }
  readonly touched = (): { typed: string; focused: boolean } => ({ typed: this.field, focused: this.focused });
  readonly showCode = (code: string): void => {
    this.field = code;
  };
}

/**
 * 偽の git（scripts/check-requirements-note.ts の Git）。ref ごとに1つのファイルの中身を持つ（ない ref は投げる。中身が
 * undefined ならその ref にファイルがない）。`base...HEAD` の差は、base を共通の祖先とみなして中身を比べる。
 */
export class FakeGit {
  readonly refs: Map<string, string | undefined>;
  constructor(refs: Record<string, string | undefined>) {
    this.refs = new Map(Object.entries(refs));
  }
  private at(ref: string): string | undefined {
    if (!this.refs.has(ref)) throw new Error(`fatal: bad revision '${ref}'`);
    return this.refs.get(ref);
  }
  readonly run = (...args: string[]): string => {
    const [command = "", ...rest] = args;
    if (command === "diff") {
      const [base = "", head = ""] = (rest.find((arg) => arg.includes("...")) ?? "").split("...");
      return this.at(base) === this.at(head) ? "" : `${rest.at(-1) ?? ""}\n`;
    }
    if (command === "ls-tree") return this.at(rest[1] ?? "") === undefined ? "" : `${rest.at(-1) ?? ""}\n`;
    if (command === "show") {
      const text = this.at((rest[0] ?? "").split(":")[0] ?? "");
      if (text === undefined) throw new Error("fatal: path does not exist");
      return text;
    }
    throw new Error(`偽の git が知らないコマンド: ${command}`);
  };
}

/** 先にのぞくルームの偽物（tutorial-atoms.ts の roomPreloader）。のぞいた部屋番号を順に覚える。 */
export class FakePreloader {
  readonly codes: string[] = [];
  readonly preload = (code: string): void => {
    this.codes.push(code);
  };
}
