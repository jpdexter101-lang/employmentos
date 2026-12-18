import { readZipDirectory, readZipEntry, ZipError } from "./zip.ts";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const MEDIA_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type DocKind = keyof typeof MEDIA_TYPES;

export type SniffResult =
  | { ok: true; kind: DocKind; mediaType: string }
  | { ok: false; code: string; message: string };

const NOT_A_RESUME = "This file is not a PDF or Word (.docx) document. Save your resume as PDF or .docx and try again.";

/**
 * Decide what a file is from its bytes. The name and the browser's claimed
 * type are ignored: a renamed program is still a program.
 */
export function sniffDocument(buf: Buffer): SniffResult {
  if (buf.length === 0) return { ok: false, code: "empty", message: "This file is empty." };
  if (buf.length > MAX_UPLOAD_BYTES) {
    return { ok: false, code: "too_large", message: "This file is over 10 MB. Resumes are usually far smaller; try saving it again as PDF." };
  }
  const head = buf.subarray(0, 8);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") {
    return { ok: true, kind: "pdf", mediaType: MEDIA_TYPES.pdf };
  }
  if (head.readUInt32BE(0) === 0xd0cf11e0) {
    return { ok: false, code: "old_word", message: "This is an older Word file (.doc). Open it in Word or Google Docs and save it as .docx or PDF." };
  }
  if (head.readUInt32LE(0) === 0x04034b50) return sniffDocx(buf);
  return { ok: false, code: "not_document", message: NOT_A_RESUME };
}

function sniffDocx(buf: Buffer): SniffResult {
  try {
    const entries = readZipDirectory(buf);
    const types = entries.find((e) => e.name === "[Content_Types].xml");
    if (!types || !entries.some((e) => e.name === "word/document.xml")) {
      return { ok: false, code: "not_document", message: NOT_A_RESUME };
    }
    if (types.size > 64 * 1024) {
      return { ok: false, code: "damaged", message: "This Word file looks damaged or unusual, so we did not open it. Try saving it again." };
    }
    const xml = readZipEntry(buf, types).toString("utf8");
    if (/macroEnabled/i.test(xml) || entries.some((e) => /vbaProject\.bin$/i.test(e.name))) {
      return { ok: false, code: "macros", message: "This Word file contains macros, which we never open. Save it as a normal .docx or PDF." };
    }
    if (!xml.includes("wordprocessingml.document.main+xml")) {
      return { ok: false, code: "not_document", message: NOT_A_RESUME };
    }
    return { ok: true, kind: "docx", mediaType: MEDIA_TYPES.docx };
  } catch (err) {
    if (err instanceof ZipError) {
      return { ok: false, code: "damaged", message: "This Word file looks damaged or unusual, so we did not open it. Try saving it again." };
    }
    throw err;
  }
}
