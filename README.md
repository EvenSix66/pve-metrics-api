# PVE Metrics API & Scriptable Widget

零外部依赖的轻量级 Go 监控接口服务 + 配套 iOS Scriptable 宽屏桌面小组件，用于实时查看 Proxmox VE（PVE）宿主机的主要硬件温度、CPU 占用、内存占用与磁盘/存储池用量。

## 特性

- **纯 Go 标准库实现**：无第三方依赖，支持单文件静态交叉编译（`CGO_ENABLED=0 GOOS=linux GOARCH=amd64`）。
- **应用层 CIDR 白名单**：通过 `-allow` 参数直接限制允许访问的网段，**不修改宿主机防火墙规则**。
- **实时采集 + 短时缓存**：服务端不保存历史数据，默认 3 秒内存缓存（支持 `?refresh=1` 强制实时刷新），历史记录由客户端（如 Scriptable）自行管理。
- **配套 Scriptable 宽屏小组件**：赛博朋克 / PVE 融合风格（非纯黑背景），首次运行自动引导填写接口地址（源码不含任何内网 IP）。

## 目录结构

- `main.go` / `fs_linux.go` / `fs_other.go`：Go 监控接口服务源码
- `main_test.go`：单元测试
- `API_DOC.md`：HTTP 接口对接文档
- `deploy/pve-metrics-api.service.example`：systemd 服务配置示例
- `scriptable/PVE监控宽屏.js`：iOS Scriptable 宽屏（Medium）小组件脚本

## 快速开始

### 1. 本机交叉编译

```bash
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o pve-metrics-api .
```

### 2. 部署到 PVE

将编译产物上传至 PVE `/usr/local/bin/pve-metrics-api` 并赋予执行权限，参考 `deploy/pve-metrics-api.service.example` 创建 systemd 服务，将 `-allow` 改为你自己的局域网/组网网段即可。

### 3. 安装 Scriptable 小组件

将 `scriptable/PVE监控宽屏.js` 导入 iOS Scriptable App，首次运行若未填写 `API_BASE_URL` 会弹窗提示输入（例如 `http://<PVE_IP>:58080`），也支持通过桌面小组件参数传入地址。
