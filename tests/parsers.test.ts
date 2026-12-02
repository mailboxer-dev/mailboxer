import { describe, expect, it } from "vitest";
import { parseFetchMetadata, parseFetchStructure, parseSearchResponse } from "../src/imap/parsers";

describe("IMAP metadata parser", () => {
  it("handles line-wrapped FETCH responses and discovers attachment parts", () => {
    const metadata = parseFetchMetadata([
      '* 7 FETCH (UID 42 FLAGS (\\Seen \\Flagged) RFC822.SIZE 123 INTERNALDATE "27-Aug-2026 12:00:00 +0000"',
      ' ENVELOPE ("Thu, 27 Aug 2026 12:00:00 +0000" "Subject" (("Alice" NIL "alice" "example.com")) NIL NIL (("Owner" NIL "owner" "icloud.com")) NIL NIL NIL "<message@example.com>")',
      ' BODYSTRUCTURE (("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "7BIT" "10" "1") ("APPLICATION" "PDF" ("NAME" "report.pdf") NIL NIL "BASE64" "12") "MIXED"))',
      "A0001 OK FETCH completed",
    ]);
    expect(metadata).toMatchObject({
      uid: 42,
      flags: ["\\Seen", "\\Flagged"],
      subject: "Subject",
      from: [{ name: "Alice", address: "alice@example.com" }],
      to: [{ name: "Owner", address: "owner@icloud.com" }],
      messageId: "<message@example.com>",
      attachments: [{ part: "2", filename: "report.pdf", mimeType: "application/pdf", size: 12 }],
    });
  });

  it("finds filenames stored in BODYSTRUCTURE disposition parameters", () => {
    const metadata = parseFetchMetadata([
      '* 9 FETCH (UID 9 BODYSTRUCTURE ("APPLICATION" "OCTET-STREAM" NIL NIL NIL "BASE64" "4" ("ATTACHMENT" ("FILENAME" "archive.bin")) NIL))',
      "A0001 OK FETCH completed",
    ]);
    expect(metadata?.attachments).toEqual([
      expect.objectContaining({ part: "1", filename: "archive.bin", mimeType: "application/octet-stream" }),
    ]);
  });

  it("treats inline text bodies as bodies, not attachments, and reports them as text parts", () => {
    const structure = parseFetchStructure([
      '* 3 FETCH (UID 3 BODYSTRUCTURE (("TEXT" "PLAIN" ("CHARSET" "iso-8859-1") NIL NIL "QUOTED-PRINTABLE" "10" "1" NIL ("INLINE" NIL) NIL NIL)("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "BASE64" "20" "1" NIL NIL NIL NIL)("TEXT" "PLAIN" ("NAME" "notes.txt") NIL NIL "7BIT" "5" "1" NIL ("ATTACHMENT" ("FILENAME" "notes.txt")) NIL NIL) "MIXED"))',
      "A0001 OK FETCH completed",
    ]);
    expect(structure?.metadata.attachments).toEqual([expect.objectContaining({ part: "3", filename: "notes.txt" })]);
    expect(structure?.textParts).toEqual([
      { part: "1", mimeType: "text/plain", charset: "iso-8859-1", encoding: "quoted-printable", size: 10 },
      { part: "2", mimeType: "text/html", charset: "utf-8", encoding: "base64", size: 20 },
    ]);
  });

  it("combines wrapped SEARCH result lines", () => {
    expect(parseSearchResponse(["* SEARCH 9 8", "* SEARCH 7", "A0002 OK SEARCH completed"])).toEqual([9, 8, 7]);
  });

  it("decodes RFC 2047 subjects and display names", () => {
    const metadata = parseFetchMetadata([
      '* 3 FETCH (UID 3 ENVELOPE (NIL "=?UTF-8?Q?R=C3=A9union_d=C3=A9cembre?=" (("=?ISO-8859-1?Q?Andr=E9?=" NIL "andre" "example.fr")) NIL NIL NIL NIL NIL NIL NIL) BODYSTRUCTURE ("TEXT" "PLAIN" NIL NIL NIL "7BIT" "1" "1"))',
      "A0001 OK FETCH completed",
    ]);
    expect(metadata?.subject).toBe("Réunion décembre");
    expect(metadata?.from).toEqual([{ name: "André", address: "andre@example.fr" }]);
  });

  it("splices IMAP literals back into ENVELOPE fields", () => {
    const subject = 'Quote "this" please';
    const metadata = parseFetchMetadata(
      [
        `* 4 FETCH (UID 4 ENVELOPE (NIL {${subject.length}}`,
        ' (("Bob" NIL "bob" "example.com")) NIL NIL NIL NIL NIL NIL "<id@example.com>") BODYSTRUCTURE ("TEXT" "PLAIN" NIL NIL NIL "7BIT" "1" "1"))',
        "A0001 OK FETCH completed",
      ],
      [new TextEncoder().encode(subject)],
    );
    expect(metadata?.subject).toBe(subject);
    expect(metadata?.from).toEqual([{ name: "Bob", address: "bob@example.com" }]);
    expect(metadata?.messageId).toBe("<id@example.com>");
  });

  it("decodes RFC 2231 and RFC 2047 attachment filenames", () => {
    const metadata = parseFetchMetadata([
      '* 5 FETCH (UID 5 BODYSTRUCTURE (("TEXT" "PLAIN" NIL NIL NIL "7BIT" "1" "1")'
        + ' ("APPLICATION" "PDF" NIL NIL NIL "BASE64" "4" NIL ("ATTACHMENT" ("FILENAME*" "utf-8\'\'R%C3%A9sum%C3%A9.pdf")) NIL)'
        + ' ("IMAGE" "PNG" ("NAME" "=?UTF-8?B?w6l0w6kucG5n?=") NIL NIL "BASE64" "4" NIL NIL NIL)'
        + ' ("TEXT" "CSV" NIL NIL NIL "BASE64" "4" "1" NIL ("ATTACHMENT" ("FILENAME*0*" "utf-8\'\'donn%C3%A9es_" "FILENAME*1" "2026.csv")) NIL)'
        + ' "MIXED"))',
      "A0001 OK FETCH completed",
    ]);
    expect(metadata?.attachments.map((attachment) => attachment.filename)).toEqual([
      "Résumé.pdf",
      "été.png",
      "données_2026.csv",
    ]);
  });
});
