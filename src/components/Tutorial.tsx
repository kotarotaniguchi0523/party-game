import { Provider, useAtom, useSetAtom } from "jotai/react";
import { useHydrateAtoms } from "jotai/react/utils";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, JSX } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay, ProgressBar, VisuallyHidden } from "react-aria-components";
import * as atoms from "../client/tutorial-playback-atoms";
import { unlockAudio } from "../client/effects/sound";
import { isEnded, isLastStep, isPaused, remainingMs, TUTORIAL_STEPS } from "../client/tutorial";
import { useReducedMotion } from "./motion";
import { TutorialSceneView } from "./TutorialScenes";
import type { TutorialProps, TutorialScene } from "../client/tutorial";
import tutorialCss from "../styles/tutorial.css?url";

/** コマごとの見出しと一言。読み上げにも出す（作り物の画面は読み上げない）。 */
const CAPTIONS: Record<TutorialScene, { title: string; caption: string }> = {
  lobby: {
    title: "ルームを作って、チームを選ぶ",
    caption: "誰かが「ルームを作成」して、部屋番号をみんなに伝えます。参加する人は、ニックネームとチームを選びます。",
  },
  title: {
    title: "司会者が曲名を出して、BETスタート",
    caption: "カラオケで曲を流して、みんなで聞きます。司会者が曲名を出して「BETスタート」を押すと、賭けが始まります。",
  },
  bet: {
    title: "チップを選んで、カードに賭ける",
    caption:
      "制限時間のうちに、チップを選んでワードのカードをタップします。オッズが高いワードほど、当たったときの戻りが大きくなります。",
  },
  reveal: {
    title: "答えの開示で、当たりが戻る",
    caption: "サビに出てきたワードが当たりです。当たりに賭けたコインはオッズの倍率で戻り、外れたコインはなくなります。",
  },
  final: {
    title: "コインがいちばん多いチームの優勝",
    caption: "決めた曲数を終えたら、コインがいちばん多いチームの優勝です。コインはゲームの点数で、お金は扱いません。",
  },
};

/**
 * 遊び方のアニメ。アプリを入れて最初に出る説明のように、本物の画面の作り物（TutorialScenes.tsx）をコマごとに自動で動かし、
 * 一言の説明を添える。コマの時間が来たら次へ進み、最後のコマで止まる。
 * 一時停止のボタンかコマのタップで止め、マウスが乗っているあいだも止める（作り物の動きも、進み具合の帯も止まる）。
 * 進み方は src/client/tutorial.ts の reducePlayback、時間を測るのはここのタイマー。
 * 再生の状態は atom（atoms.playback、atoms.tutorialAudible）に持ち、開くたびに新しい store で頭から始める。
 */
export function Tutorial({ onClose, audible }: TutorialProps): JSX.Element {
  return (
    <Provider>
      <TutorialDialog onClose={onClose} audible={audible} />
    </Provider>
  );
}

