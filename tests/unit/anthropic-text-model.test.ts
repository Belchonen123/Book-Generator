import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_ANTHROPIC_TEXT_MODEL,
  LIVE_ANTHROPIC_TEXT_FALLBACKS,
  anthropicTextModelsToTry,
  isRetiredAnthropicTextModel,
} from "@/lib/anthropic/text-model";

describe("anthropic text model selection", () => {
  beforeEach(() => {
    delete process.env.ANTHROPIC_TEXT_MODEL;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.ANTHROPIC_TEXT_MODEL;
    vi.restoreAllMocks();
  });

  it("defaults to claude-sonnet-5-5 and then only live Sonnet fallbacks", () => {
    expect(anthropicTextModelsToTry()).toEqual([
      "claude-sonnet-5-5",
      "claude-sonnet-5",
      "claude-sonnet-4-6",
    ]);
    expect(DEFAULT_ANTHROPIC_TEXT_MODEL).toBe("claude-sonnet-5-5");
    for (const model of [DEFAULT_ANTHROPIC_TEXT_MODEL, ...LIVE_ANTHROPIC_TEXT_FALLBACKS]) {
      expect(isRetiredAnthropicTextModel(model)).toBe(false);
    }
    expect(console.error).not.toHaveBeenCalled();
  });

  it("keeps a live ANTHROPIC_TEXT_MODEL override first and does not duplicate it", () => {
    process.env.ANTHROPIC_TEXT_MODEL = " claude-sonnet-4-6 ";
    expect(anthropicTextModelsToTry()).toEqual([
      "claude-sonnet-4-6",
      "claude-sonnet-5-5",
      "claude-sonnet-5",
    ]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("logs and skips a retired override instead of calling it", () => {
    process.env.ANTHROPIC_TEXT_MODEL = "claude-sonnet-4-5-20250929";
    expect(anthropicTextModelsToTry()).toEqual([
      "claude-sonnet-5-5",
      "claude-sonnet-5",
      "claude-sonnet-4-6",
    ]);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[anthropic.retired-model]"),
      expect.stringContaining("claude-sonnet-4-5-20250929"),
    );
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[anthropic.retired-model]"),
      expect.stringContaining("was not called"),
    );
  });

  it("ignores an override that is not a Claude model id and does not log the value", () => {
    process.env.ANTHROPIC_TEXT_MODEL = "sk-ant-secret-value";
    expect(anthropicTextModelsToTry()).toEqual([
      "claude-sonnet-5-5",
      "claude-sonnet-5",
      "claude-sonnet-4-6",
    ]);
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).toContain("not a Claude model id");
    expect(logged).not.toContain("sk-ant-secret-value");
  });
});
