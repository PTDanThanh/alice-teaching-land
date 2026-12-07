import "server-only";

import { createHash } from "node:crypto";
import { parse } from "csv-parse/sync";
import ExcelJS from "exceljs";
import { fromBuffer, type ZipFile } from "yauzl";
import { knowledgeColumns, type ImportRow, type KnowledgeData } from "./types";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 5_000;
const MAX_COLUMNS = 30;
const MAX_EXPANDED_BYTES = 24 * 1024 * 1024;
const required = ["term", "language", "partOfSpeech", "meaningVi"] as const;
const maxLength: Record<keyof KnowledgeData, number> = {
  term: 180, language: 2, partOfSpeech: 60, meaningVi: 500, senseId: 100,
  ipa: 200, example: 1_000, contextHint: 500, audioUrl: 1_000, sourceUrl: 1_000,
};
type SheetRow = { line: number; cells: (string | null)[] };

export class KnowledgeInputError extends Error {}

export function digest(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

export function normalizeTerm(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ");
}

export function normalizePartOfSpeech(value: string) {
  const key = normalizeTerm(value).toLowerCase();
  const aliases: Record<string, string> = {
    "danh từ": "noun", "động từ": "verb", "tính từ": "adjective",
    "trạng từ": "adverb", "giới từ": "preposition", "đại từ": "pronoun",
    "liên từ": "conjunction", "mạo từ": "article",
    "adj": "adjective", "adv": "adverb", "prep": "preposition",
  };
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
}

export function validateKnowledgeData(input: Partial<Record<keyof KnowledgeData, unknown>>): KnowledgeData {
  const data = Object.fromEntries(knowledgeColumns.map((field) => {
    const raw = input[field] ?? "";
    if (typeof raw !== "string") throw new KnowledgeInputError(`Cột ${field} cần giá trị văn bản.`);
    const value = raw.normalize("NFC").trim();
    if (value.length > maxLength[field]) throw new KnowledgeInputError(`Cột ${field} quá dài.`);
    return [field, value];
  })) as KnowledgeData;

  for (const field of required) {
    if (!data[field]) throw new KnowledgeInputError(`Thiếu cột ${field}.`);
  }

  data.term = normalizeTerm(data.term);
  data.language = data.language.toLowerCase();
  data.partOfSpeech = normalizePartOfSpeech(data.partOfSpeech);
  if (data.language !== "en" && data.language !== "fr") {
    throw new KnowledgeInputError("language phải là en hoặc fr.");
  }
  for (const field of ["audioUrl", "sourceUrl"] as const) {
    if (!data[field]) continue;
    let url: URL;
    try { url = new URL(data[field]); }
    catch { throw new KnowledgeInputError(`${field} cần liên kết HTTPS hợp lệ.`); }
    if (!/^https:\/\//i.test(data[field]) || url.protocol !== "https:" || url.username || url.password) {
      throw new KnowledgeInputError(`${field} cần liên kết HTTPS hợp lệ.`);
    }
  }
  return data;
}

function csvRows(buffer: Buffer): SheetRow[] {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
  catch { throw new KnowledgeInputError("CSV cần được lưu dưới dạng UTF-8."); }
  if (text.includes("\0")) throw new KnowledgeInputError("Tệp CSV không hợp lệ.");
  type CsvRecord = { record: string[]; info: { lines: number } };
  let recordCount = 0;
  try {
    const result = parse(text, {
      bom: true, skip_empty_lines: true, relax_column_count: true, max_record_size: 10_000,
      info: true,
      on_record: (value) => {
        const entry = value as unknown as CsvRecord;
        if (entry.record.every((cell) => !cell.trim())) return null;
        if (++recordCount > MAX_ROWS + 1) throw new KnowledgeInputError("Tệp vượt giới hạn 5.000 dòng dữ liệu.");
        return value;
      },
    }) as unknown as CsvRecord[];
    return result.map(({ record, info }) => ({ line: info.lines, cells: record }));
  } catch (error) {
    if (error instanceof KnowledgeInputError) throw error;
    throw new KnowledgeInputError("Không đọc được CSV. Kiểm tra dấu phẩy và dấu ngoặc kép.");
  }
}

function checkXlsxArchive(buffer: Buffer) {
  return new Promise<void>((resolve, reject) => {
    let archive: ZipFile | undefined;
    let total = 0;
    let entries = 0;
    let workbook = false;
    const fail = (message: string) => {
      archive?.close();
      reject(new KnowledgeInputError(message));
    };
    fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return fail("Tệp XLSX không hợp lệ.");
      archive = zip;
      zip.on("error", () => fail("Tệp XLSX không hợp lệ."));
      zip.on("entry", (entry) => {
        // Tính cả số byte thực tế sau giải nén lẫn kích thước khai báo trong header ZIP.
        if (++entries > 512 || total + entry.uncompressedSize > MAX_EXPANDED_BYTES || entry.isEncrypted()) {
          return fail("Tệp Excel mã hóa hoặc vượt giới hạn giải nén.");
        }
        if (/vbaProject\.bin$/i.test(entry.fileName)) return fail("Chỉ hỗ trợ Excel không có macro.");
        if (entry.fileName === "xl/workbook.xml") workbook = true;
        if (entry.fileName.endsWith("/")) return zip.readEntry();
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return fail("Không đọc được nội dung Excel.");
          stream.on("error", () => fail("Không đọc được nội dung Excel."));
          stream.on("data", (chunk: Buffer) => {
            total += chunk.length;
            if (total > MAX_EXPANDED_BYTES) {
              stream.destroy();
              fail("Tệp Excel vượt giới hạn giải nén.");
            }
          });
          stream.on("end", () => zip.readEntry());
        });
      });
      zip.on("end", () => workbook ? resolve() : fail("Tệp không chứa bảng tính XLSX."));
      zip.readEntry();
    });
  });
}

