/**
 * 1つの接続から受けるメッセージの枠（トークンバケツ）。1秒に RATE 通ずつ戻り、BURST 通までためられる。
 * いちばん速い連打（10 のチップを続けて置く）でも人の指では届かない多さにする。ping はルームに届かないので数えない。
 * 枠は接続に持たせるので（room.server.ts）、休止から起きても続く。
 */
export const BURST = 40;
const RATE = 20;

/** 枠の残り（`allowance` 通）と、それを数え直した時刻（ミリ秒）。 */
export type Bucket = { allowance: number; at: number };

/** `now` に1通受けたあとの枠の残り。負なら枠を使い切っている（その接続は切る）。 */
export const spend = ({ allowance, at }: Bucket, now: number): number =>
  Math.min(BURST, allowance + ((now - at) * RATE) / 1000) - 1;
