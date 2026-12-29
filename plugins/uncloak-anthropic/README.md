# Anthropic Uncloak

在 Magpie 里用自有 API Key 转发 Claude Code 或 Claude Agent SDK 的 Messages 请求时，清理请求体中的客户端身份与归因。无需另填密钥，无运行时依赖。

## 安装

在 Magpie 的「插件 → 添加插件」粘贴 `github:Tiancaizhi9098/magpie-plugn#uncloak-anthropic`，或运行

```sh
magpie plugin add "github:Tiancaizhi9098/magpie-plugn#uncloak-anthropic"
```

在「已安装」中启用后，发送新的 Messages 请求即可。这里也可以单独停用或卸载它。可以与 [OpenAI Uncloak](https://github.com/Tiancaizhi9098/magpie-plugn/tree/main/plugins/uncloak-openai) 和「模型提示词」同时启用。

## 修改范围

- 仅处理客户端的 Anthropic Messages 格式。每次路由到供应商时独立判断，跳过 Magpie 标识的订阅账号。
- 在 `system` 字符串或 `text` 块中移除整行的 Claude Code、Claude Agent SDK 标准身份声明和包含客户端参数的 `x-anthropic-billing-header:` 归因行。保留同一块里的其他行和缓存标记。清理后为空的块或 `system` 会移除。
- 默认移除符合 Claude Code 设备、账号和会话格式的 `metadata.user_id`，以及字符串形式的 `diagnostics.previous_message_id`。普通业务用户 ID、其余元数据和诊断字段保留。
- 用户消息、工具调用和结果、模型、推理参数、流式和非流式回复均保持原样。中间件不记录请求，不发起网络请求。

例如，系统提示里有一行客户端身份，下一行是「请用中文回复」，处理后会保留「请用中文回复」。同样的两行出现在用户消息里时会全部保留。

## 可选设置

默认处理全部非订阅路由。在插件的 Options 中填入以下配置，可限定到供应商 ID 为 `my-relay` 的路由，并保留所有元数据和诊断字段。

```json
{ "providers": ["my-relay"], "stripMetadata": false }
```

`providers` 为空数组时不限供应商。默认 `stripMetadata` 为 `true`。如果上游要求保留客户端身份，请将该供应商排除在列表之外或停用插件。

清理规则参考 [CLIProxyAPI 的 Claude 请求体处理](https://github.com/router-for-me/CLIProxyAPI/blob/main/internal/runtime/executor/claude_executor_cloaking.go)。[Magpie 的 onProvider 钩子](https://usemagpie.ai/docs/zh/plugins) 只提供客户端协议的请求体。插件无法修改 HTTP 头，也无法阻止后续转换添加字段。清理归因行不会改变服务商计费。
