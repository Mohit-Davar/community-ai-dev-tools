/**
 * Problems that did not stop the run: a failed LLM call, a batch kept without
 * classification, a section left empty. Stages record them and carry on; they
 * are listed at the end of the run, and a re-run retries them.
 */
const problems: Array<{ stage: string; message: string }> = [];

export function recordProblem(stage: string, message: string): void {
  problems.push({ stage, message });
}

export function runProblems(): ReadonlyArray<{ stage: string; message: string }> {
  return problems;
}
