//go:build !linux

package main

func collectFilesystems(mounts []string) []FilesystemUsage {
	return []FilesystemUsage{}
}
