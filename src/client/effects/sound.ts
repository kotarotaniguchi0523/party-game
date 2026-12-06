/**
 * 効果音は音源のファイルを持たず、Web Audio でその場で作る（音源の入手先が未決のため）。
 * iPhone は最初のタップまで音が出ないので、参加ボタンや最初のタップで `unlockAudio` を呼ぶ。
 */
let sharedContext: AudioContext | null = null;
let sharedMaster: GainNode | null = null;
let noise: AudioBuffer | null = null;

function output() {
  if (!sharedContext || !sharedMaster) {
    sharedContext = new AudioContext();
    // 重ねて鳴らしても割れないよう、全体の音量に上限を付けてからコンプレッサーを通す
    const limiter = new DynamicsCompressorNode(sharedContext, { threshold: -14, knee: 6, ratio: 12 });
    sharedMaster = new GainNode(sharedContext, { gain: 0.5 });
    sharedMaster.connect(limiter).connect(sharedContext.destination);
  }
  return { context: sharedContext, master: sharedMaster };
}

/** タップの中で呼ぶ。止まっていれば（suspended、iPhone の interrupted）鳴らせるように戻す。 */
export function unlockAudio(): void {
  const { context } = output();
  if (context.state !== "running") void context.resume();
}

function noiseBuffer(context: AudioContext) {
  if (!noise) {
    noise = new AudioBuffer({ length: context.sampleRate / 10, sampleRate: context.sampleRate });
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noise;
}

function envelope(context: AudioContext, destination: AudioNode, at: number, peak: number, decay: number) {
  const gain = new GainNode(context, { gain: 0 });
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  gain.connect(destination);
  return gain;
}

/** チップの音を続けて鳴らすときの、間の下限（秒）。大きな額で何枚も続けて着いても、音が団子にならない。 */
const CHIP_GAP = 0.045;
let lastChip = -Infinity;

/** チップを置く「カチッ」。前の音から間がなければ鳴らさない。 */
export function playChip(volume = 1): void {
  const { context, master } = output();
  if (context.state !== "running") return;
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

export function playCoin(): void {
  const { context, master } = output();
  if (context.state !== "running") return;
  coin(context, master, context.currentTime, 1, 1);
  coin(context, master, context.currentTime + 0.07, 1.19, 0.7);
}

/** コインが1枚、残高に着いた「チン」。高さを少しずつずらす。 */
export function playClink(): void {
  const { context, master } = output();
  if (context.state !== "running") return;
  coin(context, master, context.currentTime, 1.25 + Math.random() * 0.2, 0.3);
}

/** 最終結果のファンファーレ。優勝チームには高く上がって和音で終わる4音、ほかには静かな3音。 */
export function playFanfare(won: boolean): void {
  const { context, master } = output();
  if (context.state !== "running") return;
  const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [392, 493.88, 587.33];
  const start = context.currentTime + 0.05;
  for (const [i, frequency] of notes.entries()) {
    const last = i === notes.length - 1;
    const at = start + i * 0.14;
    const decay = last ? 1.4 : 0.3;
    for (const ratio of last && won ? [1, 1.25, 1.5] : [1]) {
      const tone = new OscillatorNode(context, { type: "triangle", frequency: frequency * ratio });
      tone.connect(envelope(context, master, at, (won ? 0.35 : 0.2) / (last && won ? 2 : 1), decay));
      tone.start(at);
      tone.stop(at + decay + 0.02);
    }
  }
}

/** ジャラジャラを先に組んでおく長さ（秒）と、組み足す間隔（ミリ秒）。 */
const LOOKAHEAD = 0.2;
const SCHEDULE_MS = 100;

/**
 * 「ジャラジャラ」。`perSecond` 枚の割合で、高さと大きさを少しずつずらしたコインを `seconds` 秒鳴らす。
 * 全部を先に組むと数百の音が生きたままになるので、少し先の分だけを組み足していく。
 * 返す関数で途中で止める（演出の早送り）。まだ組んでいない分は鳴らさない。
 */
export function playJingle(seconds: number, perSecond: number): () => void {
  const { context, master } = output();
  if (context.state !== "running") {
    return () => {
      // 鳴らしていないので、止めるものがない
    };
  }
  const bus = new GainNode(context, { gain: 1 });
  bus.connect(master);
  const start = context.currentTime;
  // 終わりに向けてまばらにする
  const times = Array.from(
    { length: Math.round(seconds * perSecond) },
    () => start + seconds * (1 - Math.sqrt(Math.random())),
  );
  times.sort((a, b) => a - b);
  let next = 0;
  const schedule = () => {
    const until = context.currentTime + LOOKAHEAD;
    for (; next < times.length && times[next]! < until; next++) {
      coin(context, bus, times[next]!, 0.85 + Math.random() * 0.35, 0.15 + Math.random() * 0.35);
    }
    // 鳴らし終えたら、自分を呼ぶタイマーを止める（呼ばれるのは下で timer を決めたあと）
    // oxlint-disable-next-line eslint/no-use-before-define
    if (next === times.length) clearInterval(timer);
  };
  const timer = setInterval(schedule, SCHEDULE_MS);
  schedule();
  return () => {
    clearInterval(timer);
    const now = context.currentTime;
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + 0.15);
    setTimeout(() => bus.disconnect(), 300);
  };
}
