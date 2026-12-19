# @poietica/workbuddy-client

WorkBuddy（腾讯 CodeBuddy 桌面端）的账号通道与本地反代适配层（L2，Bun）。

## 结构

| 路径                      | 内容                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/plugin/workbuddy.ts` | WorkBuddy 协议本身：鉴权、令牌续期、请求头与请求体改写、模型目录、积分、签到。纯函数 + 一个 `WorkBuddyAuthPlugin` 工厂，不认识 Poietica。   |
| `src/plugin/types.ts`     | 协议用到的形状（`Auth`、`Chat`、`Usage`、`JsonSchema` 等）。                                                                                |
| `src/session.ts`          | 把一个账号包成 `WorkBuddySession`：`fetch` / `usage` / `checkin` / `validate`。                                                             |
| `src/net.ts`              | 上游请求的走法：默认直连（`proxy: false`），连接层失败才按环境代理兜底一发 —— VPN 关着时的死代理与开着时绕海外出口被 reset 都不再打断业务。 |
| `src/proxy.ts`            | 本机反代：只监听 `127.0.0.1`，只转发带随机口令路径的 chat 请求。                                                                            |

## 对外能力

- `startBrowserSignIn()`：返回上游授权页 URL 与等待回调；不碰 Poietica 的存储。
- `createSession(credentials, hooks)`：一个账号的 `fetch` / `usage` / `checkin` / `validate`；
  token 刷新经 `hooks.onUpdate` 交回宿主。
- `listModels()`：静态模型目录（配置与账号在线目录，含企业 `custom:` 模型，过滤已下线模型）。
- `startWorkBuddyProxy()`：只监听 `127.0.0.1`，只把带随机口令路径的
  `/v1/chat/completions` 转发到 WorkBuddy；不接收任意上游 URL。账号失败经
  `onAccountFailure` 交回宿主并带上失败种类（登录过期 / 受限 / 额度用尽 / 限流 / 模型侧状态），
  由宿主决定休息多久、要不要标成需要重新登录；模型下线（11166 / `model_not_found`）经
  `onModelOffline` 通知宿主刷新目录，不把账号记成失败。
- `configureWorkBuddyState(backend)`：把插件学到的状态（会话 salt、系统提示词经验、
  离线模型与失效登录标记）交给宿主持久化；Core 服务存进 `workbuddy_settings` 的
  `client_state`，Core 重启后目录过滤、会话 id 与撤销登录的处置保持一致。

## 协议这一层是怎么来的

WorkBuddy 没有公开的 API 文档，这一层的每个常量、请求头、请求体改写都是从客户端实际行为与
大量实测里定下来的，当前对齐 magpie 社区插件 0.2.76（2026-12-19）：`User-Agent` 不是当前
桌面端版本会被拒（错误码 10085）；系统提示词会被「未授权渠道」检查拦下（11128）；思考块签名
绑会话（11159）；账号异常会回 11140；额度用尽回 14018；模型下线回 11166；刷新令牌被撤销回
12153。聊天头带 `X-Private-Data: true`，`custom:` 模型例外；不支持的 content part 在转发前
转成文本占位或文本内容；DeepSeek 模型写出的收尾工具调用标签会被摘掉，只剩标签的回复结束为
截断错误。改之前先读那一段实现与对应测试。

## 边界

本包不依赖 RPC、数据库或任何界面框架。账号、积分缓存、首选账号、
签到日程都在 `@poietica/feature-workbuddy` 的 Core 里。
