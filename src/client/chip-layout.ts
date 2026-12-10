/**
 * カードに積むチップの置き方（純粋な関数）。賭けた額を数字でなく、チップの山の高さ、列の数、広がりで見せる。
 *
 * 1. チームごとに、置いた順に下から積む。1回の賭け（1枚のチップ）は、額面ごとの枚数（SHOWN）の絵を重ねて見せる。
 *    10 は1枚、100 は3枚の低い山、500 は6枚の塔。大きい額面ほど厚く大きい。
 * 2. チームの持ち分（カードの列をチームで分けた数 × 1列の段数）を超えたら、いちばん小さい額面の古いチップから
 *    大きい額面に両替する（カジノの色替え。1000 と 5000 は見せるだけの金のチップ）。返事待ちのチップは両替しない。
 *    両替しても収まらなければ、段の間を詰めて高さに収める。
 * 3. 列は下から埋め、段数に達したら隣の列へ移る。置き足しても前のチップは動かない（両替と列が増えたときだけ動く）。
 * 4. 列はチームの並び順に、カードの左下の角から右下の角まで散らして立てる（カードの横の辺から少しはみ出す）。
 *    4列からは奥と手前に互い違いに置き、チップを小さくして、上限の5チームでもカードの幅に収める（少し重なる）。
 *    奥の列は床から DEPTH だけ上に立てる。縮めたときは、チップの大きさも奥の高さも揺らぎの幅も同じ割合で縮める。
 * 5. チームの賭けが 1000 以上になったら、足もとに寝かせたチップと金貨を散らす（飾り。額には数えない）。寝かせたチップは
 *    100 のチップ、金貨はその 0.9 倍の大きさ。チームの最初の列から 0.35〜0.65 離して左右に2つずつ置き、カードの端から
 *    はみ出す分だけ端に沿わせる。
 * 6. 位置と傾きの小さな揺らぎは opId（散らすものはチーム）から決める（FNV-1a）。同じ入力なら、いつも同じ置き方になる。
 *    チップは列から横に ±JITTER_X、傾きは ±JITTER_DEG、散らすものは ±20 度まで揺らす。
 * 7. 飛んでくるチップの行き先として、指定したチームの次のチップが積まれる場所を返す。まだ山がなければ、
 *    そのチームのチップを1枚置いたときに立つ列の足もと（置いたあとに山が現れる場所）。
 *
 * 長さの単位は 100 のチップの直径。x はカードの真ん中から右へ、y は山の床（カードの下の辺より少し下）から上へ。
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
/** 斜め上から見たチップ1枚の高さ（上の面の楕円と縁の厚み）。`scale` は列の数で縮めた大きさ。 */
export const chipHeight = (denom: Denom, scale = 1): number =>
  (CHIP_SHAPE[denom].size * FACE_RATIO + CHIP_SHAPE[denom].edge) * scale;

/** 1枚のチップ（1回の賭け）を、何枚の絵を重ねて見せるか。飛ぶチップの数も同じ（effects/flight.ts）。 */
export const SHOWN: Record<Denom, number> = { 10: 1, 50: 2, 100: 3, 500: 6, 1000: 8, 5000: 10 };

/** 両替: この額面がこの枚数たまったら、1つ上の額面1枚にする。 */
const COLOUR_UP: Partial<Record<Denom, { count: number; to: Denom }>> = {
  10: { count: 5, to: 50 },
  50: { count: 2, to: 100 },
  100: { count: 5, to: 500 },
  500: { count: 2, to: 1000 },
  1000: { count: 5, to: 5000 },
};

type Budget = {
  /** カードに並べられる列の数（全チームで）。 */
  columns: number;
  /** 1チームが広がってよい列の数。 */
  teamColumns: number;
  /** 1列に積む絵の枚数。 */
  levels: number;
  /** カードの幅（チップの直径はカードの幅をこれで割った大きさ。ChipPile が styles の --pile-card に渡す）。 */
  card: number;
  /** 列を並べてよい幅（カードの幅に、左右のはみ出しを足した幅）と、床から積んでよい高さ。 */
  width: number;
  height: number;
};

/**
 * カード1枚の山の広さ。カードの下の帯（styles の .pile）の高さは height から床の沈み（--pile-sink）を引いた分で、
 * 文字はその上に置くので、チップは文字に重ならない。card と height は ChipPile が styles の --pile-card と --pile-height に渡す。
 */
export const CARD_BUDGET: Budget = { columns: 8, teamColumns: 3, levels: 8, card: 2.5, width: 3.1, height: 2.15 };

