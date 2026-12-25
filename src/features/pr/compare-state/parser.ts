import type { ParsedFileDiff } from "@src/shared";

/**
 * Retrieves the raw text content of a specifically added line from the parsed diff collection.
 * @param file - The target filename containing the line modification.
 * @param line - The specific target line number to retrieve.
 * @param diffs - The full array of parsed file difference objects collected from the PR.
 * @returns The string contents of the added line, or an empty string if not found.
 * @remarks
 * This functions queries against the nested file structural mapping. It specifically checks
 * the `added` collection since vulnerabilities and security flags are indexed by insertion targets.
 */
export function getLineContent(
  file: string,
  line: number,
  diffs: ParsedFileDiff[]
): string {
  return (
    diffs.find((d) => d.file === file)?.added.find((a) => a.lineNumber === line)
      ?.content ?? ""
  );
}
