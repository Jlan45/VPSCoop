//go:build windows

package main

import (
	"fmt"
	"math"
	"net"
	"os"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32DLL              = windows.NewLazySystemDLL("kernel32.dll")
	procGetSystemTimes       = kernel32DLL.NewProc("GetSystemTimes")
	procGlobalMemoryStatusEx = kernel32DLL.NewProc("GlobalMemoryStatusEx")
	procGetTickCount64       = kernel32DLL.NewProc("GetTickCount64")
)

type memoryStatusEx struct {
	Length               uint32
	MemoryLoad           uint32
	TotalPhys            uint64
	AvailPhys            uint64
	TotalPageFile        uint64
	AvailPageFile        uint64
	TotalVirtual         uint64
	AvailVirtual         uint64
	AvailExtendedVirtual uint64
}

func defaultDiskPath() string {
	drive := strings.TrimSpace(os.Getenv("SystemDrive"))
	if drive == "" {
		drive = "C:"
	}
	if !strings.HasSuffix(drive, "\\") {
		drive += "\\"
	}
	return drive
}

func filetimeToUint64(ft windows.Filetime) uint64 {
	return uint64(ft.HighDateTime)<<32 | uint64(ft.LowDateTime)
}

func readCPU() (cpuSnap, error) {
	var idle, kernel, user windows.Filetime
	r1, _, err := procGetSystemTimes.Call(
		uintptr(unsafe.Pointer(&idle)),
		uintptr(unsafe.Pointer(&kernel)),
		uintptr(unsafe.Pointer(&user)),
	)
	if r1 == 0 {
		return cpuSnap{}, fmt.Errorf("GetSystemTimes: %w", err)
	}
	// On Windows, kernel time includes idle time.
	idleTicks := filetimeToUint64(idle)
	totalTicks := filetimeToUint64(kernel) + filetimeToUint64(user)
	return cpuSnap{total: totalTicks, idle: idleTicks}, nil
}

func readMem() (used, total, swapUsed, swapTotal uint64, pct float64) {
	var st memoryStatusEx
	st.Length = uint32(unsafe.Sizeof(st))
	r1, _, _ := procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&st)))
	if r1 == 0 {
		return
	}
	total = st.TotalPhys
	if st.TotalPhys >= st.AvailPhys {
		used = st.TotalPhys - st.AvailPhys
	}
	if total > 0 {
		pct = math.Round(float64(used)/float64(total)*1000) / 10
	}
	if st.TotalPageFile > st.TotalPhys {
		swapTotal = st.TotalPageFile - st.TotalPhys
		if st.TotalPageFile >= st.AvailPageFile {
			commitUsed := st.TotalPageFile - st.AvailPageFile
			if commitUsed > st.TotalPhys {
				swapUsed = commitUsed - st.TotalPhys
				if swapUsed > swapTotal {
					swapUsed = swapTotal
				}
			}
		}
	}
	return
}

func shouldSkipWindowsIface(name string) bool {
	lower := strings.ToLower(name)
	for _, prefix := range []string{"loopback", "vethernet", "teredo", "isatap"} {
		if strings.Contains(lower, prefix) {
			return true
		}
	}
	return false
}

func readNet() (rx, tx uint64) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 || iface.Flags&net.FlagUp == 0 {
			continue
		}
		if shouldSkipWindowsIface(iface.Name) {
			continue
		}
		row := windows.MibIfRow2{
			InterfaceIndex: uint32(iface.Index),
		}
		if err := windows.GetIfEntry2Ex(windows.MibIfEntryNormal, &row); err != nil {
			continue
		}
		if row.Type == windows.IF_TYPE_SOFTWARE_LOOPBACK || row.Type == windows.IF_TYPE_TUNNEL {
			continue
		}
		rx += row.InOctets
		tx += row.OutOctets
	}
	return
}

func readLoad() (l1, l5, l15 float64) {
	// Windows does not expose POSIX 1/5/15-minute load averages.
	return 0, 0, 0
}

func readUptime() uint64 {
	ms, _, _ := procGetTickCount64.Call()
	return uint64(ms) / 1000
}

func readDisk(path string) (used, total uint64, pct float64) {
	if strings.TrimSpace(path) == "" {
		path = defaultDiskPath()
	}
	ptr, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return
	}
	var freeAvail, totalBytes, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(ptr, &freeAvail, &totalBytes, &totalFree); err != nil {
		return
	}
	total = totalBytes
	if totalBytes >= totalFree {
		used = totalBytes - totalFree
	}
	if total > 0 {
		pct = math.Round(float64(used)/float64(total)*1000) / 10
	}
	return
}
