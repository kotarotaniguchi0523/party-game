/** 4 桁の部屋番号を作る。乱数は差し替えられるようにしてテストで固定する */
export function generateRoomCode(random: () => number = Math.random): string {
  return Math.floor(random() * 10_000)
    .toString()
    .padStart(4, "0");
}
