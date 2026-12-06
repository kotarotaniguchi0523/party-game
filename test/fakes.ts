/**
 * 外の境界の偽物。テストは本物のモジュールと本物のデータで書き、ここにある偽物だけを、本番がつながる外のもの
 * （時計、ID の出どころ、ログの出口、端末の保存先、Workers のバインディング、演出の描き手）の代わりに渡す。
 * どれも本番のコードが頼っている形（型）をそのまま満たし、渡されたものを覚えておくか、決めたとおりに答えるだけ。
 * ルールや計算は持たない。端末とルームのあいだの WebSocket の偽物は、本物の store と RoomCore をつなぐので test/fixtures.ts にある。
 *
 * 本物のコード（RoomCore など）は型しか読み込まない（オラクルは本物を駆動の中で読み込むため）。
 */
import type { Scene } from "../src/client/effects/runner";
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
