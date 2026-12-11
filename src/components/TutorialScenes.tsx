import { useEffect, useRef } from "react";
import type { CSSProperties, JSX, ReactNode } from "react";
import { playChip, playFanfare, playJingle } from "../client/effects/sound";
import type { TutorialScene } from "../client/tutorial";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import type { Word } from "../shared/dataset";
import { payout } from "../shared/payout";
import { CHIPS, DEFAULT_SETTINGS, TITLE_LATER } from "../shared/rules";
import { Sparkles } from "./Dressing";
import { heatOf } from "./heat";
import { formatCoins, formatDelta, teamStyle } from "./team";

/**
 * 遊び方のアニメの、コマごとの作り物の画面。本物の画面（ロビー、盤面、チップの帯、上の帯、結果、最終結果）と同じ
 * styles の部品を、押せない絵として並べる。動きはすべて tutorial.css の CSS で、`--at`（コマの始まりからの秒）に起きる。
 * 動きを外した姿（動きを減らす設定）が、そのコマの終わりの形になるように書く。
 */

/** 音を鳴らす合図。作り物の動きが、その時刻に来たときに呼ぶ。 */
type Cue = "chip" | "coin" | "fanfare";

/** 合図ごとの音。返す関数で止める（コマを移ったときと、閉じたとき）。 */
const SOUNDS: Record<Cue, () => () => void> = {
  chip: () => {
    playChip();
    return () => {
      // 短い音なので止めない
    };
  },
  coin: () => playJingle(1.8, 18),
  fanfare: () => playFanfare(true),
};

/** 盤面に並べるワード。デモの盤面（src/shared/demo.ts）から、当たり3つ（自転車は ×10）と外れ1つ（冷蔵庫は ×20）。 */
const WORDS = (["d1", "d8", "d6", "d7"] as const).map((id) => DEMO_DATASET.words.find((word) => word.id === id)!);
const [KIMI, FRIDGE, PROMISE, BIKE] = WORDS as [Word, Word, Word, Word];
const ARTIST = DEMO_DATASET.artist.name;
const SONG_TITLE = DEMO_SONG.title;
const CODE = "4821";

/** 設定は、ルームを作るときの既定（初期コイン、曲数、制限時間）。 */
const { initialCoins: START, songCount: SONGS, betSeconds: LIMIT } = DEFAULT_SETTINGS;
/** 自チーム（チーム1）が約束（当たり）と冷蔵庫（外れ）に置くチップ。 */
const HIT_CHIP = 100;
const MISS_CHIP = 50;
/** 賭けたあとの残高と、当たりの戻り、開示のあとの残高。 */
const STAKED = START - HIT_CHIP - MISS_CHIP;
const PAID = payout(HIT_CHIP, PROMISE.odds);
const SETTLED = STAKED + PAID;
/** チーム2の残高（動かない）。自チームの賭けたあとの残高より少なくし、札の順位（コインの多い順）が開示の前もあとも合う。 */
const RIVAL = 800;

/** 1曲目の上の帯の、ラウンドの表示。 */
const FIRST_ROUND = `ラウンド 1/${SONGS}`;

const at = (seconds: number) => ({ "--at": `${seconds}s` }) as CSSProperties;

/** 指でタップした印。`when` 秒に、親の真ん中で輪が縮んで消える。 */
function Tap({ when }: { when: number }) {
  return <i className="tut-tap" style={at(when)} />;
}

/** `from` 秒に現れ（なければ初めからある）、`to` 秒に消える（なければ残る）。 */
function Shown({ from, to, children }: { from?: number; to?: number; children: JSX.Element | string | number }) {
  const shown =
    to === undefined ? (
      children
    ) : (
      <span className="tut-out" style={at(to)}>
        {children}
      </span>
    );
  return from === undefined ? (
    shown
  ) : (
    <span className="tut-in" style={at(from)}>
      {shown}
    </span>
  );
}

