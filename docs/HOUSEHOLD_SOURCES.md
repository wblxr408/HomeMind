# 家庭智能的输入、实现与验证

服务入口为 `HouseholdService(store).run(scope, operation, payload)`，HTTP 入口为 `POST /api/v2/household/<operation>`。网关从登录身份传入 scope。模型、排程、有效期和证据随该范围存入 SQLite。成员的控制命令由设备执行接口处理。以下预演只计算给定输入的结果。

| 功能 | 输入与可见输出 | 来源与复用方式 |
|---|---|---|
| F01 活动 | `activity.train` 接受带 source 的六字段 CASAS 行，或 label / sensor / value 行。每类至少一条，共至少两类。`activity.infer` 接受 sensor / value / at。每个传感器使用最近一次有效读数；平滑条件计数按年龄衰减，返回各类分数、实际证据和不确定状态。未训练、无新鲜证据、同分均可拒判。分数未经过外部人群校准。 | WSU 的 AL 给出了带标签环境传感器的输入格式。本项目实现独立分类器。AL 仓库未声明可复用代码许可证，仅保存格式文档。 [WSU AL，3f66375](https://github.com/WSU-CASAS/AL-Smarthome/tree/3f6637567a8f48bfdbce8f99f4aa35cf9c490222) |
| F04 偏好 | `preferences.solve` 输入全局 min / max / step，成员提供 id / ideal、可选 min / max 和权重。CP-SAT 在设备离散档位与全部硬约束内，依次最小化最差加权偏差、总偏差和档位。无解时列出约束冲突成员。 | 调用 OR-Tools CP-SAT 建模、求解和取值，9.15.6755，Apache 2.0。 [源代码](https://github.com/google/or-tools/tree/551ad10d94835c99e5e1e684500d3db398c0e345) |
| F05 热预演 | `thermal.fit` 从同房间等间隔的 inside / outside / power_kw / next_inside 估计热交换和 HVAC 增益。秩不足或拟合出非物理系数会拒绝保存。`thermal.preview` 输入起始室温、逐步室外温度、每个动作的功率序列和电价，也可使用有单位且未过期的 weather_event 与 start_at。功率为正表示加热，为负表示制冷。温度单位 °C，能耗为绝对功率积分，价格为每 kWh 费用。拟合误差属于训练样本。 | 本机 NumPy 最小二乘与一阶离散模型。可选 backend 为 do-mpc，使用已拟合参数创建离散 Model，调用 Simulator.make_step 逐步计算。5.1.2，LGPL v3。 [源代码](https://github.com/do-mpc/do-mpc/tree/6ec14cb70daa189d7eb70c0e6f6d90442db01c92) |
| F06 因果分析 | `diagnosis.estimate` 输入数值观测、二元处理、结果、事先声明的混杂因素。报告处理组样本量、粗差、调整效应和 HC1 近似区间。没有独立变异或观察到明显无重叠时拒绝估计。无遗漏混杂、可比样本、无干扰、线性效应等假设由调用方结合现场判断。 | 本机线性调整。可选 backend 为 dowhy，直接运行 CausalModel.identify_effect 和 backdoor.linear_regression。0.14，MIT。 [源代码](https://github.com/py-why/dowhy/tree/178ecc9c690a02f2801c1f70da2695f5744186cc) |
| F11 能源排程 | `energy.schedule` 支持 1–192 个等长时段、基础负荷、光伏、各时段电价和购电上限。每项任务提供瓦数、连续时段数、最早起点和完成界限。目标为购电费用最低，超出本地时间预算时标明可行解或未定。已排入过去时段的任务在同一时间轴重算时锁定，calendar_event 可屏蔽指定任务的忙碌时段。`energy.plan` 读取计划，对过期或被替换的依赖返回需复核状态。 | OR-Tools CP-SAT。另有 EMHASS 0.19.0 dry-run API（MIT），`energy.emhass` 将输入转成 EMHASS 的负荷、光伏和价格序列并返回实际求解状态。 [EMHASS 源代码](https://github.com/davidusb-geek/emhass/tree/1ccd6d5526d90e0a456f3c54d09308cd29c0ce83) · [Dry-run API](https://emhass.readthedocs.io/en/latest/dry_run.html) |
| F11 研究环境 | `energy.citylearn` 使用已登记的数据集别名和有界逐步控制向量。输出实际模拟的奖励与电表读数（kWh）。应用只读取管理员注册的本地 schema，启用 offline。 | CityLearn 3.8.5，MIT，直接使用 CityLearnEnv.reset / step 与 net_electricity_consumption。试算采用 2022 Challenge Phase 1 的 Building_1、天气、电价和碳强度，截取首日。 [软件包](https://pypi.org/project/CityLearn/3.8.5/) · [数据修订 08c4a3f](https://github.com/citylearn-project/CityLearn/tree/08c4a3f8e3a66121a258d431ff12be44248cdcf3/data/datasets/citylearn_challenge_2022_phase_1) |
| F12 外部情境 | `events.refresh` 拉取 HA 日历或天气，也接受管理员登记的 JSON 数据源别名。`events.ingest` 接受 id、kind、source、observed_at、ttl_seconds、data。已过期、倒序、同一时刻冲突的证据会被拒绝。更新相关的电价、负荷或日历会重排绑定的计划。`events.active` 只返回当前有效的资料。 | 通过带令牌的 HA 原生 REST 查询 calendar.get_events 与 weather.get_forecasts。记录实体、来源、时间和有效期。整日日历接受 IANA timezone，默认 UTC；天气温标可由站点声明为 temperature_unit。 [日历](https://www.home-assistant.io/integrations/calendar/) · [天气](https://www.home-assistant.io/integrations/weather/) · [REST](https://developers.home-assistant.io/docs/api/rest/) |

## 提供方配置

日历、天气复用 HOME_ASSISTANT_URL 与 HOME_ASSISTANT_TOKEN。HOMEMIND_CONTEXT_FEEDS 是 JSON 对象，键为数据源别名，值为管理员配置的固定 URL。远端 JSON 含 kind、observed_at、ttl_seconds 和 data；客户端能缩短其有效期。HOMEMIND_CITYLEARN_SCHEMAS 是别名到本地绝对 schema 路径的 JSON 对象。EMHASS 的地址和可选令牌为 HOMEMIND_EMHASS_URL 与 HOMEMIND_EMHASS_TOKEN。运行 dry-run 需要支持该路径的 EMHASS（0.18.7 或更新）。

本次将 OR-Tools 的 Windows CPython 3.11 wheel、do-mpc / DoWhy / CityLearn / EMHASS 的对应发布源码包，以及 CASAS 格式文档和上述 CityLearn 数据下载至忽略目录 `.upstream/household/`。项目通过包管理器安装所需包，仓库不重复分发发布包。运行时普通推断和排程只依赖核心依赖，do-mpc、DoWhy、CityLearn 是独立可选包。新机器可从表内链接取得精确版本。

## 本次行为证据

十二个领域用例先观察目标断言失败，再运行同一输入取得预期状态。真实 OR-Tools 算出两人折中为 22，并识别不可行区间。真实 do-mpc 与本机模型在两小时的加热对照中分别给出关机末温 18.1 °C、加热末温 20 °C，耗电 4 kWh、费用 1.5。真实 DoWhy 将混杂样本的粗效应 6.8 调整为 2.0，对完全混杂的数据拒判。真实 CityLearn 中为同一建筑充电相较空闲增加了购电量。

排程用例验证时限、功率封顶、变更后无解、重复投递、倒序和失效。HTTP 用例使用本地运行的协议测试服务检查 HA 日历和天气、EMHASS 可行性、外部天气摄氏转换与过期处理。真实家庭网关和 EMHASS 现场实例未连接。相应的 Python 用例在 tests/household 内。CityLearn 用例通过 HOMEMIND_TEST_CITYLEARN_SCHEMA 指向单建筑电池 schema。合成活动与因果数据用于验证计算，不提供家庭真实识别准确率或节能幅度。

## 产品界面验证

Microsoft Edge 通过实际应用首页和独立 SQLite 家庭完成三条操作。第一条保存私人偏好、编辑、刷新、撤销并在全部撤销后重新创建。第二条打开模拟灯具、保存其户型位置、从真实操作回执学会技能并经历创建、暂停、恢复和运行。第三条通过私密的提醒判断预设取得本地布尔判断记录。开发时审阅 1365 × 900 与 390 × 844 两种视口。设计沿用原界面的纸色背景、绿色状态和现有标志，户型由实际保存的房间及设备坐标驱动。

领域可选测试设置 HOMEMIND_TEST_HOUSEHOLD_PROVIDERS=1 后验证真实 do-mpc 和 DoWhy。产品浏览器用例设置 HOMEMIND_BROWSER_ACCEPTANCE=1 并安装 Playwright 与 Edge。
