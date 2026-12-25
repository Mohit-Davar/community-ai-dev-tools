import { existsSync } from "fs";
import path from "path";
import { loadTranslations, readScreen } from "@/sources/webapp";
import type { Screen } from "@/sources/webapp";
import { normaliseTitle } from "@/utils/units";
import type {
  DocPage,
  DocSection,
  ScreenTaskSource,
  UiEntryPoint,
  UiMapFile,
} from "@/types/index";

export interface ScreenTasksResult {
  /** Sections that got at least one screen. */
  sections: number;
  /** Mappings in ui-map.json that do not hold, with the reason; a person fixes the file. */
  rejected: string[];
}

const contains = (haystack: string, phrase: string) => {
  const needle = normaliseTitle(phrase);
  return needle !== "" && normaliseTitle(haystack).includes(needle);
};

/** Turns a screen's templates into what a task is written from. */
function taskSource(
  folder: string,
  screen: Screen,
  openSteps: string[]
): ScreenTaskSource {
  const withFields = screen.templates.filter((template) => template.fields.length);
  const seenFields = new Set<string>();
  return {
    folder,
    openSteps,
    fields: withFields.flatMap((template) =>
      template.fields
        .map((field) => ({
          label: field.label,
          required: field.required,
          group: withFields.length > 1 ? template.name : null,
        }))
        .filter((field) => {
          const key = `${field.group}\0${field.label}`;
          return !seenFields.has(key) && !!seenFields.add(key);
        })
    ),
    buttons: [...new Set(screen.templates.flatMap((template) => template.buttons))],
    text: [...new Set(screen.templates.flatMap((template) => template.text))],
  };
}

/**
 * Attaches the screens each user-guide section explains, from the
 * section-to-screen map. A mapping is accepted only when its section and screen
 * exist and both evidence quotes are found in them. `navigate` returns the
 * steps that open a screen (empty when unknown). Mutates `pages`.
 */
export async function attachScreens(
  pages: DocPage[],
  uiMap: UiMapFile,
  codebase: string,
  navigate: (folder: string) => Promise<string[]>
): Promise<ScreenTasksResult> {
  const sections = new Map<string, { page: DocPage; section: DocSection }>(
    pages.flatMap((page) =>
      page.sections.map((section) => [section.key, { page, section }] as const)
    )
  );
  const translations = loadTranslations(codebase);
  const screens = new Map<string, Screen>();
  const accepted: Array<{ section: DocSection; folder: string }> = [];
  const rejected: string[] = [];
  const seen = new Set<string>();

  for (const mapping of uiMap.mappings) {
    const entry = sections.get(mapping.section);
    if (!entry || seen.has(mapping.section)) {
      rejected.push(`${mapping.section}: ${entry ? "mapped twice" : "unknown section"}`);
      continue;
    }
    seen.add(mapping.section);
    const { page, section } = entry;
    if (page.audience !== "end_user") {
      rejected.push(`${mapping.section}: tasks are for the user guide only`);
      continue;
    }
    const sectionText = `${page.title} ${section.title} ${section.summary ?? ""}`;

    for (const { screen: folder, evidence } of mapping.screens) {
      const label = `${mapping.section} -> ${folder}`;
      const folderPath = folder.replace(/\\/g, "/");
      if (
        !folderPath.startsWith("src/app/") ||
        !existsSync(path.join(codebase, folderPath))
      ) {
        rejected.push(`${label}: screen folder not found`);
        continue;
      }
      if (!contains(sectionText, evidence.sectionPhrase)) {
        rejected.push(`${label}: "${evidence.sectionPhrase}" is not in the section text`);
        continue;
      }
      let screen = screens.get(folderPath);
      if (!screen) {
        screen = readScreen(codebase, folderPath, translations);
        screens.set(folderPath, screen);
      }
      if (
        !screen.labels.some(
          (text) => normaliseTitle(text) === normaliseTitle(evidence.screenLabel)
        )
      ) {
        rejected.push(`${label}: "${evidence.screenLabel}" is not a label on the screen`);
        continue;
      }
      accepted.push({ section, folder: folderPath });
    }
  }

  const folders = [...new Set(accepted.map((item) => item.folder))];
  const steps = new Map(
    await Promise.all(
      folders.map(async (folder) => [folder, await navigate(folder)] as const)
    )
  );
  for (const { section, folder } of accepted) {
    section.screens = [
      ...(section.screens ?? []),
      taskSource(folder, screens.get(folder)!, steps.get(folder)!),
    ];
  }

  return {
    sections: new Set(accepted.map((item) => item.section.key)).size,
    rejected,
  };
}

/** Bold labels in an entry point's steps must be real labels of the app. */
export function loadEntryPoints(file: UiMapFile, codebase: string): UiEntryPoint[] {
  const translations = JSON.stringify(loadTranslations(codebase));
  const missing = file.entryPoints.flatMap((point) =>
    point.steps.flatMap((step) =>
      [...step.matchAll(/\*\*(.+?)\*\*/g)]
        .map((match) => match[1]!)
        .filter((label) => !translations.includes(`"${label}"`))
        .map((label) => `${point.id}: "${label}"`)
    )
  );
  if (missing.length)
    throw new Error(
      `ui-map.json entry points name labels the app does not have: ${missing.join(", ")}`
    );
  return file.entryPoints;
}