/** 上の帯。部屋番号、ラウンド、真ん中に局面の名前か残り時間。 */
function Bar({ round, children }: { round: string; children: ReactNode }) {
  return (
    <div className="tut-bar">
      <div className="room-meta">
        <span>部屋 {CODE}</span>
        <span>{round}</span>
      </div>
      <div className="tut-bar-center">{children}</div>
      <i className="tut-burger" />
    </div>
  );
}

type CardProps = { word: Word; children?: ReactNode; className?: string; style?: CSSProperties };

/** 盤面のカード（WordCard と同じ見た目）。 */
function Card({ word, children, className = "", style }: CardProps) {
  return (
    <span className={`card tut-card ${className}`} data-heat={heatOf(word.odds)} style={style}>
      <span className="card-word">{word.text}</span>
      <span className="card-odds">×{word.odds}</span>
      {children}
    </span>
  );
}

/** カードに載った自チームのチップの山と、賭けの額。`when` 秒に置かれる（なければ初めから載っている）。 */
function Stake({ chip, when }: { chip: number; when?: number }) {
  const [enter, style] = when === undefined ? ["", undefined] : [" tut-in", at(when)];
  return (
    <>
      <i className={`tut-glow${enter}`} style={style} />
      <i className={`tut-pile chip-face chip-${chip}${enter}`} style={style} />
      <span className={`card-total${enter}`} style={style}>
        {formatCoins(chip)}
      </span>
    </>
  );
}

/** 4コマ目で、歌い終えて結果を出す秒と、コインが残高に着く秒。 */
const RESULT_AT = 4.2;
const PAID_AT = 6;

/** 札の残高の文字数（styles が札の幅に収める）。 */
const lengthOf = (coins: number) => ({ "--len": formatCoins(coins).length }) as CSSProperties;

/**
 * 4コマ目の自チームとチーム2の札。自チームの残高は、コインが着いたら（PAID_AT 秒）、賭けたあとの額から開示のあとの額に替わる
 * （額は本物と同じく端末の言葉の区切りで書く）。
 */
function Plates() {
  return (
    <ol className="standings tut-plates" data-plates={2}>
      <li className="standing" style={teamStyle(0)} data-mine>
        <span className="standing-rank">1</span>
        <span className="standing-name">チーム1</span>
        <span className="standing-coins tut-swap" data-align="end" style={lengthOf(SETTLED)}>
          <Shown to={PAID_AT}>{formatCoins(STAKED)}</Shown>
          <Shown from={PAID_AT}>{formatCoins(SETTLED)}</Shown>
        </span>
        <small className="standing-unit">枚</small>
      </li>
      <li className="standing" style={teamStyle(1)}>
        <span className="standing-rank">2</span>
        <span className="standing-name">チーム2</span>
        <span className="standing-coins" style={lengthOf(RIVAL)}>
          {formatCoins(RIVAL)}
        </span>
        <small className="standing-unit">枚</small>
      </li>
    </ol>
  );
}

/** 1コマ目。トップで「ルームを作成」を押し、ロビーに部屋番号が出て、メンバーがチームに入ってくる。 */
function Lobby() {
  return (
    <>
      <div className="tut-home tut-out" style={at(1.4)}>
        <p className="tut-logo gold-text">歌詞ワード ベッティング</p>
        <span className="button big glossy red tut-press" style={at(0.9)}>
          ルームを作成
          <Tap when={0.7} />
        </span>
      </div>
      <div className="tut-lobby tut-in" style={at(1.6)}>
        <Bar round="ロビー">
          <span className="phase-label">ロビー</span>
        </Bar>
        <div className="room-code">
          <p>部屋番号</p>
          <strong className="gold-text">{CODE}</strong>
        </div>
        <div className="lobby-teams">
          <div className="lobby-team" style={teamStyle(0)}>
            <h2>チーム1</h2>
            <ul>
              <li className="tut-in" style={at(2.2)}>
                たろう<span className="you">あなた</span>
              </li>
              <li className="tut-in" style={at(3.6)}>
                じろう
              </li>
            </ul>
          </div>
          <div className="lobby-team" style={teamStyle(1)}>
            <h2>チーム2</h2>
            <ul>
              <li className="tut-in" style={at(2.9)}>
                はなこ
              </li>
            </ul>
          </div>
        </div>
      </div>
    </>
  );
}

