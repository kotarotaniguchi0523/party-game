/**
 * 効果音は音源のファイルを持たず、Web Audio でその場で作る（音源の入手先が未決のため）。
 * iPhone は最初のタップまで音が出ないので、参加ボタンや最初のタップで `unlockAudio` を呼ぶ。
 * 止まっている（鳴らせない）ときと、Web Audio のない端末では、どの音も鳴らさずに何もしない（投げない）。
 *
 * 音の作り方は `createSound` にまとめ、タイマーだけを外から渡す（Node のテストは偽の Web Audio と偽のタイマーで確かめる）。
 * 画面が使うのは、下で作った1組（`unlockAudio`、`playChip` など）。
 */

/** 鳴らした音を止める関数。鳴らしていなければ何もしない。 */
type Stop = () => void;

/** 音を作るのに外から使うもの。`after` は `ms` ミリ秒あとに `fire` を呼ぶタイマー（返す関数で取り消す）。 */
type SoundDeps = { after: (ms: number, fire: () => void) => () => void };

type Sound = {
  /** タップの中で呼ぶ。止まっていれば（suspended、iPhone の interrupted）鳴らせるように戻す。 */
  unlockAudio: () => void;
  /** チップを置く「カチッ」。前の音から間がなければ鳴らさない。 */
  playChip: (volume?: number) => void;
  /** コインの「チャリン」を2回、2回目は高く小さく。返す関数ですぐ消す（画面を離れたとき）。 */
  playCoin: () => Stop;
  /** コインが1枚、残高に着いた「チン」。高さを少しずつずらす。 */
  playClink: () => void;
  /** 最終結果のファンファーレ。優勝チームには高く上がって和音で終わる4音、ほかには静かな3音。返す関数ですぐ消す。 */
  playFanfare: (won: boolean) => Stop;
  /**
   * 「ジャラジャラ」。`perSecond` 枚の割合で、高さと大きさを少しずつずらしたコインを `seconds` 秒鳴らす。
   * 全部を先に組むと数百の音が生きたままになるので、少し先の分だけを組み足していく。
   * 返す関数で途中で止める（演出の早送り）。まだ組んでいない分は鳴らさない。
   */
  playJingle: (seconds: number, perSecond: number) => Stop;
};

/** 鳴らせなかった音の止め方。 */
const SILENT: Stop = () => {
  // 鳴らしていないので、止めるものがない
};

/** チップの音を続けて鳴らすときの、間の下限（秒）。大きな額で何枚も続けて着いても、音が団子にならない。 */
const CHIP_GAP = 0.045;
/** ジャラジャラを先に組んでおく長さ（秒）と、組み足す間隔（ミリ秒）。 */
const LOOKAHEAD = 0.2;
const SCHEDULE_MS = 100;
/** 止めたときに音を消す長さ（秒）。ジャラジャラの早送りはゆっくり、画面を離れたときの1回の音はすぐ消す。 */
const FADE = 0.15;
const CUT = 0.02;

function envelope(context: AudioContext, destination: AudioNode, at: number, peak: number, decay: number) {
  const gain = new GainNode(context, { gain: 0 });
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  gain.connect(destination);
  return gain;
}

/** コイン1枚の「チャリン」。金属らしく、倍音を整数倍からずらして重ねる。 */
function coin(context: AudioContext, destination: AudioNode, at: number, pitch: number, volume: number) {
  for (const [ratio, level, decay] of [
    [1, 0.5, 0.35],
    [2.76, 0.3, 0.22],
    [5.4, 0.18, 0.12],
  ] as const) {
    const tone = new OscillatorNode(context, { type: "sine", frequency: 2100 * pitch * ratio });
    tone.connect(envelope(context, destination, at, level * volume, decay));
    tone.start(at);
    tone.stop(at + decay + 0.02);
  }
}

/** 音の出口。全体の音量（master）を通して鳴らす。 */
type Output = { context: AudioContext; master: GainNode };

/** 音の出口を作る。重ねて鳴らしても割れないよう、全体の音量に上限を付けてからコンプレッサーを通す。 */
function openOutput(): Output {
  const context = new AudioContext();
  const limiter = new DynamicsCompressorNode(context, { threshold: -14, knee: 6, ratio: 12 });
  const master = new GainNode(context, { gain: 0.5 });
  master.connect(limiter).connect(context.destination);
  return { context, master };
}

