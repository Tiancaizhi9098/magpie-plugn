import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { onProvider as anthropic } from "../plugins/uncloak-anthropic/uncloak-anthropic.middleware.js";
import { onProvider as openai } from "../plugins/uncloak-openai/uncloak-openai.middleware.js";
import { onProvider as prompts } from "../prompts.middleware.js";

const cc = "You are Claude Code, Anthropic's official CLI for Claude.";
const sdk = "You are a Claude agent, built on Anthropic's Claude Agent SDK.";
const bill = "x-anthropic-billing-header: cc_version=2.1.220.abc; cc_entrypoint=cli; cch=acdef;";
const codex = "You are Codex, an agent based on GPT-6.";
const cli = "You are a coding agent running in the Codex CLI, a terminal-based coding assistant.";
const uuid = "01234567-89ab-cdef-0123-456789abcdef";
const device = "a".repeat(64);
const userId = JSON.stringify({ device_id: device, session_id: uuid, account_uuid: "" });
const context = (protocol, options) => ({ protocol, provider: { id: "relay", model: "m" }, options });
const text = value => ({ type: "text", text: value });
const user = { role: "user", content: cc + "\n" + bill + "\n" + codex };

function check(hook, ctx, original, expected) {
  const before = structuredClone(original);
  const result = hook(original, ctx);
  assert.deepEqual(result, expected);
  assert.deepEqual(original, before, "should not modify the next attempt");
  assert.equal(hook(result ?? original, ctx), undefined, "should be idempotent");
}

test("each package loads its own standalone onProvider entry", async () => {
  for (const [name, hook] of [["anthropic", anthropic], ["openai", openai]]) {
    const dir = new URL("../plugins/uncloak-" + name + "/", import.meta.url);
    const pkg = JSON.parse(await readFile(new URL("package.json", dir), "utf8"));
    assert.equal(pkg.name, "magpie-uncloak-" + name);
    const entry = await import(new URL(pkg.magpie.middleware, dir));
    assert.equal(entry.onProvider, hook);
    assert.deepEqual(Object.keys(entry), ["onProvider"]);
  }
});

test("Magpie can show distinct embedded icons before provider login", async () => {
  const icons = new Set();
  for (const name of ["anthropic", "openai"]) {
    const file = new URL("../plugins/uncloak-" + name + "/package.json", import.meta.url);
    const { magpie } = JSON.parse(await readFile(file, "utf8"));
    assert.match(magpie.icon, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/);
    const svg = Buffer.from(magpie.icon.split(",")[1], "base64").toString("utf8");
    assert.ok(Buffer.byteLength(svg) <= 1024 * 1024);
    assert.match(svg, /^<svg\b.*<path\b.*<\/svg>$/s);
    assert.ok(svg.includes(`<title>${magpie.name}</title>`));
    icons.add(svg.match(/\bd="([^"]+)"/)[1]);
  }
  assert.equal(icons.size, 2);
});

test("Messages removes CLI and SDK attribution, keeping cache flags, tools and conversation", () => {
  const other = { type: "unknown", text: cc };
  const cached = { ...text("保留规则"), cache_control: { type: "ephemeral", ttl: "1h" } };
  const keep = {
    model: "m", stream: true, messages: [user, { role: "assistant", content: [text(cc)] }],
    tools: [{ name: "read", description: bill, input_schema: { type: "object" } }],
    thinking: { type: "enabled", budget_tokens: 1024 }, max_tokens: 4096
  };
  const system = [text("  " + bill), text(cc), text(sdk),
    text("You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK."),
    other, { ...cached, text: cc + "\r\n\r\n保留规则" }];
  check(anthropic, context("anthropic"), { ...keep, system }, { ...keep, system: [other, cached] });
});

test("Messages edits individual lines and deletes only emptied system fields", () => {
  const ctx = context("anthropic");
  for (const system of [bill, cc, " \t" + sdk + "  ", [text(cc), text(bill)]]) {
    check(anthropic, ctx, { system, messages: [user] }, { messages: [user] });
  }
  check(anthropic, ctx, { system: "前言\r\n" + bill + "\r\n" + cc + "\r\n  正文" },
    { system: "前言\r\n  正文" });
  for (const system of ["提到 " + cc, "x-anthropic-billing-header: 这里是说明", cc + " Example.", [], null]) {
    check(anthropic, ctx, { system, messages: [user] }, undefined);
  }
});

test("Messages recognizes structured and legacy Claude IDs and retains other fields", () => {
  for (const user_id of [userId, "user_" + device + "_account_" + uuid + "_session_" + uuid]) {
    check(anthropic, context("anthropic"), {
      metadata: { user_id, tenant: "org" }, diagnostics: { previous_message_id: "msg_1", keep: true }
    }, { metadata: { tenant: "org" }, diagnostics: { keep: true } });
  }
  check(anthropic, context("anthropic"), {
    metadata: { user_id: userId }, diagnostics: { previous_message_id: "msg_1" }
  }, {});
  for (const user_id of ["customer-1", "{bad-json", "user_x_account__session_z",
    '{"session_id":"app"}', userId.replace(uuid, "abc"), { session_id: uuid }]) {
    check(anthropic, context("anthropic"), { system: cc, metadata: { user_id } }, { metadata: { user_id } });
  }
});

