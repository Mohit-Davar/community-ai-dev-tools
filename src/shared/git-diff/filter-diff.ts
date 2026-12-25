/** Strips a leading `./` or `/` so paths from different sources compare equal. */
function normalisePath(path: string): string {
  return path.replace(/^\.?\//, "");
}

/**
 * Keeps only the sections of a unified diff that touch the given files.
 * Renamed files match on either their old or new path.
 *
 * @param rawDiff - The raw unified diff.
 * @param files - Paths of the files to keep.
 */
export function filterDiffByFiles(rawDiff: string, files: string[]): string {
  const wanted = new Set(files.map(normalisePath));
  return rawDiff
    .split(/^(?=diff --git )/m)
    .filter((section) => {
      const paths = section.match(/^diff --git a\/(.+) b\/(.+)$/m);
      return paths && (wanted.has(paths[1]!) || wanted.has(paths[2]!));
    })
    .join("")
    .trim();
}
