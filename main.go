package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

type SensorReading struct {
	Name  string  `json:"name"`
	Label string  `json:"label"`
	TempC float64 `json:"temp_c"`
}

type Temperatures struct {
	CPU     *float64        `json:"cpu_c,omitempty"`
	GPU     *float64        `json:"gpu_c,omitempty"`
	NVMe    *float64        `json:"nvme_c,omitempty"`
	SATA    *float64        `json:"sata_c,omitempty"`
	Sensors []SensorReading `json:"sensors"`
}

type MemoryInfo struct {
	TotalBytes      uint64  `json:"total_bytes"`
	AvailableBytes  uint64  `json:"available_bytes"`
	FreeBytes       uint64  `json:"free_bytes"`
	UsedBytes       uint64  `json:"used_bytes"`
	UsedPercent     float64 `json:"used_percent"`
	TotalGB         float64 `json:"total_gb"`
	UsedGB          float64 `json:"used_gb"`
	AvailableGB     float64 `json:"available_gb"`
	SwapTotalBytes  uint64  `json:"swap_total_bytes"`
	SwapFreeBytes   uint64  `json:"swap_free_bytes"`
	SwapUsedBytes   uint64  `json:"swap_used_bytes"`
	SwapUsedPercent float64 `json:"swap_used_percent"`
}

type FilesystemUsage struct {
	Mount          string  `json:"mount"`
	TotalBytes     uint64  `json:"total_bytes"`
	UsedBytes      uint64  `json:"used_bytes"`
	AvailableBytes uint64  `json:"available_bytes"`
	UsedPercent    float64 `json:"used_percent"`
	TotalGB        float64 `json:"total_gb"`
	UsedGB         float64 `json:"used_gb"`
	AvailableGB    float64 `json:"available_gb"`
}

type PVEStorageUsage struct {
	Name           string  `json:"name"`
	Type           string  `json:"type"`
	Status         string  `json:"status"`
	TotalBytes     uint64  `json:"total_bytes"`
	UsedBytes      uint64  `json:"used_bytes"`
	AvailableBytes uint64  `json:"available_bytes"`
	UsedPercent    float64 `json:"used_percent"`
	TotalGB        float64 `json:"total_gb"`
	UsedGB         float64 `json:"used_gb"`
	AvailableGB    float64 `json:"available_gb"`
}

type CPUInfo struct {
	UsagePercent float64 `json:"usage_percent"`
	Cores        int     `json:"cores"`
	Load1m       float64 `json:"load_1m"`
	Load5m       float64 `json:"load_5m"`
	Load15m      float64 `json:"load_15m"`
}

type DisksInfo struct {
	Filesystems []FilesystemUsage `json:"filesystems"`
	PVEStorage  []PVEStorageUsage `json:"pve_storage"`
}

type MetricsResponse struct {
	Timestamp     string       `json:"timestamp"`
	Unix          int64        `json:"unix"`
	Hostname      string       `json:"hostname"`
	UptimeSeconds float64      `json:"uptime_seconds"`
	Cached        bool         `json:"cached"`
	CPU           CPUInfo      `json:"cpu"`
	Temperatures  Temperatures `json:"temperatures"`
	Memory        MemoryInfo   `json:"memory"`
	Disks         DisksInfo    `json:"disks"`
}

type cpuStatSample struct {
	idle  uint64
	total uint64
	at    time.Time
}

type metricsCollector struct {
	mu       sync.Mutex
	cacheTTL time.Duration
	lastAt   time.Time
	lastData MetricsResponse
	prevCPU  *cpuStatSample
	sataDev  string
	mounts   []string
}

