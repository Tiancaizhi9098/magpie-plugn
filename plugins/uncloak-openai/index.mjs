import { providerPlugin } from "./transport.mjs";
import { onProvider } from "./uncloak-openai.middleware.js";

export const OpenAIUncloak = providerPlugin({
  // With onProvider enabled, Magpie can translate Chat into Responses when
  // Responses is listed first. Chat first keeps both native routes available.
  id: "uncloak-openai", name: "OpenAI Uncloak", npm: "@ai-sdk/openai-compatible",
  also: ["@ai-sdk/openai"],
  agent: "magpie-uncloak-openai/1.2.0", officialBaseURL: "https://api.openai.com/v1",
  modelCursor: "after",
  paths: { "/responses": "responses", "/responses/compact": "responses", "/chat/completions": "chat" },
  onProvider,
  setHeaders(headers, source, _body, key) {
    headers.set("authorization", "Bearer " + key);
    for (const field of ["openai-project", "openai-organization", "openai-beta"]) {
      if (source.has(field)) headers.set(field, source.get(field));
    }
  }
});
