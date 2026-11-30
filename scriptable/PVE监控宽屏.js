// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-purple; icon-glyph: server;

/**
 * PVE 宿主机监控宽屏小组件（Cyberpunk x PVE 风格）
 * 展示：CPU/内存占用、主要硬件温度（CPU/GPU/NVMe/SATA）、磁盘存储用量、底部更新时间
 *
 * 地址配置说明：
 * 1. 可直接填写下方 API_BASE_URL（例如 "http://<PVE_IP>:58080"）
 * 2. 若留空，首次在 Scriptable App 中运行时会弹窗引导填写并自动保存至本地
 * 3. 也支持在桌面小组件「Parameter」参数中直接传入接口地址
 */
const API_BASE_URL = "";

const CONFIG_FILE = "pve-metrics-config.json";
const HISTORY_FILE = "pve-metrics-history.json";
const MAX_HISTORY = 60;
const REQUEST_TIMEOUT_SEC = 6;

const THEME = {
  bgColors: [new Color("#141B2D"), new Color("#1E2246"), new Color("#26183A")],
  cardBg: new Color("#FFFFFF", 0.08),
  cardBorder: new Color("#00F0FF", 0.25),
  textPrimary: new Color("#EEF4FF"),
  textSecondary: new Color("#9FB3D1"),
  textMuted: new Color("#6E82A3"),
  neonCyan: new Color("#00F0FF"),
  pveOrange: new Color("#FF6E27"),
  neonPurple: new Color("#C06CFF"),
  neonGreen: new Color("#2EE59D"),
  warnAmber: new Color("#FFB020"),
  dangerRed: new Color("#FF4D6D"),
  barTrack: new Color("#FFFFFF", 0.12),
};

const fm = FileManager.local();

function getLocalPath(filename) {
  return fm.joinPath(fm.documentsDirectory(), filename);
}

function loadConfigUrl() {
  const param = (args.widgetParameter || "").trim();
  if (param) return param.replace(/\/+$/, "");

  const inline = API_BASE_URL.trim();
  if (inline) return inline.replace(/\/+$/, "");

  const path = getLocalPath(CONFIG_FILE);
  if (fm.fileExists(path)) {
    try {
      const parsed = JSON.parse(fm.readString(path));
      if (parsed && typeof parsed.apiBaseUrl === "string" && parsed.apiBaseUrl.trim()) {
        return parsed.apiBaseUrl.trim().replace(/\/+$/, "");
      }
    } catch (_) {}
  }
  return "";
}

function saveConfigUrl(url) {
  const cleaned = url.trim().replace(/\/+$/, "");
  fm.writeString(
    getLocalPath(CONFIG_FILE),
    JSON.stringify({ apiBaseUrl: cleaned, updatedAt: new Date().toISOString() }, null, 2)
  );
  return cleaned;
}

async function promptForApiUrl() {
  const alert = new Alert();
  alert.title = "配置 PVE 监控接口地址";
  alert.message = "请输入 pve-metrics-api 服务地址（含端口，例如 http://192.0.2.10:58080）";
  alert.addTextField("http://<PVE_IP>:58080", "");
  alert.addAction("保存并连接");
  alert.addCancelAction("取消");
  const idx = await alert.presentAlert();
  if (idx === -1) return "";
  const input = (alert.textFieldValue(0) || "").trim();
  if (!input) return "";
  const normalized = /^https?:\/\//i.test(input) ? input : `http://${input}`;
  return saveConfigUrl(normalized);
}

function appendHistory(snapshot) {
  try {
    const path = getLocalPath(HISTORY_FILE);
    let list = [];
    if (fm.fileExists(path)) {
      const parsed = JSON.parse(fm.readString(path));
      if (Array.isArray(parsed)) list = parsed;
    }
    list.push({
      unix: snapshot.unix,
      timestamp: snapshot.timestamp,
      cpu_pct: snapshot.cpu ? snapshot.cpu.usage_percent : null,
      mem_pct: snapshot.memory ? snapshot.memory.used_percent : null,
      cpu_c: snapshot.temperatures ? snapshot.temperatures.cpu_c : null,
      nvme_c: snapshot.temperatures ? snapshot.temperatures.nvme_c : null,
    });
    if (list.length > MAX_HISTORY) {
      list = list.slice(list.length - MAX_HISTORY);
    }
    fm.writeString(path, JSON.stringify(list));
  } catch (_) {}
}

