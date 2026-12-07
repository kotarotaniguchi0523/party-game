/**
 * 効果音（src/client/effects/sound.ts の createSound）。端末の Web Audio の代わりに FakeAudio を、タイマーの代わりに
 * FakeTimers を渡し、組まれた音（どの高さと形の音を、いつからいつまで、どんな音量の変化で、どこを通して鳴らすか）を確かめる。
 * 本当に聞こえる音（音色や大きさの釣り合い）は耳で確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { createSound } from "../src/client/effects/sound";
import {
  FakeAudio,
  FakeAudioBufferSourceNode,
  FakeBiquadFilterNode,
  FakeDynamicsCompressorNode,
  FakeGainNode,
  FakeOscillatorNode,
  FakeTimers,
  withAudio,
} from "./fakes";
import type { FakeAudioNode, ParamChange } from "./fakes";
import { asIs, expectFills } from "./fixtures";

/** コイン1枚の倍音（基音に対する高さ、音量、消えるまでの秒）。 */
const PARTIALS = [
  [1, 0.5, 0.35],
  [2.76, 0.3, 0.22],
  [5.4, 0.18, 0.12],
] as const;

/** 時刻 `at` に 0 から始め、3ms で `peak` まで上げ、`at + decay` までに消す音量の変化。 */
const envelope = (at: number, peak: number, decay: number): ParamChange[] => [
  { kind: "set", value: 0, at },
  { kind: "linear", value: peak, at: at + 0.003 },
  { kind: "exponential", value: 0.0001, at: at + decay },
];

/** 出口までの道（音を出すノードの次から、出口まで）。 */
function routeOf(node: FakeAudioNode): FakeAudioNode[] {
  const route: FakeAudioNode[] = [];
  let [next] = node.outputs;
  while (next) {
    route.push(next);
    [next] = next.outputs;
  }
  return route;
}

/** 鳴らした音（発振）。音量の変化は、次につないだ音量（包絡）のもの。`through` はそのあと出口までに通るノードの種類。 */
function tones(audio: FakeAudio) {
  return (audio.contexts[0]?.nodes ?? [])
    .filter((node) => node instanceof FakeOscillatorNode)
    .map((tone) => {
      const [gain, ...through] = routeOf(tone);
      return {
        wave: tone.type,
        frequency: tone.frequency.value,
        glide: tone.frequency.changes,
        start: tone.startAt,
        stop: tone.stopAt,
        volume: gain instanceof FakeGainNode ? gain.gain.changes : [],
        through: through.map((node) => node.kind),
      };
    });
}

/** 包絡のあと、まとめの音量（止めるときに消す）を通って出口へ出る。 */
const VIA_BUS = ["gain", "gain", "compressor", "destination"];

/** コイン1枚の音（3つの倍音）。`through` は包絡のあと出口までに通るノードの種類。 */
const coinTones = (at: number, pitch: number, volume: number, through = ["gain", "compressor", "destination"]) =>
  PARTIALS.map(([ratio, level, decay]) => ({
    wave: "sine",
    frequency: 2100 * pitch * ratio,
    glide: [],
    start: at,
    stop: at + decay + 0.02,
    volume: envelope(at, level * volume, decay),
    through,
  }));

/** 鳴らした雑音（チップの「カチッ」）。 */
function clicks(audio: FakeAudio) {
  return (audio.contexts[0]?.nodes ?? [])
    .filter((node) => node instanceof FakeAudioBufferSourceNode)
    .map((click) => ({ click, route: routeOf(click) }));
}

/** 効果音の1組と、その Web Audio とタイマー。Web Audio は `state` で始まる。 */
function setup(state: AudioContextState = "running") {
  const audio = new FakeAudio({ state });
  const timers = new FakeTimers();
  return { audio, timers, sound: createSound({ after: timers.after }) };
}

