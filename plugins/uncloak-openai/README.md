# OpenAI Uncloak

清理 OpenAI Responses 或 Chat Completions 请求中的 Codex 标识。继续使用原来的 API Key 供应商时，只清理请求体，无需另填密钥。1.1.0 新增专用供应商，可以同时清理 HTTP 请求头。

## 安装

在 Magpie 的「插件 → 添加插件」粘贴 `github:Tiancaizhi9098/magpie-plugn#uncloak-openai`，或运行

```sh
magpie plugin add "github:Tiancaizhi9098/magpie-plugn#uncloak-openai"
```

在「已安装」中启用后，发送新的 Responses 或 Chat Completions 请求即可。这里也可以单独停用或卸载它。可以与 [Anthropic Uncloak](https://github.com/Tiancaizhi9098/magpie-plugn/tree/main/plugins/uncloak-anthropic) 和「模型提示词」同时启用。

## 同时清理 HTTP 请求头

从 1.2.0 开始，在「供应商」中点「OpenAI Uncloak」，粘贴官方 API Key 并登录即可。点「添加另一个密钥」可以继续添加 Key，每个 Key 的功能相同。也可以在终端运行以下命令，每次输入一个 Key。

```sh
magpie plugin login uncloak-openai
```

插件通过 [OpenAI 的模型列表接口](https://developers.openai.com/api/reference/resources/models/methods/list) 自动分页读取每个 Key 可用的模型。请使用有权读取模型列表的 API Key。旧版官方账号也会自动刷新，点击「重新获取模型」可手动刷新。密钥由 Magpie 保存。

在客户端或路由组中选用 `uncloak-openai/<模型 ID>`。只有经过该供应商的请求才会重建 HTTP 请求头，路由组中的其他成员和回退路径仍按各自的配置发送。

原有自定义接口账号沿用已保存的地址和模型。如需新增兼容服务，在插件 Options 中加入 `"showCustomLogin": true`，再选择「自定义接口 API Key」并填写可信地址、模型 ID 和对应密钥。

插件通过 [Magpie 的供应商 fetch](https://usemagpie.ai/docs/zh/plugins) 发送请求，无需额外代理端口。官方账号只访问 `https://api.openai.com/v1`，自定义接口账号只访问登录时保存的地址，均不跟随重定向。

- 用登录时的 API Key 建立 [Bearer 认证](https://developers.openai.com/api/reference/overview)，将 `User-Agent` 设为 `magpie-uncloak-openai/1.2.0`。保留 Magpie 提供的 `OpenAI-Organization`、`OpenAI-Project`、`OpenAI-Beta` 和 `Idempotency-Key`。
- 不转发原始 `User-Agent`、`Originator`、`Version`、`Session-Id`、`Thread-Id`、`X-Codex-*`、`X-OpenAI-Subagent`、`X-Stainless-*`、`X-Client-*`、Cookie 或客户端凭证。

这是针对 Codex 的独立适配。Magpie 可能重新编码请求或向上游请求流式回复。上游需支持所用 API 和流式响应。如果服务依赖额外定制头或 ChatGPT 订阅登录，请继续使用原供应商。

## 请求体处理

- 中间件按客户端协议处理，跳过 Magpie 标识的订阅账号。专用供应商还会在发出时检查最终请求体。
- Responses 检查 `instructions` 和 `input` 中的系统、开发者消息。Chat Completions 检查 `messages` 中的系统、开发者消息。支持字符串和文本块。只去掉行首已知的 Codex 或 Codex CLI 自我介绍，保留后续指令。仅含身份的条目会移除，若整组消息都会被删空则保留该组。
- 默认根据 Codex 的 `originator` 或已知 `x-codex-*` 字段识别 [Codex 的 client_metadata](https://github.com/openai/codex/blob/main/codex-rs/core/src/responses_metadata.rs)，移除其中的安装、窗口、会话、轮次和子代理标识。其他自定义字段保留。仅有 `session_id` 不会触发清理。
- 清理规则保留用户输入、历史回复、工具、推理参数、`metadata`、`safety_identifier`、`prompt_cache_key` 和 `previous_response_id`。不改写回复，不记录请求。

例如，`instructions` 中的 `You are Codex, an agent based on GPT-6. 请用中文回复。` 会保留「请用中文回复。」。同一句话放在用户输入里会原样保留。

## 可选设置

默认处理全部非订阅路由。在插件的 Options 中填入以下配置，可限定到供应商 ID 为 `my-relay` 的路由，并保留全部 `client_metadata`。

```json
{ "providers": ["my-relay"], "stripMetadata": false }
```

`providers` 只筛选普通中间件处理的路由，空数组表示不限供应商。`stripMetadata` 默认为 `true`，也适用于专用供应商。专用供应商始终清理身份前缀和请求头。

插件内嵌的 OpenAI 标志来自 [Simple Icons](https://github.com/simple-icons/simple-icons/blob/13.21.0/icons/openai.svg)，商标归 OpenAI 所有。
