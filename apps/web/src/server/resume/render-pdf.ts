import type { TailoredResume } from "@applier/shared";
import { join } from "node:path";
import PDFDocument from "pdfkit";

/** The top of the resume comes from the profile, not from anything written, so it is always right. */
export interface ResumeHeader {
  name: string;
  contact: { text: string; link?: string }[];
}

const PAGE = { width: 595.28, height: 841.89 };
const INK = "#1a1a1a";
const QUIET = "#4a4a4a";
/** From roomy to tight, stopping where the text would get hard to read. */
const SCALES = [1.06, 1.03, 1, 0.97, 0.94, 0.91, 0.88, 0.86];
const font = (name: string) => join(process.cwd(), "assets", "fonts", `SourceSans3_${name}.ttf`);

/** One column of real text in a plain order, which is what the systems that read resumes can follow. */
export async function renderResume(header: ResumeHeader, resume: TailoredResume): Promise<{ bytes: Uint8Array; pages: number }> {
  const sizes = [];
  for (const scale of SCALES) {
    const size = await draw(header, resume, scale);
    if (size.pages === 1) return size;
    sizes.push(size);
  }
  // Too much for one page at a readable size, so the roomiest that takes no more pages than it has to.
  const fewest = Math.min(...sizes.map((size) => size.pages));
  return sizes.find((size) => size.pages === fewest)!;
}

function draw(header: ResumeHeader, resume: TailoredResume, scale: number) {
  const margin = 44 * Math.min(1, scale + 0.02);
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: margin * 0.85, bottom: margin * 0.75, left: margin, right: margin },
    info: { Title: `${header.name} resume`, Author: header.name },
    lang: "en",
    bufferPages: true,
  });
  doc.registerFont("regular", font("400Regular")).registerFont("italic", font("400Regular_Italic")).registerFont("bold", font("600SemiBold"));
  const left = margin;
  const width = PAGE.width - margin * 2;
  const s = (n: number) => n * scale;
  const gap = s(0.4);

  const height = (text: string, size: number, w: number, face = "regular") => doc.font(face).fontSize(s(size)).heightOfString(text, { width: w, lineGap: gap });
  const room = (needed: number) => {
    if (doc.y + needed > PAGE.height - doc.page.margins.bottom) doc.addPage();
  };
  const write = (text: string, x: number, size: number, w: number, options: { face?: string; color?: string; link?: string } = {}) => {
    const { face = "regular", color = INK, link } = options;
    doc.font(face).fontSize(s(size)).fillColor(color).text(text, x, doc.y, { width: w, lineGap: gap, link: link ?? null });
  };
  /** A line with something set against the right margin, such as a date. */
  const pair = (l: string, r: string | null, size: number, face: string, color: string, link?: string) => {
    const rightWidth = r ? doc.font("regular").fontSize(s(size)).widthOfString(r) + 1 : 0;
    const w = width - (r ? rightWidth + 12 : 0);
    room(height(l, size, w, face));
    const y = doc.y;
    write(l, left, size, w, { face, color, link });
    const after = doc.y;
    if (r) doc.font("regular").fontSize(s(size)).fillColor(QUIET).text(r, left + width - rightWidth, y, { width: rightWidth + 1, lineBreak: false });
    doc.y = after;
  };

  doc.font("bold").fontSize(s(21)).fillColor(INK).text(header.name, left, doc.y, { width, align: "center" });
  doc.y += s(1);
  // Laid out by hand, because each part can be a link of its own.
  const separator = "  |  ";
  doc.font("regular").fontSize(s(9.6));
  const measure = (text: string) => doc.widthOfString(text);
  const rows: ResumeHeader["contact"][] = [[]];
  for (const item of header.contact) {
    const row = rows.at(-1)!;
    if (row.length && measure([...row, item].map((c) => c.text).join(separator)) > width) rows.push([item]);
    else row.push(item);
  }
  for (const row of rows) {
    let x = left + (width - measure(row.map((c) => c.text).join(separator))) / 2;
    const y = doc.y;
    row.forEach((item, index) => {
      if (index) {
        doc.fillColor(QUIET).text(separator, x, y, { lineBreak: false });
        x += measure(separator);
      }
      doc.fillColor(INK).text(item.text, x, y, { lineBreak: false, link: item.link ?? null });
      x += measure(item.text);
    });
    doc.y = y + s(13);
  }

  for (const section of resume.sections) {
    const opening = section.entries[0]?.bullets[0];
    room(s(66) + (opening ? height(opening.text, 10.1, width - s(11)) : 0));
    doc.y += s(8);
    doc.font("bold").fontSize(s(10.6)).fillColor(INK).text(section.title.toUpperCase(), left, doc.y, { width, characterSpacing: s(0.6) });
    const rule = doc.y + s(0.5);
    doc.moveTo(left, rule).lineTo(left + width, rule).lineWidth(0.6).strokeColor("#9a9a9a").stroke();
    doc.y = rule + s(4);

    section.entries.forEach((entry, index) => {
      if (index) doc.y += s(4.5);
      // A heading is no use alone at the bottom of a page.
      room(s(34) + (entry.bullets[0] ? height(entry.bullets[0].text, 10.1, width - s(11)) : 0));
      pair(entry.title, entry.dates, 10.6, "bold", INK, entry.link ?? undefined);
      if (entry.subtitle || entry.place) pair(entry.subtitle ?? "", entry.place, 10.1, "italic", QUIET);
      for (const bullet of entry.bullets) {
        const indent = s(11);
        room(height(bullet.text, 10.1, width - indent));
        const y = doc.y;
        doc.font("regular").fontSize(s(10.1)).fillColor(INK).text("•", left + s(2), y, { lineBreak: false });
        doc.y = y;
        write(bullet.text, left + indent, 10.1, width - indent);
        doc.y += s(0.6);
      }
    });
    for (const item of section.lines) {
      const text = `${item.label ? `${item.label}: ` : ""}${item.text}`;
      room(height(text, 10.1, width));
      if (item.label) {
        doc.font("bold").fontSize(s(10.1)).fillColor(INK).text(`${item.label}: `, left, doc.y, { width, lineGap: gap, continued: true });
        doc.font("regular").text(item.text, { width, lineGap: gap });
      } else write(item.text, left, 10.1, width);
      doc.y += s(0.6);
    }
  }

  const pages = doc.bufferedPageRange().count;
  return new Promise<{ bytes: Uint8Array; pages: number }>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve({ bytes: new Uint8Array(Buffer.concat(chunks)), pages }));
    doc.on("error", reject);
    doc.end();
  });
}
