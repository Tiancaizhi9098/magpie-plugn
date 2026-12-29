// Standalone Magpie middleware. Match complete system lines, never user text.
const billing = /^[ \t]*x-anthropic-billing-header:[ \t]*(?:cc_version|cc_entrypoint|cch)=[^;\s]*(?:;[ \t]*[\w-]+=[^;\s]*)*;?[ \t]*(?:(?:\r?\n)+|$)/gim;
const identity = /^[ \t]*You are (?:Claude Code, Anthropic['’]s official CLI for Claude(?:, running within the Claude Agent SDK)?|a Claude agent, built on Anthropic['’]s Claude Agent SDK)\.[ \t]*(?:(?:\r?\n)+|$)/gm;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function isClaudeUserId(value) {
  if (typeof value !== "string" || value.length > 1024) return false;
  const legacy = /^user_[0-9a-f]{64}_account_([^_]*)_session_([^_]+)$/i.exec(value);
  if (legacy) return (!legacy[1] || uuid.test(legacy[1])) && uuid.test(legacy[2]);
  if (!value.trimStart().startsWith("{")) return false;
  try {
    const id = JSON.parse(value);
    return typeof id.device_id === "string" && /^[0-9a-f]{64}$/i.test(id.device_id) &&
      typeof id.session_id === "string" && uuid.test(id.session_id) &&
      (id.account_uuid === undefined || id.account_uuid === "" ||
        (typeof id.account_uuid === "string" && uuid.test(id.account_uuid)));
  } catch {
    return false;
  }
}

function cleanText(text) {
  const result = text.replace(billing, "").replace(identity, "");
  return result === text || result.trim() ? result : "";
}

function cleanSystem(system) {
  if (typeof system === "string") return cleanText(system);
  if (!Array.isArray(system)) return system;
  let changed = false;
  const kept = [];
  for (const block of system) {
    if (block?.type === "text" && typeof block.text === "string") {
      const text = cleanText(block.text);
      if (text !== block.text) {
        changed = true;
        if (text) kept.push({ ...block, text });
        continue;
      }
    }
    kept.push(block);
  }
  return changed ? kept : system;
}

function omitField(body, field, key) {
  const rest = { ...body[field] };
  delete rest[key];
  if (Object.keys(rest).length) body[field] = rest;
  else delete body[field];
}

export function onProvider(body, ctx) {
  // Each route gets its own copy. Subscription attempts keep the native client.
  if (ctx.protocol !== "anthropic" || !body || ctx.account || ctx.provider?.account) return;
  const { providers = [], stripMetadata = true } = ctx.options || {};
  if (!Array.isArray(providers) || (providers.length && !providers.includes(ctx.provider?.id))) return;

  const system = cleanSystem(body.system);
  const userId = stripMetadata && isClaudeUserId(body.metadata?.user_id);
  const diagnostic = stripMetadata && typeof body.diagnostics?.previous_message_id === "string";
  if (system === body.system && !userId && !diagnostic) return;

  const result = { ...body };
  if (system !== body.system) {
    if (system.length) result.system = system;
    else delete result.system;
  }
  if (userId) omitField(result, "metadata", "user_id");
  if (diagnostic) omitField(result, "diagnostics", "previous_message_id");
  return result;
}
