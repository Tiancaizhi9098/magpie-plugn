# OpenAI Uncloak

在 Magpie 里用自有 API Key 转发 OpenAI Responses 或 Chat Completions 请求时，清理请求体中的 Codex 身份前缀和客户端标识。无需另填密钥，无运行时依赖。

## 安装

在 Magpie 的「插件 → 添加插件」粘贴 `github:Tiancaizhi9098/magpie-plugn#uncloak-openai`，或运行

```sh
magpie plugin add "github:Tiancaizhi9098/magpie-plugn#uncloak-openai"
```

在「已安装」中启用后，发送新的 Responses 或 Chat Completions 请求即可。这里也可以单独停用或卸载它。可以与 [Anthropic Uncloak](https://github.com/Tiancaizhi9098/magpie-plugn/tree/main/plugins/uncloak-anthropic) 和「模型提示词」同时启用。

## 修改范围

- 每次路由到供应商时独立判断，跳过 Magpie 标识的订阅账号。
- Responses 检查 `instructions` 和 `input` 中的系统、开发者消息。Chat Completions 检查 `messages` 中的系统、开发者消息。支持字符串和文本块。只去掉行首已知的 Codex 或 Codex CLI 自我介绍，保留后续指令。仅含身份的条目会移除，若整组消息都会被删空则保留该组。
- 默认根据 Codex 的 `originator` 或已知 `x-codex-*` 字段识别 [Codex 的 client_metadata](https://github.com/openai/codex/blob/main/codex-rs/core/src/responses_metadata.rs)，移除其中的安装、窗口、会话、轮次和子代理标识。其他自定义字段保留。仅有 `session_id` 不会触发清理。
- 保留用户输入、历史回复、工具、推理参数、`metadata`、`safety_identifier`、`prompt_cache_key` 和 `previous_response_id`。不改写回复，不记录请求，不发起网络请求。

例如，`instructions` 中的 `You are Codex, an agent based on GPT-6. 请用中文回复。` 会保留「请用中文回复。」。同一句话放在用户输入里会原样保留。

## 可选设置

默认处理全部非订阅路由。在插件的 Options 中填入以下配置，可限定到供应商 ID 为 `my-relay` 的路由，并保留全部 `client_metadata`。

```json
{ "providers": ["my-relay"], "stripMetadata": false }
```

`providers` 为空数组时不限供应商。默认 `stripMetadata` 为 `true`。如果上游要求保留客户端身份，请将该供应商排除在列表之外或停用插件。

这是针对 Codex 的独立适配。[Magpie 的 onProvider 钩子](https://usemagpie.ai/docs/zh/plugins) 只提供客户端协议的请求体。插件无法修改 HTTP 头，也无法阻止后续转换添加字段。
