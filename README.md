# Anthropic Uncloak

清理 Claude Code 或 Claude Agent SDK 的 Messages 请求。继续使用原来的 API Key 供应商时，只清理请求体，无需另填密钥。1.1.0 新增专用供应商，可以同时清理 HTTP 请求头。

## 安装

在 Magpie 的「插件 → 添加插件」粘贴 `github:Tiancaizhi9098/magpie-plugn#uncloak-anthropic`，或运行

```sh
magpie plugin add "github:Tiancaizhi9098/magpie-plugn#uncloak-anthropic"
```

在「已安装」中启用后，发送新的 Messages 请求即可。这里也可以单独停用或卸载它。可以与 [OpenAI Uncloak](https://github.com/Tiancaizhi9098/magpie-plugn/tree/main/plugins/uncloak-openai) 和「模型提示词」同时启用。

## 同时清理 HTTP 请求头

从 1.2.0 开始，在「供应商」中点「Anthropic Uncloak」，粘贴官方 API Key 并登录即可。点「添加另一个密钥」可以继续添加 Key，每个 Key 的功能相同。也可以在终端运行以下命令，每次输入一个 Key。

```sh
magpie plugin login uncloak-anthropic
```

插件通过 [Anthropic 的模型列表接口](https://platform.claude.com/docs/en/api/models/list) 自动分页读取每个 Key 可用的模型。请使用有权读取模型列表的 API Key。旧版官方账号也会自动刷新，点击「重新获取模型」可手动刷新。密钥由 Magpie 保存。

在客户端或路由组中选用 `uncloak-anthropic/<模型 ID>`。只有经过该供应商的请求才会重建 HTTP 请求头，路由组中的其他成员和回退路径仍按各自的配置发送。

原有自定义接口账号沿用已保存的地址和模型。如需新增兼容服务，在插件 Options 中加入 `"showCustomLogin": true`，再选择「自定义接口 API Key」并填写可信地址、模型 ID 和对应密钥。

插件通过 [Magpie 的供应商 fetch](https://usemagpie.ai/docs/zh/plugins) 发送请求，无需额外代理端口。官方账号只访问 `https://api.anthropic.com/v1`，自定义接口账号只访问登录时保存的地址，均不跟随重定向。

- 使用登录时的 `x-api-key` 和插件标识 `magpie-uncloak-anthropic/1.2.0`。保留 [Anthropic 协议版本和工作区头](https://platform.claude.com/docs/en/api/overview) 以及可用的 `Idempotency-Key`。未收到协议版本时使用 `2023-06-01`。
- 不转发原始 `User-Agent`、`X-App`、`X-Stainless-*`、`X-Claude-*`、`X-Client-*`、浏览器直连标记、Cookie 或客户端凭证。
- 从 `anthropic-beta` 移除 Claude Code、OAuth、redact-thinking 和 afk-mode 标记。按清理后的请求体判断是否保留诊断、回退额度和一小时缓存标记。其余功能标记保留。

这部分参考 [CPA 的 Claude 请求头规则](https://github.com/router-for-me/CLIProxyAPI/blob/main/internal/runtime/executor/claude_executor_request.go)。Magpie 可能重新编码请求或向上游请求流式回复。上游需支持对应 API 和流式响应。如果服务依赖额外定制头或 Claude 订阅登录，请继续使用原供应商。清理不会改变服务商计费。

## 请求体处理

- 中间件按客户端的 Anthropic Messages 格式处理，跳过 Magpie 标识的订阅账号。专用供应商还会在发出时检查最终的 Messages 请求体。
- 在 `system` 字符串或 `text` 块中移除整行的 Claude Code、Claude Agent SDK 标准身份声明和包含客户端参数的 `x-anthropic-billing-header:` 归因行。保留同一块里的其他行和缓存标记。清理后为空的块或 `system` 会移除。
- 默认移除符合 Claude Code 设备、账号和会话格式的 `metadata.user_id`，以及字符串形式的 `diagnostics.previous_message_id`。普通业务用户 ID、其余元数据和诊断字段保留。
- 用户消息、工具调用和结果、模型、推理参数、流式和非流式回复均保持原样。中间件不记录请求，不发起网络请求。

例如，系统提示里有一行客户端身份，下一行是「请用中文回复」，处理后会保留「请用中文回复」。同样的两行出现在用户消息里时会全部保留。

## 可选设置

默认处理全部非订阅路由。在插件的 Options 中填入以下配置，可限定到供应商 ID 为 `my-relay` 的路由，并保留所有元数据和诊断字段。

```json
{ "providers": ["my-relay"], "stripMetadata": false }
```

`providers` 只筛选普通中间件处理的路由，空数组表示不限供应商。`stripMetadata` 默认为 `true`，也适用于专用供应商。专用供应商始终清理身份行和请求头。

插件内嵌的 Anthropic 标志来自 [Simple Icons](https://github.com/simple-icons/simple-icons/blob/13.21.0/icons/anthropic.svg)，商标归 Anthropic 所有。
