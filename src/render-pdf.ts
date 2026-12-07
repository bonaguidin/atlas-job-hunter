import { PDFDocument, PDFFont, StandardFonts, rgb } from "pdf-lib";
import type { Block, Run } from "./resume-doc";

const PAGE_W = 612; // US Letter, points
const PAGE_H = 792;
const MARGIN_X = 46;
const MARGIN_Y = 40;
const TEXT_W = PAGE_W - 2 * MARGIN_X;
const BULLET_INDENT = 11;

/** Font sizes tried, largest first, until the resume fits one page. */
export const SIZES = [10.5, 10.25, 10, 9.75, 9.5, 9.25, 9];

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

/**
 * Standard PDF fonts only cover WinAnsi characters. Swap common ones that are
 * not, and drop anything else, so one stray symbol cannot fail the render.
 */
export function toWinAnsi(s: string, font: PDFFont): string {
  const swapped = s
    .replace(/[‐‑‒]/g, "-")
    .replace(/→/g, "->")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/ /g, " ");
  let out = "";
  for (const ch of swapped) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      // not encodable in WinAnsi: skip it
    }
  }
  return out;
}

const fontFor = (f: Fonts, r: Run) => (r.bold ? f.bold : r.italic ? f.italic : f.regular);

/** Splits runs into lines no wider than maxW, keeping each word's style. */
function wrapRuns(runs: Run[], f: Fonts, size: number, maxW: number): { text: string; font: PDFFont }[][] {
  const words: { text: string; font: PDFFont }[] = [];
  for (const r of runs) {
    const font = fontFor(f, r);
    // Keep spaces attached to the word before them so mixed-style runs join cleanly.
    for (const w of toWinAnsi(r.text, font).match(/\S+\s*|\s+/g) ?? []) words.push({ text: w, font });
  }
  const lines: { text: string; font: PDFFont }[][] = [];
  let line: { text: string; font: PDFFont }[] = [];
  let width = 0;
  for (const w of words) {
    const wWidth = w.font.widthOfTextAtSize(w.text, size);
    const trimmed = w.font.widthOfTextAtSize(w.text.trimEnd(), size);
    if (line.length && width + trimmed > maxW) {
      lines.push(line);
      line = [];
      width = 0;
      if (!w.text.trim()) continue;
    }
    line.push(w);
    width += wWidth;
  }
  if (line.length) lines.push(line);
  return lines;
}

interface Op {
  (page: import("pdf-lib").PDFPage, y: number): void;
}

/**
 * Lays the blocks out at one font size. Returns the drawing operations with
 * their y positions and the y where the content ends.
 */
