import { AnthropicProvider } from "@src/shared/llm/anthropic";
import { GeminiProvider } from "@src/shared/llm/gemini";
import { GroqProvider } from "@src/shared/llm/groq";
import { OpenAIProvider } from "@src/shared/llm/openai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const answer = { edits: [{ note: null, text: "hi" }] };
const request = {
  schema: z.object({
    edits: z.array(z.object({ note: z.string().nullable(), text: z.string() })),
  }),
  schemaName: "document_edits",
  systemPrompt: "system",
  userMessage: "user",
};

const fetchMock = vi.fn();

function reply(body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    })
  );
}

async function sentRequest() {
  const [url, init] = fetchMock.mock.calls[0]!;
  const body = await new Response(init.body).text();
  return { body: JSON.parse(body), url: String(url) };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("LLM providers", () => {
  it("asks OpenAI for output that matches the schema", async () => {
    reply({
      id: "r",
      object: "response",
      output: [
        {
          content: [
            {
              annotations: [],
              text: JSON.stringify(answer),
              type: "output_text",
            },
          ],
          role: "assistant",
          type: "message",
        },
      ],
      status: "completed",
    });
    expect(await new OpenAIProvider("k", "m").call(request)).toEqual(answer);

    const { body, url } = await sentRequest();
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(body.text.format.type).toBe("json_schema");
    expect(body.text.format.schema.required).toEqual(["edits"]);
  });

  it("asks Groq for output that matches the schema", async () => {
    reply({
      choices: [
        {
          finish_reason: "stop",
          index: 0,
          message: { content: JSON.stringify(answer), role: "assistant" },
        },
      ],
    });
    expect(await new GroqProvider("k", "m").call(request)).toEqual(answer);

    const { body, url } = await sentRequest();
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.response_format.json_schema.schema.required).toEqual(["edits"]);
  });

  it("asks Anthropic for output that matches the schema", async () => {
    reply({
      content: [{ text: JSON.stringify(answer), type: "text" }],
      role: "assistant",
      stop_reason: "end_turn",
      type: "message",
    });
    expect(await new AnthropicProvider("k", "m").call(request)).toEqual(answer);

    const { body } = await sentRequest();
    expect(body.output_config.format.schema.required).toEqual(["edits"]);
  });

  it("asks Gemini for output that matches the schema", async () => {
    reply({
      candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }],
    });
    expect(await new GeminiProvider("k", "m").call(request)).toEqual(answer);

    const { body } = await sentRequest();
    expect(body.generationConfig.responseJsonSchema.required).toEqual([
      "edits",
    ]);
  });

  it("rejects Gemini output that does not match the schema", async () => {
    reply({ candidates: [{ content: { parts: [{ text: '{"edits":1}' }] } }] });
    await expect(new GeminiProvider("k", "m").call(request)).rejects.toThrow();
  });
});
