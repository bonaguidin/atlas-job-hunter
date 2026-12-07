import {
  AlignmentType,
  BorderStyle,
  Document,
  LevelFormat,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
} from "docx";
import type { Block } from "./resume-doc";

const ACCENT = "2A436B";
const FONT = "Calibri";

/**
 * Word version of the same resume, for hand edits. Uses the font size the PDF
 * settled on, so the two match closely (Word's own line breaks may differ a little).
 */
export async function renderDocx(blocks: Block[], fontSizePt: number, title = "Resume"): Promise<Uint8Array> {
  const half = (pt: number) => Math.round(pt * 2); // docx sizes are half-points
  const body = half(fontSizePt + 0.5); // Calibri runs smaller than Helvetica
  const children: Paragraph[] = [];

  for (const b of blocks) {
    if (b.kind === "name") {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 40 },
          children: [new TextRun({ text: b.text, bold: true, size: half(fontSizePt + 8), color: ACCENT })],
        }),
      );
    } else if (b.kind === "contact") {
      children.push(
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: b.text, size: body - 2 })] }),
      );
    } else if (b.kind === "heading") {
      children.push(
        new Paragraph({
          spacing: { before: 140, after: 60 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: ACCENT, space: 1 } },
          children: [new TextRun({ text: b.text.toUpperCase(), bold: true, size: body + 1, color: ACCENT })],
        }),
      );
    } else if (b.kind === "role") {
      children.push(
        new Paragraph({
          spacing: { before: 60 },
          tabStops: [{ type: TabStopType.RIGHT, position: 12240 - 2 * 690 }],
          children: [new TextRun({ text: b.left, bold: true, size: body }), new TextRun({ text: `\t${b.right}`, size: body })],
        }),
        new Paragraph({ children: [new TextRun({ text: b.sub, italics: true, size: body })] }),
      );
    } else {
      children.push(
        new Paragraph({
          ...(b.kind === "bullet" ? { numbering: { reference: "dots", level: 0 } } : {}),
          spacing: { after: 20 },
          children: b.runs.map((r) => new TextRun({ text: r.text, bold: r.bold, italics: r.italic, size: body })),
        }),
      );
    }
  }

  const doc = new Document({
    title,
    creator: "Job Radar",
    styles: { default: { document: { run: { font: FONT, size: body } } } },
    numbering: {
      config: [
        {
          reference: "dots",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "•",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 220, hanging: 180 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 800, bottom: 800, left: 690, right: 690 } } },
        children,
      },
    ],
  });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
