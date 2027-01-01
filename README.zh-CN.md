# DSH 语音对话

[English](README.md) · [简体中文](README.zh-CN.md)

DeepSeek Harness 的**连续语音对话**插件：点一下麦克风，之后正常聊天就行。说话停顿会自动断句，
文字先进入输入框、2 秒后自动发送，助手的回复会被朗读；朗读时开口说话，它立刻停下来听你说。

> 点麦克风 → 说话 → 停顿自动断句 → 2 秒后自动发送 → 回复朗读出来 → 开口即打断。

## 主要功能

- **连续对话**：点一次进入，不用每句都按按钮
- **自动断句**：停顿约 1.2 秒就算说完
- **2 秒确认窗口**：文字先进输入框，不动自动发；按任意键或点一下即暂停，改完回车
- **识别纠错**：自动修正明显的识别错误（含长数字的句子跳过，避免改错号码、金额）
- **语音朗读**：按回复语言选音色；日语回复的假名注音在朗读前自动去掉，不念两遍
- **可打断**：朗读时开口说话，立刻停止播放并听你说
- **空闲退出**：约 20 秒没说话自动退出；等助手回复期间不计时，不会一直占着麦克风
- **只念语音的回复**：打字发来的消息不会出声
- **口吃折叠**：说话打结时重复的字（来来来来）发送前自动收掉
- **短句更稳**：嗯 / 对 / 好的 这类很短的回答会按正确语言识别，不再被丢掉或识别成英文
- **发送前确认**：2 秒（默认）/ 5 秒 / 手动（只填入输入框，必须按回车）；做电脑操作、删除、发送类指令时建议用手动
- **长任务陪同**：语音发起的轮次在工具调用（如 SkyDive 的 cua_flow）期间保持朗读资格与语音模式在线，最长 20 分钟，无需设置
- **界面跟随 DSH 语言**：插件自己的按钮和设置文案随宿主界面语言在中文 / English 之间切换
- **本地 Whisper 更新检查**：可选；自动检查 `faster-whisper` 包和本地模型是否有新版，并可在
  设置页里直接更新

## 要求

- DeepSeek Harness 0.4.0-rc.2 或更高（0.4.x；0.3.x 请用 0.2.2）
- 默认配置不需要 Python、不需要 ffmpeg、不需要额外服务
- 朗读默认走微软 Edge TTS，需要能访问 `speech.platform.bing.com`；失败时回落到 DSH 自带的 `textToSpeech`（如 DeepSeek TTS），再不行用本机 TTS 桥，最后用浏览器朗读
- 可选：本机跑一个 Whisper 桥（`faster-whisper`），识别更准

## 安全说明

