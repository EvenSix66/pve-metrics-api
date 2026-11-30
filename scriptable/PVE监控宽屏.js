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

function drawArcSegment(ctx, cx, cy, r, stroke, percent, color) {
  // Background track
  const track = new Path();
  track.addEllipse(new Rect(cx - r, cy - r, r * 2, r * 2));
  ctx.addPath(track);
  ctx.setStrokeColor(THEME.barTrack);
  ctx.setLineWidth(stroke);
  ctx.strokePath();

  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  if (clamped <= 0) return;

  const steps = Math.max(8, Math.round((clamped / 100) * 60));
  const startAngle = -Math.PI / 2;
  const endAngle = startAngle + (2 * Math.PI * clamped) / 100;
  const arc = new Path();
  for (let i = 0; i <= steps; i++) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    const px = cx + r * Math.cos(a);
    const py = cy + r * Math.sin(a);
    if (i === 0) arc.move(new Point(px, py));
    else arc.addLine(new Point(px, py));
  }
  ctx.addPath(arc);
  ctx.setStrokeColor(color);
  ctx.setLineWidth(stroke);
  ctx.strokePath();

  for (const a of [startAngle, endAngle]) {
    const capX = cx + r * Math.cos(a) - stroke / 2;
    const capY = cy + r * Math.sin(a) - stroke / 2;
    ctx.setFillColor(color);
    ctx.fillEllipse(new Rect(capX, capY, stroke, stroke));
  }
}

function drawNestedRings(cpuPct, memPct, cpuColor, memColor, size = 62) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const stroke = 4.5;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = (size - stroke) / 2 - 1;
  const innerR = outerR - stroke - 3.5;

  drawArcSegment(ctx, cx, cy, outerR, stroke, cpuPct, cpuColor);
  drawArcSegment(ctx, cx, cy, innerR, stroke, memPct, memColor);

  ctx.setTextAlignedCenter();
  ctx.setTextColor(cpuColor);
  ctx.setFont(Font.boldMonospacedSystemFont(9.5));
  ctx.drawTextInRect(`${Math.round(cpuPct)}%`, new Rect(0, cy - 11, size, 12));

  ctx.setTextColor(memColor);
  ctx.setFont(Font.boldMonospacedSystemFont(9.5));
  ctx.drawTextInRect(`${Math.round(memPct)}%`, new Rect(0, cy + 1, size, 12));

  return ctx.getImage();
}

function addVerticalDivider(parent, height = 66) {
  const div = parent.addStack();
  div.size = new Size(1, height);
  div.backgroundColor = new Color("#FFFFFF", 0.12);
}

function addTempLine(parent, label, tempVal) {
  const row = parent.addStack();
  row.centerAlignContent();
  const dot = row.addText("●");
  dot.font = Font.systemFont(6.5);
  dot.textColor = tempColor(tempVal);
  row.addSpacer(4);

  const lbl = row.addText(label);
  lbl.font = Font.mediumSystemFont(9.5);
  lbl.textColor = THEME.textSecondary;
  row.addSpacer();

  const val = row.addText(
    tempVal !== undefined && tempVal !== null ? `${Math.round(tempVal)}°C` : "--"
  );
  val.font = Font.boldMonospacedSystemFont(10);
  val.textColor = tempColor(tempVal);
}

