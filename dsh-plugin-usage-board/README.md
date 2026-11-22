# 用量看板 · dsh-plugin-usage-board

一个 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）插件**：在 DSH Web 界面的侧边栏里，用一块面板同时显示五家服务的**用量、额度和余额**；没有配置凭据的服务不会显示卡片。会话模型选择器左侧另有一条**当前提供商用量信息条**，用紧凑圆环和悬浮窗显示模型当前路由对应的额度（或 DeepSeek 余额）。同一份数据还通过 `usage_query` 工具暴露给模型，AI 在会话里可以直接回答「还剩多少额度」这类问题。

| 服务 | 显示内容 | 数据来源 |
|---|---|---|
| **DeepSeek** | 账户余额、累计消耗、**近一周 / 近一月消耗合计 + 近 7 天每日消耗趋势**，以及**峰谷计费时段提示**（高峰 / 空闲 · 5 折 + 距切换倒计时） | `platform.deepseek.com` 账号接口（复用 DSH 已登录的授权） |
| **GLM Coding Plan** | 套餐名、5 小时窗口、每周窗口（已用 / 总量 / 剩余 / 重置倒计时；**5 小时窗口另给具体到分钟的重置时刻**） | `open.bigmodel.cn` 官方额度接口 |
| **Kimi Code** | 5 小时窗口、每周窗口（已用百分比 / 剩余 / 重置倒计时；**5 小时窗口另给具体到分钟的重置时刻**） | `api.kimi.com` Kimi Code 订阅接口 |
| **OpenCode Go** | 5 小时滚动 / 每周 / 每月三个窗口的**已用百分比 + 重置时刻**（**5 小时窗口另给具体到分钟的重置时刻**；接口只给百分比，不编造美元额度） | `opencode.ai/zen/go/v1/usage` 订阅用量接口 |
| **OpenAI Codex** | ChatGPT 订阅的 5 小时 / 每周额度条（**已用百分比 + 重置倒计时**；**5 小时窗口另给具体到分钟的重置时刻**；接口只给百分比，不编造美元额度）与套餐名（如 `ChatGPT Plus`） | `chatgpt.com/backend-api/wham/usage`（Codex 官方客户端使用的 ChatGPT 用量接口；只读复用 Codex Connect 的 OAuth 登录） |

五家的数据全部来自**官方接口**，插件不做页面抓取，也不需要你手动填任何密钥——它直接读取 DSH 已经保存好的凭据；OpenAI Codex 读取的是 Codex Connect 写入的 OAuth 授权文件（只读，不刷新、不写回）。

![用量看板面板](docs/images/panel.png)

上图是真实运行截图（早于 OpenCode Go 与 OpenAI Codex 接入，新卡片显示在 OpenCode Go 之后）：DeepSeek 卡片显示余额与消耗趋势，GLM 卡片显示 5 小时/每周两条额度条与重置倒计时（5 小时窗口还会给出具体到分钟的重置时刻），Kimi 卡片显示同样两条额度条。**未配置凭据的服务不会出现在看板上**——例如没有 `ZAI_CODING_CN_API_KEY` 时，GLM 卡片会整张隐藏。

DeepSeek 卡片顶部新增了一个**峰谷计费时段提示器**：当前是高峰还是空闲、对应什么价格档位，以及距下次涨价/降价的倒计时。提示语是个谐音梗——高峰时段是「现在是**梁文峰**时段！」，空闲时段把创始人的名字换成「**梁文谷**」：

| 高峰（标准价） | 空闲（5 折） |
|---|---|
| ![高峰时段提示](docs/images/pricing-reminder-peak.png) | ![空闲时段提示](docs/images/pricing-reminder-offpeak.png) |

