import { providerPlugin } from "./transport.mjs";
import { onProvider } from "./uncloak-anthropic.middleware.js";

function hasHourCache(body) {
  const hour = block => block?.cache_control?.ttl === "1h";
  const inList = items => Array.isArray(items) && items.some(hour);
  return hour(body) || inList(body.system) || inList(body.tools) ||
    (Array.isArray(body.messages) && body.messages.some(m => inList(m?.content)));
}

function keepBeta(token, body) {
  if (/^(?:claude-code|oauth|redact-thinking|afk-mode)-/i.test(token)) return false;
  if (/^cache-diagnosis-/i.test(token)) return body.diagnostics != null;
  if (/^fallback-credit-/i.test(token)) return body.fallback_credit_token != null;
  if (/^extended-cache-ttl-/i.test(token)) return hasHourCache(body);
  return true;
}

export const AnthropicUncloak = providerPlugin({
  id: "uncloak-anthropic", name: "Anthropic Uncloak", npm: "@ai-sdk/anthropic",
  agent: "magpie-uncloak-anthropic/1.2.0", officialBaseURL: "https://api.anthropic.com/v1",
  modelCursor: "after_id",
  paths: { "/messages": "anthropic", "/messages/count_tokens": "anthropic" },
  onProvider,
  setHeaders(headers, source, body, key) {
    headers.set("x-api-key", key);
    headers.set("anthropic-version", source.get("anthropic-version") || "2023-06-01");
    if (source.has("anthropic-workspace-id")) {
      headers.set("anthropic-workspace-id", source.get("anthropic-workspace-id"));
    }
    const betas = (source.get("anthropic-beta") || "").split(",").map(t => t.trim())
      .filter(token => token && keepBeta(token, body));
    if (betas.length) headers.set("anthropic-beta", [...new Set(betas)].join(","));
  }
});
