// Standalone Magpie middleware. Leave the instructions after the identity intact.
const codex = /^[ \t]*You are Codex(?:, (?:an? (?:AI |coding )?agent )?based on GPT-\d+(?:\.\d+)*(?:-[\w-]+)?)?\.(?: You are running as a coding agent in the Codex CLI on a user's computer\.)?(?=\s|$)[ \t]*(?:\r?\n)*/gm;
const cli = /^[ \t]*You are a coding agent running in the Codex CLI, a terminal-based coding assistant\.(?: Codex CLI is an open source project led by OpenAI\.)?(?=\s|$)[ \t]*(?:\r?\n)*/gm;

function cleanText(text) {
  const result = text.replace(codex, "").replace(cli, "");
  return result === text || result.trim() ? result : "";
}

// Return the original list on a no-op. An editor returns undefined to remove
// an identity-only item. Null and unknown JSON values pass through.
function editList(list, edit) {
  if (!Array.isArray(list)) return list;
  let result;
  for (let i = 0; i < list.length; i++) {
    const item = edit(list[i]);
    if (item !== list[i] && !result) result = list.slice(0, i);
    if (result && item !== undefined) result.push(item);
  }
  return result || list;
}

function cleanPart(part) {
  if ((part?.type !== "input_text" && part?.type !== "text") || typeof part.text !== "string") return part;
  const text = cleanText(part.text);
  if (text === part.text) return part;
  if (text) return { ...part, text };
}

function cleanMessage(message) {
  if (message?.role !== "developer" && message?.role !== "system") return message;
  if (message.type !== undefined && message.type !== "message") return message;
  const original = message.content;
  const content = typeof original === "string" ? cleanText(original) : editList(original, cleanPart);
  if (content === original) return message;
  if (content.length) return { ...message, content };
}

// Codex mirrors its turn information into several flat fields. Do not infer
// Codex from generic names such as session_id or thread_id alone.
const codexFields = [
  "x-codex-installation-id", "x-codex-window-id", "x-codex-turn-metadata",
  "x-codex-parent-thread-id", "x-codex-session-id", "x-codex-thread-id", "x-codex-turn-id"
];
const turnFields = [
  "installation_id", "window_id", "session_id", "thread_id", "turn_id",
  "parent_turn_id", "root_turn_id", "x-openai-subagent"
];

function cleanMetadata(meta) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return meta;
  const fromCodex = typeof meta.originator === "string" && /^codex(?:$|[ _-])/i.test(meta.originator);
  if (!fromCodex && !codexFields.some(key => key in meta)) return meta;
  const result = { ...meta };
  if (fromCodex) delete result.originator;
  for (const key of codexFields) delete result[key];
  for (const key of turnFields) delete result[key];
  return result;
}

export function onProvider(body, ctx) {
  const responses = ctx.protocol === "responses";
  if ((!responses && ctx.protocol !== "chat") || !body || ctx.account || ctx.provider?.account) return;
  const { providers = [], stripMetadata = true } = ctx.options || {};
  if (!Array.isArray(providers) || (providers.length && !providers.includes(ctx.provider?.id))) return;

  const field = responses ? "input" : "messages";
  const messages = editList(body[field], cleanMessage);
  const instructions = responses && typeof body.instructions === "string"
    ? cleanText(body.instructions) : body.instructions;
  const metadata = stripMetadata ? cleanMetadata(body.client_metadata) : body.client_metadata;
  // Never turn an instruction-only request into an empty message list.
  const changedMessages = messages !== body[field] && messages.length > 0;
  if (!changedMessages && instructions === body.instructions && metadata === body.client_metadata) return;

  const result = { ...body };
  if (changedMessages) result[field] = messages;
  if (instructions !== body.instructions) {
    if (instructions) result.instructions = instructions;
    else delete result.instructions;
  }
  if (metadata !== body.client_metadata) {
    if (Object.keys(metadata).length) result.client_metadata = metadata;
    else delete result.client_metadata;
  }
  return result;
}
