import * as XLSX from "xlsx";

import type { SourceTable, UnitSegment } from "@/types/index";

export interface ParsedSheet {
  name: string;
  segments: UnitSegment[];
}

// Prefer formatted cell text (.w) over the raw value (.v) so currency and
// percentages keep the precision the author saw.
function cellValue(cell: XLSX.CellObject | undefined): string {
  if (!cell) return "";
  const val = cell.w ?? cell.v;
  return val != null ? String(val).replace(/\s+/g, " ").trim() : "";
}

const isScenarioHeading = (cells: string[]) => {
  const values = cells.filter(Boolean);
  return (
    values.length === 1 &&
    /^(s\d+|scenario|case|installment.*overdue|variant|step|\d+\))/i.test(values[0]!)
  );
};

const isHeaderRow = (cells: string[]) => {
  const values = cells.filter(Boolean);
  if (values.length < 3) return false;
  if (/^\d{1,2}[\/-]\d{1,2}|\$?\d+\.\d{2}/.test(cells[0] || "")) return false;
  return /\b(date|balance|emi|prin|int|principal|interest|rate|gap|status|installment|type|amount|transaction|event|gl|account|debit|credit)\b/i.test(
    cells.join(" ")
  );
};

/**
 * Splits a sheet into text and table segments. Every table row keeps its
 * spreadsheet row number as `R<n>` so facts can cite cells precisely.
 */
function sheetToSegments(sheet: XLSX.WorkSheet): UnitSegment[] {
  const range = sheet["!ref"];
  if (!range) return [];

  const decoded = XLSX.utils.decode_range(range);
  const segments: UnitSegment[] = [];
  let table: SourceTable | null = null;
  let tableCount = 0;
  let pendingTitle: string | undefined;
  let textLines: string[] = [];

  const flushText = () => {
    if (textLines.length) segments.push({ kind: "text", text: textLines.join("\n") });
    textLines = [];
  };
  const flushTable = () => {
    if (table && table.rows.length) {
      const width = Math.max(
        table.headers.length,
        ...table.rows.map((row) => row.cells.length)
      );
      table.headers = Array.from(
        { length: width },
        (_, i) => table!.headers[i]?.trim() || `Column ${i + 1}`
      );
      for (const row of table.rows) {
        while (row.cells.length < width) row.cells.push("");
      }
      segments.push({ kind: "table", table });
    }
    table = null;
  };

  for (let r = decoded.s.r; r <= decoded.e.r; r++) {
    const cells: string[] = [];
    for (let c = decoded.s.c; c <= decoded.e.c; c++) {
      cells.push(cellValue(sheet[XLSX.utils.encode_cell({ r, c })]));
    }
    while (cells.length && cells[cells.length - 1] === "") cells.pop();
    const ref = `R${r + 1}`;

    if (!cells.some(Boolean)) {
      // A blank row ends the current table.
      flushTable();
      continue;
    }

    if (isScenarioHeading(cells)) {
      flushTable();
      pendingTitle = cells.filter(Boolean)[0];
      textLines.push(`### ${pendingTitle}`);
      continue;
    }

    // headers are labels; inside an open table a row with numbers is data
    // ("1 | Interest Accrual | 12.50") even when it contains a header keyword
    const hasNumbers = cells.some((cell) => /^-?\$?[\d,]+(\.\d+)?%?$/.test(cell));
    if (isHeaderRow(cells) && !(table && hasNumbers)) {
      flushTable();
      flushText();
      tableCount++;
      table = { id: `T${tableCount}`, title: pendingTitle, headers: cells, rows: [] };
      pendingTitle = undefined;
      continue;
    }

    if (table) {
      table.rows.push({ ref, cells });
      continue;
    }

    textLines.push(`${cells.filter(Boolean).join(" | ")} (${ref})`);
  }

  flushTable();
  flushText();
  return segments;
}

export function parseExcelFile(buffer: Buffer): ParsedSheet[] {
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    cellText: true,
    cellDates: false,
  });

  return workbook.SheetNames.flatMap((name) => {
    const sheet = workbook.Sheets[name];
    if (!sheet) return [];
    const segments = sheetToSegments(sheet);
    return segments.length ? [{ name, segments }] : [];
  });
}