func (c *metricsCollector) get(forceRefresh bool) MetricsResponse {
	c.mu.Lock()
	defer c.mu.Unlock()

	if !forceRefresh && !c.lastAt.IsZero() && time.Since(c.lastAt) < c.cacheTTL {
		resp := c.lastData
		resp.Cached = true
		return resp
	}

	host, _ := os.Hostname()
	now := time.Now()
	resp := MetricsResponse{
		Timestamp:     now.Format(time.RFC3339),
		Unix:          now.Unix(),
		Hostname:      host,
		UptimeSeconds: readUptime(),
		Cached:        false,
		CPU:           c.collectCPU(),
		Temperatures:  collectTemperatures(c.sataDev),
		Memory:        collectMemory(),
		Disks: DisksInfo{
			Filesystems: collectFilesystems(c.mounts),
			PVEStorage:  collectPVEStorage(),
		},
	}

	c.lastData = resp
	c.lastAt = now
	return resp
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func bytesToGB(b uint64) float64 {
	return round2(float64(b) / (1024 * 1024 * 1024))
}

func readUptime() float64 {
	data, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(data))
	if len(fields) == 0 {
		return 0
	}
	v, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return 0
	}
	return round2(v)
}

func (c *metricsCollector) collectCPU() CPUInfo {
	l1, l5, l15 := readLoadAvg()
	info := CPUInfo{
		Cores:   runtime.NumCPU(),
		Load1m:  l1,
		Load5m:  l5,
		Load15m: l15,
	}

	s2, ok2 := readCPUStat()
	if !ok2 {
		return info
	}

	var s1 cpuStatSample
	if c.prevCPU != nil && time.Since(c.prevCPU.at) <= 60*time.Second && s2.total > c.prevCPU.total {
		s1 = *c.prevCPU
	} else {
		time.Sleep(200 * time.Millisecond)
		s1 = s2
		if next, ok := readCPUStat(); ok {
			s2 = next
		}
	}
	c.prevCPU = &s2

	totalDelta := s2.total - s1.total
	idleDelta := s2.idle - s1.idle
	if totalDelta > 0 && totalDelta >= idleDelta {
		info.UsagePercent = round2(float64(totalDelta-idleDelta) / float64(totalDelta) * 100.0)
	}
	return info
}

func readCPUStat() (cpuStatSample, bool) {
	data, err := os.ReadFile("/proc/stat")
	if err != nil {
		return cpuStatSample{}, false
	}
	return parseCPUStat(string(data))
}

func parseCPUStat(content string) (cpuStatSample, bool) {
	for _, line := range strings.Split(content, "\n") {
		if !strings.HasPrefix(line, "cpu ") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 5 {
			return cpuStatSample{}, false
		}
		var total, idle uint64
		for i := 1; i < len(fields); i++ {
			v, err := strconv.ParseUint(fields[i], 10, 64)
			if err != nil {
				continue
			}
			total += v
			if i == 4 || i == 5 {
				idle += v
			}
		}
		return cpuStatSample{idle: idle, total: total, at: time.Now()}, true
	}
	return cpuStatSample{}, false
}

func readLoadAvg() (float64, float64, float64) {
	data, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0, 0, 0
	}
	return parseLoadAvg(string(data))
}

func parseLoadAvg(content string) (float64, float64, float64) {
	fields := strings.Fields(content)
	if len(fields) < 3 {
		return 0, 0, 0
	}
	l1, _ := strconv.ParseFloat(fields[0], 64)
	l5, _ := strconv.ParseFloat(fields[1], 64)
	l15, _ := strconv.ParseFloat(fields[2], 64)
	return round2(l1), round2(l5), round2(l15)
}

