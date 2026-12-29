import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { AnthropicUncloak } from "../plugins/uncloak-anthropic/index.mjs";
import { OpenAIUncloak } from "../plugins/uncloak-openai/index.mjs";

const credentials = (baseURL, key = "local-key") => ({
  type: "api", key, metadata: { baseURL, models: "model-a, model-b，model-a" }
});
const source = {
  "User-Agent": "claude-cli/1.0.0", "x-app": "cli", "X-Client-Request-Id": "client",
  "X-Stainless-Lang": "js", "x-claude-code-session-id": "session", "x-claude-remote-id": "remote",
  "anthropic-dangerous-direct-browser-access": "true", "x-claude-1p-request-class": "test",
  "x-codex-turn-metadata": "{}", "x-codex-window-id": "window", originator: "codex_exec",
  "session-id": "session", session_id: "session", "thread-id": "thread", version: "1",
  "x-openai-subagent": "review", "x-magpie-session": "caller", "x-magpie-caller-agent": "codex",
  "x-unknown": "private", "X-Forwarded-For": "private", cookie: "private",
  authorization: "Bearer gateway", "x-api-key": "gateway", "idempotency-key": "retry-1"
};

async function fixture(t, plugin, options) {
  const received = [];
  const server = createServer(async (req, res) => {
    let payload = "";
    for await (const chunk of req) payload += chunk;
    const body = JSON.parse(payload);
    received.push({ path: req.url, headers: req.headers, body });
    if (body.redirect) {
      res.writeHead(307, { location: "/do-not-follow" });
      res.end();
    } else if (body.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"answer":"ok"}\n\n');
      res.end("data: [DONE]\n\n");
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"answer":"ok"}');
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = "http://127.0.0.1:" + server.address().port + "/custom/v1";
  const hooks = await plugin({}, options);
  const auth = credentials(base + "/");
  const transport = await hooks.auth.loader(async () => auth);
  assert.equal(transport.baseURL, base);
  return {
    received, base, transport,
    send(path, body, extra = {}) {
      return transport.fetch(base + path, {
        method: "POST", headers: new Headers({ ...source, ...extra }), body: JSON.stringify(body)
      });
    }
  };
}

test("standalone provider packages use the same transport and per-login model catalogs", async () => {
  const file = name => readFile(new URL("../plugins/uncloak-" + name + "/transport.mjs", import.meta.url));
  assert.deepEqual(await file("anthropic"), await file("openai"));
  for (const [name, plugin] of [["anthropic", AnthropicUncloak], ["openai", OpenAIUncloak]]) {
    const dir = new URL("../plugins/uncloak-" + name + "/", import.meta.url);
    const pkg = JSON.parse(await readFile(new URL("package.json", dir), "utf8"));
    assert.deepEqual(Object.values(await import(new URL(pkg.main, dir))), [plugin]);
    const { auth, provider, config } = await plugin({});
    const cfg = {};
    await config(cfg);
    assert.equal(auth.provider, "uncloak-" + name);
    assert.equal(auth.provider, provider.id);
    assert.ok(cfg.provider[provider.id]);
    assert.equal(auth.methods[0].type, "api");
    assert.deepEqual(await provider.models({}, {}), {});
    const account = credentials("https://example.org/");
    const catalog = await provider.models({}, { auth: account });
    assert.deepEqual(Object.keys(catalog), ["model-a", "model-b"]);
    assert.equal(catalog["model-a"].api.url, "https://example.org/v1");
    if (name === "openai") {
      assert.equal(catalog["model-a"].api.npm, "@ai-sdk/openai-compatible");
      assert.ok(catalog["model-a"].also.includes("@ai-sdk/openai"));
    }
  }
});

const official = [
  [AnthropicUncloak, "https://api.anthropic.com/v1", "after_id"],
  [OpenAIUncloak, "https://api.openai.com/v1", "after"]
];

test("both providers open a single API key field and accept multiple keys", async () => {
  for (const [plugin, baseURL] of official) {
    const { auth } = await plugin({});
    assert.equal(auth.single, false);
    assert.equal(auth.methods.length, 1);
    assert.equal(auth.methods[0].type, "api");
    assert.equal(auth.methods[0].prompts, undefined);
    const transport = await auth.loader(async () => ({ type: "api", key: "first" }));
    assert.equal(transport.baseURL, baseURL);
    const { auth: advanced } = await plugin({}, { showCustomLogin: true });
    const custom = advanced.methods[1];
    assert.deepEqual(custom.prompts.map(p => p.key), ["baseURL", "models"]);
    assert.ok(custom.prompts[0].validate(""));
    assert.equal(custom.prompts[0].validate("https://example.org/v1"), undefined);
    await assert.rejects(auth.loader(async () => ({ type: "api", key: "test", metadata: { models: "old" } })));
  }
});

test("official lists paginate, deduplicate and stay isolated per key, including old logins", async t => {
  const requests = [];
  const signal = new AbortController().signal;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    const anthropic = url.hostname === "api.anthropic.com";
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.signal, signal);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("accept"), "application/json");
    const key = anthropic ? headers.get("x-api-key") : headers.get("authorization").slice(7);
    if (anthropic) {
      assert.equal(headers.get("anthropic-version"), "2023-06-01");
      assert.equal(headers.has("authorization"), false);
    } else {
      assert.equal(headers.get("authorization"), "Bearer " + key);
      assert.equal(headers.has("x-api-key"), false);
    }
    requests.push({ key, url: url.href });
    if (!url.search) return Response.json({
      data: [{ id: "shared" }], has_more: true, last_id: "shared"
    });
    return Response.json({ data: [
      { id: "shared" }, { id: "only-" + key, display_name: "Model " + key },
      { id: "__proto__" }, { id: "old", lifecycle: "retired" }, { id: null }
    ], has_more: false });
  });
  for (const [plugin, baseURL, cursor] of official) {
    const { provider } = await plugin({});
    const accounts = [{ type: "api", key: "first" }, credentials(baseURL + "/", "second")];
    const lists = await Promise.all(accounts.map(auth => provider.models({}, { auth, signal })));
    for (const [i, { key }] of accounts.entries()) {
      const model = "only-" + key;
      assert.deepEqual(Object.keys(lists[i]), ["shared", model]);
      assert.equal(lists[i][model].name, "Model " + key);
      assert.equal(lists[i][model].api.url, baseURL);
      assert.deepEqual(requests.filter(r => r.key === key).map(r => r.url), [
        baseURL + "/models", baseURL + "/models?" + cursor + "=shared"
      ]);
    }
    requests.length = 0;
  }
});

