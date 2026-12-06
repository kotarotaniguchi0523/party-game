import * as v from "valibot";
import { PassSchema } from "../shared/protocol";
import type { Pass } from "../shared/protocol";

// 参加証は部屋番号ごとに端末へ置く。再読み込みしても、入り直さずにつなぎ直せる
const key = (code: string) => `party-game:pass:${code}`;
const StoredPassSchema = v.pipe(v.string(), v.parseJson(), PassSchema);

// 保存を切っている端末では localStorage に触るだけで例外になる。参加証がないものとして進め、その画面のあいだは遊べるようにする。
// そのため読んだ参加証と置いた参加証は手元にも持つ。経路の loader が読み直しても同じものが返り、ルームの接続を張り直さない
const held = new Map<string, Pass>();

export function loadPass(code: string): Pass | null {
  const pass = held.get(code) ?? readPass(code);
  if (pass) held.set(code, pass);
  return pass;
}

function readPass(code: string): Pass | null {
  try {
    const pass = v.safeParse(StoredPassSchema, localStorage.getItem(key(code)));
    return pass.success && pass.output.code === code ? pass.output : null;
  } catch {
    return null;
  }
}

export function savePass(pass: Pass): void {
  held.set(pass.code, pass);
  try {
    localStorage.setItem(key(pass.code), JSON.stringify(pass));
  } catch {
    // 読み込み直すと入り直しになるだけ
  }
}

export function clearPass(code: string): void {
  held.delete(code);
  try {
    localStorage.removeItem(key(code));
  } catch {
    // 消すものがない
  }
}
