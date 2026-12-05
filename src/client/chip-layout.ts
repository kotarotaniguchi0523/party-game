/**
 * カードに積むチップの置き方（純粋な関数）。賭けた額を数字でなく、チップの山の高さ、列の数、広がりで見せる。
 *
 * 1. チームごとに、置いた順に下から積む。置いたチップはそのまま1枚ずつ見せる。大きい額面ほど厚く大きい。
 * 2. チームの持ち分（カードの列をチームで分けた数 × 1列の段数）を超えたら、いちばん小さい額面の古いチップから
 *    大きい額面に両替する（カジノの色替え。1000 と 5000 は見せるだけの金のチップ）。返事待ちのチップは両替しない。
 *    両替しても収まらなければ、段の間を詰めて高さに収める。
 * 3. 列は下から埋め、段数に達したら隣の列へ移る。置き足しても前のチップは動かない（両替と列が増えたときだけ動く）。
 * 4. 列はチームの並び順に左から並べる。4列からは奥と手前に互い違いに置き、5列からはチップを小さくして、
 *    8チームでもカードの幅に収める（少し重なる）。
 * 5. 位置と傾きの小さな揺らぎは opId から決める。同じ入力なら、いつも同じ置き方になる。
 *
 * 長さの単位は 100 のチップの直径。x はカードの真ん中から右へ、y はカードの上の辺から上へ。
 */

/** 見せるチップの額面。1000 と 5000 は両替で見せるだけで、トレイにはない。 */
export const DENOMS = [10, 50, 100, 500, 1000, 5000] as const;
export type Denom = (typeof DENOMS)[number];

/**
 * 額面ごとの形。`size` は直径、`edge` は斜め上から見える縁の厚み。上の面の楕円の高さは直径 × FACE_RATIO。
 * 絵（assets-src/chip-*-side.svg）の縦横の比はここに合わせる（test/assets.test.ts で確かめる）。
 */
export const CHIP_SHAPE: Record<Denom, { size: number; edge: number }> = {
  10: { size: 0.86, edge: 0.1 },
  50: { size: 0.92, edge: 0.12 },
  100: { size: 1, edge: 0.14 },
  500: { size: 1.06, edge: 0.18 },
  1000: { size: 1.1, edge: 0.2 },
  5000: { size: 1.16, edge: 0.24 },
};
export const FACE_RATIO = 0.5;

/** 両替: この額面がこの枚数たまったら、1つ上の額面1枚にする。 */
const COLOUR_UP: Partial<Record<Denom, { count: number; to: Denom }>> = {
  10: { count: 5, to: 50 },
  50: { count: 2, to: 100 },
  100: { count: 5, to: 500 },
  500: { count: 2, to: 1000 },
  1000: { count: 5, to: 5000 },
};

export type Budget = {
  /** カードの上に並べられる列の数（全チームで）。 */
  columns: number;
  /** 1チームが広がってよい列の数。 */
  teamColumns: number;
  /** 1列に積む枚数。 */
  levels: number;
  /** 列を並べてよい幅と、積んでよい高さ。 */
  width: number;
  height: number;
};

/**
 * カード1枚の上の広さ。チップの直径はカードの幅をこの幅で割った大きさ（styles の .pile）。
 * 高さを変えたら、styles の .grid の行の間（山が入る高さ）も合わせる。
 */
export const CARD_BUDGET: Budget = { columns: 8, teamColumns: 3, levels: 8, width: 3.6, height: 1.9 };

/** 1列で並べるときの列の間隔と、互い違いのときの半分の間隔、奥の段の高さ、揺らぎの幅。 */
const STEP = 1.12;
const DEPTH = 0.32;
const JITTER_X = 0.05;
const JITTER_DEG = 5;
const MAX_SIZE = CHIP_SHAPE[5000].size;

export type PileChip = { opId: string; teamId: string; amount: number; pending: boolean };
export type PlacedChip = {
  key: string;
  denom: Denom;
  /** チームの色の番号（チームの並び順）。 */
  team: number;
  level: number;
  /** 置き場所（下の辺の真ん中）と大きさ、傾き（度）。 */
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  pending: boolean;
};
/**
 * チップの列。`w` は足もとの幅、`top` はいちばん上のチップの上の端。`last` はチームの最後の列（次のチップが積まれる列）。
 */
export type PileColumn = {
  key: string;
  teamId: string;
  team: number;
  x: number;
  y: number;
  w: number;
  top: number;
  last: boolean;
};
export type PileLayout = { chips: PlacedChip[]; columns: PileColumn[]; total: number };

type Stacked = { key: string; denom: Denom; pending: boolean };