/** 2コマ目。司会者が盤面を出し（曲名は締め切りまで伏せる）、BETスタートを押すと、残り時間が出て盤面が明るくなる。 */
function Title() {
  return (
    <>
      <Bar round={FIRST_ROUND}>
        <Shown to={0.8}>
          <span className="phase-label">曲を待っています</span>
        </Shown>
        <Shown from={0.8} to={3.2}>
          <span className="phase-label">まもなくBETスタート</span>
        </Shown>
        <Shown from={3.2}>
          <span className="timer">
            {LIMIT}
            <small>秒</small>
          </span>
        </Shown>
      </Bar>
      <header className="song tut-drop" style={at(0.8)}>
        <h1 className="song-title">{ARTIST}</h1>
        <p className="song-artist">{TITLE_LATER}</p>
      </header>
      <div className="grid tut-grid tut-wake" style={at(3.2)}>
        {WORDS.map((word) => (
          <Card key={word.id} word={word} />
        ))}
      </div>
      <div className="tut-host tut-out" style={at(3.4)}>
        <span className="tut-host-label">司会</span>
        <span className="tut-swap">
          <Shown to={1}>
            <span className="button primary tut-press" style={at(0.5)}>
              盤面を出す
              <Tap when={0.3} />
            </span>
          </Shown>
          <Shown from={1}>
            <span className="button primary tut-press" style={at(2.8)}>
              BETスタート
              <Tap when={2.6} />
            </span>
          </Shown>
        </span>
      </div>
    </>
  );
}

/** チップの帯。100 を選んで約束に、50 を選んで冷蔵庫に置く。賭けた額と手持ちは、置くたびに入れ替わる。 */
function Tray() {
  return (
    <div className="tut-tray">
      <p className="tray-info">
        <span>
          このラウンドで賭けた額{" "}
          <strong className="tut-swap">
            <Shown to={2.4}>0</Shown>
            <Shown from={2.4} to={4.4}>
              {HIT_CHIP}
            </Shown>
            <Shown from={4.4}>{HIT_CHIP + MISS_CHIP}</Shown>
          </strong>
        </span>
        <span>
          手持ち{" "}
          <strong className="tut-swap" data-align="end">
            <Shown to={2.4}>{formatCoins(START)}</Shown>
            <Shown from={2.4} to={4.4}>
              {formatCoins(START - HIT_CHIP)}
            </Shown>
            <Shown from={4.4}>{formatCoins(STAKED)}</Shown>
          </strong>
        </span>
      </p>
      <div className="tut-chips">
        {CHIPS.map((amount) => (
          <span key={amount} className={`chip chip-face chip-${amount}`}>
            {amount}
            {amount === HIT_CHIP && <Pick from={0.8} to={3} />}
            {amount === MISS_CHIP && <Pick from={3} />}
          </span>
        ))}
      </div>
    </div>
  );
}

/** 選んだチップの金の輪。`from` 秒にタップして選び、`to` 秒にほかのチップへ移る。 */
function Pick({ from, to }: { from: number; to?: number }) {
  return (
    <>
      <Tap when={from - 0.2} />
      <span className="tut-pick-host">
        <Shown from={from} to={to}>
          <i className="tut-pick" />
        </Shown>
      </span>
    </>
  );
}

/** 選んだチップが帯からカードへ飛ぶ。着いたら `onLand`（チップの音）。 */
function Flight({ chip, when, onLand }: { chip: number; when: number; onLand: () => void }) {
  return (
    <i
      className={`tut-fly chip-face chip-${chip}`}
      style={at(when)}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onLand();
      }}
    />
  );
}

/**
 * 3コマ目。チップを選んでカードをタップすると、チップが飛んで山になる。残り時間は、制限時間からコマの長さ（`ms`）だけ
 * 数え下ろす（tutorial.css の .tut-countdown。秒はここから渡す）。
 */