async function xlsxRows(buffer: Buffer): Promise<SheetRow[]> {
  await checkXlsxArchive(buffer);
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(Uint8Array.from(buffer).buffer); }
  catch { throw new KnowledgeInputError("Không đọc được bảng tính XLSX."); }

  if (workbook.worksheets.length !== 1) throw new KnowledgeInputError("Tệp Excel cần có đúng một sheet.");
  const rows: SheetRow[] = [];
  workbook.worksheets[0].eachRow((row, line) => {
    if (row.cellCount > MAX_COLUMNS || rows.length > MAX_ROWS) {
      throw new KnowledgeInputError("Tệp vượt giới hạn 5.000 dòng dữ liệu hoặc 30 cột.");
    }
    const cells = Array.from({ length: row.cellCount }, (_, index) => {
      const cell = row.getCell(index + 1);
      if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Error) return null;
      return cell.text;
    });
    rows.push({ line, cells });
  });
  return rows;
}

export async function parseKnowledgeFile(buffer: Buffer, filename: string): Promise<ImportRow[]> {
  if (!buffer.length || buffer.length > MAX_FILE_BYTES) throw new KnowledgeInputError("Tệp phải có dữ liệu và tối đa 5 MB.");
  const extension = filename.split(".").pop()?.toLowerCase();
  if (extension !== "csv" && extension !== "xlsx") throw new KnowledgeInputError("Chỉ nhận tệp .csv hoặc .xlsx.");
  const rows = extension === "csv" ? csvRows(buffer) : await xlsxRows(buffer);
  const nonEmpty = rows.filter((row) => row.cells.some((cell) => cell === null || cell.trim()));
  const [header, ...body] = nonEmpty;
  if (!header || !body.length) throw new KnowledgeInputError("Tệp cần có tiêu đề cột và ít nhất một dòng dữ liệu.");
  if (body.length > MAX_ROWS || header.cells.length > MAX_COLUMNS) throw new KnowledgeInputError("Tệp vượt giới hạn 5.000 dòng dữ liệu hoặc 30 cột.");

  const headings = header.cells.map((value) => value?.trim().toLowerCase());
  const columns = new Map(knowledgeColumns.map((field) => [field, headings.indexOf(field.toLowerCase())]));
  if (headings.includes(undefined) || new Set(headings.filter(Boolean)).size !== headings.filter(Boolean).length) {
    throw new KnowledgeInputError("Tiêu đề có công thức hoặc cột trùng tên.");
  }
  const missing = required.filter((field) => columns.get(field) === -1);
  if (missing.length) throw new KnowledgeInputError(`Thiếu cột bắt buộc: ${missing.join(", ")}.`);

  const seen = new Map<string, string>();
  const result: ImportRow[] = body.map(({ line, cells }) => {
    const term = (cells[columns.get("term") ?? -1] ?? "").slice(0, 180);
    try {
      if (cells.length > MAX_COLUMNS) throw new KnowledgeInputError("Dòng vượt giới hạn 30 cột.");
      if (cells.includes(null)) throw new KnowledgeInputError("Dòng chứa công thức hoặc ô lỗi. Hãy dán giá trị văn bản.");
      const data = validateKnowledgeData(Object.fromEntries(
        [...columns].map(([field, index]) => [field, cells[index] ?? ""]),
      ));
      data.senseId ||= digest(normalizeTerm(data.meaningVi).toLowerCase()).slice(0, 24);
      const entryId = digest(JSON.stringify([data.language, data.term, data.partOfSpeech, data.senseId]));
      const content = digest(JSON.stringify(data));
      if (seen.has(entryId)) {
        return seen.get(entryId) === content
          ? { line, status: "duplicate", term, message: "Trùng mục trong tệp." }
          : { line, status: "invalid", term, message: "Cùng mã nghĩa nhưng nội dung khác một dòng trước." };
      }
      seen.set(entryId, content);
      return { line, status: "valid", data, entryId };
    } catch (error) {
      if (!(error instanceof KnowledgeInputError)) throw error;
      return { line, status: "invalid", term, message: error.message };
    }
  });
  if (Buffer.byteLength(JSON.stringify(result)) > 8 * 1024 * 1024) {
    throw new KnowledgeInputError("Dữ liệu xem trước quá lớn. Hãy chia tệp thành các phần nhỏ hơn.");
  }
  return result;
}
