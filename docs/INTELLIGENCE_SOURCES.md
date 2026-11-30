# 决策、感知与语音

HomeMind 的统一入口是 `core.intelligence.IntelligenceService(store)`。领域方法由调用方传入已认证的成员范围。输入语音和图像只在请求处理期间保存在内存，数据库保存结果、时间和事件编号。模型配置由服务端提供。默认决策和声学能量检测使用标准库。安装感知模型后，输出会标明实际提供者。

## 上游与许可

| 功能 | 复用实现 | 源码和权重 |
| --- | --- | --- |
| 本地类型化决策 | Laya 0.5.10 的 `laya.load(local_path,device=...,backend=...)` 和 `agent.predict(state,questions)`。支持 eager 和上游 ONNX 后端。 | [Laya e799f05，Apache-2.0](https://github.com/NandhaKishorM/laya/tree/e799f059b37deb8ea58a9f3232d0047cbb8915a8) · [多语模型 44240c3，Apache-2.0](https://huggingface.co/convaiinnovations/laya/tree/44240c3b14f06c5559c20adeb61eb6aa89fa2007/multilingual) |
| 云端类型化决策 | 以 Bearer 凭据调用 TypeSafe 的 HTTPS `POST /v1/systemone`，使用 Choice、Score 和 Noul 的结构化输入和概率输出。商业托管服务使用账户订阅条款。 | [HTTP 请求与响应](https://docs.typesafe.ai/introduction/quickstart.md) · [模型文档索引](https://docs.typesafe.ai/llms.txt) |
| 语义声音 | LAION 的 CLAP HTSAT unfused 权重通过 Transformers 的 `ClapProcessor` 和 `ClapModel` 同时编码音频及候选标签，按 `logits_per_audio` 对候选排序。SciPy 多相滤波器将输入重采样至 48 kHz。 | [LAION CLAP 1fd4c37，CC0-1.0](https://github.com/LAION-AI/CLAP/tree/1fd4c37df5ffbfcfbad5415c170bc66cf94c9994) · [转换后的权重 8fa0f1c，Apache-2.0](https://huggingface.co/laion/clap-htsat-unfused/tree/8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a) · [Transformers CLAP](https://huggingface.co/docs/transformers/model_doc/clap) |
| 物体定位 | 本地 `Qwen3VLForConditionalGeneration.generate` 或回环地址的 OpenAI 兼容视觉服务器。模型按 0–1000 返回边界框，服务验证后转换到 0–1，记录同一帧内同名物体的全部位置。 | [Qwen3-VL 9658872，Apache-2.0](https://github.com/QwenLM/Qwen3-VL/tree/96588727e44c78b25ba03ea03b8e12f7e64fd0da) · [2B Instruct 权重 8964489，Apache-2.0](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct/tree/89644892e4d85e24eaac8bacfd4f463576704203) · [二维定位示例](https://github.com/QwenLM/Qwen3-VL/blob/96588727e44c78b25ba03ea03b8e12f7e64fd0da/cookbooks/2d_grounding.ipynb) |
| 本地语音 | sherpa-onnx 2.0.3 的 `OnlineRecognizer.from_transducer` 增量解码，`OfflineTts.generate` 回调投递音频和取消正在生成的播报。C++ 运行时使用 ONNX Runtime。 | [sherpa-onnx 073310f，Apache-2.0](https://github.com/k2-fsa/sherpa-onnx/tree/073310f639f5d368678de54bd83275d3247bd367) · [英语 Zipformer 来源](https://huggingface.co/Zengwei/icefall-asr-librispeech-streaming-zipformer-2023-05-17) · [Amy low 模型卡](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/amy/low/MODEL_CARD) |

模型和上游源码保存在本机忽略目录 `.upstream/intelligence/`。Git 只分发 HomeMind 适配代码。Amy 模型卡将数据授权指向原始语音库，后续打包分发声音权重时需单独核对。

## 决策与训练

`decide(scope, request)` 的 `kind` 可取 `choice`、`score`、`bool`。选择题给出字符串选项 `options`，有序评分返回从 0 开始的期望等级，布尔题返回真假。可提供 `purpose`、`instructions`、`descriptions` 和结构化 `state`。输入不足、并列或置信度低于 `policy.threshold` 时返回 `value=null, route=clarify`。每次输出带提供者、模型版本、置信度、备选结果和事件 ID。词法回退只根据标签、描述和输入的词项重合度给出信号，其置信度没有经过家庭数据校准。

`policy.allow_cloud=true`、`network=true`、`privacy=public` 且剩余时间和本次美元预算均满足服务器配置时，低置信度决策才可调用云端。结构化上下文只转发数值或布尔的温度、湿度、小时、人数、电池等已列举字段。家庭历史和自由文本字段留在本地，文本输入、描述和指令经过项目隐私脱敏器。预算针对一次决策，平台实际计费由供应商决定，返回的用量来自其响应。模型默认不从网络取权重。

`fit(scope, request)` 支持三种任务。

| method | 输入 | 生成的版本 |
| --- | --- | --- |
| `supervised`（默认） | `labels, train, validation`，每行为 `{text,label,source_id?}` | 从训练数据拟合的多项朴素贝叶斯权重，以及独立校准数据选出的温度 |
| `distill_local` | `labels, unlabeled, validation`，未标注行为 `{text,source_id?}` | 已配置的本地教师生成高置信标签，再训练可脱离教师运行的学生。记录教师、版本、纳入样本数和阈值 |
| `calibrate_local` | `labels, validation`，可传与在线相同的 `kind, purpose, instructions, descriptions` | 基于真实教师输出拟合温度，仅应用于同一提供者、模型、选项、题目和描述 |

训练与校准集合拒绝重复文本及相交的来源 ID；每组必须覆盖所有标签。原始训练文本不作为单独语料存档，模型中的词项仍属成员私有数据。温度用校准集负对数似然选择，报告值反映该校准集，独立任务的泛化效果需另行测量。最多使用 256 个教师调用样本并设总时限。`activate(scope, version, expected_revision)` 以乐观并发控制替换该成员和用途对应的版本。传当前激活记录版本号和先前模型版本即可回滚，初次激活使用 0。模型判断不直接触发家庭设备操作。

## 配置

本地模型环境需要 Pillow、NumPy、SciPy、PyTorch、支持 Qwen3-VL 的 Transformers、Laya 及 sherpa-onnx。核心决策、拟合、能量检测和 Jev HTTP 客户端可以独立运行。根据目标硬件安装 PyTorch，分别选择所需模型。CLAP、Qwen、Laya 权重应放在各自配置的本地目录。

本机在独立 Python 3.11 环境将完整 `requirements-core.txt` 与 NumPy 2.4.6、SciPy 1.17.1、PyTorch 2.10.0、torchvision 0.25.0、Transformers 5.24.1、Laya 0.5.10、Pillow 12.3.0、sherpa-onnx 2.0.3 一起安装。Laya 与 CLAP 实测用 CPU。Qwen 实测使用相同版本的 PyTorch/torchvision CUDA 12.6 二进制和 RTX 4070 Laptop。

| 环境变量 | 用途 |
| --- | --- |
| `HOMEMIND_LAYA_MODEL`, `HOMEMIND_LAYA_DEVICE`, `HOMEMIND_LAYA_BACKEND` | 本地检查点目录，设备默认为 cpu，后端默认为 eager。ONNX 模式需要采用上游导出方式准备的 ONNX 模型 |
| `HOMEMIND_LAYA_CALIBRATION` | 可选的上游 Laya 校准 JSON；成员任务还可以用 `calibrate_local` 生成专用版本 |
| `TYPESAFE_API_KEY`, `HOMEMIND_JEV_COST_CEILING_USD`, `HOMEMIND_JEV_MODEL` | 服务端密钥、运营方估计的单次成本上界、模型名。前两项同时配置才启用云端适配器 |
| `HOMEMIND_CLAP_MODEL`, `HOMEMIND_CLAP_DEVICE` | CLAP 权重和处理器目录，设备默认为 cpu |
| `HOMEMIND_QWEN_MODEL`, `HOMEMIND_QWEN_DEVICE` | 本地 Qwen 权重目录和 cpu/cuda 设备 |
| `HOMEMIND_QWEN_ENDPOINT`, `HOMEMIND_QWEN_TOKEN` | 可选的回环地址完整 `/v1/chat/completions` URL 与服务凭据，此模式下 `HOMEMIND_QWEN_MODEL` 使用服务器的模型名 |
| `HOMEMIND_SHERPA_CONFIG` | 下列 JSON 的路径，模型路径推荐使用绝对路径 |
| `HOMEMIND_LAYA_REVISION`, `HOMEMIND_CLAP_REVISION`, `HOMEMIND_QWEN_REVISION` | 可传入部署的权重版本或提交 ID，与运行时版本写入推理证据。部署其他权重时更新此值 |

```json
{
  "asr": {"encoder":"/models/encoder.int8.onnx","decoder":"/models/decoder.int8.onnx",
          "joiner":"/models/joiner.int8.onnx","tokens":"/models/asr/tokens.txt","num_threads":2},
  "tts": {"model":"/models/tts/en_US-amy-low.onnx","tokens":"/models/tts/tokens.txt",
          "lexicon":"/models/tts/lexicon-en-us.txt"}
}
```

本机示例使用 [流式英语 ASR 模型](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-en-2023-06-26.tar.bz2)、[Amy low](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-amy-low.tar.bz2) 与 [英语发音词典](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/lexicon-en-us.txt)。sherpa-onnx 2.0.3 配此模型时需要词典。仅提供旧版 espeak-ng-data 参数会导致空音频。服务将此情况报告为推理失败。

## 入口及证据

- `audio_event` 接受归一化单声道 PCM 及候选标签，最长 30 秒。离线能量模式只能区分 `sound` 和 `silence`。CLAP 返回候选间的相对概率。安静时段保存 `defer`，静音保存 `ignore`，低置信度保存 `review`。
- `observe` 接受图像字节、房间和可选的摄像头视角 `view_id`，`last_seen` 返回时间、房间、视角、框和来源事件。重复同名物体保留多个框。`bind_spatial(scope, device_id, room, bbox, expected_revision=0, view_id=...)` 记录该成员在这个摄像头画面中的设备框。`resolve` 在同一房间和视角中判断“靠近杯子的灯”以及左右、上下关系。缺少坐标、视角不同或候选难以区分时请求澄清。默认视角使用房间名的小写形式，多个摄像头要各自提供 ID。
- `voice` 使用 `start/audio/end/say/pull/interrupt/move/state`。输入为 8–48 kHz、base64 编码 PCM16LE 单声道，每块最长两秒。播报返回带采样率的 PCM16LE 分块。客户端应保留 `lease` 并在后续请求提交，丢弃旧租约尚未播放的音频。输入结束后返回最终文字、当前房间和设备名称匹配。当前轮次限定 120 秒音频、180 秒墙钟租约，后台资源可回收。
- `tests/intelligence/test_intelligence.py` 的目标行为使用真实 SQLite 存储。测试用提供者只验证路由、状态和媒体契约。实际模型检查位于 `tests/intelligence/verify_models.py`，使用 `PYTHONPATH` 指向仓库根目录，在配置对应模型后执行 `python tests/intelligence/verify_models.py voice`、`… decision`、`… audio --input speech.wav` 或 `… vision --input coco-39769.png`。
- 本机实测 Sherpa 2.0.3、量化 Zipformer 和 Amy low 的英文语音往返。语音合成返回 16 kHz 的 27,136 帧，增量转写为“TURN ON THE KITCHEN LAMP”，切换房间后得到 kitchen、lamp 两个实体，回传首个 4,096 字节音频块，打断后旧音频不再输出。这里的输入为合成语音，真实房间噪声和物理麦克风尚待测量。
- 使用官方 Zipformer 发布包中的 6.625 秒录音 `test_wavs/0.wav`，CLAP CPU 实测给出人声 0.9822、狗叫 0.0074、降雨 0.0104，安静时段产生 `defer`。同一模型对 1.68 秒 Amy 合成人声给出 0.5518，低于默认阈值 0.6，产生 `review`。这些是两段输入的候选间相对分数。
- 设置 `HF_HUB_OFFLINE=1` 后，Laya 多语检查点在 CPU 上将“The room is dark. Please turn on the light.”判为 lamp。三个候选的概率依次为 0.9883、0.0112、0.0005，提供者置信度为 0.9402。本机此轮冷加载及推理共耗时 20.39 秒，未据此推断热态延迟或中文任务精度。
- Qwen3-VL-2B-Instruct 离线处理 COCO #39769，返回两只猫、两个遥控器及其边界框。两只猫的归一化框分别为 `[0.536,0.058,1.0,0.775]` 和 `[0.018,0.111,0.494,0.987]`；从同一成员的“最近看到”记录取回了房间、视角、事件号和两个实例。图片来自公开样例，实景摄像头位置和遮挡情况待部署后评估。[实际输入图](https://github.com/huggingface/transformers/blob/main/tests/fixtures/tests_samples/COCO/000000039769.png)
- 使用真实 Laya 教师对 6 条照明/温控指令蒸馏，阈值 0.65 下接受 4 条。独立的 2 条校准样本准确率为 1/2，拟合温度 4.0，校准集负对数似然从 0.890 降至 0.661。启用版本并解除教师配置后，学生对两条新指令均返回澄清，最高置信度为 0.655 和 0.604；第二条的最高分候选类别错误。在这组极小数据上完成了实际版本交接，尚未达到自动执行所需的预测质量。
- `tests/intelligence/test_jev_wire.py` 使用回环 HTTP 服务检验 Jev 请求和三种响应类型，保留服务端分数的精度。环境没有 TypeSafe API 密钥，托管 Jev 实测仍待有凭据的运行。

## 服务端控制

本模块应用 A2ABreak 基线 v1.0 的“工程解决方案”和“验收办法”。接口授权由 Web 服务传递可信的成员范围。以下为本项目控制和已验证的部分行为。[基线来源](https://github.com/arlotfi79/A2ABreak/tree/fd997407bcb36bffc1b20e36d49165b12d6f0577)

| 基线方案 | 执行点及验证 |
| --- | --- |
| A2AB-03 上下文归属与跨租户隔离 | 模型、事件、物体位置和会话均按 scope 存取。行为测试区分两个成员的已激活模型与物体记录。 |
| A2AB-06 并发状态版本与审批绑定 | 激活版本和语音状态以 Store revision 比较更新，旧识别器无法向已替换会话提交音频。 |
| A2AB-08 结构化授权请求与权限不放大 | 云端调用由可信应用配置和当前请求的出网许可、网络、隐私及预算共同决定，结构化上下文通过数值白名单。行为测试观察到被禁止的请求没有发给提供者。 |
| A2AB-11 中断任务租约与有界资源回收 | 语音输入与播报均带有限租约，输出队列和并行合成数有上限。已验证到期拒绝、会话替换与播放打断。 |

文中 ONNX 指 sherpa-onnx 自带运行时及 Laya 可选后端；Qwen 的本地验证路径使用 Transformers。回环接口可对接支持多模态的 OpenAI 兼容服务器，需要正确的视觉模型与投影配置。本轮尚未实测 llama.cpp 服务器或 Laya ONNX 导出。[llama.cpp 多模态说明](https://github.com/ggml-org/llama.cpp/blob/master/tools/mtmd/README.md)

