import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import type { ComponentType, SyntheticEvent } from "react";
import { Button, Disclosure, DisclosurePanel, Form, Heading, Input, Label, TextField } from "react-aria-components";
import * as v from "valibot";
import { unlockAudio } from "../client/effects/sound";
import { reportProblem } from "../client/reporter";
import { RoomCodeParamSchema, typeRoomCode } from "../client/room-url";
import { tutorialSeen } from "../client/tutorial";
import { ButtonLink } from "../components/ButtonLink";
import { Hoard, Sparkles, StageDressing } from "../components/Dressing";
import { EDGE_HOARD, TOP_HOARD } from "../components/hoards";
import { CHIPS } from "../shared/rules";
import tutorialCss from "../styles/tutorial.css?url";
import type { TutorialProps } from "../components/Tutorial";

/** 遊び方のアニメを出す部品。読めなかったときは `onUnavailable` を呼ぶ。 */
type LazyTutorialProps = TutorialProps & { onUnavailable: () => void };

/**
 * 見た目（tutorial.css）を先に読んでおく。Tutorial が置く stylesheet の link は、読めなくても React が画面を出してしまう
 * （見た目のない作り物がトップを覆う）ので、読めなかったら JS と同じく読めなかったことにする。
 */
const preloadStyle = async (href: string) =>
  new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "style";
    link.href = href;
    link.addEventListener("load", () => resolve());
    link.addEventListener("error", () => reject(new Error(`failed to load ${href}`)));
    document.head.appendChild(link);
  });

/**
 * 遊び方のアニメを、開くときに読み込む部品（`View`）を作る（見たことのある端末では、トップで読む JS と CSS を増やさない）。
 * 読めなかった（電波が切れた、版が変わった）ときは知らせて何も出さず、トップはそのまま使える。
 * React は読んだ結果を部品ごとに覚えるので、もう一度読むときは部品を作り直す。`failed()` は読めなかったか
 * （自動で開くのをやめたあとに読み終えて、`View` を出さないまま読めなかったと分かることがある）。
 */
function lazyTutorial() {
  let failed = false;
  return {
    View: lazy(async (): Promise<{ default: ComponentType<LazyTutorialProps> }> => {
      try {
        const [{ Tutorial }] = await Promise.all([import("../components/Tutorial"), preloadStyle(tutorialCss)]);
        return { default: Tutorial };
      } catch (error) {
        failed = true;
        reportProblem({ kind: "chunk", error });
        return { default: Unavailable };
      }
    }),
    failed: () => failed,
  };
}

/**
 * トップを触った（押す、打つ、選ぶ。スクロールは除く）。読み込みを待つあいだに触っていたら、ページを読み込み直すまで
 * 遊び方のアニメを自動で開かない（している途中で画面を奪わない。トップを離れて戻っても出さない。次の訪問でまた出す）。
 * 遊び方のアニメ（ポータルで body に出る）の中の操作は、React では main を通るが、トップを触ったことにしない。
 */
function touched(event: SyntheticEvent<HTMLElement>): void {
  if (event.target instanceof Node && event.currentTarget.contains(event.target)) tutorialSeen.skipThisPage();
}

function Unavailable({ onUnavailable }: LazyTutorialProps): null {
  useEffect(onUnavailable, [onUnavailable]);
  return null;
}

// ビルド時に事前生成する（tanstackStart の prerender）
export const Route = createFileRoute("/")({
  component: Home,
});

