# HomeMind

HomeMind 把家庭设备控制、个人记忆、端侧感知和持续学习放在同一个可观察的执行流程中。Web 与 CLI 使用同一套身份、任务、设备回执和 SQLite 存储。默认使用明确标注的模拟家庭；真实设备通过 Home Assistant REST 接入，只有读回状态与目标一致才报告完成。

**[功能、论文和仓库对照](docs/FEATURE_SOURCES.md)** · [实现与验收记录](docs/IMPLEMENTATION.md) · [决策与感知](docs/INTELLIGENCE_SOURCES.md) · [RSI 实验](docs/EVOLUTION_SOURCES.md) · [家庭算法](docs/HOUSEHOLD_SOURCES.md)

## 运行

在 PowerShell 中使用 Python 3.11 和 uv：

```powershell
cd D:/HomeMind
uv venv --python 3.11 .venv
uv pip install --python .venv/Scripts/python.exe -r requirements-core.txt
.venv/Scripts/python.exe main.py
```

浏览器打开 <http://127.0.0.1:5000>。`python run_web.py` 仍指向同一入口。终端模式使用 `python main.py --cli`，可以输入「打开书桌灯，亮度70%」「关闭它」或 `/devices`。

已有 `.venv` 可直接运行。也可以用 `python -m venv .venv` 和该环境的 `python -m pip install -r requirements-core.txt` 安装。模拟与真实模式分别使用 `data/runtime/simulated.sqlite3`、`data/runtime/real.sqlite3`，支持 `--store` 指定独立数据库。数据库会绑定运行模式及真实网关身份，防止模拟任务被直接交给物理设备。

真实家庭需要将 `.env.example` 复制为 `.env`，配置 `HOME_ASSISTANT_URL` 与 `HOME_ASSISTANT_TOKEN`，再执行：

```powershell
.venv/Scripts/python.exe main.py --mode real
```

网关未配置或不可达时，接口会报告未完成。请在 Home Assistant 中维护真实实体及协议集成；HomeMind 使用稳定的实体 ID，支持灯、开关、空调、风扇、窗帘和媒体设备的受约束状态操作。房间与户型位置可在界面保存，图像中的设备坐标在感知页单独绑定。

本机回环访问使用本机管理员身份。绑定其他地址时（例如 `--host 0.0.0.0`），需要成员令牌；首次创建管理员时仅在终端显示令牌。管理员可在成员接口创建限定设备的成员或只读身份，并即时撤销。浏览器会话、每次事件查询和每个设备步骤都重新检查权限。`HOMEMIND_HOUSEHOLD` 标识真实安装所属家庭，默认 `local`。

从本机模式切换到局域网访问，或需要恢复管理员令牌时，先执行 `python main.py --issue-owner-token`（真实模式加 `--mode real`，自定义存储继续带 `--store`）。该操作轮换管理员令牌，旧令牌随即失效。创建成员和替换共享户型需要拥有全部设备范围的管理员。

## 使用流程

| 入口 | 可操作能力 |
|---|---|
| 家庭与对话 | 设备真实读回、房间地图、精确中文控制、指代追问、执行已教技能、结果证据 |
| 技能与任务 | 从成功设备事件学习、参数化步骤、组合快照、逐步或完整运行、暂停、恢复、取消 |
| 家庭记忆 | 成员私有记忆、来源和历史、生效与失效时间、临时覆盖后恢复、纠正和撤销 |
| 提醒 | 上下文 Bandit、明确反馈、忽略和打断、ACE 经验整理、使用已发布策略或候选程序 |
| 家庭实验室 | 活动融合、多成员约束求解、热过程预演、因果分析、能源排程、外部天气和日历 |
| 决策与感知 | Choice / Bool / Score、本地模型拟合、校准与蒸馏、声音事件、图像物体定位、流式语音与打断 |
| 进化 | 分组数据回放、GEPA 候选、受限代码评测、多代改进器对照、发布、回滚和训练数据导出 |

对话的无模型路径使用明确的设备名称和数值语法，歧义时要求选择设备。它会把解析出的候选交给类型化决策器，再通过独立执行器操作设备。可配置 OpenAI 兼容的本地或远程对话模型处理自由问答和柔性表达，结构化建议仍须通过设备目录、参数与权限校验后执行。在线调用需要当前轮次授权、延迟及成本预算。详见 [对话模型](docs/CHAT_MODEL.md)。词法回退分数不代表经家庭数据校准的概率。

TAP 自动化继续复用原有规则引擎，通过持久任务执行定时、星期、固定节日和传感器阈值规则。规则快照、触发去重、重启恢复、优先级冲突和停用原因见 [自动化说明](docs/AUTOMATION.md)。服务运行期间由有界后台执行器检查，退出服务后停止。

