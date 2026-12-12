"use strict";
const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

const state = {
  tab: "home",
  room: null,
  epoch: 0,
  sessionGeneration: 0,
  eventCursor: 0,
  overview: null,
  devices: [],
  memory: [],
  messages: [],
  restoredVoiceHistory: false,
  principal: null,
  voice: null,
  liveMic: null,
  playback: null,
  polling: false,
  refreshHome: null,
  voiceHandoff: false,
  voiceSpeak: false,
  experiment: {},
  chatDrawerOpen: false,
  activeScene: null,
  sceneRunning: null,
  deviceReceiptState: {},
  cardIndex: 0,
  chatPolicy: {
    privacy: "private",
    network: false,
    allow_cloud: false,
    budget_usd: 0,
    latency_ms: 4000,
  },
};

const menus = [
  ["home", "home", "家庭概览"],
  ["tasks", "tasks", "任务与技能"],
  ["memory", "memory", "家庭记忆"],
  ["tools", "tools", "智能工具"],
  ["evolution", "evolution", "进化记录"],
  ["events", "events", "活动记录"],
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
  reply: "助手回复",
  device: "设备回执",
  multi_device: "联动回执",
  clarify: "需要确认",
  safety_confirm: "安全门控待确认",
};

const eventNames = {
  "device.completed": "设备回执已完成",
  "device.failed": "设备操作未确认",
  "device.manual_override": "90秒内人工覆盖纠偏",
  "skill.learned": "学会新技能",
  "skill.synthesized_promoted": "晋升自动发现技能",
  "task.progress": "任务步骤推进",
  "task.pause": "暂停任务",
  "task.resume": "恢复任务",
  "task.cancel": "取消任务",
  "chat.model": "对话模型规划",
  "assistant.reply": "家庭助手应答",
  "memory.corrected": "更新家庭记忆",
  "memory.undone": "撤销记忆修改",
  "decision.made": "完成类型化判断",
  "reminder.proposed": "生成主动建议",
  "reminder.feedback": "记录建议反馈",
  "evolution.auto_rolled_back": "触发异常自动熔断回滚",
  "household.context_changed": "家庭外部情境更新",
  "household.energy.replanned": "重排家庭用电计划",
};

const providers = {
  laya: "本地语义教师 (Laya)",
  jev: "云端类型化判断 (Jev)",
  audio: "本地声音感知 (CLAP)",
  vision: "视觉空间定位 (Qwen3-VL)",
  speech: "流式本地语音 (Sherpa)",
  home_assistant: "Home Assistant 物理网关",
  chat_model: "自然对话规划器",
};

const operatorLabels = {
  single_categorical: "单特征分类规则",
  pair_interaction: "双特征联合交互",
  numeric_threshold: "连续数值阈值切分",
  hybrid_compound: "分类×数值混合合取",
  rule_refinement: "错例驱动规则精炼",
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

function svgEl(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null && v !== false) el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c != null)
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Line icon set (24px grid, 1.7 stroke): crisp, theme-colourable glyphs.
const ICONS = {
  home: "M3.5 11 12 4l8.5 7M5.5 9.8V19a1 1 0 0 0 1 1h3.5v-5h4v5h3.5a1 1 0 0 0 1-1V9.8",
  tasks: "M9 6h11M9 12h11M9 18h11M4 6.2l1 1 1.8-2M4 12.2l1 1 1.8-2M4 18.2l1 1 1.8-2",
  memory: "M5 5.5A1.5 1.5 0 0 1 6.5 4H18v14H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H18M9 8h5M9 11.5h5",
  tools: "M12 3.5l1.6 3 3.3-.7.7 3.3 3 1.6-2 2.7 1 3.2-3.3.8-1.4 3-2.9-1.7-2.9 1.7-1.4-3-3.3-.8 1-3.2-2-2.7 3-1.6.7-3.3 3.3.7zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  evolution: "M20 12a8 8 0 1 1-2.6-5.9M20 4.5v4h-4M12 8v4.3l2.7 1.7",
  events: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 7.5V12l3 2",
  light: "M9.5 18h5M10 21h4M12 3.5a5.5 5.5 0 0 0-3.4 9.8c.6.5.9 1.1.9 1.7V16h5v-1c0-.6.3-1.2.9-1.7A5.5 5.5 0 0 0 12 3.5z",
  climate: "M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5",
  cover: "M4 4.5h16M5.5 4.5V20M18.5 4.5V20M8 8h8M8 11.5h8M8 15h8",
  fan: "M12 12.5a1.2 1.2 0 1 0 0-.01M12 11c-3-.3-4.5-3-3.2-5.5 1.3-2.3 4.6-1.5 4.2 1.2M13 12.8c1.6 2.6.4 5.6-2.2 6.2-2.6.6-3.9-2.3-2-4M10.6 11.4c-2.8 1.1-5.8-.1-6.3-2.7",
  media_player: "M5 9.5v5h3.5L13 18.5v-13L8.5 9.5zM16.5 9a4 4 0 0 1 0 6M18.8 6.5a7.5 7.5 0 0 1 0 11",
  lock: "M6.5 11h11a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V12a1 1 0 0 1 1-1zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2",
  switch: "M12 3.5v8M7 6.8a7 7 0 1 0 10 0",
  sensor: "M4 13c2-4 4.5-6 8-6s6 2 8 6M7 16c1.3-2 3-3 5-3s3.7 1 5 3M12 19.5h.01",
  person: "M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5 20c.5-3.6 3.2-5.5 7-5.5s6.5 1.9 7 5.5",
  sun: "M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  film: "M4.5 6h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM7.5 6v12M16.5 6v12M3.5 10h4M16.5 10h4M3.5 14h4M16.5 14h4",
  moon: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z",
  door: "M6.5 20.5V4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M4 20.5h16M14 12h.01",
  spark: "M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8zM18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z",
  map: "M9 5 4 7v12l5-2 6 2 5-2V5l-5 2zM9 5v12M15 7v12",
  cube: "M12 3.5 19.5 8v8L12 20.5 4.5 16V8zM4.5 8 12 12.5 19.5 8M12 12.5v8",
  plus: "M12 5v14M5 12h14",
  mic: "M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20",
  stop: "M7.5 7.5h9v9h-9z",
  send: "M5 12h13M13 6.5 18.5 12 13 17.5",
  chat: "M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h-.5A2.5 2.5 0 0 1 4 12.5z",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 4.5V9h-4.5",
  swap: "M5 8h13l-3-3M19 16H6l3 3",
  drop: "M12 3.5c3.5 4.2 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2-5.8 5.5-10z",
  thermo: "M10 14.5V5.5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z",
  bolt: "M13 3 5.5 13.5H11L10 21l7.5-10.5H12z",
};
function ico(name, size = 22) {
  return svgEl("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
    "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", class: "ico", "aria-hidden": "true" },
    svgEl("path", { d: ICONS[name] || ICONS.spark }));
}

const block = (...c) => node("div", { class: "stack" }, c);
const heading = (t) => node("h2", {}, t);
const para = (t, cls = "meta") => node("p", { class: cls }, t);
const actions = (...c) => node("div", { class: "actions" }, c);
const spread = (...c) => node("div", { class: "spread" }, c);
const panel = (title, ...c) => node("section", { class: "panel" }, heading(title), c);

function field(label, ctrl) {
  ctrl.setAttribute("aria-label", label);
  return node("label", {}, label, ctrl);
}

const input = (placeholder = "", value = "", type = "text") =>
  node("input", { type, placeholder, value });

function area(value = "", cls = "") {
  const x = node("textarea", { class: cls });
  x.value = value;
  return x;
}

function select(items, active) {
  const e = node("select");
  for (const item of items) {
    const [value, title] = Array.isArray(item) ? item : [item, item];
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
  state.liveMic?.release();
  state.playback?.close();
  Object.assign(state, {
    overview: null,
    devices: [],
    memory: [],
    messages: [],
    restoredVoiceHistory: false,
    principal: null,
    voice: null,
    liveMic: null,
    playback: null,
    refreshHome: null,
    voiceHandoff: false,
    voiceSpeak: false,
    experiment: {},
    chatDrawerOpen: false,
    activeScene: null,
    sceneRunning: null,
    deviceReceiptState: {},
    chatPolicy: {privacy:"private", network:false, allow_cloud:false, budget_usd:0, latency_ms:4000},
    room: null,
    eventCursor: 0,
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
  const b = node("button", { type: "button", class: cls, ...attrs }, title);
  b.addEventListener("click", () => perform(b, fn));
  return b;
}

function form(fields, label, fn) {
  const submit = node("button", { type: "submit", class: "primary" }, label);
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
  $("nav").replaceChildren(
    ...menus.map(([id, icon, title]) =>
      button(
        [node("span", { class: "nav-icon", "aria-hidden": "true" }, ico(icon, 20)), node("span", { class: "nav-label" }, title)],
        () => go(id),
        "nav-item",
        { "aria-current": state.tab === id ? "page" : null, "aria-label": title },
      ),
    ),
  );
}

async function go(id) {
  if (state.tab !== id) await interruptHomeVoice();
  state.tab = id;
  history.replaceState(null, "", id === "home" ? location.pathname : "#" + id);
  notice();
  await render();
  window.scrollTo({ top: 0 });
}

function summarizeEvent(e) {
  const p = e.payload || {};
  if (e.kind === "device.completed") {
    const label = { status: "状态", brightness: "亮度", temperature: "温度", position: "开度", percentage: "风速", volume_level: "音量", hvac_mode: "模式" };
    const name = state.devices.find((d) => d.id === p.device)?.name || p.device;
    return `${name} → ${Object.entries(p.desired || {})
      .map(([k, v]) => `${label[k] || k} ${v}`)
      .join("，")}`;
  }
  if (e.kind === "device.manual_override")
    return `${p.device}（${p.latency_s}s 内由人工改写）`;
  if (e.kind === "evolution.auto_rolled_back")
    return `${p.kind} 负反馈率 ${Math.round((p.bad_rate || 0) * 100)}%，已回滚`;
  if (e.kind === "memory.corrected") return `键「${p.key}」修订 ${p.revision}`;
  return "";
}

function timeline(rows) {
  if (!rows.length) return para("还没有活动记录。", "empty");
  return node(
    "div",
    { class: "timeline" },
    rows.map((e) => {
      const brief = summarizeEvent(e);
      return node(
        "div",
        { class: "record" },
        node("small", {}, stamp(e.created_at)),
        node("h3", {}, eventNames[e.kind] || e.kind),
        brief ? para(brief) : null,
        button("查看证据", () => showDetails("活动证据", e), "textbtn", {
          "aria-label": `查看活动 ${e.id} 的证据`,
        }),
      );
    }),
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
  document.body.classList.toggle("is-home", state.tab === "home");
  $("title").textContent = menus.find((x) => x[0] === state.tab)[2];
  $("page").setAttribute("aria-busy", "true");
  try {
    const ov = await api("/overview");
    if (ticket !== state.epoch) return;
    state.overview = ov;
    if (!state.restoredVoiceHistory) {
      state.messages = ov.events.filter(event =>
        event.kind === "assistant.reply" && event.payload?.request_id?.startsWith("voice.") &&
        event.payload.answer && typeof event.payload.text === "string"
      ).slice(-24).map(event => ({
        text: event.payload.text,
        result: event.payload.answer,
        at: event.created_at,
        resolved: "历史语音回执",
      }));
      state.restoredVoiceHistory = true;
    }
    if (ov.events?.length) state.eventCursor = Math.max(state.eventCursor, ov.events.at(-1).id);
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
        state.devices = await api("/devices");
        content = toolsPage();
        break;
      case "evolution":
        content = await evolution();
        break;
    }
    if (ticket === state.epoch) {
      $("page").replaceChildren(content);
      state.refreshHome = content.refreshHome || null;
    }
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

async function pollLiveEvents() {
  if (
    state.polling ||
    document.visibilityState !== "visible" ||
    !state.principal
  )
    return;
  const epoch = state.epoch;
  state.polling = true;
  try {
    const rows = await api(`/events?since=${state.eventCursor}&limit=100`);
    if (rows.length && state.epoch === epoch) {
      if (state.tab === "home" && state.refreshHome) {
        const devices = await api("/devices");
        if (state.epoch !== epoch) return;
        state.refreshHome(rows, devices);
      } else {
        state.overview.events = [...state.overview.events, ...rows].slice(-100);
      }
      state.eventCursor = rows.at(-1).id;
    }
  } catch {
    // Ignore transient background poll errors.
  } finally {
    state.polling = false;
  }
}

async function eventPage() {
  let cursor = 0;
  let filter = "all";
  const records = [];
  const list = block();
  const stats = block();
  const more = button("加载更多", load);

  const cats = [
    ["all", "全部动态"],
    ["device", "设备控制"],
    ["voice", "语音与对话"],
    ["system", "自动化与提醒"],
  ];

  function matchCat(ev) {
    if (filter === "all") return true;
    const k = ev.kind || "";
    if (filter === "device") return k.startsWith("device.");
    if (filter === "voice") return k.startsWith("assistant.") || k.startsWith("voice.");
    return !k.startsWith("device.") && !k.startsWith("assistant.") && !k.startsWith("voice.");
  }

  function redraw() {
    const filtered = records.filter(matchCat).slice().reverse();
    list.replaceChildren(
      filtered.length ? timeline(filtered) : para("该分类下暂无动态。", "empty"),
    );
    const devCount = records.filter((e) => (e.kind || "").startsWith("device.")).length;
    const voiceCount = records.filter((e) => (e.kind || "").startsWith("assistant.") || (e.kind || "").startsWith("voice.")).length;
    stats.replaceChildren(
      node("div", { class: "kpi-mini-grid" },
        node("div", { class: "kpi-mini" }, node("b", {}, String(records.length)), node("small", {}, "总记录")),
        node("div", { class: "kpi-mini" }, node("b", {}, String(devCount)), node("small", {}, "设备执行")),
        node("div", { class: "kpi-mini" }, node("b", {}, String(voiceCount)), node("small", {}, "语音对话")),
      ),
    );
  }

  async function load() {
    const rows = await api(`/events?since=${cursor}&limit=100`);
    records.push(...rows);
    if (rows.length) cursor = rows.at(-1).id;
    redraw();
    if (rows.length < 100) more.hidden = true;
  }

  const filterBtns = cats.map(([id, label]) =>
    button(label, () => {
      filter = id;
      filterBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(cats[i][0] === id)));
      redraw();
    }, "filter-chip", { "aria-pressed": String(id === "all") }),
  );

  await load();
  return node(
    "div",
    { class: "layout-sidebar" },
    panel("动态筛选", stats, node("div", { class: "filter-stack" }, ...filterBtns)),
    panel("家庭时间线", list, more),
  );
}

function start() {
  const now = new Date();
  $("date").textContent = now.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  const tick = () => {
    $("clock").textContent = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  };
  tick();
  setInterval(tick, 30000);
  $("refresh").onclick = () => render();
  setupAmbientVoice();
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
    const b = e.submitter;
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
  setInterval(() => void pollLiveEvents(), 6000);
  const hashTab = location.hash.slice(1);
  if (menus.some((m) => m[0] === hashTab)) state.tab = hashTab;
  void render();
}

async function sendChatTurn(text, extra = {}, previous = null) {
  const trimmed = text.trim();
  if (!trimmed) return;
  const result = await api("/chat", "POST", {
    text: trimmed,
    room: state.room || "",
    request_id: uid(),
    policy: state.chatPolicy,
    ...extra,
  });
  if (previous) previous.resolved = extra.cancel_approval_token ? "已取消" : "已处理";
  const feedbackId = previous?.result.clarification_id || previous?.feedbackId;
  const turn = addChatResult(trimmed, result);
  state.chatDrawerOpen = true;
  turn.feedbackId = feedbackId;
  await render();
  if (feedbackId && result.receipt?.status === "succeeded") await clarifyFeedback(turn, feedbackId, "accepted");
}

async function clarifyFeedback(turn, id, outcome) {
  try {
    await api(`/clarifications/${enc(id)}/feedback`, "POST", {outcome});
    delete turn.pendingFeedback;
  } catch (error) {
    turn.pendingFeedback = {id, outcome};
    notice("回执已保留，澄清反馈暂未保存：" + error.message, true);
    await render();
  }
}

function addChatResult(text, result) {
  const turn = { text, result, at: new Date().toISOString() };
  state.messages.push(turn);
  if (state.messages.length > 24) state.messages.shift();
  return turn;
}

async function interruptHomeVoice() {
  const active = state.liveMic || state.playback;
  if (!active) return;
  state.liveMic = state.playback = null;
  active.release?.();
  active.close?.();
  await api(active.path, "POST", { action: "interrupt", lease: active.lease });
}

async function playReply(path, lease, onDone) {
  const ctx = new AudioContext();
  let cancelled = false;
  const player = { path, lease, close() {
    cancelled = true;
    if (ctx.state !== "closed") void ctx.close().catch(() => {});
  } };
  state.playback = player;
  try {
    await ctx.resume();
    let ends = ctx.currentTime;
    while (!cancelled) {
      const chunk = await api(path, "POST", { action: "pull", lease, wait_ms: 1000 });
      if (cancelled) break;
      if (chunk.speech_status === "failed") {
        notice("朗读未完成。" + (chunk.speech_error || ""), true);
        break;
      }
      if (chunk.pcm) {
        const raw = Uint8Array.from(atob(chunk.pcm), c => c.charCodeAt(0));
        const view = new DataView(raw.buffer);
        const buffer = ctx.createBuffer(1, raw.length / 2, chunk.sample_rate);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(2 * i, true) / 32768;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        ends = Math.max(ends, ctx.currentTime);
        source.start(ends);
        ends += buffer.duration;
      }
      if (chunk.done) break;
      if (ends - ctx.currentTime > .5) await new Promise(done => setTimeout(done, 250));
    }
    if (!cancelled) await new Promise(done => setTimeout(done, Math.max(0, ends - ctx.currentTime) * 1000));
  } finally {
    player.close();
    if (state.playback === player) {
      state.playback = null;
      onDone?.();
    }
  }
}

async function toggleLiveMic(micBtn, chatInput) {
  if (state.liveMic) {
    const handle = state.liveMic;
    state.liveMic = null;
    $("stop-voice").hidden = true;
    micBtn.classList.remove("recording");
    micBtn.textContent = "语音";
    const final = await handle.finish();
    chatInput.value = final.transcript || "";
    if (final.answer) {
      addChatResult(final.transcript, final.answer);
      state.chatDrawerOpen = true;
      if (final.speech_status === "failed") {
        notice("朗读未完成，助手回执已保留。" + (final.speech_error || ""), true);
      } else if (final.status === "speaking" && final.lease) {
        notice();
        void playReply(handle.path, final.lease, () => {
          const control = $("stop-voice");
          if (control) control.hidden = true;
        }).catch(e => notice(e.message, true));
      } else {
        notice();
      }
      await render();
    } else {
      notice(final.transcript ? "识别完成，可修改文字后发送。" : "未识别到语音。");
    }
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) throw Error("当前浏览器无法采集麦克风。");
  if (state.playback) await interruptHomeVoice();
  const ticket = state.epoch;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  let ctx, source, processor, started;
  const path = "/voice/" + enc(uid());
  function release() {
    if (processor) processor.onaudioprocess = null;
    processor?.disconnect();
    source?.disconnect();
    stream.getTracks().forEach(track => track.stop());
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
  }
  try {
    if (state.epoch !== ticket) { release(); return; }
    ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.resume();
    if (ctx.sampleRate !== 16000) throw Error("当前音频输入无法提供 16 kHz 采样。");
    source = ctx.createMediaStreamSource(stream);
    processor = ctx.createScriptProcessor(4096, 1, 1);
    started = await api(path, "POST", {
      action: "start", room: state.room || "home", entities: state.devices.map(d => d.name).slice(0, 64),
    });
    if (state.epoch !== ticket) {
      release();
      await api(path, "POST", {action: "interrupt", lease: started.lease});
      return;
    }
    const { lease } = started;
    let uploading = Promise.resolve(), failed, queued = 0;
    processor.onaudioprocess = ev => {
      if (failed) return;
      if (++queued > 16) { failed = Error("语音上传过慢，请重新录制。"); release(); return; }
      const samples = ev.inputBuffer.getChannelData(0);
      const bytes = new Uint8Array(samples.length * 2);
      const view = new DataView(bytes.buffer);
      samples.forEach((v, i) => view.setInt16(i * 2, Math.round(Math.min(1, Math.max(-1, v)) * 32767), true));
      uploading = uploading.then(async () => {
        if (failed || state.liveMic !== handle && !finishing) return;
        const r = await api(path, "POST", {action: "audio", lease, sample_rate: 16000, pcm: bytes64(bytes)});
        if (r.transcript && state.liveMic === handle) chatInput.value = r.transcript;
      }).catch(error => { failed = error; release(); notice(error.message, true); }).finally(() => queued--);
    };
    let finishing = false;
    const handle = { path, lease, release, async finish() {
      finishing = true;
      release();
      await uploading;
      if (failed) { await api(path, "POST", {action: "interrupt", lease}); throw failed; }
      return api(path, "POST", {
        action: "end", lease, handoff: state.voiceHandoff, speak: state.voiceHandoff && state.voiceSpeak,
        policy: state.chatPolicy, request_id: uid(),
      });
    } };
    state.liveMic = handle;
    source.connect(processor);
    processor.connect(ctx.destination);
    micBtn.classList.add("recording");
    micBtn.textContent = "结束";
    $("stop-voice").textContent = "放弃本次录音";
    $("stop-voice").hidden = false;
    notice("正在拾音。点击结束完成识别，或打断以丢弃本次输入。");
  } catch (error) { release(); throw error; }
}

// Hands-free ambient silent voice guard: passive local wake-word ("小家" / "HomeMind")
// with Web Speech API + Web Audio local RMS VAD fallback to HomeMind's offline Vosk ASR.
function setupAmbientVoice() {
  const btn = $("ambient-voice");
  const label = $("ambient-label");
  if (!btn || !label) return;

  const WAKE_RE = /(?:你好|嘿|嗨|喂)?(?:小家|管家|homemind|home\s*mind)[，,。、\s]*(.*)/i;
  let active = false;
  let rec = null;
  let vadCleanup = null;
  let armedUntil = 0;
  let busy = false;

  function setUi(mode, text) {
    btn.setAttribute("aria-pressed", String(active));
    btn.classList.toggle("is-listening", active && mode === "listen");
    btn.classList.toggle("is-hearing", active && mode === "hear");
    label.textContent = text;
  }

  async function handleSpoken(raw) {
    const text = (raw || "").trim();
    if (!text || busy || state.playback || state.liveMic) return;
    let cmd = "";
    const m = text.match(WAKE_RE);
    if (m) {
      cmd = (m[1] || "").trim();
      if (!cmd) {
        armedUntil = Date.now() + 7000;
        setUi("hear", "我在听，请直接说…");
        notice("小家已唤醒，请直接说出指令。");
        return;
      }
    } else if (Date.now() < armedUntil) {
      cmd = text;
      armedUntil = 0;
    } else {
      return;
    }
    busy = true;
    setUi("hear", "正在执行：" + cmd.slice(0, 10));
    try {
      await sendChatTurn(cmd);
    } catch (e) {
      notice(e.message, true);
    } finally {
      busy = false;
      if (active) setUi("listen", "聆听中 · 叫“小家”");
    }
  }

  async function startVadFallback() {
    if (!navigator.mediaDevices?.getUserMedia) throw Error("当前浏览器不支持麦克风监听。");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    let chunks = [], speaking = false, speechMs = 0, silenceMs = 0;

    async function flushUtterance(pcmChunks) {
      if (!pcmChunks.length || busy) return;
      const total = pcmChunks.reduce((s, a) => s + a.length, 0);
      const merged = new Int16Array(total);
      let off = 0;
      for (const a of pcmChunks) { merged.set(a, off); off += a.length; }
      const path = "/voice/" + enc(uid());
      try {
        const started = await api(path, "POST", {
          action: "start", room: state.room || "home", entities: state.devices.map((d) => d.name).slice(0, 64),
        });
        const bytes = new Uint8Array(merged.buffer);
        await api(path, "POST", { action: "audio", lease: started.lease, sample_rate: 16000, pcm: bytes64(bytes) });
        const fin = await api(path, "POST", { action: "end", lease: started.lease, handoff: false, speak: false, request_id: uid() });
        if (fin.transcript) await handleSpoken(fin.transcript);
      } catch { /* silent background retry */ }
    }

    proc.onaudioprocess = (ev) => {
      if (!active || busy || state.playback || state.liveMic) return;
      const f32 = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < f32.length; i++) sum += f32[i] * f32[i];
      const rms = Math.sqrt(sum / f32.length);
      const durMs = (f32.length / ctx.sampleRate) * 1000;
      if (rms > 0.024) {
        speaking = true;
        silenceMs = 0;
        speechMs += durMs;
        const i16 = new Int16Array(f32.length);
        for (let i = 0; i < f32.length; i++) i16[i] = Math.round(Math.max(-1, Math.min(1, f32[i])) * 32767);
        chunks.push(i16);
        if (chunks.length > 28) chunks.shift();
        setUi("hear", "检测到人声…");
      } else if (speaking) {
        silenceMs += durMs;
        if (silenceMs > 850) {
          const captured = speechMs >= 320 ? chunks : [];
          chunks = []; speaking = false; speechMs = 0; silenceMs = 0;
          if (active) setUi("listen", "聆听中 · 叫“小家”");
          if (captured.length) void flushUtterance(captured);
        }
      }
    };
    source.connect(proc);
    proc.connect(ctx.destination);
    vadCleanup = () => {
      proc.onaudioprocess = null;
      proc.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
    };
  }

  async function startGuard() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    active = true;
    setUi("listen", "聆听中 · 叫“小家”");
    if (SR) {
      rec = new SR();
      rec.lang = "zh-CN";
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const res = ev.results[ev.results.length - 1];
        if (res?.isFinal && res[0]?.transcript) void handleSpoken(res[0].transcript);
      };
      rec.onerror = (ev) => {
        if (ev.error === "not-allowed") {
          stopGuard();
          notice("麦克风权限未开启，无法启用静默语音守护。", true);
        }
      };
      rec.onend = () => {
        if (active && rec) {
          setTimeout(() => { if (active && rec) try { rec.start(); } catch {} }, 350);
        }
      };
      try { rec.start(); } catch { stopGuard(); }
    } else {
      try {
        await startVadFallback();
      } catch (e) {
        stopGuard();
        notice(e.message, true);
      }
    }
  }

  function stopGuard() {
    active = false;
    armedUntil = 0;
    if (rec) { try { rec.onend = null; rec.stop(); } catch {} rec = null; }
    if (vadCleanup) { vadCleanup(); vadCleanup = null; }
    setUi("off", "静默语音");
  }

  btn.onclick = () => (active ? stopGuard() : void startGuard());
}