test("refresh failures preserve Magpie's last list without returning a partial or another account's list", async t => {
  const { provider } = await OpenAIUncloak({});
  const auth = { type: "api", key: "local-key" };
  const list = () => provider.models({ models: { unrelated: {} } }, { auth });
  const stub = t.mock.method(globalThis, "fetch", async () => new Response("private", { status: 401 }));
  assert.deepEqual(await provider.models({}, { auth, local: true }), {});
  assert.equal(stub.mock.callCount(), 0);
  await assert.rejects(list(), { signIn: "expired" });
  for (const status of [403, 429, 500]) {
    stub.mock.mockImplementation(async () => new Response("private", { status }));
    await assert.rejects(list(), err => err.message.includes(status) && !err.message.includes("private"));
  }
  stub.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(list(), /格式/);
  stub.mock.mockImplementation(async () => Response.json({
    data: [{ id: "first" }], has_more: true, last_id: "first"
  }));
  await assert.rejects(list(), /分页/);
  stub.mock.mockImplementation(async () => Response.json({ data: [{ id: "restored" }] }));
  assert.deepEqual(Object.keys(await list()), ["restored"]);
});

function checkHeaders(headers, product, extra) {
  for (const key of Object.keys(source)) {
    const name = key.toLowerCase();
    if (!["user-agent", "idempotency-key", ...extra].includes(name)) {
      assert.equal(headers[name], undefined, name + " reached the mock API");
    }
  }
  assert.equal(headers["user-agent"], "magpie-uncloak-" + product + "/1.2.0");
  assert.equal(headers["idempotency-key"], "retry-1");
  assert.equal(headers["content-type"], "application/json");
}