- 每个 /voice-tutor/* 路由注册时都带 `auth: 'required'`，由 DSH 的 WebServer（0.3+，含 0.4）先做 Host/Origin 围栏和登录校验，再把已认证的 owner peer 交给处理函数；跨站调用和 DNS 重绑定在任何处理逻辑之前就被拒掉。旧版 DSH 没有路由级 auth 时，仍回落到 `connection.requestRejection`，两者都没有就失败关闭（503）。
- API Key 只写不读：GET /voice-tutor/config 只回「是否已设置」，不回原文；设置页里可以显式清除。
- 外接接口只接受 http(s) 地址，保存非 http 的 URL 会被拒绝。
- 执行 Whisper / 模型更新，除了界面二次确认，还要求同会话下发的一次性 token（90 秒有效、只能用一次）。
- 设置（含 API Key）以明文存放在 ~/.dsh/voice-tutor-config.json，只有文件权限这一层保护；建议用可随时吊销的 key。
- 回复朗读优先走微软 Edge 浏览器的在线朗读端点（speech.platform.bing.com），回复文字会发给微软；它不是面向第三方的正式 API，端点和令牌变动时会失效。Edge 不可用且 DSH 配置了 `textToSpeech` 时，回复文字会交给 DSH 当前选中的朗读提供方（例如 DeepSeek TTS，按你的 DeepSeek 账号计费/鉴权）；两者都不可用才用浏览器本地朗读，此时文字不出本机。

## 安装

### 用发布包安装

1. 从 [Releases](https://github.com/QiNFPV/dsh-voice-dialog/releases) 下载
   `dsh-voice-dialog-0.3.0.tgz`。
2. 把文件放到一个固定位置（不要放 `/tmp` 或 `%TEMP%`），然后用 DSH 的插件管理器安装
   （设置 → 插件 → 从文件安装）。
3. 确认 profile 的 bundle 列表里有 `dsh-voice-dialog`，然后完全退出 DSH 再打开。

等价的命令行方式：

```bash
dsh plugin --profile desktop add /path/to/dsh-voice-dialog-0.3.0.tgz
```

然后把 `dsh-voice-dialog` 加入 profile 的 `dsh.profile.bundles`，重启 DSH。

### 手动复制

把 tgz 解压到 `~/.dsh/profiles/<profile>/node_modules/dsh-voice-dialog/`，重启 DSH。
不要把别的机器上的 `node_modules` 直接复制过来；需要时在插件目录里执行
`npm install --omit=dev`（运行时只依赖 `ws`）。

安装包里附带中英双语安装说明：[`安装说明.txt`](安装说明.txt)（中文）与
[`install-notes.en.txt`](install-notes.en.txt)（English）。

## 怎么用

1. 点输入框左侧的**麦克风**按钮，图标变红即进入语音模式。
2. 正常说话；停顿约 1.2 秒自动断句。
3. 识别文字进入输入框，2 秒后自动发送；这 2 秒内按任意键或点一下输入框即可暂停，
   改完按回车。
4. 回复会被朗读；朗读时开口说话可以打断。
5. 再点一次麦克风，或约 20 秒不说话，退出语音模式。

输入框旁边的语言下拉决定**朗读用哪种声音**；识别语言默认自动判定，也可以在设置里固定成某一种。

## 设置

**设置 → 语音对话**（DSH 0.3+；在「插件」页打开本插件详情也能看到同一份设置）

- **识别语言**：自动或固定某一种；固定后短句（嗯 / 对 / 好的）不会被判成别的语言
- **语言勾选**：决定下拉里出现哪些语言（默认 6 种：中文 / English / 日本語 / 한국어 / Español / Français）
- **发送前确认**：2 秒后自动发送（默认）/ 5 秒后自动发送 / 手动（文字只进输入框，核对后自己按回车）；做电脑操作、删除、发送类指令建议手动
- **长任务陪同**：语音发起的轮次在工具调用（如 SkyDive 的 `cua_flow`）期间保持语音模式与朗读，最长 20 分钟，无需设置
- **显示全部音色（高级）**：可选更多 Edge 音色
- **识别结果自动纠错**：修正明显的错字；含长数字的句子跳过
- **外接接口（可选）**：填写 OpenAI 兼容的识别 / 合成地址与密钥，留空即用内置
- **口吃折叠**：说话打结时重复的字（来来来来）发送前自动收掉
- **短句更稳**：嗯 / 对 / 好的 这类很短的回答会按正确语言识别，不再被丢掉或识别成英文
- **界面跟随 DSH 语言**：插件自己的按钮和设置文案随宿主界面语言在中文 / English 之间切换
- **本地 Whisper 更新检查**：见下一节

## Whisper 自动更新检查

插件可以盯着本机的 Whisper 环境，有新版时提醒你。默认开启，且不会阻塞语音输入。

设置项：

| 项目 | 默认 | 说明 |
|---|---|---|
| 自动检查本地 Whisper 更新 | 开 | 打开 / 关闭定时检查 |
| 检查间隔 | 24 小时 | 可选 6 / 12 / 24 / 72 小时 |
| 立即检查 | — | 马上检查一次并刷新状态 |

状态区会显示上次检查时间、当前与最新的 `faster-whisper` 版本、模型本地与远程 revision、
模型体积、是否有更新。发现更新时，麦克风按钮旁边会出现一个小提示；点它可查看详情并执行更新
（需要二次确认）。

检查内容：

1. **`faster-whisper` 包**：从 `https://pypi.org/pypi/faster-whisper/json` 取最新版本，
   与桥 venv 里实际安装的版本比较。安装版本的检测顺序是：用 venv 里的 python 执行
   `import faster_whisper; print(faster_whisper.__version__)` → 读
   `site-packages/faster_whisper/__init__.py` → 读 `*.dist-info` 目录名 → 都失败则显示「未知」。
2. **模型 revision**：从 `https://huggingface.co/api/models/<repo>` 取远程 `sha`，与本地
   HuggingFace 缓存里的 `refs/main` 比较。缓存根目录遵循 `HF_HOME`、`HF_HUB_CACHE`、
   `HUGGINGFACE_HUB_CACHE`，默认 `~/.cache/huggingface/hub`。仓库默认
   `mobiuslabsgmbh/faster-whisper-large-v3-turbo`，可用 `ASR_MODEL_REPO` 覆盖；也会跟随
   `ASR_MODEL`（`large-v3-turbo`、`large-v3`、`small` 等）映射。

所有网络请求都在 8 秒内超时。离线或出错只更新状态文字，静默降级，不影响语音主流程。宿主启动
约 40 秒后做首次检查，之后按设定间隔检查。结果持久化在
`~/.dsh/voice-tutor-config.json` 的 `whisperUpdate` 字段里。

### 执行更新

只有你点了按钮**并且**在确认框里确认后才会执行。

- **`faster-whisper`**：执行 `<venv python> -m pip install -U faster-whisper`，重启本地 ASR
  桥，并等 `/health` 就绪。新版本起不来时，会尝试装回旧版本并再次重启。
- **模型**：确认框里显示大致下载体积，用 `huggingface_hub.snapshot_download` 下载新 revision，
  显示下载进度，完成后重启桥。旧缓存不会删除；新模型起不来时，会把 `refs/main` 指回旧 revision
  再重启一次。

重启桥时只针对真正监听 `127.0.0.1:8789` 的进程，并且会先确认它的命令行包含 `server.py` 才动
手。新进程用同样的命令行拉起（`<venv python> <asr-bridge>/server.py`）。桥是懒加载模型的，
所以插件会发一小段静音音频做热身，让 `/health` 变成就绪。

相关环境变量：`VOICE_TUTOR_PY`、`VOICE_TUTOR_ASR_SERVER`、`VOICE_TUTOR_ASR`、`ASR_MODEL`、
`ASR_MODEL_REPO`、`HF_HOME`、`HF_HUB_CACHE`、`HUGGINGFACE_HUB_CACHE`。

## 语音会话模式（注意事项）

用**语音对话**时（点麦克风进入的录音会话，或语音通话专属会话），助手的回复会被朗读，
因此那一轮回复会被压成极短的一两句：不列清单、不复述前文，只保留能听懂的核心信息。

这是**会话级**行为，不是插件 bug。如果你是在打字讨论（比如在语音会话里继续打字），这套简短
规则并不合适——建议新开一个普通会话，或在插件里关掉语音模式再继续聊。

## 常见问题

| 现象 | 处理 |
|---|---|
| 点了麦克风没反应 | 检查麦克风权限；按钮上会显示原因 |
| 识别为空 | 声音太小或太短；日志里看 `stt-ok text=` |
| 没念出来 | 这条是打字发的（设计如此）、语音模式已关，或合成失败 |
| 重复发送 | 不要同时开两个 DSH 窗口的语音模式 |
| Whisper 更新状态显示「未知」 | venv 路径或模型缓存不在插件预期的位置，用上面的环境变量指定 |
| 更新 `faster-whisper` 后启动失败 | 日志里会有 pip / 重启错误和回滚结果，按提示处理 |

日志：`~/.dsh/voice-tutor.log`（超过 2 MB 自动轮转为 `.log.1`）。最近一条消息的输入方式记录在
`~/.dsh/voice-tutor-last-input.json`。更细的说明见
[`docs/详细说明.md`](docs/详细说明.md)。

## 配合 SkyDive 使用（语音操作电脑）

[SkyDive](https://github.com/howtomakeaname/dsh-skydive)（`dsh-skydive`，工具 `cua_flow`）是 DSH 的电脑操作加速插件：预览、批量填表、流式执行并回读回执。它的本地语音面板只支持 macOS 26+（需 `voice: true`）；在其他平台上，本插件可以当它的语音入口——两者是松耦合组合，不需要改 SkyDive，全部经 DSH 会话发生。

**推荐流程**

1. 把 **设置 → 语音对话 → 发送前确认** 设为 **「手动」**。识别（及纠错）的文字只进输入框、不自动提交；核对窗口名、数字、否定词（「不要删」/「删掉」）后自己按回车。默认 2 秒自动发送适合闲聊，不适合会落盘的电脑操作。
2. 点亮输入框左侧的麦克风，说出带目标和边界的指令，例如：
   - 「在记事本里把项目草稿改成项目文档，先预览，不要保存」
   - 「列出 Chrome 的窗口，让我选，然后观察当前页面」
3. 模型调用 `cua_flow`（默认只读 preview；后台执行必须显式 `background`，系统键鼠 `drive` 仍需 DSH 审批）。执行期间语音模式不会因为等待而退出：宿主把这一轮语音跟踪到 `turn/end`，工具调用等事件持续续期，最长 20 分钟；中途说明和最终回复都会朗读（朗读链：Edge TTS → DSH `textToSpeech` 如 DeepSeek TTS → 本机 TTS 桥 → 浏览器朗读）。
4. 想停止说一半或改口：直接点输入框（手动档没有自动发送），或退出语音模式。任务执行中的停止仍用 DSH 的停止按钮 / `cua_flow` 的 `stop`。

**注意事项**

- 语音识别有延迟，也可能听错同音词、数字、窗口名。删除、发送、支付、改权限这类动作，务必先核对输入框里的文字，并看 SkyDive 的 preview / 审批再确认。
- SkyDive 语音面板（macOS 26+）与 DSH 原生朗读的喇叭按钮（`dsh-read-aloud-bundle`）使用同一套 DeepSeek TTS 计费。本插件的麦克风和 SkyDive 面板**不要同时开**（抢麦、把播报录进去）；本插件不会触发原生喇叭按钮，手动点它另计一次费。
- 只朗读助手的文字回复（含中途说明），`cua_flow` 的工具回执（控件树、帧、JSON）不会被念出来。
- 模型是否愿意调用 `cua_flow` 取决于当前会话的 Agent 预设与工具权限；语音只负责把话送进会话。
## 更新记录


### 0.3.0

- **适配 DSH 0.4.0-rc.2。** DSH 0.4 会拒绝 `engines.dsh: ^0.3.0-rc.2` 的 0.2.2：升级后插件被跳过，`/voice-tutor/*` 全部 404。本版把 `engines.dsh` 改为 `^0.4.0-rc.2`（DSH 0.3.x 请留在 0.2.2；0.2.x 请用 0.1.5）。
- **对照 0.4.0-rc.2 升级指南逐项核对**：本插件用到的 `webServer.register({ auth: 'required' })` + handler `peer`、`ctx.get('speechToText')` 的 `resolve/transcribe`、`ctx.get('textToSpeech')` 的 `snapshot/resolve/synthesize` 与 `SpeechSynthesisError.code`、`llm.stream`（provider `deepseek-account` / 模型 `deepseek-flash`）、`session/event`（`user/message` / `assistant/message` / `turn/end`）、客户端 `settings.section` / `plugins.bundle.config` / `conversation.input.left` 槽位在 0.4 均保持兼容，无需改业务代码。
- 0.4 的破坏性变更（`timer` 服务键改为 `std:timer`、`ctx.on` 不再接受布尔 `prepend`、`connection:authentication` 冒号键、workspace/session-search/forge/PTC 等）都不在本插件的使用范围内；DeepSeek TTS 仍为 `stella` / `tide` 音色，`maxCharacters` 仍按 5000 计费上限折算。
- README / 安装说明 / 详细说明同步为 0.4.0-rc.2 要求；本机 profile 重新安装 0.3.0 后验证 apply 与路由准入（未认证 401）。
### 0.2.2

- **长任务语音陪同（为电脑操作类工具准备，如 SkyDive 的 `cua_flow`）。** 以前语音输入后 60 秒内没出最终回复就不再朗读，客户端等回复超过 45 秒还会按空闲退出语音模式——跑几十秒到几分钟的批量/流式电脑操作基本都会被掐断。现在：
  - 宿主按「语音轮次」跟踪：从一句语音输入开始，到该会话 `turn/end`（或用户改打字、退出语音）为止；`step/*`、`tool/call`、`tool/result` 等任何事件都会给轮次续期（单轮硬上限 20 分钟）。同一轮里助手的中途说明与最终回复都会朗读；轮次结束后恢复「只念语音触发的回复」。
  - `/voice-tutor/arm` 心跳的响应新增 `waiting`：语音轮次进行中、正在合成或还有待取音频时为 `true`，客户端据此在等回复期间不触发 20 秒空闲退出（客户端另有 20 分钟硬上限兜底）。
- **发送前确认档：设置里新增「发送前确认」——2 秒后自动发送（默认）/ 5 秒后自动发送 / 手动（必须按回车才发送）。** 选「手动」后，识别（及纠错）的文字只填进输入框、不再自动提交，由你核对后按回车；服务端把手动确认后的那条消息仍按语音来源处理（确认窗口 2 分钟），回复照常朗读。做删除、发送、金额、文件操作等电脑指令时更稳妥。
- 服务端只在收到与该语音草稿内容一致的用户消息后才开启语音轮次（原始/纠错后文本，允许少量改字；取消自动发送后自己打的字不会被误当语音）；确认窗口：2 秒档 10 秒、5 秒档 13 秒、手动档 2 分钟。
- README 新增「配合 SkyDive 使用」一节：手动确认档、长任务陪同、`cua_flow` 示例、与 SkyDive 语音面板/原生喇叭按钮共存的注意事项。

### 0.2.1

- **更深入地接入 DSH 自带朗读（`textToSpeech`）。** DSH 0.3 的「朗读」bundle（每条助手回复下方的喇叭按钮）与本插件共用同一个 `textToSpeech` 注册表（DeepSeek TTS：`stella` / `tide` 两个音色、24 kHz 16 位单声道 PCM、按提交字符计费，音色在 DSH 的朗读设置里选）。本插件在 Edge TTS 不可用时直接调用这个服务，现在：
  - 按 `SpeechSynthesisError.code` 分级熔断——`sign-in-required` / `api-key-invalid` / `quota-exceeded` 冷却 5 分钟，`rate-limited` 冷却 60 秒，其余错误（含超时、服务异常、空音频等）跨回复累计连续 3 次失败就冷却 5 分钟（中途 Edge 成功不清零；登录态或 provider 变化会清零熔断）；`text-rejected` 不熔断也不重试。送 DSH TTS 前先清掉 markdown/代码块/URL 等不该念的内容（外接 TTS 同样），清洗后为空则不请求。避免每条回复都白等一个已知不可用的付费 provider，失败后更快落到本机桥或浏览器朗读。
  - 文本超过当前 provider 的 `maxCharacters` 时直接跳过，不发必被拒的请求。
  - 日志 `synth-ok` 增加 `engine=`（`edge` / `dsh-tts` / `external` / `bridge`）。
- 原生「朗读」按钮与本插件互不冲突：本插件只在语音输入触发的回复上自动朗读；如果两个都开，手动点原生按钮会另计一次 DeepSeek TTS 费用。

### 0.2.0

- **适配 DSH 0.3.0-rc.2。** DSH 0.3 移除了 `connection.requestRejection`，路由注册改为 `webServer.register(..., auth)` 并接收 peer。本版把 /voice-tutor/* 注册为 `auth: 'required'`，由 WebServer 校验登录与来源后把 owner peer 交给处理函数；旧版 DSH 仍保留 `requestRejection` 兼容分支。0.1.5 在 0.3 上所有路由都会被自己的守卫判成 503，必须升级。
- **设置页迁到新槽位。** DSH 0.3 删除了 `settings.plugins.tab`，本版把设置页注册到 `settings.section`（设置 → 语音对话），并在插件详情页通过 `plugins.bundle.config` 显示同一份设置。
- **新增朗读兜底：DSH `textToSpeech`。** Edge TTS（以及本机 TTS 桥）不可用时，改由 DSH 自己的朗读服务合成（例如 DeepSeek TTS，24 kHz 16 位 PCM，自动补 WAV 头给浏览器播放）；再不可用才回落浏览器 `speechSynthesis`。新增 `wav.mjs` 纯函数与单测。
- **声明兼容范围。** package.json 增加 `engines.dsh: ^0.3.0-rc.2`，DSH 0.2.x 会明确拒绝安装而不是装上后路由全 503。
- 自检脚本新增 DSH 0.3 兼容面检查（auth、peer、settings.section、textToSpeech），CI 增加 wav 单测。
### 0.1.5

- **语言更多，但不更容易误判。** 语言菜单默认从 3 种扩到 6 种（中文 / English / 日本語 / 한국어 / Español / Français），内置音色扩到 18 种语言。识别候选硬性截断为 4 个，顺序是「固定语言 → 界面语言 → 你勾选的语种」；桥只在脚本明显不符时改判（中文被解成拉丁字母、或日语结果没有假名），拉丁语之间不再互相抢。
- **新增「识别语言」设置。** 固定成某一种语言后，桥完全停止语言检测——这是让 `嗯` / `对` / `好的` 这类短句稳定正确的可靠办法。默认仍是「自动」。
- **朗读不再因为 Edge 端点抽风而哑火。** 连续失败会熔断 5 分钟，并回落到浏览器自带的 `speechSynthesis`。
- **Antigravity 复核出的问题一并修掉：** 更新 token 改多槽按需签发（状态轮询不再把它顶掉）、更换接口域名时丢弃旧 API Key 且「清除」标记不再吞掉新 Key、配置改原子写并设 `0600`、没有可用识别服务时明确返回 503、路由补 `Sec-Fetch-Site` / `Content-Type` 校验、长回复不再被空闲逻辑掐断；删除了没用的 `/voice-tutor/open` 路由。
- 仓库内置 CI（语法、单测、打包干跑、tag 与版本号一致）。

### 0.1.4

- **安全：/voice-tutor/* 每个路由都先做准入校验。** 每个请求在任何处理逻辑之前先通过 DSH 的登录与 Host/Origin 准入（早期由插件的 connection.requestRejection 完成，DSH 0.3+ 改由 WebServer 的 `auth: 'required'` 做并传入 owner peer）；拿不到准入时失败关闭（503）。跨站调用与 DNS 重绑定再也碰不到配置、识别、合成和更新任务。
- **API Key 只写不读。** GET /voice-tutor/config 回 keySet 标志而不是 key 原文；留空保存保持原值，
  设置页新增显式的「清除密钥」按钮；外接接口只接受 http(s) 地址。
- **更新确认一次性化。** GET /voice-tutor/whisper-update 下发 90 秒、单次使用的 token，
  POST /voice-tutor/whisper-update/apply 除了 confirm: true 必须带它；光带 confirm 不再能执行
  pip install 并重启桥。
- 上面新增的**安全说明**一节写清了信任模型、明文配置文件与 Edge TTS 的披露。

### 0.1.3

- **新增：本地 Whisper 自动更新检查。** 设置 → 语音对话里新增「自动检查本地 Whisper
  更新」开关（默认开启）、检查间隔（6/12/24/72 小时）、「立即检查」按钮，以及显示当前/最新
  `faster-whisper` 版本和模型本地/远程 revision 的状态区。有更新时麦克风旁边会出现小提示，
  更新需要二次确认，并会安全地重启 ASR 桥。
  新增宿主路由：`GET /voice-tutor/whisper-update`、`POST /voice-tutor/whisper-update/check`、
  `POST /voice-tutor/whisper-update/apply`。
- **完整包含 0.1.1 的全部启动修复**（见下）：客户端注册 id 与包名一致、`dsh.client.inject`
  为空、路径与 ffmpeg 候选跨平台。本版不会回退这些修复。
- 文档改为中英双语（英文 `README.md`、中文 `README.zh-CN.md`，另有中英详细说明与安装说明）。

### 0.1.1

启动修复版。**0.1.0 在任何平台装上都起不来**：整个 Web 前端 boot 失败
（`web boot: 1 entry did not activate`），并常伴随 `duplicate factory registration`。
原因是三处打包/启动问题：

1. **客户端注册 id 与包名不一致**（`client.js`）：0.1.0 用 `@local/dsh-voice-chat` 注册，
   而加载器按包名 `dsh-voice-dialog` 查找，于是报 `loaded without registering`。
   0.1.1 把注册 id 改为 `dsh-voice-dialog`，与包名、`cordis.patch.yml` 三处保持一致。
2. **注入了一个不存在的包**（`package.json` 的 `dsh.client.inject`）：
   `@deepseek-ai/dsh-client-runtime` 在 DSH 0.2.x 里没有对应包，客户端入口 import 直接失败。
   客户端实际只依赖加载器内建的 `react`，0.1.1 改为 `"inject": []`。
3. **Windows 绝对路径写死**（`index.js`）：日志、上次输入、配置文件路径写成
   `C:\Users\<用户名>\.dsh\...`，在 macOS/Linux 上会生成名字带反斜杠的怪文件、设置也写不进
   `~/.dsh`。0.1.1 统一用 `os.homedir()` + `path.join()` 得到 `~/.dsh/...`
   （可用 `DSH_HOME` 或 `VOICE_TUTOR_LOG` / `VOICE_TUTOR_INPUT` / `VOICE_TUTOR_CONFIG` 覆盖）；
   ffmpeg 候选改为按平台给：Windows 用 `%USERPROFILE%\tools\ffmpeg\bin\ffmpeg.exe` 和 PATH，
   macOS/Linux 用 Homebrew / `/usr/local/bin` / `/usr/bin` / PATH，仍可用 `VOICE_TUTOR_FFMPEG`
   指定。

顺带：朗读实现由 `msedge-tts` 改为用 `ws` 直连 Edge TTS（纯 JS 依赖，安装时不触发构建授权），
功能不变。

### 0.1.0

首个公开版本：连续语音对话、自动断句、2 秒确认窗口、外接 API、Edge TTS 朗读与打断。

## 兼容性说明

- 需要 DSH 0.4.0-rc.2 或更高 0.4.x；已在 0.4.0-rc.2（Windows 桌面版）上验证。DSH 0.3.x 请用 0.2.2，DSH 0.2.x 请用 0.1.5。
- 客户端只依赖加载器内建的 `react`，不需要注入任何运行时包（`dsh.client.inject` 为 `[]`）。
- 宿主侧依赖 `ws`（纯 JS，无安装脚本）。
- 识别顺序：外接 ASR（可选）→ 本机 Whisper 桥 → DSH `speechToText`（DSH 0.3+ / 0.4 默认可能是 DeepSeek 云端识别）；朗读顺序：外接 TTS（可选）→ 进程内 Edge TTS → DSH `textToSpeech` → 本机 TTS 桥 → 浏览器 `speechSynthesis`。
- `ffmpeg` 只在收到非 WAV 音频时作为兜底转码，可以不装；可用 `VOICE_TUTOR_FFMPEG` 覆盖。
- 配置与日志都落在 `~/.dsh/`，多平台一致；删除该目录下的 `voice-tutor-config.json`
  即可恢复默认设置。

本地 Whisper 更新检查假定桥的目录结构是 `~/tools/fw/.venv` + `~/tools/asr-bridge/server.py`；
其它结构可用 `VOICE_TUTOR_PY` 和 `VOICE_TUTOR_ASR_SERVER` 指定。

## 许可证

MIT，见 [LICENSE](LICENSE)。

上游：<https://github.com/QiNFPV/dsh-voice-dialog>
