//go:build linux

package main

import "syscall"

func collectFilesystems(mounts []string) []FilesystemUsage {
	result := make([]FilesystemUsage, 0, len(mounts))
	for _, m := range mounts {
		var st syscall.Statfs_t
		if err := syscall.Statfs(m, &st); err != nil {
			continue
		}
		bsize := uint64(st.Bsize)
		total := st.Blocks * bsize
		avail := st.Bavail * bsize
		free := st.Bfree * bsize
		var used uint64
		if total >= free {
			used = total - free
		}
		var pct float64
		if used+avail > 0 {
			pct = round2(float64(used) / float64(used+avail) * 100.0)
		}
		result = append(result, FilesystemUsage{
			Mount:          m,
			TotalBytes:     total,
			UsedBytes:      used,
			AvailableBytes: avail,
			UsedPercent:    pct,
			TotalGB:        bytesToGB(total),
			UsedGB:         bytesToGB(used),
			AvailableGB:    bytesToGB(avail),
		})
	}
	return result
}
