"use strict";
const $ = (id) => document.getElementById(id);
const state = {
  tab: "home",
  details: [],
  room: null,
  epoch: 0,
  overview: null,
  devices: [],
  memory: [],
  reminders: [],
  receipts: [],
  message: null,
  principal: null,
  models: null,
  voice: null,
};
const menus = [
  ["home", "⌂", "家庭概览"],
  ["tasks", "☷", "任务与技能"],
  ["memory", "▤", "家庭记忆"],
  ["tools", "◎", "智能工具"],
  ["evolution", "↺", "进化记录"],
  ["events", "◷", "活动记录"],
];
const phases = {
  ready: "待执行",
  running: "执行中",
  paused: "已暂停",
  succeeded: "已完成",
  cancelled: "已取消",
  failed: "失败",
  unconfirmed: "待确认",
  completed: "已完成",
  interrupted: "已打断",
  listening: "聆听中",
  clarify: "需要确认",
};
const eventNames = {
  "device.completed": "设备回执",
  "device.requested": "请求设备操作",
  "skill.learned": "学会新技能",
  "task.started": "创建任务",
  "task.progress": "任务进度",
  "chat.model": "对话模型判断",
  "task.step": "执行任务步骤",
  "task.pause": "暂停任务",
  "task.resume": "恢复任务",
  "task.cancel": "取消任务",
  "memory.corrected": "更新家庭记忆",
  "decision.made": "完成意图判断",
  "reminder.proposed": "生成提醒建议",
  "household.context_changed": "家庭情境更新",
  "household.energy.replanned": "更新用电排程",
};
const providers = {
  laya: "本地语义判断",
  jev: "云端语义判断",
  audio: "声音事件",
  vision: "图像观察",
  speech: "本地语音",
  home_assistant: "Home Assistant",
  language_model: "语言模型",
};
const stamp = (t) =>
  t
    ? new Date(t).toLocaleString("zh-CN", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const pretty = (x) => JSON.stringify(x, null, 2);
const enc = encodeURIComponent;
const uid = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");

function node(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const item of children.flat(Infinity)) {
    if (item != null)
      el.append(item instanceof Node ? item : document.createTextNode(String(item)));
  }
  return el;
}

function block(...children) {
  return node("div", { class: "stack" }, children);
}

function heading(t) {
  return node("h2", {}, t);
}

function para(t, cls = "meta") {
  return node("p", { class: cls }, t);
}

function actions(...children) {
  return node("div", { class: "actions" }, children);
}

function spread(...children) {
  return node("div", { class: "spread" }, children);
}

function panel(title, ...children) {
  return node("section", { class: "panel" }, heading(title), children);
}

function field(label, input) {
  input.setAttribute("aria-label", label);
  return node("label", {}, label, input);
}

function input(placeholder = "", value = "", type = "text") {
  return node("input", { type, placeholder, value });
}

function area(value = "", cls = "") {
  const x = node("textarea", { class: cls });
  x.value = value;
  return x;
}

function select(items, active) {
  let e = node("select");
  for (const item of items) {
    let [value, title] = Array.isArray(item) ? item : [item, item];
    e.append(node("option", { value }, title));
  }
  if (active != null) e.value = active;
  return e;
}

function jsonValue(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("请输入有效的 JSON 数据。");
  }
}

function notice(text = "", error = false) {
  $("notice").textContent = text;
  $("notice").classList.toggle("error", error);
}

function showDetails(title, value) {
  $("detail-title").textContent = title;
  $("detail-content").replaceChildren(
    value instanceof Node ? value : node("pre", {}, pretty(value)),
  );
  if (!$("detail").open) $("detail").showModal();
}

