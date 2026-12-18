import type { ResumeDoc } from "./resume-doc.ts";

/**
 * A resume as a real, text-based PDF (not a picture), so applicant tracking
 * systems can read it. Uses the built-in Helvetica fonts, so nothing is
 * embedded and the file stays small. Characters outside Windows-1252 become "?".
 */

// Glyph widths (per 1000 units) for character codes 32 to 126, from the Adobe metrics.
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667,
  611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889,
  611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// Unicode characters that Windows-1252 places in 0x80-0x9F.
const CP1252: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89,
  0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

function encode(s: string): number[] {
  const out: number[] = [];
  for (const ch of s.normalize("NFC")) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x20 && c <= 0x7e) out.push(c);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else if (CP1252[c]) out.push(CP1252[c]!);
    else if (c === 0x09 || c === 0x0a) out.push(0x20);
    else out.push(0x3f);
  }
  return out;
}

function width(codes: number[], bold: boolean, size: number): number {
  const table = bold ? BOLD : REGULAR;
  let w = 0;
  for (const c of codes) w += c >= 32 && c <= 126 ? table[c - 32]! : c === 0x95 ? 350 : 556;
  return (w * size) / 1000;
}

const pdfString = (codes: number[]) =>
  "(" +
  codes
    .map((c) => (c === 0x28 || c === 0x29 || c === 0x5c ? "\\" + String.fromCharCode(c) : c < 0x20 || c > 0x7e ? "\\" + c.toString(8).padStart(3, "0") : String.fromCharCode(c)))
    .join("") +
  ")";

/** Split text into lines that fit `max` points. Long words are broken if they must be. */
function wrap(text: string, bold: boolean, size: number, max: number): number[][] {
  const words = encode(text.replace(/\s+/g, " ").trim()).reduce<number[][]>(
    (acc, c) => {
      if (c === 0x20) acc.push([]);
      else acc[acc.length - 1]!.push(c);
      return acc;
    },
    [[]],
  ).filter((w) => w.length);
  const lines: number[][] = [];
  let line: number[] = [];
  for (let word of words) {
    while (width(word, bold, size) > max) {
      let n = word.length;
      while (n > 1 && width(word.slice(0, n), bold, size) > max) n--;
      if (line.length) lines.push(line);
      lines.push(word.slice(0, n));
      line = [];
      word = word.slice(n);
    }
    const candidate = line.length ? [...line, 0x20, ...word] : word;
    if (width(candidate, bold, size) <= max) line = candidate;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54; // 0.75 inch
const TEXT_W = PAGE_W - 2 * MARGIN;
const ACCENT = "0.122 0.227 0.373"; // #1F3A5F
const GREY = "0.27 0.27 0.27";

/** Render a resume as a PDF. */
export function resumePdf(doc: ResumeDoc): Buffer {
  const pages: string[][] = [[]];
  let y = PAGE_H - MARGIN;
  const ops = () => pages[pages.length - 1]!;
  const ensure = (h: number) => {
    if (y - h < MARGIN) {
      pages.push([]);
      y = PAGE_H - MARGIN;
    }
  };
  const text = (codes: number[], x: number, size: number, bold: boolean, color = "0 0 0") => {
    ops().push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${color} rg ${x.toFixed(2)} ${y.toFixed(2)} Td ${pdfString(codes)} Tj ET`);
  };
  const paragraph = (s: string, size: number, bold: boolean, opts: { indent?: number; color?: string; lead?: number; after?: number } = {}) => {
    const indent = opts.indent ?? 0;
    const lead = opts.lead ?? size * 1.3;
    for (const line of wrap(s, bold, size, TEXT_W - indent)) {
      ensure(lead);
      y -= lead;
      text(line, MARGIN + indent, size, bold, opts.color);
    }
    y -= opts.after ?? 0;
  };

  paragraph(doc.name, 18, true, { lead: 22, after: 2 });
  if (doc.contact.length) paragraph(doc.contact.join("  |  "), 9.5, false, { color: GREY, after: 4 });
  if (doc.headline) paragraph(doc.headline, 11.5, true, { color: ACCENT, after: 4 });
  if (doc.summary) paragraph(doc.summary, 10, false, { after: 2 });

  for (const s of doc.sections) {
    if (s.title) {
      ensure(40); // keep a heading with at least a little of what follows it
      y -= 12;
      paragraph(s.title.toUpperCase(), 10.5, true, { color: ACCENT, lead: 13 });
      y -= 3;
      ops().push(`${ACCENT} RG 0.8 w ${MARGIN} ${y.toFixed(2)} m ${PAGE_W - MARGIN} ${y.toFixed(2)} l S`);
      y -= 2;
    } else {
      y -= 10;
    }
    if (s.kind === "entries") {
      for (const e of s.entries) {
        ensure(30);
        y -= 5;
        const dates = e.dates ? encode(e.dates) : [];
        const dw = dates.length ? width(dates, false, 10) + 12 : 0;
        const head = wrap(e.heading, true, 10.5, TEXT_W - dw);
        head.forEach((line, i) => {
          ensure(13.5);
          y -= 13.5;
          text(line, MARGIN, 10.5, true);
          if (i === 0 && dates.length) text(dates, PAGE_W - MARGIN - width(dates, false, 10), 10, false, GREY);
        });
        if (e.sub) paragraph(e.sub, 10, false, { color: GREY, after: 1 });
        for (const b of e.bullets) {
          const lines = wrap(b, false, 10, TEXT_W - 14);
          lines.forEach((line, i) => {
            ensure(12.8);
            y -= 12.8;
            if (i === 0) text([0x95], MARGIN + 3, 10, false);
            text(line, MARGIN + 14, 10, false);
          });
        }
      }
    } else if (s.kind === "skills") {
      for (const g of s.groups) {
        const label = encode(`${g.name}: `);
        const lw = width(label, true, 10);
        const lines = wrap(g.skills.join(", "), false, 10, TEXT_W - lw);
        lines.forEach((line, i) => {
          ensure(13);
          y -= 13;
          if (i === 0) text(label, MARGIN, 10, true);
          text(line, MARGIN + lw, 10, false);
        });
      }
    } else {
      for (const l of s.lines) paragraph(l, s.spaced ? 10.5 : 10, false, { after: s.spaced ? 8 : 0 });
    }
  }

  // Assemble: catalog, page tree, two fonts, then a page and content stream per page.
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 5 + i * 2);
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  pages.forEach((p, i) => {
    const stream = p.join("\n");
    objs[pageIds[i]!] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`;
    objs[pageIds[i]! + 1] = `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`;
  });
  const title = pdfString(encode(`${doc.name} Resume`));
  objs.push(`<< /Title ${title} /Author ${pdfString(encode(doc.name))} >>`);
  const infoId = objs.length - 1;

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, "latin1");
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
