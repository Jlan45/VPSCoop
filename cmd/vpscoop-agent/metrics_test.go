package main

import (
	"runtime"
	"testing"
)

func TestCalcCPUPercent(t *testing.T) {
	if got := calcCPUPercent(cpuSnap{total: 100, idle: 50}, cpuSnap{total: 100, idle: 50}); got != 0 {
		t.Fatalf("expected 0 when total unchanged, got %v", got)
	}
	if got := calcCPUPercent(cpuSnap{total: 1000, idle: 800}, cpuSnap{total: 2000, idle: 1550}); got != 25 {
		t.Fatalf("expected 25%% busy, got %v", got)
	}
	if got := calcCPUPercent(cpuSnap{total: 1000, idle: 500}, cpuSnap{total: 1200, idle: 800}); got != 0 {
		t.Fatalf("expected clamp to 0 when idle delta exceeds total delta, got %v", got)
	}
}

func TestCalcNetRate(t *testing.T) {
	dRx, dTx, rxBps, txBps := calcNetRate(100, 200, 1100, 700, 2.0)
	if dRx != 1000 || dTx != 500 || rxBps != 500 || txBps != 250 {
		t.Fatalf("unexpected rate: dRx=%d dTx=%d rxBps=%v txBps=%v", dRx, dTx, rxBps, txBps)
	}

	// Counter wrap / reset should produce zero instead of underflow.
	dRx, dTx, rxBps, txBps = calcNetRate(5000, 5000, 100, 200, 2.0)
	if dRx != 0 || dTx != 0 || rxBps != 0 || txBps != 0 {
		t.Fatalf("expected 0 on counter reset, got dRx=%d dTx=%d rxBps=%v txBps=%v", dRx, dTx, rxBps, txBps)
	}

	// Interval <= 0.2s should be skipped.
	dRx, dTx, rxBps, txBps = calcNetRate(0, 0, 1000, 1000, 0.1)
	if dRx != 0 || dTx != 0 || rxBps != 0 || txBps != 0 {
		t.Fatalf("expected 0 on tiny dt, got dRx=%d dTx=%d", dRx, dTx)
	}
}

func TestDefaultDiskPath(t *testing.T) {
	got := defaultDiskPath()
	if runtime.GOOS == "windows" {
		if got == "" || got[len(got)-1] != '\\' {
			t.Fatalf("unexpected windows disk path: %q", got)
		}
	} else if got != "/" {
		t.Fatalf("expected '/' on %s, got %q", runtime.GOOS, got)
	}
}

func TestPlatformReadersSmoke(t *testing.T) {
	if _, err := readCPU(); err != nil {
		t.Fatalf("readCPU failed: %v", err)
	}
	_, memTotal, _, _, _ := readMem()
	if memTotal == 0 {
		t.Fatalf("expected non-zero memTotal")
	}
	_, diskTotal, _ := readDisk(defaultDiskPath())
	if diskTotal == 0 {
		t.Fatalf("expected non-zero diskTotal")
	}
}
