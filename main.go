//go:build !desktop

package main

import (
	"embed"
	"errors"
	"log"
	"net/http"
	"os"
	"syscall"

	"vpscoop/internal/api"
	"vpscoop/internal/app"
	"vpscoop/internal/mcp"
)

//go:embed all:web/dist
var distFS embed.FS

func main() {
	dataDir := app.ResolveDataDir(false)
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		log.Fatalf("create data dir: %v", err)
	}

	st := app.OpenInitialStore(dataDir)
	if st != nil {
		defer st.Close()
	}

	if len(os.Args) > 1 && os.Args[1] == "mcp" {
		if st == nil {
			log.Fatalf("VPSCoop is locked or uninitialized; set VPSCOOP_MASTER_KEY (or VPSCOOP_SECRET_KEY) in env")
		}
		if err := mcp.ServeStdio(st); err != nil {
			log.Fatalf("mcp server error: %v", err)
		}
		return
	}

	srv := api.NewServer(st, dataDir)
	defer srv.Close()
	if st != nil {
		srv.SyncMonitor()
	}
	handler := app.BuildHandler(srv, distFS)

	addr := os.Getenv("VPSCOOP_ADDR")
	if addr == "" {
		addr = ":8090"
	}
	srv.SetListenAddr(addr)

	httpServer := &http.Server{
		Addr:    addr,
		Handler: handler,
	}
	srv.SetRestartHandler(func(execPath string) {
		_ = httpServer.Close()
		if os.Getenv("INVOCATION_ID") != "" {
			os.Exit(0)
		}
		if err := syscall.Exec(execPath, os.Args, os.Environ()); err != nil {
			log.Printf("exec upgraded binary failed: %v", err)
			os.Exit(1)
		}
	})
	log.Printf("VPSCoop server listening on http://localhost%s (data: %s)", addr, dataDir)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("server error: %v", err)
	}
}
