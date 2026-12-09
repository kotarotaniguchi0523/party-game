/** カードの熱さ（0〜4。styles の .card[data-heat]）。オッズが高いほど熱い色にし、2倍ごとに1段上げる。盤面のカードと遊び方のアニメで使う。 */
export const heatOf = (odds: number): number => Math.min(4, Math.floor(Math.log2(odds)));