// Brookfield isometric architectural stage: 14 rooms mapped to Perspective.webp with
// live sensor/device overlays, adaptive neighbor-grid clustering, and room-level scenes.
const BROOKFIELD_STAGE_ROOMS = [
  { id: "bf_ensuite", name: "主卫", stop: "ensuite", img: "/assets/brookfield/Bath.webp", x: 21.5, y: 21.8, planned: 21 },
  { id: "bf_closet", name: "衣帽间", stop: "closet", img: "/assets/brookfield/Wardrobe.webp", x: 11.4, y: 47.4, planned: 8 },
  { id: "bf_suite", name: "套间前室", stop: "suite", img: "/assets/brookfield/Bedroom.webp", x: 26.6, y: 39.8, planned: 3 },
  { id: "bf_master", name: "主卧", stop: "master", img: "/assets/brookfield/Bedroom.webp", x: 21.6, y: 56.6, planned: 17, aliases: ["卧室"] },
  { id: "bf_study", name: "书房", stop: "study", img: "/assets/brookfield/Library.webp", x: 41.2, y: 29.8, planned: 16 },
  { id: "bf_guest", name: "次卧", stop: "guest", img: "/assets/brookfield/Bedroom.webp", x: 40.4, y: 61.5, planned: 19 },
  { id: "bf_bath", name: "客卫", stop: "bath", img: "/assets/brookfield/Bath.webp", x: 53.5, y: 34.4, planned: 15, aliases: ["卫生间"] },
  { id: "bf_hall", name: "过道", stop: "hall", img: "/assets/brookfield/Hearth.webp", x: 53.8, y: 50.2, planned: 7 },
  { id: "bf_garden", name: "休闲阳台", stop: "garden", img: "/assets/brookfield/Parlor.webp", x: 46.8, y: 83.2, planned: 8, aliases: ["阳台"] },
  { id: "bf_laundry", name: "洗衣阳台", stop: "laundry", img: "/assets/brookfield/Kitchen.webp", x: 69.5, y: 23.2, planned: 13 },
  { id: "bf_dining", name: "餐厅", stop: "dining", img: "/assets/brookfield/Kitchen.webp", x: 67.2, y: 39.2, planned: 14 },
  { id: "bf_living", name: "客厅", stop: "living", img: "/assets/brookfield/Parlor.webp", x: 59.5, y: 69.5, planned: 30 },
  { id: "bf_foyer", name: "玄关", stop: "foyer", img: "/assets/brookfield/Hearth.webp", x: 76.8, y: 57.5, planned: 16 },
  { id: "bf_kitchen", name: "厨房", stop: "kitchen", img: "/assets/brookfield/Kitchen.webp", x: 86.2, y: 43.2, planned: 33 },
];

const ROOM_PIN_PRESETS = {
  "climate.living": { x: 46, y: 28, label: "空调" },
  "cover.living": { x: 82, y: 38, label: "窗帘" },
  "media_player.living": { x: 64, y: 58, label: "音响" },
  "fan.living": { x: 26, y: 46, label: "风扇" },
  "sensor.temperature_living": { x: 18, y: 26, label: "温度计" },
  "sensor.humidity_living": { x: 18, y: 68, label: "湿度计" },
  "sensor.occupancy": { x: 78, y: 70, label: "人体传感" },
  "light.desk": { x: 46, y: 52, label: "书桌灯" },
  "light.bed": { x: 34, y: 48, label: "床头灯" },
  "lock.front": { x: 54, y: 50, label: "入户门锁" },
};

