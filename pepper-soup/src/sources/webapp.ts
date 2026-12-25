import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const TRANSLATE_KEY = /'((?:labels|tooltips)\.[^']+)'\s*\|\s*translate/g;
const FIELD_BLOCK =
  /<mat-form-field[\s\S]*?<\/mat-form-field>|<mat-(checkbox|slide-toggle|radio-button)[\s\S]*?<\/mat-\1>|<mifosx-input-[\w-]+[^>]*>/g;
/** The app's own input components take their label and required flag as attributes. */
const INPUT_LABEL = /\[inputLabel\]="'([^']+)'"/;
const INPUT_REQUIRED = /\[isRequired\]="true"/;
const BUTTON_BLOCK = /<button[\s\S]*?<\/button>/g;
const REQUIRED = /\srequired[\s=>/]|hasError\('required'\)/;
const MAX_TEXT_PER_TEMPLATE = 40;
/** Words that say nothing about what a screen is for. */
const SKIPPED_TEXT_GROUPS = new Set(["commons", "placeholders", "buttons"]);

export interface ScreenField {
  label: string;
  required: boolean;
}

export interface ScreenTemplate {
  name: string;
  fields: ScreenField[];
  buttons: string[];
  text: string[];
}

export interface Screen {
  templates: ScreenTemplate[];
  /** Every visible label, for checking mapping evidence. */
  labels: string[];
}

export type Translations = Record<
  string,
  Record<string, string | Record<string, string>>
>;

export function loadTranslations(codebase: string): Translations {
  const file = path.join(codebase, "src/assets/translations/en-US.json");
  return JSON.parse(fs.readFileSync(file, "utf-8")) as Translations;
}

/** English text for a translate key; labels are grouped one level deeper than tooltips. */
export function translateKey(translations: Translations, key: string): string | null {
  const [group, ...rest] = key.split(".");
  const flat = translations[group!]?.[rest.join(".")];
  const nested = translations[group!]?.[rest[0]!];
  const value =
    typeof flat === "string"
      ? flat
      : typeof nested === "object"
        ? nested[rest.slice(1).join(".")]
        : undefined;
  return typeof value === "string" ? value : null;
}

/** Code with each `'labels.x.Y' | translate` replaced by its quoted English text. */
export function withEnglishLabels(source: string, translations: Translations): string {
  return source.replace(TRANSLATE_KEY, (whole, key: string) => {
    const value = translateKey(translations, key);
    return value === null ? whole : `"${value}"`;
  });
}

export function commitOf(codebase: string): string {
  return execFileSync("git", ["-C", codebase, "rev-parse", "HEAD"], {
    encoding: "utf-8",
  }).trim();
}

function* templatesIn(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* templatesIn(full);
    else if (entry.name.endsWith(".component.html")) yield full;
  }
}

function keysIn(html: string): string[] {
  return [...html.matchAll(TRANSLATE_KEY)].map((match) => match[1]!);
}

/**
 * Reads a screen folder: its templates, with every translate key replaced by
 * its English text. A key missing from the translations shows as its own last
 * part, which is the English text the app falls back to.
 */
export function readScreen(
  codebase: string,
  folder: string,
  translations: Translations
): Screen {
  const text = (key: string): string | null =>
    translateKey(translations, key) ?? (key.split(".").pop() || null);
  const texts = (keys: string[]) =>
    keys.map(text).filter((value): value is string => value !== null);

  const root = path.join(codebase, folder);
  const labels = new Set<string>();
  const templates = [...templatesIn(root)].map((file): ScreenTemplate => {
    const html = fs.readFileSync(file, "utf-8").replace(/<!--[\s\S]*?-->/g, "");
    // most forms mark a field required in the component class (Validators.required), not in the template
    const component = file.replace(/\.html$/, ".ts");
    const ts = fs.existsSync(component) ? fs.readFileSync(component, "utf-8") : "";
    const requiredControls = new Set(
      [
        ...ts.matchAll(
          /(\w+)\s*(?::\s*\[[^\]]*?|=\s*new\s+(?:Untyped)?FormControl\([^)]*?)Validators\.required\b/g
        ),
      ].map((m) => m[1]!)
    );
    const controlRequired = (block: string) => {
      const control = /formControlName="(\w+)"|\[formControl\]="(\w+)"/.exec(block);
      return !!control && requiredControls.has((control[1] ?? control[2])!);
    };
    // every translated text, so a label inside a button or heading still counts
    for (const key of keysIn(html)) {
      const label = text(key);
      if (label) labels.add(label);
    }

    const fields = [...html.matchAll(FIELD_BLOCK)].flatMap((match): ScreenField[] => {
      const block = match[0];
      if (block.startsWith("<mifosx-input-")) {
        const name = INPUT_LABEL.exec(block)?.[1];
        const label = name && text(`labels.inputs.${name}`);
        if (label) labels.add(label);
        return label ? [{ label, required: INPUT_REQUIRED.test(block) }] : [];
      }
      const labelHtml = /<mat-label>([\s\S]*?)<\/mat-label>/.exec(block)?.[1] ?? block;
      const [label] = texts(keysIn(labelHtml).slice(0, 1));
      return label
        ? [{ label, required: REQUIRED.test(block) || controlRequired(block) }]
        : [];
    });
    const rest = html.replace(FIELD_BLOCK, " ");

    const buttons = [...rest.matchAll(BUTTON_BLOCK)].flatMap((match) =>
      texts(keysIn(match[0]).slice(0, 1))
    );
    const other = keysIn(rest.replace(BUTTON_BLOCK, " ")).filter(
      (key) => !SKIPPED_TEXT_GROUPS.has(key.split(".")[1]!)
    );

    const relative = path
      .relative(root, file.replace(/\.component\.html$/, ""))
      .replace(/\\/g, "/");
    return {
      name: relative || path.basename(root),
      fields,
      buttons: [...new Set(buttons)],
      text: [...new Set(texts(other))].slice(0, MAX_TEXT_PER_TEMPLATE),
    };
  });

  return { templates, labels: [...labels] };
}
