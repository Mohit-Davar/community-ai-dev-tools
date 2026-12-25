import type { DocumentEdit } from "@src/features/push/generator";
import type { ValidationResult } from "@src/features/push/validator";

/**
 * Applies and validates LLM-generated document edits.
 *
 * Supported operations:
 * - `replace`: Replaces an existing unique string in the document.
 * - `append`: Appends new content to the end of the document.
 *
 * Validation ensures:
 * - Replace targets exist exactly once.
 * - Markdown code fences remain balanced.
 *
 * @example
 * const currentContent = "Hello world";
 * const edits = [{ operation: "replace", search: "world", replace: "universe" }];
 * const result = validateEdits(currentContent, edits, "+ some diff");
 * result.isValid === true
 * result.updatedContent === "Hello universe"
 *
 * @param currentContent - Original document content.
 * @param edits - LLM-generated edit operations.
 * @param codeDiff - Raw git diff (used for lightweight sanity checks).
 * @returns Validation result containing either the updated document or the failure reason.
 */
export function validateEdits(
  currentContent: string,
  edits: DocumentEdit[],
  codeDiff: string
): ValidationResult {
  let updatedContent = currentContent;

  for (const edit of edits) {
    if (edit.operation === "append") {
      if (!edit.content?.trim()) {
        return { isValid: false, reason: "Append operation has no content." };
      }
      // Example: updatedContent = "Title", edit.content = "Subtitle"
      // Result: "Title\n\nSubtitle"
      updatedContent = updatedContent.trimEnd() + "\n\n" + edit.content;
      continue;
    }

    // Example: edit = { operation: "replace", search: "", replace: "new data" }
    // This is rejected because we don't know what to replace.
    if (!edit.search) {
      return {
        isValid: false,
        reason: "Replace operation contains an empty search string.",
      };
    }

    if (edit.replace === null) {
      return {
        isValid: false,
        reason: "Replace operation has no replacement text.",
      };
    }

    const firstIndex = updatedContent.indexOf(edit.search);
    // Example: If updatedContent is "apple banana" and edit.search is "orange",
    // firstIndex is -1. We must reject since the target text is missing.
    if (firstIndex === -1) {
      return {
        isValid: false,
        reason: `Search pattern not found: "${edit.search.slice(0, 50)}..."`,
      };
    }

    // Example: If updatedContent is "apple apple" and edit.search is "apple",
    // firstIndex is 0 but lastIndexOf is 6. We reject it to prevent replacing the wrong occurrence.
    if (firstIndex !== updatedContent.lastIndexOf(edit.search)) {
      return {
        isValid: false,
        reason: `Search pattern is not unique: "${edit.search.slice(0, 50)}..."`,
      };
    }

    // Example: updatedContent = "abc", search = "b", replace = "X"
    // slice(0, 1) -> "a"
    // edit.replace -> "X"
    // slice(1 + 1) -> "c"
    // Result: "aXc"
    updatedContent =
      updatedContent.slice(0, firstIndex) +
      edit.replace +
      updatedContent.slice(firstIndex + edit.search.length);
  }

  // Ensure markdown code fences remain balanced.
  // Example: If the original file had two ``` marks (one open, one close),
  // but the LLM outputted three ``` marks, it leaves a trailing unclosed block.
  const originalFenceCount = (currentContent.match(/```/g) ?? []).length;
  const updatedFenceCount = (updatedContent.match(/```/g) ?? []).length;
  if (originalFenceCount % 2 === 0 && updatedFenceCount % 2 !== 0) {
    return {
      isValid: false,
      reason: "Generated document contains an unclosed markdown code block.",
    };
  }

  // Example: If a 100-character document is edited, and the new version is 5,000 characters,
  // but the codeDiff was only 20 characters long, the LLM likely hallucinated massive text chunks.
  const changeSize = Math.abs(updatedContent.length - currentContent.length);
  if (
    currentContent.length > 0 &&
    changeSize > Math.max(currentContent.length * 5, codeDiff.length * 20)
  ) {
    return {
      isValid: false,
      reason:
        "Generated document change is unexpectedly large relative to the original document.",
    };
  }

  return {
    isValid: true,
    reason: "",
    updatedContent,
  };
}

/** Checks a newly written page before it is published. */
export function validateNewDocument(content: string): ValidationResult {
  if (!content.trim()) {
    return { isValid: false, reason: "Generated page is empty." };
  }
  const fenceCount = (content.match(/```/g) ?? []).length;
  if (fenceCount % 2 !== 0) {
    return {
      isValid: false,
      reason: "Generated page contains an unclosed markdown code block.",
    };
  }
  return { isValid: true, reason: "", updatedContent: content };
}
