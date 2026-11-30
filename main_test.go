package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestIPAllowMiddleware(t *testing.T) {
	prefixes, err := parsePrefixes("192.0.2.0/24,198.51.100.0/24,203.0.113.0/24,127.0.0.1/8")
	if err != nil {
		t.Fatalf("parsePrefixes failed: %v", err)
	}

	handler := ipAllowMiddleware(prefixes, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	cases := []struct {
		remoteAddr string
		wantCode   int
	}{
		{"192.0.2.10:54321", http.StatusOK},
		{"198.51.100.25:12345", http.StatusOK},
		{"203.0.113.99:9000", http.StatusOK},
		{"127.0.0.1:45678", http.StatusOK},
		{"[::ffff:192.0.2.50]:1111", http.StatusOK},
		{"192.0.3.10:54321", http.StatusForbidden},
		{"198.51.101.1:54321", http.StatusForbidden},
		{"8.8.8.8:54321", http.StatusForbidden},
	}

	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodGet, "/api/metrics", nil)
		req.RemoteAddr = tc.remoteAddr
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != tc.wantCode {
			t.Errorf("RemoteAddr=%s got %d, want %d", tc.remoteAddr, rec.Code, tc.wantCode)
		}
	}
}

func TestParseMeminfo(t *testing.T) {
	sample := `MemTotal:       29360128 kB
MemFree:        25000000 kB
MemAvailable:   27262976 kB
SwapTotal:       8388608 kB
SwapFree:        8388608 kB
`
	m := parseMeminfo(sample)
	if m.TotalGB != 28.0 {
		t.Errorf("TotalGB = %v, want 28", m.TotalGB)
	}
	if m.AvailableGB != 26.0 {
		t.Errorf("AvailableGB = %v, want 26", m.AvailableGB)
	}
	if m.UsedGB != 2.0 {
		t.Errorf("UsedGB = %v, want 2", m.UsedGB)
	}
	if m.SwapUsedBytes != 0 {
		t.Errorf("SwapUsedBytes = %d, want 0", m.SwapUsedBytes)
	}
}

func TestParsePVESMStatus(t *testing.T) {
	sample := `Name             Type     Status     Total (KiB)      Used (KiB) Available (KiB)        %
data-lvm      zfspool     active       471465984             432       471465552    0.00%
local             dir     active        70892712         4874608        62371232    6.88%
local-lvm     lvmthin     active       147714048               0       147714048    0.00%
`
	res := parsePVESMStatus(sample)
	if len(res) != 3 {
		t.Fatalf("len(res) = %d, want 3", len(res))
	}
	if res[0].Name != "data-lvm" || res[1].UsedPercent != 6.88 {
		t.Errorf("unexpected parsed result: %+v", res)
	}
}

func TestParseCPUStatAndLoadAvg(t *testing.T) {
	s1, ok1 := parseCPUStat("cpu  100 0 50 850 0 0 0 0 0 0\n")
	s2, ok2 := parseCPUStat("cpu  150 0 75 975 0 0 0 0 0 0\n")
	if !ok1 || !ok2 {
		t.Fatalf("parseCPUStat failed")
	}
	totalDelta := s2.total - s1.total
	idleDelta := s2.idle - s1.idle
	pct := round2(float64(totalDelta-idleDelta) / float64(totalDelta) * 100.0)
	if pct != 37.5 {
		t.Errorf("cpu pct = %v, want 37.5", pct)
	}

	l1, l5, l15 := parseLoadAvg("0.42 0.35 0.28 1/312 12345\n")
	if l1 != 0.42 || l5 != 0.35 || l15 != 0.28 {
		t.Errorf("unexpected loadavg: %v %v %v", l1, l5, l15)
	}
}