test("Responses trims known Codex prefixes while keeping same-line instructions and string input", () => {
  const old = "You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI on a user's computer.";
  for (const prefix of [old, codex, "You are Codex, a coding agent based on GPT-5.2.",
    cli + " Codex CLI is an open source project led by OpenAI."]) {
    check(openai, context("responses"), { instructions: prefix + " 继续回答。", input: codex },
      { instructions: "继续回答。", input: codex });
  }
  check(openai, context("responses"), { instructions: codex, input: codex }, { input: codex });
});

test("Responses handles message items only, preserving other input, tools and request settings", () => {
  const part = { type: "input_text", text: "保留规则", extra: true };
  const image = { type: "input_image", image_url: "https://example.org/pic", text: codex };
  const developer = { type: "message", role: "developer", content: [part, image] };
  const history = [user, { type: "function_call_output", call_id: "c", output: codex },
    { type: "function_call", role: "system", content: codex }, { role: "assistant", content: codex }];
  const keep = {
    model: "m", stream: true, previous_response_id: "resp_1", prompt_cache_key: "tenant",
    user: "user", safety_identifier: "opaque", metadata: { originator: "codex_cli_rs" },
    tools: [{ type: "function", name: "do", description: codex }], reasoning: { effort: "high" }
  };
  check(openai, context("responses"), { ...keep, input: [
    { role: "system", content: codex },
    { ...developer, content: [{ ...part, text: codex + "\n\n保留规则" }, image] }, ...history
  ] }, { ...keep, input: [developer, ...history] });
});

test("Chat edits system and developer text and preserves tools, users and empty-list validity", () => {
  const messages = [{ role: "developer", name: "app", content: [text("Keep")] }, user,
    { role: "tool", tool_call_id: "c", content: codex }];
  check(openai, context("chat"), { messages: [{ role: "system", content: cli },
    { ...messages[0], content: [text(codex), text("Keep")] }, ...messages.slice(1)] }, { messages });
  for (const content of [codex, "Explain " + codex, "You are Codex, an editor.", null, []]) {
    check(openai, context("chat"), { messages: [{ role: "system", content }] }, undefined);
  }
});

test("Only Codex client_metadata is cleaned, and business identifiers remain", () => {
  const ctx = context("responses");
  const meta = { session_id: "s", thread_id: "t", turn_id: "u", custom: "ok" };
  for (const marker of [{ "x-codex-turn-metadata": "{}" }, { originator: "codex_cli_rs" },
    { "x-codex-installation-id": "i", "x-codex-window-id": "w", originator: "Codex Desktop" }]) {
    check(openai, ctx, { client_metadata: { ...marker, ...meta } }, { client_metadata: { custom: "ok" } });
    check(openai, ctx, { client_metadata: marker }, {});
  }
  check(openai, ctx, { client_metadata: { ...meta, originator: "other" }, input: codex }, undefined);
});

test("Both hooks respect protocol, subscription, provider filters and metadata opt-out", () => {
  for (const [hook, protocol, marker, extra] of [
    [anthropic, "anthropic", { system: cc }, { metadata: { user_id: userId } }],
    [openai, "responses", { instructions: codex }, { client_metadata: { originator: "codex_cli_rs" } }]
  ]) {
    const body = { ...marker, ...extra };
    const ctx = context(protocol);
    for (const excluded of [context("gemini"), context(protocol === "anthropic" ? "responses" : "anthropic"),
      { ...ctx, account: { kind: "subscription" } }, { ...ctx, provider: { id: "relay", account: "claude" } },
      context(protocol, { providers: ["another"] }), context(protocol, { providers: "relay" })]) {
      check(hook, excluded, body, undefined);
    }
    check(hook, context(protocol, { providers: ["relay"], stripMetadata: false }), body, extra);
    check(hook, context(protocol, { providers: [] }), body, {});
  }
});

test("The existing prompt plugin can run before or after either middleware", () => {
  const options = { rules: { "relay/m": { prompt: "业务规则", position: "prepend" } } };
  for (const [hook, protocol, body, expected] of [
    [anthropic, "anthropic", { system: cc + "\n自有指令" }, { system: "业务规则\n\n自有指令" }],
    [openai, "responses", { instructions: codex + "\n自有指令" }, { instructions: "业务规则\n\n自有指令" }],
    [openai, "chat", { messages: [{ role: "system", content: codex + "\n自有指令" }, user] },
      { messages: [{ role: "system", content: "业务规则\n\n自有指令" }, user] }]
  ]) {
    const ctx = context(protocol);
    const apply = request => prompts(request, context(protocol, options));
    assert.deepEqual(apply(hook(structuredClone(body), ctx)), expected);
    assert.deepEqual(hook(apply(structuredClone(body)), ctx), expected);
  }
});