function clusterStageRooms(items, widthPx, mode = "auto") {
  let cellX = 0, cellY = 0;
  if (mode === "merge") {
    cellX = 22; cellY = 24;
  } else if (mode === "auto") {
    if (widthPx < 520) { cellX = 30; cellY = 32; }
    else if (widthPx < 760) { cellX = 18; cellY = 20; }
  }
  if (!cellX) return items.map((r) => ({ members: [r], x: r.x, y: r.y }));
  const buckets = new Map();
  for (const r of items) {
    const key = `${Math.floor(r.x / cellX)}:${Math.floor(r.y / cellY)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }
  return [...buckets.values()].map((members) => ({
    members,
    x: members.reduce((s, m) => s + m.x, 0) / members.length,
    y: members.reduce((s, m) => s + m.y, 0) / members.length,
  }));
}

const HOUSEHOLD_SCENES = [
  {
    id: "home", icon: "sun", tone: "warm", title: "回家模式", desc: "开灯 · 舒适温度 · 开窗帘",
    plan: (ds) => ds.flatMap((d) =>
      d.type === "light" ? [[d, { status: "开", brightness: 80 }]]
      : d.type === "climate" ? [[d, { status: "开", temperature: 25 }]]
      : d.type === "cover" ? [[d, { status: "开" }]] : []),
  },
  {
    id: "movie", icon: "film", tone: "indigo", title: "影院模式", desc: "调暗灯光 · 关窗帘 · 开影音",
    plan: (ds) => ds.flatMap((d) =>
      d.type === "light" ? [[d, { status: "开", brightness: 20 }]]
      : d.type === "cover" ? [[d, { status: "关" }]]
      : d.type === "media_player" ? [[d, { status: "开" }]] : []),
  },
  {
    id: "sleep", icon: "moon", tone: "violet", title: "晚安模式", desc: "关灯 · 窗帘合拢 · 睡眠温度",
    plan: (ds) => ds.flatMap((d) =>
      ["light", "fan", "media_player", "cover"].includes(d.type) ? [[d, { status: "关" }]]
      : d.type === "climate" && d.state?.status === "开" ? [[d, { temperature: 26 }]] : []),
  },
  {
    id: "away", icon: "door", tone: "slate", title: "离家模式", desc: "关闭全屋电器 · 节能",
    plan: (ds) => ds.flatMap((d) =>
      ["light", "climate", "fan", "switch", "media_player", "cover"].includes(d.type)
        ? [[d, { status: "关" }]] : []),
  },
];

const DEVICE_OK = ["succeeded", "completed"];

function setReceipt(id, phase, text) {
  const at = Date.now();
  state.deviceReceiptState[id] = { phase, text, at };
  if (phase !== "pending") {
    setTimeout(() => {
      if (state.deviceReceiptState[id]?.at !== at) return;
      delete state.deviceReceiptState[id];
      document.querySelectorAll(`.receipt-pill[data-dev="${CSS.escape(id)}"]`).forEach((el) => {
        el.className = "receipt-pill";
        el.textContent = "";
      });
    }, 6000);
  }
}

async function runHouseholdScene(scene) {
  if (state.sceneRunning) return;
  const plan = scene.plan(state.devices.filter((d) => d.available !== false));
  if (!plan.length) throw Error("当前没有可执行「" + scene.title + "」的授权设备。");
  state.sceneRunning = scene.id;
  let ok = 0;
  let bad = 0;
  try {
    for (const [i, [d, desired]] of plan.entries()) {
      notice(`${scene.title}：${i + 1}/${plan.length} ${d.name}…`);
      setReceipt(d.id, "pending", "执行中…");
      try {
        const r = await api(`/devices/${enc(d.id)}/actions`, "POST", { request_id: uid(), desired });
        if (DEVICE_OK.includes(r.status)) {
          ok++;
          setReceipt(d.id, "confirmed", "已确认 ✓");
        } else {
          bad++;
          setReceipt(d.id, "failed", r.approval_token ? "需安全确认" : phases[r.status] || "未确认");
        }
      } catch (e) {
        bad++;
        setReceipt(d.id, "failed", "未完成");
      }
    }
    state.activeScene = scene.id;
  } finally {
    state.sceneRunning = null;
  }
  await render();
  notice(`${scene.title}：${ok} 台已确认${bad ? `，${bad} 台未确认` : ""}`, bad > 0);
}

async function runLearnedSkill(s) {
  if (Object.keys(s.value.parameters || {}).length) return skillRun(s);
  const t = await api(`/skills/${enc(s.id)}/runs`, "POST", {
    request_id: uid(), parameters: {}, expected_revision: s.revision,
  });
  if (t?.id && t.value?.status === "ready")
    await api(`/tasks/${enc(t.id)}/run`, "POST", { expected_revision: t.revision });
  await render();
  notice(`已执行技能「${s.value.name}」。`);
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
  const isOn = (d) => d.state?.status === "开" || d.state?.status === "locked";
  const rooms = [...new Set([...layout.value.rooms.map((r) => r.name), ...state.devices.map(roomOf)])];
  if (state.room && !rooms.includes(state.room) && !BROOKFIELD_STAGE_ROOMS.some((r) => r.name === state.room)) state.room = null;
  const roomIcon = (n) => /卧|睡/.test(n) ? "moon" : /玄关|门/.test(n) ? "door" : /书|工作/.test(n) ? "memory" : /客厅|厅/.test(n) ? "sun" : "home";

  // ---- hero: Brookfield isometric architectural main stage + room scene ----
  const hero = node("section", { class: "bf-stage" });
  state.stageGridMode = state.stageGridMode || "auto";
  let stageResizeObs = null;
  let openClusterKey = null;

  function devicesForStageRoom(roomCfg) {
    const names = [roomCfg.name, ...(roomCfg.aliases || [])];
    return state.devices.filter((d) => names.includes(roomOf(d)));
  }

  function findStageRoom(roomName) {
    if (!roomName) return null;
    return BROOKFIELD_STAGE_ROOMS.find((r) => r.name === roomName || (r.aliases || []).includes(roomName)) || null;
  }

  function sensorReadout(ds) {
    const t = ds.find((d) => d.type === "sensor" && d.state?.temperature != null)?.state.temperature;
    const h = ds.find((d) => d.type === "sensor" && d.state?.humidity != null)?.state.humidity;
    const occ = ds.find((d) => d.type === "sensor" && d.state?.occupied != null)?.state.occupied;
    const parts = [];
    if (t != null) parts.push(`${t}°C`);
    if (h != null) parts.push(`${Math.round(h)}%`);
    if (occ === true) parts.push("有人");
    return parts.join(" · ");
  }

  function buildHero() {
    if (stageResizeObs) { stageResizeObs.disconnect(); stageResizeObs = null; }
    const ds = state.devices;
    const h = new Date().getHours();
    const greet = h < 5 ? "夜深了" : h < 11 ? "早上好" : h < 14 ? "中午好" : h < 18 ? "下午好" : "晚上好";
    const temp = ds.find((d) => d.type === "sensor" && d.state?.temperature != null)?.state.temperature;
    const hum = ds.find((d) => d.type === "sensor" && d.state?.humidity != null)?.state.humidity;
    const onCount = ds.filter(isOn).length;
    const metric = (val, label) => node("div", { class: "bf-metric" }, node("b", {}, val), node("small", {}, label));

    const activeRoom = findStageRoom(state.room);
    if (state.room) {
      const roomImg = activeRoom ? activeRoom.img : "/assets/brookfield/Parlor.webp";
      const roomStop = activeRoom ? activeRoom.stop : brookfieldStopFor(state.room);
      const roomDevs = activeRoom ? devicesForStageRoom(activeRoom) : ds.filter((d) => roomOf(d) === state.room);
      const roomSensor = sensorReadout(roomDevs);
      hero.className = "bf-stage is-room";

      const pins = roomDevs.map((d, idx) => {
        const preset = ROOM_PIN_PRESETS[d.id];
        const px = preset ? preset.x : 22 + (idx % 3) * 28;
        const py = preset ? preset.y : 36 + Math.floor(idx / 3) * 26;
        const label = preset ? preset.label : d.name;
        const on = isOn(d);
        const st = d.state || {};
        const isSensor = d.type === "sensor";
        const val = isSensor
          ? (st.temperature != null ? `${st.temperature}°C`
            : st.humidity != null ? `${Math.round(st.humidity)}%`
            : st.occupied != null ? (st.occupied ? "有人" : "无人") : "监测中")
          : d.type === "climate" ? (st.temperature != null ? `${st.temperature}°C` : "")
          : d.type === "cover" ? (st.current_position != null ? `${st.current_position}%` : "")
          : d.type === "fan" ? (st.percentage != null ? `${st.percentage}%` : "")
          : d.type === "media_player" ? (st.volume_level != null ? `${Math.round(st.volume_level * 100)}%` : "")
          : d.type === "light" ? (st.brightness != null ? `${st.brightness}%` : "") : "";
        const pin = node("button", {
          type: "button",
          class: `space-pin t-${d.type}${on || isSensor ? " on" : ""}`,
          style: `left:${px}%;top:${py}%`,
          "aria-pressed": String(on),
          "aria-label": isSensor ? `${d.name} ${val}` : `${on ? "关闭" : "打开"}${d.name}`,
        },
          node("span", { class: "pin-ico" }, ico(d.type, 16)),
          node("span", { class: "pin-txt" }, label, node("small", {}, isSensor ? val : (on ? (val || "开") : "关"))),
        );
        pin.addEventListener("click", () => {
          if (isSensor) return deviceDetail(d);
          perform(pin, async () => {
            setReceipt(d.id, "pending", "执行中…");
            pin.classList.add("busy");
            await command(d, { status: on ? "关" : "开" });
          });
        });
        return pin;
      });

      const canvasWrap = node("div", { class: "bf-stage-canvas" },
        node("img", { class: "bf-stage-img", src: roomImg, alt: `${state.room} 实景` }),
        node("div", { class: "bf-stage-scrim" }),
        node("div", { class: "bf-room-bar" },
          button("← 返回全屋鸟瞰", () => { state.room = null; return render(); }, "bf-back-btn"),
          node("div", { class: "bf-room-badge" }, `${state.room}${roomSensor ? " · " + roomSensor : ""}`),
        ),
        ...pins,
      );

      hero.replaceChildren(
        node("div", { class: "bf-stage-head" },
          node("div", { class: "bf-stage-greet" },
            node("small", {}, `布鲁克菲尔德 · ${state.room}场景`),
            node("h2", {}, `${greet}，${state.principal.member}`)),
          node("div", { class: "bf-stage-telemetry" },
            temp != null ? metric(`${temp}°C`, "室温") : null,
            hum != null ? metric(`${Math.round(hum)}%`, "湿度") : null,
            metric(`${roomDevs.filter(isOn).length}/${roomDevs.length}`, "本区运行"))),
        canvasWrap,
        node("div", { class: "bf-stage-foot" },
          node("span", { class: "bf-stage-meta" },
            roomDevs.length ? `已展示 ${roomDevs.length} 台实时传感器与设备，点击标签可直接操控` : "当前空间暂无已绑定实时设备，可进入 3D 场景查看布置"),
          node("div", { class: "bf-stage-actions" },
            button([ico("cube", 14), "进入 3D 室内漫游"], () => openBrookfield(roomStop), "primary"),
            button([ico("cube", 14), "高斯泼溅漫游"], () => openBrookfield(roomStop + "&splat=1")),
          )),
      );
      return;
    }

    // ---- Whole-house isometric Brookfield cutaway with adaptive neighbor-grid clustering ----
    hero.className = "bf-stage";
    const pinsLayer = node("div", { style: "position:absolute;inset:0;z-index:3;" });
    const gridMeta = node("span", { class: "bf-stage-meta" });
    const canvasWrap = node("div", { class: "bf-stage-canvas" },
      node("img", { class: "bf-stage-img", src: "/assets/brookfield/Perspective.webp", alt: "布鲁克菲尔德全屋三维剖面鸟瞰" }),
      pinsLayer,
    );

    function enterRoom(roomName) {
      const target = rooms.includes(roomName)
        ? roomName
        : (findStageRoom(roomName)?.aliases || []).find((a) => rooms.includes(a)) || roomName;
      state.room = target;
      openClusterKey = null;
      return render();
    }

    function renderStagePins(widthPx) {
      const clusters = clusterStageRooms(BROOKFIELD_STAGE_ROOMS, widthPx || 900, state.stageGridMode);
      const mergedCount = clusters.filter((c) => c.members.length > 1).length;
      gridMeta.textContent = mergedCount
        ? `当前网格已邻近合并为 ${clusters.length} 个空间组（点击组可展开，点击房间进入场景）`
        : `全屋 ${BROOKFIELD_STAGE_ROOMS.length} 个独立空间已展开（点击任意空间进入场景）`;

      const nodes = [];
      for (const c of clusters) {
        const key = c.members.map((m) => m.id).join("+");
        const memberDevs = c.members.flatMap(devicesForStageRoom);
        const liveOn = memberDevs.filter(isOn).length;
        const sensorTxt = sensorReadout(memberDevs);
        const totalPlanned = c.members.reduce((s, m) => s + m.planned, 0);
        const isCluster = c.members.length > 1;
        const label = isCluster
          ? `${c.members[0].name}等${c.members.length}区`
          : c.members[0].name;

        const btn = node("button", {
          type: "button",
          class: `bf-pin${isCluster ? " is-cluster" : ""}${liveOn > 0 || sensorTxt ? " has-live" : ""}`,
          style: `left:${c.x.toFixed(1)}%;top:${c.y.toFixed(1)}%`,
          title: isCluster
            ? `包含：${c.members.map((m) => m.name).join("、")}`
            : `进入${c.members[0].name}场景${sensorTxt ? " · " + sensorTxt : ""}`,
        },
          node("span", { class: "bf-pin-dot", "aria-hidden": "true" }),
          node("span", {}, label),
          sensorTxt ? node("span", { class: "bf-pin-sensor" }, sensorTxt) : null,
          node("span", { class: "bf-pin-num" }, String(liveOn > 0 ? `${liveOn}/${totalPlanned}` : totalPlanned)),
        );

        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!isCluster) return enterRoom(c.members[0].name);
          openClusterKey = openClusterKey === key ? null : key;
          renderStagePins(canvasWrap.clientWidth || 900);
        });
        nodes.push(btn);

        if (isCluster && openClusterKey === key) {
          const popLeft = Math.max(16, Math.min(84, c.x));
          const popTop = Math.min(76, c.y);
          nodes.push(
            node("div", { class: "bf-cluster-pop", style: `left:${popLeft.toFixed(1)}%;top:${popTop.toFixed(1)}%` },
              node("small", {}, `邻近合并空间 (${c.members.length}) · 点击进入`),
              ...c.members.map((m) => {
                const mDevs = devicesForStageRoom(m);
                const mSensor = sensorReadout(mDevs);
                return button(
                  [
                    node("strong", {}, m.name),
                    node("span", {}, mSensor || `${mDevs.length ? mDevs.length + " 实时 / " : ""}${m.planned} 规划`),
                  ],
                  () => enterRoom(m.name),
                  "bf-cluster-item",
                );
              }),
            ),
          );
        }
      }
      pinsLayer.replaceChildren(...nodes);
    }

    canvasWrap.addEventListener("click", () => {
      if (openClusterKey) {
        openClusterKey = null;
        renderStagePins(canvasWrap.clientWidth || 900);
      }
    });

    const segBtn = (id, label) => button(label, () => {
      state.stageGridMode = id;
      openClusterKey = null;
      buildHero();
    }, "", { "aria-pressed": String(state.stageGridMode === id) });

    hero.replaceChildren(
      node("div", { class: "bf-stage-head" },
        node("div", { class: "bf-stage-greet" },
          node("small", {}, state.overview.mode === "simulated" ? "布鲁克菲尔德 · 实时空间总览" : "真实家庭 · 实时空间总览"),
          node("h2", {}, `${greet}，${state.principal.member}`)),
        node("div", { class: "bf-stage-telemetry" },
          temp != null ? metric(`${temp}°C`, "室内温度") : null,
          hum != null ? metric(`${Math.round(hum)}%`, "室内湿度") : null,
          metric(`${onCount}/${ds.length}`, "运行设备"),
          metric(`${ds.filter((d) => d.type === "sensor").length}`, "传感器"))),
      canvasWrap,
      node("div", { class: "bf-stage-foot" },
        node("div", { style: "display:flex;align-items:center;gap:10px;flex-wrap:wrap;" },
          node("div", { class: "bf-grid-seg", role: "group", "aria-label": "空间网格合并粒度" },
            segBtn("auto", "自动合并"),
            segBtn("expand", "全部展开"),
            segBtn("merge", "邻近合并"),
          ),
          gridMeta,
        ),
        node("div", { class: "bf-stage-actions" },
          button([ico("cube", 14), "全屋三维"], () => openBrookfield("overview"), "primary"),
          button([ico("cube", 14), "高斯泼溅漫游"], () => openBrookfield("living&splat=1")),
        )),
    );

    renderStagePins(canvasWrap.clientWidth || 900);
    if (typeof ResizeObserver === "function") {
      stageResizeObs = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width;
        if (w) renderStagePins(w);
      });
      stageResizeObs.observe(canvasWrap);
    }
  }

  // ---- room strip (compact horizontal pills below stage — no cramped 3rd column!) ----
  const roomStrip = node("nav", { class: "room-strip", "aria-label": "空间切换" });
  function buildRail() {
    const all = state.devices;
    const pill = (name, list, icon) =>
      button(
        [
          ico(icon, 15),
          node("span", {}, name),
          node("span", { class: "strip-count" }, `${list.filter(isOn).length}/${list.length}`),
        ],
        () => { state.room = name === "全屋" ? null : (state.room === name ? null : name); return render(); },
        "strip-pill",
        { "aria-pressed": String(name === "全屋" ? !state.room : state.room === name) },
      );
    roomStrip.replaceChildren(
      pill("全屋", all, "home"),
      ...rooms.map((r) => pill(r, all.filter((d) => roomOf(d) === r), roomIcon(r))),
      node("span", { class: "strip-spacer" }),
      layout.value.rooms.length
        ? button([ico("map", 14), "户型编辑"], () => showDetails("户型与设备位置", block(
            mapView(layout, state.devices),
            state.principal.role === "owner" ? button("编辑户型", () => layoutEditor(layout), "textbtn") : null,
          )), "strip-action")
        : state.principal.role === "owner" ? button([ico("plus", 14), "创建户型"], () => layoutEditor(layout), "strip-action") : null,
      button([ico("cube", 14), "复古美式案例"], () => brookfieldCase(layout), "strip-action"),
      button([ico("map", 14), "设备布置"], () => openBrookfield("devices"), "strip-action"),
    );
  }

  // ---- center: devices ----
  const list = node("div", { class: "device-grid" });
  const headTitle = node("h2");
  const headMeta = node("span", { class: "meta" });
  const headBtn = node("div", { class: "actions" });
  function buildGrid() {
    state.cardIndex = 0;
    const filtered = state.devices.filter((d) => !state.room || roomOf(d) === state.room);
    headTitle.textContent = state.room ? `${state.room}设备` : "全屋设备";
    headMeta.textContent = `${filtered.filter(isOn).length} 台运行 · 共 ${filtered.length} 台`;
    headBtn.replaceChildren(...(state.room ? [button("全部设备", () => { state.room = null; return render(); }, "textbtn")] : []));
    list.replaceChildren(
      ...(filtered.length ? filtered.map((d) => deviceCard(d, roomOf(d)))
        : [para("当前空间暂无已绑定实时设备。", "empty")]),
    );
  }

  // ---- right: compact 2x2 tactile scenes + recent ----
  const sceneBtns = HOUSEHOLD_SCENES.map((sc) =>
    button(
      [
        node("span", { class: "scene-ico tone-" + sc.tone, "aria-hidden": "true" }, ico(sc.icon, 18)),
        node("span", { class: "scene-name" }, sc.title),
        node("small", {}, sc.desc),
      ],
      () => runHouseholdScene(sc),
      "scene-plate" + (state.activeScene === sc.id ? " active" : ""),
      { "aria-pressed": String(state.activeScene === sc.id) },
    ),
  );
  const learned = (state.overview.skills || []).slice(0, 4).map((s) =>
    button(
      [
        node("span", { class: "scene-ico tone-mint", "aria-hidden": "true" }, ico("spark", 16)),
        node("span", { class: "scene-text" }, node("span", { class: "scene-name" }, s.value.name)),
        node("span", { class: "run-pill", "aria-hidden": "true" }, "执行"),
      ],
      () => runLearnedSkill(s),
      "scene-row",
    ),
  );
  const scenePanel = node(
    "section",
    { class: "panel" },
    node("div", { class: "panel-head" }, heading("氛围场景"), node("small", {}, "轻触切换")),
    node("div", { class: "scene-plate-grid" }, ...sceneBtns),
    learned.length ? node("div", { class: "scene-list", style: "margin-top:10px" }, ...learned) : null,
  );
  const recent = node("div", {}, timeline(state.overview.events.slice(-3).reverse()));
  const activity = node(
    "section",
    { class: "panel" },
    node("div", { class: "panel-head" }, heading("最近动态"), button("全部 →", () => go("events"), "textbtn")),
    recent,
  );

  // ---- bottom dock + drawer ----
  const chat = input("对 HomeMind 说点什么：屋里有点闷、打开书桌灯亮度60%…");
  chat.setAttribute("aria-label", "给家庭助手的指令");
  chat.maxLength = 1000;
  chat.required = true;
  const send = node("button", { type: "submit", class: "send-btn", "aria-label": "发送" }, ico("send", 22));
  const micBtn = button(state.liveMic ? "结束" : "语音", () => toggleLiveMic(micBtn, chat), "mic-btn", {
    title: "实时本地流式语音输入",
  });
  const stop = button(state.liveMic ? "放弃录音" : "打断播报", async () => {
    await interruptHomeVoice();
    stop.hidden = true;
    micBtn.textContent = "语音";
    micBtn.classList.remove("recording");
    notice("语音已打断。");
  }, "", { id: "stop-voice", hidden: !state.liveMic && !state.playback });
  const speak = node("input", { type: "checkbox", checked: state.voiceSpeak, disabled: !state.voiceHandoff,
    onchange: (e) => { state.voiceSpeak = e.target.checked; } });
  const handoff = node("input", { type: "checkbox", checked: state.voiceHandoff,
    onchange: (e) => { state.voiceHandoff = e.target.checked; speak.disabled = !state.voiceHandoff; } });
  const voiceRoom = select([["", "所有房间"], ...rooms], state.room || "");
  voiceRoom.onchange = async () => {
    if (state.liveMic) {
      await api(state.liveMic.path, "POST", { action: "move", lease: state.liveMic.lease, room: voiceRoom.value || "home" });
    }
    state.room = voiceRoom.value || null;
    if (!state.liveMic) await render();
  };
  const options = button(
    state.chatPolicy.allow_cloud ? "本轮云模型设置" : "本轮对话设置",
    () => chatPolicyDialog(state.chatPolicy, (r) => {
      state.chatPolicy = r;
      options.textContent = r.allow_cloud ? "本轮云模型设置" : "本轮对话设置";
    }),
    "hero-option",
  );
  const memberBtn =
    state.principal.role === "owner" && state.principal.devices?.includes("*")
      ? button("成员权限管理", () => memberManagerDialog(devices), "hero-option")
      : null;
  const quick = ["打开书桌灯，亮度60%", "查看设备", "屋里有点闷", "大家都舒服的客厅温度"].map((q) =>
    button(q, () => sendChatTurn(q), "hero-option"));
  const drawer = node("section", { class: "ai-drawer", id: "ai-drawer", "aria-label": "对话与执行回执", hidden: !state.chatDrawerOpen },
    node("div", { class: "ai-quick" }, quick),
    state.messages.length ? conversationView(state.messages) : para("还没有对话。试试上面的快捷指令，或点击语音。", "empty"),
    node("div", { class: "voice-options" }, field("对话房间", voiceRoom),
      node("label", {}, handoff, "识别后交给家庭助手"), node("label", {}, speak, "朗读执行回执")),
    node("div", {}, options, memberBtn ? [" · ", memberBtn] : null),
  );
  const toggle = node("button", { type: "button", class: "drawer-toggle", "aria-controls": "ai-drawer",
    "aria-expanded": String(state.chatDrawerOpen) }, ico("chat", 20), "对话", state.messages.length
      ? node("span", { class: "badge" }, String(state.messages.length)) : null);
  toggle.onclick = () => {
    state.chatDrawerOpen = !state.chatDrawerOpen;
    drawer.hidden = !state.chatDrawerOpen;
    toggle.setAttribute("aria-expanded", String(state.chatDrawerOpen));
  };
  const ask = node("form", { class: "ask", onsubmit: (e) => {
    e.preventDefault();
    perform(send, async () => { await sendChatTurn(chat.value); });
  } }, chat, send);
  const dock = node("div", { class: "cc-dock" }, micBtn, ask, stop, toggle);

  buildHero();
  buildRail();
  buildGrid();
  const content = node("div", { class: "home-bento" },
    node("div", { class: "home-top-grid" },
      node("div", { class: "home-stage-col" }, hero, roomStrip),
      node("div", { class: "cc-side" }, scenePanel, activity),
    ),
    node("section", { class: "cc-devices" },
      node("div", { class: "cc-devices-head" }, node("div", {}, headTitle, headMeta), headBtn),
      problem ? para(problem, "message error") : null,
      list),
    drawer, dock);
  content.refreshHome = (rows, updated) => {
    state.devices = updated;
    state.overview.events = [...state.overview.events, ...rows].slice(-100);
    recent.replaceChildren(timeline(state.overview.events.slice(-4).reverse()));
    buildHero();
    buildRail();
    buildGrid();
  };
  return content;
}

function conversationView(turns) {
  return node(
    "section",
    { class: "panel", style: "margin-bottom:18px" },
    spread(
      heading("对话与执行回执"),
      button(
        "清空本页对话",
        () => {
          state.messages = [];
          return render();
        },
        "textbtn",
      ),
    ),
    node(
      "div",
      { class: "chat-stream" },
      turns
        .slice()
        .reverse()
        .map((turn) => renderTurnCard(turn)),
    ),
  );
}

function renderTurnCard(turn) {
  const res = turn.result || {};
  const isSafety = Boolean(res.approval_token || res.safety_reason);
  const altChips = (turn.resolved ? [] : res.candidate_devices || res.alternatives || []).flatMap(alt => {
    const matches = typeof alt === "string" ? state.devices.filter(d => d.id === alt || d.name === alt) : [alt];
    return matches.map(d => button(matches.length > 1 ? d.name + " · " + d.id : d.name || d.id,
      () => sendChatTurn(turn.text, {selected_device: d.id}, turn), "pill"));
  });
  const confirmRow = [];
  if (res.clarification_id && !turn.resolved) confirmRow.push(button("放弃本次选择", async () => {
    turn.resolved = "已放弃";
    await render();
    await clarifyFeedback(turn, res.clarification_id, "rejected");
  }, "textbtn"));
  if (turn.pendingFeedback) confirmRow.push(button("重新保存澄清反馈", async () => {
    const {id,outcome} = turn.pendingFeedback;
    await clarifyFeedback(turn,id,outcome);
    await render();
  }, "textbtn"));
  if (res.approval_token && !turn.resolved) {
    confirmRow.push(
      button(
        "确认安全环境并执行",
        () => sendChatTurn("确认执行安全操作", { approval_token: res.approval_token }, turn),
        "primary",
      ),
      button("取消执行", () => sendChatTurn("取消执行", {cancel_approval_token: res.approval_token}, turn)),
    );
  } else if (!turn.resolved && res.proposal?.kind === "device") {
    confirmRow.push(
      button(
        `确认执行 ${res.proposal.device}`,
        async () => {
          const target = state.devices.find(d => d.id === res.proposal.device);
          if (!target) throw Error("该设备已不在当前授权范围内。");
          await command(target, res.proposal.desired);
          turn.resolved = true;
          await render();
        },
        "primary",
      ),
    );
  }
  return node(
    "article",
    { class: "turn-card" + (isSafety ? " safety-gate" : "") },
    spread(
      node("div", { class: "turn-user" }, `你：${turn.text}`),
      actions(
        node("span", { class: "tag" + (isSafety && !turn.resolved ? " warn" : "") }, (turn.resolved && typeof turn.resolved === "string" ? turn.resolved : phases[res.kind]) || res.kind || "回复"),
        button("查看证据", () => showDetails("助手回执证据", res), "textbtn"),
      ),
    ),
    node("p", { class: "turn-reply" }, res.message || phases[res.kind] || res.kind),
    altChips.length ? node("div", { class: "pill-row" }, altChips) : null,
    confirmRow.length ? node("div", { class: "pill-row" }, confirmRow) : null,
  );
}

function deviceCard(d, room) {
  const on = d.state?.status === "开" || d.state?.status === "locked";
  const isSwitchable =
    ["light", "switch", "cover", "climate", "fan", "media_player"].includes(d.type) &&
    d.available !== false;
  const rec = state.deviceReceiptState[d.id];
  const pill = node("span", { class: "receipt-pill" + (rec ? " " + rec.phase : ""), "data-dev": d.id }, rec?.text || "");
  const card = node("article", {
    class: `device-card t-${d.type} ` + (on ? "is-on" : d.type === "sensor" ? "is-live" : "is-off") + (rec?.phase === "pending" ? " is-pending" : ""),
    style: `--i:${state.cardIndex++ % 14}`,
  });
  const flip = async () => {
    if (card.dataset.busy) return;
    card.dataset.busy = "1";
    setReceipt(d.id, "pending", "执行中…");
    pill.className = "receipt-pill pending";
    pill.textContent = "执行中…";
    card.classList.add("is-pending");
    try {
      await command(d, { status: on ? "关" : "开" });
    } catch (e) {
      setReceipt(d.id, "failed", "未完成");
      pill.className = "receipt-pill failed";
      pill.textContent = "未完成";
      card.classList.remove("is-pending");
      notice(e.message, true);
    } finally {
      delete card.dataset.busy;
    }
  };
  const toggle = isSwitchable
    ? node("button", {
        type: "button", class: "device-switch", onclick: flip,
        "aria-label": `${on ? "关闭" : "打开"} ${d.name}`, "aria-pressed": String(on),
      })
    : node("span", { class: "tag" }, d.available === false ? "离线" : d.type === "lock" ? "安全门控" : "传感器");
  // headline value: the one number a person wants to read at a glance
  const st = d.state || {};
  let big = null;
  if (d.type === "light" && st.brightness != null) big = [`${st.brightness}`, "%"];
  else if (d.type === "climate" && st.temperature != null) big = [`${st.temperature}`, "°C"];
  else if (d.type === "sensor" && st.temperature != null) big = [`${st.temperature}`, "°C"];
  else if (d.type === "sensor" && st.humidity != null) big = [`${Math.round(st.humidity)}`, "%"];
  else if (d.type === "cover" && st.current_position != null) big = [`${st.current_position}`, "%"];
  else if (d.type === "fan" && st.percentage != null) big = [`${st.percentage}`, "%"];
  else if (d.type === "media_player" && st.volume_level != null) big = [`${Math.round(st.volume_level * 100)}`, "%"];
  else if (d.type === "sensor" && "members" in st) big = [Array.isArray(st.members) ? String(st.members.length) : "0", "人"];
  const level = d.type === "light" ? st.brightness : d.type === "cover" ? st.current_position : d.type === "fan" ? st.percentage : null;
  const sub = [room, st.status || d.raw_state || (d.type === "sensor" ? "实时" : "未知")].filter(Boolean).join(" · ");
  card.append(...[
    node("div", { class: "device-top" }, node("span", { class: "device-icon", "aria-hidden": "true" }, ico(d.type, 24)), toggle),
    node("h3", {}, d.name),
    node("p", { class: "meta" }, sub),
    big ? node("div", { class: "device-value" }, big[0], node("small", {}, big[1])) : null,
    level != null ? node("div", { class: "level", "aria-hidden": "true" }, node("i", { style: `width:${Math.max(0, Math.min(100, level))}%` })) : null,
    node("div", { class: "device-foot" }, pill,
      isSwitchable || d.type === "lock" ? node("button", { type: "button", class: "tune", "aria-label": "调节 " + d.name,
        onclick: () => deviceDetail(d) }, "调节") : null),
  ].filter(Boolean));
  if (isSwitchable) card.addEventListener("click", (e) => { if (!e.target.closest("button")) flip(); });
  return card;
}

async function command(d, desired) {
  const receipt = await api(`/devices/${enc(d.id)}/actions`, "POST", { request_id: uid(), desired });
  if (receipt.approval_token) {
    const confirm = button("确认安全环境并执行", async () => {
      const approved = await api(`/devices/${enc(d.id)}/actions`, "POST", {
        request_id: uid(), desired, approval_token: receipt.approval_token,
      });
      $("detail").close();
      await render();
      notice(d.name + " · " + (phases[approved.status] || approved.status));
    }, "primary");
    showDetails("确认设备操作", block(para(d.name + " · " + describeFields(desired)), actions(confirm,
      button("取消执行", async () => {
        await api("/chat", "POST", {text:"取消执行",request_id:uid(),cancel_approval_token:receipt.approval_token});
        $("detail").close();
      }))));
    return;
  }
  if (DEVICE_OK.includes(receipt.status)) setReceipt(d.id, "confirmed", "已确认 ✓");
  else setReceipt(d.id, "failed", phases[receipt.status] || "未确认");
  $("detail").close();
  await render();
  notice(
    `${d.name} · ${phases[receipt.status] || receipt.status}（${receipt.provider === "simulated" ? "模拟回执" : "设备回执"}）`,
  );
}

function deviceDetail(d) {
  const options =
    {
      light: [["brightness", "亮度（%）", 0, 100, 1]],
      climate: [["temperature", "目标温度（°C）", 16, 30, 0.5]],
      cover: [["position", "打开程度（%）", 0, 100, 1]],
      fan: [["percentage", "风速（%）", 0, 100, 1]],
      media_player: [["volume_level", "音量（0–1）", 0, 1, 0.05]],
    }[d.type] || [];
  const edits = options.map(([key, label, min, max, step]) => {
    const current = d.state?.[key === "position" ? "current_position" : key] ?? min;
    const value = input("", String(current), "number");
    value.min = min;
    value.max = max;
    value.step = step;
    value.required = true;
    const slider = node("input", { type: "range", min, max, step, "aria-label": label + " 滑动调节" });
    slider.value = String(current);
    slider.oninput = () => { value.value = slider.value; };
    value.oninput = () => { slider.value = value.value; };
    return form([field(label, value), node("div", { class: "range-row" }, slider)], "应用设置", () => command(d, { [key]: Number(value.value) }));
  });
  if (d.type === "climate") {
    const modeSel = select(
      [
        ["cool", "制冷 (cool)"],
        ["heat", "制热 (heat)"],
        ["dry", "除湿 (dry)"],
        ["fan_only", "送风 (fan_only)"],
        ["auto", "自动 (auto)"],
        ["off", "关闭 (off)"],
      ],
      d.state?.hvac_mode || "cool",
    );
    edits.push(form(field("空调模式", modeSel), "切换模式", () => command(d, { hvac_mode: modeSel.value })));
  }
  if (d.type === "lock") {
    edits.push(
      para("门锁属于家庭安全敏感设备，请在首页对话中输入「锁上大门」或「打开大门」通过二次安全门控执行。"),
    );
  }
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

async function memberManagerDialog(devices, issued = "") {
  let members = [];
  try {
    members = await api("/members");
  } catch (e) {
    notice(e.message, true);
  }
  const memberInput = input("例如：spouse 或 guest01");
  memberInput.required = true;
  const roleSelect = select([
    ["member", "家庭成员（可操作授权设备与个人记忆）"],
    ["viewer", "只读访客（仅查看授权设备状态）"],
    ["owner", "共同家主"],
  ]);
  const allDevicesBox = node("input", { type: "checkbox" });
  const deviceChecks = devices.map((d) => ({
    id: d.id,
    box: node("input", { type: "checkbox" }),
    label: `${d.name} (${d.id})`,
  }));
  const issuedBox = issued ? block(para("请复制成员访问令牌，关闭后将隐藏。"),
    node("code", {class: "diff-box"}, issued)) : null;

  const listNodes = members.map((m) =>
    node(
      "div",
      { class: "record" },
      spread(
        node("strong", {}, `${m.member} · ${m.role}`),
        node("span", { class: "tag" + (m.active ? "" : " warn") }, m.active ? "有效" : "已撤销"),
      ),
      para(`授权范围：${(m.devices || []).join(", ") || "无"} · 世代 ${m.generation}`),
      m.active && m.member !== state.principal.member
        ? button(
            "立即撤销权限",
            async () => {
              await api(`/members/${enc(m.member)}`, "DELETE");
              await memberManagerDialog(devices);
              notice(`已撤销成员 ${m.member} 的访问权限。`);
            },
            "textbtn",
          )
        : null,
    ),
  );

  const createForm = form(
    [
      field("新成员标识", memberInput),
      field("角色权限", roleSelect),
      node("label", { class: "check-row" }, allDevicesBox, "授予全屋全部设备权限 (*)"),
      node(
        "fieldset",
        {},
        node("legend", {}, "或勾选允许访问的具体设备"),
        deviceChecks.map((x) => node("label", { class: "check-row" }, x.box, x.label)),
      ),
    ],
    "签发成员访问令牌",
    async () => {
      const allowed = allDevicesBox.checked
        ? ["*"]
        : deviceChecks.filter((x) => x.box.checked).map((x) => x.id);
      if (!allowed.length) throw Error("请至少授权一台设备或勾选全屋权限。");
      const res = await api("/members", "POST", {
        member: memberInput.value.trim(),
        role: roleSelect.value,
        devices: allowed,
      });
      await memberManagerDialog(devices, res.token);
    },
  );

  showDetails(
    "家庭成员与最小权限管理",
    block(
      panel("已登记成员", listNodes.length ? listNodes : para("当前仅有默认家主。")),
      panel("新增成员授权", createForm, issuedBox),
    ),
  );
}

async function memories() {
  const rows = await api("/memory");
  const key = input("例如：阅读照明"),
    val = area(""),
    until = input("", "", "datetime-local");
  key.required = true;
  val.required = true;
  let editing = null;
  const valueType = select([
    ["text", "文字或数值"],
    ["json", "结构化 JSON（可选）"],
  ]);
  const modeSel = select([
    ["auto", "自动（填有效期为临时覆盖，否则为长期更正）"],
    ["supersede", "永久替代此前偏好"],
  ]);
  const presets = [
    ["睡眠免打扰", "23:00 后关闭语音播报，保持安静"],
    ["客厅舒适温度", "24"],
    ["晚间阅读照明", "书桌灯亮度 60%"],
  ];
  const presetStrip = node(
    "div",
    { class: "quick-presets" },
    ...presets.map(([k, v]) =>
      button(k, () => {
        editing = null;
        key.readOnly = false;
        key.value = k;
        val.value = v;
        title.textContent = "记录一条偏好";
        val.focus();
      }, "preset-chip"),
    ),
  );
  const title = heading("记录偏好");
  const save = form(
    [
      field("偏好名称", key),
      field("内容", val),
      node("details", { class: "inline-more" },
        node("summary", {}, "更多选项（有效期 / 格式）"),
        node("div", { class: "fields" },
          field("有效期至（到期自动恢复）", until),
          field("内容格式", valueType),
          field("保存方式", modeSel),
        ),
      ),
    ],
    "保存偏好",
    async () => {
      let parsedVal = val.value;
      if (valueType.value === "json") parsedVal = jsonValue(val.value);
      else if (/^-?\d+(\.\d+)?$/.test(val.value.trim())) parsedVal = Number(val.value.trim());
      const payload = {
        key: key.value.trim(),
        value: parsedVal,
        source: "member",
        expected_revision: editing?.revision || 0,
      };
      if (modeSel.value === "supersede") payload.mode = "supersede";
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
      notice("偏好已保存。");
    },
  );
  const records = rows.map((m) =>
    node(
      "article",
      { class: "record" },
      node("h3", {}, m.key),
      node("p", {}, typeof m.value === "string" ? m.value : String(typeof m.value === "number" ? m.value : pretty(m.value))),
      node(
        "small",
        {},
        `修订 ${m.revision} · ${m.valid_until ? "临时覆盖至 " + stamp(m.valid_until) : "持续有效"}`,
      ),
      actions(
        button(
          "编辑",
          () => {
            editing = m;
            valueType.value = typeof m.value === "object" && m.value !== null ? "json" : "text";
            if (m.valid_until) {
              const expires = new Date(m.valid_until);
              until.value = new Date(expires - expires.getTimezoneOffset() * 60000)
                .toISOString()
                .slice(0, 16);
            } else until.value = "";
            key.value = m.key;
            key.readOnly = true;
            val.value = typeof m.value === "object" && m.value !== null ? pretty(m.value) : String(m.value);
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
    block(
      panel(
        "已记住的偏好",
        records.length
          ? node("div", { class: "records" }, records)
          : block(para("暂无偏好，点下方快捷模板快速添加：", "empty"), presetStrip),
      ),
      reminders(),
    ),
    block(node("section", { class: "panel" }, title, presetStrip, save)),
  );
}

function reminders() {
  const roomSel = select([
    ["study", "书房"],
    ["bed", "卧室"],
    ["living", "客厅"],
    ["kitchen", "厨房"],
  ]);
  const sceneSel = select([
    ["reading", "专注阅读"],
    ["resting", "夜间休息"],
    ["free", "空闲居家"],
    ["busy", "正在开会"],
  ]);
  const hourInput = input("", String(new Date().getHours()), "number");
  hourInput.min = 0;
  hourInput.max = 23;
  const choices = input("用逗号分隔", "安静免打扰,轻柔提示音,提醒喝水");
  const engine = select([
    ["bandit", "自动学习习惯"],
    ["prompt", "已启用提醒风格"],
    ["code", "已启用自定义规则"],
  ]);
  const out = node("div", { class: "feedback" });

  function feedbackRow(d) {
    const opts = Object.entries({
      accepted: "接受",
      rejected: "拒绝",
      ignored: "忽略",
      interrupted: "被打断",
      undone: "撤销接受",
    });
    const scoreEntries = Object.entries(d.scores || {});
    return node(
      "div",
      { class: "record" },
      spread(
        node("h3", {}, `推荐动作：${d.action}`),
        node("span", { class: "tag" }, `倾向概率 ${Math.round((d.probability || 0) * 100)}%`),
      ),
      scoreEntries.map(([act, sc]) =>
        node(
          "div",
          { style: "margin-top:6px" },
          spread(node("small", {}, act), node("small", {}, `${Math.round(sc * 100)}%`)),
          node("div", { class: "metric-bar" }, node("div", { class: "metric-fill", style: `width:${Math.min(100, Math.round(sc * 100))}%` })),
        ),
      ),
      actions(
        opts.map(([outcome, title]) =>
          button(
            title,
            async () => {
              const r = await api(`/reminders/${enc(d.id)}/feedback`, "POST", { outcome });
              out.replaceChildren(
                para(`${title} · 反馈已记录（${outcome === "undone" ? "已自动冲销此前正向计数" : "已更新经验库"}）`),
                button("查看详情", () => showDetails("提醒反馈", r), "textbtn"),
                outcome === "accepted"
                  ? button(
                      "撤销接受",
                      async () => {
                        await api(`/reminders/${enc(d.id)}/feedback`, "POST", { outcome: "undone" });
                        out.replaceChildren(para("已撤销接受并冲销正向奖励。"));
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
    "打扰与提醒习惯",
    form(
      [
        node("div", { class: "fields row" }, field("房间", roomSel), field("状态", sceneSel), field("时段", hourInput)),
        field("可选方式", choices),
        field("策略", engine),
      ],
      "测试建议",
      async () => {
        const result = await api("/reminders", "POST", {
          context: { room: roomSel.value, scene: sceneSel.value, hour: Number(hourInput.value) },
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
      "查看已归纳习惯",
      async () => {
        const pb = await api("/playbook");
        showDetails(
          "已归纳的提醒习惯",
          block(
            para(`共 ${pb.bullets?.length || 0} 条记录，总结出 ${pb.lessons?.length || 0} 条规律。`),
             ...(pb.lessons || []).map((l) =>
              node(
                "div",
                { class: "mini-card" },
                node("strong", {}, `当 ${Object.entries(l.condition).map(([k, v]) => `${k}=${v}`).join(", ")} → 「${l.action}」`),
                para(`采纳 ${l.helpful} 次 · 拒绝 ${l.harmful} 次`),
              ),
            ),
            node("details", {}, node("summary", {}, "原始记录"), node("pre", {}, pb.text)),
          ),
        );
      },
      "textbtn",
    ),
  );
}

async function tasks() {
  const [skills, list, devices, evInfo] = await Promise.all([
    api("/skills"),
    api("/tasks"),
    api("/devices").catch(() => []),
    api("/evolution").catch(() => ({ skill_candidates: [] })),
  ]);
  state.devices = devices;
  const logs = state.overview.events.filter((e) => e.kind === "device.completed");
  const nameField = input("例如：晚间阅读");
  nameField.required = true;
  const devNameOf = (id) => devices.find((d) => d.id === id)?.name || id;
  const selection = logs.slice(-25).map((e) => ({
    id: e.id,
    box: node("input", { type: "checkbox" }),
    title: `${stamp(e.created_at)} · ${devNameOf(e.payload.device)} · ${describeFields(e.payload.desired || {})}`,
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
      const controls = [];
      if (status === "paused" && data.approval?.approval_token) controls.push(button("确认安全环境并执行", async () => {
        await api(`/tasks/${enc(t.id)}/advance`, "POST", {expected_revision: t.revision, approval_token:data.approval.approval_token});
        await render();
      }, "primary"));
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

  return node(
    "div",
    { class: "columns" },
    block(
      panel("任务", taskRows.length ? taskRows : para("还没有待办任务。", "empty")),
      panel("已学技能", knowledge.length ? knowledge : para("还没有已学技能。", "empty")),
      state.principal.role !== "viewer" ? voyagerSkillPanel(evInfo.skill_candidates || []) : null,
    ),
    block(
      panel("从演示学习", learn),
      await automationPanel(skills, devices).catch((e) =>
        panel("自动化规则", para(e.message, "message error")),
      ),
      visualSkillComposer(devices),
    ),
  );
}

function voyagerSkillPanel(candidates) {
  const cards = candidates.map((c) =>
    node(
      "div",
      { class: "record" },
      spread(
        node("h3", {}, c.name),
        node("span", { class: "tag" }, c.status === "promoted" ? "已晋升技能" : `发现 ${c.support} 次重复`),
      ),
      para(
        `包含 ${c.steps?.length || 0} 步（${(c.devices || []).join(" → ")}）` +
          (Object.keys(c.parameters || {}).length
            ? ` · 自动提取参数：${Object.entries(c.parameters)
                .map(([k, v]) => `${k}=${v}`)
                .join(", ")}`
            : ""),
      ),
      actions(
        c.status === "promoted"
          ? null
          : button(
              "一键晋升为可执行技能",
              async () => {
                await api(`/evolution/skills/${enc(c.id)}/promote`, "POST", {
                  expected_revision: c.revision,
                });
                await render();
                notice(`已将「${c.name}」晋升为正式技能。`);
              },
              "textbtn",
            ),
        button("步骤详情", () => showDetails("合成技能草案", c), "textbtn"),
      ),
    ),
  );
  return panel(
    "自动发现的习惯",
    button("扫描近期操作发现习惯", async () => {
      const found = await api("/evolution/skills/discover", "POST", { min_support: 2, window_seconds: 180 });
      await render();
      notice(found.length ? `已发现 ${found.length} 个重复习惯。` : "暂未发现新的重复习惯。");
    }),
    cards.length ? node("div", { class: "records", style: "margin-top:12px" }, cards) : null,
  );
}

function visualSkillComposer(devices) {
  const controllable = devices.filter((d) =>
    ["light", "climate", "cover", "fan", "switch", "media_player"].includes(d.type),
  );
  const skillName = input("例如：专注阅读灯光");
  skillName.required = true;
  const rowsWrap = block();
  const stepModels = [];

  function addStepRow() {
    const devSel = select(
      controllable.map((d) => [
        d.id,
        `${d.name} (${d.id})`,
      ]),
    );
    const statusSel = select([
      ["开", "打开"],
      ["关", "关闭"],
    ]);
    const paramVal = input("可选数值 (如 45)", "", "number");
    paramVal.step = "any";
    const asVar = node("input", { type: "checkbox" });
    const row = { devSel, statusSel, paramVal, asVar };
    stepModels.push(row);
    const el = node(
      "div",
      { class: "step-row" },
      field("目标设备", devSel),
      field("开关状态", statusSel),
      field("亮度/温度数值（可选）", paramVal),
      node("label", { class: "check-row" }, asVar, "设为可调参数"),
      button("移除步骤", () => {
        if (stepModels.length <= 1) throw Error("技能至少需要一个步骤。");
        stepModels.splice(stepModels.indexOf(row), 1);
        el.remove();
      }, "textbtn"),
    );
    rowsWrap.append(el);
  }
  addStepRow();

  const visualForm = form(
    [
      field("新技能名称", skillName),
      rowsWrap,
      actions(button("+ 添加设备步骤", () => addStepRow())),
    ],
    "保存可视化技能",
    async () => {
      const parameters = {};
      const steps = stepModels.map((r, idx) => {
        const id = r.devSel.value;
        const domain = id.split(".")[0];
        const desired = { status: r.statusSel.value };
        const numText = r.paramVal.value.trim();
        if (numText && r.statusSel.value === "开") {
          const fieldMap = {
            light: "brightness",
            climate: "temperature",
            cover: "position",
            fan: "percentage",
            media_player: "volume_level",
          };
          const prop = fieldMap[domain];
          if (prop) {
            const num = Number(numText);
            if (r.asVar.checked) {
              const pName = `${prop}_${idx + 1}`;
              parameters[pName] = num;
              desired[prop] = "${" + pName + "}";
            } else {
              desired[prop] = num;
            }
          }
        }
        return { device: id, desired };
      });
      await api("/skills", "POST", { name: skillName.value.trim(), parameters, steps });
      await render();
      notice("技能已保存。");
    },
  );

  const raw = area(pretty({ name:"组合技能", steps: controllable.length ?
    [{device:controllable[0].id,desired:{status:"开"}}] : [] }), "code");
  const advanced = form(field("技能定义（JSON）", raw), "保存技能", async () => {
    await api("/skills","POST",jsonValue(raw.value)); await render(); notice("技能已保存。");
  });
  return panel("可视化组合与参数编排", controllable.length ? visualForm : para("没有已授权的可操作设备。"),
    node("details",{},node("summary",{},"编辑技能步骤 · 高级 JSON 源码"),advanced));
}

function skillRun(s) {
  const defaults = s.value.parameters || {};
  const paramInputs = Object.entries(defaults).map(([k, v]) => {
    const ctrl = input("", String(v), typeof v === "number" ? "number" : "text");
    return [k, ctrl, field(`参数：${k}`, ctrl)];
  });
  const stepSummary = (s.value.steps || []).map((st, idx) =>
    node(
      "div",
      { class: "mini-card" },
      `${idx + 1}. ${st.device || st.skill} → ${Object.entries(st.desired || {})
        .map(([k, v]) => `${k}: ${v}`)
        .join("，")}`,
    ),
  );
  const submit = form(
    paramInputs.length ? paramInputs.map((x) => x[2]) : [para("该技能无可变参数，可直接创建任务。")],
    "创建任务",
    async () => {
      const parameters = {};
      for (const [k, ctrl] of paramInputs) {
        parameters[k] = typeof defaults[k] === "number" ? Number(ctrl.value) : ctrl.value;
      }
      await api(`/skills/${enc(s.id)}/runs`, "POST", {
        request_id: uid(),
        parameters,
        expected_revision: s.revision,
      });
      $("detail").close();
      await render();
      notice("任务已创建。");
    },
  );
  showDetails(s.value.name, block(stepSummary, submit));
}

let brookfieldRooms;
async function loadBrookfield() {
  if (!brookfieldRooms) {
    const response = await fetch("/assets/brookfield.json");
    if (!response.ok) throw new Error("户型案例加载失败，请重试。");
    brookfieldRooms = await response.json();
  }
  return brookfieldRooms;
}

function brookfieldStopFor(roomName) {
  const map = {
    "客厅": "living", "主卧": "master", "卧室": "master", "次卧": "guest",
    "书房": "study", "厨房": "kitchen", "餐厅": "dining", "主卫": "ensuite",
    "客卫": "bath", "卫生间": "bath", "衣帽间": "closet", "玄关": "foyer",
    "过道": "hall", "套间前室": "suite", "休闲阳台": "garden", "阳台": "garden",
    "洗衣阳台": "laundry",
  };
  return map[roomName] || "living";
}

let brookfieldDialog = null;
function openBrookfield(start) {
  if (!brookfieldDialog) {
    const viewer = node("iframe", {title:"全屋三维与室内漫游", allowfullscreen:true,
      src:"/assets/brookfield/walk.html#"+start});
    const dialog = node("dialog", {class:"bf-walk", "aria-label":"全屋三维与室内漫游"},viewer);
    viewer.simDevice = id => state.overview?.mode === "simulated"
      ? state.devices.find(d => d.id === id && d.provider === "simulated") : null;
    viewer.openSimDevice = id => {
      const device = viewer.simDevice(id);
      if (!device) return;
      dialog.close();
      deviceDetail(device);
    };
    dialog.addEventListener("close", () => {
      viewer.contentWindow?.postMessage({type:"homemind-pause", paused:true}, location.origin);
    });
    document.body.append(dialog);
    brookfieldDialog = {dialog, viewer};
    dialog.showModal();
    viewer.focus();
    return;
  }
  const {dialog, viewer} = brookfieldDialog;
  if (!dialog.open) dialog.showModal();
  viewer.contentWindow?.postMessage({type:"homemind-goto", start}, location.origin);
  viewer.focus();
}

async function brookfieldCase(doc) {
  const rooms = await loadBrookfield();
  const stage = block();
  const view = select([["Parlor","客厅 · 沙发墙"],["Hearth","客厅 · 壁炉"],["Kitchen","开放厨房"],
    ["Bath","主卫"],["Library","书房"],["Bedroom","次卧"],["Wardrobe","衣帽间"],
    ["Perspective","斜视全景"],["plan","俯视分区"],["Plan","俯视原图"]]);
  view.setAttribute("aria-label", "案例视角");
  view.onchange = () => stage.replaceChildren(view.value === "plan" ?
    mapView({value:{rooms, devices:{}}}, [], true) :
    node("img", {class:"bf-scene", src:"/assets/brookfield/"+view.value+".webp", alt:view.selectedOptions[0].text}));
  view.onchange();
  function walk() {
    const start = {Hearth:"hearth",Kitchen:"kitchen",Bath:"ensuite",Library:"study",Bedroom:"guest",Wardrobe:"closet"};
    openBrookfield(start[view.value] || "living");
  }
  const apply = async () => {
    const devices = {};
    let anchors;
    if (state.overview.mode === "simulated") {
      const {simulationPositions} = await import("/assets/brookfield/device-plan.js");
      const response = await fetch("/assets/brookfield/interior.json");
      if (!response.ok) throw new Error("未能读取三维户型尺寸");
      anchors = simulationPositions((await response.json()).rooms);
    }
    for (const d of state.devices) {
      const old = doc.value.devices[d.id];
      const name = doc.value.rooms.find(r => r.id === old?.room)?.name || d.room || d.attributes?.area_name;
      const room = rooms.find(r => r.name === (name === "卧室" ? "主卧" : name));
      if (!room) continue;
      const i = Object.values(devices).filter(p => p.room === room.id).length;
      const pt = d.provider === "simulated" && anchors?.get(d.id);
      const [x,y] = pt?.room === room.id ? [pt.x,pt.y] :
        [20 + i % 3 * 30, 38 + Math.floor(i / 3) % 3 * 25];
      devices[d.id] = {room:room.id, x:old?.x ?? x, y:old?.y ?? y};
    }
    layoutEditor({revision:doc.revision, value:{rooms, devices}}, true);
  };
  showDetails("布鲁克菲尔德 · 复古美式", block(
    node("div", {class:"bf-tools"}, view,
      button("全屋三维", () => openBrookfield(["plan","Plan"].includes(view.value) ? "top" : "overview"), "primary"),
      button("进入室内漫游", walk, "textbtn"),
      button("设备布置", () => openBrookfield("devices"), "textbtn"),
      button("高斯泼溅漫游", () => {
        const start = {Hearth:"hearth",Kitchen:"kitchen",Bath:"ensuite",Library:"study",Bedroom:"guest",Wardrobe:"closet"};
        openBrookfield((start[view.value] || "living") + "&splat=1");
      }, "textbtn"),
      state.principal.role === "owner" && state.principal.devices?.includes("*")
        ? button("用作户型草稿", apply, "textbtn") : null),
    para("两卧一书房 · 双厅双卫 · 独立衣帽间 · 南北双阳台"), stage));
}

function mapView(doc, devices, preview = false) {
  const plan = doc.value;
  const base = node("div", { class: "floorplan", "aria-label": "户型与设备位置" });
  if (plan.rooms.some(r => r.id.startsWith("bf_"))) {
    loadBrookfield().then(rooms => {
      const matches = rooms.length === plan.rooms.length && rooms.every(r =>
        plan.rooms.some(p => ["id","x","y","width","height"].every(k => p[k] === r[k])));
      if (matches) {
        base.classList.add("bf-plan");
        if (!preview) base.parentElement.after(button("全屋三维", () => openBrookfield("overview"), "primary"),
          button("设备布置", () => openBrookfield("devices"), "textbtn"));
      }
    }).catch(e => notice(e.message));
  }

  for (const r of plan.rooms) {
    const box = node("div", { class: "map-room" });
    Object.assign(box.style, {
      left: r.x + "%",
      top: r.y + "%",
      width: r.width + "%",
      height: r.height + "%",
    });
    const roomButton = button(
      node("span", {}, r.name),
      () => {
        $("detail").close();
        state.room = state.room === r.name ? null : r.name;
        return render();
      },
      "map-title",
      { "aria-pressed": String(state.room === r.name) },
    );
    box.append(preview ? node("div", {class:"map-title"}, node("span", {}, r.name)) : roomButton);
    const locations = new Map();
    for (const d of devices) {
      const pt = plan.devices[d.id];
      if (pt?.room !== r.id) continue;
      const key = pt.x + "," + pt.y;
      if (!locations.has(key)) locations.set(key, {pt, entries:[]});
      locations.get(key).entries.push(d);
    }
    for (const {pt, entries} of locations.values()) {
      const names = entries.map(d => d.name).join("、");
      const dot = button(entries.length > 1 ? String(entries.length) : "●", () => entries.length === 1
        ? deviceDetail(entries[0]) : showDetails(r.name, block(...entries.map(
          d => button(d.name, () => deviceDetail(d), "textbtn")))), "map-device", {
        "aria-label": "定位 " + names,
        title: names,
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

function layoutEditor(doc, fromCase = false) {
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
  const device = select(state.devices.map((d) => [d.id, d.name])),
    room = node("select"),
    x = input("", "50", "number"),
    y = input("", "50", "number");
  for (const f of [x, y]) {
    f.min = 0;
    f.max = 100;
    f.step = ".1";
  }

  const roomRowsWrap = block();
  function renderRoomRows() {
    roomRowsWrap.replaceChildren(
      ...plan.rooms.map((r, idx) => {
        const nameIn = input("房间名", r.name);
        const rx = input("", String(r.x), "number");
        const ry = input("", String(r.y), "number");
        const rw = input("", String(r.width), "number");
        const rh = input("", String(r.height), "number");
        for (const input of [rx, ry, rw, rh]) input.step = "any";
        nameIn.onchange = () => {
          r.name = nameIn.value.trim() || r.name;
          choices();
        };
        rx.onchange = () => (r.x = Number(rx.value));
        ry.onchange = () => (r.y = Number(ry.value));
        rw.onchange = () => (r.width = Number(rw.value));
        rh.onchange = () => (r.height = Number(rh.value));
        return node(
          "div",
          { class: "step-row" },
          field(`房间 ${idx + 1}`, nameIn),
          field("X%", rx),
          field("Y%", ry),
          field("宽%", rw),
          field("高%", rh),
        );
      }),
    );
  }

  function choices() {
    const currentVal = room.value;
    room.replaceChildren(
      node("option", { value: "" }, "未定位"),
      ...plan.rooms.map((r) => node("option", { value: r.id }, r.name)),
    );
    if (currentVal && plan.rooms.some((r) => r.id === currentVal)) room.value = currentVal;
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
  renderRoomRows();
  show();

  const addRoomBtn = button("+ 新增房间区域", () => {
    const idx = plan.rooms.length + 1;
    plan.rooms.push({ id: `room_${idx}`, name: `房间${idx}`, x: 10, y: 10, width: 30, height: 30 });
    renderRoomRows();
    choices();
  });

  const guide = template
    ? "以下为模拟家庭的户型草稿，保存后生效。"
    : "可直接调整设备所属房间与百分比位置，或展开调整房间矩形边界。";
  const save = form(
    [
      para(guide),
      fromCase ? para("保存将替换当前户型。设备按同名房间匹配，卧室归入主卧，未匹配设备需重新定位。") : null,
      plan.rooms.some(r => r.id.startsWith("bf_")) ? para("调整房间边界或增加区域后，地图改用矩形示意。") : null,
      field("设备定位", device),
      field("所属房间", room),
      node("div", { class: "fields row" }, field("横向位置（%）", x), field("纵向位置（%）", y)),
      node("details", {}, node("summary", {}, "可视化调整房间边界"), block(roomRowsWrap, actions(addRoomBtn))),
    ],
    "保存户型",
    async () => {
      remember();
      await api("/layout", "PUT", {
        expected_revision: doc.revision,
        rooms: plan.rooms,
        devices: plan.devices,
      });
      $("detail").close();
      await render();
      notice("户型已保存。");
    },
  );
  showDetails("编辑户型", save);
}

async function automationPanel(skills, devices) {
  const rules = await api("/automations");
  const runtimeBtn = button("立即检查触发条件", async () => {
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

  const controllable = devices.filter((d) =>
    ["light", "climate", "cover", "fan", "switch"].includes(d.type),
  );
  const nlText = input("例如：每周二8点湿度高于70时打开灯");
  const nlDevice = select(
    controllable.map((d) => [
      d.id,
      `${d.name} (${d.id})`,
    ]),
  );
  const nlForm = form(
    [field("自然语言描述自动化", nlText), field("绑定目标设备", nlDevice)],
    "一句话创建规则",
    async () => {
      if (!nlText.value.trim()) throw Error("请输入规则描述。");
      await api("/automations", "POST", {
        name: nlText.value.trim().slice(0, 40),
        text: nlText.value.trim(),
        entity_id: nlDevice.value,
        enabled: true,
      });
      await render();
      notice("已从自然语言创建自动化规则。");
    },
  );

  const ruleName = input("例如：早间阅读开灯", "早间阅读开灯");
  const trigType = select([
    ["time", "定时触发 (HH:MM)"],
    ["humidity", "湿度传感器阈值"],
    ["temperature", "温度传感器阈值"],
  ]);
  const trigVal = input("时刻如 08:00 或数值如 70", "08:00");
  const targetSel = select([
    ...controllable.map((d) => [
      `dev:${d.id}`,
      `设备：${d.name}`,
    ]),
    ...skills.map((s) => [`skill:${s.id}:${s.revision}`, `已学技能：${s.value.name}`]),
  ]);
  const status = select([["开","打开"],["关","关闭"]]);
  const operation = field("执行状态", status);
  targetSel.onchange = () => { operation.hidden = targetSel.value.startsWith("skill:"); };
  targetSel.onchange();
  const compare = select([[">","高于"],["<","低于"],[">=","至少"],["<=","至多"]]);
  const comparison = field("阈值比较", compare);
  trigType.onchange = () => {
    comparison.hidden = trigType.value === "time";
    trigVal.type = comparison.hidden ? "time" : "number";
    trigVal.value = comparison.hidden ? "08:00" : trigType.value === "humidity" ? "70" : "26";
  };
  trigType.onchange();
  const visForm = form(
    [
      field("规则名称", ruleName),
      node("div", { class: "fields row" }, field("触发条件类型", trigType), field("触发时间或阈值", trigVal)),
      field("触发后执行动作", targetSel),
      comparison, operation,
    ],
    "保存可视化规则",
    async () => {
      const trigger =
        trigType.value === "time"
          ? { type: "time", at: trigVal.value.trim() }
          : { type: trigType.value, op: compare.value, value: Number(trigVal.value) };
      const payload = {
        name: ruleName.value.trim() || "新建自动化",
        trigger,
        conditions: [],
        frequency: "recurring",
        priority: 10,
        enabled: true,
      };
      if (targetSel.value.startsWith("skill:")) {
        const [, sid, rev] = targetSel.value.split(":");
        payload.skill_id = sid;
        payload.skill_revision = Number(rev);
      } else {
        payload.steps = [{ device: targetSel.value.slice(4), desired: { status: status.value } }];
      }
      await api("/automations", "POST", payload);
      await render();
      notice("自动化规则已保存。");
    },
  );

  return panel(
    "定时与联动",
    rows.length ? rows : para("暂无定时或联动规则。", "empty"),
    nlForm,
    node("details", { class: "inline-more" }, node("summary", {}, "按条件向导配置"), visForm),
    node("details", { class: "inline-more" }, node("summary", {}, "高级 JSON 配置"), laboratory([
      ["/automations", "添加规则", { name:"晨间阅读", trigger:{type:"time",at:"08:00"}, enabled:false,
        steps: controllable.length ? [{device:controllable[0].id,desired:{status:"开"}}] : [] }],
    ], "自动化规则（JSON）", render)),
    runtimeBtn,
  );
}

/* Native SVG Chart Helpers */
function renderLineChartSvg(seriesList, labels, yUnit = "°C", title = "24 小时室温预测") {
  const w = 460,
    h = 190,
    padL = 42,
    padR = 16,
    padT = 18,
    padB = 28;
  const allVals = seriesList.flatMap((s) => s.values);
  const minY = Math.floor(Math.min(...allVals) - 1);
  const maxY = Math.ceil(Math.max(...allVals) + 1);
  const spanY = Math.max(1, maxY - minY);
  const xAt = (i, n) => padL + (i / Math.max(1, n - 1)) * (w - padL - padR);
  const yAt = (v) => padT + (1 - (v - minY) / spanY) * (h - padT - padB);
  const colors = ["#196a53", "#c96a2b", "#2e6b9e", "#7a4b8c"];

  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h}`, class: "svg-chart", role: "img", "aria-label": title });
  for (let g = 0; g <= 3; g++) {
    const val = minY + (spanY * g) / 3;
    const y = yAt(val);
    svg.append(
      svgEl("line", { x1: padL, y1: y, x2: w - padR, y2: y, stroke: "#dfe5dc" }),
      svgEl("text", { x: 6, y: y + 4, fill: "#52665f", "font-size": "10" }, `${val.toFixed(1)}${yUnit}`),
    );
  }
  seriesList.forEach((s, idx) => {
    const color = colors[idx % colors.length];
    const pts = s.values.map((v, i) => `${xAt(i, s.values.length)},${yAt(v)}`).join(" ");
    svg.append(svgEl("polyline", { fill: "none", stroke: color, "stroke-width": "2.4", points: pts }));
    s.values.forEach((v, i) => {
      svg.append(svgEl("circle", { cx: xAt(i, s.values.length), cy: yAt(v), r: "3.2", fill: color }));
    });
    svg.append(
      svgEl("text", { x: padL + idx * 135, y: 12, fill: color, "font-size": "11", "font-weight": "600" }, `● ${s.name}`),
    );
  });
  labels.forEach((lb, i) => {
    if (labels.length > 8 && i % 4 && i !== labels.length - 1) return;
    svg.append(
      svgEl("text", { x: xAt(i, labels.length) - 10, y: h - 8, fill: "#52665f", "font-size": "10" }, lb),
    );
  });
  return svg;
}