/** S1 トップ。ルームを作る、部屋番号で入る、遊び方。 */
function Home() {
  const navigate = useNavigate();
  const router = useRouter();
  const [code, setCode] = useState("");
  // 部屋番号のルームをのぞいて（/room/$code の loader）画面が出るまで、参加するボタンを待たせる
  const [entering, startEntering] = useTransition();
  const room = v.safeParse(RoomCodeParamSchema, code);
  // 遊び方のアニメは、初めての訪問で自動で開き、遊び方の「アニメで見る」で開き直せる。事前生成した HTML には出さない
  const firstVisit = useSyncExternalStore(
    tutorialSeen.subscribe,
    () => !tutorialSeen.hasSeen(),
    () => false,
  );
  const [replay, setReplay] = useState(false);
  const [tutorial, setTutorial] = useState(lazyTutorial);
  // 「アニメで見る」で開こうとして、遊び方のアニメを読めなかった。ボタンの下に知らせ、押し直したら消す。
  // 押し直しても、ブラウザは読めなかった JS を覚えていて読み直さないことがあるので、知らせでは読み込み直しを勧める
  const [unavailable, setUnavailable] = useState(false);
  const { View: Tutorial } = tutorial;
  const main = useRef<HTMLElement>(null);
  // 事前生成した HTML のうちに入力欄などを触っていたら（動き出す前なので touched は聞いていない）、触ったことにする
  useEffect(() => {
    const { activeElement } = document;
    if (activeElement !== main.current && main.current?.contains(activeElement)) tutorialSeen.skipThisPage();
  }, []);
  return (
    <main ref={main} className="page" onClickCapture={touched} onKeyDownCapture={touched} onFocusCapture={touched}>
      <header className="hero">
        <StageDressing chandelier />
        <Sparkles />
        {/* 題字の札。王冠、月桂冠、マイクは styles の絵で、文字は HTML */}
        <div className="logo">
          <h1 className="hero-title gold-text">
            歌詞ワード
            <br />
            ベッティング
          </h1>
          <i className="logo-mic" aria-hidden />
        </div>
        <p className="hero-kicker">チームで当てる、サビの歌詞</p>
        <Hoard sides={[TOP_HOARD, TOP_HOARD]} height={2.2} className="hero-hoard">
          <div className="hero-chips" aria-hidden>
            {CHIPS.map((amount) => (
              <i key={amount} className={`chip-face chip-${amount}`} />
            ))}
          </div>
        </Hoard>
      </header>
      {/* 作る（赤）と入る（青）の札。両脇から金貨の山がのぞく */}
      <Hoard sides={[EDGE_HOARD, EDGE_HOARD]} height={1} className="home-actions">
        <ButtonLink to="/new" className="button big glossy red">
          ルームを作成
        </ButtonLink>
        <Form
          className="join-code"
          onSubmit={(event) => {
            event.preventDefault();
            if (room.success) startEntering(async () => navigate({ to: "/room/$code", params: { code: room.output } }));
          }}
        >
          <TextField
            className="field"
            value={code}
            onChange={(input) => {
              const { value, preload } = typeRoomCode(code, input);
              setCode(value);
              // 4桁そろったら、そのルームの loader（参加証を読むか、ルームをのぞくだけ）を先に流し、参加するで待つ時間を減らす
              if (preload) void router.preloadRoute({ to: "/room/$code", params: { code: preload } });
            }}
          >
            <Label>部屋番号で参加</Label>
            <Input inputMode="numeric" autoComplete="off" placeholder="4桁の番号" />
          </TextField>
          <Button type="submit" className="button glossy blue" isDisabled={!room.success} isPending={entering}>
            {entering ? "確かめています…" : "参加する"}
          </Button>
        </Form>
      </Hoard>
      <Disclosure className="rules">
        <Heading>
          <Button slot="trigger" className="rules-toggle">
            遊び方
          </Button>
        </Heading>
        <DisclosurePanel className="rules-panel">
          <Button
            className="button small plain rules-anime"
            onPress={() => {
              unlockAudio();
              setUnavailable(false);
              // 裏で読めなかった部品は、出すと読めなかったと知らせるだけなので、押したここで読み直す
              if (tutorial.failed()) setTutorial(lazyTutorial());
              setReplay(true);
            }}
          >
            アニメで見る
          </Button>
          {unavailable && (
            <p className="form-error" role="alert">
              アニメを読み込めませんでした。通信を確かめて、ページを読み込み直してください。
            </p>
          )}
          <ol>
            <li>カラオケで曲を流して、みんなで聞きます（歌いません）。</li>
            <li>司会者が曲名を出すと、ワードのカードとオッズ（×3.5 など）が出ます。</li>
            <li>
              「BETスタート」から制限時間のあいだに、チップを選んでカードをタップして賭けます。ほかのチームの賭けも見えます。
            </li>
            <li>
              答えの開示で、サビに出てきたワードに賭けたコインがオッズの倍率で戻ります。外れたコインはなくなります。
            </li>
            <li>決めた曲数を終えて、コインがいちばん多いチームの優勝です。</li>
          </ol>
          <p>
            司会者は誰でもなれます。ゲーム画面右上のメニューで「司会者モード」をオンにしてください。コインはゲームの点数で、お金は扱いません。
          </p>
        </DisclosurePanel>
      </Disclosure>
      {(firstVisit || replay) && (
        <Suspense>
          <Tutorial
            audible={replay}
            onClose={() => {
              tutorialSeen.markSeen();
              setReplay(false);
            }}
            onUnavailable={() => {
              // 読めなかったら、ページを読み込み直すまで自動では開かない（開き直すたびに読みに行かない）
              tutorialSeen.skipThisPage();
              // 知らせるのは「アニメで見る」を押したときだけ（自動で開けなかったのは、黙ってやめる）
              setUnavailable(replay);
              setReplay(false);
              setTutorial(lazyTutorial());
            }}
          />
        </Suspense>
      )}
    </main>
  );
}