/** 奥の段の高さと、揺らぎの幅。 */
const DEPTH = 0.3;
const JITTER_X = 0.05;
const JITTER_DEG = 5;
const MAX_SIZE = CHIP_SHAPE[5000].size;
/** 足もとに散らすもの（寝かせたチップと金貨）の数を決める、チームの賭けの額。 */
const LOOSE_AT = [1000, 2000, 5000];
/** 散らすものを置く床からの深さの上限（手前に、床より少し下まではみ出す）。 */
export const LOOSE_DROP = 0.2;

export type PileChip = { opId: string; teamId: string; amount: number; pending: boolean };
type PlacedChip = {
  key: string;
  /** 元のチップ（置いたときの opId か、両替した印）と、その何枚目の絵か。 */
  unit: string;
  part: number;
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
type PileColumn = {
  key: string;
  teamId: string;
  team: number;
  x: number;
  y: number;
  w: number;
  top: number;
  last: boolean;
};
/** 足もとに散らすもの。寝かせたチップ（chip、高さ h）か金貨（coin、高さは絵の比で styles が決める）。 */
type LooseItem = { key: string; team: number; x: number; y: number; w: number; rotation: number } & (
  | { kind: "chip"; h: number }
  | { kind: "coin" }
);
/** 飛んでくるチップの行き先（x と、床からの高さ y）。 */
type Landing = { x: number; y: number };
export type PileLayout = {
  chips: PlacedChip[];
  columns: PileColumn[];
  loose: LooseItem[];
  total: number;
  /** いちばん多く賭けたチームの色の番号。賭けがない、いちばん多いチームが並んだ、並びにないチームなら -1。 */
  lead: number;
  /** `layoutPile` の `landingTeam` の、次のチップが積まれる場所。 */
  landing?: Landing;
};

type Stacked = { key: string; denom: Denom; pending: boolean };
/** 積んだ絵の枚数。 */
const shownCount = (stack: readonly Stacked[]) => stack.reduce((sum, chip) => sum + SHOWN[chip.denom], 0);

/** いちばん小さい額面で枚数のそろった古いチップを、1回だけ両替する。両替できなければ false。 */
function colourUp(stack: Stacked[]): boolean {
  for (const denom of DENOMS) {
    const rule = COLOUR_UP[denom];
    const picked: number[] = [];
    for (const [i, chip] of stack.entries()) {
      if (rule && chip.denom === denom && !chip.pending && picked.length < rule.count) picked.push(i);
    }
    if (rule && picked.length >= rule.count) {
      // 両替したチップは、いちばん古いチップのあった段に置く
      const [first, ...rest] = picked as [number, ...number[]];
      stack[first] = { key: `${stack[first]!.key}>${rule.to}`, denom: rule.to, pending: false };
      for (const i of rest.toReversed()) stack.splice(i, 1);
      return true;
    }
  }
  return false;
}

const TWO_16 = 2 ** 16;
const TWO_32 = 2 ** 32;

/** 32 ビットの符号なしの数にする（Math.imul の結果は符号つき）。 */
const unsigned = (value: number): number => ((value % TWO_32) + TWO_32) % TWO_32;

/** 0〜255 の2つの数の排他的論理和（桁ごとに比べて、違う桁だけ足す）。 */
function xorByte(left: number, right: number): number {
  let out = 0;
  for (let bit = 1; bit <= 128; bit *= 2) {
    if (Math.floor(left / bit) % 2 !== Math.floor(right / bit) % 2) out += bit;
  }
  return out;
}

/** 0〜255 の2つの数の排他的論理和の表（`left * 256 + right` の場所）。毎回桁ごとに比べると遅いので、先に作っておく。 */
const XOR_BYTES = Uint8Array.from({ length: 256 * 256 }, (_, i) => xorByte(Math.floor(i / 256), i % 256));

/** 符号なし 32 ビットの数と、UTF-16 の単位（16 ビット）の排他的論理和。上の 16 ビットはそのまま。 */
function xorUnit(hash: number, unit: number): number {
  const low = hash % TWO_16;
  const mixed =
    XOR_BYTES[(low % 256) * 256 + (unit % 256)]! +
    256 * XOR_BYTES[Math.floor(low / 256) * 256 + Math.floor(unit / 256)]!;
  return hash - low + mixed;
}

/** 文字列を UTF-16 の単位に分ける（BMP の外の文字はサロゲートペアの2つになる）。 */
function utf16Units(text: string): number[] {
  const units: number[] = [];
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0;
    if (point < 0x1_00_00) {
      units.push(point);
    } else {
      const offset = point - 0x1_00_00;
      units.push(0xd8_00 + Math.floor(offset / 0x4_00), 0xdc_00 + (offset % 0x4_00));
    }
  }
  return units;
}