function TutorialDialog({ onClose, audible: audibleAtOpen }: TutorialProps): JSX.Element {
  useHydrateAtoms([[atoms.tutorialAudible, audibleAtOpen]]);
  const [playback, dispatch] = useAtom(atoms.playback);
  const [audible, setAudible] = useAtom(atoms.tutorialAudible);
  const paused = isPaused(playback);
  const last = isLastStep(playback);
  const ended = isEnded(playback);
  const { step, run } = playback;
  const { scene, ms: sceneMs } = TUTORIAL_STEPS[step]!;
  const { title, caption } = CAPTIONS[scene];
  /** 何コマ目か（「2 / 5」）。進み具合、見える説明、読み上げる説明で同じ文にする。 */
  const count = `${step + 1} / ${TUTORIAL_STEPS.length}`;
  /** コマの上で押し始めた（左ボタンか指）。外から押したまま入ってきて離したのや、右クリックでは止めない。 */
  const pressing = useRef(false);
  // 「動きを減らす」の端末では自動で進めない（止めて開き、次へ・戻るでも止めたまま。「再生」を押せば進める）
  const reducedMotion = useReducedMotion();
  const still = useEffectEvent(() => reducedMotion);
  /**
   * いまのコマを読み上げるか。自動で進むたびに読み上げると、読んでいる途中に割り込むので、ボタンで止めたとき（開いてから
   * ボタンを押したあと）と、次へ・戻るで移ったときと、見終えたときだけ読み上げる（時間が来て進んだら、また読み上げない）。
   * 開いたときのコマは、ダイアログの説明（見える説明）として読み上げる。
   */
  const [stepped, setStepped] = useState(false);
  const [touched, setTouched] = useState(false);
  const spoken = (touched && playback.holds.includes("user")) || ended || stepped;
  const captionId = useId();

  // 最初のコマを、画面に出たときから測り直す。初めの描画は、見た目（tutorial.css）を読み終えるまで画面に出ない。頭から
  // 見せ直す（go）と最初のコマを作り直すので、測り始めだけを直す。描く前に止めておく（「動きを減らす」の端末で、動いている
  // 一時停止の形が一瞬出ない）
  const startAt = useSetAtom(atoms.startPlaybackAt);
  useLayoutEffect(() => {
    const now = performance.now();
    startAt(now);
    if (still()) dispatch({ type: "hold", hold: "user", now });
  }, [dispatch, startAt]);

  // いまのコマの残り時間が来たら次へ。止めたり、コマを移ったりしたら測り直す。最後のコマは見せ終えたらそのまま
  useEffect(() => {
    if (isPaused(playback) || isEnded(playback)) return;
    const ms = remainingMs(playback, performance.now());
    const timer = setTimeout(() => {
      setStepped(false);
      dispatch({ type: "elapse", step: playback.step, now: performance.now() });
    }, ms);
    return () => clearTimeout(timer);
  }, [playback, dispatch]);

  /** ボタンを押したら、そこから音を鳴らせる（iPhone は押した中でしか音を出せない）。 */
  const pressed = () => {
    unlockAudio();
    setAudible(true);
    setTouched(true);
  };
  const go = (to: number) => {
    pressed();
    setStepped(true);
    const now = performance.now();
    dispatch({ type: "go", step: to, now });
    // 飛ぶと止めるボタンの止め方は外れるので、「動きを減らす」の端末でボタンで止めていたら止め直す
    // （マウスが乗っているだけで止まっているのは止め直さない。離せば、再生を押したとおりに進む）
    if (reducedMotion && playback.holds.includes("user")) dispatch({ type: "hold", hold: "user", now });
  };
  const hover = (type: "hold" | "release") => dispatch({ type, hold: "hover", now: performance.now() });
  /** 一時停止・再生のボタンと、コマのタップ。止まっていれば（マウスが乗っているからでも）動かし、動いていれば止める。 */
  const tap = () => {
    pressed();
    dispatch({ type: "tap", now: performance.now() });
  };
  /** 次へ（最後のコマでは、はじめる）。同じボタンのまま文字と働きを替え、キーボードで押し進めても押す場所を見失わない。 */
  const forward = () => {
    if (last) onClose();
    else go(step + 1);
  };

  return (
    <>
      {/* 見た目はトップで読む app.css に入れず、開くときに読む（React が head に移し、読み終えるまで出さない） */}
      <link rel="stylesheet" href={tutorialCss} precedence="tutorial" />
      <ModalOverlay
        className="tut-overlay"
        isOpen
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Modal className="tut-modal">
          <Dialog className="tut-dialog" data-paused={paused || undefined} aria-describedby={captionId}>
            <header className="tut-head">
              <Heading slot="title">遊び方</Heading>
              <Button className="tut-skip" slot="close">
                スキップ
              </Button>
            </header>
            {/* 進み具合（何コマ目か）。区切りの帯は見た目だけで、値は「2 / 5」。コマが進んだときの読み上げは下の説明が出す */}
            <ProgressBar
              className="tut-progress"
              aria-label="進み具合"
              minValue={0}
              maxValue={TUTORIAL_STEPS.length}
              value={step + 1}
              valueLabel={count}
            >
              {TUTORIAL_STEPS.map((each, i) => (
                <span key={each.scene} data-state={progressOf(i, step)}>
                  {i === step && <i key={run} style={{ "--ms": `${each.ms}ms` } as CSSProperties} />}
                </span>
              ))}
            </ProgressBar>
            {/* 作り物の画面は読み上げない（説明は下の文）。タップで止める・動かす。マウスが乗っているあいだは止める */}
            <div
              className="tut-stage"
              data-scene={scene}
              aria-hidden
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") hover("hold");
              }}
              onPointerLeave={(event) => {
                pressing.current = false;
                if (event.pointerType === "mouse") hover("release");
              }}
              onPointerDown={(event) => {
                pressing.current = event.button === 0;
              }}
              onPointerCancel={() => {
                pressing.current = false;
              }}
              onPointerUp={() => {
                if (!pressing.current) return;
                pressing.current = false;
                tap();
              }}
            >
              <TutorialSceneView key={run} scene={scene} ms={sceneMs} audible={audible} paused={paused} />
            </div>
            {/* 読み上げる説明に同じ文があるあいだは、見える説明を読み上げから外す（たどると2回読まれる） */}
            <div className="tut-caption" id={captionId} aria-hidden={spoken || undefined}>
              <p className="tut-count">{count}</p>
              <h3>{title}</h3>
              <p>{caption}</p>
            </div>
            {/*
             * 読み上げる説明。見える説明の aria-live を切り替えると、切り替えたのと同じ描画で文が変わり、読み上げない読み上げソフトが
             * 多いので、いつも polite の別の場所に、読み上げるときだけ同じ文を入れる（自動で進んだら空にして、読み上げない）。
             * ポインターを載せただけで止まったとき（hover）は読み上げない（載せるたび、外すたびに読み上げが割り込む）。
             * 文は頭から見せ直すたびに入れ直し、最初のコマで「戻る」を押して見せ直したときも読み上げる
             */}
            <VisuallyHidden elementType="p" aria-live="polite" aria-atomic>
              {spoken && <span key={run}>{`${count}。${title}。${caption}`}</span>}
            </VisuallyHidden>
            <div className="tut-controls">
              {/* 最初のコマでは頭から見せ直す（押せなくすると、押したところでキーボードの居場所がなくなる） */}
              <Button className="button plain" onPress={() => go(step - 1)}>
                戻る
              </Button>
              {/* 同じボタンのまま働きを替える（次へと同じく、押す場所を見失わない） */}
              <Button className="button plain" onPress={ended ? () => go(0) : tap}>
                {playLabel(paused, ended)}
              </Button>
              <Button className="button primary" onPress={forward}>
                {last ? "はじめる" : "次へ"}
              </Button>
            </div>
          </Dialog>
        </Modal>
      </ModalOverlay>
    </>
  );
}

/**
 * 一時停止のボタンの文字。マウスが乗って止まっているときも「再生」と出し（止まっているのが見て分かる）、
 * 最後のコマを見せ終えたら「最初から」（押すと頭から見せ直す）。
 */
function playLabel(paused: boolean, ended: boolean): string {
  if (ended) return "最初から";
  return paused ? "再生" : "一時停止";
}

/** 進み具合の帯の1区切り。見終えたコマは満たし、いまのコマは時間に合わせて満たしていく。 */
function progressOf(index: number, step: number): "done" | "now" | "next" {
  if (index < step) return "done";
  return index === step ? "now" : "next";
}
