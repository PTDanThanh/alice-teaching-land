import "server-only";

import { SaxesParser } from "saxes";
import { fromBuffer } from "yauzl";
import { WritingInputError } from "./parse-training";

export const MAX_DOCX_BYTES = 4 * 1024 * 1024;
const maxXmlBytes = 2 * 1024 * 1024;
const namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function documentXml(buffer: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const malformed = () => reject(new WritingInputError("Không đọc được nội dung Word trong tệp DOCX."));
    fromBuffer(buffer, { lazyEntries: true }, (error, archive) => {
      if (error || !archive) return malformed();
      archive.on("error", malformed);
      archive.on("end", malformed);
      archive.on("entry", (entry) => {
        if (entry.fileName !== "word/document.xml") return archive.readEntry();
        if (entry.uncompressedSize > maxXmlBytes) {
          archive.close();
          return malformed();
        }
        archive.openReadStream(entry, (error, stream) => {
          if (error || !stream) {
            archive.close();
            return malformed();
          }
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxXmlBytes) stream.destroy(new Error("Document too large"));
            else chunks.push(chunk);
          });
          stream.on("error", () => { archive.close(); malformed(); });
          stream.on("end", () => { archive.close(); resolve(Buffer.concat(chunks)); });
        });
      });
      archive.readEntry();
    });
  });
}

export async function readDocxParagraphs(buffer: Buffer) {
  if (!buffer.length || buffer.length > MAX_DOCX_BYTES) throw new WritingInputError("Tệp DOCX tối đa 4 MB.");
  const xml = await documentXml(buffer);
  const paragraphs: string[] = [];
  const parser = new SaxesParser({ xmlns: true });
  let paragraph: string | undefined;
  let inText = false;
  parser.on("doctype", () => { throw new Error("Unexpected document type"); });
  parser.on("opentag", (tag) => {
    if (tag.uri !== namespace) return;
    if (tag.local === "p") paragraph = "";
    if (tag.local === "t") inText = true;
    if (paragraph !== undefined && ["br", "cr", "tab"].includes(tag.local)) paragraph += " ";
  });
  parser.on("text", (value) => {
    if (inText && paragraph !== undefined) paragraph += value;
  });
  parser.on("closetag", (tag) => {
    if (tag.uri !== namespace) return;
    if (tag.local === "t") inText = false;
    if (tag.local === "p" && paragraph !== undefined) {
      paragraphs.push(paragraph);
      paragraph = undefined;
    }
  });
  try {
    parser.write(new TextDecoder("utf-8", { fatal: true }).decode(xml)).close();
  } catch {
    throw new WritingInputError("Nội dung XML của tệp DOCX không hợp lệ.");
  }
  return paragraphs;
}
