import { useAtom, useAtomValue } from "jotai/react";
import type { JSX } from "react";
import { ToggleButton } from "react-aria-components";
import * as atoms from "../client/atoms";
import { SYNC_STEPS } from "../shared/rules";
import { Act } from "./HostSheet";

const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const stepText = (ms: number) => `${ms > 0 ? "+" : "−"}${Math.abs(ms) / 1000}秒`;

/** 歌唱中の司会者の操作（S5、F25、F27、F28）。片手で押せるよう、チップの列の代わりに下に出す。 */
export function SingControls(): JSX.Element {
  const sync = useAtomValue(atoms.sync)!;
  const seconds = useAtomValue(atoms.songSeconds);
  const [picking, setPicking] = useAtom(atoms.glowPicking);
  const length = sync.durationMs === null ? null : Math.round(sync.durationMs / 1000);
  return (
    <footer className="tray sing-controls" aria-label="歌唱中の操作">
      <p className="tray-info">
        <span>
          {seconds === null ? "同期終了" : `同期中 ${clockText(seconds)}`}
          {seconds !== null && length !== null && ` / ${clockText(length)}`}
        </span>
        <span>
          補正 <strong>{sync.offsetMs === 0 ? "なし" : stepText(sync.offsetMs)}</strong>
        </span>
      </p>
      {!sync.ended && (
        <div className="sync-steps">
          {SYNC_STEPS.map((deltaMs) => (
            <Act key={deltaMs} action={{ kind: "syncAdjust", deltaMs }}>
              {stepText(deltaMs)}
            </Act>
          ))}
        </div>
      )}
      {picking && (
        <p className="sync-hint" role="status">
          光らせるカードをタップしてください
        </p>
      )}
      <div className="sync-row">
        <ToggleButton className="button plain" isSelected={picking} onChange={setPicking}>
          手動発光
        </ToggleButton>
        {!sync.ended && (
          <>
            <Act action={{ kind: "syncReset" }} blocked={sync.offsetMs === 0 ? "補正は0秒です" : undefined}>
              補正リセット
            </Act>
            <Act action={{ kind: "syncEnd" }}>同期を終了</Act>
          </>
        )}
      </div>
    </footer>
  );
}