function Bet({ cue, ms }: { cue: (sound: Cue) => void; ms: number }) {
  const countdown = { "--from": LIMIT, "--secs": ms / 1000 } as CSSProperties;
  return (
    <>
      <Bar round={FIRST_ROUND}>
        <span className="timer">
          <span className="tut-countdown" style={countdown} />
          <small>秒</small>
        </span>
      </Bar>
      <header className="song">
        <h1 className="song-title">{ARTIST}</h1>
      </header>
      <div className="grid tut-grid">
        <Card word={KIMI} />
        <Card word={FRIDGE} style={teamStyle(0)}>
          <Tap when={3.6} />
          <Flight chip={MISS_CHIP} when={3.8} onLand={() => cue("chip")} />
          <Stake chip={MISS_CHIP} when={4.4} />
        </Card>
        <Card word={PROMISE} style={teamStyle(0)}>
          <Tap when={1.6} />
          <Flight chip={HIT_CHIP} when={1.8} onLand={() => cue("chip")} />
          <Stake chip={HIT_CHIP} when={2.4} />
        </Card>
        <Card word={BIKE} />
      </div>
      <Tray />
    </>
  );
}

/** 当たりのカードから自チームの残高へ流れるコイン。数と、1枚ごとのずれ（横、出る時刻）。 */
const COINS = Array.from({ length: 12 }, (_, i) => ({
  key: i,
  style: { "--i": i, "--spread": `${((i % 5) - 2) * 14}px` } as CSSProperties,
}));

/**
 * 歌われたときの光（本物の .card-glow）。`when` 秒に光り始める。光り終えたあとも金の縁が残る。
 * ×10 と ×20 のカードでは、本物と同じく光の筋が回る。
 */
function Sung({ when }: { when: number }) {
  return <span className="card-glow tut-in" style={{ ...at(when), "--glow-delay": `${when}s` } as CSSProperties} />;
}

/** 歌われた回数の札。`times` は光り始める秒の並びで、そのたびに回数が増える。 */
function Count({ times }: { times: readonly number[] }) {
  return (
    <Shown from={times[0]}>
      <span className="card-count tut-swap">
        {times.map((when, i) => (
          <Shown key={when} from={i === 0 ? undefined : when} to={times[i + 1]}>
            {`♪${i + 1}`}
          </Shown>
        ))}
      </span>
    </Shown>
  );
}

/** 歌って光る秒。きみは2回歌われる。 */
const KIMI_SUNG = [0.8, 2.9] as const;
const PROMISE_SUNG = 1.5;
const BIKE_SUNG = 2.2;

/**
 * 4コマ目。締め切ると曲名が出て、歌われたワードのカードがそのたびに光り（×10 は光の筋が回る）、回数が増える。
 * 歌い終えると、当たりのカードが金になり、外れの山が消え、当たりのコインが自チームの残高へ流れ込む。
 */
function Reveal({ cue }: { cue: (sound: Cue) => void }) {
  return (
    <>
      <Bar round={FIRST_ROUND}>
        <span className="tut-swap">
          <Shown to={RESULT_AT}>
            <span className="phase-label">歌唱中</span>
          </Shown>
          <Shown from={RESULT_AT}>
            <span className="phase-label">結果発表</span>
          </Shown>
        </span>
      </Bar>
      <header className="song tut-drop" style={at(0.2)}>
        <h1 className="song-title">{SONG_TITLE}</h1>
        <p className="song-artist">{ARTIST}</p>
      </header>
      <Plates />
      <p className="tut-win tut-in" style={at(PAID_AT - 0.6)}>
        当たり！ <strong>{formatDelta(SETTLED - START)}</strong>枚
      </p>
      <div className="grid tut-grid tut-result" style={{ "--dur-glow": "2.4s" } as CSSProperties}>
        <Card word={KIMI} className="tut-hit" style={at(RESULT_AT + 0.2)}>
          <Sung when={KIMI_SUNG[0]} />
          <Sung when={KIMI_SUNG[1]} />
          <Count times={KIMI_SUNG} />
        </Card>
        <Card
          word={FRIDGE}
          className="tut-miss"
          style={{ ...teamStyle(0), "--miss-at": `${RESULT_AT + 0.2}s` } as CSSProperties}
        >
          <Stake chip={MISS_CHIP} />
        </Card>
        <Card word={PROMISE} className="tut-hit" style={{ ...teamStyle(0), ...at(RESULT_AT + 0.5) }}>
          <Stake chip={HIT_CHIP} />
          <Sung when={PROMISE_SUNG} />
          <Count times={[PROMISE_SUNG]} />
        </Card>
        <Card word={BIKE} className="tut-hit" style={at(RESULT_AT + 0.8)}>
          <Sung when={BIKE_SUNG} />
          <Count times={[BIKE_SUNG]} />
        </Card>
      </div>
      <span
        className="tut-coins"
        style={at(PAID_AT - 1)}
        onAnimationStart={(event) => {
          if (event.target === event.currentTarget) cue("coin");
        }}
      >
        {COINS.map((coin) => (
          <i key={coin.key} className="tut-coin" style={coin.style} />
        ))}
      </span>
    </>
  );
}

