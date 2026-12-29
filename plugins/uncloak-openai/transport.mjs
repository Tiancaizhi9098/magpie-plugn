// Each independently installable package ships the same small Magpie transport.
// The destination belongs to the login, never to a client request.
function baseOf(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("请填写完整的 API Base URL，包含 /v1。"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("上游请使用不含凭证、查询串和片段的 HTTPS 地址。仅本机允许 HTTP。");
  }
  const path = url.pathname.replace(/\/+$/, "") || "/v1";
  if (/\/(?:messages|responses|chat\/completions)$/i.test(path)) {
    throw new Error("请填 API 基地址，例如以 /v1 结尾，不要包含具体的接口路径。");
  }
  return url.origin + path;
}

function validId(id) {
  return typeof id === "string" && id.length > 0 &&
    !/^sk-|[\s,，?#\\\u0000-\u001f]|:\/\/|^\/|^(__proto__|constructor|prototype)$/.test(id);
}

function modelIds(value) {
  const ids = [...new Set(String(value || "").split(/[\s,，]+/).filter(Boolean))];
  if (!ids.length || !ids.every(validId)) {
    throw new Error("请填写上游模型 ID，多个以逗号分隔。");
  }
  return ids;
}

function field(key, message, placeholder, parse) {
  return {
    type: "text", key, message, placeholder,
    validate(value) {
      try { parse(value); } catch (error) { return error.message; }
    }
  };
}

function destination(spec, auth) {
  if (auth?.type !== "api" || !auth.key) throw new Error("请先在 Magpie 中配置 API Key。");
  const { baseURL, models } = auth.metadata ?? {};
  // Native key-only logins have no metadata. Never guess the destination
  // of an incomplete legacy login that already carries a manual model list.
  if (baseURL === undefined && models === undefined) return spec.officialBaseURL;
  return baseOf(baseURL);
}

// Called in Magpie's per-account scope. Do not keep a provider-wide cache:
// two keys for the same API may have different model permissions.
async function officialModels(spec, key, signal) {
  const url = new URL(spec.officialBaseURL + "/models");
  const headers = new Headers({ accept: "application/json", "user-agent": spec.agent });
  spec.setHeaders(headers, new Headers(), {}, key);
  const models = new Map();
  const cursors = new Set();
  for (;;) {
    const res = await fetch(url.href, { method: "GET", headers, signal, redirect: "error" });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 401) {
        throw Object.assign(new Error("API Key 认证失败（401）。"), { signIn: "expired" });
      }
      if (res.status === 403) throw new Error("该 API Key 无权读取模型列表（403）。");
      throw new Error("拉取官方模型列表失败（HTTP " + res.status + "）。");
    }
    const page = await res.json();
    if (!Array.isArray(page?.data)) throw new Error("官方模型列表格式不正确。");
    for (const item of page.data) {
      if (!validId(item?.id) || item.lifecycle === "retired") continue;
      const label = typeof item.display_name === "string" && item.display_name.trim();
      models.set(item.id, label || item.id);
    }
    if (!page.has_more) return models;
    const cursor = page.last_id;
    if (!validId(cursor) || cursors.has(cursor) || cursors.size >= 99) {
      throw new Error("官方模型列表分页异常，请稍后刷新。");
    }
    cursors.add(cursor);
    url.searchParams.set(spec.modelCursor, cursor);
  }
}

export function providerPlugin(spec) {
  const { id, name, npm, also = [], paths, onProvider, setHeaders } = spec;
  return async (_input, options = {}) => ({
    async config(cfg) {
      cfg.provider ??= {};
      cfg.provider[id] ??= {
        name, npm, models: {}, passthrough: true, deferredTools: true, searches: true
      };
    },
    auth: {
      provider: id, single: false,
      methods: [
        { type: "api", label: name + " API Key" },
        ...(options.showCustomLogin === true ? [{
          type: "api", label: "自定义接口 API Key",
          prompts: [
            field("baseURL", "自定义 API Base URL（含 /v1）", "https://example.com/v1", baseOf),
            field("models", "模型 ID（多个用逗号分隔）", "model-a,model-b", modelIds)
          ]
        }] : [])
      ],
      async loader(getAuth) {
        const auth = await getAuth();
        const baseURL = destination(spec, auth);
        return {
          baseURL,
          async fetch(input, init) {
            const url = new URL(input);
            // Only send the account key to an exact, supported endpoint of
            // the URL saved at login. A redirect must not forward that key.
            const path = Object.keys(paths).find(p => baseURL + p === url.origin + url.pathname);
            if (!path || init.method !== "POST" || url.username || url.password) {
              throw new Error("Uncloak 拒绝向登录地址之外或未支持的接口发送请求。");
            }
            const raw = typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body);
            const request = JSON.parse(raw);
            // Magpie can translate protocols after onProvider. Apply the same
            // rules to the final API format for this explicitly selected route.
            const edited = onProvider(request, {
              protocol: paths[path], provider: { id }, options: { stripMetadata: options.stripMetadata }
            });
            const body = edited ?? request;
            const source = new Headers(init.headers);
            const headers = new Headers({
              "content-type": "application/json",
              accept: body.stream ? "text/event-stream" : "application/json",
              "user-agent": spec.agent
            });
            if (source.has("idempotency-key")) headers.set("idempotency-key", source.get("idempotency-key"));
            setHeaders(headers, source, body, auth.key);
            return fetch(baseURL + path, {
              method: "POST", headers, body: edited ? JSON.stringify(edited) : raw,
              signal: init.signal, redirect: "error"
            });
          }
        };
      }
    },
    provider: {
      id,
      async models(_current, { auth, signal, local } = {}) {
        if (!auth) return {};
        const url = destination(spec, auth);
        let entries;
        if (url === spec.officialBaseURL) {
          if (local) return {};
          // Throw on a failed refresh so Magpie keeps this account's last list.
          entries = await officialModels(spec, auth.key, signal ?? AbortSignal.timeout(15000));
        } else {
          entries = modelIds(auth.metadata.models).map(model => [model, model]);
        }
        return Object.fromEntries(Array.from(entries, ([model, label]) => [model, {
          id: model, name: label, api: { id: model, npm, url }, also
        }]));
      }
    }
  });
}
