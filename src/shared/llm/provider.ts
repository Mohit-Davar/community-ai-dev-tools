import * as core from "@actions/core";
import { getConfig, type LLMProviderName } from "@src/shared/config";
import { AnthropicProvider } from "@src/shared/llm/anthropic";
import { GeminiProvider } from "@src/shared/llm/gemini";
import { GroqProvider } from "@src/shared/llm/groq";
import { OpenAIProvider } from "@src/shared/llm/openai";
import type { LLMProvider } from "@src/shared/llm/types";

interface ProviderDefinition {
  create: new (apiKey: string, model: string) => LLMProvider;
  defaultModel: string;
  /** Matches model names that can only belong to this provider. */
  modelPattern: RegExp;
}

/** Checked in this order when the provider has to be inferred. */
const PROVIDERS: Record<LLMProviderName, ProviderDefinition> = {
  gemini: {
    create: GeminiProvider,
    defaultModel: "gemini-3.8-flash",
    modelPattern: /^gemini-/,
  },
  // eslint-disable-next-line perfectionist/sort-objects
  anthropic: {
    create: AnthropicProvider,
    defaultModel: "claude-sonnet-5-6",
    modelPattern: /^claude-/,
  },
  groq: {
    create: GroqProvider,
    defaultModel: "openai/gpt-oss-120b",
    modelPattern: /\//,
  },
  openai: {
    create: OpenAIProvider,
    defaultModel: "gpt-6.1-terra",
    modelPattern: /^(gpt-\d|o\d)/,
  },
};

const PROVIDER_NAMES = Object.keys(PROVIDERS) as LLMProviderName[];

function getApiKey(name: LLMProviderName): string {
  return (
    core.getInput(`${name}-api-key`) ||
    process.env[`${name.toUpperCase()}_API_KEY`] ||
    ""
  );
}

/**
 * Works out which provider and model to use.
 *
 * An explicit `llm.provider` wins. Without one, the model name decides, and
 * failing that, the first provider that has an API key.
 */
export function resolveLLM(): {
  apiKey: string;
  model: string;
  name: LLMProviderName;
} {
  const config = getConfig();
  const configuredModel = config.llm?.model ?? config.review?.model;

  const name =
    config.llm?.provider ??
    PROVIDER_NAMES.find(
      (candidate) =>
        configuredModel &&
        PROVIDERS[candidate].modelPattern.test(configuredModel)
    ) ??
    PROVIDER_NAMES.find((candidate) => getApiKey(candidate)) ??
    "openai";

  const apiKey = getApiKey(name);
  if (!apiKey) {
    throw new Error(
      `No API key for "${name}". Set the "${name}-api-key" input in your workflow.`
    );
  }
  return {
    apiKey,
    model: configuredModel ?? PROVIDERS[name].defaultModel,
    name,
  };
}

/** Creates the client for the configured provider. */
export function getLLMProvider(): LLMProvider {
  const { apiKey, model, name } = resolveLLM();
  core.debug(`Using ${name} (${model})`);
  return new PROVIDERS[name].create(apiKey, model);
}
