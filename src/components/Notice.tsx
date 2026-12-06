import type { JSX } from "react";
import { useAtomValue } from "jotai/react";
import * as atoms from "../client/atoms";

/** 却下の理由などの短い知らせ。押している指で隠れないよう画面の上に出し、CSS で消える。 */
export function Notice(): JSX.Element {
  const notice = useAtomValue(atoms.notice);
  return (
    <div className="notice-region" role="status" aria-live="polite">
      {notice && (
        <p key={notice.id} className="notice">
          {notice.text}
        </p>
      )}
    </div>
  );
}
