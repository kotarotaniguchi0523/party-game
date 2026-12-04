import type { Pass } from "../shared/protocol";

// 参加証は部屋番号ごとに端末へ置く。再読み込みしても、入り直さずにつなぎ直せる
const key = (code: string) => `party-game:pass:${code}`;

export function loadPass(code: string): Pass | null {
  try {
    const pass = JSON.parse(localStorage.getItem(key(code)) ?? "null") as Partial<Pass> | null;
    return pass?.code === code && pass.memberId && pass.token ? (pass as Pass) : null;
  } catch {
    return null;
  }
}

export const savePass = (pass: Pass) => localStorage.setItem(key(pass.code), JSON.stringify(pass));
export const clearPass = (code: string) => localStorage.removeItem(key(code));
