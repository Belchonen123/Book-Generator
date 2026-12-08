import { logServerError } from "@/lib/utils/errors";

/**
 * Default Messages API model. Claude Sonnet 5.5 replaced the retired
 * Sonnet 4.5 / Sonnet 4 snapshots.
 * https://platform.claude.com/docs/en/models/sonnet-5-5/migration-guide
 */
export const DEFAULT_ANTHROPIC_TEXT_MODEL = "claude-sonnet-5-5";

/**
 * Live Claude API text models tried after the primary.
 * Order is newest compatible Sonnet first. Retired IDs must not appear here.
 * Status as of the 2026-12-08 deprecation table:
 * https://platform.claude.com/docs/en/about-claude/model-deprecations
 */
export const LIVE_ANTHROPIC_TEXT_FALLBACKS = [
  "claude-sonnet-5",
  "claude-sonnet-4-6",
] as const;

/**
 * Models the Claude API no longer serves. A request to one of these returns
 * HTTP 404 not_found_error, which Anthropic reports to the account owner.
 * Includes dated IDs and the undated aliases called out in the retirement notes.
 */
const RETIRED_ANTHROPIC_TEXT_MODELS = new Set<string>([
  "claude-sonnet-4-5-20250929",
  "claude-sonnet-4-5",
  "claude-sonnet-4-20250514",
  "claude-sonnet-4",
  "claude-3-7-sonnet-20250219",
  "claude-3-5-sonnet-20241022",
  "claude-3-5-sonnet-20240620",
  "claude-3-sonnet-20240229",
  "claude-3-5-haiku-20241022",
  "claude-3-haiku-20240307",
  "claude-3-opus-20240229",
  "claude-opus-4-1-20250805",
  "claude-opus-4-20250514",
  "claude-opus-4",
  "claude-2.0",
  "claude-2.1",
  "claude-1.0",
  "claude-1.1",
  "claude-1.2",
  "claude-1.3",
  "claude-instant-1.0",
  "claude-instant-1.1",
  "claude-instant-1.2",
]);

/** Public Claude model ids only. Other strings (for example a key pasted into the env var) are not logged. */
function isClaudeModelId(model: string): boolean {
  return /^claude-[a-z0-9][a-z0-9._-]{0,80}$/i.test(model);
}

function modelIdForLog(model: string): string {
  return isClaudeModelId(model) ? model : "(unrecognized model id omitted)";
}

export function isRetiredAnthropicTextModel(model: string): boolean {
  return RETIRED_ANTHROPIC_TEXT_MODELS.has(model);
}

export function logRetiredAnthropicModel(model: string, detail: string): void {
  logServerError(
    "anthropic.retired-model",
    new Error(`Anthropic model "${modelIdForLog(model)}" ${detail}`),
  );
}

/**
 * Models to try, primary first.
 * `ANTHROPIC_TEXT_MODEL` overrides the primary when it names a live model.
 * A retired override is not called; the error is logged and the live list is used.
 */
export function anthropicTextModelsToTry(): string[] {
  const fromEnv = process.env.ANTHROPIC_TEXT_MODEL?.trim();
  const out: string[] = [];

  const pushLive = (model: string): void => {
    if (!model || out.includes(model) || isRetiredAnthropicTextModel(model)) return;
    out.push(model);
  };

  if (fromEnv && !isClaudeModelId(fromEnv)) {
    logServerError(
      "anthropic.retired-model",
      new Error(
        "ANTHROPIC_TEXT_MODEL is not a Claude model id and was ignored. Using the default live model list.",
      ),
    );
  } else if (fromEnv && isRetiredAnthropicTextModel(fromEnv)) {
    logRetiredAnthropicModel(
      fromEnv,
      "is retired and was not called. Clear ANTHROPIC_TEXT_MODEL or set it to a live model such as claude-sonnet-5-5. Trying the next live model.",
    );
  } else if (fromEnv) {
    out.push(fromEnv);
  }

  pushLive(DEFAULT_ANTHROPIC_TEXT_MODEL);

  for (const model of LIVE_ANTHROPIC_TEXT_FALLBACKS) pushLive(model);

  if (out.length === 0) {
    out.push(DEFAULT_ANTHROPIC_TEXT_MODEL);
  }
  return out;
}
