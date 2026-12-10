import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useAtom, useAtomValue, useSetAtom } from "jotai/react";
import { useHydrateAtoms } from "jotai/react/utils";
import { createElement, Suspense, useActionState, useTransition } from "react";
import type { JSX, SyntheticEvent } from "react";
import { Button, Disclosure, DisclosurePanel, Form, Heading, Input, Label, TextField } from "react-aria-components";
import * as v from "valibot";
import * as atoms from "../client/tutorial-atoms";
import { keepFields, SENT } from "../client/form-action";
import { unlockAudio } from "../client/effects/sound";
import { HOME_CODE_FIELD, RoomCodeParamSchema } from "../client/room-url";
import type { RoomCode } from "../client/room-url";
import { ButtonLink } from "../components/ButtonLink";
import { loadTutorial } from "../components/load-tutorial";
import { Hoard, Sparkles, StageDressing } from "../components/Dressing";
import { EDGE_HOARD, TOP_HOARD } from "../components/hoards";
import { CHIPS } from "../shared/rules";

/** 遊び方のアニメの部品を読む関数（atoms.tutorialLoader に入れる。描くたびに同じものを渡す）。 */
const TUTORIAL_LOADER = { load: loadTutorial };

// ビルド時に事前生成する（tanstackStart の prerender）
export const Route = createFileRoute("/")({
  component: Home,
});

/** S1 トップ。ルームを作る、部屋番号で入る、遊び方。 */
function Home() {
  const navigate = useNavigate();
  // 遊び方のアニメの部品を読む関数を入れる（atom の層は部品を読み込まない）。ふだんは store ごとに1回だけ入れるが、開発中に
  // このファイル（か読み込む部品）を差し替えたら、描き直すときに新しい読む関数に入れ替える（同じ関数なら入れても何も変わらない）
  const router = useRouter();
  // 4桁そろったら、そのルームの loader（参加証を読むか、ルームをのぞくだけ）を先に流し、参加するで待つ時間を減らす
  const preloader = {
    preload: (code: RoomCode) => {
      void router.preloadRoute({ to: "/room/$code", params: { code } });
    },
  };
  useHydrateAtoms(
    [
      [atoms.tutorialLoader, TUTORIAL_LOADER],
      [atoms.roomPreloader, preloader],
    ] as const,
    { dangerouslyForceHydrate: Boolean(import.meta.hot) },
  );
  const holdTutorial = useSetAtom(atoms.holdTutorial);
  /**
   * トップを触った（押す、打つ、選ぶ。スクロールは除く）。読み込みを待つあいだに触っていたら、ページを読み込み直すまで
   * 遊び方のアニメを自動で開かない（している途中で画面を奪わない。トップを離れて戻っても出さない。次の訪問でまた出す）。
   * 遊び方のアニメ（ポータルで body に出る）の中の操作は、React では main を通るが、トップを触ったことにしない。
   */
  const touched = (event: SyntheticEvent<HTMLElement>) => {
    if (event.target instanceof Node && event.currentTarget.contains(event.target)) holdTutorial();
  };
  const [code, typeCode] = useAtom(atoms.homeCode);
  const room = v.safeParse(RoomCodeParamSchema, code);
  // 参加の Action。部屋番号のルームをのぞいて（/room/$code の loader）画面が出るまで、参加するボタンを待たせる
  const [, enter, entering] = useActionState(async (previous: null | typeof SENT, form: FormData) => {
    const typed = v.safeParse(RoomCodeParamSchema, form.get(HOME_CODE_FIELD));
    if (previous === SENT || !typed.success) return previous;
    await navigate({ to: "/room/$code", params: { code: typed.output } });
    return SENT;
  }, null);
  // 遊び方のアニメは、初めての訪問で自動で開き、遊び方の「アニメで見る」で開き直せる。事前生成した HTML には出さない
  const tutorialOpen = useAtomValue(atoms.tutorialOpen);
  const replayTutorial = useSetAtom(atoms.replayTutorial);
  const dismissTutorialFailure = useSetAtom(atoms.dismissTutorialFailure);
  // 開くのを Transition にして、アニメを読み込むあいだ（下の Suspense の中で非同期の atom を読む）はトップをそのまま見せ、
  // 「アニメで見る」を待たせる
  const [opening, startOpening] = useTransition();
  // 「アニメで見る」で開こうとして、遊び方のアニメを読めなかった。ボタンの下に知らせ、押し直したら（読み直すあいだは）消す。
  // 押し直すと読み直すが、ブラウザは読めなかった JS を覚えていて読み直さないことがあるので、読み込み直しも勧める
  const unavailable = useAtomValue(atoms.tutorialUnavailable);
  return (
    <main className="page" onClickCapture={touched} onKeyDownCapture={touched} onFocusCapture={touched}>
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
        <p className="hero-kicker">チームで当てる、歌われるワード</p>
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
        <Form className="join-code" action={enter} ref={keepFields}>
          <TextField
            className="field"
            name={HOME_CODE_FIELD}
            value={code}
            onChange={(input) => {
              typeCode(input);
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
            isPending={opening}
            onPress={() => {
              unlockAudio();
              // 読めなかった知らせはすぐ消す（Transition の中だと、読み直すあいだ前の画面のまま残る）
              dismissTutorialFailure();
              // 前に読めなかった部品は読み直す。読むあいだはボタンを待ち中にし、また読めなかったら知らせを出し直して読み上げる
              startOpening(() => replayTutorial());
            }}
          >
            アニメで見る
          </Button>
          {unavailable && (
            <p className="form-error" role="alert">
              アニメを読み込めませんでした。通信を確かめて、もう一度押してください。それでも出なければ、ページを読み込み直してください。
            </p>
          )}
          <ol>
            <li>司会者が盤面を出すと、歌手の名前とワードのカード、オッズ（×5 など）が出ます。曲名はまだ出ません。</li>
            <li>
              「BETスタート」から制限時間のあいだに、チップを選んでカードをタップして賭けます。ほかのチームの賭けも見えます。
            </li>
            <li>締め切ると曲名が出ます。カラオケで曲を流すと、歌われたワードのカードが光ります。</li>
            <li>
              答えの開示で、曲に出てきたワードに賭けたコインがオッズの倍率で戻ります。外れたコインはなくなります。
            </li>
            <li>決めた曲数を終えて、コインがいちばん多いチームの優勝です。</li>
          </ol>
          <p>
            司会者は誰でもなれます。ゲーム画面右上のメニューで「司会者モード」をオンにしてください。コインはゲームの点数で、お金は扱いません。
          </p>
        </DisclosurePanel>
      </Disclosure>
      {/* 境界はいつも置いておく（Transition で開くと、読み込むあいだ空の fallback に替えずに待つ） */}
      <Suspense>{tutorialOpen && <TutorialView />}</Suspense>
    </main>
  );
}

/**
 * 遊び方のアニメ。部品は非同期の atom（atoms.tutorialView）から読み、読むあいだは外の Suspense で待つ。
 * 読めなかったら何も出さない（「アニメで見る」で開いたときは、トップが atoms.tutorialUnavailable で知らせる）。
 */
function TutorialView(): JSX.Element | null {
  const Tutorial = useAtomValue(atoms.tutorialView);
  const replay = useAtomValue(atoms.tutorialReplay);
  const close = useSetAtom(atoms.closeTutorial);
  if (!Tutorial) return null;
  // 部品は読み込んだモジュールのもので、描くたびに同じものが返る（描くたびに作る部品ではない）
  return createElement(Tutorial, { audible: replay, onClose: close });
}
