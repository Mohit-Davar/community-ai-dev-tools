import * as core from "@actions/core";
import * as github from "@actions/github";
import { handlePullRequest } from "@src/features/pr/handler";
import { handleMerge } from "@src/features/push/handler";
import {
  exitFailedAction,
  expectError,
  type PlatformCredentials,
} from "@src/shared";

function readCredentials(): PlatformCredentials {
  const baseUrl = core.getInput("confluence-base-url");
  const username = core.getInput("confluence-username");
  const apiToken = core.getInput("confluence-api-token");
  return {
    confluence:
      baseUrl && username && apiToken
        ? { apiToken, baseUrl, username }
        : undefined,
    docsGithubToken: core.getInput("docs-token") || undefined,
  };
}

/** "Re-run failed jobs" in the GitHub UI starts the job with a higher attempt number. */
function shouldRetryFailed(): boolean {
  return (
    core.getInput("rerun-failed") === "true" ||
    Number(process.env["GITHUB_RUN_ATTEMPT"]) > 1
  );
}

async function run() {
  const token = core.getInput("github-token", { required: true });
  const { context } = github;
  const { owner, repo } = context.repo;

  if (context.eventName !== "pull_request") {
    core.notice(`Unsupported event: "${context.eventName}".`);
    return;
  }

  const pr = context.payload.pull_request;
  if (!pr) {
    core.setFailed("Pull request payload was not found.");
    return;
  }

  if (context.payload.action === "closed") {
    if (!pr["merged"]) {
      core.info("Pull request was closed without merging. Nothing to do.");
      return;
    }
    const [error] = await expectError(
      handleMerge({
        credentials: readCredentials(),
        owner,
        prNumber: pr.number,
        repo,
        retryFailed: shouldRetryFailed(),
        token,
      })
    );
    if (error) {
      exitFailedAction("Documentation update failed", error);
    }
    return;
  }

  const [error] = await expectError(
    handlePullRequest({
      commitSha: pr["head"]["sha"],
      owner,
      prNumber: pr.number,
      repo,
      token,
    })
  );
  if (error) {
    exitFailedAction("Pull request review failed", error);
  }
}

run().catch((error) => exitFailedAction("Mifos Hawk failed", error));