function addDiskLine(parent, title, rightText, percent, barColor) {
  const top = parent.addStack();
  top.centerAlignContent();
  const lbl = top.addText(title);
  lbl.font = Font.semiboldSystemFont(9.5);
  lbl.textColor = THEME.textSecondary;
  top.addSpacer();
  const val = top.addText(rightText);
  val.font = Font.boldMonospacedSystemFont(9.5);
  val.textColor = THEME.textPrimary;

  parent.addSpacer(3);
  const img = parent.addImage(drawProgressBar(percent, barColor, 78, 4));
  img.imageSize = new Size(78, 4);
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
  w.setPadding(14, 20, 12, 20);

  // Header
  const header = w.addStack();
  header.centerAlignContent();

  const pveBadge = header.addStack();
  pveBadge.backgroundColor = new Color("#FF6E27", 0.22);
  pveBadge.cornerRadius = 4;
  pveBadge.setPadding(2, 5, 2, 5);
  const badgeTxt = pveBadge.addText("PVE");
  badgeTxt.font = Font.boldMonospacedSystemFont(8.5);
  badgeTxt.textColor = THEME.pveOrange;

  header.addSpacer(6);
  const title = header.addText((data.hostname || "NODE").toUpperCase());
  title.font = Font.boldMonospacedSystemFont(11.5);
  title.textColor = THEME.textPrimary;

  header.addSpacer(6);
  const l1 = data.cpu ? Number(data.cpu.load_1m || 0).toFixed(2) : "--";
  const loadTxt = header.addText(`LOAD ${l1}`);
  loadTxt.font = Font.mediumMonospacedSystemFont(9);
  loadTxt.textColor = THEME.textMuted;

  header.addSpacer();
  const up = header.addText(`UP ${formatUptime(data.uptime_seconds)}`);
  up.font = Font.mediumMonospacedSystemFont(9);
  up.textColor = THEME.textSecondary;

  w.addSpacer(6);
  const hLine = w.addStack();
  hLine.size = new Size(288, 1);
  hLine.backgroundColor = new Color("#00F0FF", 0.18);
  w.addSpacer();

  // Main 3-Zone Borderless HUD
  const body = w.addStack();
  body.layoutHorizontally();
  body.centerAlignContent();

  // Zone 1: Nested Concentric Ring Gauge (Outer=CPU, Inner=MEM)
  const cpuPct = data.cpu ? data.cpu.usage_percent : 0;
  const memUsed = data.memory ? data.memory.used_gb : 0;
  const memTotal = data.memory ? data.memory.total_gb : 0;
  const memPct = data.memory ? data.memory.used_percent : 0;
  const cpuColColor = usageColor(cpuPct, THEME.neonCyan);
  const memColColor = usageColor(memPct, THEME.neonPurple);

  const gaugeCol = body.addStack();
  gaugeCol.layoutVertically();
  gaugeCol.centerAlignContent();
  gaugeCol.size = new Size(92, 88);

  const ringImg = gaugeCol.addImage(
    drawNestedRings(cpuPct, memPct, cpuColColor, memColColor, 60)
  );
  ringImg.imageSize = new Size(60, 60);

  gaugeCol.addSpacer(4);

  const cpuLegend = gaugeCol.addStack();
  cpuLegend.centerAlignContent();
  const cDot = cpuLegend.addText("●");
  cDot.font = Font.systemFont(6.5);
  cDot.textColor = cpuColColor;
  cpuLegend.addSpacer(3);
  const cTxt = cpuLegend.addText(`CPU ${cpuPct.toFixed(1)}%`);
  cTxt.font = Font.boldMonospacedSystemFont(8.5);
  cTxt.textColor = THEME.textSecondary;
  cTxt.lineLimit = 1;
  cTxt.minimumScaleFactor = 0.7;

  gaugeCol.addSpacer(1);

  const memLegend = gaugeCol.addStack();
  memLegend.centerAlignContent();
  const mDot = memLegend.addText("●");
  mDot.font = Font.systemFont(6.5);
  mDot.textColor = memColColor;
  memLegend.addSpacer(3);
  const mTxt = memLegend.addText(`MEM ${memUsed.toFixed(1)}/${memTotal.toFixed(0)}G`);
  mTxt.font = Font.boldMonospacedSystemFont(8.5);
  mTxt.textColor = THEME.textSecondary;
  mTxt.lineLimit = 1;
  mTxt.minimumScaleFactor = 0.7;

  body.addSpacer();
  addVerticalDivider(body, 64);
  body.addSpacer();

  // Zone 2: Hardware Temperatures
  const tempCol = body.addStack();
  tempCol.layoutVertically();
  tempCol.size = new Size(76, 66);
  const temps = data.temperatures || {};
  addTempLine(tempCol, "CPU", temps.cpu_c);
  tempCol.addSpacer(3);
  addTempLine(tempCol, "GPU", temps.gpu_c);
  tempCol.addSpacer(3);
  addTempLine(tempCol, "NVMe", temps.nvme_c);
  tempCol.addSpacer(3);
  addTempLine(tempCol, "SATA", temps.sata_c);

  body.addSpacer();
  addVerticalDivider(body, 64);
  body.addSpacer();

  // Zone 3: Disk Storage
  const diskCol = body.addStack();
  diskCol.layoutVertically();
  diskCol.size = new Size(80, 66);

  const storages = (data.disks && data.disks.pve_storage) || [];
  const filesystems = (data.disks && data.disks.filesystems) || [];
  const dataPool = storages.find((s) => s.name === "data-lvm");
  const rootPool = storages.find((s) => s.name === "local") || filesystems.find((f) => f.mount === "/");

  if (rootPool) {
    addDiskLine(
      diskCol,
      "SYS",
      `${rootPool.used_gb.toFixed(0)}/${rootPool.total_gb.toFixed(0)}G`,
      rootPool.used_percent,
      usageColor(rootPool.used_percent, THEME.pveOrange)
    );
  }
  if (dataPool) {
    if (rootPool) diskCol.addSpacer(7);
    addDiskLine(
      diskCol,
      "VM",
      `${dataPool.used_gb.toFixed(1)}/${dataPool.total_gb.toFixed(0)}G`,
      dataPool.used_percent,
      usageColor(dataPool.used_percent, THEME.neonGreen)
    );
  }
  const swapPct = data.memory ? Number(data.memory.swap_used_percent || 0).toFixed(0) : "0";
  diskCol.addSpacer();
  const swapTxt = diskCol.addText(`SWAP ${swapPct}%`);
  swapTxt.font = Font.mediumMonospacedSystemFont(8.5);
  swapTxt.textColor = THEME.textMuted;

  w.addSpacer();

  // Footer: Updated time
  const footer = w.addStack();
  footer.centerAlignContent();
  const parsedTime = data.timestamp ? new Date(data.timestamp) : new Date();
  const timeLabel = footer.addText(`更新于 ${formatTime(parsedTime)}`);
  timeLabel.font = Font.mediumMonospacedSystemFont(9);
  timeLabel.textColor = THEME.textMuted;

  footer.addSpacer();
  const modeText = footer.addText(data.cached ? "CACHED · 3S" : "● LIVE");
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
