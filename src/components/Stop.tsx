import { useTransition } from "react";
import type { JSX, ReactNode } from "react";
import { Button } from "react-aria-components";
import { ButtonLink } from "./ButtonLink";

/** 先に進めないときの知らせ。そこからどうするかのボタンは呼ぶ側が渡す。 */
export function Stop({ text, children }: { text: string; children: ReactNode }): JSX.Element {
  return (
    <div className="stop">
      <p role="alert">{text}</p>
      {children}
    </div>
  );
}

/** トップへ戻るリンク。先に進めないときの知らせに添える。 */
export function HomeLink(): JSX.Element {
  return (
    <ButtonLink to="/" className="button plain">
      トップへ戻る
    </ButtonLink>
  );
}

/** 読み込み直しのボタン。読み込み直しが済むまで、押したことを見せて待たせる。 */
export function Retry({ onRetry, children }: { onRetry: () => Promise<void>; children: ReactNode }): JSX.Element {
  const [retrying, startRetrying] = useTransition();
  return (
    <Button className="button plain" isPending={retrying} onPress={() => startRetrying(onRetry)}>
      {retrying ? "確かめています…" : children}
    </Button>
  );
}
