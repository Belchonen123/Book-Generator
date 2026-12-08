import { describe, expect, it } from "vitest";

import {
  ANTHROPIC_OUTPUT_EFFORT,
  anthropicMaxTokensForModel,
  buildAnthropicMessageParams,
} from "@/lib/anthropic/message-params";

const args = {
  systemPrompt: "You are an editor.",
  max_tokens: 1000,
  messages: [{ role: "user" as const, content: "Write a scene." }],
};

describe("Anthropic message request construction", () => {
  it("builds a Sonnet 5.5 request without sampling params and without up-front thinking", () => {
    const params = buildAnthropicMessageParams("claude-sonnet-5-5", args, {
      cacheSystem: true,
    });

    expect(params).toMatchObject({
      model: "claude-sonnet-5-5",
      max_tokens: Math.ceil(1000 * 1.3),
      thinking: { type: "between_tools" },
      output_config: { effort: ANTHROPIC_OUTPUT_EFFORT },
      messages: args.messages,
    });
    expect(params.system).toEqual([
      {
        type: "text",
        text: "You are an editor.",
        cache_control: { type: "ephemeral" },
      },
    ]);
    expect(params).not.toHaveProperty("temperature");
    expect(params).not.toHaveProperty("top_p");
    expect(params).not.toHaveProperty("top_k");
    expect(params.thinking).not.toHaveProperty("budget_tokens");
    expect(params.thinking).not.toHaveProperty("display");
  });

  it("turns thinking off on live fallback models and scales only the Sonnet 5 tokenizer", () => {
    const sonnet5 = buildAnthropicMessageParams("claude-sonnet-5", args, {
      cacheSystem: false,
    });
    const sonnet46 = buildAnthropicMessageParams("claude-sonnet-4-6", args, {
      cacheSystem: false,
    });

    expect(sonnet5.thinking).toEqual({ type: "disabled" });
    expect(sonnet5.output_config).toEqual({ effort: "high" });
    expect(sonnet5.max_tokens).toBe(Math.ceil(1000 * 1.3));
    expect(sonnet5.system).toBe("You are an editor.");

    expect(sonnet46.thinking).toEqual({ type: "disabled" });
    expect(sonnet46.output_config).toEqual({ effort: "high" });
    expect(sonnet46.max_tokens).toBe(1000);
    expect(sonnet46).not.toHaveProperty("temperature");
  });

  it("omits thinking and effort for an unknown override and caps scaled output at 128k", () => {
    const unknown = buildAnthropicMessageParams("claude-haiku-4-5-20251001", args, {
      cacheSystem: false,
    });
    expect(unknown.thinking).toBeUndefined();
    expect(unknown.output_config).toBeUndefined();
    expect(unknown.max_tokens).toBe(1000);
    expect(unknown).not.toHaveProperty("temperature");

    expect(anthropicMaxTokensForModel("claude-sonnet-5-5", 200_000)).toBe(128_000);
    expect(anthropicMaxTokensForModel("claude-sonnet-4-6", 200_000)).toBe(128_000);
  });
});
