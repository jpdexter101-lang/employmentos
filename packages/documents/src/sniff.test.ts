import { makeDocx, makePdf, makeZip } from "@eos/testing";
import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES, sniffDocument } from "./sniff.ts";

describe("[T06] file checks look at what a file is, not what it is called", () => {
  it("accepts a real PDF and a real Word .docx", () => {
    expect(sniffDocument(makePdf(["Pat Example", "Support Technician"]))).toMatchObject({ ok: true, kind: "pdf" });
    expect(sniffDocument(makeDocx(["Pat Example", "Support Technician"]))).toMatchObject({ ok: true, kind: "docx" });
  });

  it("rejects a program renamed to look like a resume", () => {
    const exe = Buffer.concat([Buffer.from("MZ\x90\x00", "latin1"), Buffer.alloc(200, 1)]);
    expect(sniffDocument(exe)).toMatchObject({ ok: false, code: "not_document" });
  });

  it("explains what to do with an old .doc file", () => {
    const doc = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)]);
    expect(sniffDocument(doc)).toMatchObject({ ok: false, code: "old_word" });
  });

  it("never opens Word files with macros", () => {
    expect(sniffDocument(makeDocx(["hi"], { macroEnabled: true }))).toMatchObject({ ok: false, code: "macros" });
    const withVba = makeZip({
      "[Content_Types].xml": "wordprocessingml.document.main+xml",
      "word/document.xml": "<w:document/>",
      "word/vbaProject.bin": "x",
    });
    expect(sniffDocument(withVba)).toMatchObject({ ok: false, code: "macros" });
  });

  it("rejects an ordinary zip that is not a Word document", () => {
    expect(sniffDocument(makeZip({ "photo.jpg": "not really" }))).toMatchObject({ ok: false, code: "not_document" });
  });

  it("rejects a zip that claims to unpack to a huge size, without unpacking it", () => {
    const zip = makeZip({ "[Content_Types].xml": "x", "word/document.xml": "y" });
    // Patch the second central-directory entry's uncompressed size to 100 MB.
    const cd = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 1);
    zip.writeUInt32LE(100 * 1024 * 1024, cd + 24);
    expect(sniffDocument(zip)).toMatchObject({ ok: false, code: "damaged" });
  });

  it("rejects empty, cut-off and oversized files", () => {
    expect(sniffDocument(Buffer.alloc(0))).toMatchObject({ ok: false, code: "empty" });
    expect(sniffDocument(makeDocx(["hi"]).subarray(0, 60))).toMatchObject({ ok: false, code: "damaged" });
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(MAX_UPLOAD_BYTES)]);
    expect(sniffDocument(big)).toMatchObject({ ok: false, code: "too_large" });
  });
});

describe("[T06] hostile Word files cannot freeze the server", () => {
  it("reads adversarial XML in time that grows only with its size", async () => {
    const { scanWordXml } = await import("./text.ts");
    const nasty = "<w:delText>".repeat(200_000) + "<".repeat(500_000); // about 2.7 MB
    const started = performance.now();
    scanWordXml(nasty);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("refuses a Word file whose text part is far larger than any resume", async () => {
    const { docxText, MAX_DOCUMENT_XML } = await import("./text.ts");
    const big = makeZip({ "word/document.xml": "x".repeat(MAX_DOCUMENT_XML + 1) });
    expect(() => docxText(big)).toThrow(/far larger inside than a resume/);
  });

  it("keeps only real text: tracked deletions are left out", async () => {
    const { scanWordXml } = await import("./text.ts");
    const xml = '<w:p><w:r><w:t xml:space="preserve">Kept </w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:t>text</w:t><w:tab/><w:t>here</w:t></w:r></w:p>';
    expect(scanWordXml(xml)).toBe("Kept text\there\n");
  });
});
