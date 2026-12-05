import * as v from "valibot";
import { PassSchema, type Pass } from "../shared/protocol";

// 参加証は部屋番号ごとに端末へ置く。再読み込みしても、入り直さずにつなぎ直せる
const key = (code: string) => `party-game:pass:${code}`;
const StoredPassSchema = v.pipe(v.string(), v.parseJson(), PassSchema);

export function loadPass(code: string): Pass | null {
  const pass = v.safeParse(StoredPassSchema, localStorage.getItem(key(code)));
  return pass.success && pass.output.code === code ? pass.output : null;
}

/** 保存できない端末（保存を切っている、いっぱい）でも、この画面を開いているあいだは遊べるよう、失敗は黙って通す。 */
export function savePass(pass: Pass) {
  try {
    localStorage.setItem(key(pass.code), JSON.stringify(pass));
  } catch {
    // 読み込み直すと入り直しになるだけ
  }
}
export const clearPass = (code: string) => localStorage.removeItem(key(code));
