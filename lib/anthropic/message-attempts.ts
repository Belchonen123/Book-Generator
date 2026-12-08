import { APIError } from "@anthropic-ai/sdk";
import { MessageStream } from "@anthropic-ai/sdk/lib/MessageStream";
import type { Message } from "@anthropic-ai/sdk/resources/messages";

import { getAnthropicClient } from "@/lib/anthropic/client";
import {
  buildAnthropicMessageParams,
  type AnthropicMessagesArgs,
} from "@/lib/anthropic/message-params";
import {
  isRetiredAnthropicTextModel,
  logRetiredAnthropicModel,
} from "@/lib/anthropic/text-model";

type RetryDecision = "stop" | "try_plain_system" | "next_model";

/**
 * Returns a retry decision given an Anthropic SDK error. Callers are responsible
 * for attempt loops; this function is stateless.
 */
function classifyAnthropicCreateError(
  err: unknown,
  usedCachedSystem: boolean,
): RetryDecision {
  if (err instanceof Error && err.message.includes("ANTHROPIC_API_KEY")) {
    return "stop";
  }
  if (!(err instanceof APIError) || err.status === undefined) {
    return "stop";
  }

  const { status } = err;
  const msg = err.message.toLowerCase();

  if (status === 401 || status === 403 || status === 429) {
    return "stop";
  }
  if (status === 404 || err.type === "not_found_error") {
    return "next_model";
  }
  if (status === 400) {
    if (
      usedCachedSystem &&
      (msg.includes("cache") || msg.includes("cache_control"))
    ) {
      return "try_plain_system";
    }
    if (
      msg.includes("model") ||
      msg.includes("not_found") ||
      msg.includes("invalid_request_error")
    ) {
      return "next_model";
    }
    return usedCachedSystem ? "try_plain_system" : "next_model";
  }
  if (status >= 500) {
    return "stop";
  }
  return "stop";
}

function isRetiredModelFailure(err: unknown): boolean {
  return (
    err instanceof APIError &&
    (err.status === 404 || err.type === "not_found_error")
  );
}

async function createWithModelFallback<T>(
  models: string[],
  send: (
    model: string,
    cacheSystem: boolean,
  ) => Promise<T>,
): Promise<{ value: T; modelUsed: string }> {
  let lastErr: unknown;
  let tried = false;

  for (const model of models) {
    if (isRetiredAnthropicTextModel(model)) {
      logRetiredAnthropicModel(
        model,
        "is retired and was not called. Trying the next live model.",
      );
      continue;
    }
    tried = true;
    for (const mode of ["cached", "plain"] as const) {
      const usedCache = mode === "cached";
      try {
        const value = await send(model, usedCache);
        return { value, modelUsed: model };
      } catch (err) {
        lastErr = err;
        if (isRetiredModelFailure(err)) {
          logRetiredAnthropicModel(
            model,
            "is retired or unavailable (HTTP 404 not_found_error). Trying the next live model.",
          );
        }
        const decision = classifyAnthropicCreateError(err, usedCache);
        if (decision === "stop") {
          throw err;
        }
        if (decision === "try_plain_system" && usedCache) {
          continue;
        }
        if (decision === "next_model") {
          break;
        }
      }
    }
  }

  if (!tried) {
    throw new Error(
      "No live Anthropic text model was available. Set ANTHROPIC_TEXT_MODEL to a current model such as claude-sonnet-5-5.",
    );
  }
  throw lastErr;
}

export async function anthropicMessagesCreateNonStreaming(
  args: AnthropicMessagesArgs,
  models: string[],
): Promise<{ message: Message; modelUsed: string }> {
  const { value, modelUsed } = await createWithModelFallback(models, (model, cacheSystem) =>
    getAnthropicClient().messages.create({
      ...buildAnthropicMessageParams(model, args, { cacheSystem }),
      stream: false,
    }),
  );
  return { message: value, modelUsed };
}

export async function anthropicMessagesCreateStreaming(
  args: AnthropicMessagesArgs,
  models: string[],
): Promise<{ stream: MessageStream; modelUsed: string }> {
  const { value, modelUsed } = await createWithModelFallback(models, async (model, cacheSystem) => {
    const stream = getAnthropicClient().messages.stream(
      buildAnthropicMessageParams(model, args, { cacheSystem }),
    );
    // `stream()` returns before the HTTP response. Wait until the connection
    // succeeds so a retired model (HTTP 404) falls through before any tokens
    // are forwarded to the client.
    try {
      await stream.withResponse();
    } catch (err) {
      stream.abort();
      throw err;
    }
    return stream;
  });
  return { stream: value, modelUsed };
}

/**
 * The Vercel AI SDK `AnthropicStream` `onFinal` callback sometimes receives an
 * empty string even when the model produced text (stream event shape vs.
 * `streamable` aggregation mismatch). The Anthropic `MessageStream` still
 * holds the final assistant text; call `finalText()` after the stream ends.
 */
export async function getChapterTextForPersistence(
  messageStream: MessageStream,
  aiSdkOnFinalText: string,
): Promise<string> {
  const fromSdk = aiSdkOnFinalText.trim();
  if (fromSdk) return fromSdk;
  try {
    return (await messageStream.finalText()).trim();
  } catch {
    return "";
  }
}

export type { AnthropicMessagesArgs };
