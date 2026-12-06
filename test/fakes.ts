/**
 * 外の境界の偽物。テストは本物のモジュールと本物のデータで書き、ここにある偽物だけを、本番がつながる外のもの
 * （時計、ID の出どころ、ログの出口、端末の保存先、Workers のバインディング、演出の描き手）の代わりに渡す。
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
import type { RoomCoreDeps } from "../src/server/room-core";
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
export function roomDeps(datasets: readonly Dataset[], start = START): { deps: RoomCoreDeps; clock: FakeClock } {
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

/**
 * `act` を流すあいだだけ、端末の保存先（globalThis.localStorage）を `storage` にする。終わったら（投げても）元に戻す。
 * Node には localStorage がないので、ふだんは置かれていない。
 */
export function withLocalStorage<T>(storage: Storage, act: () => T): T {
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  try {
    return act();
  } finally {
    if (real) Object.defineProperty(globalThis, "localStorage", real);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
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

/** 偽の描き手が受け取った指示。 */
type SceneCommand = "play" | "finish" | "destroy";

/**
 * 演出の描き手（PixiJS の canvas）の偽物。runEffect から届いた指示（再生、仕上げ、片付け）を届いた順に `commands` に残す。
 * 描き終わり（または context lost で描けなくなったこと）は `end()` で知らせる。`fails` に挙げた指示では、描けない端末のように投げる。
 */
export class FakeScene implements Scene {
  readonly info = { particles: 10, kept: 10, renderer: "fake" };
  readonly commands: SceneCommand[] = [];
  private done: (() => void) | undefined;
  private readonly fails: readonly SceneCommand[];
  constructor({ fails = [] }: { fails?: readonly SceneCommand[] } = {}) {
    this.fails = fails;
  }
  play(done: () => void): void {
    this.take("play");
    this.done = done;
  }
  finish(): void {
    this.take("finish");
  }
  destroy(): void {
    this.take("destroy");
  }
  /** 描き終わった（描けなくなった）と知らせる。 */
  end(): void {
    this.done?.();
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

/**
 * ブラウザの画面（document と window のイベント）の偽物。`hide`、`show` で画面を隠した、出した知らせ（visibilitychange）を、
 * `tap` で画面のタップ（pointerdown）を送る。`withPage` のあいだだけ、globalThis の document と addEventListener に置く。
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
    this.window.dispatchEvent(new Event("pointerdown"));
  }
}

/** `act` を流すあいだだけ、`page` を画面（globalThis の document、addEventListener、removeEventListener）にする。 */
export function withPage<T>(page: FakePage, act: () => T): T {
  const names = ["document", "addEventListener", "removeEventListener"] as const;
  const real = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const fake = {
    document: page.document,
    addEventListener: page.window.addEventListener.bind(page.window),
    removeEventListener: page.window.removeEventListener.bind(page.window),
  };
  for (const name of names) {
    Object.defineProperty(globalThis, name, { value: fake[name], configurable: true, writable: true });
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
