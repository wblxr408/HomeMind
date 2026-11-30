# HomeMind 超级贾维斯路线图

本文件保留 2026-11-30 的设计与历史待办。当前 F01–F14 / R1–R7 实现、实际证据和现场验证差项见 [实施记录](IMPLEMENTATION.md) 与 [功能来源对照](FEATURE_SOURCES.md)；历史未来项不会因模块接入而自动视为完成。

2026-11-30 · 代码基线为 [`main@68f05ab`](https://github.com/wblxr408/HomeMind/commit/68f05abf4110eddc557d7ebbc986880b592ed6f2)。文中勾选框是实施待办。

**第一版做通“说出意图 → 家里实际发生 → HomeMind 能解释 → 纠正后下次做得更好”。** 建议复用 Home Assistant 接设备和传感器，HomeMind 继续负责中文意图、户型理解、家庭成员偏好、任务计划与学习。RSI 先优化家务技能、提示和路由配置，让每轮候选经过离线回放、影子运行和可撤销发布。建议首套真机只接一盏灯、一个传感器和两个房间的空间映射，足以验证找设备、执行回执、事件触发和多轮纠正。

首版界面沿用现有户型图和对话面板，新增三个可操作入口。任务中心显示计划、设备回执、暂停与取消。家庭记忆显示谁教的、什么时候有效，以及更正和撤销入口。进化记录显示建议改了什么、影响哪些房间及恢复上一版。家里的灯、传感器和手动开关继续作为实际状态来源，HomeMind 据此解释并安排下一步。

## 原有待办对账

本次从 Git 历史恢复四份已删除的计划，并对照赛题差距、旧实现审计和两版技术文档的“未来工作”。GitHub 仓库未查到开放的 Issue。 [总体升级计划](https://github.com/wblxr408/HomeMind/blob/93c467089499656e7c1f541727d77ef5b532e5cc/UPGRADE_PLAN.md) · [架构增强计划](https://github.com/wblxr408/HomeMind/blob/93c467089499656e7c1f541727d77ef5b532e5cc/plan.md) · [上下文与隐私](https://github.com/wblxr408/HomeMind/blob/93c467089499656e7c1f541727d77ef5b532e5cc/CONTEXT_PRIVACY_PLAN.md) · [Vosk 语音](https://github.com/wblxr408/HomeMind/blob/93c467089499656e7c1f541727d77ef5b532e5cc/VOSK_ASR_PLAN.md) · [赛题差距快照](https://github.com/wblxr408/HomeMind/blob/66a717222ee05358f7c913e66cfb5f02d1dab982/docs/CONTEST_GAP_ANALYSIS.md) · [旧实现审计](https://github.com/wblxr408/HomeMind/blob/66a717222ee05358f7c913e66cfb5f02d1dab982/docs/IMPLEMENTATION_AUDIT.md) · [主分支技术文档](../main.tex#L964) · [工业分支技术文档](https://github.com/wblxr408/HomeMind/blob/8c27e27be0ab69e8a32639360907a1180cfc4026/main.tex#L951)

| 原有事项 | 当前证据与剩余工作 | 对应待办 |
| --- | --- | --- |
| 端云路由、最小上下文、结构化输出、轻量意图与槽位 | 已有 Router、CloudClient、PrivacyRedactor、BSR/LSR 及命令校验。CLI 和 Web 各有 LLM-first 入口，README 仍主要画旧顺序。需要统一执行入口，验证每条云分支发送的字段、超时降级和模型成本。 | H02、H05、H12、R03 |
| 会话追问、长期偏好、本地 RAG | 已有短期会话、偏好写回、知识库和设备追问测试。Web Agent 使用共享会话存储，待确认草案也由该对象保存。补成员与终端隔离、记忆纠错与撤销、资料来源及有效期。 | H03、H07、R02 |
| Vosk、中文/英文/自动、方言纠错 | 主分支已有本地上传转写、后端语言参数、词表和反馈写回。补前端语言选择、低置信度候选、成员词表、多房间拾音、噪声与方言分组评测。保留原句和规范化文本的受控诊断入口。 | H08、R02 |
| 场景 CRUD、NL→场景、空间建模 | 场景管理、自然语言草案、SVG 户型、设备绑定和房间歧义已有代码及模拟用例。还需设备稳定 ID、真实房间状态、多房间组、设备迁移和部分失败反馈。 | H01、H06、H09 |
| TAP 条件、规则编辑、周期任务、节假日 | 已支持规则 CRUD、定时和环境阈值、星期匹配、固定节日及调度入口。同一轮排序后按目标去重，缺跨轮和跨设备冲突分析、一次性计划、重启恢复、轨迹和启停原因。 | H04、H06 |
| DQN 调度、Double DQN、建议反馈 | 主分支已有 PyTorch Double DQN、定时推荐、反馈和每日增量更新。推荐仍按场景索引解释。补稳定场景 ID、无推荐基线、拒绝/忽略/撤销的区分和多人长期评估。 | R01、R02、R04 |
| MQTT/TLS、Matter、小米、HA、多网关 | 主分支有协议类及配置，HA 的 `connect` 只切本地标志、发现返回空、写状态只更新字典。其他适配器也存在占位，控制器丢弃网关写入结果。TLS 配置与真机闭环分别验收。 | H01、H02、H09 |
| 隐私面板、加密、审计、长期观察 | 主分支已有隐私面板与加密存储代码。直控 HTTP 接口直接调用控制器，Socket.IO 有全局广播，需把身份、权限、日志查询和事件出口收拢，再做长期观测。 | H02、H03、H05 |
| 端侧资源、并发、量化、测试与答辩 | 已有命令评测脚本和 RSS 脚本。当前 README 记 99 项，技术文档记 125 项及 87 条历史模拟评测。工业分支另有本地 GGUF RSS 原始 JSON。需统一口径并补真机、并发和长稳，见“后续验收口径”。 | H05、H12、H15 |
| 工具检索、任务分解、多步骤、自适应路由 | 工业分支已有工具注册、模型管理、事务骨架和语义压缩。还需受控状态机、可检索的工具能力和分任务路由对照实验。 | H06、H07、H12、R03 |
| 多 Agent、MCP/A2A、分布式 | `docs` 分支有协调器、事件总线、MCP 和 A2A 原型。先在本机验证只读诊断、家庭计划和离线评测各有独立职责，再决定外接必要性。 | H14 |
| 工业协议、重模型、跨场景 | 保留旧要求中的 OPC UA FX、Sparkplug B 3.1、NPU/WebGPU、7B–9B 量化、视觉感知与家庭外部署条目。按现有硬件、设备协议和真实家庭任务验证后排序。 | H12、H15、H16 |

关键代码入口为 [协议网关](../core/protocols/smart_home_gateway.py#L185)、[设备控制器](../tools/device_control.py#L34)、[Web 直控](../web/server.py#L3680)、[会话待确认](../core/memory/session_store.py#L123)、[TAP 仲裁](../core/automation/tap_engine.py#L113)、[DQN 策略](../core/dqn/policy.py#L189) 和 [本地语音](../web/server.py#L4266)。

## 自进化怎么做

HomeMind 当前会从偏好、语音纠正和 DQN 反馈调整行为。若要把 RSI 做成独立能力，还需要让系统从失败数据提出下一版技能和配置，用独立评测判断何时启用，并保留过去版本。GEPA 提供反思和候选搜索方法，DGM 提供多代候选档案与基准筛选的研究范式。两种研究的报告成绩来自各自任务，HomeMind 的收益要由家庭任务验证。 [GEPA，ICLR 2026](https://proceedings.iclr.cc/paper_files/paper/2026/hash/0e9e708b6f48e14fd0ac29e167413f76-Abstract-Conference.html) · [Darwin Gödel Machine 论文](https://arxiv.org/abs/2505.22954) · [DGM 作者实现](https://github.com/jennyzzt/dgm)

1. **收集信号。** 用户纠正、接受、拒绝、撤销、超时、设备回执、人工覆盖分别入账。“建议被点了接受”和“灯已变成目标状态”是两个事件。忽略保持缺失反馈。按家庭、成员、设备、反馈来源和授权范围保存，训练导出只包含允许使用的最小字段。
2. **生成候选。** 离线进化器读取失败样本，提出可读的变更，例如改进澄清问题、给客厅灯加别名、调低某类请求的云端阈值、生成可编辑的低风险 TAP 草案。候选包含父版本、适用范围、修改字段、数据窗口、评估器版本和回退版本。工具权限、执行约束、审批规则和正式评测集由可信配置管理。
3. **双轨回放。** 同一个家庭快照和事件序列同时跑现版与候选，比较最终状态、执行顺序、追问、打扰、成本和拒绝边界。按家庭或户型、时间、指令模板切分训练、选择和封存评测，避免同义改写分散进不同集合。固定任务验收，随机模型重复多次。影子运行记录本来会做什么，线上设备仍只接收已启用版本的动作。
4. **发布与回滚。** 先让使用者看见差异、受影响的房间和取消入口；小范围启用低风险配置。在设备效果、手动覆盖、误动作和重复触发超过约定边界时冻结候选，恢复上一版本。新策略发布与实体动作撤销分别实现；已经发生的实体动作要重新检查状态和授权，只补偿允许恢复的动作。
5. **验证能否越用越好。** 至少做两轮独立改进，比较固定版本、仅记忆、记忆加候选进化三组，覆盖家庭作息变化、成员冲突、设备更换、近期纠正及长期遗忘。可以用日常指令演示结果，但正式结论用封存回放和用户可见状态。优化候选选择策略本身只进离线研究，独立评估器保留发布权。 [DomusMind，ICLR 2026 Lifelong Agent Workshop](https://openreview.net/pdf?id=dCBF23RZYJ) · [LongMemEval，ICLR 2025](https://openreview.net/notes/edits/attachment?id=YGNRlp84gt&name=pdf) · [τ-bench，ICLR 2025](https://proceedings.iclr.cc/paper_files/paper/2025/file/1b126cc38b8638e07bef37e7b2bb72bf-Paper-Conference.pdf)

## 复用已有分支

按模块摘取代码与有效测试，先对照 `main` 的 CLI、Web 和数据格式。两个分支都有审计数据库等运行产物，迁移只取代码、配置模板与经过核对的实验记录。

| 来源 | 可复用部分 | 移植时补的行为 |
| --- | --- | --- |
| [`feat-/optiz-industry@8c27e27`](https://github.com/wblxr408/HomeMind/tree/8c27e27be0ab69e8a32639360907a1180cfc4026) | [工具注册](https://github.com/wblxr408/HomeMind/blob/8c27e27be0ab69e8a32639360907a1180cfc4026/core/tools/registry.py)、[策略引擎](https://github.com/wblxr408/HomeMind/blob/8c27e27be0ab69e8a32639360907a1180cfc4026/core/governance/policy_engine.py)、审计日志、自治管理、模型清单、分层记忆、[本地模型回退测试](https://github.com/wblxr408/HomeMind/blob/8c27e27be0ab69e8a32639360907a1180cfc4026/tests/test_llama_runtime_fallback.py)、E2E 场景运行器 | 把策略接入每条执行路径。自治级别绑定人、设备、动作和版本。事务代码可供模拟器恢复内存快照，实体设备用读回成功、失败与部分完成来处理。断连队列按有效期、状态版本和幂等键重审后再发。 |
| [`docs@1c2f7d8`](https://github.com/wblxr408/HomeMind/tree/1c2f7d8bce216c38e3e420d30bc26bde3eb91c86) | [上下文压缩](https://github.com/wblxr408/HomeMind/tree/1c2f7d8bce216c38e3e420d30bc26bde3eb91c86/core/context)、[观测模块](https://github.com/wblxr408/HomeMind/tree/1c2f7d8bce216c38e3e420d30bc26bde3eb91c86/core/observability)、[协调器/事件总线](https://github.com/wblxr408/HomeMind/tree/1c2f7d8bce216c38e3e420d30bc26bde3eb91c86/core/agent)、[MCP 原型](https://github.com/wblxr408/HomeMind/tree/1c2f7d8bce216c38e3e420d30bc26bde3eb91c86/core/mcp) | 先用结构化上下文和成本分段观测，再做跨阶段压缩。保留进程内事件分发作为候选，计划与实际设备事件需要持久化恢复。复核工具上架契约、凭据隔离和事件接收范围。 |
| [`chore/cleanup-docs-progress-20260423@66a7172`](https://github.com/wblxr408/HomeMind/tree/66a717222ee05358f7c913e66cfb5f02d1dab982/docs) 与 [`optim-and-web@a0dadff`](https://github.com/wblxr408/HomeMind/tree/a0dadff6c28c42ba3cdb2946020a761bf1a28c41) | 历史计划、审计、Web 流式交互和赛题约束 | Web 以当前 Socket.IO 入口为基准；旧 SSE 方案供对照。主分支当前已涵盖 `optim-and-web` 的历史。 |

## 实施待办

首个交付按 H01 → H02/H03 → H04/H05 → H06/H07 → R01–R04 推进。语音输入已能复用 Vosk，双向语音、房间感知和家庭协调可接着补；能源和视觉等按实际硬件推进。各项验收均为实施后的目标。

### P0 真机、权限和回放

- [ ] **H01 真机适配及数字户型。** 在 [网关](../core/protocols/smart_home_gateway.py) 实现 Home Assistant 认证、能力发现、实体状态订阅、动作调用、读回与重连补齐，关联户型房间、稳定设备标识、HA 实体 ID、能力、数据时间和状态来源。用专用服务身份和 HomeMind 的实体清单限定读写范围，逐项核对具体 HA 版本的 API 权限。验收用一盏真实灯和一个传感器，覆盖跨房间同名、墙壁开关反向同步、设备离线、连接恢复和设备改名。依赖现场网关及设备清单。 [HA Core](https://github.com/home-assistant/core) · [WebSocket 实体订阅](https://contributors.home-assistant.io/core/internals/websocket-api/#subscribe-to-entities)
- [ ] **H02 统一执行和真机回执。** 让 CLI、Web 直控／对话、TAP、场景和接受推荐共同经过身份、能力、策略校验和执行记录。区分设备状态已读回、请求已接收、状态未知、失败和部分完成。已过期的命令终止，目标状态或授权改变时重新判断。超时后先读回，只对设备允许的绝对状态设定重试。验收重复请求共用一份执行记录，结果未知的非幂等动作不自动重发，面板能看出哪些实体确实改变。复用工业分支的注册表、模拟事务与队列数据模型。 [HA 动作回执](https://contributors.home-assistant.io/core/internals/websocket-api/#call-an-action) · [IoTGuard，NDSS 2019](https://www.ndss-symposium.org/ndss-paper/iotguard-dynamic-enforcement-of-security-and-safety-policy-in-commodity-iot/)
- [ ] **H03 多人、共享设备与隐私。** 由服务端会话承载家庭、成员、房间和来宾角色。确认绑定具体设备、动作、授权成员、期限和版本，执行时复核。共享空间可设住户约定及手动覆盖，个人卧室和私有记忆按成员范围检索。事件连接按身份订阅并在撤权后停止派发。声纹可帮选词表，门锁、安防设置及私密数据共享留在独立的账户授权流程。验收两人并发追问与确认时互不消费对方状态，撤权后无新的设备效果或私人事件。 [OPA 策略引擎](https://github.com/open-policy-agent/opa) · [A2ABreak 基线应用](#多-agent-与发布边界)
- [ ] **H04 可解释 TAP 与计划草案。** 复用规则存储与编辑草案。统一类型化的触发、条件和动作，扩展状态变化、持续时间、滞回、时区、跨午夜、一次性与公共节假日来源记录。保存前分析同设备互斥和跨设备触发环，执行时给出“哪条规则命中、被谁抑制、哪个条件未满足”，支持模拟预览与一键暂停。验收温度阈值反复抖动、两规则互斥、跨日、重启恢复以及人工改动优先。 [IoTGuard](https://www.ndss-symposium.org/ndss-paper/iotguard-dynamic-enforcement-of-security-and-safety-policy-in-commodity-iot/) · [FSE 2020 智能家居规则冲突研究](https://2020.esec-fse.org/details/fse-2020-papers/16/Understanding-and-Automatically-Detecting-Conflicting-Interactions-between-Smart-Home) · [HA 规则轨迹](https://www.home-assistant.io/docs/automation/troubleshooting/) · [Z3](https://github.com/Z3Prover/z3)
- [ ] **H05 服务观测与可重放仿真。** 复用模拟器和指令评测脚本，新增输入事件、受限虚拟时间、设备回执、授权与预期最终状态。记录命令来源、计划版本、命中规则、拒绝原因、确认结果、设备状态、云端调用与成本的关联 ID。页面出示可核对的决策依据，音频与原始私密文本按用途和保留期管理。验收双客户端同时发命令、网关断连重连、事件漏报与乱序、未授权查询审计日志。用同一接口分开记录模拟、实际本地模型和真机。 [Inspect AI](https://github.com/UKGovernmentBEIS/inspect_ai) · [OpenTelemetry Python](https://github.com/open-telemetry/opentelemetry-python) · [SimuHome，ICLR 2026](https://openreview.net/pdf?id=LCS1WsGvha)

### P1 每天会用的贾维斯

- [ ] **H06 多步骤家务和任务中心。** 安排“20 分钟后通风，卧室有人就推迟，开始前告诉我，结束后恢复原状态”一类任务。复用 TAP 原语和现有提议界面，从允许列表选工具，把计划编译为有前置条件、超时、失败分支和受控补偿的步骤。任务可预览、暂停、改期、取消、恢复。验收离线中断时状态可解释，已完成步骤重启后不会重做，条件不满足时按约定跳过或询问。 [SAGE 论文](https://arxiv.org/abs/2311.00772) · [SimuHome](https://openreview.net/pdf?id=LCS1WsGvha) · [τ-bench](https://proceedings.iclr.cc/paper_files/paper/2025/file/1b126cc38b8638e07bef37e7b2bb72bf-Paper-Conference.pdf) · [HA 自动化调试](https://www.home-assistant.io/docs/automation/troubleshooting/)
- [ ] **H07 家庭知识与可编辑记忆。** 复用 SessionStore、PreferenceStore、KnowledgeBase 和分支中的分层存储思路。区分设备手册、当前设备读数、规则、历史故障、成员偏好。记录来源、成员范围、适用条件、置信度和有效期，支持查看、更正、忘记和撤销；实时状态用于回答当下，旧资料给出处。先用现有存储实现权限与失效语义，再按长期检索结果判断是否引入 Mem0。验收“上次设多少”“后来改了多少”“客人现在能看到什么”以及资料矛盾。 [LongMemEval 实现与数据](https://github.com/xiaowu0162/LongMemEval) · [PersonalHomeBench 预印本](https://arxiv.org/abs/2604.16813) · [Mem0](https://github.com/mem0ai/mem0)
- [ ] **H08 双向语音与分房间卫星。** 保留 Vosk 基线，补按键说话、语音活动检测、唤醒、流式转写、播报和打断。通过 Assist/Wyoming 接房间终端，对 `whisper.cpp` 或 `sherpa-onnx` 做中文、普通话口音及中英混说对照，Piper 或 sherpa-onnx TTS 负责本地播报。中文唤醒词单独验证，openWakeWord 的官方预训练模型支持英语。验收卧室/客厅同名设备、电视噪声、回声、断网、两人同时说，按房间记录任务成功率、设备槽位准确率、误唤醒和语音端到端 P95。 [Whisper，ICML 2023](https://proceedings.mlr.press/v202/radford23a.html) · [Wyoming](https://www.home-assistant.io/integrations/wyoming/) · [whisper.cpp](https://github.com/ggml-org/whisper.cpp) · [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) · [Piper](https://github.com/OHF-Voice/piper1-gpl) · [openWakeWord](https://github.com/dscripka/openWakeWord)
- [ ] **H09 多房间情境、舒适与告警。** 从门磁、房间存在、温湿度、光照和 CO₂ 组出房间状态，保留未知与过期值。先做夜灯、空气质量与采暖提醒、漏水通知和门窗未关提醒；异常只带时间、地点、来源和处理建议。联调 ESPHome、Matter、Zigbee 和实际拥有的小米设备，记录哪些集成依赖云服务。验收人离开、宠物误触、两组传感器冲突、家里断网，以及紧急提醒交给独立设备时的通知表现。 [CASAS: A Smart Home in a Box](https://pmc.ncbi.nlm.nih.gov/articles/PMC3886862/) · [ESPHome](https://github.com/esphome/esphome) · [HA Matter](https://www.home-assistant.io/integrations/matter/) · [Zigbee2MQTT](https://github.com/Koenkk/zigbee2mqtt) · [小米官方 HA 集成](https://github.com/XiaoMi/ha_xiaomi_home)
- [ ] **H10 家庭协调。** 加入共享日历、家庭待办、计时器、到家提醒、家庭公告和手机通知。为每件任务标明个人或家庭范围、接收人、提醒时间和送达状态。先完成一个日历读入和一次定时提醒，之后加访客模式及通知静默。验收两人不同日历、重复事件、撤销、离线重试以及手动取消后无继续提醒。 [HA CalDAV](https://www.home-assistant.io/integrations/caldav/) · [HA To-do](https://www.home-assistant.io/integrations/todo/) · [HA Notify](https://www.home-assistant.io/integrations/notify/)
- [ ] **H11 房间接力、娱乐与家务设备。** 接入多房间媒体和扫地机，支持“把音乐接到书房”“今天有人在开会，先跳过书房”，用可见设备状态和房间占用解释安排。验收多房间播放、音量上限、房间不支持、扫地机离线、任务暂停与恢复。 [Music Assistant](https://github.com/music-assistant/server) · [HA Roborock](https://www.home-assistant.io/integrations/roborock/)
- [ ] **H12 本地模型和云端路由。** 复用现有 llama.cpp 接口及工业分支的 CPU/GPU 回退。先跑规则与小型 GGUF，再用同一家庭任务比较较大本地模型和现有 OpenAI 兼容云后端。预算独立记录冷启动、常驻 RSS、P95/P99、并发、功耗和 token。明确命令仍适用规则快路径；长链路允许更强模型草拟，设备动作依旧经过 H02。仅在硬件和质量证据支持时继续 7B–9B、WebGPU/NPU 或额外模型供应商。 [llama.cpp](https://github.com/ggml-org/llama.cpp) · [HA LLM 工具接口](https://contributors.home-assistant.io/core/internals/llm-api/) · [Home LLM 对照](https://github.com/acon96/home-llm)

### P1 自进化工程

- [ ] **R01 反馈与评测数据。** 在 H02/H03/H05 的事件上补候选集合、推荐曝光、接受/拒绝/忽略/撤销、真实结果、版本和数据授权。把原命令集保留为回归，另建多人和长周期任务，按家庭、时间及任务模板切分。验收删除某成员材料后，导出和回放索引也跳过相关数据。 [Inspect AI 自定义评分](https://inspect.aisi.org.uk/) · [τ-bench 实现](https://github.com/sierra-research/tau-bench)
- [ ] **R02 习惯、纠错与漂移。** 允许成员在自己的范围明确保存或撤销偏好。重复纠正可以提出规则草案，做作息迁移、家庭新成员和设备替换回放；拒绝或手动撤销时降低相关建议频率。对照固定规则、频次+时段偏好与现有 DQN。有足够低风险推荐反馈时再加上下文老虎机，显式记录展示概率与样本覆盖；旧日志没有可靠概率时，评价范围限于已观测行为。 [DomusMind](https://openreview.net/pdf?id=dCBF23RZYJ) · [上下文老虎机论文](https://arxiv.org/abs/1003.0146) · [离线回放估计](https://arxiv.org/abs/1003.5956) · [Vowpal Wabbit](https://github.com/VowpalWabbit/vowpal_wabbit)
- [ ] **R03 优化提示、路由和技能草案。** 给 GEPA 一个窄入口，先优化“房间不明确时怎么追问”或“怎样把条件编译成 TAP 草案”；已有规则和固定 prompt 为基线，冻结执行接口和独立评测。候选以家庭、技能和版本成组保存。验收第一次候选能在封存集提高目标指标，并保住明确控制、拒绝、成本及隐私边界；未达门槛保留现版。 [GEPA](https://proceedings.iclr.cc/paper_files/paper/2026/hash/0e9e708b6f48e14fd0ac29e167413f76-Abstract-Conference.html) · [DSPy/GEPA](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/api/optimizers/GEPA/overview.md)
- [ ] **R04 发布、撤销与第二轮。** 为家主提供差异、收益和风险分组、适用房间、关闭和回滚；先影子观察，再小范围验证。分别比较手工规则、固定推荐、只记忆和进化版本。用两轮新增反馈检验是否持续改进，保留失败分支方便分析。后续如研究自改代码，借鉴 DGM/SICA 的隔离评估与候选档案，产出是离线候选补丁，由独立流程复核后进入常规开发。 [DGM 作者实现](https://github.com/jennyzzt/dgm) · [SICA 论文](https://arxiv.org/abs/2504.15228) · [SICA 研究实现](https://github.com/Rekhii/Self-Improving-Coding-SICA)

### P2 扩展

- [ ] **H13 能源和舒适。** 家庭能耗先做分项解释、离峰建议和异常待机，再做含电价、光伏或电池的设备排期。让用户明确完成期限、舒适区间和可延后的设备。先展示预计费用和排程差异，再按授权执行。按相同负载、气候和电价比较耗电、费用、超出舒适范围的时长和任务完成率。 [CityLearn v2](https://doi.org/10.1080/19401493.2024.2418813) · [CityLearn 实现](https://github.com/citylearn-project/CityLearn) · [HA Energy](https://www.home-assistant.io/docs/energy/) · [EMHASS](https://github.com/davidusb-geek/emhass)
- [ ] **H14 本地专家协作与外部技能。** 家庭计划器生成草案，诊断专家只读，进化器离线，设备执行器由确定性代码掌管；先比较单体编排和本地分工的成功率、延迟、复杂性。只有实际需要跨家庭网关或外部服务时，再按安全表启用 MCP/A2A 接口。验收取消、预算、审批、断连和事件隔离；外部接入须给出协议版本和信任边界。 [HA LLM 工具模型](https://contributors.home-assistant.io/core/internals/llm-api/) · [A2A 规范](https://a2a-protocol.org/latest/specification/) · [A2ABreak 论文](https://arxiv.org/html/2609.10871v1)
- [ ] **H15 部署、可维护性和旧赛题交付。** 完成配对向导、断网运行、健康状态与修复引导、备份恢复和升级迁移演练。同步 README、架构图、论文和答辩中的架构流程、实验口径、Python 版本、DQN 维度和加密描述。历史工业协议单列为扩展：只有出现具体设备及点位需求时推进 OPC UA FX/Sparkplug B，同时补交真实协议证据。验收重装后可恢复家庭与自动化，用户可在面板查到真机回执和版本，文档数字均可追溯到对应记录。 [HA Core](https://github.com/home-assistant/core) · [HomeMind 历史工业规划](https://github.com/wblxr408/HomeMind/blob/8c27e27be0ab69e8a32639360907a1180cfc4026/main.tex#L951)
- [ ] **H16 可选视觉。** 先接本地摄像头的结构化事件，例如门口出现包裹或有人进入指定区域，配合房间传感器回答“门口发生了什么”。画面访问、区域、留存时长和静默开关按家庭成员约定设置。验收通知重复合并、夜间误报、摄像头离线和撤权后访问失效。 [Frigate](https://github.com/blakeblackshear/frigate)
- [ ] **H17 家庭照护和无障碍。** 为家庭成员提供大字卡片、字幕、安静时段、音量偏好、按键呼叫和提醒后确认。用单独权限处理照护提醒与联系人，独立的报警和紧急呼叫设备继续负责安全链路。验收常规提醒、未回应后的约定通知、离线降级以及文本与语音等价操作。 [HA Notify](https://www.home-assistant.io/integrations/notify/) · [CASAS 论文](https://pmc.ncbi.nlm.nih.gov/articles/PMC3886862/)

## 选型与论文复用范围

| 能力 | 本轮取舍 | 依据和复评条件 |
| --- | --- | --- |
| 硬件接入 | **Home Assistant 作为设备层，保留 Python HomeMind。** 第一批复用 WebSocket API 与现有项目户型，Zigbee/Matter/ESPHome 由网关接管。 | 成本是多维护一个本地服务、配对和凭据。直连 MQTT 只有在 HA 集成缺少设备数据或满足不了已测延迟时再做。HomeKit 要区分设备接入与把 HA 实体暴露给 Apple 家庭。 [HA Core](https://github.com/home-assistant/core) · [HA WebSocket](https://contributors.home-assistant.io/core/internals/websocket-api/) · [HomeKit Device](https://www.home-assistant.io/integrations/homekit_controller/) · [HomeKit Bridge](https://www.home-assistant.io/integrations/homekit/) |
| 自动化与策略 | **先移植现有 Python 策略与 TAP，规则分析按实际规模增补。** HA 自动化轨迹供 UI 和诊断参考。 | 单网关时减少一套运维。复杂规则可用 Z3 给出相撞条件，需要多个服务共用政策时评估 OPA。IoTGuard 是动态安全参考，不能据此推导 HomeMind 已实现同等覆盖。 [IoTGuard](https://www.ndss-symposium.org/ndss-paper/iotguard-dynamic-enforcement-of-security-and-safety-policy-in-commodity-iot/) · [Z3](https://github.com/Z3Prover/z3) · [OPA](https://www.openpolicyagent.org/docs) |
| 评测与进化 | **现有评测脚本 → Inspect AI 扩充分组、状态评分与运行记录 → GEPA 离线优化。** | DSPy/GEPA 适合受约束的文本部件，运行时继续调用现有组件；成本是需要固定评估接口和反复回放。DGM/SICA 用于实验方法和版本历史。等封存集和影子结果齐全再决定扩大候选空间。 [DSPy 论文](https://arxiv.org/abs/2310.03714) · [GEPA 作者实现](https://github.com/gepa-ai/gepa) · [Inspect AI](https://inspect.aisi.org.uk/) |
| 家庭模拟 | **在现有模拟器上实现虚拟时间、可观察状态和故障序列。** | SimuHome 给出时间、可行性和多步任务设计，仓库声明 CC BY-NC-ND 4.0，用于研究参考与独立评测，移植代码或改编数据前单独核对权利。HomeBench 与 SMH-Bench 分别补无效指令、多设备和分级户型的题型参考。 [SimuHome 许可](https://github.com/holi-lab/SimuHome#license) · [HomeBench 论文](https://arxiv.org/abs/2505.19628) · [SMH-Bench 预印本](https://arxiv.org/abs/2606.01912) |
| 语言与记忆 | **保留现有语言归一化和三层存储；先补身份和权限，再对照 Vosk/Whisper/sherpa-onnx 及按时间检索。** | 目标终端的内存、功耗、中文实际房间语音及模型许可决定选择。Piper 当前仓库是 GPL，语音模型按各卡许可核对；以独立语音服务接入，随系统分发时再核对义务。 [Wyoming](https://www.home-assistant.io/integrations/wyoming/) · [Piper](https://github.com/OHF-Voice/piper1-gpl) · [LongMemEval](https://github.com/xiaowu0162/LongMemEval) |

表中的 HA、ESPHome、Zigbee2MQTT、Inspect AI、DSPy 和 OpenTelemetry 均有公开代码与维护文档，可用作工程依赖候选。SimuHome、DomusMind、DGM、SICA 和其他 benchmark 是研究或评测参考。实际集成前固定上游版本，记录设备型号、接入方式和目标主机环境；本次未安装这些组件，也未验证它们在 HomeMind 中的兼容性。

## 多 Agent 与发布边界

采用本地 **A2ABreak 安全基线 v1.0**。首版范围是同一家庭网关内进程编排、成员登录、Socket.IO 和独立离线评测。下表对应各方案的“工程解决方案、验收办法”章节。“适用”表示要在实施时验证。 [知识库索引](memory://main/engineering/security/a2abreak/a2-abreak-多-agent-安全基线与-11-项方案索引) · [A2ABreak 原论文](https://arxiv.org/html/2609.10871v1)

| 基线条目 v1.0 | 适用情形、控制点及验收 |
| --- | --- |
| [A2AB-01 技能声明验证与委派准入](memory://main/engineering/security/a2abreak/solutions/a2-ab-01-技能声明验证与委派准入) | 适用 H14/R03。编排器固定技能、运行版本、允许数据和回传 schema，评测器独立验证候选。未注册能力无法获得任务或进入发布候选。 |
| [A2AB-02 Agent Card可信密钥与身份绑定](memory://main/engineering/security/a2abreak/solutions/a2-ab-02-agent-card-可信密钥与身份绑定) | 本机首版从本地注册表取受信进程身份，未接收外部 Agent Card。启用外部发现时绑定提供者、连接端点、公钥和撤销记录后再接受 Card。 |
| [A2AB-03 上下文归属与跨租户隔离](memory://main/engineering/security/a2abreak/solutions/a2-ab-03-上下文归属与跨租户隔离) | 适用 H03/H07/R01。所有会话、草案、记忆及评测导出按户与主体授权。混合两名成员并检查检索、确认和历史访问无串用。 |
| [A2AB-04 长连接撤权与事件出口鉴权](memory://main/engineering/security/a2abreak/solutions/a2-ab-04-长连接撤权与事件出口鉴权) | 适用 Socket.IO 成员流。连接和每个事件出口均按归属、订阅和权限复核，撤权立即停止推送。验收撤权前后的两条成员连接。 |
| [A2AB-05 产物分块校验与断流恢复](memory://main/engineering/security/a2abreak/solutions/a2-ab-05-产物分块校验与断流恢复) | 首版候选与报告在本地事务中按完整版本提交，Socket.IO 只播状态，未跨节点分块交付产物。以后引入流式远端产物时再落地分块序号、最终完整性及恢复约定。 |
| [A2AB-06 并发状态版本与审批绑定](memory://main/engineering/security/a2abreak/solutions/a2-ab-06-并发状态版本与审批绑定) | 适用 H02/H03/H06。事务存储把确认与发起人、具体动作和版本绑定，执行前原子认领及检查有效期。验收旧确认、重复事件与并发设备目标只有允许的效果。 |
| [A2AB-07 Webhook归属验证与受控出站](memory://main/engineering/security/a2abreak/solutions/a2-ab-07-webhook-归属验证与受控出站) | 首版没有用户指定回调或 Agent 自定义出站，通知和日历使用家主配置的集成。若后来开放回调，以专用组件进行归属验证、出站约束和值得重试的投递。 |
| [A2AB-08 结构化授权请求与权限不放大](memory://main/engineering/security/a2abreak/solutions/a2-ab-08-结构化授权请求与权限不放大) | 适用 H02/H03。执行器取成员、技能与设备能力的权限交集。提示、记忆和候选均不能修改执行范围。验收来宾与只读专家提出越权动作时无设备状态变化。 |
| [A2AB-09 多跳主体溯源与凭据防转用](memory://main/engineering/security/a2abreak/solutions/a2-ab-09-多跳主体溯源与凭据防转用) | 本机首版记录原始成员和发出请求的本地模块。模块不转递设备凭据，也没有跨服务换证链。外部多跳引入后使用范围受限的逐跳凭据和主体溯源。 |
| [A2AB-10 委派环路检测与全链预算](memory://main/engineering/security/a2abreak/solutions/a2-ab-10-委派环路检测与全链预算) | 适用 H06/H14/R03。计划和评测由可信调度器限制递归、步骤、时长、成本，拒绝循环依赖。取消或耗尽预算后不再派发新步骤。 |
| [A2AB-11 中断任务租约与有界资源回收](memory://main/engineering/security/a2abreak/solutions/a2-ab-11-中断任务租约与有界资源回收) | 适用 H06/R04。调度器记录截止时间、认领租约、取消和恢复原因。验收停进程或恢复后没有悬挂副作用和失主任务。 |

已查阅本地索引和首版适用方案。外部接口启用前按实际协议版本复核剩余方案的适用性，控制点由可信组件执行。 [A2A 规范](https://a2a-protocol.org/latest/specification/)

## 后续验收口径

| 项目 | 这轮查到的基线 | 实施完如何验收 |
| --- | --- | --- |
| 基础能力 | 仓库已有多轮追问、偏好和隐私持久化、温度与时间规则触发的行为用例。 | 覆盖 CLI、HTTP、Socket.IO、自动化和推荐接受等正常入口，新增检查以真实状态、明确拒绝或业务效果计。 |
| 指令评测 | 主分支技术文档记录历史 87 条指令、100% 响应字段匹配及 Flask test client 环境 P95 10.643 ms。 | 先保有字段回归，再判断计划、最终状态、澄清、拒绝、重复运行一致性与低风险候选的改变。真机测量另列网络和设备回执。 |
| 资源 | 主分支文档记录 Web RSS 峰值 1240.40 MB，未纳入本地大模型。工业分支另有 2026-05-03 的原始记录，llama_cpp 场景 1689.77 MB，full_local 场景 2206.04 MB。两组来自不同条件。 | 以实际设备或 4 GB 目标设备测整套进程或容器 RSS、冷启、热态 P95/P99、并发、功耗、掉线、磁盘与长时间运行；分别标注是否包含 HA、ASR 和本地模型。 |
| RSI | 现有主分支有 DQN 更新和偏好反馈。 | 预先冻结评分，按封存集分组报告新旧差值、样本数和多轮方差；要求越权或高风险误执行在回放集中为零、关键合法场景无退化、推荐质量或澄清成本改善，随后演示一次候选启用及回滚。指标阈值按拿到的设备和基线确定。 |

来源包括 [多轮追问测试](../tests/test_followup_context.py)、[上下文隐私测试](../tests/test_context_privacy.py)、[TAP 测试](../tests/test_tap_engine.py)、[评测脚本](../tools/evaluate_command_dataset.py)、[主分支试验口径](../main.tex#L827) 和 [工业分支 RSS 数据](https://github.com/wblxr408/HomeMind/blob/8c27e27be0ab69e8a32639360907a1180cfc4026/data/memory_profile_llama_2026-05-03.json)。

贯穿演示建议用三幕。第一幕说“把书房灯调暗一点”，Web 户型显示真实回执。第二幕说“这个亮度以后只在我晚间办公时用”，确认偏好的适用人、房间和时段，再切换成员看结果。第三幕改变晚间作息，HomeMind 用回放说明新草案比旧版少打扰几次，然后演示停用和回滚。正式指标由独立任务集和真机记录提供。
