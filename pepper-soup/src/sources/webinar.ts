import { existsSync, readdirSync, readFileSync } from "fs";
import path from "path";

/**
 * The product webinar: an OCR description of every slide (knowledge.md) and
 * speech-to-text transcripts (yt-*.txt). Slides become one unit each; a
 * transcript is cut into chunks at paragraph ends. Deterministic; no LLM calls.
 */

/** Slides about the event rather than the product: presenters, agenda, team, plans. */
const SKIPPED_SLIDE =
  /presenters|agenda|delivery team|timeline|thank you|roadmap|work in progress|feature deep dive/i;
/** Slide parts that describe the slide's look, not its content. */
const KEPT_PARTS = new Set(["Title", "Text", "Diagram"]);
const CHUNK_CHARS = 3_500;
/** A slide with less text than this is a title or divider slide. */
const MIN_SLIDE_WORDS = 25;

export interface WebinarSlide {
  /** File name without extension, e.g. "deck1-23". */
  id: string;
  title: string;
  text: string;
}

export interface WebinarChunk {
  /** e.g. "yt-1#3". */
  id: string;
  file: string;
  part: number;
  text: string;
}

export function readSlides(folder: string): WebinarSlide[] {
  const file = path.join(folder, "knowledge.md");
  if (!existsSync(file)) return [];
  const slides: WebinarSlide[] = [];
  for (const block of readFileSync(file, "utf-8").split(/^## /m).slice(1)) {
    const name = block
      .slice(0, block.indexOf("\n"))
      .trim()
      .replace(/\.png$/i, "");
    const parts = new Map<string, string>();
    for (const part of block.split(/^### /m).slice(1)) {
      const newline = part.indexOf("\n");
      parts.set(
        part.slice(0, newline).trim().split(" ")[0]!,
        part
          .slice(newline + 1)
          .replace(/^---\s*$/m, "")
          .trim()
      );
    }
    const title = (parts.get("Title") ?? name).split("\n")[0]!.trim();
    if (SKIPPED_SLIDE.test(title)) continue;
    const text = [...parts]
      .filter(
        ([heading, body]) =>
          KEPT_PARTS.has(heading) && body && !/^no .*(diagram|flowchart)/i.test(body)
      )
      .map(([heading, body]) => (heading === "Title" ? body : `${heading}:\n${body}`))
      .join("\n\n");
    if (text.split(/\s+/).length >= MIN_SLIDE_WORDS)
      slides.push({ id: name, title, text });
  }
  return slides;
}

export function readTranscripts(folder: string): WebinarChunk[] {
  if (!existsSync(folder)) return [];
  const chunks: WebinarChunk[] = [];
  for (const file of readdirSync(folder)
    .filter((name) => /^yt-.*\.txt$/.test(name))
    .sort()) {
    const text = readFileSync(path.join(folder, file), "utf-8");
    const base = file.replace(/\.txt$/, "");
    let current = "";
    let part = 0;
    const flush = () => {
      if (!current.trim()) return;
      part++;
      chunks.push({ id: `${base}#${part}`, file, part, text: current.trim() });
      current = "";
    };
    // one sentence per line, so each fact cites the sentence it comes from
    const sentences = text
      .split(/(?<=[.?!])\s+|\n+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean);
    for (const sentence of sentences) {
      if (current && current.length + sentence.length > CHUNK_CHARS) flush();
      current += `${sentence}\n`;
    }
    flush();
  }
  return chunks;
}