async function fetchMetrics(baseUrl) {
  const req = new Request(`${baseUrl}/api/metrics`);
  req.timeoutInterval = REQUEST_TIMEOUT_SEC;
  return await req.loadJSON();
}

function formatUptime(seconds) {
  if (!seconds || seconds < 0) return "--";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatTime(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function tempColor(c) {
  if (c === null || c === undefined) return THEME.textMuted;
  if (c >= 75) return THEME.dangerRed;
  if (c >= 60) return THEME.warnAmber;
  return THEME.neonCyan;
}

function usageColor(pct, fallback) {
  if (pct >= 85) return THEME.dangerRed;
  if (pct >= 70) return THEME.warnAmber;
  return fallback;
}

function createGradientBackground() {
  const g = new LinearGradient();
  g.colors = THEME.bgColors;
  g.locations = [0, 0.55, 1];
  g.startPoint = new Point(0, 0);
  g.endPoint = new Point(1, 1);
  return g;
}

function drawProgressBar(percent, fillColor, width = 126, height = 5) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, width, height), height / 2, height / 2);
  ctx.addPath(track);
  ctx.setFillColor(THEME.barTrack);
  ctx.fillPath();

  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const fillW = Math.max(clamped > 0 ? height : 0, (width * clamped) / 100);
  if (fillW > 0) {
    const bar = new Path();
    bar.addRoundedRect(new Rect(0, 0, fillW, height), height / 2, height / 2);
    ctx.addPath(bar);
    ctx.setFillColor(fillColor);
    ctx.fillPath();
  }
  return ctx.getImage();
}

function addCard(parent) {
  const card = parent.addStack();
  card.layoutVertically();
  card.backgroundColor = THEME.cardBg;
  card.cornerRadius = 10;
  card.borderWidth = 0.8;
  card.borderColor = THEME.cardBorder;
  card.setPadding(7, 9, 7, 9);
  return card;
}

function addMetricRow(card, title, rightText, percent, barColor) {
  const top = card.addStack();
  top.centerAlignContent();
  const lbl = top.addText(title);
  lbl.font = Font.semiboldSystemFont(10);
  lbl.textColor = THEME.textSecondary;
  top.addSpacer();
  const val = top.addText(rightText);
  val.font = Font.boldMonospacedSystemFont(10);
  val.textColor = THEME.textPrimary;

  card.addSpacer(3);
  const img = card.addImage(drawProgressBar(percent, barColor, 114, 5));
  img.imageSize = new Size(114, 5);
}

function buildMessageWidget(title, subtitle) {
  const w = new ListWidget();
  w.backgroundGradient = createGradientBackground();
  w.setPadding(14, 16, 14, 16);

  const badge = w.addText("PVE // MONITOR");
  badge.font = Font.boldMonospacedSystemFont(11);
  badge.textColor = THEME.pveOrange;
  w.addSpacer(6);

  const t = w.addText(title);
  t.font = Font.boldSystemFont(14);
  t.textColor = THEME.textPrimary;
  w.addSpacer(4);

  const sub = w.addText(subtitle);
  sub.font = Font.systemFont(11.5);
  sub.textColor = THEME.textSecondary;
  return w;
}

