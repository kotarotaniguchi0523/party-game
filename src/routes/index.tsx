import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useState, useSyncExternalStore, useTransition } from "react";
import type { ComponentType } from "react";
import { Button, Disclosure, DisclosurePanel, Form, Heading, Input, Label, TextField } from "react-aria-components";
import * as v from "valibot";
import { unlockAudio } from "../client/effects/sound";
import { RoomCodeParamSchema, typeRoomCode } from "../client/room-url";
import { tutorialSeen } from "../client/tutorial";
import { ButtonLink } from "../components/ButtonLink";
import { Hoard, Sparkles, StageDressing } from "../components/Dressing";
import { EDGE_HOARD, TOP_HOARD } from "../components/hoards";
import { CHIPS } from "../shared/rules";
import type { TutorialProps } from "../components/Tutorial";

/**
 * 遊び方のアニメは、開くときに読み込む（見たことのある端末では、トップで読む JS を増やさない）。
 * 読めなかった（電波が切れた、版が変わった）ときは出さず、トップはそのまま使える。
 */
const Tutorial = lazy(async (): Promise<{ default: ComponentType<TutorialProps> }> => {
  try {
    const { Tutorial: component } = await import("../components/Tutorial");
    return { default: component };
  } catch {
    return { default: () => null };
  }
});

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
  // 読み込みを待つあいだに部屋番号を打ち始めていたら、この訪問では自動で開かない（打っている途中で入力を奪わない）。次の訪問でまた出す
  const [typing, setTyping] = useState(false);
  return (
    <main className="page">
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
            onFocus={() => setTyping(true)}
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
              setReplay(true);
            }}
          >
            アニメで見る
          </Button>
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
      {((firstVisit && !typing) || replay) && (
        <Suspense>
          <Tutorial
            audible={replay}
            onClose={() => {
              tutorialSeen.markSeen();
              setReplay(false);
            }}
          />
        </Suspense>
      )}
    </main>
  );
}
