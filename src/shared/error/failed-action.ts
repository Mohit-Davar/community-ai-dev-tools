import * as core from "@actions/core";

/** Joins an error's message with the messages of everything that caused it. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause
    ? `${error.message}\nCaused by: ${describeError(error.cause)}`
    : error.message;
}

/**
 * Marks the GitHub Action as failed.
 *
 * @param contextMessage - What was being done when the error occurred.
 * @param error - The error that was thrown.
 */
export function exitFailedAction(contextMessage: string, error: unknown): void {
  if (error instanceof Error && error.stack) {
    core.debug(error.stack);
  }
  core.setFailed(`${contextMessage}: ${describeError(error)}`);
}