/** 済んだ Promise の続きを流し切る。 */
const flush = async () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe("効果音（createSound）", () => {
  describe("最初のタップと、鳴らせない端末", () => {
    it.for(["suspended", "interrupted"] as const)(
      "%s: タップの前は何も鳴らさず、タップで unlockAudio を呼ぶと鳴るようになる",
      async (state) => {
        // Arrange
        const { audio, sound } = setup(state);

        // Act
        await withAudio(audio, async () => {
          audio.time = 1;
          sound.playCoin();
          sound.playFanfare(true);
          sound.playChip();
          sound.playClink();
          sound.unlockAudio();
          await flush();
          audio.time = 2;
          sound.playCoin();
        });

        // Assert
        expect(audio.contexts).toHaveLength(1);
        expect(clicks(audio)).toEqual([]);
        expect(tones(audio)).toEqual([...coinTones(2, 1, 1, VIA_BUS), ...coinTones(2.07, 1.19, 0.7, VIA_BUS)]);
      },
    );

    it("タップの前のチャリンとファンファーレは鳴らさず、返した関数で止めても何も起きない", async () => {
      // Arrange
      const { audio, timers, sound } = setup("suspended");

      // Act
      await withAudio(audio, () => {
        sound.playCoin()();
        sound.playFanfare(false)();
        timers.advance(1000);
      });

      // Assert
      expect(audio.contexts.flatMap((context) => context.nodes).filter((node) => node.kind === "gain")).toHaveLength(1);
      expect(tones(audio)).toEqual([]);
      expect(timers.pending).toBe(0);
    });

    it("タップの前のジャラジャラは鳴らさず、組み足すタイマーも置かず、返した関数で止めても何も起きない", async () => {
      // Arrange
      const { audio, timers, sound } = setup("suspended");

      // Act
      await withAudio(audio, () => {
        const stop = sound.playJingle(2, 30);
        timers.advance(1000);
        stop();
        timers.advance(1000);
      });

      // Assert
      expect(tones(audio)).toEqual([]);
      expect(timers.pending).toBe(0);
    });

    it("鳴っている端末でタップしても、そのまま鳴らす", async () => {
      // Arrange
      const { audio, sound } = setup("running");

      // Act
      await withAudio(audio, async () => {
        sound.unlockAudio();
        await flush();
        sound.playCoin();
      });

      // Assert
      expect(audio.contexts.map((context) => context.state)).toEqual(["running"]);
      expect(tones(audio)).toHaveLength(6);
    });

    it("Web Audio のない端末では、どの音も投げずに何もしない", async () => {
      // Arrange
      const { timers, sound } = setup();

      // Act
      const act = withAudio(null, () => {
        sound.unlockAudio();
        sound.playChip();
        sound.playCoin()();
        sound.playClink();
        sound.playFanfare(true)();
        sound.playJingle(2, 30)();
        timers.advance(1000);
      });

      // Assert
      await expect(act).resolves.toBeUndefined();
      expect(timers.pending).toBe(0);
    });

    it("AudioContext は最初に要るときに1つだけ作り、どの音もそれで鳴らす", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        sound.unlockAudio();
        sound.playCoin();
        sound.playChip();
        sound.playFanfare(false);
      });

      // Assert
      expect(audio.contexts).toHaveLength(1);
      expect(tones(audio)).toHaveLength(6 + 1 + 3);
    });
  });

  describe("全体の音量", () => {
    it("どの音も、音量 0.5 の全体の音量と、コンプレッサー（-14dB から、knee 6、ratio 12）を通って出口へ出る", async () => {
      // Arrange
      const { audio, timers, sound } = setup();

      // Act
      await withAudio(audio, () => {
        sound.playChip();
        sound.playCoin();
        sound.playClink();
        sound.playFanfare(true);
        sound.playJingle(1, 20);
        timers.advance(1000);
      });

      // Assert
      const [context] = audio.contexts;
      const sources = context!.nodes.filter(
        (node) => node instanceof FakeOscillatorNode || node instanceof FakeAudioBufferSourceNode,
      );
      const tails = sources.map((source) => routeOf(source).slice(-3));
      const [master, limiter, out] = tails[0]!;

      expect(tails.every((tail) => tail[0] === master && tail[1] === limiter && tail[2] === out)).toBe(true);
      expect(out).toBe(context!.destination);
      expect(master instanceof FakeGainNode && master.gain.value).toBe(0.5);
      expect(limiter instanceof FakeDynamicsCompressorNode && limiter.threshold.value).toBe(-14);
      expect(limiter instanceof FakeDynamicsCompressorNode && limiter.knee.value).toBe(6);
      expect(limiter instanceof FakeDynamicsCompressorNode && limiter.ratio.value).toBe(12);
    });
  });

  describe("チップ（playChip）", () => {
    it("「カチッ」は、2600Hz のあたりだけ通した雑音 0.06 秒と、900Hz から 300Hz へ下がる三角波で、大きさは volume 倍", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        audio.time = 3;
        sound.playChip(0.5);
      });

      // Assert
      const [{ click, route }] = clicks(audio) as [ReturnType<typeof clicks>[number]];
      const [band, gain, ...through] = route;

      expect(click.played).toEqual({ at: 3, offset: 0, duration: 0.06 });
      expect(band instanceof FakeBiquadFilterNode && [band.type, band.frequency.value, band.Q.value]).toEqual([
        "bandpass",
        2600,
        1.2,
      ]);
      expect(gain instanceof FakeGainNode && gain.gain.changes).toEqual(envelope(3, 0.9 * 0.5, 0.05));
      expect(through.map((node) => node.kind)).toEqual(["gain", "compressor", "destination"]);
      expect(tones(audio)).toEqual([
        {
          wave: "triangle",
          frequency: 900,
          glide: [{ kind: "exponential", value: 300, at: 3 + 0.04 }],
          start: 3,
          stop: 3 + 0.06,
          volume: envelope(3, 0.5 * 0.5, 0.05),
          through: ["gain", "compressor", "destination"],
        },
      ]);
    });

    it("volume を渡さなければ、大きさは 1 倍", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        sound.playChip();
      });

      // Assert
      const [{ route }] = clicks(audio) as [ReturnType<typeof clicks>[number]];

      expect(route[1] instanceof FakeGainNode && route[1].gain.changes).toEqual(envelope(0, 0.9, 0.05));
      expect(tones(audio).map((tone) => tone.volume)).toEqual([envelope(0, 0.5, 0.05)]);
    });

    it("雑音は 0.1 秒ぶんの、-1 から 1 まで散らばった値", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        sound.playChip();
      });

      // Assert
      const [{ click }] = clicks(audio) as [ReturnType<typeof clicks>[number]];
      const samples = [...click.buffer!.getChannelData(0)];

      expect(click.buffer).toHaveLength(48_000 / 10);
      expect(click.buffer!.sampleRate).toBe(48_000);

      expectFills(samples, -1, 1, 0.01);
    });

    it("前の音から 0.045 秒たっていなければ鳴らさない（鳴らさなかった音からは数えない）", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        for (const time of [0, 0.03, 0.045, 0.08, 0.1]) {
          audio.time = time;
          sound.playChip();
        }
      });

      // Assert
      expect(tones(audio).map((tone) => tone.start)).toEqual([0, 0.045, 0.1]);
      expect(clicks(audio).map(({ click }) => click.played?.at)).toEqual([0, 0.045, 0.1]);
    });
  });

  describe("コイン（playCoin、playClink）", () => {
    it("「チャリン」は、2100Hz の正弦波に 2.76 倍と 5.4 倍の倍音を重ねたコインを、0.07 秒あとに 1.19 倍の高さと 0.7 倍の大きさでもう1枚", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        audio.time = 5;
        sound.playCoin();
      });

      // Assert
      expect(tones(audio)).toEqual([...coinTones(5, 1, 1, VIA_BUS), ...coinTones(5 + 0.07, 1.19, 0.7, VIA_BUS)]);
    });

    it("「チン」は、大きさ 0.3 倍のコイン1枚で、高さを 1.25〜1.45 倍に散らす", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        audio.time = 4;
        for (let i = 0; i < 200; i += 1) sound.playClink();
      });

      // Assert
      const heard = tones(audio);
      const pitches = heard.filter((_, i) => i % 3 === 0).map((tone) => tone.frequency / 2100);
      const expected = pitches.flatMap((pitch) =>
        coinTones(4, pitch, 0.3).map((tone) => ({ ...tone, frequency: expect.closeTo(tone.frequency, 6) })),
      );

      expect(heard).toHaveLength(200 * 3);
      expect(heard).toEqual(expected);

      expectFills(pitches, 1.25, 1.45, 0.01);
    });
  });

  describe("ジャラジャラ（playJingle）", () => {
    /** 時計を 0.1 秒（タイマーを 100ms）ずつ `seconds` 秒すすめ、すすめるたびに `each` を呼ぶ。 */
    const pass = (audio: FakeAudio, timers: FakeTimers, seconds: number, each: () => void = asIs) => {
      for (let i = 0; i < Math.round(seconds * 10); i += 1) {
        audio.time = Math.round(audio.time * 10 + 1) / 10;
        timers.advance(100);
        each();
      }
    };
    /** 最初に鳴らした音の、まとめの音量（bus）。 */
    const busOf = (audio: FakeAudio) => {
      const first = audio.contexts[0]!.nodes.find((node) => node instanceof FakeOscillatorNode)!;
      return routeOf(first)[1]!;
    };
    /** コインの基音（3つの倍音の最初）。 */
    const fundamentals = (audio: FakeAudio) => tones(audio).filter((_, i) => i % 3 === 0);

    it("seconds 秒のあいだに seconds × perSecond 枚のコインを、終わりに向けてまばらに、高さと大きさを散らして鳴らす", async () => {
      // Arrange
      const { audio, timers, sound } = setup();

      // Act
      await withAudio(audio, () => {
        audio.time = 1;
        sound.playJingle(2, 100);
        pass(audio, timers, 3);
      });

      // Assert
      const heard = tones(audio);
      const coins = fundamentals(audio);
      const starts = coins.map((tone) => tone.start!);
      const pitch = coins.map((tone) => tone.frequency / 2100);
      const volume = coins.map((tone) => tone.volume[1]!.value / 0.5);
      const expected = coins.flatMap((tone, i) =>
        coinTones(starts[i]!, pitch[i]!, volume[i]!, VIA_BUS).map((each) => ({
          ...each,
          frequency: expect.closeTo(each.frequency, 6),
          volume: each.volume.map((change) => ({ ...change, value: expect.closeTo(change.value, 9) })),
        })),
      );

      expect(heard).toEqual(expected);
      expect(coins).toHaveLength(200);
      expect(Math.min(...starts)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...starts)).toBeLessThanOrEqual(3);
      expect(starts.filter((at) => at < 2).length).toBeGreaterThan(2 * starts.filter((at) => at >= 2).length);

      expectFills(pitch, 0.85, 1.2, 0.02);
      expectFills(volume, 0.15, 0.5, 0.02);
    });

    it("鳴らすのは 0.2 秒先までのコインだけで、100ms ごとに組み足し、鳴らし終えたらタイマーを止める", async () => {
      // Arrange
      const { audio, timers, sound } = setup();
      const steps: { time: number; scheduled: number; pending: number }[] = [];
      const look = () => {
        steps.push({ time: audio.time, scheduled: fundamentals(audio).length, pending: timers.pending });
      };

      // Act
      await withAudio(audio, () => {
        sound.playJingle(1, 60);
        look();
        pass(audio, timers, 1.5, look);
      });

      // Assert
      const starts = fundamentals(audio).map((tone) => tone.start!);
      const due = steps.map(({ time }) => starts.filter((at) => at < time + 0.2).length);
      const done = steps.findIndex(({ scheduled }) => scheduled === 60);

      expect(starts).toHaveLength(60);
      expect(steps.map(({ scheduled }) => scheduled)).toEqual(due);
      expect(steps.slice(0, done).every(({ pending }) => pending === 1)).toBe(true);
      expect(steps.slice(done).every(({ pending }) => pending === 0)).toBe(true);
    });

    it("返した関数で止めると、まだ組んでいないコインは鳴らさず、0.15 秒で音を消して、0.3 秒あとに外す", async () => {
      // Arrange
      const { audio, timers, sound } = setup();
      const seen = { before: 0, connected: false };

      // Act
      await withAudio(audio, () => {
        const stop = sound.playJingle(2, 100);
        pass(audio, timers, 0.5);
        seen.before = fundamentals(audio).length;
        stop();
        timers.advance(299);
        seen.connected = busOf(audio).outputs.length > 0;
        timers.advance(1);
        pass(audio, timers, 2);
      });

      // Assert
      const bus = busOf(audio);

      expect(fundamentals(audio)).toHaveLength(seen.before);
      expect(seen.before).toBeLessThan(200);
      expect(bus instanceof FakeGainNode && bus.gain.changes).toEqual([
        { kind: "set", value: 1, at: 0.5 },
        { kind: "linear", value: 0, at: 0.5 + 0.15 },
      ]);
      expect(bus.outputs).toEqual([]);
      expect(seen.connected).toBe(true);
      expect(timers.pending).toBe(0);
    });
  });

  describe("ファンファーレ（playFanfare）", () => {
    it("優勝チームには、0.05 秒あとから 0.14 秒おきに上がる三角波の4音で、最後は和音にして 1.4 秒のばす", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        audio.time = 10;
        sound.playFanfare(true);
      });

      // Assert
      const start = 10 + 0.05;
      const note = (frequency: number, at: number, peak: number, decay: number) => ({
        wave: "triangle",
        frequency,
        glide: [],
        start: at,
        stop: at + decay + 0.02,
        volume: envelope(at, peak, decay),
        through: VIA_BUS,
      });

      expect(tones(audio)).toEqual([
        note(523.25, start, 0.35, 0.3),
        note(659.25, start + 0.14, 0.35, 0.3),
        note(783.99, start + 2 * 0.14, 0.35, 0.3),
        note(1046.5, start + 3 * 0.14, 0.35 / 2, 1.4),
        note(1046.5 * 1.25, start + 3 * 0.14, 0.35 / 2, 1.4),
        note(1046.5 * 1.5, start + 3 * 0.14, 0.35 / 2, 1.4),
      ]);
    });

    it("ほかのチームには、静かな三角波の3音で、最後の音だけ 1.4 秒のばす", async () => {
      // Arrange
      const { audio, sound } = setup();

      // Act
      await withAudio(audio, () => {
        audio.time = 10;
        sound.playFanfare(false);
      });

      // Assert
      const start = 10 + 0.05;
      const note = (frequency: number, at: number, decay: number) => ({
        wave: "triangle",
        frequency,
        glide: [],
        start: at,
        stop: at + decay + 0.02,
        volume: envelope(at, 0.2, decay),
        through: VIA_BUS,
      });

      expect(tones(audio)).toEqual([
        note(392, start, 0.3),
        note(493.88, start + 0.14, 0.3),
        note(587.33, start + 2 * 0.14, 1.4),
      ]);
    });
  });

  describe("1回の音を止める（playCoin、playFanfare の返す関数）", () => {
    /** 最初に鳴らした音の、まとめの音量。 */
    const busOf = (audio: FakeAudio) => {
      const first = audio.contexts[0]!.nodes.find((node) => node instanceof FakeOscillatorNode)!;
      return routeOf(first)[1]!;
    };

    it.for([
      { name: "チャリン", play: (sound: ReturnType<typeof createSound>) => sound.playCoin() },
      { name: "優勝のファンファーレ", play: (sound: ReturnType<typeof createSound>) => sound.playFanfare(true) },
      {
        name: "ほかのチームのファンファーレ",
        play: (sound: ReturnType<typeof createSound>) => sound.playFanfare(false),
      },
    ])("$name: 止めると 0.02 秒で音を消し、0.3 秒あとに外す", async ({ play }) => {
      // Arrange
      const { audio, timers, sound } = setup();
      const seen = { connected: false };

      // Act
      await withAudio(audio, () => {
        audio.time = 3;
        const stop = play(sound);
        audio.time = 3.5;
        stop();
        timers.advance(299);
        seen.connected = busOf(audio).outputs.length > 0;
        timers.advance(1);
      });

      // Assert
      const bus = busOf(audio);

      expect(bus instanceof FakeGainNode && bus.gain.changes).toEqual([
        { kind: "set", value: 1, at: 3.5 },
        { kind: "linear", value: 0, at: 3.5 + 0.02 },
      ]);
      expect(seen.connected).toBe(true);
      expect(bus.outputs).toEqual([]);
      expect(timers.pending).toBe(0);
    });

    it("止めなければ、まとめの音量は 1 のまま出口へつないでおく", async () => {
      // Arrange
      const { audio, timers, sound } = setup();

      // Act
      await withAudio(audio, () => {
        sound.playCoin();
        timers.advance(5000);
      });

      // Assert
      const bus = busOf(audio);

      expect(bus instanceof FakeGainNode && [bus.gain.value, bus.gain.changes]).toEqual([1, []]);
      expect(bus.outputs).toHaveLength(1);
    });
  });
});