function renderBarChartSvg(watts, limitW, prices) {
  const w = 460,
    h = 180,
    padL = 46,
    padR = 16,
    padT = 20,
    padB = 28;
  const maxW = Math.max(limitW * 1.1, ...watts, 500);
  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h}`, class: "svg-chart", role: "img", "aria-label": "24 小时电网负荷与功率上限" });
  const yAt = (v) => padT + (1 - v / maxW) * (h - padT - padB);
  const limY = yAt(limitW);
  svg.append(
    svgEl("line", { x1: padL, y1: limY, x2: w - padR, y2: limY, stroke: "#b4583e", "stroke-dasharray": "4 3" }),
    svgEl("text", { x: padL + 4, y: limY - 4, fill: "#b4583e", "font-size": "10" }, `全屋上限 ${limitW}W`),
  );
  const slotW = (w - padL - padR) / Math.max(1, watts.length);
  watts.forEach((val, i) => {
    const bx = padL + i * slotW + 1;
    const bw = Math.max(2, slotW - 2);
    const by = yAt(val);
    const bh = h - padB - by;
    svg.append(
      svgEl("rect", { x: bx, y: by, width: bw, height: Math.max(1, bh), rx: "2", fill: "#196a53" },
        svgEl("title", {}, `+${i}h · ${val} W · ¥${prices[i]}/kWh`)),
    );
    if (!(i % 4)) svg.append(svgEl("text", {x: bx, y: h-9, fill: "#52665f", "font-size":"10"}, `+${i}h`));
  });
  return svg;
}

function visualHouseholdHub() {
  const tabs = [
    ["comfort", "全家舒适温度"],
    ["thermal", "室温变化预测"],
    ["energy", "峰谷省电排程"],
    ["causal", "居家状态诊断"],
  ];
  let active = "comfort";
  const stage = block();

  function renderComfort() {
    const m1Ideal = input("", "21", "number"),
      m1Min = input("", "19", "number"),
      m1Max = input("", "25", "number");
    const m2Ideal = input("", "25", "number"),
      m2Min = input("", "22", "number"),
      m2Max = input("", "27", "number");
    const out = block();
    const climate = state.devices.filter(d => d.type === "climate" && d.available !== false);
    const target = select(climate.map(d => [d.id, d.name]));
    function preference(label, control) {
      control.type = "range";
      control.min = 16;
      control.max = 30;
      control.step = .5;
      const value = node("output", {}, control.value + " °C");
      control.oninput = () => { value.textContent = control.value + " °C"; out.replaceChildren(); };
      return block(field(label,control),value);
    }
    return block(
      node("div", { class: "fields row" }, preference("成员一偏好°C", m1Ideal), field("最低°C", m1Min), field("最高°C", m1Max)),
      node("div", { class: "fields row" }, preference("成员二偏好°C", m2Ideal), field("最低°C", m2Min), field("最高°C", m2Max)),
      climate.length ? field("同步到空调", target) : null,
      button(
        "计算全家舒适温度",
        async () => {
          const r = await api("/household/preferences.solve", "POST", {
            min: 16,
            max: 30,
            step: 0.5,
            members: [
              { id: "成员一", ideal: Number(m1Ideal.value), min: Number(m1Min.value), max: Number(m1Max.value) },
              { id: "成员二", ideal: Number(m2Ideal.value), min: Number(m2Min.value), max: Number(m2Max.value) },
            ],
          });
          if (r.state !== "agreed") {
            out.replaceChildren(para(`两位成员的舒适区间没有交集`, "message error"));
            return;
          }
          const ac = climate.find(d => d.id === target.value);
          target.onchange = () => out.replaceChildren();
          out.replaceChildren(
            node(
              "div",
              { class: "mini-card" },
              spread(node("h3", {}, `建议室温：${r.setting} °C`), node("span", { class: "tag" }, `${r.feasible_range[0]}–${r.feasible_range[1]}°C`)),
              para(
                Object.entries(r.deviations || {})
                  .map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v}°C`)
                  .join(" · "),
              ),
              ac
                ? button(
                    `一键调至 ${r.setting}°C`,
                    async () => {
                      const receipt = await api(`/devices/${enc(ac.id)}/actions`, "POST", {
                        request_id: uid(),
                        desired: { status: "开", temperature: r.setting },
                      });
                      notice(`${ac.name} · ${r.setting}°C · ${phases[receipt.status] || receipt.status}`, receipt.status !== "succeeded");
                    },
                    "primary",
                  )
                : null,
            ),
          );
        },
        "primary",
      ),
      out,
    );
  }

  function renderThermal() {
    const roomIn = input("", "书房"),
      insideIn = input("", "19.5", "number"),
      outsideIn = input("", "9", "number"),
      targetIn = input("", "22", "number");
    const out = block();
    const modelSource = select([["sample","默认房间估算"],["saved","房间历史曲线"]]);
    return block(
      node("div", { class: "fields row" }, field("房间", roomIn), field("当前室温°C", insideIn), field("室外温度°C", outsideIn), field("目标温度°C", targetIn)),
      field("预测依据", modelSource),
      button(
        "生成 24 小时温度预测",
        async () => {
          const room = (modelSource.value === "sample" ? "示例·" : "") + (roomIn.value.trim() || "书房");
          if (modelSource.value === "sample") await api("/household/thermal.fit", "POST", {
            room,
            step_minutes: 60,
            samples: [
              { inside: 20, outside: 10, power_kw: 0, next_inside: 19 },
              { inside: 20, outside: 20, power_kw: 2, next_inside: 21.6 },
              { inside: 18, outside: 8, power_kw: 2, next_inside: 18.6 },
            ],
          });
          const amb = Number(outsideIn.value);
          const inside = Number(insideIn.value);
          const target = Number(targetIn.value);
          const outside = Array.from({length: 24}, (_, i) => amb + 2 * Math.sin((i - 5) * Math.PI / 12));
          const prices = outside.map((_, i) => i < 7 ? .35 : i >= 17 && i < 22 ? .95 : .65);
          const opt = await api("/household/thermal.optimize", "POST", {
              room,
              inside,
              outside,
              prices,
              min_temp: target - 0.5,
              max_temp: target + 1.5,
              max_power_kw: 2.5,
            });
          const prev = await api("/household/thermal.preview", "POST", {
            room,
            inside,
            outside,
            prices,
            actions: {
              关闭待机: outside.map(() => 0),
              恒定功率: outside.map(() => 2),
              错峰温控: opt.powers_kw,
            },
          });
          const series = Object.entries(prev.actions).map(([name, info]) => ({
            name: `${name} (¥${info.cost.toFixed(2)})`,
            values: [inside, ...info.temperatures],
          }));
          const stepHours = prev.step_minutes / 60;
          const horizon = stepHours * outside.length;
          const labels = outside.map((_, i) => "+" + Number(((i + 1) * stepHours).toFixed(2)) + "h");
          out.replaceChildren(
            para(`错峰温控在 ${horizon} 小时后预计达到 ${opt.temperatures.at(-1).toFixed(1)} °C，总耗电 ${opt.energy_kwh.toFixed(2)} kWh，电费 ¥${opt.cost.toFixed(2)}。`),
            renderLineChartSvg(series, ["当前", ...labels], "°C", horizon + " 小时室温预测"),
            renderLineChartSvg([{name:"最优功率",values:opt.powers_kw}], labels, "kW", horizon + " 小时最优温控功率"),
            para(`模型拟合均方根误差 RMSE：${prev.fit_rmse_c.toFixed(3)} °C`),
          );
        },
        "primary",
      ),
      out,
    );
  }

  function renderEnergy() {
    const limitIn = input("", "2200", "number"),
      washWatts = input("", "900", "number"),
      evWatts = input("", "1200", "number");
    const out = block();
    return block(
      node("div", { class: "fields row" }, field("全屋功率上限 (W)", limitIn), field("洗衣烘干 (W)", washWatts), field("夜间充电/储热 (W)", evWatts)),
      button(
        "生成省电错峰计划",
        async () => {
          const start = new Date();
          start.setHours(start.getHours()+1, 0, 0, 0);
          const prices = Array.from({length: 24}, (_, i) => {
            const hour = (start.getHours() + i) % 24;
            return hour < 7 ? .32 : hour >= 17 && hour < 22 ? .92 : .65;
          });
          const origin = start.toISOString();
          const res = await api("/household/energy.schedule", "POST", {
            id: "home-" + uid(),
            origin,
            slot_minutes: 60,
            prices,
            base_w: prices.map(p => p > .9 ? 400 : 250),
            pv_w: prices.map((_, i) => {
              const hour = (start.getHours()+i)%24;
              return hour >= 10 && hour <= 15 ? 150 : 0;
            }),
            grid_limit_w: Number(limitIn.value),
            jobs: [
              { id: "洗衣烘干", watts: Number(washWatts.value), duration: 2, earliest: 0, deadline: 24 },
              { id: "夜间储热", watts: Number(evWatts.value), duration: 2, earliest: 1, deadline: 24 },
            ],
          });
          if (res.state !== "scheduled") {
            out.replaceChildren(para(`当前功率上限下不可行：${res.reason || res.state}`, "message error"));
            return;
          }
          const choices = state.devices.filter(d => ["switch","light","climate","fan"].includes(d.type) && d.available !== false);
          const bindings = Object.keys(res.job_starts).map(job => [job, select([["","选择设备"], ...choices.map(d => [d.id,d.name])])]);
          const saved = block();
          const compile = form(bindings.map(([job, ctrl]) => field(job + "绑定设备", ctrl)), "生成排程任务", async () => {
            if (bindings.some(([,ctrl]) => !ctrl.value)) throw Error("请为每个负荷选择已授权设备。");
            const devices = Object.fromEntries(bindings.map(([job, ctrl]) => [job, ctrl.value]));
            const result = await api("/household/energy.automate","POST",{
              schedule_id: res.id, expected_revision: res.revision, devices,
            });
            compile.hidden = true;
            saved.replaceChildren(para(`已为本次排程创建 ${result.rules.length} 条定时启停规则。`),
              button("查看排程任务", () => go("tasks"), "textbtn"));
          });
          out.replaceChildren(
            node(
              "div",
              { class: "mini-card" },
              spread(node("h3", {}, `预计总购电费：¥${res.cost.toFixed(2)}`), node("span", { class: "tag" }, `${res.imported_kwh.toFixed(2)} kWh`)),
              para(
                Object.entries(res.job_starts)
                  .map(([j, s]) => `${j}：第 ${s + 1} 时段启动`)
                  .join(" · "),
              ),
              renderBarChartSvg(res.grid_w, Number(limitIn.value), prices),
              renderLineChartSvg([{name:"购电单价",values:prices}], prices.map((_, i) => `+${i}h`), "¥", "24 小时分时电价"),
              compile, saved,
            ),
          );
        },
        "primary",
      ),
      out,
    );
  }

  function renderCausal() {
    const out = block();
    const room = input("房间", state.room || "客厅");
    const outcome = select([["temperature","温度（°C）"],["humidity","湿度（%）"],["energy_kwh","用电量（kWh）"]]);
    const device = select([["","房间内设备"], ...state.devices.filter(d => ["climate","switch","fan"].includes(d.type)).map(d => [d.id,d.name])]);
    return block(
      node("div", {class:"fields row"},field("诊断房间",room),field("观测指标",outcome),field("分析设备",device)),
      button("从家庭事件分析", async () => {
        const r = await api("/household/diagnosis.from_events","POST",{
          room: room.value, outcome: outcome.value, device: device.value || undefined, backend:"local",
        });
        out.replaceChildren(node("div",{class:"mini-card"}, node("h3",{},r.state === "estimated" ?
          "调整后效应 " + Number(r.adjusted_effect).toFixed(2) : "观测不足，暂无法归因"),
          para(r.interval_95 ? "95% 置信区间 " + r.interval_95.map(x => x.toFixed(2)).join(" 至 ") : r.reason || ""),
          para(`纳入 ${r.n || 0} 个观测 · 事件 ${(r.evidence_event_ids || []).join("、") || "无"}`)));
      }, "primary"),
      actions(
        button(
          "使用示例估计温度效应",
          async () => {
            const observations = [0, 1].flatMap((sun) =>
              [0, 1].flatMap((ac) =>
                [-0.15, 0.15, 0.05].map((noise) => ({
                  outdoor_sun: sun,
                  ac_cooling: ac,
                  room_temp: 26 + sun * 2.4 - ac * 2.1 + noise,
                })),
              ),
            );
            const r = await api("/household/diagnosis.estimate", "POST", {
              treatment: "ac_cooling",
              outcome: "room_temp",
              confounders: ["outdoor_sun"],
              observations,
              backend: "local",
            });
            out.replaceChildren(
              node(
                "div",
                { class: "mini-card" },
                node("h3", {}, `示例调整后效应：${r.adjusted_effect.toFixed(2)} °C`),
                para(`未控制日照粗差：${r.unadjusted_effect.toFixed(2)} °C · 95% 置信区间 [${r.interval_95[0].toFixed(2)}, ${r.interval_95[1].toFixed(2)}]`),
              ),
            );
          },
          "primary",
        ),
        button("用示例传感器记录推断活动", async () => {
          await api("/household/activity.train", "POST", {
            model: "console-sample",
            source: "控制台示例标注",
            samples: [
              { label: "书房阅读", sensor: "light.desk", value: "开" },
              { label: "书房阅读", sensor: "desk.seat", value: "是" },
              { label: "卧室休息", sensor: "light.bed", value: "关" },
              { label: "卧室休息", sensor: "bed.occ", value: "是" },
            ],
          });
          const inf = await api("/household/activity.infer", "POST", {
            model: "console-sample",
            observations: [
              { sensor: "light.desk", value: "开", at: new Date().toISOString() },
              { sensor: "desk.seat", value: "是", at: new Date().toISOString() },
            ],
          });
          out.replaceChildren(
            node(
              "div",
              { class: "mini-card" },
              node("h3", {}, `当前推断活动：${inf.activity || inf.state}`),
              para(`置信度 ${Math.round((inf.confidence || 0) * 100)}% · 有效传感器证据 ${inf.evidence?.length || 0} 条`),
            ),
          );
        }),
      ),
      out,
    );
  }

  const tabBtns = tabs.map(([id, label]) =>
    button(label, () => {
      active = id;
      tabBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(tabs[i][0] === id)));
      updateSub();
    }, "tool-tab", { "aria-pressed": String(id === active) }),
  );
  function updateSub() {
    notice();
    if (active === "comfort") stage.replaceChildren(renderComfort());
    else if (active === "thermal") stage.replaceChildren(renderThermal());
    else if (active === "energy") stage.replaceChildren(renderEnergy());
    else stage.replaceChildren(renderCausal());
  }
  updateSub();
  return block(node("div", { class: "tool-tabs", role: "tablist" }, ...tabBtns), stage);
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
    ["house", "舒适与节能"],
    ["voice", "房间语音测试"],
    ["sense", "图像与声音识别"],
    ["decision", "指令理解测试"],
  ]);
  const areaWrap = node("div");
  function update() {
    let view;
    if (type.value === "house") view = block(visualHouseholdHub(), node("details", { class: "dev-drawer" },
      node("summary", {}, "高级实验室 · JSON 接口"), laboratory(householdOptions())));
    if (type.value === "decision") view = decisionForm();
    if (type.value === "sense") view = perceptionForm();
    if (type.value === "voice") view = voiceForm();
    areaWrap.replaceChildren(view);
  }
  type.onchange = update;
  update();
  const friendlyProviders = {
    laya: "本地语义理解",
    jev: "云端深度理解",
    audio: "环境声音感知",
    vision: "空间视觉定位",
    speech: "离线实时语音",
    home_assistant: "智能家居网关",
    chat_model: "自然对话引擎",
  };
  const modes = Object.entries(state.overview.providers).map(([k, enabled]) =>
    node(
      "div",
      { class: "provider-row" },
      node("span", { class: "provider-name" }, friendlyProviders[k] || providers[k] || k),
      node("span", { class: "provider-badge" + (enabled ? " is-online" : "") },
        node("i", { "aria-hidden": "true" }),
        enabled ? "已连接" : "本地运行"),
    ),
  );
  return node(
    "div",
    { class: "layout-main-aside" },
    panel("家庭智能管家", field("功能模块", type), node("hr", { class: "divider" }), areaWrap),
    panel("服务运行状态", node("div", { class: "provider-list" }, ...modes)),
  );
}