func collectTemperatures(sataDev string) Temperatures {
	temps := Temperatures{
		Sensors: make([]SensorReading, 0),
	}

	hwmonDirs, _ := filepath.Glob("/sys/class/hwmon/hwmon*")
	for _, dir := range hwmonDirs {
		nameBytes, err := os.ReadFile(filepath.Join(dir, "name"))
		if err != nil {
			continue
		}
		chipName := strings.TrimSpace(string(nameBytes))

		inputs, _ := filepath.Glob(filepath.Join(dir, "temp*_input"))
		for _, inputPath := range inputs {
			rawBytes, err := os.ReadFile(inputPath)
			if err != nil {
				continue
			}
			rawStr := strings.TrimSpace(string(rawBytes))
			if rawStr == "" {
				continue
			}
			milli, err := strconv.ParseFloat(rawStr, 64)
			if err != nil {
				continue
			}
			tempC := round2(milli / 1000.0)

			labelPath := strings.TrimSuffix(inputPath, "_input") + "_label"
			label := filepath.Base(inputPath)
			if lblBytes, err := os.ReadFile(labelPath); err == nil {
				if trimmed := strings.TrimSpace(string(lblBytes)); trimmed != "" {
					label = trimmed
				}
			}

			temps.Sensors = append(temps.Sensors, SensorReading{
				Name:  chipName,
				Label: label,
				TempC: tempC,
			})

			switch chipName {
			case "k10temp":
				if temps.CPU == nil || label == "Tctl" {
					v := tempC
					temps.CPU = &v
				}
			case "amdgpu":
				if temps.GPU == nil || label == "edge" {
					v := tempC
					temps.GPU = &v
				}
			case "nvme":
				if temps.NVMe == nil || label == "Composite" {
					v := tempC
					temps.NVMe = &v
				}
			}
		}
	}

	if sataDev != "" {
		if sataTemp, ok := readSmartTemp(sataDev); ok {
			v := round2(sataTemp)
			temps.SATA = &v
			temps.Sensors = append(temps.Sensors, SensorReading{
				Name:  "smartctl:" + filepath.Base(sataDev),
				Label: "Temperature_Celsius",
				TempC: v,
			})
		}
	}

	return temps
}

