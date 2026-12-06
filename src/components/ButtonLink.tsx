import { createLink } from "@tanstack/react-router";
import { Link } from "react-aria-components";

/**
 * ボタンの見た目（.button）で経路へ移るリンク。行き先（to と params）は経路の型で確かめる。
 * 中身は React Aria の Link なので、押しているあいだ（[data-pressed]）とキーボードのフォーカスが Button と同じに出る。
 */
export const ButtonLink = createLink(Link);