/** 最終結果の順位。チームは、ロビーと開示のコマと同じ2つ。 */
const RANKING = [
  { name: "チーム1", coins: 4850 },
  { name: "チーム2", coins: 3200 },
];

/** 5コマ目。王冠が落ちてきて、優勝したチームの札と、順位が並ぶ。 */
function Final({ cue }: { cue: (sound: Cue) => void }) {
  return (
    <>
      <Bar round={`ラウンド ${SONGS}/${SONGS}`}>
        <span className="phase-label">最終結果</span>
      </Bar>
      <section className="tut-winner">
        <Sparkles />
        <i
          className="tut-crown"
          style={at(0.3)}
          onAnimationStart={(event) => {
            if (event.target === event.currentTarget) cue("fanfare");
          }}
        />
        <p className="tut-winner-label gold-text tut-in" style={at(0.9)}>
          優勝
        </p>
        <div className="tut-plaque tut-in" style={{ ...teamStyle(0), ...at(1.1) }}>
          <strong>チーム1</strong>
          <span>
            最終コイン <b>{formatCoins(RANKING[0]!.coins)}</b>枚
          </span>
        </div>
      </section>
      <ol className="tut-ranking">
        {RANKING.map((team, i) => (
          <li key={team.name} className="standing tut-in" style={{ ...teamStyle(i), ...at(1.8 + i * 0.4) }}>
            <span className="standing-rank">{i + 1}</span>
            <span className="standing-name">{team.name}</span>
            <span className="standing-coins">{formatCoins(team.coins)}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/** 鳴っている音をすべて止め、忘れる。 */
function stopAll(stops: Set<() => void>): void {
  for (const stop of stops) stop();
  stops.clear();
}

/**
 * コマの作り物の画面。読み上げず、押せない（Tutorial.tsx が aria-hidden の枠に入れる）。コマごとに作り直す（key）ので、
 * 鳴らした音は、止めたとき、コマを移ったとき、閉じたときに止める。`audible` でなければ鳴らさない。
 */
export function TutorialSceneView({
  scene,
  ms,
  audible,
  paused,
}: {
  scene: TutorialScene;
  /** コマを見せる長さ（ms）。 */
  ms: number;
  audible: boolean;
  paused: boolean;
}): JSX.Element {
  const playing = useRef(new Set<() => void>());
  // 鳴っている音は、止めたとき（動きが止まっても音だけ続かないように）と、コマを移ったとき（key）に止める
  useEffect(() => {
    if (paused) stopAll(playing.current);
  }, [paused]);
  useEffect(() => {
    const stops = playing.current;
    return () => stopAll(stops);
  }, []);
  const cue = (sound: Cue) => {
    if (audible) playing.current.add(SOUNDS[sound]());
  };
  switch (scene) {
    case "lobby":
      return <Lobby />;
    case "title":
      return <Title />;
    case "bet":
      return <Bet cue={cue} ms={ms} />;
    case "reveal":
      return <Reveal cue={cue} />;
    case "final":
      return <Final cue={cue} />;
  }
}