## 离线、在线和端侧模型

核心的设备模拟、记忆、上下文学习、数值求解、候选评测和 GEPA 本地结构化指令搜索不需要云端密钥。真实 HA 可在家庭局域网工作。在线天气、日历和 EMHASS 使用管理员配置的数据源，不接受模型给出的任意地址。

Laya 使用本地检查点；Jev 使用 TypeSafe 的托管接口。Jev 还需要当前请求同时允许网络、公开上下文、云端调用，并满足时间与单次成本预算。上下文只发送允许的数值字段，文本经过脱敏。详见 [环境变量与准确的请求格式](docs/INTELLIGENCE_SOURCES.md)。

按需要安装可选环境：

```powershell
# 本地 ASR / TTS；还需配置模型文件路径。
uv pip install --python .venv/Scripts/python.exe -r requirements-speech.txt
# do-mpc、DoWhy 和 CityLearn 研究后端。
uv pip install --python .venv/Scripts/python.exe -r requirements-household.txt
```

CLAP、Qwen3-VL、Laya 的包、权重、精确来源与运行记录在 [感知说明](docs/INTELLIGENCE_SOURCES.md)。模型和下载源码放在忽略目录 `.upstream/`，Git 分发适配器、依赖版本、来源链接和必要许可证。摄像机视角坐标与户型坐标分开保存；不同视角的定位证据不会直接合并。

`requirements-edge.txt` 提供已运行过的兼容组合；按目标设备选择同版本的 PyTorch CPU 或 CUDA 轮子。已完成本地 Sherpa ASR/TTS 往返、CLAP 录音分类、Laya 离线设备选择，以及 Qwen3-VL 在固定图片上的物体定位，原始输入条件与模型结果见感知说明。

## RSI 的实现边界

反馈先记录为独立曝光和结果，再影响上下文 Bandit 及 ACE 经验。个人记忆可纠正并保留时间历史。决策模型可以从标签训练，或从配置的本地教师蒸馏；激活绑定具体模型版本与用途。

候选搜索使用互不重叠的训练、选择和封存分组。GEPA 调用真实优化库，本地路径优化可解释的结构化提醒指令；模型反思路径通过 Python 提供方接口配置。代码候选只能使用有界表达式指令集，经过独立行为评分后才能成为可发布版本。发布检查父版本和当前修订，回滚恢复此前候选。多代搜索会比较等预算的改进策略，保留每代父子关系和冻结后得出的封存分数。

本次小型合成实验中，GEPA 的封存结果为 1/2 → 2/2；另一组等预算的两代改进器结果为 5/8 → 8/8。这些结果说明实现流程可运行，未测得真实家庭长期收益。改进器不具有修改执行权限、评分器或应用源代码的权限。Docker 评测需要可用的本机容器环境；Agent Lightning 提供真实反馈导出和上游训练入口，需要 Linux、VERL 与 GPU 环境，当前没有已完成的训练收益报告。

## 验证与来源

新功能的行为测试位于 `tests/platform`、`tests/intelligence`、`tests/evolution` 和 `tests/household`。本轮先观察目标行为失败，再实现并检查对应功能；未将文件存在、导入成功或启动成功当作功能验收。

```powershell
uv pip install --python .venv/Scripts/python.exe -r requirements-dev.txt
# 选择对应变更的行为文件；真实可选后端使用各来源说明中的环境。
.venv/Scripts/python.exe -m pytest tests/platform/test_tasks.py tests/platform/test_product_api.py -q
.venv/Scripts/python.exe -m ruff check core/platform core/evolution core/household core/intelligence web/api_v2.py main.py
```

真实库计算、协议测试服务、模型推理和现场设备证据分别记录。没有连接真实 HA、物理摄像头/麦克风、Jev 账户或 GPU 训练集群时，相应能力保留配置入口及明确的未验证状态。历史 99/125 项测试和论文中的响应时间不是本轮结果。

安全控制对照 [A2ABreak 本地基线 v1.0](docs/SECURITY_BOUNDARIES.md)，包含所有 11 项的适用性、执行点和实际证据；研究方案仍需部署环境验证。

旧版 BSR/LSR、DQN、RAG、Vosk 研究代码保留在仓库，原主类位于 `core/legacy_agent.py`，历史说明见 [旧版 README](https://github.com/wblxr408/HomeMind/blob/68f05abf4110eddc557d7ebbc986880b592ed6f2/README.md)。旧全局 Web 会话服务不是本次产品入口；主入口只使用 `/api/v2`。旧研究环境依赖分别保存在 `requirements-legacy*.txt`。新存储按成员隔离，历史无归属文件不会自动分配给某位成员。
