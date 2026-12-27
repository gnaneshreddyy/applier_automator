import { getDocumentProxy } from "unpdf";

export interface Line {
  text: string;
  /** Left and right edge, and font size, in points. */
  x: number;
  end: number;
  size: number;
  /** Distance from the top of the page as a share of its height, for telling the header from the body. */
  depth: number;
  page: number;
  /** Which column of the page, in reading order. Always 0 without a sidebar. */
  column: number;
}

export interface PdfText {
  lines: Line[];
  links: { url: string; page: number; depth: number }[];
}

interface Piece {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

const MAX_PAGES = 8;

/** Text in reading order, one entry per printed line, plus the links behind it. */
export async function readPdf(bytes: Uint8Array): Promise<PdfText> {
  // The reader takes ownership of the memory it is given, so it gets a copy.
  const pdf = await getDocumentProxy(bytes.slice(), { verbosity: 0 });
  const lines: Line[] = [];
  const links: PdfText["links"] = [];
  try {
    for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES); number++) {
      const page = await pdf.getPage(number);
      const [left, bottom, right, top] = page.view as [number, number, number, number];
      const height = top - bottom;
      const depthOf = (y: number) => 1 - (y - bottom) / height;

      const pieces: Piece[] = [];
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , c, d, x, y] = item.transform as number[];
        pieces.push({ text: item.str, x: x!, y: y!, width: item.width, size: Math.hypot(c!, d!) || item.height || 10 });
      }
      for (const [column, inColumn] of splitColumns(pieces, left, right).entries()) {
        for (const row of toRows(inColumn)) lines.push({ ...joinRow(row), depth: depthOf(row[0]!.y), page: number, column });
      }
      for (const note of await page.getAnnotations()) {
        const url: unknown = note.url ?? note.unsafeUrl;
        if (typeof url === "string") links.push({ url, page: number, depth: depthOf((note.rect as number[])[3]!) });
      }
    }
  } finally {
    await pdf.cleanup();
  }
  return { lines, links };
}

function toRows(pieces: Piece[]) {
  const rows: Piece[][] = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1);
    // Bullets and small capitals sit slightly off the line they belong to.
    if (row && Math.abs(row[0]!.y - piece.y) < Math.max(row[0]!.size, piece.size) * 0.45) row.push(piece);
    else rows.push([piece]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

function joinRow(row: Piece[]) {
  let text = "";
  let end = row[0]!.x;
  for (const piece of row) {
    const gap = piece.x - end;
    // A wide gap is a layout break, such as a date set against the right margin.
    if (text) text += gap > piece.size * 2 ? "  " : gap > piece.size * 0.15 && !text.endsWith(" ") ? " " : "";
    text += piece.text;
    end = piece.x + piece.width;
  }
  return { text: text.replace(/\u00a0/g, " ").trimEnd(), x: row[0]!.x, end, size: Math.max(...row.map((p) => p.size)) };
}

/** Text printed without a real break in it. Many programs store every word, or every letter, separately. */
function toRuns(row: Piece[]) {
  const runs: { x: number; end: number }[] = [];
  for (const piece of row) {
    const last = runs.at(-1);
    if (last && piece.x - last.end < piece.size) last.end = Math.max(last.end, piece.x + piece.width);
    else runs.push({ x: piece.x, end: piece.x + piece.width });
  }
  return runs;
}

/** Lines of a column start at the same place. Dates and places on the right margin end at the same place instead. */
function isColumn(runs: { x: number; end: number }[]) {
  const agreeing = (places: number[]) => Math.max(...places.map((x) => places.filter((other) => Math.abs(other - x) < 3).length));
  const starts = agreeing(runs.map((r) => r.x));
  return starts >= runs.length * 0.4 && starts > agreeing(runs.map((r) => r.end));
}

/**
 * Finds a sidebar layout and returns its columns one after the other. Without this, a line from the sidebar
 * would be glued to whatever happens to be beside it. Dates on the right margin are not a column: there, the
 * other lines run across the gap.
 */
function splitColumns(pieces: Piece[], left: number, right: number): Piece[][] {
  const rows = toRows(pieces);
  if (rows.length < 12) return [pieces];
  const width = right - left;
  const runs = rows.map(toRuns);
  let best: { x: number; crossing: number } | undefined;

  for (let x = left + width * 0.22; x <= left + width * 0.78; x += 3) {
    let [crossing, onLeft] = [0, 0];
    const besides: { x: number; end: number }[] = [];
    for (const row of runs) {
      if (row.some((r) => r.x < x - 2 && r.end > x + 2)) crossing++;
      else {
        if (row.some((r) => r.end <= x + 2)) onLeft++;
        const first = row.find((r) => r.x >= x - 2);
        if (first) besides.push(first);
      }
    }
    const isGutter = crossing <= rows.length * 0.12 && onLeft >= rows.length * 0.25 && besides.length >= rows.length * 0.25 && isColumn(besides);
    if (isGutter && (!best || crossing < best.crossing)) best = { x, crossing };
  }
  if (!best) return [pieces];

  // Full-width rows above the columns, usually the name, stay first.
  const { x } = best;
  const lastFull = runs.findLastIndex((row, index) => row.some((r) => r.x < x - 2 && r.end > x + 2) && index < rows.length * 0.25);
  const header = rows.slice(0, lastFull + 1).flat();
  const body = rows.slice(lastFull + 1).flat();
  return [header, body.filter((p) => p.x + p.width / 2 < x), body.filter((p) => p.x + p.width / 2 >= x)].filter((c) => c.length);
}
