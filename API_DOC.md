# PVE 监控指标接口对接文档 (`pve-metrics-api`)

## 1. 服务基本信息

- **默认监听端口**：`58080`（高位端口，可通过 `-listen` 自定义）
- **访问控制（应用层白名单，无需修改宿主机防火墙规则）**：
  - 通过 `-allow` 参数配置允许访问的 CIDR 网段（默认仅 `127.0.0.1/8`）
  - 非白名单来源 IP 请求一律返回 `403 Forbidden`
- **数据时效**：
  - 服务端**不存储任何历史数据**（历史数据由请求端如 Scriptable 自行记录）。
  - 默认启用 **3 秒内存缓存**（`-cache-ttl 3s`），既保证返回近几秒内的实时状态，又避免高频轮询频繁触发 `smartctl` / `pvesm`。
  - 如需强制穿透缓存实时采集，可在请求时附加 `?refresh=1`。

---

## 2. 接口列表

### 2.1 健康检查

- **请求**：`GET http://<PVE_HOST>:58080/health`
- **响应示例（`200 OK`）**：

```json
{
  "status": "ok",
  "time": "2026-11-30T14:15:00+08:00"
}
```

### 2.2 实时硬件温度、CPU、内存与磁盘占用

- **请求**：`GET http://<PVE_HOST>:58080/api/metrics`
  - 别名：`GET /api/v1/metrics`
  - 可选参数：`?refresh=1`（或 `?refresh=true`），强制跳过 3 秒缓存实时采集。
- **响应示例（`200 OK`）**：

```json
{
  "timestamp": "2026-11-30T14:15:00+08:00",
  "unix": 1796019300,
  "hostname": "pve",
  "uptime_seconds": 123456.78,
  "cached": false,
  "cpu": {
    "usage_percent": 12.5,
    "cores": 16,
    "load_1m": 0.42,
    "load_5m": 0.35,
    "load_15m": 0.28
  },
  "temperatures": {
    "cpu_c": 52.13,
    "gpu_c": 51.0,
    "nvme_c": 48.9,
    "sata_c": 48.0,
    "sensors": [
      { "name": "nvme", "label": "Composite", "temp_c": 48.9 },
      { "name": "k10temp", "label": "Tctl", "temp_c": 52.13 },
      { "name": "amdgpu", "label": "edge", "temp_c": 51.0 },
      { "name": "smartctl:sda", "label": "Temperature_Celsius", "temp_c": 48.0 }
    ]
  },
  "memory": {
    "total_bytes": 30000000000,
    "available_bytes": 28000000000,
    "free_bytes": 26000000000,
    "used_bytes": 2000000000,
    "used_percent": 6.67,
    "total_gb": 27.94,
    "used_gb": 1.86,
    "available_gb": 26.08,
    "swap_total_bytes": 8589934592,
    "swap_free_bytes": 8589934592,
    "swap_used_bytes": 0,
    "swap_used_percent": 0
  },
  "disks": {
    "filesystems": [
      {
        "mount": "/",
        "total_bytes": 72595148800,
        "used_bytes": 4500000000,
        "available_bytes": 64300000000,
        "used_percent": 6.54,
        "total_gb": 67.61,
        "used_gb": 4.19,
        "available_gb": 59.88
      }
    ],
    "pve_storage": [
      {
        "name": "data-lvm",
        "type": "lvmthin",
        "status": "active",
        "total_bytes": 483183820800,
        "used_bytes": 2754147328,
        "available_bytes": 480429672448,
        "used_percent": 0.57,
        "total_gb": 450,
        "used_gb": 2.56,
        "available_gb": 447.43
      }
    ]
  }
}
```

---

## 3. 字段说明

| 字段路径 | 类型 | 说明 |
| --- | --- | --- |
| `timestamp` / `unix` | string / int64 | 采集时间（RFC3339 与 Unix 秒时间戳） |
| `cached` | bool | 是否命中 3 秒内存缓存 |
| `cpu.usage_percent` | float | CPU 实时占用率（%） |
| `cpu.cores` / `load_*` | int / float | 逻辑核心数与 1/5/15 分钟系统负载 |
| `temperatures.cpu_c` | float | CPU 温度（`k10temp` `Tctl`，单位 `°C`） |
| `temperatures.gpu_c` | float | 核显温度（`amdgpu` `edge`，单位 `°C`） |
| `temperatures.nvme_c` | float | NVMe 系统盘温度（`Composite`，单位 `°C`） |
| `temperatures.sata_c` | float | SATA 盘温度（`smartctl`，单位 `°C`） |
| `temperatures.sensors` | array | 所有可读传感器明细列表 |
| `memory.*` | object | 内存与 Swap 占用（同时提供 `bytes`、百分比和 `GB`） |
| `disks.filesystems` | array | 指定挂载点的空间占用 |
| `disks.pve_storage` | array | PVE 存储池（`local`、`local-lvm`、`data-lvm` 等）占用 |