function upload(accept) {
  return node("input", { type: "file", accept });
}

async function fileValue(control) {
  const f = control.files[0];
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
    name = input("例如：杯子");
  const output = block();
  return block(
    node("div", { class: "fields row" }, field("所在房间", room), field("镜头名称（可选）", view)),
    form(field("照片（定位室内物品位置）", image), "观察照片", async () => {
      const f = await fileValue(image);
      const r = await api("/vision/observations", "POST", {
        image: bytes64(new Uint8Array(await f.arrayBuffer())),
        mime: f.type,
        room: room.value,
        view_id: view.value || undefined,
      });
      output.replaceChildren(
        node(
          "div",
          { class: "mini-card" },
          node("h3", {}, `识别出 ${r.objects?.length || 0} 个物体`),
          para((r.objects || []).map((o) => `${o.name} [${o.bbox.map((v) => v.toFixed(2)).join(", ")}]`).join(" · ")),
        ),
      );
    }),
    form(field("查找物品最后位置", name), "查看最后出现的位置", async () => {
      const r = await api(`/objects/${enc(name.value)}?room=${enc(room.value)}`);
      output.replaceChildren(
        r
          ? node("div", { class: "mini-card" }, node("h3", {}, `${r.name} 在 ${r.room}`), para(`时间：${stamp(r.observed_at)} · 视角：${r.view_id}`))
          : para("未找到该物品的近期视觉记录。", "empty"),
      );
    }),
    form(
      [field("声音文件（最长 30 秒）", audio), field("候选声音类别", labels)],
      "识别声音事件",
      async () => {
        const r = await api("/audio/events", "POST", {
          pcm: Array.from(await mono(audio)),
          sample_rate: 16000,
          room: room.value,
          labels: labels.value
            .split(/[,，]/)
            .map((x) => x.trim())
            .filter(Boolean),
        });
        output.replaceChildren(
          node(
            "div",
            { class: "mini-card" },
            spread(node("h3", {}, `识别结果：${r.label || "待人工复核"}`), node("span", { class: "tag" }, `处置策略：${r.handling}`)),
            para(`提供方：${r.provider} · 声压 RMS ${(r.evidence?.rms || 0).toFixed(4)}`),
          ),
        );
      },
    ),
    output,
  );
}

