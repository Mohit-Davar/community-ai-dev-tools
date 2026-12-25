import { type Config, getConfig } from "@src/shared/config";
import { resolveLLM } from "@src/shared/llm";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@src/shared/config", () => ({ getConfig: vi.fn() }));

function setup(config: Config, keys: string[]) {
  vi.mocked(getConfig).mockReturnValue(config);
  for (const name of ["OPENAI", "ANTHROPIC", "GEMINI", "GROQ"]) {
    vi.stubEnv(`${name}_API_KEY`, keys.includes(name) ? "key" : "");
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("resolveLLM", () => {
  it("uses the configured provider even when other keys are set", () => {
    setup({ llm: { provider: "groq" } }, ["OPENAI", "GROQ"]);
    expect(resolveLLM()).toMatchObject({
      model: "openai/gpt-oss-120b",
      name: "groq",
    });
  });

  it("infers the provider from the model", () => {
    setup({ llm: { model: "claude-sonnet-5-6" } }, ["OPENAI", "ANTHROPIC"]);
    expect(resolveLLM().name).toBe("anthropic");
  });

  it("still honours review.model", () => {
    setup({ review: { model: "gemini-3.8-flash" } }, ["OPENAI", "GEMINI"]);
    expect(resolveLLM()).toMatchObject({
      model: "gemini-3.8-flash",
      name: "gemini",
    });
  });

  it("falls back to whichever key is available", () => {
    setup({}, ["GEMINI"]);
    expect(resolveLLM().name).toBe("gemini");
  });

  it("explains which key is missing", () => {
    setup({ llm: { provider: "anthropic" } }, ["OPENAI"]);
    expect(() => resolveLLM()).toThrow('"anthropic-api-key"');
  });
});
