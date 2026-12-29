// Each independently installable package ships the same small Magpie transport.
// The destination and model list belong to the login, never to a client request.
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

function modelIds(value) {
  const ids = [...new Set(String(value || "").split(/[\s,，]+/).filter(Boolean))];
  if (!ids.length || ids.some(id => /^sk-|[?#\\]|:\/\/|^\/|^(__proto__|constructor|prototype)$/.test(id))) {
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

export function providerPlugin(spec) {
  const { id, name, npm, also = [], paths, onProvider, setHeaders } = spec;
  const models = field("models", "模型 ID（多个用逗号分隔）", "model-a,model-b", modelIds);
  return async (_input, options = {}) => ({
    async config(cfg) {
      cfg.provider ??= {};
      cfg.provider[id] ??= {
        name, npm, models: {}, passthrough: true, deferredTools: true, searches: true
      };
    },
    auth: {
      provider: id,
      methods: [
        {
          type: "api", label: "官方 API Key", prompts: [models],
          async authorize(inputs) {
            // Magpie collects the key separately. Pin the endpoint to this
            // login so existing custom accounts never change destinations.
            return {
              type: "success",
              metadata: { baseURL: spec.officialBaseURL, models: modelIds(inputs.models).join(",") }
            };
          }
        },
        {
          type: "api", label: "自定义接口 API Key",
          prompts: [field("baseURL", "自定义 API Base URL（含 /v1）", "https://example.com/v1", baseOf), models]
        }
      ],
      async loader(getAuth) {
        const auth = await getAuth();
        if (auth?.type !== "api" || !auth.key) throw new Error("请先在 Magpie 中配置 API Key。");
        const baseURL = baseOf(auth.metadata?.baseURL);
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
      async models(_current, { auth }) {
        if (!auth) return {};
        const url = baseOf(auth.metadata?.baseURL);
        return Object.fromEntries(modelIds(auth.metadata.models).map(model => [model, {
          id: model, name: model, api: { id: model, npm, url }, also
        }]));
      }
    }
  });
}
