# dsh-fish-cost

DeepSeek Harness 插件：在**每一轮**对话底部显示这一轮的花费，例如 `≈¥0.03`。

DSH 默认只在页脚显示这一轮用了多少 token（`用量 265K tok`），不显示钱。这个插件把 token 按官方价换算成金额，贴在操作行上方；鼠标悬停能看到这一轮的输入、缓存命中、输出和所用单价。

## 效果

每轮答完，操作行（复制 / 赞 / 踩 / 分享 / 用量 / 时间）正上方多一行很淡的小字：

```
≈¥0.03
```

悬停：

```
本轮花费 ≈¥0.03（估算值，仅供参考）
用量 265.0K tok：输入 12.4K（缓存命中 250.6K）· 输出 2.0K
按 DeepSeek-V4.1-Flash · 高峰时段单价：输入 ¥2/M · 缓存命中 ¥0.04/M · 输出 ¥8/M
本轮模型 deepseek-flash
```

## 计价

按 DeepSeek [官方价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)（元 / 百万 token），并区分**高峰 / 空闲**两档：

| 模型 | 时段 | 输入（未命中） | 缓存命中 | 输出 |
|---|---|---|---|---|
| deepseek-flash | 高峰 | 2 | 0.04 | 8 |
| deepseek-flash | 空闲 | 1 | 0.02 | 4 |
| deepseek-v4-pro | 高峰 | 9 | 0.3 | 27 |
| deepseek-v4-pro | 空闲 | 4.5 | 0.15 | 13.5 |

高峰 = 北京时间周一至周五 09:00–12:00、14:00–18:00；其余时间（含周末与法定节假日）按空闲价。时区固定用 `Asia/Shanghai`。

**是估算，不是账单。** token 数是准的（从会话的 usage 里取），但平台怎么判缓存命中、有没有别的折扣，只有平台知道。对账请以账户余额为准。

价格改了只要动 `lib/client.js` 里的 `PRICING` 一处。

## 兼容

- DSH Desktop `0.2.2-rc.5`（用到 `conversation.chat.turnTail` 扩展点）
- 纯客户端插件，不注册服务端路由、不读文件、不发网络请求

## 安装

```bash
dsh plugin --profile desktop add dsh-fish-cost
```

装完**不用重启**（client 插件热加载）；如果界面没变化，刷新一下页面。

卸载：

```bash
dsh plugin --profile desktop remove dsh-fish-cost
```

## 原理

DSH 的聊天视图给「轮次尾部」留了一个 list 扩展点 `conversation.chat.turnTail`（在 `@deepseek-ai/dsh-client-ui-chat` 的 `slots.ts` 里），本插件注册了一个条目：

```js
slots.register(
  { name: 'conversation.chat.turnTail', id: 'dsh-fish-cost', order: 1000 },
  TurnCost,
)
```

这一轮的用量从 `props.turn.data.get('turn-tail').tokenUsage` 读，字段是 `uncachedInputTokens` / `cacheReadTokens` / `cacheWriteTokens` / `outputTokens` / `totalTokens`；模型名优先取 `usage.routes` 最后一条，退回 `closing.finalNode.providerMetadata.model`。

## License

MIT