function voiceForm() {
  const sid = state.voice?.sid || uid();
  const room = input("房间", "书房"),
    output = block(),
    audio = upload("audio/*"),
    phrase = input("输入要朗读的文字", "书桌灯已为您调至舒适亮度"),
    entities = input("可识别名称，用逗号分隔", "书桌灯,床头灯,客厅空调");
  const update = (r) => {
    state.voice = { sid, lease: r.lease, revision: r.revision };
    output.replaceChildren(
      node(
        "div",
        { class: "mini-card" },
        spread(node("h3", {}, `会话状态：${phases[r.status] || r.status}`), node("span", { class: "tag" }, r.room || room.value)),
        r.transcript ? para(`识别文本：${r.transcript}`) : null,
        r.transcript
          ? button(
              "将识别文本发送给家庭助手执行",
              async () => {
                await sendChatTurn(r.transcript, {room:r.room === "home" ? "" : r.room});
                await go("home");
              },
              "primary",
            )
          : null,
      ),
    );
  };
  const call = (action, data = {}) =>
    api(`/voice/${enc(sid)}`, "POST", {
      action,
      ...(state.voice?.sid === sid ? { lease: state.voice.lease } : {}),
      ...data,
    });
  const move = button("移到该房间", async () => update(await call("move", { room: room.value })));
  const stop = button("打断播报", async () => {
    state.playback?.close();
    state.playback = null;
    update(await call("interrupt"));
  });
  const listen = form(
    [field("语音文件（最长 30 秒）", audio), field("涉及的设备或物品", entities)],
    "识别语音文件",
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
        const dv = new DataView(data.buffer);
        chunk.forEach((v, j) =>
          dv.setInt16(j * 2, Math.round(Math.min(1, Math.max(-1, v)) * 32767), true),
        );
        update(await call("audio", { lease, sample_rate: 16000, pcm: bytes64(data) }));
      }
      update(await call("end", { lease }));
    },
  );
  const say = form(field("本地 TTS 播报内容", phrase), "流式朗读", async () => {
    if (state.playback) await interruptHomeVoice();
    if (state.voice?.sid !== sid) update(await call("start", {room:room.value}));
    const started = await call("say", {text:phrase.value});
    update(started);
    await playReply("/voice/" + enc(sid), started.lease);
  });
  return block(field("当前房间", room), actions(move, stop), listen, say, output);
}

