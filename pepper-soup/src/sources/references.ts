import fs from "fs";
import path from "path";

import { withEnglishLabels, type Translations } from "@/sources/webapp";

const CONTEXT_LINES = 6;
const MAX_SNIPPETS_PER_TARGET = 6;
const MAX_PARENTS = 3;
const MAX_LITERAL_HITS = 8;
const MAX_EVIDENCE_CHARS = 14_000;

interface SourceFile {
  file: string;
  lines: string[];
}

interface Snippet {
  file: string;
  text: string;
}

interface Target {
  selector: string | null;
  className: string;
}

let loaded: { codebase: string; files: SourceFile[] } | undefined;

function* sourceFilesIn(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFilesIn(full);
    else if (/\.(ts|html)$/.test(entry.name) && !entry.name.endsWith(".spec.ts")) {
      yield full;
    }
  }
}

function sourceFiles(codebase: string): SourceFile[] {
  if (loaded?.codebase !== codebase) {
    const files = [...sourceFilesIn(path.join(codebase, "src/app"))].map((full) => ({
      file: path.relative(codebase, full).replace(/\\/g, "/"),
      lines: fs.readFileSync(full, "utf-8").split("\n"),
    }));
    loaded = { codebase, files };
  }
  return loaded.files;
}

/** The component class and selector declared in a `.component.ts` file. */
function targetOf(file: SourceFile | undefined): Target | null {
  const source = file?.lines.join("\n") ?? "";
  const className = /export class (\w+)/.exec(source)?.[1];
  return className
    ? { className, selector: /selector:\s*'([^']+)'/.exec(source)?.[1] ?? null }
    : null;
}

/** Imports and bare `Name,` entries of module declaration lists say nothing about use. */
const isImport = (line: string) =>
  /^\s*(import\b|\} from )/.test(line) || /^\s*\w+(Component|Module),?\s*$/.test(line);

/** Lines that satisfy `matches`, each with a few lines of context, merged per file. */
function findSnippets(
  files: SourceFile[],
  matches: (line: string) => boolean,
  skip: (file: string) => boolean
): Snippet[] {
  return files.flatMap(({ file, lines }) => {
    if (skip(file)) return [];
    const hits = lines.flatMap((line, i) =>
      !isImport(line) && matches(line) ? [i] : []
    );
    const snippets: Snippet[] = [];
    let range: [number, number] | null = null;
    const flush = () => {
      if (range) {
        snippets.push({ file, text: lines.slice(range[0], range[1] + 1).join("\n") });
      }
    };
    for (const hit of hits) {
      const from = Math.max(0, hit - CONTEXT_LINES);
      const to = Math.min(lines.length - 1, hit + CONTEXT_LINES);
      if (range && from <= range[1] + 1) range[1] = to;
      else {
        flush();
        range = [from, to];
      }
    }
    flush();
    return snippets;
  });
}

const referencesTo = (target: Target) => (line: string) =>
  new RegExp(`\\b${target.className}\\b`).test(line) ||
  (target.selector !== null && line.includes(`<${target.selector}`));

const isRouting = (file: string) => /routing|\.routes\.ts$/.test(file);

/**
 * Collects the code that leads a user to a screen: where its component is
 * used, where those parents are routed to, and where the name it is selected
 * by appears elsewhere (for example a menu entry). Empty when nothing refers to it.
 */
export function screenReferences(
  codebase: string,
  folder: string,
  translations: Translations
): string {
  const files = sourceFiles(codebase);
  const byFile = new Map(files.map((file) => [file.file, file]));
  const inScreen = (file: string) => file.startsWith(`${folder}/`);

  const own = files.find(
    (file) =>
      path.posix.dirname(file.file) === folder && file.file.endsWith(".component.ts")
  );
  const screen = targetOf(own);
  if (!screen) return "";

  const direct = findSnippets(files, referencesTo(screen), inScreen).slice(
    0,
    MAX_SNIPPETS_PER_TARGET
  );

  const parents = [...new Set(direct.map((snippet) => snippet.file))]
    .filter((file) => !isRouting(file))
    .slice(0, MAX_PARENTS)
    .flatMap((file) => {
      const target = targetOf(byFile.get(file.replace(/\.html$/, ".ts")));
      return target
        ? findSnippets(
            files,
            referencesTo(target),
            (other) => inScreen(other) || other === file
          )
        : [];
    })
    .sort((a, b) => Number(isRouting(b.file)) - Number(isRouting(a.file)))
    .slice(0, MAX_SNIPPETS_PER_TARGET);

  // The name a screen is selected by, such as the 'Charge-Off' of an @if or a menu entry.
  const names = new Set(
    direct.flatMap((snippet) =>
      [...snippet.text.matchAll(/'([^'\n]{4,40})'/g)]
        .map((match) => match[1]!)
        .filter((name) => !/^(labels|tooltips)\.|^[./]|app\//.test(name))
    )
  );
  const named = [...names].flatMap((name) =>
    findSnippets(
      files,
      (line) => line.includes(`'${name}'`) || line.includes(`'./${name}'`),
      inScreen
    ).slice(0, MAX_LITERAL_HITS)
  );

  const unique = new Map(
    [...direct, ...parents, ...named].map((snippet) => [
      `${snippet.file}\0${snippet.text}`,
      snippet,
    ])
  );
  const evidence = [...unique.values()]
    .map(
      (snippet) => `### ${snippet.file}\n${withEnglishLabels(snippet.text, translations)}`
    )
    .join("\n\n");
  return direct.length ? evidence.slice(0, MAX_EVIDENCE_CHARS) : "";
}
