// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: cyan; icon-glyph: cloud-download-alt;

/**
 * GitHub Scriptable 脚本安装 / 更新器
 * 优先通过 raw.githubusercontent.com/manifest.json 拉取清单（无 60 次/小时 API 限流），
 * 若目标仓库无 manifest.json 再回退到 GitHub API（支持可选 Token 提升至 5000 次/小时）。
 */
const DEFAULT_OWNER = "EvenSix66";
const DEFAULT_REPO = "scriptable-scripts";
const DEFAULT_BRANCH = "main";
const DEFAULT_SUBPATH = ""; // 留空表示仓库根目录
const TOKEN_KEYCHAIN_KEY = "github_installer_token";

function getScriptFM() {
  try {
    const icloud = FileManager.iCloud();
    icloud.documentsDirectory();
    return icloud;
  } catch (_) {
    return FileManager.local();
  }
}

const fm = getScriptFM();
const scriptsDir = fm.documentsDirectory();

function getSavedToken() {
  try {
    if (Keychain.contains(TOKEN_KEYCHAIN_KEY)) {
      return (Keychain.get(TOKEN_KEYCHAIN_KEY) || "").trim();
    }
  } catch (_) {}
  return "";
}

async function fetchFromRawManifest(owner, repo, branch, subpath) {
  const prefix = subpath ? `${subpath.replace(/^\/+|\/+$/g, "")}/` : "";
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${prefix}manifest.json?t=${Date.now()}`;
  const req = new Request(url);
  req.timeoutInterval = 8;
  const data = await req.loadJSON();
  const list = Array.isArray(data) ? data : data && Array.isArray(data.scripts) ? data.scripts : null;
  if (!list) return null;

  return list
    .filter((item) => item && item.name && item.name.endsWith(".js"))
    .map((item) => ({
      name: item.name,
      size: item.size || 0,
      download_url:
        item.download_url ||
        `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${prefix}${encodeURIComponent(item.name)}`,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

async function fetchRepoJsFiles(owner, repo, branch, subpath) {
  try {
    const fromManifest = await fetchFromRawManifest(owner, repo, branch, subpath);
    if (fromManifest && fromManifest.length > 0) {
      return { files: fromManifest, source: "raw-manifest" };
    }
  } catch (_) {}

  const cleanPath = subpath ? `/${subpath.replace(/^\/+|\/+$/g, "")}` : "";
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents${cleanPath}?ref=${encodeURIComponent(branch)}`;
  const req = new Request(apiUrl);
  req.timeoutInterval = 10;
  const headers = {
    "User-Agent": "Scriptable-GitHub-Installer",
    Accept: "application/vnd.github.v3+json",
  };
  const token = getSavedToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  req.headers = headers;

  const data = await req.loadJSON();
  if (!Array.isArray(data)) {
    const msg = data && data.message ? data.message : "返回格式异常";
    throw new Error(msg);
  }
  const files = data
    .filter((item) => item.type === "file" && item.name.endsWith(".js") && item.download_url)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return { files, source: "github-api" };
}

async function downloadAndSaveScript(item) {
  const sep = item.download_url.includes("?") ? "&" : "?";
  const req = new Request(`${item.download_url}${sep}t=${Date.now()}`);
  req.timeoutInterval = 12;
  req.headers = { "User-Agent": "Scriptable-GitHub-Installer" };
  const code = await req.loadString();
  if (!code || !code.trim()) {
    throw new Error("下载内容为空");
  }
  const targetPath = fm.joinPath(scriptsDir, item.name);
  fm.writeString(targetPath, code);
  return targetPath;
}

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function showAlert(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("确定");
  await a.presentAlert();
}

async function promptToken() {
  const a = new Alert();
  a.title = "设置 GitHub Token（可选）";
  a.message = "仅在浏览无 manifest.json 的仓库且遇到 API 限流时需要，保存在手机钥匙串中。留空则清除。";
  a.addSecureTextField("ghp_...", getSavedToken());
  a.addAction("保存");
  a.addCancelAction("取消");
  const idx = await a.presentAlert();
  if (idx === -1) return;
  const val = (a.textFieldValue(0) || "").trim();
  if (val) {
    Keychain.set(TOKEN_KEYCHAIN_KEY, val);
    await showAlert("已保存", "GitHub Token 已存入钥匙串。");
  } else {
    try {
      Keychain.remove(TOKEN_KEYCHAIN_KEY);
    } catch (_) {}
    await showAlert("已清除", "已移除保存的 GitHub Token。");
  }
}