func readSmartTemp(dev string) (float64, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	out, err := exec.CommandContext(ctx, "smartctl", "-j", "-A", dev).Output()
	if err != nil && len(out) == 0 {
		return 0, false
	}

	var parsed struct {
		Temperature struct {
			Current *float64 `json:"current"`
		} `json:"temperature"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil || parsed.Temperature.Current == nil {
		return 0, false
	}
	return *parsed.Temperature.Current, true
}

func collectMemory() MemoryInfo {
	data, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return MemoryInfo{}
	}
	return parseMeminfo(string(data))
}

func parseMeminfo(content string) MemoryInfo {
	vals := make(map[string]uint64)
	for _, line := range strings.Split(content, "\n") {
		parts := strings.SplitN(line, ":", 2)
		if len(parts) != 2 {
			continue
		}
		key := strings.TrimSpace(parts[0])
		fields := strings.Fields(parts[1])
		if len(fields) == 0 {
			continue
		}
		kb, err := strconv.ParseUint(fields[0], 10, 64)
		if err != nil {
			continue
		}
		vals[key] = kb * 1024
	}

	total := vals["MemTotal"]
	avail := vals["MemAvailable"]
	free := vals["MemFree"]
	var used uint64
	if total >= avail {
		used = total - avail
	}
	var usedPct float64
	if total > 0 {
		usedPct = round2(float64(used) / float64(total) * 100.0)
	}

	swapTotal := vals["SwapTotal"]
	swapFree := vals["SwapFree"]
	var swapUsed uint64
	if swapTotal >= swapFree {
		swapUsed = swapTotal - swapFree
	}
	var swapPct float64
	if swapTotal > 0 {
		swapPct = round2(float64(swapUsed) / float64(swapTotal) * 100.0)
	}

	return MemoryInfo{
		TotalBytes:      total,
		AvailableBytes:  avail,
		FreeBytes:       free,
		UsedBytes:       used,
		UsedPercent:     usedPct,
		TotalGB:         bytesToGB(total),
		UsedGB:          bytesToGB(used),
		AvailableGB:     bytesToGB(avail),
		SwapTotalBytes:  swapTotal,
		SwapFreeBytes:   swapFree,
		SwapUsedBytes:   swapUsed,
		SwapUsedPercent: swapPct,
	}
}

func collectPVEStorage() []PVEStorageUsage {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	out, err := exec.CommandContext(ctx, "pvesm", "status").Output()
	if err != nil {
		return []PVEStorageUsage{}
	}
	return parsePVESMStatus(string(out))
}

func parsePVESMStatus(content string) []PVEStorageUsage {
	lines := strings.Split(strings.TrimSpace(content), "\n")
	res := make([]PVEStorageUsage, 0)
	for i, line := range lines {
		if i == 0 && strings.HasPrefix(line, "Name") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 7 {
			continue
		}
		totalKB, err1 := strconv.ParseUint(fields[3], 10, 64)
		usedKB, err2 := strconv.ParseUint(fields[4], 10, 64)
		availKB, err3 := strconv.ParseUint(fields[5], 10, 64)
		if err1 != nil || err2 != nil || err3 != nil {
			continue
		}
		total := totalKB * 1024
		used := usedKB * 1024
		avail := availKB * 1024
		pctStr := strings.TrimSuffix(fields[6], "%")
		pct, _ := strconv.ParseFloat(pctStr, 64)

		res = append(res, PVEStorageUsage{
			Name:           fields[0],
			Type:           fields[1],
			Status:         fields[2],
			TotalBytes:     total,
			UsedBytes:      used,
			AvailableBytes: avail,
			UsedPercent:    round2(pct),
			TotalGB:        bytesToGB(total),
			UsedGB:         bytesToGB(used),
			AvailableGB:    bytesToGB(avail),
		})
	}
	return res
}

func parsePrefixes(raw string) ([]netip.Prefix, error) {
	var prefixes []netip.Prefix
	for _, item := range strings.Split(raw, ",") {
		s := strings.TrimSpace(item)
		if s == "" {
			continue
		}
		p, err := netip.ParsePrefix(s)
		if err != nil {
			return nil, fmt.Errorf("invalid CIDR %q: %w", s, err)
		}
		prefixes = append(prefixes, p)
	}
	return prefixes, nil
}

func extractClientIP(remoteAddr string) (netip.Addr, bool) {
	if ap, err := netip.ParseAddrPort(remoteAddr); err == nil {
		return ap.Addr().Unmap(), true
	}
	if addr, err := netip.ParseAddr(remoteAddr); err == nil {
		return addr.Unmap(), true
	}
	return netip.Addr{}, false
}

func isIPAllowed(ip netip.Addr, prefixes []netip.Prefix) bool {
	for _, p := range prefixes {
		if p.Contains(ip) {
			return true
		}
	}
	return false
}

func ipAllowMiddleware(prefixes []netip.Prefix, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip, ok := extractClientIP(r.RemoteAddr)
		if !ok || !isIPAllowed(ip, prefixes) {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusForbidden)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"error":     "forbidden",
				"client_ip": r.RemoteAddr,
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(v)
}

func main() {
	listenAddr := flag.String("listen", ":58080", "HTTP listen address")
	cacheTTL := flag.Duration("cache-ttl", 3*time.Second, "Metrics cache TTL")
	allowCIDRs := flag.String("allow", "127.0.0.1/8", "Comma-separated allowed CIDRs")
	sataDev := flag.String("sata-dev", "/dev/sda", "SATA block device for smartctl temperature")
	mountsFlag := flag.String("mounts", "/,/boot/efi,/data-lvm", "Comma-separated mount points")
	flag.Parse()

	prefixes, err := parsePrefixes(*allowCIDRs)
	if err != nil {
		log.Fatalf("failed to parse allow CIDRs: %v", err)
	}

	var mounts []string
	for _, m := range strings.Split(*mountsFlag, ",") {
		if trimmed := strings.TrimSpace(m); trimmed != "" {
			mounts = append(mounts, trimmed)
		}
	}

	collector := &metricsCollector{
		cacheTTL: *cacheTTL,
		sataDev:  *sataDev,
		mounts:   mounts,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"status": "ok",
			"time":   time.Now().Format(time.RFC3339),
		})
	})

	metricsHandler := func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
			return
		}
		q := r.URL.Query().Get("refresh")
		force := q == "1" || strings.EqualFold(q, "true")
		writeJSON(w, http.StatusOK, collector.get(force))
	}
	mux.HandleFunc("/api/metrics", metricsHandler)
	mux.HandleFunc("/api/v1/metrics", metricsHandler)

	srv := &http.Server{
		Addr:              *listenAddr,
		Handler:           ipAllowMiddleware(prefixes, mux),
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	log.Printf("pve-metrics-api listening on %s (allow=%s, cacheTTL=%s)", *listenAddr, *allowCIDRs, *cacheTTL)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server error: %v", err)
	}
}