function layout(blocks: Block[], f: Fonts, size: number) {
  const lead = size * 1.22;
  const ops: { y: number; draw: Op }[] = [];
  let y = PAGE_H - MARGIN_Y;
  const ink = rgb(0.1, 0.1, 0.1);
  const accent = rgb(0.16, 0.26, 0.42);

  for (const b of blocks) {
    if (b.kind === "name") {
      const s = size + 8;
      y -= s;
      const w = f.bold.widthOfTextAtSize(b.text, s);
      const yy = y;
      ops.push({ y: yy, draw: (p, yy) => p.drawText(toWinAnsi(b.text, f.bold), { x: (PAGE_W - w) / 2, y: yy, size: s, font: f.bold, color: accent }) });
      y -= 4;
    } else if (b.kind === "contact") {
      const s = size - 1;
      const text = toWinAnsi(b.text, f.regular);
      y -= s * 1.25;
      const w = f.regular.widthOfTextAtSize(text, s);
      const yy = y;
      ops.push({ y: yy, draw: (p, yy) => p.drawText(text, { x: (PAGE_W - w) / 2, y: yy, size: s, font: f.regular, color: ink }) });
    } else if (b.kind === "heading") {
      const s = size + 0.5;
      y -= size * 0.9 + s;
      const yy = y;
      const text = toWinAnsi(b.text.toUpperCase(), f.bold);
      ops.push({
        y: yy,
        draw: (p, yy) => {
          p.drawText(text, { x: MARGIN_X, y: yy, size: s, font: f.bold, color: accent });
          p.drawLine({ start: { x: MARGIN_X, y: yy - 3 }, end: { x: PAGE_W - MARGIN_X, y: yy - 3 }, thickness: 0.6, color: accent });
        },
      });
      y -= 5;
    } else if (b.kind === "role") {
      y -= lead + 1;
      const yy = y;
      const left = toWinAnsi(b.left, f.bold);
      const right = toWinAnsi(b.right, f.regular);
      const rw = f.regular.widthOfTextAtSize(right, size);
      ops.push({
        y: yy,
        draw: (p, yy) => {
          p.drawText(left, { x: MARGIN_X, y: yy, size, font: f.bold, color: ink });
          p.drawText(right, { x: PAGE_W - MARGIN_X - rw, y: yy, size, font: f.regular, color: ink });
        },
      });
      y -= lead;
      const y2 = y;
      const sub = toWinAnsi(b.sub, f.italic);
      ops.push({ y: y2, draw: (p, y2) => p.drawText(sub, { x: MARGIN_X, y: y2, size, font: f.italic, color: ink }) });
    } else {
      const indent = b.kind === "bullet" ? BULLET_INDENT : 0;
      const lines = wrapRuns(b.runs, f, size, TEXT_W - indent);
      y -= b.kind === "bullet" ? 1.5 : 0;
      lines.forEach((line, i) => {
        y -= lead;
        const yy = y;
        ops.push({
          y: yy,
          draw: (p, yy) => {
            if (i === 0 && b.kind === "bullet") p.drawText("•", { x: MARGIN_X + 2, y: yy, size, font: f.regular, color: ink });
            let x = MARGIN_X + indent;
            for (const w of line) {
              p.drawText(w.text, { x, y: yy, size, font: w.font, color: ink });
              x += w.font.widthOfTextAtSize(w.text, size);
            }
          },
        });
      });
    }
  }
  return { ops, bottom: y };
}

export interface PdfResult {
  bytes: Uint8Array;
  pages: number;
  fontSize: number;
  /** Lines of overflow at the smallest size; 0 when it fits on one page. */
  overflowLines: number;
}

/** Renders the resume, shrinking the font until it fits one page. */
export async function renderPdf(blocks: Block[], title = "Resume"): Promise<PdfResult> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator("Job Radar");
  const f: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };

  let size = SIZES[0];
  let chosen = layout(blocks, f, size);
  for (const s of SIZES) {
    size = s;
    chosen = layout(blocks, f, s);
    if (chosen.bottom >= MARGIN_Y) break;
  }
  if (chosen.bottom < MARGIN_Y) {
    // Too long even at the smallest size: flow onto a second page and say so.
    const overflow = Math.ceil((MARGIN_Y - chosen.bottom) / (size * 1.22));
    return renderSpilled(blocks, size, title, overflow);
  }
  const page = doc.addPage([PAGE_W, PAGE_H]);
  for (const op of chosen.ops) op.draw(page, op.y);
  return { bytes: await doc.save(), pages: 1, fontSize: size, overflowLines: 0 };
}

/** Fallback for content that is too long even at the smallest size: plain multi-page flow. */
async function renderSpilled(blocks: Block[], size: number, title: string, overflow: number): Promise<PdfResult> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const f: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  const { ops } = layout(blocks, f, size);
  const usable = PAGE_H - 2 * MARGIN_Y;
  const pages = [doc.addPage([PAGE_W, PAGE_H])];
  for (const op of ops) {
    const idx = Math.max(0, Math.floor((PAGE_H - MARGIN_Y - op.y) / usable));
    while (pages.length <= idx) pages.push(doc.addPage([PAGE_W, PAGE_H]));
    op.draw(pages[idx], op.y + idx * usable);
  }
  return { bytes: await doc.save(), pages: pages.length, fontSize: size, overflowLines: overflow };
}