function scenarioSplits(preset = "focus_co2") {
  const build = (day, shift) => {
    if (preset === "clarification") {
      // Different sessions, room counts and candidate counts in each evaluation partition.
      const offset = shift / 10;
      return [[2+offset,1,true,"ask_device"],[3+offset,2+offset,false,"ask_room"],
        [4+offset,1,true,"ask_device"],[5+offset,2,false,"ask_room"]].map(([count,rooms,known,expected],i) => ({
          id: day + "-clarify-" + i, group: day + "-dialog-" + i,
          context:{candidate_count:count, room_count:rooms, room_known:known}, expected,
        }));
    }
    if (preset === "focus_co2") {
      const cases = [
        { room: "bed", hour: 23, co2: 620 + shift, expected: "安静免打扰" },
        { room: "bed", hour: 23, co2: 1180 + shift, expected: "新风换气提醒" },
        { room: "study", hour: 15, co2: 640 + shift, expected: "提醒喝水" },
        { room: "study", hour: 15, co2: 1220 + shift, expected: "新风换气提醒" },
      ];
      return cases.map((c, i) => ({
        id: `${day}-${i}`,
        group: `${day}-s${i % 2}`,
        context: { room: c.room, hour: c.hour, co2: c.co2 },
        expected: c.expected,
      }));
    }
    return [
      { id: `${day}-0`, group: `${day}-a`, context: { room: "bed", period: "night" }, expected: "安静免打扰" },
      { id: `${day}-1`, group: `${day}-b`, context: { room: "study", period: "day" }, expected: "提醒喝水" },
    ];
  };
  return {
    train: build("2026-11-25", 0),
    validation: build("2026-11-26", 10),
    holdout: build("2026-11-27", 20),
  };
}

function describeFields(fields = {}) {
  const names = {status:"状态",brightness:"亮度",temperature:"温度",position:"开合度",volume_level:"音量",hvac_mode:"空调模式",percentage:"风速"};
  return Object.entries(fields).map(([key,value]) => (names[key] || key) + " " + value).join("，");
}

function describeArtifact(artifact) {
  if (artifact == null) return "历史版本没有保存基线内容。";
  if (typeof artifact === "string") {
    if (artifact.trimStart().startsWith("{")) {
      try { return describeArtifact(JSON.parse(artifact)); } catch { /* Treat a literal as text. */ }
    }
    return artifact;
  }
  const ops = {ge:"≥", lt:"<", eq:"=", ne:"≠"};
  const lines = (artifact.rules || []).map(rule => {
    const clauses = Array.isArray(rule.when) ? rule.when.map(c => c.field + " " + (ops[c.op] || c.op) + " " + c.value) :
      Object.entries(rule.when || {}).map(([k,v]) => k + " = " + v);
    return "当 " + clauses.join(" 且 ") + " → " + rule.action;
  });
  for (const [key, action] of Object.entries(artifact.cases || {})) {
    let values;
    try { values = JSON.parse(key); } catch { values = [key]; }
    lines.push("当 " + (artifact.fields || []).map((f,i) => f + " = " + values[i]).join(" 且 ") + " → " + action);
  }
  if ("fallback" in artifact || "default" in artifact) lines.push("其他情况 → " + (artifact.fallback ?? artifact.default));
  return lines.join("\n") || "未保存规则";
}

async function readSampleCsv(file) {
  if (!file || file.size > 8 * 1024 * 1024) throw Error("请为每个分组选择不超过 8 MiB 的 CSV 文件。");
  const csv = (await file.text()).replace(/^\uFEFF/, "");
  const records = [];
  let values = [], value = "", quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      if (quoted && csv[i+1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && ch === ",") { values.push(value.trim()); value = ""; }
    else if (!quoted && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && csv[i+1] === "\n") i++;
      values.push(value.trim());
      if (values.some(Boolean)) records.push(values);
      values = []; value = "";
    } else value += ch;
  }
  if (quoted) throw Error(file.name + " 有未闭合的 CSV 引号。");
  values.push(value.trim());
  if (values.some(Boolean)) records.push(values);
  const keys = records.shift() || [];
  const reserved = ["id","group","expected"];
  if (keys.length < 4 || new Set(keys).size !== keys.length || keys.some(k => !k) || !reserved.every(k => keys.includes(k)))
    throw Error(file.name + " 需要 id、group、expected 以及至少一个情境列。");
  if (!records.length || records.length > 512) throw Error(file.name + " 每组需要 1 至 512 条样本。");
  return records.map((cells, idx) => {
    if (cells.length !== keys.length) throw Error(file.name + " 第 " + (idx+2) + " 行列数不符。");
    const row = {context:Object.create(null)};
    keys.forEach((k,i) => {
      const v = cells[i];
      if (reserved.includes(k)) row[k] = v;
      else if (v) row.context[k] = Number.isFinite(Number(v)) ? Number(v) : v === "true" ? true : v === "false" ? false : v;
    });
    return row;
  });
}