时段规则取自 [DeepSeek 官方价格页](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)：北京时间周一至周五（不含法定节假日）09:00–12:00、14:00–18:00 为高峰，其余时间（含周末与节假日全天）为空闲、价格为高峰价的一半。法定节假日由第三方日历库 [`chinese-days`](https://github.com/vsme/chinese-days) 判定，不需要手工维护节假日表。

---

## 1. 安装

插件是一个标准的 DSH 插件包，安装方式就是把**本目录的绝对路径**交给 DSH。

### 方式 A：用 DSH 图形界面安装（推荐）

> **先装依赖。** 本插件用第三方包 `chinese-days` 判定中国法定节假日，DSH 的本地路径安装
> （pnpm `link:`）不会替插件安装依赖，所以第一次安装前要先在插件目录里执行一次 `npm install`：
>
> ```bash
> cd /path/to/dsh-plugin-usage-board
> npm install
> ```

1. 打开 DeepSeek Harness，在左侧边栏点 **插件 / Plugins**。
2. 点 **添加插件 / Add plugin**。
3. 在输入框里粘贴本目录的绝对路径：

   ```
   /Users/songer/Documents/deepseek-harness/default-workspace/dsh-plugin-usage-board
   ```

4. 勾选信任确认框，点 **安装 / Install**。
5. 安装完成后点 **立即启用 / Enable now**。
6. DSH 会重新组装插件树，侧边栏出现 **用量看板** 一项；插件管理器里同样显示中文名「用量看板」、一段中文说明和本插件自带的图标（`icon.svg`）。

> 本插件是本地路径安装（pnpm `link:`），所以之后**直接改源码即可生效**，不需要重新安装。

### 方式 B：命令行安装（DSH Desktop 关闭时）

```bash
cd /path/to/dsh-plugin-usage-board
npm install   # 必须先装：chinese-days 不会由 DSH 代为安装

DSH="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
"$DSH" plugin --profile desktop add \
  /Users/songer/Documents/deepseek-harness/default-workspace/dsh-plugin-usage-board
```

> `--profile desktop` 由桌面应用独占管理。DSH **正在运行也可以执行**（它会等锁），但
> DSH 必须先登录过一次、profile 目录已初始化。若提示
> `profile "desktop" is managed exclusively by the Electron application`，说明 DSH 完全没启动过，
> 先打开一次 DSH 再执行。

### 卸载

图形界面：插件页 → 本插件 → **卸载**。
命令行：

```bash
"$DSH" plugin --profile desktop remove dsh-plugin-usage-board
```

---

## 2. 使用

侧边栏点 **用量看板**，或用独立页面 <http://127.0.0.1:19387/usage-board/>（端口取决于 DSH 实际监听端口）。

- **峰谷提示**：DeepSeek 卡片顶部显示当前计费时段与距下次切换的倒计时，高峰/空闲分别按标准价、5 折计；跨到周末或法定节假日时倒计时会直接指向下一个工作日的切换点。
- **5 小时窗口给出具体重置时刻**：5 小时滚动窗口除了「X 小时后重置」的倒计时，还会显示**具体到分钟的重置时间**，例如「16:35 重置（2 小时后）」。时间按你浏览器的本地时区显示；如果重置跨过零点，会写成「明日 01:20 重置」或带上日期，不会让人误以为是今天。每周窗口的重置在几天之后，继续只显示紧凑的倒计时。
- **宽窗口自适应多列**：面板在 DSH 主区域里与独立页面使用同一套版式——内容居中、最大宽度 1100px，卡片按可用宽度自动排成 1 / 2 / 3 列，不会再被拉成一整条超宽卡片；窄窗口自动回到单列。
- **逐家加载，谁先回来谁先显示**：面板和独立页面都**不等所有接口全部返回**。首次进入（本地还没有任何数字）时先给每家画一张占位卡片，每家的接口一返回就立刻把那张卡片换成真实数据；手动刷新同样逐家进行、逐家原地更新。某一家接口慢、挂起或超时只会让**那一张**卡片继续等待/报错，其余各家照常显示和刷新，不会被单点拖住。
- **打开即有数**：进入面板先显示上次成功拿到并存在浏览器本地的数据，再逐家后台刷新，新数据到了原地替换，不会先清空再等。
- **自动刷新**：默认 60 秒一次，但只在「有人看」的时候才刷——窗口可见、面板在屏幕上、且最近 3 分钟内有鼠标/键盘操作。DSH 空闲（无操作超时）、切到其他侧边栏面板、或窗口隐藏时自动暂停，不会有任何上游请求；恢复操作（动一下鼠标、切回面板、回到窗口）会立刻补刷一次。手动刷新不受此限制，随时可用。
- **手动刷新**：面板右上角 **刷新** 按钮，会绕过缓存、对各家并发发起单家请求，每家返回后只更新自己那张卡片。
- **模型选择器左侧的当前提供商信息条**：跟随当前会话实际选择的模型路由，只显示这一家的主额度圆环与百分比；悬停、聚焦或点击可打开悬浮窗，查看全部额度窗口，详见下一节。
- **未配置的服务不占位**：某家没有配置凭据时，它的卡片（包括加载骨架和「未配置」灰卡）都不会显示，副标题也不会列出它；等你在 DSH 设置里补上密钥，下一次刷新它就会自动出现。全部服务都没配置时，看板显示一句空状态说明而不是空白或转圈。
- **每张卡片**右上角的彩色标签是这家服务的状态：绿色「正常」、红色「未授权 / 上游错误 / 网络错误」（未配置的服务没有卡片，因此不会显示灰色「未配置」标签）。
- 卡片底部小字是诊断信息：实际命中的接口域名、本次请求耗时。

### 各家的具体表现

**DeepSeek** — 显示余额（¥）与累计消耗，并展示**近一周 / 近一月两个消耗合计**和**近 7 天每日消耗柱状图**。两个合计由主机侧把平台返回的「当前月 + 上个月」按天数据合并成最近 30 个自然日后，由浏览器本地求和；0 消费的日子会保留柱位，所以稀疏的一周也能看清是哪几天。DeepSeek 官方**没有**提供「额度窗口」类接口，所以这张卡片没有额度进度条，只有余额和消耗趋势。

卡片顶部的**峰谷计费时段提示器**用来回答「现在调用贵不贵」：

- 左边是时段与一句玩梗：高峰「现在是梁文峰时段！」，空闲「现在是梁文谷时段！」（把「峰」换成「谷」）。
- 右边是价格档位：**高峰 · 标准价** / **空闲 · 5 折**。
- 第二行是**距下次切换的倒计时**：高峰时说「距降价」，空闲时说「距涨价」，并注明按北京时间计算。
- 时段由主机侧按官方规则计算后随快照下发（`meta.pricing`），浏览器只按绝对时刻推算，所以面板/独立页面在缓存快照上也能准时翻转，周末和法定节假日不会误报高峰。鼠标悬停可以看到完整规则；如果节假日日历还没覆盖当前年份（或 12 月的计划区间伸进了次年），会明确标注「暂按工作日估算」。

**GLM Coding Plan** — 两条进度条：5 小时滚动窗口和每周窗口，显示「已用 / 总量」、「剩余」，5 小时窗口还会给出具体到分钟的重置时刻（如「16:35 重置（2 小时后）」），每周窗口显示「X 天后重置」。套餐名直接取自 GLM 的订阅接口（例如 `GLM Coding Lite`）。

**Kimi Code** — 两条进度条：5 小时滚动窗口和每周窗口，5 小时窗口同样显示具体到分钟的重置时刻。Kimi Code 订阅**不提供余额接口**，所以这张卡片只有用量，没有金额。

**OpenCode Go** — 三条进度条：5 小时滚动（rolling）、每周、每月，显示**已用百分比**与重置时间；5 小时窗口同样给出具体到分钟的重置时刻，周/月窗口显示倒计时。OpenCode 的 Go 用量接口只返回百分比，不返回美元金额或绝对额度，因此这张卡片**不显示「已用 / 总量」分数，也不把百分比换算成金额**——那种数字无法从接口得出，硬算出来只会和 OpenCode 控制台对不上。如果某个窗口上游没有上报，它不会被补成 0%，而是直接不显示；接口未公开文档，形状变化时卡片会明确报「响应异常」，不会猜数字。

**OpenAI Codex** — 显示 ChatGPT 订阅的 5 小时与每周额度条：已用百分比、重置倒计时，5 小时窗口同样给出具体到分钟的重置时刻；卡片标题旁的套餐 chip 显示 `ChatGPT Plus` / `Pro` 等（来自接口的 `plan_type`）。接口只上报百分比和重置时刻，没有美元额度，所以不显示「已用 / 总量」分数。附加的计量桶（例如 `Spark`）如果上游上报，会作为额外窗口出现；`credits` 与 `spend_control.individual_limit` 目前不显示——协议没有币种中性的余额位置，且当前账户两者为空。

### 模型选择器左侧的当前提供商用量条

会话输入框工具行中、模型选择器左侧有一个紧凑条目（不再位于下方的「性能与用量」区域）：它跟随当前会话实际选择的服务商/模型，显示一个 SVG 圆环和主额度窗口的已用百分比；还有更多额度窗口时以 `+N` 标记。鼠标悬停、键盘聚焦或点击会打开悬浮窗，其中的每个额度窗口都改用圆环呈现，并保留「已用 / 总量」、剩余量、重置时刻和手动刷新。

- **窄栏紧凑显示。** 按会话工具行的实际宽度收起提供商名和窗口短标签，保留圆环、百分比（或余额）与更多窗口标记；完整名称仍在悬浮窗和无障碍标签中。
- **只读取当前这一家。** 复用看板同一份单提供商接口与缓存（`GET/POST /usage-board/api/provider?id=…`），不会因为信息条把各家接口都打一遍；自动刷新沿用「页面可见 + 最近有操作」闸门，空闲或隐藏时不请求。
- **路由显式映射，不按显示名猜。** 看板的提供商 id 就是 DSH 的提供商路由 id：`deepseek-account` → DeepSeek、`kimi-coding` → Kimi Code、`zai-coding-cn` → GLM Coding Plan、`opencode-go` → OpenCode Go；同一家服务另有别名路由时（`deepseek-official`、`zai`）折叠到上面那一行，其余路由**整条隐藏**：不占位、不显示占位文案，也不读取任何服务商的数据。
- **OpenAI Codex 不进入这条信息条。** Codex Connect 已经在同一位置为 GPT 模型显示自己的 5 小时/每周额度圆环；这里再画一个会重复。看板面板与 `usage_query` 仍然覆盖 OpenAI Codex。
- **不编造额度。** DeepSeek 没有额度窗口，信息条显示余额而不是画一个假圆环；OpenCode Go 只上报百分比，仍然只显示百分比，不换算金额或分数。
- **失败不空屏。** 刷新失败时保留上一次成功数字，并在条目上显示降级标记，悬浮窗给出原因；未配置、未授权、限流等状态与看板使用同一套文案。
- **与原有卡片并存。** 侧边栏看板与独立页面的横向进度条保持原样；圆环只用于这条新信息条及其悬浮窗。未组合模型选择能力的 profile 只会缺少这条信息条，不影响看板本身。

### 让 AI 直接查询（`usage_query` 工具）

插件在主机侧注册了一个 DSH 工具 `usage_query`：AI 在会话里可以直接查询同一块看板的数据，例如「我 DeepSeek 余额还有多少」「GLM 这周还剩多少额度」「这个月 DeepSeek 花了多少钱」。它和面板共用同一个 `SnapshotService` 缓存，所以查询**不会**额外多打一遍上游接口。

| 参数 | 含义 |
|---|---|
| `provider` | 只看某一家：`deepseek-account` / `zai-coding-cn` / `kimi-coding` / `opencode-go` / `openai-codex`；不传则五家都返回。取值就是 DSH 的提供商路由 id，理由见下节 |
| `refresh` | `true` 时绕过缓存重新读取上游（更慢，反复使用可能触发上游限流）；默认 `false`，直接用最多旧 `ttlMs` 的数字 |
| `days` | 附带 DeepSeek 近 N 天（1–31）的每日消耗与区间合计；不传则不返回消费历史 |

几条行为约定：

- **默认走缓存。** 默认调用是「有缓存就返回」的读取，并如实报告**最旧一行**有多旧、缓存 `ttlMs` 与是否正在后台刷新；只有 `refresh: true` 才会等待一次真实上游读取。
- **服务商失败不是工具失败。** 某家未配置、密钥被拒或限流时，AI 拿到的是这一行的 `status` 与原因，其余各家照常返回——不会因为一家失败就丢掉整块看板。
- **未配置的服务也会出现。** 面板会隐藏 `not-configured` 卡片，工具不会：AI 需要知道「这家支持但没配」，否则会把「没配置」误答成「额度用完了」。
- **只返回展示字段。** 余额、额度窗口、重置时刻、套餐名、DeepSeek 每日消费与峰谷时段；不含密钥、账号标识或上游原始响应体。
- **可以关掉。** 配置里写 `enableTool: false`，插件就只保留面板与 HTTP 接口。

工具注册失败（例如名字冲突）只会写日志，不会影响面板；`/usage-board/api/health` 的 `tool` 字段会如实报告 `{ name, enabled, registered }`。

#### 提供商 id 规格（0.9.0 起）

`usage_query` 与 HTTP 接口里的五个 id 一律取 DSH 的提供商路由 id，不用插件自造的简称：

| 看板 id | 服务 | 另有别名路由（折叠到同一行） |
|---|---|---|
| `deepseek-account` | DeepSeek（余额 / 消耗 / 峰谷） | `deepseek-official` |
| `zai-coding-cn` | GLM Coding Plan | `zai` |
| `kimi-coding` | Kimi Code | — |
| `opencode-go` | OpenCode Go | — |
| `openai-codex` | OpenAI Codex（ChatGPT 订阅额度） | — |

**为什么必须同名。** 0.9.0 之前这三个 id 是 `deepseek` / `glm` / `kimi`。真实会话里出现过这样一条链路：模型先用 `usage_query` 查到 Kimi 额度，转手把结果里的 `kimi` 当成 `subagent` 的 `provider` 去派发子代理——它从来不是 DSH 路由，派发在参数校验处就失败，而计划早已按「能派发」排好。让用量结果里的字符串**就是**路由 id，把这个错误猜测从源头去掉。

**同名不等于可派发。** 某个 provider 能不能派发，由 profile 的 `subagent-model-selection-settings.allowedModels` 白名单决定，不由本插件决定：这家没注册路由时（例如本机没配 `zai`）它照样能查额度，但 `subagent` 不接受它。规矩只有一条——**查用量用 `usage_query`，派发前先调 `list_subagent_models`**，不要从用量结果推导子代理能力。工具的两处描述写的也是这句话，因为踩坑的是模型而不是人。

**旧 id 不再接受。** `deepseek` / `glm` / `kimi` 会按「未知服务商」报错并列出正确取值（有意为之，别名会让模型重新养成猜的习惯）。协议版本因此升到 `2`：浏览器会丢弃上一版写在 `sessionStorage` 里的首屏快照，否则旧的 `glm` 行会以「未知服务商」的身份长期挂在面板上。

---

## 3. 凭据从哪里来

插件**不会**向你索取密钥，也不会把密钥写到任何地方。它通过 DSH 的凭据服务读取你**已经配置好**的凭据：

| 服务 | 读取的凭据 | 在哪里配置 |
|---|---|---|
| GLM Coding Plan | `ZAI_CODING_CN_API_KEY` | DSH 设置 → 模型 / 凭据，或 `~/.dsh/.credentials.yaml` |
| Kimi Code | `KIMI_CODING_API_KEY` | 同上 |
| OpenCode Go | `OPENCODE_GO_API_KEY` | 同上（配置 OpenCode Go 模型提供商时使用的同一个引用） |
| DeepSeek | `deepseek-account-platform/default` 账号授权记录 | 在 DSH 里登录 DeepSeek 账号后自动写入 |
| OpenAI Codex | `~/.dsh/.openai-codex-auth.json`（Codex Connect 管理的 OAuth v2 文档，只读） | 在 Codex Connect 里登录 ChatGPT 账号后自动写入 |

只要你在 DSH 里已经能用这几家的模型，这个面板就能直接出数，**无需任何额外配置**；OpenAI Codex 额外要求 Codex Connect 已登录。没有配置的服务不会显示卡片。

### OpenAI Codex 的读取方式与续期

- **只读。** 插件读取 `$DSH_HOME/.openai-codex-auth.json` 中 `activeAccountId` 对应的凭据，绝不使用 refresh token，也绝不写入该文件。
- **轮换跟随。** Codex Connect 在 access token 剩余不足 5 分钟时自动刷新并原子写回；插件每次刷新都重新读文件，遇到 401/403 时重读一次，若 access 变了就重试一次，所以正常轮换对看板是透明的。
- **10 天闲置。** access token 有效期约 10 天；如果连续 10 天没有任何 Codex Connect 活动（不使用 Codex 模型、不打开其账户页），没有组件会触发续期，卡片会显示「登录已过期，请在 Codex Connect 中续期」。用一次 Codex 模型或打开 Codex Connect 的账户页后恢复。
- **失败降级。** 授权文件缺失时卡片隐藏（`not-configured`）；文件不可读、权限过宽或格式不支持时显示 `codexAuthFile` 提示；401/403 显示 `codexReauth` 提示。这些都不会影响其余四家。
- **不依赖第三方代码。** 插件不 import `dsh-codex-connect`，只读取它写在 DSH home 的文件格式；Codex Connect 升级改格式时本插件会 fail closed（明确报格式不支持），不会静默读错。

### 安全边界

- 接口默认**只允许本机回环地址**访问（`allowRemote: false`）。局域网内其他机器读不到你的用量与余额。
- 任何响应、日志、错误信息里都**不会**出现完整密钥。健康检查接口只报告「是否已配置」。
- 密钥**不会**经过浏览器：网页只请求本机插件的 HTTP 接口，由插件在主机侧去调用各家的官方 API。
- 工具（`usage_query`）只把上面这些展示数字交给**当前会话使用的模型**，不带密钥、账号标识或上游原始响应；不想让模型看到用量时用 `enableTool: false` 关掉它。
- OpenAI Codex 的 OAuth 文档只读：插件不刷新、不写回、不记录 token；响应与工具结果只含套餐名、百分比和重置时刻。
- 独立页面带 `Content-Security-Policy` 响应头，禁止加载任何外部资源。

---

## 4. 配置

配置写在 DSH 插件的 profile patch 层里，改完由 DSH 重新加载。

```yaml
- id: usage-board
  name: 'dsh-plugin-usage-board'
  config:
    ttlMs: 60000        # 缓存时长（毫秒），允许范围 15000–300000
    servePage: true     # 是否同时提供 /usage-board/ 独立页面
    allowRemote: false  # 是否允许非本机地址访问接口（不建议打开）
    verbose: false      # 打开后会把每次请求的结果写进 DSH 日志
    enableTool: true    # 是否向 AI 注册 usage_query 工具（需要 profile 组合了工具服务）
```

### 节假日日历（第三方依赖）

峰谷时段要区分「工作日的高峰」和「法定节假日全天空闲」，节假日表不能硬编码——国务院每年都会
重新公布放假与调休安排，手写一份表过一年就会在长假期间给出错误结论。所以判断交给
[`chinese-days`](https://github.com/vsme/chinese-days)（MIT、零传递依赖）：

- **精确锁版本。** `package.json` 里写的是 `1.5.9` 而不是 `^1.5.9`：节假日数据决定计费提示的
  对错，一次不经意的重装不应该悄悄换掉它。
- **更新。** 等国务院公布下一年安排、上游库发版后，在插件目录执行
  `npm run update-holidays`（等价于 `npm install chinese-days@latest --save-exact` 再跑一遍节假日
  测试），然后**重载插件（或重启 DSH）**：主机侧对依赖的 `import` 在进程内只做一次，刷新浏览器
  不会重新加载它。
- **自检。** `node --test test/holidays.test.js` 会拿官方 2026 年放假表逐日核对（含 19 个落在
  工作日的节假日和 6 个调休上班日），并检查「数据没覆盖该年时降级为按工作日估算」的提示。
- **依赖缺失也不崩。** 日历是可选增强：没有 `node_modules` 时插件照常工作，只按周一至周五估算，
  面板会显示「未安装节假日日历，暂按工作日估算」；不会把整个看板拖垮。

---

## 5. 出问题时

| 现象 | 原因与处理 |
|---|---|
| 某家卡片完全不见了 | 这家服务没有配置凭据（`not-configured`），看板会整张隐藏它。在 DSH 设置里补上对应密钥，下一次刷新就会自动出现；不需要重启插件。 |
| GLM 显示「未授权」 | 密钥过期或不是 Coding Plan 的密钥。注意：GLM 在鉴权失败时**也返回 HTTP 200**，插件是靠响应体里的业务码判断的。 |
| GLM 提示没有 Coding Plan | 这个密钥是普通 API 计费密钥，不是编码套餐。套餐接口对非订阅用户不可用。 |
| OpenCode Go 显示「未授权」 | `OPENCODE_GO_API_KEY` 无效或已过期。 |
| OpenCode Go 提示没有 Coding Plan 套餐 | 密钥有效，但背后没有 Go 订阅（HTTP 403），或这个密钥没有 usage 读取权限；到 OpenCode Console 确认订阅与密钥权限。 |
| OpenCode Go 卡片只有百分比没有分数 | 上游用量接口只返回百分比，不返回金额或绝对额度；插件不会编造 used/limit。 |
| OpenAI Codex 卡片完全不见了 | Codex Connect 没有登录，或授权文件不存在（`not-configured`）。在 Codex Connect 里登录后下一次刷新就会出现；不需要另填密钥。 |
| OpenAI Codex 显示「登录已过期」 | access token 约 10 天过期，且这段时间没有任何 Codex Connect 活动触发自动续期。打开 Codex Connect 的账户页或用一次 Codex 模型，再点看板刷新即可。 |
| OpenAI Codex 显示授权文件不可读/权限过宽/格式不支持 | 检查 `~/.dsh/.openai-codex-auth.json` 是否为 Codex Connect 写入的 v2 文件、权限是否为 600；升级 Codex Connect 后格式变化时本插件会明确报错而不是猜。 |
| DeepSeek 显示「未授权」 | DSH 里的 DeepSeek 登录已失效，重新登录即可。 |
| 独立页面打不开 | 检查 DSH 是否在运行，以及实际端口（`allowRemote: false` 时只接受本机访问）。 |
| 数字长时间不变 | 缓存未过期属正常；点「刷新」可强制更新。若 `verbose: true`，DSH 日志里能看到每次刷新结果。 |
| 某一张卡片一直显示「加载中」 | 只有这一家的接口慢或不可达，其余几张不受影响。等它自己的 12 秒超时后会显示具体错误；`curl -s …/usage-board/api/health` 的 `providers` 字段能看到哪一家还在刷新。 |
| 时段提示显示「节假日日历尚未覆盖完整计划区间」 | 上游节假日库还没收录该年（通常是 12 月，计划区间伸进了次年），或依赖没装。先 `npm install`，再按上一节更新 `chinese-days` 并重载插件。 |
| AI 说没有 `usage_query` 工具 | 先看 `/usage-board/api/health` 的 `tool.registered`：为 `false` 时检查 `enableTool` 是否被设为 `false`、当前 profile 是否组合了工具服务；刚改过主机侧代码则需要**重启 DSH**（ESM 模块每个进程只加载一次，重载插件行不会重新 import 新代码）。 |
| 卡片没有时段提示器 | 主机侧没算出来（`snapshot` 里 DeepSeek 行的 `meta.pricing` 缺失）或客户端 bundle 未刷新。先确认 `curl -s …/usage-board/api/snapshot` 里有 `pricing`，再刷新 DSH 页面。 |

自检接口：

```bash
curl -s http://127.0.0.1:19387/usage-board/api/health          # 插件状态 + 每家的缓存/刷新状态
curl -s http://127.0.0.1:19387/usage-board/api/health | jq .tool  # usage_query 工具是否已注册
curl -s 'http://127.0.0.1:19387/usage-board/api/provider?id=glm'  # 单家读取（GET 可带缓存，POST 强制刷新）
curl -s 'http://127.0.0.1:19387/usage-board/api/provider?id=opencode-go'  # OpenCode Go 的三个百分比窗口
curl -s 'http://127.0.0.1:19387/usage-board/api/provider?id=openai-codex'  # OpenAI Codex 的 5h/每周窗口
curl -s http://127.0.0.1:19387/usage-board/api/snapshot         # 兼容的聚合读取
```

几个刻意的取舍，避免你对数字产生怀疑：

- **「立即显示」是怎么做到的。** 主机侧把读取拆成了两层：`GET /api/provider?id=<id>` 单家读取，`GET /api/snapshot` 聚合读取。浏览器半边（侧边栏面板与独立页面）对各家**并发**发起单家请求，谁先返回就先画谁——一家慢不会拖住其余各家。单家读取本身也不等上游：只要这家有缓存就立即返回（缓存过期则返回旧数字并带 `stale: true`，同时在后台刷新它），所以进入面板/手动刷新不会清空已有数字；只有「这家完全没有缓存」的那张卡片才需要等它自己的第一次读取。未配置的服务同样会被问一次（主机侧只查本地凭据、不产生上游流量），所以补上密钥后无需重启就能出现。
- **聚合接口仍然保留。** `GET /api/snapshot` / `POST /api/refresh` 的语义没变，供脚本或旧消费者使用；它们由同一份按服务商缓存组合而成，因此和逐家加载共用上游请求，不会把接口多打一遍。
- **百分比与「已用 / 总量」永远一致。** 上游上报的百分比是取整过的（GLM 在 656/2000 时报 32%），界面显示的是按 656/2000 重新算出的 32.8%，所以百分比和旁边的分数不会互相打脸。
- **OpenCode Go 只显示百分比，不换算金额。** `opencode.ai/zen/go/v1/usage` 只返回 rolling / weekly / monthly 的 `percent` 和 `resetsAt`，没有美元额度与模型归属；官方文档也没有描述这个路由。插件原样展示百分比与重置时刻，接口形状变化时明确报「响应异常」，绝不猜数字。
- **OpenAI Codex 只显示上游声明的百分比。** `chatgpt.com/backend-api/wham/usage` 的 `used_percent` 是唯一可用的量，没有绝对额度；插件不显示「已用 / 总量」，也不把百分比换算成美元。响应里的 `email` / `user_id` / `account_id` 不进入看板或工具结果。
- **`已用 + 剩余` 可能比总量少 1。** 例如 GLM 实测 656 + 1343 = 1999，而总量是 2000。这是上游数据本身如此，我们原样展示，不做任何加减。
- **倒计时四舍五入到最近的单位。** 侧边栏面板和独立页面用同一套规则，同一个重置时间在两处显示一致。
- **5 小时窗口的重置时刻精确到分钟，且与倒计时并存。** 倒计时回答「还有多久」，具体时刻回答「几点几分」——对卡点安排调用的人来说，后者才是能直接照着做决定的那个数。时刻取浏览器的本地时区（上游给的是绝对时刻）；跨天时自动补「明日」或日期，每周窗口则保持紧凑倒计时，不为几天后的时间点增加噪声。
- **`刷新` 只接受 POST。** 避免浏览器里其他页面用 GET 触发一次真实的上游请求。逐家刷新接口同样遵循这条：`POST /api/provider?id=<id>` 才会强制上游读取，GET 只做「有缓存就返回、没有才读」。

---

## 6. 开发与验证

```bash
cd dsh-plugin-usage-board

npm install                        # chinese-days（节假日日历）等依赖
npm run build                      # 由 src/client/* 重新生成 lib/client.js
npm test                           # 全部单元测试与静态检查（离线）
node --test test/client-bundle.test.js  # 浏览器半边：绑定、圆环、单家请求与悬浮交互
node test/providers.live.mjs       # 用真实凭据打四家官方接口（OpenAI Codex 默认跳过）
node test/providers.live.mjs --codex  # 额外验证 OpenAI Codex；只读真实 token 做泄漏扫描，不打印密钥
```

峰谷计费相关的测试分两层：`test/pricing.test.js` 用桩日历覆盖时段边界、周末/节假日/调休与
跨年切换；`test/holidays.test.js` 用真实 `chinese-days` 数据核对官方 2026 年放假表、验证时区
无关性，并守住「依赖精确锁版本」这条约束。

> **改动生效范围。** 浏览器半边（`src/client/*`，含 `composer.js` / `composer.css` → `lib/client.js`）重新构建后刷新页面即可；
> 主机半边（`src/host/*`、`lib/index.js`、新增提供商）由 DSH 进程在启动时加载，需要**重载插件
> 或重启 DSH**。如果只刷新页面而主机还是旧的，新客户端会问一个旧主机不认识的
> `opencode-go`，那一格会短暂显示读取失败——重启后就正常了。0.9.0 的服务商 id 改名同时落在
> 两半（工具 schema、HTTP 路由、窗口 id、面板标签），因此必须重启；`docs/VERIFICATION.md` 是
> 改名前的历史验证记录，其中出现的 `deepseek` / `glm` / `kimi` 请按本文件的映射表理解。

架构、协议、以及为什么这样设计，见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；
独立验证报告见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

---

## 7. 许可

MIT。