function buildWidget(data) {
  const w = new ListWidget();
  w.backgroundGradient = createGradientBackground();
  w.setPadding(13, 16, 12, 16);

  // Header
  const header = w.addStack();
  header.centerAlignContent();

  const dot = header.addText("●");
  dot.font = Font.systemFont(9);
  dot.textColor = THEME.neonGreen;
  header.addSpacer(5);

  const title = header.addText(`PVE · ${(data.hostname || "NODE").toUpperCase()}`);
  title.font = Font.boldMonospacedSystemFont(11);
  title.textColor = THEME.textPrimary;

  header.addSpacer(6);
  const tag = header.addText("ONLINE");
  tag.font = Font.boldMonospacedSystemFont(8.5);
  tag.textColor = THEME.pveOrange;

  header.addSpacer();
  const up = header.addText(`UP ${formatUptime(data.uptime_seconds)}`);
  up.font = Font.mediumMonospacedSystemFont(9.5);
  up.textColor = THEME.textSecondary;

  w.addSpacer(6);

  // Main 2-column grid
  const body = w.addStack();
  body.layoutHorizontally();

  // Left Column: CPU & Memory + Disks
  const left = body.addStack();
  left.layoutVertically();

  const resCard = addCard(left);
  const cpuPct = data.cpu ? data.cpu.usage_percent : 0;
  const memUsed = data.memory ? data.memory.used_gb : 0;
  const memTotal = data.memory ? data.memory.total_gb : 0;
  const memPct = data.memory ? data.memory.used_percent : 0;

  addMetricRow(
    resCard,
    "CPU",
    `${cpuPct.toFixed(1)}%`,
    cpuPct,
    usageColor(cpuPct, THEME.neonCyan)
  );
  resCard.addSpacer(5);
  addMetricRow(
    resCard,
    "MEM",
    `${memUsed.toFixed(1)}/${memTotal.toFixed(0)}G`,
    memPct,
    usageColor(memPct, THEME.neonPurple)
  );

  left.addSpacer(6);
  const sysCard = addCard(left);
  const cores = data.cpu ? data.cpu.cores : "--";
  const l1 = data.cpu ? Number(data.cpu.load_1m || 0).toFixed(2) : "--";
  const l5 = data.cpu ? Number(data.cpu.load_5m || 0).toFixed(2) : "--";
  const swapPct = data.memory ? Number(data.memory.swap_used_percent || 0).toFixed(0) : "0";

  const sRow1 = sysCard.addStack();
  const s1L = sRow1.addText("LOAD");
  s1L.font = Font.semiboldSystemFont(9.5);
  s1L.textColor = THEME.textSecondary;
  sRow1.addSpacer();
  const s1V = sRow1.addText(`${l1} / ${l5}`);
  s1V.font = Font.boldMonospacedSystemFont(10);
  s1V.textColor = THEME.textPrimary;

  sysCard.addSpacer(3);
  const sRow2 = sysCard.addStack();
  const s2L = sRow2.addText(`${cores}C · SWAP`);
  s2L.font = Font.semiboldSystemFont(9.5);
  s2L.textColor = THEME.textSecondary;
  sRow2.addSpacer();
  const s2V = sRow2.addText(`${swapPct}%`);
  s2V.font = Font.boldMonospacedSystemFont(10);
  s2V.textColor = THEME.neonGreen;

  body.addSpacer(10);

  // Right Column: Temperatures & Storage
  const right = body.addStack();
  right.layoutVertically();

  // Temperatures card
  const tempCard = addCard(right);
  const tHead = tempCard.addStack();
  tHead.centerAlignContent();
  const tTitle = tHead.addText("TEMP");
  tTitle.font = Font.boldMonospacedSystemFont(9.5);
  tTitle.textColor = THEME.pveOrange;
  tHead.addSpacer();
  const loadTxt = tHead.addText(
    data.cpu ? `L:${Number(data.cpu.load_1m || 0).toFixed(2)}` : ""
  );
  loadTxt.font = Font.mediumMonospacedSystemFont(9);
  loadTxt.textColor = THEME.textMuted;

  tempCard.addSpacer(3);
  const temps = data.temperatures || {};
  const tempItems = [
    ["CPU", temps.cpu_c],
    ["GPU", temps.gpu_c],
    ["NVMe", temps.nvme_c],
    ["SATA", temps.sata_c],
  ];

  const tRow1 = tempCard.addStack();
  const tRow2 = tempCard.addStack();
  tempItems.forEach(([name, val], idx) => {
    const targetRow = idx < 2 ? tRow1 : tRow2;
    const cell = targetRow.addStack();
    cell.centerAlignContent();
    const n = cell.addText(`${name} `);
    n.font = Font.mediumSystemFont(9.5);
    n.textColor = THEME.textSecondary;
    const v = cell.addText(val !== undefined && val !== null ? `${Math.round(val)}°` : "--");
    v.font = Font.boldMonospacedSystemFont(10.5);
    v.textColor = tempColor(val);
    if (idx % 2 === 0) targetRow.addSpacer();
  });

  right.addSpacer(6);

  // Disk card
  const diskCard = addCard(right);
  const storages = (data.disks && data.disks.pve_storage) || [];
  const filesystems = (data.disks && data.disks.filesystems) || [];
  const dataPool = storages.find((s) => s.name === "data-lvm");
  const rootPool = storages.find((s) => s.name === "local") || filesystems.find((f) => f.mount === "/");

  if (rootPool) {
    addMetricRow(
      diskCard,
      "SYS",
      `${rootPool.used_gb.toFixed(1)}/${rootPool.total_gb.toFixed(0)}G`,
      rootPool.used_percent,
      usageColor(rootPool.used_percent, THEME.pveOrange)
    );
  }
  if (dataPool) {
    if (rootPool) diskCard.addSpacer(4);
    addMetricRow(
      diskCard,
      "VM盘",
      `${dataPool.used_gb.toFixed(1)}/${dataPool.total_gb.toFixed(0)}G`,
      dataPool.used_percent,
      usageColor(dataPool.used_percent, THEME.neonGreen)
    );
  }

  w.addSpacer();

  // Footer: Updated time
  const footer = w.addStack();
  footer.centerAlignContent();
  const parsedTime = data.timestamp ? new Date(data.timestamp) : new Date();
  const timeLabel = footer.addText(`更新于 ${formatTime(parsedTime)}`);
  timeLabel.font = Font.mediumMonospacedSystemFont(9);
  timeLabel.textColor = THEME.textMuted;

  footer.addSpacer();
  const modeText = footer.addText(data.cached ? "CACHED · 3S" : "LIVE");
  modeText.font = Font.boldMonospacedSystemFont(8.5);
  modeText.textColor = data.cached ? THEME.textMuted : THEME.neonCyan;

  return w;
}

