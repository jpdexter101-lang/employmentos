import { extractText, getDocumentProxy } from "unpdf";
import type { DocKind } from "./sniff.ts";
import { readZipDirectory, readZipEntry } from "./zip.ts";

/** Longest resume text we pass on. Far above any real resume; stops a padded file from running up AI cost. */
export const MAX_TEXT_CHARS = 60_000;

export class TextError extends Error {}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Plain text from a .docx, paragraph by paragraph, in document order. Reads
 * the XML directly: nothing in the file is run, and only the main document
 * part is opened.
 */
export function docxText(buf: Buffer): string {
  const entry = readZipDirectory(buf).find((e) => e.name === "word/document.xml");
  if (!entry) throw new TextError("This Word file has no document text.");
  if (entry.size > MAX_DOCUMENT_XML) throw new TextError("This Word file is far larger inside than a resume. Try saving it as PDF.");
  return decodeXml(scanWordXml(readZipEntry(buf, entry).toString("utf8")));
}

/** Unpacked size limit for the main Word part. Real resumes are well under 1 MB. */
export const MAX_DOCUMENT_XML = 4 * 1024 * 1024;

/**
 * One pass over the XML, start to end, with no backtracking. Hostile files
 * cannot make this slow: time grows in step with file size. Only text inside
 * <w:t> is kept, so tracked deletions (<w:delText>) are left out naturally.
 */
export function scanWordXml(xml: string): string {
  const out: string[] = [];
  let outLength = 0;
  let inText = false;
  let i = 0;
  while (i < xml.length && outLength <= MAX_TEXT_CHARS * 2) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (inText && lt > i) {
      out.push(xml.slice(i, lt));
      outLength += lt - i;
    }
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0) break;
    const closing = xml.charCodeAt(lt + 1) === 47; // "/"
    const selfClosing = xml.charCodeAt(gt - 1) === 47;
    let end = lt + (closing ? 2 : 1);
    const start = end;
    while (end < gt) {
      const c = xml.charCodeAt(end);
      if (c === 32 || c === 47 || c === 9 || c === 10 || c === 13) break;
      end++;
    }
    const name = xml.slice(start, end);
    if (name === "w:t") inText = !closing && !selfClosing;
    else if (!closing && name === "w:tab") out.push("\t");
    else if (!closing && (name === "w:br" || name === "w:cr")) out.push("\n");
    else if (closing && name === "w:p") out.push("\n");
    i = gt + 1;
  }
  return out.join("");
}

export async function pdfText(buf: Buffer): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: false });
    return text.join("\n\n");
  } catch {
    throw new TextError("This PDF could not be read. It may be damaged or password protected.");
  }
}

/** Tidy whitespace without changing any words, so later checks compare like with like. */
export function tidyText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[ \t ]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function documentText(kind: DocKind, buf: Buffer): Promise<string> {
  const raw = kind === "pdf" ? await pdfText(buf) : docxText(buf);
  const text = tidyText(raw);
  if (text.length < 40) {
    throw new TextError(
      kind === "pdf"
        ? "We found almost no text in this PDF. It may be a scanned picture. Try the Word version, or type your profile in."
        : "We found almost no text in this Word file.",
    );
  }
  if (text.length > MAX_TEXT_CHARS) throw new TextError("This file has far more text than a resume. Try a shorter version.");
  return text;
}
