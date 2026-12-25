import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { ANTHROPIC_API_KEY, NVIDIA_API_KEYS, NVIDIA_BASE_URL } from "@/config/index";

/** The SDKs retry rate limits (429), timeouts and 5xx errors with exponential backoff. */
export const anthropic = new Anthropic({
  apiKey: ANTHROPIC_API_KEY || "unused",
  maxRetries: 5,
});

/** NVIDIA NIM speaks the OpenAI API; one client per key, paced in callStructured. */
export const nvidiaClients = NVIDIA_API_KEYS.map(
  (apiKey) =>
    new OpenAI({ apiKey, baseURL: NVIDIA_BASE_URL, maxRetries: 0, timeout: 420_000 })
);