async function main() {
  let baseUrl = loadConfigUrl();
  if (!baseUrl && config.runsInApp) {
    baseUrl = await promptForApiUrl();
  }

  let widget;
  if (!baseUrl) {
    widget = buildMessageWidget(
      "未配置 PVE 接口地址",
      "请点击进入 Scriptable 运行一次以填写地址，或在桌面小组件参数中填入 http://<PVE_IP>:58080"
    );
  } else {
    try {
      const data = await fetchMetrics(baseUrl);
      appendHistory(data);
      widget = buildWidget(data);
    } catch (err) {
      if (config.runsInApp) {
        const errAlert = new Alert();
        errAlert.title = "PVE 数据获取失败";
        errAlert.message = `当前地址：${baseUrl}\n错误：${err && err.message ? err.message : String(err)}`;
        errAlert.addAction("重新输入地址");
        errAlert.addCancelAction("取消");
        const choice = await errAlert.presentAlert();
        if (choice === 0) {
          const newUrl = await promptForApiUrl();
          if (newUrl) {
            const data = await fetchMetrics(newUrl);
            appendHistory(data);
            widget = buildWidget(data);
          }
        }
      }
      if (!widget) {
        widget = buildMessageWidget(
          "PVE 数据获取失败",
          `接口地址：${baseUrl}\n错误：${err && err.message ? err.message : String(err)}`
        );
      }
    }
  }

  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else {
    await widget.presentMedium();
  }
  Script.complete();
}

await main();