async function api(path, method = "GET", data) {
  const generation = state.sessionGeneration;
  const response = await fetch("/api/v2" + path, {
    method,
    credentials: "same-origin",
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  let doc;
  try {
    doc = await response.json();
  } catch {
    throw Error(`服务响应不可用（${response.status}）`);
  }
  if (generation !== state.sessionGeneration && path !== "/session")
    throw Error("成员会话已更换。");
  if (!response.ok) {
    if (response.status === 401) {
      clearPrivate();
      if (!$("auth").open) $("auth").showModal();
    }
    throw Error(doc.error?.message || `请求失败（${response.status}）`);
  }
  return doc.data;
}

function clearPrivate() {
  state.epoch++;
  state.sessionGeneration = (state.sessionGeneration || 0) + 1;
  Object.assign(state, {
    overview: null,
    devices: [],
    memory: [],
    reminders: [],
    receipts: [],
    message: null,
    principal: null,
    voice: null,
    room: null,
  });
  $("page").replaceChildren();
  $("detail").close();
  $("detail-content").replaceChildren();
  $("member").textContent = "家庭成员";
  $("role").textContent = "";
  $("mode").textContent = "请登录";
  notice();
}

async function perform(control, fn) {
  if (control.disabled) return;
  control.disabled = true;
  const epoch = state.epoch;
  try {
    await fn();
  } catch (e) {
    if (epoch === state.epoch || !state.principal) notice(e.message, true);
  } finally {
    control.disabled = false;
  }
}

function button(title, fn, cls = "", attrs = {}) {
  let b = node("button", { type: "button", class: cls, ...attrs }, title);
  b.addEventListener("click", () => perform(b, fn));
  return b;
}

function form(fields, label, fn) {
  let submit = node("button", { type: "submit", class: "primary" }, label);
  return node(
    "form",
    {
      class: "fields",
      onsubmit: (e) => {
        e.preventDefault();
        perform(submit, fn);
      },
    },
    fields,
    actions(submit),
  );
}

function renderNav() {
  let nav = $("nav");
  nav.replaceChildren(
    ...menus.map(([id, icon, title]) =>
      button(
        [node("span", { class: "nav-icon", "aria-hidden": "true" }, icon), title],
        () => go(id),
        "nav-item",
        { "aria-current": state.tab === id ? "page" : null, "aria-label": title },
      ),
    ),
  );
}

async function go(id) {
  state.tab = id;
  notice();
  await render();
  window.scrollTo({ top: 0 });
}

function timeline(rows) {
  if (!rows.length) return para("还没有活动记录。", "empty");
  return node(
    "div",
    { class: "timeline" },
    rows.map((e) =>
      node(
        "div",
        { class: "record" },
        node("small", {}, stamp(e.created_at)),
        node("h3", {}, eventNames[e.kind] || e.kind),
        button("查看证据", () => showDetails("活动证据", e), "textbtn", {
          "aria-label": `查看活动 ${e.id} 的证据`,
        }),
      ),
    ),
  );
}

function setPrincipal(p) {
  state.principal = p;
  $("member").textContent = p.member;
  $("role").textContent =
    { owner: "家主", member: "成员", guest: "访客", viewer: "只读成员" }[p.role] || p.role;
}

async function render() {
  const ticket = ++state.epoch;
  renderNav();
  $("title").textContent = menus.find((x) => x[0] === state.tab)[2];
  $("page").setAttribute("aria-busy", "true");
  try {
    const ov = await api("/overview");
    if (ticket !== state.epoch) return;
    state.overview = ov;
    setPrincipal(ov.principal);
    $("mode").textContent = ov.mode === "simulated" ? "模拟家庭" : "真实设备";
    let content;
    switch (state.tab) {
      case "home":
        content = await home();
        break;
      case "tasks":
        content = await tasks();
        break;
      case "memory":
        content = await memories();
        break;
      case "events":
        content = await eventPage();
        break;
      case "tools":
        content = toolsPage();
        break;
      case "evolution":
        content = await evolution();
        break;
    }
    if (ticket === state.epoch) $("page").replaceChildren(content);
  } catch (e) {
    if (ticket === state.epoch) {
      $("page").replaceChildren(
        panel("暂时无法读取", para(e.message, "message error"), button("重新读取", render)),
      );
    }
  } finally {
    if (ticket === state.epoch) $("page").setAttribute("aria-busy", "false");
  }
}

async function eventPage() {
  let cursor = 0;
  let records = [];
  const list = block();
  const more = button("读取更多活动", load);
  async function load() {
    let rows = await api(`/events?since=${cursor}&limit=100`);
    records.push(...rows);
    if (rows.length) cursor = rows.at(-1).id;
    list.replaceChildren(timeline(records.slice().reverse()));
    if (rows.length < 100) more.hidden = true;
  }
  await load();
  return panel("活动时间线", list, more);
}

function start() {
  const now = new Date();
  $("date").textContent = now.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  $("refresh").onclick = () => render();
  $("account").onclick = () => $("auth").showModal();
  $("dismiss").onclick = () => $("auth").close();
  $("close-detail").onclick = () => $("detail").close();
  $("logout").onclick = async () => {
    try {
      await api("/session", "DELETE");
      clearPrivate();
      $("login-error").textContent = "已退出当前会话。";
      $("token").value = "";
    } catch (e) {
      $("login-error").textContent = e.message;
    }
  };
  $("login").onsubmit = async (e) => {
    e.preventDefault();
    let b = e.submitter;
    b.disabled = true;
    try {
      const p = await api("/session", "POST", { token: $("token").value });
      clearPrivate();
      setPrincipal(p);
      $("token").value = "";
      $("login-error").textContent = "";
      $("auth").close();
      await go("home");
    } catch (err) {
      $("login-error").textContent = err.message;
    } finally {
      b.disabled = false;
    }
  };
  void render();
}

async function home() {
  let devices = [],
    problem = null;
  try {
    devices = await api("/devices");
  } catch (e) {
    problem = e.message;
  }
  state.devices = devices;
  const layout = await api("/layout");
  const roomOf = (d) => d.room || d.attributes?.area_name || "未分房间";
  const rooms = [...new Set([...layout.value.rooms.map((r) => r.name), ...devices.map(roomOf)])];
  if (!rooms.includes(state.room)) state.room = null;
  const chat = input("例如：打开书桌灯");
  chat.setAttribute("aria-label", "给家庭助手的指令");
  chat.maxLength = 1000;
  chat.required = true;
  const send = node("button", { type: "submit" }, "发送 ↗");
  let policy = {
    privacy: "private",
    network: false,
    allow_cloud: false,
    budget_usd: 0,
    latency_ms: 4000,
  };
  const options = button(
    "本轮对话设置",
    () =>
      chatPolicyDialog(policy, (r) => {
        policy = r;
        options.textContent = r.allow_cloud ? "本轮云模型设置" : "本轮对话设置";
      }),
    "hero-option",
  );
  const ask = node(
    "form",
    {
      class: "ask",
      onsubmit: (e) => {
        e.preventDefault();
        perform(send, async () => {
          const text = chat.value.trim();
          const result = await api("/chat", "POST", {
            text,
            room: state.room || "",
            request_id: uid(),
            policy,
          });
          state.message = { text, result };
          await render();
        });
      },
    },
    chat,
    send,
  );
  const roomButtons = rooms.map((r) =>
    button(
      [r, node("small", {}, `${devices.filter((d) => roomOf(d) === r).length} 台设备`)],
      () => {
        state.room = state.room === r ? null : r;
        return render();
      },
      "",
      { "aria-pressed": String(state.room === r) },
    ),
  );
  const hero = node(
    "section",
    { class: "hero" },
    node(
      "div",
      { class: "hero-copy" },
      node(
        "div",
        {},
        node("h2", {}, "家庭助手"),
        node("span", { class: "meta" }, `${rooms.length} 个房间 · ${devices.length} 台可见设备`),
      ),
      node("div", {}, ask, options),
    ),
    layout.value.rooms.length
      ? mapView(layout, devices)
      : node(
          "div",
          { class: "rooms-map", "aria-label": "按房间筛选" },
          rooms.length ? roomButtons : node("span", { class: "meta" }, "暂无房间记录"),
        ),
  );
  const filtered = devices.filter((d) => !state.room || roomOf(d) === state.room);
  const list = node(
    "div",
    { class: "device-grid" },
    filtered.map((d) => deviceCard(d, roomOf(d))),
  );
  const devicePanel = node(
    "section",
    {},
    spread(
      heading(state.room ? `${state.room}设备` : "房间设备"),
      actions(
        state.principal.role === "owner"
          ? button("编辑户型", () => layoutEditor(layout), "textbtn")
          : null,
        state.room
          ? button(
              "查看全部",
              () => {
                state.room = null;
                return render();
              },
              "textbtn",
            )
          : null,
      ),
    ),
    problem ? para(problem, "message error") : null,
    filtered.length ? list : para("当前成员没有可用设备。", "empty"),
  );
  return node(
    "div",
    {},
    hero,
    state.message ? messageView(state.message) : null,
    node(
      "div",
      { class: "columns" },
      devicePanel,
      panel(
        "最近活动",
        timeline(state.overview.events.slice(-3).reverse()),
        button("全部记录 →", () => go("events"), "textbtn"),
      ),
    ),
  );
}

function messageView(msg) {
  return node(
    "section",
    { class: "panel", style: "margin-bottom:18px" },
    spread(
      heading("助手回执"),
      button("查看详情", () => showDetails("助手回执", msg.result), "textbtn"),
    ),
    para(msg.text),
    node("p", {}, msg.result.message || phases[msg.result.kind] || msg.result.kind),
  );
}

function deviceCard(d, room) {
  const on = d.state?.status === "开";
  const icon = { light: "☼", climate: "❄", cover: "▥", switch: "⏻", fan: "✣" }[d.type] || "◇";
  const isSwitchable =
    ["light", "switch", "cover", "climate", "fan", "media_player"].includes(d.type) &&
    d.available !== false;
  const toggle = isSwitchable
    ? button("", () => command(d, { status: on ? "关" : "开" }), "device-switch", {
        "aria-label": `${on ? "关闭" : "打开"} ${d.name}`,
        "aria-pressed": String(on),
      })
    : node("span", { class: "tag" }, d.available === false ? "离线" : "只读");
  return node(
    "article",
    { class: "device-card" },
    node(
      "div",
      { class: "device-top" },
      node("span", { class: "device-icon", "aria-hidden": "true" }, icon),
      toggle,
    ),
    node("h3", {}, d.name),
    para(`${room} · ${d.state?.status || d.raw_state || "未知"}`),
    button("设备详情", () => deviceDetail(d), "textbtn", { "aria-label": "查看 " + d.name }),
  );
}

async function command(d, desired) {
  let receipt = await api(`/devices/${enc(d.id)}/actions`, "POST", { request_id: uid(), desired });
  $("detail").close();
  await render();
  notice(
    `${d.name} · ${phases[receipt.status] || receipt.status}（${receipt.provider === "simulated" ? "模拟回执" : "设备回执"}）`,
  );
}

function deviceDetail(d) {
  const options =
    {
      light: [["brightness", "亮度（%）", 0, 100]],
      climate: [["temperature", "温度（°C）", 16, 30]],
      cover: [["position", "打开程度（%）", 0, 100]],
      fan: [["percentage", "风速（%）", 0, 100]],
    }[d.type] || [];
  const edits = options.map(([key, label, min, max]) => {
    let current = d.state[key === "position" ? "current_position" : key] ?? min;
    let value = input("", String(current), "number");
    value.min = min;
    value.max = max;
    value.required = true;
    return form(field(label, value), "应用设置", () => command(d, { [key]: Number(value.value) }));
  });
  showDetails(
    d.name,
    block(
      para(`${d.room || "未分房间"} · ${d.id}`),
      edits,
      bindingForm(d),
      node("details", {}, node("summary", {}, "查看原始状态"), node("pre", {}, pretty(d))),
    ),
  );
}

async function memories() {
  let rows = await api("/memory");
  let key = input("例如：阅读照明"),
    val = area(""),
    until = input("", "", "datetime-local");
  key.required = true;
  val.required = true;
  let editing = null;
  const valueType = select([
    ["text", "文字"],
    ["json", "JSON"],
  ]);
  const title = heading("写下记忆");
  const save = form(
    [
      field("记忆名称", key),
      field("记忆内容", val),
      field("内容格式", valueType),
      field("有效至（可选）", until),
    ],
    "保存记忆",
    async () => {
      let payload = {
        key: key.value.trim(),
        value: valueType.value === "json" ? jsonValue(val.value) : val.value,
        source: "member",
        expected_revision: editing?.revision || 0,
      };
      if (!editing) {
        const history = await api("/memory/" + enc(payload.key) + "/history");
        if (history.revision) {
          const active = await api("/memory");
          if (active.some((m) => m.key === payload.key))
            throw Error("这条记忆已经存在，请在列表中选择编辑。");
          payload.expected_revision = history.revision;
        }
      }
      if (until.value) payload.valid_until = new Date(until.value).toISOString();
      await api("/memory", "POST", payload);
      await render();
      notice("记忆已保存。");
    },
  );
  const records = rows.map((m) =>
    node(
      "article",
      { class: "record" },
      node("h3", {}, m.key),
      node("p", {}, typeof m.value === "string" ? m.value : pretty(m.value)),
      node(
        "small",
        {},
        `修订 ${m.revision} · ${m.valid_until ? "有效至 " + stamp(m.valid_until) : "持续有效"}`,
      ),
      actions(
        button(
          "编辑",
          () => {
            editing = m;
            valueType.value = typeof m.value === "string" ? "text" : "json";
            if (m.valid_until) {
              const expires = new Date(m.valid_until);
              until.value = new Date(expires - expires.getTimezoneOffset() * 60000)
                .toISOString()
                .slice(0, 16);
            } else until.value = "";
            key.value = m.key;
            key.readOnly = true;
            val.value = typeof m.value === "string" ? m.value : pretty(m.value);
            title.textContent = "修改记忆";
            val.focus();
          },
          "textbtn",
          { "aria-label": "编辑 " + m.key },
        ),
        button(
          "撤销",
          async () => {
            await api(`/memory/${enc(m.key)}/undo`, "POST", { expected_revision: m.revision });
            await render();
            notice("已撤销最近一次修改。");
          },
          "textbtn",
          { "aria-label": "撤销 " + m.key },
        ),
        button("历史", () => showDetails(m.key, m.history), "textbtn"),
      ),
    ),
  );
  return node(
    "div",
    { class: "columns" },
    panel(
      "我的记忆",
      records.length
        ? node("div", { class: "records" }, records)
        : para("暂时没有记忆。可以先记录一个常用偏好。", "empty"),
    ),
    block(node("section", { class: "panel" }, title, save), reminders()),
  );
}

function reminders() {
  const ctx = input("例如：书房阅读", "居家"),
    choices = input("用逗号分隔", "喝水,稍后提醒"),
    engine = select([
      ["bandit", "根据反馈选择"],
      ["prompt", "已发布的提醒提示"],
      ["code", "已发布的提醒规则"],
    ]);
  let out = node("div", { class: "feedback" });
  function feedbackRow(d) {
    const choices = Object.entries({
      accepted: "接受",
      rejected: "拒绝",
      ignored: "忽略",
      interrupted: "被打断",
      undone: "撤销接受",
    });
    return node(
      "div",
      { class: "record" },
      node("h3", {}, d.action),
      actions(
        choices.map(([outcome, title]) =>
          button(
            title,
            async () => {
              const r = await api(`/reminders/${enc(d.id)}/feedback`, "POST", { outcome });
              out.replaceChildren(
                para(`${title} · 反馈已记录`),
                button("查看详情", () => showDetails("提醒反馈", r), "textbtn"),
                outcome === "accepted"
                  ? button(
                      "撤销接受",
                      async () => {
                        await api(`/reminders/${enc(d.id)}/feedback`, "POST", {
                          outcome: "undone",
                        });
                        out.replaceChildren(para("已撤销接受。"));
                      },
                      "textbtn",
                    )
                  : null,
              );
            },
            "textbtn",
          ),
        ),
      ),
    );
  }
  return panel(
    "提醒偏好",
    form(
      [field("当前情境", ctx), field("可选提醒", choices), field("选择方式", engine)],
      "获取建议",
      async () => {
        const result = await api("/reminders", "POST", {
          context: { scene: ctx.value.trim() },
          actions: choices.value
            .split(/[,，]/)
            .map((x) => x.trim())
            .filter(Boolean),
          engine: engine.value,
        });
        out.replaceChildren(feedbackRow(result));
      },
    ),
    out,
    button(
      "查看积累的经验",
      async () => showDetails("提醒经验", await api("/playbook")),
      "textbtn",
    ),
  );
}

async function tasks() {
  const [skills, list] = await Promise.all([api("/skills"), api("/tasks")]);
  const logs = state.overview.events.filter((e) => e.kind === "device.completed");
  const nameField = input("例如：晚间阅读");
  nameField.required = true;
  const selection = logs.slice(-25).map((e) => ({
    id: e.id,
    box: node("input", { type: "checkbox" }),
    title: `${stamp(e.created_at)} · ${e.payload.device} · ${Object.entries(e.payload.desired || {})
      .map(([k, v]) => `${k} ${v}`)
      .join("，")}`,
  }));
  const learn = form(
    [
      field("技能名称", nameField),
      selection.length
        ? node(
            "fieldset",
            {},
            node("legend", {}, "选择本次演示的设备回执"),
            selection.map((x) => node("label", { class: "check-row" }, x.box, x.title)),
          )
        : para("先完成一次设备操作，即可在此选择回执。", "empty"),
    ],
    "从演示学习",
    async () => {
      const event_ids = selection.filter((x) => x.box.checked).map((x) => x.id);
      if (!event_ids.length) throw Error("请选择实际操作的回执。");
      await api("/skills/from-events", "POST", { name: nameField.value, event_ids });
      await render();
      notice("已从操作回执创建技能。");
    },
  );
  const knowledge = skills.map((s) =>
    node(
      "article",
      { class: "record" },
      node("h3", {}, s.value.name),
      para(`${s.value.steps.length} 个步骤 · 修订 ${s.revision}`),
      actions(
        button("创建任务", () => skillRun(s), "textbtn"),
        button("查看技能", () => showDetails("技能记录", s), "textbtn"),
      ),
    ),
  );
  const taskRows = list
    .slice()
    .reverse()
    .map((t) => {
      const data = t.value,
        status = data.status,
        def = data.definition || data;
      let controls = [];
      const options = {
        ready: [
          ["run", "运行"],
          ["advance", "执行一步"],
          ["pause", "暂停"],
          ["cancel", "取消"],
        ],
        paused: [
          ["resume", "恢复"],
          ["cancel", "取消"],
        ],
        running: [
          ["pause", "暂停"],
          ["cancel", "取消"],
        ],
      };
      for (const [code, label] of options[status] || [])
        controls.push(
          button(
            label,
            async () => {
              await api(`/tasks/${enc(t.id)}/${code}`, "POST", { expected_revision: t.revision });
              await render();
              notice("任务状态已更新。");
            },
            "textbtn",
          ),
        );
      return node(
        "article",
        { class: "record" },
        spread(
          node("h3", {}, skills.find((x) => x.id === def.skill)?.value.name || def.skill || t.id),
          node("span", { class: "tag" }, phases[status] || status),
        ),
        para(`${data.next_step || 0} / ${def.steps?.length || 0} 步 · 修订 ${t.revision}`),
        actions(
          controls,
          button("详情", () => showDetails("任务详情", t), "textbtn"),
        ),
      );
    });
  const raw = area(
    pretty({
      name: "阅读灯光",
      parameters: { brightness: 45 },
      steps: [{ device: "light.desk", desired: { brightness: "${brightness}" } }],
    }),
    "code",
  );
  const advanced = form(field("技能定义（JSON）", raw), "保存技能", async () => {
    await api("/skills", "POST", jsonValue(raw.value));
    await render();
    notice("技能已保存。");
  });
  return node(
    "div",
    { class: "columns" },
    block(
      panel("任务", taskRows.length ? taskRows : para("还没有待办任务。", "empty")),
      panel("已学技能", knowledge.length ? knowledge : para("还没有已学技能。", "empty")),
    ),
    block(
      panel("从演示学习", learn),
      await automationPanel(skills).catch((e) =>
        panel("自动化规则", para(e.message, "message error")),
      ),
      panel("组合与参数", node("details", {}, node("summary", {}, "编辑技能步骤"), advanced)),
    ),
  );
}

function skillRun(s) {
  const params = area(pretty(s.value.parameters || {}), "code");
  const submit = form(field("本次参数（JSON）", params), "创建任务", async () => {
    await api(`/skills/${enc(s.id)}/runs`, "POST", {
      request_id: uid(),
      parameters: jsonValue(params.value),
      expected_revision: s.revision,
    });
    $("detail").close();
    await render();
    notice("任务已创建。");
  });
  showDetails(s.value.name, block(node("pre", {}, pretty(s.value.steps)), submit));
}

function mapView(doc, devices) {
  const plan = doc.value;
  const base = node("div", { class: "floorplan", "aria-label": "户型与设备位置" });

  for (const r of plan.rooms) {
    const box = node("div", { class: "map-room" });
    Object.assign(box.style, {
      left: r.x + "%",
      top: r.y + "%",
      width: r.width + "%",
      height: r.height + "%",
    });
    const roomButton = button(
      r.name,
      () => {
        state.room = state.room === r.name ? null : r.name;
        return render();
      },
      "map-title",
      { "aria-pressed": String(state.room === r.name) },
    );
    box.append(roomButton);
    for (const d of devices) {
      const pt = plan.devices[d.id];
      if (pt?.room !== r.id) continue;
      const dot = button("●", () => deviceDetail(d), "map-device", {
        "aria-label": "定位 " + d.name,
        title: d.name,
      });
      Object.assign(dot.style, {
        left: `clamp(11px, ${pt.x}%, calc(100% - 11px))`,
        top: `clamp(11px, ${pt.y}%, calc(100% - 11px))`,
      });
      box.append(dot);
    }
    base.append(box);
  }
  return node("div", { class: "map-wrap" }, base);
}

function layoutEditor(doc) {
  const plan = structuredClone(doc.value);
  const simulated = state.overview.mode === "simulated";
  const template = plan.rooms.length === 0 && simulated;
  if (template) {
    plan.rooms = [
      { id: "study", name: "书房", x: 0, y: 0, width: 45, height: 48 },
      { id: "bed", name: "卧室", x: 0, y: 50, width: 45, height: 50 },
      { id: "living", name: "客厅", x: 47, y: 0, width: 53, height: 100 },
    ];
    for (const [i, d] of state.devices.entries()) {
      const r = plan.rooms.find((x) => x.name === d.room);
      if (r) plan.devices[d.id] = { room: r.id, x: 30 + (i % 2) * 36, y: 51 + (i % 2) * 18 };
    }
  }
  const rooms = area(pretty(plan.rooms), "code"),
    device = select(state.devices.map((d) => [d.id, d.name])),
    room = node("select"),
    x = input("", "50", "number"),
    y = input("", "50", "number");
  for (const f of [x, y]) {
    f.min = 0;
    f.max = 100;
    f.step = ".1";
  }
  function choices() {
    const next = jsonValue(rooms.value);
    if (!Array.isArray(next)) throw Error("房间列表必须是数组。");
    room.replaceChildren(
      node("option", { value: "" }, "未定位"),
      ...next.map((r) => node("option", { value: r.id }, r.name)),
    );
  }
  function show() {
    choices();
    const point = plan.devices[device.value];
    room.value = point?.room || "";
    x.value = point?.x ?? 50;
    y.value = point?.y ?? 50;
  }
  function remember() {
    if (!device.value) return;
    if (!room.value) {
      delete plan.devices[device.value];
      return;
    }
    plan.devices[device.value] = { room: room.value, x: Number(x.value), y: Number(y.value) };
  }
  for (const f of [room, x, y]) f.onchange = remember;
  device.onchange = show;
  rooms.onchange = () => {
    try {
      show();
    } catch (e) {
      notice(e.message, true);
    }
  };
  show();
  const guide = template
    ? "以下为模拟家庭的户型草稿，保存后生效。"
    : "房间矩形使用整张户型图的百分比。设备坐标以所属房间为基准。";
  const save = form(
    [
      para(guide),
      node("details", {}, node("summary", {}, "编辑房间边界"), field("房间（JSON）", rooms)),
      field("设备定位", device),
      field("所属房间", room),
      node("div", { class: "fields row" }, field("横向位置（%）", x), field("纵向位置（%）", y)),
    ],
    "保存户型",
    async () => {
      remember();
      await api("/layout", "PUT", {
        expected_revision: doc.revision,
        rooms: jsonValue(rooms.value),
        devices: plan.devices,
      });
      $("detail").close();
      await render();
      notice("户型已保存。");
    },
  );
  showDetails("编辑户型", save);
}

async function automationPanel(skills) {
  const rules = await api("/automations");
  const runtime = button("检查当前触发条件", async () => {
    const r = await api("/automations/tick", "POST", {});
    showDetails("本轮自动化执行", r);
  });
  const rows = rules.map((r) =>
    node(
      "div",
      { class: "record" },
      node("h3", {}, r.value.name),
      para(
        `${r.value.enabled ? "启用" : "停用"} · 优先级 ${r.value.priority ?? 0} · 修订 ${r.revision}`,
      ),
      actions(
        button(
          r.value.enabled ? "停用" : "启用",
          async () => {
            await api("/automations", "POST", {
              id: r.id,
              expected_revision: r.revision,
              enabled: !r.value.enabled,
            });
            await render();
          },
          "textbtn",
        ),
        button("查看规则", () => showDetails("自动化规则", r), "textbtn"),
      ),
    ),
  );
  const template = {
    name: "晨间阅读",
    trigger: { type: "time", at: "08:00" },
    conditions: [],
    frequency: "recurring",
    priority: 0,
    enabled: false,
  };
  if (skills.length) {
    template.skill_id = skills[0].id;
    template.skill_revision = skills[0].revision;
  } else {
    template.steps = [{ device: "light.desk", desired: { status: "开" } }];
  }
  const payload = area(pretty(template), "code");
  const create = form(field("自动化规则（JSON）", payload), "保存规则", async () => {
    await api("/automations", "POST", jsonValue(payload.value));
    await render();
    notice("自动化规则已保存。");
  });
  return panel(
    "自动化规则",
    rows.length ? rows : para("暂无自动化规则。", "empty"),
    node("details", {}, node("summary", {}, "添加规则"), create),
    runtime,
  );
}

function laboratory(options, title = "输入数据（JSON）", after = null) {
  const op = select(options.map(([id, label]) => [id, label]));
  const editor = area("", "code");
  const help = para("");
  const output = node("div");
  const chosen = () => options.find((x) => x[0] === op.value);
  function change() {
    const o = chosen();
    editor.value = pretty(typeof o[2] === "function" ? o[2]() : o[2]);
    help.textContent = o[3] || "可修改示例输入，再提交计算。";
    output.replaceChildren();
  }
  op.onchange = change;
  change();
  const f = form([field("操作", op), help, field(title, editor)], "提交计算", async () => {
    let o = chosen();
    const result = await api(o[0], "POST", jsonValue(editor.value));
    output.replaceChildren(node("h3", {}, "计算结果"), node("pre", {}, pretty(result)));
    if (after) await after(result);
  });
  return block(f, output);
}

function householdOptions() {
  const url = (id) => "/household/" + id;
  const future = () => new Date(Date.now() + 3600000).toISOString();
  const nows = () => new Date().toISOString();
  const sampleThermal = {
    room: "书房",
    step_minutes: 60,
    samples: [
      { inside: 20, outside: 10, power_kw: 0, next_inside: 19 },
      { inside: 20, outside: 20, power_kw: 2, next_inside: 21 },
      { inside: 18, outside: 8, power_kw: 2, next_inside: 18 },
    ],
  };
  return [
    [
      "preferences.solve",
      "家庭舒适度协商",
      {
        min: 16,
        max: 28,
        step: 0.5,
        members: [
          { id: "家人甲", ideal: 19, min: 18, max: 24 },
          { id: "家人乙", ideal: 25, min: 20, max: 26 },
        ],
      },
    ],
    [
      "activity.train",
      "从观测学习活动",
      {
        source: "手动录入的示例",
        samples: [
          { label: "阅读", sensor: "阅读灯", value: "开" },
          { label: "阅读", sensor: "书桌占用", value: "是" },
          { label: "休息", sensor: "床头灯", value: "关" },
          { label: "休息", sensor: "床垫占用", value: "是" },
        ],
      },
    ],
    [
      "activity.infer",
      "判断当前活动",
      () => ({
        observations: ["阅读灯", "书桌占用"].map((sensor, i) => ({
          sensor,
          value: i ? "是" : "开",
          at: nows(),
        })),
        ttl_seconds: 300,
      }),
    ],
    ["thermal.fit", "拟合房间温度模型", sampleThermal],
    [
      "thermal.preview",
      "比较室温、能耗与费用",
      {
        room: "书房",
        inside: 20,
        outside: [10, 10],
        actions: { 关闭: [0, 0], 加热: [2, 2] },
        prices: [0.25, 0.5],
        backend: "local",
      },
    ],
    [
      "diagnosis.estimate",
      "估计干预效果",
      {
        treatment: "heating",
        outcome: "temperature",
        confounders: ["sun"],
        observations: [0, 1].flatMap((sun) =>
          [0, 1].flatMap((heating) =>
            [0, 0.2].map((noise) => ({
              sun,
              heating,
              temperature: 19 + sun + heating * 2 + noise,
            })),
          ),
        ),
        backend: "local",
      },
    ],
    [
      "energy.schedule",
      "安排用电时段",
      () => ({
        id: "洗衣计划",
        origin: future(),
        slot_minutes: 30,
        prices: [0.9, 0.3, 0.2, 0.5],
        base_w: [300, 100, 200, 300],
        pv_w: [0, 0, 100, 0],
        grid_limit_w: 1600,
        jobs: [{ id: "洗衣", watts: 800, duration: 2, earliest: 0, deadline: 4 }],
      }),
    ],
    ["energy.plan", "读取有效排程", { id: "洗衣计划" }],
    [
      "energy.citylearn",
      "研究建筑用能",
      { dataset: "benchmark", actions: [[[0]], [[0.5]]] },
      "使用管理员登记的本地 CityLearn 数据集别名。",
    ],
    [
      "energy.emhass",
      "比较 EMHASS 排程",
      { base_w: [500, 600], pv_w: [0, 0], prices: [0.2, 0.3], grid_limit_w: 2000 },
      "调用已配置的 EMHASS 预演接口。",
    ],
    [
      "events.refresh",
      "读取日历、天气或在线资料",
      { entity_id: "weather.house", ttl_seconds: 3600, temperature_unit: "°C" },
    ],
    [
      "events.ingest",
      "记录有期限的情境",
      () => ({
        id: "阅读安排",
        kind: "calendar",
        source: "成员录入",
        observed_at: nows(),
        ttl_seconds: 3600,
        data: { events: [{ start: nows(), end: future(), summary: "阅读" }] },
      }),
    ],
    ["events.active", "查看有效情境", {}],
  ].map(([id, label, p, help]) => [url(id), label, p, help]);
}

function toolsPage() {
  const type = select([
    ["house", "家庭计算"],
    ["decision", "意图判断"],
    ["sense", "图像与声音"],
    ["voice", "房间语音"],
  ]);
  const area = node("div");
  function update() {
    let view;
    if (type.value === "house") view = laboratory(householdOptions());
    if (type.value === "decision") view = decisionForm();
    if (type.value === "sense") view = perceptionForm();
    if (type.value === "voice") view = voiceForm();
    area.replaceChildren(view);
  }
  type.onchange = update;
  update();
  const modes = Object.entries(state.overview.providers).map(([k, enabled]) =>
    node(
      "div",
      { class: "record" },
      spread(node("span", {}, providers[k] || k), node("small", {}, enabled ? "已配置" : "未配置")),
    ),
  );
  return node(
    "div",
    { class: "columns" },
    panel("工作台", field("工具类别", type), node("hr", { class: "divider" }), area),
    panel("提供方配置", modes),
  );
}

function upload(accept) {
  return node("input", { type: "file", accept });
}

async function fileValue(control) {
  let f = control.files[0];
  if (!f) throw Error("请选择要处理的文件。");
  if (f.size > 8 * 1024 * 1024) throw Error("文件大小不能超过 8 MiB。");
  return f;
}

function bytes64(source) {
  let text = "";
  for (let start = 0; start < source.length; start += 4096)
    text += String.fromCharCode(...source.subarray(start, start + 4096));
  return btoa(text);
}

async function mono(control) {
  const file = await fileValue(control);
  const audio = new AudioContext();
  let buffer;
  try {
    buffer = await audio.decodeAudioData(await file.arrayBuffer());
  } finally {
    await audio.close();
  }
  if (buffer.duration > 30) throw Error("请选择不超过 30 秒的声音。");
  const resample = new OfflineAudioContext(1, Math.ceil(buffer.duration * 16000), 16000);
  const src = resample.createBufferSource();
  src.buffer = buffer;
  src.connect(resample.destination);
  src.start();
  return (await resample.startRendering()).getChannelData(0);
}

function perceptionForm() {
  const room = input("例如：书房", "书房"),
    view = input("可选，固定镜头名称"),
    image = upload("image/jpeg,image/png,image/webp"),
    audio = upload("audio/*"),
    labels = input("用逗号分隔", "门铃,敲门,谈话"),
    name = input("例如：钥匙");
  const output = node("pre", { hidden: true });
  const display = (r) => {
    output.hidden = false;
    output.textContent = pretty(r);
  };
  return block(
    field("所在房间", room),
    field("镜头名称（可选）", view),
    form(field("照片", image), "观察照片", async () => {
      const f = await fileValue(image);
      display(
        await api("/vision/observations", "POST", {
          image: bytes64(new Uint8Array(await f.arrayBuffer())),
          mime: f.type,
          room: room.value,
          view_id: view.value || undefined,
        }),
      );
    }),
    form(field("查找物品", name), "查看最后出现的位置", async () =>
      display(await api(`/objects/${enc(name.value)}?room=${enc(room.value)}`)),
    ),
    form(
      [field("声音文件（最长 30 秒）", audio), field("候选声音", labels)],
      "识别声音事件",
      async () =>
        display(
          await api("/audio/events", "POST", {
            pcm: Array.from(await mono(audio)),
            sample_rate: 16000,
            room: room.value,
            labels: labels.value
              .split(/[,，]/)
              .map((x) => x.trim())
              .filter(Boolean),
          }),
        ),
    ),
    output,
  );
}

function voiceForm() {
  let sid = state.voice?.sid || uid();
  const room = input("房间", "书房"),
    output = node("pre", { hidden: true }),
    audio = upload("audio/*"),
    phrase = input("输入要朗读的文字"),
    entities = input("可识别名称，用逗号分隔", "书桌灯,床头灯");
  const playerState = { ctx: null, run: 0 };
  const update = (r) => {
    state.voice = { sid, lease: r.lease, revision: r.revision };
    output.hidden = false;
    output.textContent = pretty(r);
  };
  const call = (action, data = {}) =>
    api(`/voice/${enc(sid)}`, "POST", {
      action,
      ...(state.voice?.sid === sid ? { lease: state.voice.lease } : {}),
      ...data,
    });
  const move = button("移到该房间", async () => update(await call("move", { room: room.value })));
  const stop = button("打断", async () => {
    playerState.run++;
    if (playerState.ctx) await playerState.ctx.close();
    playerState.ctx = null;
    update(await call("interrupt"));
  });
  const listen = form(
    [field("语音文件（最长 30 秒）", audio), field("涉及的设备或物品", entities)],
    "识别语音",
    async () => {
      const pcm = await mono(audio);
      const started = await call("start", {
        room: room.value,
        entities: entities.value
          .split(/[,，]/)
          .map((x) => x.trim())
          .filter(Boolean),
      });
      update(started);
      const lease = started.lease;
      for (let i = 0; i < pcm.length; i += 16000) {
        const chunk = pcm.subarray(i, i + 16000);
        const data = new Uint8Array(chunk.length * 2);
        let dv = new DataView(data.buffer);
        chunk.forEach((v, j) =>
          dv.setInt16(j * 2, Math.round(Math.min(1, Math.max(-1, v)) * 32767), true),
        );
        const r = await call("audio", { lease, sample_rate: 16000, pcm: bytes64(data) });
        update(r);
      }
      update(await call("end", { lease }));
    },
  );
  const say = form(field("朗读内容", phrase), "朗读", async () => {
    const generation = ++playerState.run;
    const audio = new AudioContext();
    playerState.ctx = audio;
    try {
      await audio.resume();
      const started = await call("say", { text: phrase.value });
      update(started);
      let ends = audio.currentTime;
      while (generation === playerState.run) {
        const chunk = await call("pull", { lease: started.lease, wait_ms: 1200 });
        if (generation !== playerState.run) break;
        if (chunk.pcm) {
          const raw = Uint8Array.from(atob(chunk.pcm), (c) => c.charCodeAt(0));
          const view = new DataView(raw.buffer);
          let buf = audio.createBuffer(1, raw.length / 2, chunk.sample_rate);
          let data = buf.getChannelData(0);
          for (let i = 0; i < data.length; i++) data[i] = view.getInt16(i * 2, true) / 32768;
          let src = audio.createBufferSource();
          src.buffer = buf;
          src.connect(audio.destination);
          ends = Math.max(ends, audio.currentTime);
          src.start(ends);
          ends += buf.duration;
        }
        if (chunk.done) break;
      }
      if (generation === playerState.run)
        await new Promise((r) => setTimeout(r, Math.max(0, ends - audio.currentTime) * 1000));
    } finally {
      if (audio.state !== "closed") await audio.close();
      if (playerState.ctx === audio) playerState.ctx = null;
    }
  });
  return block(field("当前房间", room), actions(move, stop), listen, say, output);
}

function trainingSplits() {
  const split = (label, offset) =>
    ["busy", "free", "busy", "free"].map((scene, i) => ({
      id: `${label}-${i}`,
      group: label,
      context: { scene, period: i + offset },
      expected: scene === "busy" ? "稍后提醒" : "喝水",
    }));
  return {
    train: split("train", 0),
    validation: split("validation", 4),
    holdout: split("holdout", 8),
  };
}

async function evolution() {
  const [history, models] = await Promise.all([api("/evolution"), api("/models")]);
  const active = history.active || {};
  const reports = history.candidates.map((r) => {
    const release = active[r.kind];
    const publish = button(
      "启用候选",
      async () => {
        await api(`/evolution/${enc(r.kind)}/publish`, "POST", {
          candidate_id: r.id,
          expected_revision: release?.revision || 0,
        });
        await render();
        notice("已启用候选版本。");
      },
      "textbtn",
    );
    return node(
      "article",
      { class: "record" },
      spread(
        node("h3", {}, r.kind),
        node(
          "span",
          { class: "tag" },
          release?.candidate_id === r.id ? "已启用" : r.eligible ? "可启用" : "未达标",
        ),
      ),
      para(`${stamp(r.created_at)} · ${r.id}`),
      actions(
        button("评测报告", () => showDetails("候选评测报告", r), "textbtn"),
        r.eligible && release?.candidate_id !== r.id && state.principal.role === "owner"
          ? publish
          : null,
      ),
    );
  });
  const releases = Object.entries(active)
    .filter(([, r]) => r)
    .map(([kind, r]) =>
      node(
        "div",
        { class: "record" },
        node("h3", {}, kind),
        para(r.candidate_id || "初始版本"),
        state.principal.role === "owner" && r.history?.length
          ? button(
              "恢复上一版",
              async () => {
                await api(`/evolution/${enc(kind)}/rollback`, "POST", {
                  expected_revision: r.revision,
                });
                await render();
                notice("已恢复上一版本。");
              },
              "textbtn",
            )
          : null,
      ),
    );
  const fitted = (models.artifacts || []).map((m) => {
    const release = (models.active || []).find((x) => x.id === m.purpose);
    const current = release?.value?.version === m.version;
    return node(
      "div",
      { class: "record" },
      node("h3", {}, m.purpose),
      para(`${m.algorithm} · ${current ? "使用中" : "待启用"}`),
      actions(
        button("模型指标", () => showDetails("模型校准", m), "textbtn"),
        current
          ? null
          : button(
              "设为当前模型",
              async () => {
                await api(`/models/${enc(m.version)}/activate`, "POST", {
                  expected_revision: release?.revision || 0,
                });
                await render();
                notice("已切换模型。");
              },
              "textbtn",
            ),
      ),
    );
  });
  const splits = trainingSplits();
  const optimizer = [
    ["/evolution/search", "多代提醒策略搜索", { ...splits, generations: 2, budget: 4 }],
    [
      "/evolution/feedback/search",
      "用已接受反馈训练",
      { validation: splits.validation, holdout: splits.holdout, generations: 2, budget: 4 },
    ],
    [
      "/evolution/prompts/search",
      "改进提醒提示",
      { ...splits, seed: "稍后提醒", budget: 24 },
      "GEPA 在本地规则解释器中搜索提示，再用独立数据验证。",
    ],
    [
      "/evolution/code/evaluate",
      "评估受限规则表达式",
      {
        source: `"稍后提醒" if ctx["scene"] == "busy" else "喝水"`,
        seed: `"稍后提醒"`,
        development: splits.train,
        holdout: splits.holdout,
        runner: "expression",
      },
    ],
  ];
  const modelExample = {
    labels: ["灯光", "窗帘"],
    purpose: "设备选择",
    train: [
      { text: "打开阅读灯", label: "灯光" },
      { text: "拉开客厅窗帘", label: "窗帘" },
    ],
    validation: [
      { text: "开启书桌灯光", label: "灯光" },
      { text: "拉上卧室窗帘", label: "窗帘" },
    ],
  };
  const lab = laboratory([
    ["/models/fit", "训练并校准本地判断模型", modelExample],
    ...(state.principal.role === "owner" ? optimizer : []),
  ]);
  const refreshAfter = button("更新版本列表", render, "textbtn");
  return node(
    "div",
    { class: "columns" },
    block(
      panel("候选评测", reports.length ? reports : para("还没有候选版本。", "empty")),
      panel("已发布版本", releases.length ? releases : para("当前使用初始版本。", "empty")),
      panel("判断模型", fitted.length ? fitted : para("还没有本地训练版本。", "empty")),
    ),
    block(
      panel(
        "训练与评测",
        node("details", {}, node("summary", {}, "编辑训练数据与预算"), lab),
        refreshAfter,
      ),
      panel(
        "训练轨迹",
        button(
          "查看 Lightning 导出",
          async () => showDetails("训练轨迹", await api("/evolution/exports/lightning")),
          "textbtn",
        ),
      ),
    ),
  );
}

start();

function decisionForm() {
  const presets = [
    [
      "device_target",
      "设备消歧",
      "choice",
      "帮我打开书桌灯",
      ["书桌灯", "床头灯"],
      "从可用设备中识别请求指向的设备。",
    ],
    [
      "interruptibility",
      "提醒可打扰性",
      "bool",
      "正在开会，请稍后提醒",
      ["no", "yes"],
      "判断此刻能否打断当前活动。",
    ],
    [
      "activity_class",
      "当前活动",
      "choice",
      "书桌有人，阅读灯已打开",
      ["阅读", "休息", "外出"],
      "根据提供的情境选择活动。",
    ],
    [
      "action_suitability",
      "动作适宜度",
      "score",
      "房间无人，现在调低空调",
      ["low", "medium", "high"],
      "判断给定情境中执行动作的适宜程度。",
    ],
  ];
  const purpose = select(presets.map((p) => [p[0], p[1]])),
    text = area(""),
    choices = input(),
    privacy = select([
      ["private", "私密"],
      ["public", "可对外发送"],
    ]),
    net = node("input", { type: "checkbox" }),
    cloud = node("input", { type: "checkbox" }),
    budget = input("", "0", "number"),
    lat = input("", "1500", "number");
  budget.min = 0;
  budget.max = 100;
  budget.step = ".001";
  lat.min = 1;
  lat.max = 120000;
  const chosen = () => presets.find((p) => p[0] === purpose.value);
  function fill() {
    const p = chosen();
    text.value = p[3];
    choices.value = p[4].join(", ");
    choices.readOnly = p[2] === "bool";
  }
  purpose.onchange = fill;
  fill();
  const out = node("div");
  const request = form(
    [
      field("判断用途", purpose),
      field("判断内容", text),
      field("可选结果", choices),
      node(
        "details",
        {},
        node("summary", {}, "端云路由与预算"),
        block(
          para("提供方会先尝试本地判断。云端请求需要同时满足隐私、网络、费用与时延条件。"),
          field("内容隐私", privacy),
          node("label", { class: "check-row" }, net, "网络可用"),
          node("label", { class: "check-row" }, cloud, "允许本次使用云模型"),
          field("本次云端预算（美元）", budget),
          field("时延预算（毫秒）", lat),
        ),
      ),
    ],
    "获取判断",
    async () => {
      const p = chosen();
      const r = await api("/decisions", "POST", {
        kind: p[2],
        purpose: p[0],
        text: text.value,
        options: choices.value
          .split(/[,，]/)
          .map((v) => v.trim())
          .filter(Boolean),
        instructions: p[5],
        policy: {
          privacy: privacy.value,
          network: net.checked,
          allow_cloud: cloud.checked,
          budget_usd: Number(budget.value),
          latency_ms: Number(lat.value),
        },
      });
      const route = { clarify: "需要补充信息", cloud: "云端", local: "本地" }[r.route] || r.route;
      out.replaceChildren(
        heading("判断结果"),
        node("p", {}, r.abstained ? "需要更多上下文" : String(r.value)),
        para(`路径：${route} · 提供方：${r.provider} · ${r.elapsed_ms} ms`),
        button("依据与候选", () => showDetails("判断依据", r), "textbtn"),
      );
    },
  );
  const spatial = laboratory([
    ["/spatial/resolve", "空间指代查询", { query: "书桌灯", room: "书房" }],
  ]);
  return block(
    request,
    out,
    node("details", {}, node("summary", {}, "结合房间位置定位设备"), spatial),
  );
}

function bindingForm(d) {
  const view = input("例如：书房门口摄像头"),
    room = input("例如：书房", d.room || ""),
    bounds = input("x1, y1, x2, y2", "0.1, 0.2, 0.4, 0.6"),
    revision = input("", "0", "number");
  revision.min = 0;
  view.required = room.required = true;
  const f = form(
    [
      field("镜头名称", view),
      field("拍摄房间", room),
      field("画面边界（0–1）", bounds),
      field("已有标注修订版", revision),
    ],
    "保存镜头标注",
    async () => {
      const result = await api(`/spatial/devices/${enc(d.id)}`, "POST", {
        view_id: view.value,
        room: room.value,
        bbox: bounds.value.split(/[,，]/).map((x) => Number(x.trim())),
        expected_revision: Number(revision.value),
      });
      showDetails("镜头标注已保存", result);
    },
  );
  return node("details", {}, node("summary", {}, "标注设备在镜头中的位置"), f);
}
function chatPolicyDialog(settings, commit) {
  let privacy = select(
    [
      ["private", "私密"],
      ["public", "可对外发送"],
    ],
    settings.privacy,
  );
  let network = node("input", { type: "checkbox", checked: settings.network });
  let cloud = node("input", { type: "checkbox", checked: settings.allow_cloud });
  let budget = input("", String(settings.budget_usd), "number"),
    latency = input("", String(settings.latency_ms), "number");
  budget.min = 0;
  budget.step = ".001";
  latency.min = 1;
  latency.max = 120000;
  showDetails(
    "本轮对话设置",
    form(
      [
        field("对话隐私", privacy),
        node("label", { class: "check-row" }, network, "网络可用"),
        node("label", { class: "check-row" }, cloud, "允许本轮使用云模型"),
        field("本轮预算（美元）", budget),
        field("时延预算（毫秒）", latency),
      ],
      "应用到本次发送",
      () => {
        commit({
          privacy: privacy.value,
          network: network.checked,
          allow_cloud: cloud.checked,
          budget_usd: Number(budget.value),
          latency_ms: Number(latency.value),
        });
        $("detail").close();
      },
    ),
  );
}
