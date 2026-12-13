import { useAtomValue, useSetAtom } from "jotai/react";
import type { JSX, ReactNode } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { songsLeft } from "../shared/rules";
import { Act, StartGame } from "./HostSheet";

const next = (note: string, button: ReactNode) => (
  <div className="host-progress" role="group" aria-label="司会の進行">
    <span>{note}</span>
    {button}
  </div>
);

/** 司会の進行の帯。次にやることを1つだけ出す。 */
export function HostProgress(): JSX.Element | null {
  const stage = useAtomValue(atoms.stage);
  const settings = useAtomValue(atoms.settings)!;
  const played = useAtomValue(atoms.played)!;
  const singing = useAtomValue(atoms.singing);
  const open = useSetAtom(atoms.hostSheetOpen);
  switch (stage) {
    case "lobby":
      return next("全員がそろったら", <StartGame tone="primary">ゲームを開始</StartGame>);
    case "waiting":
    case "revealed":
      if (!songsLeft(played, settings)) {
        return next(
          "全曲終了",
          <Act action={{ kind: stage === "waiting" ? "end" : "final" }} tone="primary">
            最終結果へ
          </Act>,
        );
      }
      return next(
        `残り${settings.songCount - played}曲`,
        <Button className="button primary" onPress={() => open(true)}>
          {played ? "次の曲を選ぶ" : "曲を選ぶ"}
        </Button>,
      );
    case "titleShown":
      return next(
        "盤面を確認したら",
        <Act action={{ kind: "betStart" }} tone="primary">
          BETスタート
        </Act>,
      );
    case "betting":
      return next(
        "時間が来ると自動で締め切ります",
        <Button className="button plain" onPress={() => open(true)}>
          中断メニュー
        </Button>,
      );
    case "locked":
      return singing
        ? next(
            "歌い終わったら",
            <Act action={{ kind: "reveal" }} tone="primary">
              答え合わせ
            </Act>,
          )
        : next(
            "曲の再生と同時に",
            <Act action={{ kind: "syncStart" }} tone="primary">
              同期スタート
            </Act>,
          );
    case "practicing":
      return next(
        "練習中",
        <Act action={{ kind: "demoReveal" }} tone="primary">
          答え合わせ（練習）
        </Act>,
      );
    case "practiceRevealed":
      return next(
        "練習結果",
        <Act action={{ kind: "demoEnd" }} tone="primary">
          練習を終了
        </Act>,
      );
    case "finished":
      return next(
        "最終結果",
        <Act action={{ kind: "playAgain" }} tone="primary">
          もう一度遊ぶ
        </Act>,
      );
    default:
      return null;
  }
}
