import chalk from "chalk";
import "dotenv/config";
import path from "path";
import type { DocType } from "@/types/index";

/** Reads a required environment variable; exits when it is missing or empty. */
function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(
      chalk.red.bold(`${name} is missing. Add it to your environment and try again.`)
    );
    process.exit(1);
  }
  return value;
}

export type LlmProvider = "anthropic" | "nvidia";

const provider = (process.env.LLM_PROVIDER?.trim() || "anthropic").toLowerCase();
if (provider !== "anthropic" && provider !== "nvidia") {
  console.error(
    chalk.red.bold(`LLM_PROVIDER must be "anthropic" or "nvidia", got "${provider}".`)
  );
  process.exit(1);
}
export const LLM_PROVIDER: LlmProvider = provider;

export const ANTHROPIC_API_KEY =
  LLM_PROVIDER === "anthropic" ? requireEnv("ANTHROPIC_API_KEY") : "";
export const CLAUDE_MODEL = "claude-haiku-5-5";

/** NVIDIA NIM (build.nvidia.com): OpenAI-compatible, free tier measured at about 10 requests a minute per model. */
/** Comma-separated; each key has its own rate limit, so more keys mean more requests a minute. */
export const NVIDIA_API_KEYS =
  LLM_PROVIDER === "nvidia"
    ? requireEnv("NVIDIA_API_KEY")
        .split(",")
        .map((key) => key.trim())
        .filter(Boolean)
    : [];
export const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
export const NVIDIA_MODEL =
  process.env.NVIDIA_MODEL?.trim() || "nvidia/nemotron-3-super-120b-a12b";

/** Requests per minute sent to NIM per key; kept under the measured limit. */
export const NVIDIA_RPM = Number(process.env.NVIDIA_RPM) || 8;

export const LLM_MODEL = LLM_PROVIDER === "nvidia" ? NVIDIA_MODEL : CLAUDE_MODEL;
/** Parallel LLM calls per stage. NIM paces requests in callStructured. */
export const LLM_CONCURRENCY = LLM_PROVIDER === "nvidia" ? 12 : 4;
export const PIPELINE_ROOT = path.resolve(requireEnv("PIPELINE_ROOT"));

export const kbDir = () => path.join(PIPELINE_ROOT, "knowledge-base");
/** Per-feature directory holding every stage artifact. */
export const stageDir = (featureId: string) => path.join(kbDir(), featureId);
export const stageFile = (featureId: string, name: string) =>
  path.join(stageDir(featureId), name);
export const extractCacheDir = (featureId: string) =>
  path.join(stageDir(featureId), "extract-cache");

export const genDocsDir = (featureId: string) =>
  path.join(PIPELINE_ROOT, "docs", featureId);
export const gitbookDocsDir = (featureId: string, docType: DocType) =>
  path.join(PIPELINE_ROOT, "docs", featureId, "gitbook", docType);
export const confluenceDocsDir = (featureId: string, docType: DocType) =>
  path.join(PIPELINE_ROOT, "docs", featureId, "confluence", docType);