/**
 * 文字列から決まる 0〜1 の数を2つ（FNV-1a）。UTF-16 の単位ごとに混ぜ、32 ビットの結果の下と上の 16 ビットを取り出す
 * （code point ごとに混ぜると、サロゲートペアの文字で置き場所が今と変わる）。
 */
export function noise(text: string): [number, number] {
  let hash = 0x81_1c_9d_c5;
  for (const unit of utf16Units(text)) hash = unsigned(Math.imul(xorUnit(hash, unit), 0x01_00_01_93));
  return [(hash % TWO_16) / 0xff_ff, Math.floor(hash / TWO_16) / 0xff_ff];
}

/** 置き場所を小数3桁に丸める（同じ入力で同じ数にし、styles に渡す文字を短くする）。 */
export const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * カード1枚に置かれたチップ（置いた順）を、描く順に並べた置き場所にする。
 * `landingTeam` を渡すと、そのチームの次のチップが積まれる場所（`landing`）も返す。
 */
// 積む、列に分ける、散らす、を上から順に1つの関数で書く。割ると、前の段で決めた値（縮め方、列の位置）を
// 次の段へ引数で渡し直すことになり、置き方の順番が追えなくなる。目印（landingOf）は置き終えた列だけから決まるので分ける
export function layoutPile(chips: readonly PileChip[], teamIds: readonly string[], landingTeam?: string): PileLayout {
  const byTeam = Map.groupBy(chips, (chip) => chip.teamId);
  const total = chips.reduce((sum, chip) => sum + chip.amount, 0);
  // 並びにないチーム（届いたばかり）は最後に置く
  const colourOf = (teamId: string) => (teamIds.includes(teamId) ? teamIds.indexOf(teamId) : teamIds.length);
  const teams = [...byTeam.keys()].toSorted((a, b) => colourOf(a) - colourOf(b));
  const share = Math.max(1, Math.min(CARD_BUDGET.teamColumns, Math.floor(CARD_BUDGET.columns / teams.length)));

  // チームごとに積んで、絵の1枚ずつにして、列に分ける
  type Part = Stacked & { part: number };
  // 絵の1枚ずつの名前。1枚目は元のチップの名前のまま（飛んできたチップの着く先を data-key で探す）
  const partKey = (chip: Part) => (chip.part === 0 ? chip.key : `${chip.key}#${chip.part}`);
  const stacks = teams.flatMap((teamId) => {
    const stack: Stacked[] = [];
    for (const chip of byTeam.get(teamId)!) {
      stack.push({ key: chip.opId, denom: chip.amount as Denom, pending: chip.pending });
      while (shownCount(stack) > share * CARD_BUDGET.levels && colourUp(stack));
    }
    const parts: Part[] = stack.flatMap((chip) =>
      Array.from({ length: SHOWN[chip.denom] }, (_, part) => ({ ...chip, part })),
    );
    const count = Math.min(share, Math.ceil(parts.length / CARD_BUDGET.levels));
    const perColumn = Math.max(CARD_BUDGET.levels, Math.ceil(parts.length / count));
    return Array.from({ length: count }, (_, columnIndex) => ({
      teamId,
      team: colourOf(teamId),
      parts: parts.slice(columnIndex * perColumn, (columnIndex + 1) * perColumn),
      last: columnIndex === count - 1,
    }));
  });

  // 列を左下の角から右下の角まで散らす。4列からは偶数番目を奥、奇数番目を手前に置き、奥から描く
  const n = stacks.length;
  const zigzag = n > 3;
  const scale = Math.min(1, Math.max(0.6, 5 / (n + 2)));
  // 丸めの分だけ内に寄せる
  const edge = CARD_BUDGET.width / 2 - (MAX_SIZE / 2 + JITTER_X) * scale - 0.002;
  const xOf = (j: number) => (n > 1 ? -edge + (2 * edge * j) / (n - 1) : -edge);
  const order = stacks.map((_, j) => j);
  if (zigzag) order.sort((a, b) => (a % 2) - (b % 2));

  const placed: PlacedChip[] = [];
  const columns: PileColumn[] = [];
  for (const j of order) {
    const { teamId, team, parts, last: lastColumn } = stacks[j]!;
    const x = xOf(j);
    const base = zigzag && j % 2 === 0 ? DEPTH * scale : 0;
    const shapes = parts.map((chip) => ({
      size: CHIP_SHAPE[chip.denom].size * scale,
      edge: CHIP_SHAPE[chip.denom].edge * scale,
      height: chipHeight(chip.denom, scale),
    }));
    const last = shapes.at(-1)!;
    // 下のチップの縁の厚みを足していく。高さに収まらなければ、段の間を詰める。
    // いちばん上の絵だけでなく、どの絵も収まるように詰める（薄いチップのすぐ下の厚いチップがはみ出さないように）。
    // 置き場所と高さをそれぞれ丸めるので、その分だけ低く収める
    const room = CARD_BUDGET.height - base - 0.001;
    let below = 0;
    let squeeze = 1;
    for (const shape of shapes) {
      if (below > 0) squeeze = Math.min(squeeze, (room - shape.height) / below);
      below += shape.edge;
    }
    let y = base;
    for (const [level, chip] of parts.entries()) {
      const shape = shapes[level]!;
      const key = partKey(chip);
      const [dx, turn] = noise(key);
      placed.push({
        key,
        unit: chip.key,
        part: chip.part,
        denom: chip.denom,
        team,
        level,
        x: round(x + (dx - 0.5) * 2 * JITTER_X * scale),
        y: round(y),
        w: round(shape.size),
        h: round(shape.height),
        rotation: round((turn - 0.5) * 2 * JITTER_DEG),
        pending: chip.pending,
      });
      y += shape.edge * squeeze;
    }
    const top = round(y - last.edge * squeeze + last.height);
    columns.push({
      // 1枚のチップの絵が2列に分かれることがあるので、列の名前は列の最初の絵の名前から作る
      key: `${teamId}:${partKey(parts[0]!)}`,
      teamId,
      team,
      x: round(x),
      y: round(base),
      w: round(MAX_SIZE * scale),
      top,
      last: lastColumn,
    });
  }

  // 足もとに散らすもの。チームの最初の列の前に、額に応じて寝かせたチップと金貨を置く
  const stakes = teams.map((teamId) => byTeam.get(teamId)!.reduce((sum, chip) => sum + chip.amount, 0));
  const loose = teams.flatMap((teamId, t): LooseItem[] => {
    const count = LOOSE_AT.filter((at) => stakes[t]! >= at).length;
    // チームの最初の列（どのチームにも1列はある）
    const home = xOf(stacks.findIndex((stack) => stack.teamId === teamId));
    return Array.from({ length: count * 2 }, (_, i) => {
      const key = `${teamId}:loose${i}`;
      const [a, b] = noise(key);
      const chip = i % 2 === 0;
      const size = (chip ? CHIP_SHAPE[100].size : 0.9) * scale;
      const reach = CARD_BUDGET.width / 2 - size / 2 - 0.002;
      const item = {
        key,
        team: colourOf(teamId),
        x: round(Math.max(-reach, Math.min(reach, home + (i % 4 < 2 ? 1 : -1) * (0.35 + 0.3 * a) * scale))),
        y: round(-LOOSE_DROP * b),
        w: round(size),
        rotation: round((a - 0.5) * 40),
      };
      return chip ? { ...item, kind: "chip", h: round(chipHeight(100, scale)) } : { ...item, kind: "coin" };
    });
  });

  // いちばん多く賭けたチーム（1チームだけのとき）
  const top = Math.max(0, ...stakes);
  const leaders = teams.filter((_, t) => stakes[t] === top);
  const lead = leaders.length === 1 ? teamIds.indexOf(leaders[0]!) : -1;

  const landing = landingTeam === undefined ? undefined : landingOf(landingTeam, columns, chips, teamIds);
  return { chips: placed, columns, loose, total, lead, landing };
}

/**
 * `teamId` の次のチップが積まれる場所。そのチームの最後の列のいちばん上の端。山がなければ、1枚置いてみたときに立つ列の足もと。
 */
function landingOf(
  teamId: string,
  columns: readonly PileColumn[],
  chips: readonly PileChip[],
  teamIds: readonly string[],
): Landing {
  const column = columns.find((each) => each.teamId === teamId && each.last);
  if (column) return { x: column.x, y: column.top };
  const probe = { opId: "landing", teamId, amount: 10, pending: true };
  const home = layoutPile([...chips, probe], teamIds).columns.find((each) => each.teamId === teamId)!;
  return { x: home.x, y: home.y };
}