test("Messages rebuilds authentication, drops client headers and keeps functional betas", async t => {
  const { send, received } = await fixture(t, AnthropicUncloak);
  const flags = [
    "claude-code-20250219", "oauth-2025-04-20", "redact-thinking-2026-02-12", "afk-mode-2026-01-31",
    "cache-diagnosis-2026-04-07", "extended-cache-ttl-2025-04-11", "fallback-credit-2026-06-01"
  ];
  const beta = {
    "Anthropic-Beta": [...flags, "interleaved-thinking-2025-05-14"].join(", "),
    "anthropic-workspace-id": "wrkspc_example"
  };
  const body = { model: "model-a", messages: [{ role: "user", content: "hello" }], max_tokens: 32 };
  const res = await send("/messages?beta=true", {
    ...body, system: "You are Claude Code, Anthropic's official CLI for Claude.",
    diagnostics: { previous_message_id: "msg_test" }
  }, beta);
  assert.deepEqual(await res.json(), { answer: "ok" });
  const req = received[0];
  checkHeaders(req.headers, "anthropic", ["x-api-key"]);
  assert.equal(req.headers["x-api-key"], "local-key");
  assert.equal(req.headers["anthropic-version"], "2023-06-01");
  assert.equal(req.headers["anthropic-workspace-id"], "wrkspc_example");
  assert.equal(req.headers["anthropic-beta"], "interleaved-thinking-2025-05-14");
  assert.equal(req.path, "/custom/v1/messages");
  assert.deepEqual(req.body, body);
  await send("/messages", { ...body, diagnostics: { keep: true }, fallback_credit_token: "test",
    tools: [{ name: "tool", cache_control: { type: "ephemeral", ttl: "1h" } }] }, beta);
  assert.deepEqual(received[1].headers["anthropic-beta"].split(","),
    [...flags.slice(4), "interleaved-thinking-2025-05-14"]);
  await send("/messages/count_tokens", body, { "anthropic-beta": flags.join(",") });
  assert.equal(received[2].headers["anthropic-beta"], undefined);
});

test("Responses and Chat Completions drop Codex headers, preserve tools and stream SSE", async t => {
  const { send, received } = await fixture(t, OpenAIUncloak);
  const common = { model: "model-a", stream: true, tools: [{ type: "function", name: "lookup" }],
    safety_identifier: "tenant", prompt_cache_key: "thread" };
  for (const [path, fields] of [["/responses", { input: "hi" }],
    ["/chat/completions", { messages: [{ role: "user", content: "hi" }] }]]) {
    const body = { ...common, ...fields };
    const res = await send(path, { ...body, client_metadata: { originator: "codex_cli_rs" } }, {
      "User-Agent": "codex_cli_rs/1", "OpenAI-Project": "project", "OpenAI-Organization": "org",
      "OpenAI-Beta": "test-feature", "anthropic-beta": "test"
    });
    assert.equal(await res.text(), 'data: {"answer":"ok"}\n\ndata: [DONE]\n\n');
    const req = received.at(-1);
    checkHeaders(req.headers, "openai", ["authorization"]);
    assert.equal(req.headers.authorization, "Bearer local-key");
    assert.equal(req.headers["openai-project"], "project");
    assert.equal(req.headers["openai-organization"], "org");
    assert.equal(req.headers["openai-beta"], "test-feature");
    assert.equal(req.headers["anthropic-beta"], undefined);
    assert.equal(req.headers.accept, "text/event-stream");
    assert.equal(req.path, "/custom/v1" + path);
    assert.deepEqual(req.body, body);
  }
});

test("metadata opt-out keeps body IDs without forwarding client headers", async t => {
  const { send, received } = await fixture(t, OpenAIUncloak, { stripMetadata: false });
  const body = { input: "hello", client_metadata: { originator: "codex_cli_rs" } };
  await send("/responses", body);
  assert.deepEqual(received[0].body, body);
  assert.equal(received[0].headers.originator, undefined);
});

test("reject unsafe destinations, redirects, missing keys and aborted requests", async t => {
  const { auth } = await OpenAIUncloak({});
  for (const url of ["", "http://example.org", "https://user:pass@example.org", "file:///tmp/x",
    "https://example.org/?key=test", "https://example.org/v1/responses"]) {
    await assert.rejects(auth.loader(async () => credentials(url)));
  }
  await assert.rejects(auth.loader(async () => credentials("https://example.org", "")));
  const { base, transport, received, send } = await fixture(t, OpenAIUncloak);
  const init = { method: "POST", headers: {}, body: "{}" };
  for (const url of ["https://example.org/v1/responses", base + "/responses/other", base + "/messages"]) {
    await assert.rejects(transport.fetch(url, init), /Uncloak/);
  }
  await assert.rejects(transport.fetch(base + "/responses", { ...init, signal: AbortSignal.abort() }));
  await assert.rejects(send("/responses", { redirect: true }));
  assert.equal(received.length, 1);
});
