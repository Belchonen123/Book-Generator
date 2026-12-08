import { APIError } from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createMock = vi.fn();
const streamMock = vi.fn();

vi.mock("@/lib/anthropic/client", () => ({
  getAnthropicClient: () => ({
    messages: {
      create: createMock,
      stream: streamMock,
    },
  }),
}));

import {
  anthropicMessagesCreateNonStreaming,
  anthropicMessagesCreateStreaming,
} from "@/lib/anthropic/message-attempts";

const args = {
  systemPrompt: "System",
  max_tokens: 100,
  messages: [{ role: "user" as const, content: "Hello" }],
};

function notFound(model: string): APIError {
  return new APIError(
    404,
    { error: { type: "not_found_error", message: `model: ${model}` } },
    `model: ${model}`,
    undefined,
    "not_found_error",
  );
}

describe("anthropic message attempts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not call a known retired model and uses the next live one", async () => {
    createMock.mockResolvedValue({
      model: "claude-sonnet-5-5",
      content: [{ type: "text", text: "ok" }],
    });

    const result = await anthropicMessagesCreateNonStreaming(args, [
      "claude-sonnet-4-20250514",
      "claude-sonnet-5-5",
    ]);

    expect(result.modelUsed).toBe("claude-sonnet-5-5");
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({
      model: "claude-sonnet-5-5",
      thinking: { type: "between_tools" },
      stream: false,
    });
    expect(createMock.mock.calls[0]?.[0]).not.toHaveProperty("temperature");
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[anthropic.retired-model]"),
      expect.stringContaining("claude-sonnet-4-20250514"),
    );
  });

  it("logs a 404 from a model that was retired after this list shipped and tries the next model", async () => {
    createMock
      .mockRejectedValueOnce(notFound("claude-sonnet-5-5"))
      .mockResolvedValueOnce({
        model: "claude-sonnet-5",
        content: [{ type: "text", text: "recovered" }],
      });

    const result = await anthropicMessagesCreateNonStreaming(args, [
      "claude-sonnet-5-5",
      "claude-sonnet-5",
    ]);

    expect(result.modelUsed).toBe("claude-sonnet-5");
    expect(result.message.content).toEqual([{ type: "text", text: "recovered" }]);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls[1]?.[0]).toMatchObject({
      model: "claude-sonnet-5",
      thinking: { type: "disabled" },
      max_tokens: Math.ceil(100 * 1.3),
    });
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("[anthropic.retired-model]"),
      expect.stringContaining("HTTP 404 not_found_error"),
    );
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).not.toContain("sk-");
  });

  it("stops on authentication errors without trying another model", async () => {
    const authError = new APIError(
      401,
      { error: { type: "authentication_error", message: "invalid x-api-key" } },
      "invalid x-api-key",
      undefined,
      "authentication_error",
    );
    createMock.mockRejectedValue(authError);

    await expect(
      anthropicMessagesCreateNonStreaming(args, ["claude-sonnet-5-5", "claude-sonnet-5"]),
    ).rejects.toBe(authError);
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("streams with the same Sonnet 5.5 body and without a sampling parameter", async () => {
    const stream = {
      async *[Symbol.asyncIterator]() {},
      withResponse: vi.fn().mockResolvedValue({ response: new Response(null, { status: 200 }) }),
      abort: vi.fn(),
    };
    streamMock.mockReturnValue(stream);

    const result = await anthropicMessagesCreateStreaming(args, ["claude-sonnet-5-5"]);

    expect(result.stream).toBe(stream);
    expect(result.modelUsed).toBe("claude-sonnet-5-5");
    const payload = streamMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      model: "claude-sonnet-5-5",
      thinking: { type: "between_tools" },
      output_config: { effort: "high" },
      max_tokens: 130,
    });
    expect(payload).not.toHaveProperty("temperature");
    expect(payload).not.toHaveProperty("top_p");
    expect(payload).not.toHaveProperty("top_k");
    expect(payload).not.toHaveProperty("stream");
    expect(stream.withResponse).toHaveBeenCalledTimes(1);
  });

  it("falls back when a streaming model is retired before any tokens are sent", async () => {
    const retired = {
      withResponse: vi.fn().mockRejectedValue(notFound("claude-sonnet-5-5")),
      abort: vi.fn(),
    };
    const live = {
      async *[Symbol.asyncIterator]() {},
      withResponse: vi.fn().mockResolvedValue({ response: new Response(null, { status: 200 }) }),
      abort: vi.fn(),
    };
    streamMock.mockReturnValueOnce(retired).mockReturnValueOnce(live);

    const result = await anthropicMessagesCreateStreaming(args, [
      "claude-sonnet-5-5",
      "claude-sonnet-5",
    ]);

    expect(result.modelUsed).toBe("claude-sonnet-5");
    expect(result.stream).toBe(live);
    expect(retired.abort).toHaveBeenCalledTimes(1);
    expect(streamMock.mock.calls[1]?.[0]).toMatchObject({
      model: "claude-sonnet-5",
      thinking: { type: "disabled" },
    });
  });
});