/** いちばん小さい額面で枚数のそろった古いチップを、1回だけ両替する。両替できなければ false。 */
function colourUp(stack: Stacked[]): boolean {
  for (const denom of DENOMS) {
    const rule = COLOUR_UP[denom];
    if (!rule) continue;
    const picked: number[] = [];
    stack.forEach((chip, i) => {
      if (chip.denom === denom && !chip.pending && picked.length < rule.count) picked.push(i);
    });
    if (picked.length < rule.count) continue;
    // 両替したチップは、いちばん古いチップのあった段に置く
    const [first, ...rest] = picked as [number, ...number[]];
    stack[first] = { key: `${stack[first]!.key}>${rule.to}`, denom: rule.to, pending: false };
    for (const i of rest.reverse()) stack.splice(i, 1);
    return true;
  }
  return false;
}

/** 文字列から決まる 0〜1 の数を2つ（FNV-1a）。 */
export function noise(text: string): [number, number] {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return [(hash & 0xffff) / 0xffff, (hash >>> 16) / 0xffff];
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** カード1枚に置かれたチップ（置いた順）を、描く順に並べた置き場所にする。 */
export function layoutPile(chips: readonly PileChip[], teamIds: readonly string[], budget = CARD_BUDGET): PileLayout {
  const byTeam = new Map<string, PileChip[]>();
  let total = 0;
  for (const chip of chips) {
    total += chip.amount;
    const own = byTeam.get(chip.teamId);
    if (own) own.push(chip);
    else byTeam.set(chip.teamId, [chip]);
  }
  // 並びにないチーム（届いたばかり）は最後に置く
  const colourOf = (teamId: string) => (teamIds.includes(teamId) ? teamIds.indexOf(teamId) : teamIds.length);
  const teams = [...byTeam.keys()].sort((a, b) => colourOf(a) - colourOf(b));
  const share = Math.max(1, Math.min(budget.teamColumns, Math.floor(budget.columns / teams.length)));

  // チームごとに積んで、列に分ける
  const stacks: { teamId: string; team: number; chips: Stacked[]; last: boolean }[] = [];
  for (const teamId of teams) {
    const stack: Stacked[] = [];
    for (const chip of byTeam.get(teamId)!) {
      stack.push({ key: chip.opId, denom: chip.amount as Denom, pending: chip.pending });
      while (stack.length > share * budget.levels && colourUp(stack));
    }
    const count = Math.min(share, Math.ceil(stack.length / budget.levels));
    const perColumn = Math.max(budget.levels, Math.ceil(stack.length / count));
    for (let c = 0; c < count; c++) {
      const chips = stack.slice(c * perColumn, (c + 1) * perColumn);
      stacks.push({ teamId, team: colourOf(teamId), chips, last: c === count - 1 });
    }
  }

  // 列を左から並べる。4列からは偶数番目を奥、奇数番目を手前に置き、奥から描く
  const n = stacks.length;
  const zigzag = n > 3;
  const scale = Math.min(1, Math.max(0.75, 5 / (n + 1)));
  const room = budget.width - (MAX_SIZE + 2 * JITTER_X) * scale;
  const step = n > 1 ? Math.min((zigzag ? STEP / 2 : STEP) * scale, room / (n - 1)) : 0;
  const order = stacks.map((_, j) => j);
  if (zigzag) order.sort((a, b) => (b % 2) - (a % 2) || a - b);

  const placed: PlacedChip[] = [];
  const columns: PileColumn[] = [];
  for (const j of order) {
    const { teamId, team, chips: column, last: lastColumn } = stacks[j]!;
    const x = (j - (n - 1) / 2) * step;
    const base = zigzag && j % 2 === 0 ? DEPTH * scale : 0;
    const shapes = column.map((chip) => ({
      size: CHIP_SHAPE[chip.denom].size * scale,
      edge: CHIP_SHAPE[chip.denom].edge * scale,
    }));
    const last = shapes.at(-1)!;
    const lastHeight = last.size * FACE_RATIO + last.edge;
    // 下のチップの縁の厚みを足していく。高さに収まらなければ、段の間を詰める
    const edges = shapes.slice(0, -1).reduce((sum, shape) => sum + shape.edge, 0);
    const squeeze = edges > 0 ? Math.min(1, (budget.height - base - lastHeight) / edges) : 1;
    let y = base;
    column.forEach((chip, level) => {
      const shape = shapes[level]!;
      const [dx, turn] = noise(chip.key);
      placed.push({
        key: chip.key,
        denom: chip.denom,
        team,
        level,
        x: round(x + (dx - 0.5) * 2 * JITTER_X * scale),
        y: round(y),
        w: round(shape.size),
        h: round(shape.size * FACE_RATIO + shape.edge),
        rotation: round((turn - 0.5) * 2 * JITTER_DEG),
        pending: chip.pending,
      });
      y += shape.edge * squeeze;
    });
    const top = round(y - last.edge * squeeze + lastHeight);
    columns.push({
      key: `${teamId}:${column[0]!.key}`,
      teamId,
      team,
      x: round(x),
      y: round(base),
      w: round(STEP * scale),
      top,
      last: lastColumn,
    });
  }
  return { chips: placed, columns, total };
}