async function evolution() {
  const [history, models] = await Promise.all([api("/evolution"), api("/models")]);
  const isOwner = state.principal.role === "owner" && state.principal.devices?.includes("*");
  const active = history.active || {};
  const shadows = history.shadows || {};
  const sharedActive = history.shared_active || {};
  const runSettings = state.experiment;

  function renderCandidateCard(r, scopeLevel = "member") {
    const relMap = scopeLevel === "household" ? sharedActive : active;
    const release = relMap[r.kind];
    const shadow = (scopeLevel === "household" ? history.shared_shadows : shadows)?.[r.kind];
    const isLive = release?.candidate_id === r.id;
    const isShadow = shadow?.candidate_id === r.id && (!shadow.status || shadow.status === "observing");
    const writable = state.principal.role !== "viewer" && (scopeLevel === "member" || isOwner);
    const parent = (scopeLevel === "member" ? history.candidates : history.shared_candidates)?.find(x => x.id === r.parent_id);
    const before = describeArtifact(r.baseline_artifact ?? parent?.artifact);
    const after = describeArtifact(r.artifact);
    const baseAcc = Math.round((r.heldout?.baseline ?? 0) * 100);
    const candAcc = Math.round((r.heldout?.candidate ?? 0) * 100);

    let badgeText = r.quarantined
      ? "已被熔断隔离"
      : isLive
        ? "线上生效中"
        : isShadow
          ? `影子观察中 (${shadow.comparisons}次)`
          : r.eligible
            ? "封存集达标"
            : "未超越基线";
    let badgeCls = "tag" + (r.quarantined ? " warn" : isShadow ? " shadow" : "");

    return node(
      "article",
      { class: "record" },
      spread(
        node("h3", {}, `${r.kind} · ${scopeLevel === "household" ? "全屋共享" : "个人策略"}`),
        node("span", { class: badgeCls }, badgeText),
      ),
      para(
        `封存评测准确率：${baseAcc}% → ${candAcc}% · 提供方 ${r.provider || "local"}` +
          (r.archive ? ` · 谱系档案 ${r.archive.length} 节点` : ""),
      ),
      para(`封存提升 ${candAcc - baseAcc} 个百分点` + (r.unseal_count ? ` · 本封存集已开封 ${r.unseal_count} 次` : "")),
      node("div", {class:"diff-columns"},
        block(node("strong",{},"评测基线"),node("div",{class:"diff-box"},before)),
        block(node("strong",{},"候选规则"),node("div",{class:"diff-box"},after))),
      shadow?.candidate_id === r.id ? para(`影子一致率 ${shadow.agreement_rate == null ? "待观察" : Math.round(shadow.agreement_rate*100) + "%"} · ${shadow.agreements}/${shadow.comparisons} 次`) : null,
      actions(
        writable && !isShadow && !isLive && !r.quarantined
          ? button(
              "旁路影子观察",
              async () => {
                await api(`/evolution/${enc(r.kind)}/shadow`, "POST", {
                  candidate_id: r.id,
                  expected_revision: shadow?.revision || 0,
                  scope_level: scopeLevel,
                });
                await render();
                notice("已进入线上旁路影子观察（零设备副作用）。");
              },
              "textbtn",
            )
          : null,
        writable && r.eligible && !isLive && !r.quarantined && r.parent_id === (release?.candidate_id ?? null)
          ? button(
              "正式启用候选",
              async () => {
                await api(`/evolution/${enc(r.kind)}/publish`, "POST", {
                  candidate_id: r.id,
                  expected_revision: release?.revision || 0,
                  scope_level: scopeLevel,
                });
                await render();
                notice("已启用候选版本（已自动挂载负反馈熔断保护）。");
              },
              "textbtn",
            )
          : null,
        button("完整谱系与指标", () => showDetails("候选评测报告", r), "textbtn"),
      ),
    );
  }

  const allCandidateCards = [
    ...(history.candidates || []).map((c) => renderCandidateCard(c, "member")),
    ...(history.shared_candidates || []).map((c) => renderCandidateCard(c, "household")),
  ];

  const releaseRows = [
    ...Object.entries(active).map(([k, r]) => [k, r, "member"]),
    ...Object.entries(sharedActive).map(([k, r]) => [k, r, "household"]),
  ]
    .filter(([, r]) => r && (r.candidate_id || r.auto_rolled_back_from))
    .map(([kind, r, scopeLevel]) =>
      node(
        "div",
        { class: "record" },
        spread(
          node("h3", {}, `${kind} (${scopeLevel === "household" ? "全屋" : "个人"})`),
          r.auto_rolled_back_from ? node("span", { class: "tag warn" }, "已触发自动熔断回滚") : null,
        ),
        para(`当前生效：${r.candidate_id || "初始安全基线"}`),
        r.candidate_id ? guardrailSummary(scopeLevel, kind, r) : null,
        r.history?.length && state.principal.role !== "viewer" && (scopeLevel === "member" || isOwner)
          ? button(
              "恢复上一版",
              async () => {
                await api(`/evolution/${enc(kind)}/rollback`, "POST", {
                  expected_revision: r.revision,
                  scope_level: scopeLevel,
                });
                await render();
                notice("已恢复上一版本。");
              },
              "textbtn",
            )
          : null,
      ),
    );

  function guardrailSummary(level, kind, release) {
    const map = (level === "member" ? history.guardrails : history.shared_guardrails) || {};
    const guard = map[kind] || map[kind + ":" + release.candidate_id] || {};
    const config = guard.config || release.guardrail || {};
    return block(para(`熔断观察窗 ${guard.samples || 0}/${config.window ?? 8} · 负反馈率 ${guard.bad_rate == null ? "待观察" : Math.round(guard.bad_rate*100) + "%"} · 阈值 ${Math.round((config.max_bad_rate ?? .5)*100)}%`),
      guard.bad_rate != null ? node("meter", {min:0,max:1,value:guard.bad_rate,"aria-label":"近期负反馈率"}) : null);
  }
  const opNodes = [[history.meta_improver,"个人"],[history.shared_meta_improver,"全屋"]].flatMap(([report, scope]) => {
    const stats = Object.entries(report?.operator_stats || {});
    const max = Math.max(...stats.map(([,st]) => Math.abs(st.mean_gain || 0)), 0.001);
    return stats.map(([op, st]) => {
    const pct = Math.round(100 * Math.abs(st.mean_gain || 0) / max);
    return node(
      "div",
      { style: "margin-bottom:8px" },
      spread(node("small", {}, scope + " · " + (operatorLabels[op] || op)), node("small", {}, `调用 ${st.uses} 次 · 平均增益 ${(st.mean_gain || 0).toFixed(3)}`)),
      node("div", { class: "metric-bar" }, node("div", { class: "metric-fill", style: `width:${pct}%` })),
    );
    });
  });

  const devMap = new Map((state.devices || []).map((d) => [d.id, d.name]));
  const overrides = (history.overrides || []).slice(0, 6).map((ov) =>
    node(
      "div",
      { class: "record" },
      spread(node("strong", {}, devMap.get(ov.device) || ov.device), node("span", { class: "tag warn" }, `${ov.latency_s}s 后手动微调`)),
      para(`${describeFields(ov.agent_desired)} → 改为 ${describeFields(ov.human_desired)}`),
    ),
  );

  // Zero-JSON Visual RSI Launcher
  const presetSel = select([
    ["focus_co2", "示例 · 房间、时段与 CO₂ 浓度"],
    ["room_basic", "示例 · 房间提醒偏好"],
    ["custom","导入三组独立观测（CSV）"],
  ], runSettings.preset);
  const scopeSel = select([
    ["member", "个人私有策略（仅对自己生效）"],
    ...(isOwner ? [["household", "全屋共享默认策略（家庭成员继承）"]] : []),
  ], isOwner ? runSettings.scope : "member");
  scopeSel.onchange = () => { runSettings.scope = scopeSel.value; };
  const promptPurpose = select([["reminder","提醒规则"],["clarification","意图澄清提问"]], runSettings.purpose);
  promptPurpose.onchange = () => { runSettings.purpose = promptPurpose.value; };
  const genInput = input("", runSettings.generations || "3", "number"),
    budgetInput = input("", runSettings.budget || "6", "number");
  genInput.onchange = () => { runSettings.generations = genInput.value; };
  budgetInput.onchange = () => { runSettings.budget = budgetInput.value; };
  genInput.min = 1;
  genInput.max = 6;
  budgetInput.min = 2;
  budgetInput.max = 12;
  const groups = [["train","训练集"],["validation","验证集"],["holdout","封存集"]]
    .map(([key,title]) => ({key,title,ctrl:upload(".csv,text/csv")}));
  const files = block(para("每份 CSV 含 id、group、expected 和情境列。使用不同日期或会话分组，封存集只用于最终评测。"),
    groups.map(g => {
      const fileName = para(runSettings[g.key]?.name || "");
      g.ctrl.onchange = () => {
        runSettings[g.key] = g.ctrl.files[0];
        fileName.textContent = runSettings[g.key]?.name || "";
      };
      return block(field(g.title + " CSV",g.ctrl), fileName);
    }));
  files.hidden = presetSel.value !== "custom";
  presetSel.onchange = () => { runSettings.preset = presetSel.value; files.hidden = presetSel.value !== "custom"; };
  async function readSplits() {
    if (presetSel.value !== "custom") return scenarioSplits(presetSel.value);
    return Object.fromEntries(await Promise.all(groups.map(async g => [g.key, await readSampleCsv(runSettings[g.key])])));
  }

  const rsiLauncher = block(
    field("评测情境任务集", presetSel),
    files,
    field("GEPA 优化用途",promptPurpose),
    node("div", { class: "fields row" }, field("发布范围", scopeSel), field("进化代数", genInput), field("每代预算", budgetInput)),
    actions(
      button(
        "运行双层递归元进化 (DGM + Meta-UCB)",
        async () => {
          const splits = await readSplits();
          await api("/evolution/meta/search", "POST", {
            ...splits,
            generations: Number(genInput.value),
            budget: Number(budgetInput.value),
            scope_level: scopeSel.value,
          });
          await render();
          notice("已完成双层递归元进化并封存评测。");
        },
        "primary",
      ),
      button("自动合成 AST 规则代码", async () => {
        const splits = await readSplits();
        await api("/evolution/code/search", "POST", {
          ...splits,
          seed: JSON.stringify(splits.train[0].expected),
          budget: 16,
          scope_level: scopeSel.value,
        });
        await render();
        notice("已自动合成受限 AST 规则代码并完成独立沙箱评分。");
      }),
      button("GEPA 提示词反思搜索", async () => {
        const clarify = promptPurpose.value === "clarification";
        const splits = clarify && presetSel.value !== "custom" ? scenarioSplits("clarification") : await readSplits();
        await api("/evolution/prompts/search", "POST", {
          ...splits,
          purpose: promptPurpose.value,
          seed: clarify ? "ask_device" : splits.train[0].expected,
          budget: Math.max(24, splits.validation.length + 8),
          scope_level: scopeSel.value,
        });
        await render();
        notice("已完成 GEPA 结构化提示词反思优化。");
      }),
    ),
  );

  const fitted = (models.artifacts || []).map((m) => {
    const release = (models.active || []).find((x) => x.id === m.purpose);
    const current = release?.value?.version === m.version;
    return node(
      "div",
      { class: "record" },
      node("h3", {}, m.purpose),
      para(`${m.algorithm} · 校准后 NLL ${(m.calibration?.nll_after ?? 0).toFixed(3)} · ${current ? "使用中" : "待启用"}`),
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
                notice("已切换判断模型版本。");
              },
              "textbtn",
            ),
      ),
    );
  });

  const modelTraining = {
      labels: ["light.desk", "cover.living"],
      purpose: "device_target",
      train: [
        { text: "打开书桌阅读灯", label: "light.desk" },
        { text: "把书房台灯调亮", label: "light.desk" },
        { text: "拉开客厅窗帘", label: "cover.living" },
        { text: "把窗帘关上", label: "cover.living" },
      ],
      validation: [
        { text: "开启书桌灯光", label: "light.desk" },
        { text: "合上客厅窗帘", label: "cover.living" },
      ],
  };
  const quickFitBtn = button("更新本地语义理解", async () => {
    await api("/models/fit", "POST",modelTraining);
    await render();
    notice("本地语义理解已更新。");
  });
  const example = scenarioSplits();
  const lab = laboratory([
    ["/models/fit", "训练并校准本地判断模型",modelTraining],
    ["/evolution/search", "多代提醒策略搜索",{...example,generations:2,budget:4}],
    ["/evolution/feedback/search", "用已接受反馈训练",{validation:example.validation,holdout:example.holdout}],
    ["/evolution/code/evaluate","评估受限规则表达式",{source:'"新风换气提醒" if ctx["co2"] >= 1000 else "安静免打扰"',seed:'"安静免打扰"',
      development:example.train,holdout:example.holdout,runner:"expression"}],
  ], "输入数据（JSON）");

  const kpiStrip = node(
    "div",
    { class: "evo-kpi-strip" },
    node("div", { class: "evo-kpi" },
      node("small", {}, "运行策略"),
      node("b", {}, releaseRows.length ? `${releaseRows.length} 项已优化` : "安全基线"),
    ),
    node("div", { class: "evo-kpi" },
      node("small", {}, "已发现习惯"),
      node("b", {}, `${(history.skill_candidates || []).length} 项`),
    ),
    node("div", { class: "evo-kpi" },
      node("small", {}, "手动偏好记录"),
      node("b", {}, `${(history.overrides || []).length} 条`),
    ),
    node("div", { class: "evo-kpi" },
      node("small", {}, "本地理解模型"),
      node("b", {}, fitted.length ? `${fitted.length} 个版本` : "默认内置"),
    ),
  );

  const devDrawer = state.principal.role !== "viewer"
    ? node(
        "details",
        { class: "dev-drawer" },
        node("summary", {}, "高级实验室 · 算法优化与评测（开发者）"),
        node(
          "div",
          { class: "columns", style: "margin-top:14px" },
          block(
            panel("零代码自进化实验台 (Meta-RSI)", rsiLauncher),
            panel("外层元改进器算子收益 (Meta-UCB)", opNodes.length ? opNodes : para("暂无算子评测记录。", "empty")),
          ),
          block(
            panel("高级 JSON 评测", lab, button("刷新版本", render, "textbtn")),
            panel(
              "训练轨迹导出",
              button(
                "查看 Agent Lightning 训练轨迹",
                async () => showDetails("Lightning 导出样本", await api("/evolution/exports/lightning")),
                "textbtn",
              ),
            ),
          ),
        ),
      )
    : null;

  return node(
    "div",
    { class: "evo-page" },
    kpiStrip,
    node(
      "div",
      { class: "columns" },
      block(
        state.principal.role !== "viewer" ? voyagerSkillPanel(history.skill_candidates || []) : null,
        panel("策略保护与版本", releaseRows.length ? releaseRows : para("当前运行默认安全基线，异常时将自动回退。", "empty"), allCandidateCards.length ? node("div", { style: "margin-top:12px" }, allCandidateCards) : null),
      ),
      block(
        panel("你的手动微调习惯", overrides.length ? overrides : para("暂无手动微调记录。", "empty")),
        panel("本地语义理解", fitted.length ? fitted : para("使用内置本地理解能力。", "empty"), state.principal.role !== "viewer" ? quickFitBtn : null),
      ),
    ),
    devDrawer,
  );
}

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
          para("提供方会依次尝试校准学生模型、本地 Laya 语义教师，满足出网预算时才调用云端。"),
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
        button("依据与候选概率", () => showDetails("判断依据", r), "textbtn"),
      );
    },
  );

  const spQuery = input("例如：杯子旁边的灯", "书桌灯");
  const spRoom = input("例如：书房", "书房");
  const spOut = node("div");
  const spatialForm = form(
    [node("div", { class: "fields row" }, field("空间指代语句", spQuery), field("所在房间", spRoom))],
    "解析空间目标设备",
    async () => {
      const r = await api("/spatial/resolve", "POST", { query: spQuery.value, room: spRoom.value });
      spOut.replaceChildren(
        node(
          "div",
          { class: "mini-card" },
          node("h3", {}, r.device_id ? `定位设备：${r.device_id}` : "需要进一步澄清"),
          para(`候选：${(r.alternatives || []).join(", ") || "无"}`),
        ),
      );
    },
  );

  return block(
    request,
    out,
    node("details", {}, node("summary", {}, "结合房间视觉位置消歧设备"), block(spatialForm, spOut)),
  );
}

function bindingForm(d) {
  const view = input("例如：书房门口摄像头", (d.room || "room").toLowerCase()),
    room = input("例如：书房", d.room || "书房"),
    bounds = input("x1, y1, x2, y2", "0.15, 0.20, 0.45, 0.65"),
    revision = input("", "0", "number"),
    frameFile = upload("image/jpeg,image/png,image/webp");
  revision.min = 0;
  view.required = room.required = true;

  const previewStage = node("div", { class: "bbox-stage", hidden: true });
  const previewImg = node("img", { alt: "镜头画面预览", draggable: "false" });
  const rectEl = node("div", { class: "bbox-rect", hidden: true });
  previewStage.append(previewImg, rectEl);

  let dragStart = null;
  function updateRect(x1, y1, x2, y2) {
    const left = Math.min(x1, x2),
      top = Math.min(y1, y2),
      right = Math.max(x1, x2),
      bottom = Math.max(y1, y2);
    if (right <= left || bottom <= top) return;
    rectEl.hidden = false;
    Object.assign(rectEl.style, {
      left: `${left * 100}%`,
      top: `${top * 100}%`,
      width: `${(right - left) * 100}%`,
      height: `${(bottom - top) * 100}%`,
    });
    bounds.value = [left, top, right, bottom].map((v) => v.toFixed(3)).join(", ");
  }

  function relative(ev) {
    const r = previewImg.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (ev.clientX-r.left)/r.width)),
      Math.min(1, Math.max(0, (ev.clientY-r.top)/r.height))];
  }
  previewStage.onpointerdown = ev => {
    ev.preventDefault();
    dragStart = relative(ev);
    previewStage.setPointerCapture(ev.pointerId);
  };
  previewStage.onpointermove = ev => { if (dragStart) updateRect(...dragStart, ...relative(ev)); };
  previewStage.onpointercancel = () => { dragStart = null; };
  previewStage.onpointerup = (ev) => {
    if (!dragStart) return;
    updateRect(...dragStart, ...relative(ev));
    dragStart = null;
  };

  frameFile.onchange = () => {
    const f = frameFile.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    previewImg.onload = previewImg.onerror = () => URL.revokeObjectURL(url);
    previewImg.src = url;
    previewStage.hidden = false;
  };

  const f = form(
    [
      field("上传房间参考图并在图上拖拽画框（可选）", frameFile),
      previewStage,
      node("div", { class: "fields row" }, field("镜头名称", view), field("拍摄房间", room)),
      node("div", { class: "fields row" }, field("画面边界（0–1）", bounds), field("已有标注修订版", revision)),
    ],
    "保存镜头标注",
    async () => {
      const result = await api(`/spatial/devices/${enc(d.id)}`, "POST", {
        view_id: view.value,
        room: room.value,
        bbox: bounds.value.split(/[,，]/).map((x) => Number(x.trim())),
        expected_revision: Number(revision.value),
      });
      revision.value = String(result.revision);
      showDetails("镜头标注已保存", block(para(d.name + " · " + room.value + " · " + view.value),
        para("画面边界 " + bounds.value), para("修订 " + result.revision)));
    },
  );
  let loadVersion = 0;
  async function loadBinding() {
    const version = ++loadVersion;
    const submit = f.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const saved = await api(`/spatial/devices/${enc(d.id)}?room=${enc(room.value)}&view_id=${enc(view.value)}`);
      if (version !== loadVersion) return;
      revision.value = String(saved?.revision || 0);
      rectEl.hidden = true;
      if (saved?.bbox) updateRect(...saved.bbox);
      else bounds.value = "";
      submit.disabled = false;
    } catch (error) { notice(error.message, true); }
  }
  bounds.required = true;
  revision.readOnly = true;
  view.onchange = room.onchange = loadBinding;
  const details = node("details", {}, node("summary", {}, "标注设备在镜头中的位置（支持拖拽画框）"), f);
  details.ontoggle = () => { if (details.open) void loadBinding(); };
  return details;
}

function chatPolicyDialog(settings, commit) {
  const privacy = select(
    [
      ["private", "私密"],
      ["public", "可对外发送"],
    ],
    settings.privacy,
  );
  const network = node("input", { type: "checkbox", checked: settings.network });
  const cloud = node("input", { type: "checkbox", checked: settings.allow_cloud });
  const budget = input("", String(settings.budget_usd), "number"),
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
      "应用到后续发送",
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

start();
