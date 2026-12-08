import type {
  MessageCreateParamsBase,
  MessageParam,
  TextBlockParam,
} from "@anthropic-ai/sdk/resources/messages";

/**
 * Claude API default for Sonnet 5.5, and the highest effort `between_tools` accepts.
 * Sampling parameters (`temperature`, `top_p`, `top_k`) are omitted: API version
 * 2026-10-21 rejects them, and Sonnet 5.5 rejects them on earlier API versions too.
 * https://platform.claude.com/docs/en/models/sonnet-5-5/migration-guide
 */
export const ANTHROPIC_OUTPUT_EFFORT = "high" as const;

/**
 * Sonnet 5 and Sonnet 5.5 share a tokenizer that emits about 30% more tokens
 * than Sonnet 4.5 / 4.6 for the same text. Scale the caller's budget so the
 * same prose still fits. Synchronous Messages API output cap is 128k.
 */
const SONNET_5_TOKEN_MULTIPLIER = 1.3;
const ANTHROPIC_MAX_OUTPUT_TOKENS = 128_000;

export type AnthropicMessagesArgs = {
  systemPrompt: string;
  max_tokens: number;
  messages: MessageParam[];
};

type KnownAnthropicTextModel =
  | "claude-sonnet-5-5"
  | "claude-sonnet-5"
  | "claude-sonnet-4-6";

function knownModel(model: string): KnownAnthropicTextModel | null {
  if (
    model === "claude-sonnet-5-5" ||
    model === "claude-sonnet-5" ||
    model === "claude-sonnet-4-6"
  ) {
    return model;
  }
  return null;
}

export function anthropicMaxTokensForModel(model: string, requested: number): number {
  const known = knownModel(model);
  const usesSonnet5Tokenizer =
    known === "claude-sonnet-5-5" || known === "claude-sonnet-5";
  const scaled = usesSonnet5Tokenizer
    ? Math.ceil(requested * SONNET_5_TOKEN_MULTIPLIER)
    : requested;
  return Math.min(ANTHROPIC_MAX_OUTPUT_TOKENS, Math.max(1, scaled));
}

/**
 * Messages API body for one model.
 *
 * Sonnet 5.5 thinks adaptively when `thinking` is omitted, and that thinking
 * counts toward `max_tokens`. These calls previously ran with thinking off, so
 * Sonnet 5.5 gets `thinking: { type: "between_tools" }` (no up-front thinking;
 * `disabled` is a 400 on this model). Sonnet 5 and Sonnet 4.6 accept `disabled`.
 * Unknown overrides omit thinking and effort so we don't send a mode that model
 * rejects.
 */
export function buildAnthropicMessageParams(
  model: string,
  args: AnthropicMessagesArgs,
  options: { cacheSystem: boolean },
): MessageCreateParamsBase {
  const system: string | TextBlockParam[] = options.cacheSystem
    ? [
        {
          type: "text",
          text: args.systemPrompt,
          cache_control: { type: "ephemeral" },
        },
      ]
    : args.systemPrompt;

  const params: MessageCreateParamsBase = {
    model,
    max_tokens: anthropicMaxTokensForModel(model, args.max_tokens),
    system,
    messages: args.messages,
  };

  const known = knownModel(model);
  if (known === "claude-sonnet-5-5") {
    params.thinking = { type: "between_tools" };
    params.output_config = { effort: ANTHROPIC_OUTPUT_EFFORT };
  } else if (known === "claude-sonnet-5" || known === "claude-sonnet-4-6") {
    params.thinking = { type: "disabled" };
    params.output_config = { effort: ANTHROPIC_OUTPUT_EFFORT };
  }

  return params;
}