/** チップの「カチッ」に使う、0.1 秒の白い雑音。 */
function whiteNoise(context: AudioContext): AudioBuffer {
  const buffer = new AudioBuffer({ length: context.sampleRate / 10, sampleRate: context.sampleRate });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** 効果音の1組。AudioContext は最初に要るときに1つだけ作り、組の中で使い回す。 */
export function createSound({ after }: SoundDeps): Sound {
  let shared: Output | undefined;
  let noise: AudioBuffer | undefined;
  let lastChip = Number.NEGATIVE_INFINITY;

  /** 音の出口。Web Audio のない端末では null。 */
  const output = () => ("AudioContext" in globalThis ? (shared ??= openOutput()) : null);

  /** 鳴らせるとき（Web Audio があり、止まっていない）だけ、音の出口で `sound` を鳴らす。鳴らせなければ undefined。 */
  const play = <T>(sound: (out: Output) => T): T | undefined => {
    const out = output();
    return out?.context.state === "running" ? sound(out) : undefined;
  };

  /** 1回の音をまとめる音量（GainNode の既定の 1 のまま）。返す関数で、`seconds` 秒で音を消して、少しあとに外す。 */
  const bus = (context: AudioContext, master: GainNode, seconds: number) => {
    const gain = new GainNode(context);
    gain.connect(master);
    const stop = () => {
      const now = context.currentTime;
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + seconds);
      after(300, () => gain.disconnect());
    };
    return { gain, stop };
  };

  const noiseBuffer = (context: AudioContext) => (noise ??= whiteNoise(context));

  return {
    unlockAudio: () => {
      const context = output()?.context;
      if (context && context.state !== "running") void context.resume();
    },

    playChip: (volume = 1) => {
      play(({ context, master }) => {
        const at = context.currentTime;
        if (at - lastChip < CHIP_GAP) return;
        lastChip = at;
        const click = new AudioBufferSourceNode(context, { buffer: noiseBuffer(context) });
        const band = new BiquadFilterNode(context, { type: "bandpass", frequency: 2600, Q: 1.2 });
        click.connect(band).connect(envelope(context, master, at, 0.9 * volume, 0.05));
        click.start(at, 0, 0.06);
        const knock = new OscillatorNode(context, { type: "triangle", frequency: 900 });
        knock.frequency.exponentialRampToValueAtTime(300, at + 0.04);
        knock.connect(envelope(context, master, at, 0.5 * volume, 0.05));
        knock.start(at);
        knock.stop(at + 0.06);
      });
    },

    playCoin: () =>
      play(({ context, master }) => {
        const { gain, stop } = bus(context, master, CUT);
        coin(context, gain, context.currentTime, 1, 1);
        coin(context, gain, context.currentTime + 0.07, 1.19, 0.7);
        return stop;
      }) ?? SILENT,

    playClink: () => {
      play(({ context, master }) => coin(context, master, context.currentTime, 1.25 + Math.random() * 0.2, 0.3));
    },

    playFanfare: (won) =>
      play(({ context, master }) => {
        const { gain, stop } = bus(context, master, CUT);
        const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [392, 493.88, 587.33];
        const start = context.currentTime + 0.05;
        for (const [i, frequency] of notes.entries()) {
          const last = i === notes.length - 1;
          const at = start + i * 0.14;
          const decay = last ? 1.4 : 0.3;
          // 優勝チームの最後の音は和音にし、重ねた分だけ1音を小さくする
          const chord = last && won;
          for (const ratio of chord ? [1, 1.25, 1.5] : [1]) {
            const tone = new OscillatorNode(context, { type: "triangle", frequency: frequency * ratio });
            tone.connect(envelope(context, gain, at, (won ? 0.35 : 0.2) / (chord ? 2 : 1), decay));
            tone.start(at);
            tone.stop(at + decay + 0.02);
          }
        }
        return stop;
      }) ?? SILENT,

    playJingle: (seconds, perSecond) =>
      play(({ context, master }) => {
        const { gain, stop } = bus(context, master, FADE);
        const start = context.currentTime;
        // 終わりに向けてまばらにする
        const times = Array.from(
          { length: Math.round(seconds * perSecond) },
          () => start + seconds * (1 - Math.sqrt(Math.random())),
        ).toSorted((a, b) => a - b);
        let next = 0;
        let cancel: (() => void) | undefined;
        const schedule = () => {
          const until = context.currentTime + LOOKAHEAD;
          for (; next < times.length && times[next]! < until; next++) {
            coin(context, gain, times[next]!, 0.85 + Math.random() * 0.35, 0.15 + Math.random() * 0.35);
          }
          // 鳴らし終えるまで、少しずつ組み足す
          if (next < times.length) cancel = after(SCHEDULE_MS, schedule);
        };
        schedule();
        return () => {
          cancel?.();
          stop();
        };
      }) ?? SILENT,
  };
}

export const { unlockAudio, playChip, playCoin, playClink, playFanfare, playJingle } = createSound({
  after: (ms, fire) => {
    const timer = setTimeout(fire, ms);
    return () => clearTimeout(timer);
  },
});