async function promptRepoConfig(current) {
  const a = new Alert();
  a.title = "切换 GitHub 仓库";
  a.message = "输入 owner/repo、分支与子目录（留空为根目录）";
  a.addTextField("owner/repo", `${current.owner}/${current.repo}`);
  a.addTextField("分支 (默认 main)", current.branch);
  a.addTextField("子目录 (可留空)", current.subpath);
  a.addAction("加载列表");
  a.addAction("设置 GitHub Token");
  a.addCancelAction("取消");
  const idx = await a.presentAlert();
  if (idx === -1) return null;
  if (idx === 1) {
    await promptToken();
    return null;
  }

  const repoText = (a.textFieldValue(0) || "").trim();
  const parts = repoText.split("/").filter(Boolean);
  if (parts.length !== 2) {
    await showAlert("格式错误", "请按 owner/repo 格式输入，例如 EvenSix66/scriptable-scripts");
    return null;
  }
  return {
    owner: parts[0],
    repo: parts[1],
    branch: (a.textFieldValue(1) || "").trim() || "main",
    subpath: (a.textFieldValue(2) || "").trim(),
  };
}

async function renderTable(repoCfg) {
  let result;
  try {
    result = await fetchRepoJsFiles(repoCfg.owner, repoCfg.repo, repoCfg.branch, repoCfg.subpath);
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    const a = new Alert();
    a.title = "拉取清单失败";
    a.message = msg;
    a.addAction("设置 GitHub Token");
    a.addCancelAction("关闭");
    if ((await a.presentAlert()) === 0) {
      await promptToken();
    }
    return;
  }

  let { files, source } = result;
  const table = new UITable();
  table.showSeparators = true;

  function populate() {
    table.removeAllRows();

    const headerRow = new UITableRow();
    headerRow.isHeader = true;
    headerRow.height = 54;
    const modeBadge = source === "raw-manifest" ? "无限制直连" : "GitHub API";
    const hCell = headerRow.addText(
      `📦 ${repoCfg.owner}/${repoCfg.repo} (${repoCfg.branch})`,
      `${modeBadge} · 共 ${files.length} 个脚本 · 点此切换仓库 / Token`
    );
    hCell.titleFont = Font.boldSystemFont(13);
    hCell.subtitleFont = Font.systemFont(11);
    headerRow.dismissOnSelect = false;
    headerRow.onSelect = async () => {
      const next = await promptRepoConfig(repoCfg);
      if (next) {
        repoCfg = next;
        try {
          const res = await fetchRepoJsFiles(repoCfg.owner, repoCfg.repo, repoCfg.branch, repoCfg.subpath);
          files = res.files;
          source = res.source;
          populate();
          table.reload();
        } catch (err) {
          await showAlert("拉取清单失败", err && err.message ? err.message : String(err));
        }
      }
    };
    table.addRow(headerRow);

    if (files.length === 0) {
      const emptyRow = new UITableRow();
      emptyRow.addText("该目录下未找到 .js 脚本");
      table.addRow(emptyRow);
      return;
    }

    for (const item of files) {
      const targetPath = fm.joinPath(scriptsDir, item.name);
      const exists = fm.fileExists(targetPath);
      const row = new UITableRow();
      row.height = 56;
      row.dismissOnSelect = false;

      const statusText = exists ? "已安装 · 点击更新" : "未安装 · 点击下载";
      const sizeStr = item.size ? `   (${formatSize(item.size)})` : "";
      const cell = row.addText(
        `${exists ? "✅" : "⬇️"} ${item.name}`,
        `${statusText}${sizeStr}`
      );
      cell.titleFont = Font.semiboldSystemFont(14);
      cell.subtitleFont = Font.systemFont(11.5);
      cell.subtitleColor = exists ? Color.green() : Color.gray();

      row.onSelect = async () => {
        try {
          await downloadAndSaveScript(item);
          populate();
          table.reload();
          await showAlert("安装成功", `${item.name} 已保存到 Scriptable。`);
        } catch (err) {
          await showAlert("下载失败", `${item.name}: ${err && err.message ? err.message : String(err)}`);
        }
      };

      table.addRow(row);
    }
  }

  populate();
  await table.present(false);
}

await renderTable({
  owner: DEFAULT_OWNER,
  repo: DEFAULT_REPO,
  branch: DEFAULT_BRANCH,
  subpath: DEFAULT_SUBPATH,
});
Script.complete();
