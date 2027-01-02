//go:build desktop

package main

/*
#cgo darwin LDFLAGS: -framework UniformTypeIdentifiers
*/
import "C"

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"runtime"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"

	"vpscoop/internal/api"
	"vpscoop/internal/app"
)

//go:embed all:web/dist
var distFS embed.FS

func main() {
	dataDir := app.ResolveDataDir(true)
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		log.Fatalf("create data dir: %v", err)
	}

	st := app.OpenInitialStore(dataDir)
	srv := api.NewServer(st, dataDir)
	handler := app.BuildHandler(srv, distFS)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("listen local port: %v", err)
	}
	localAddr := ln.Addr().String()
	srv.SetListenAddr(localAddr)
	srv.SetDesktopOS(runtime.GOOS)

	httpServer := &http.Server{Handler: handler}
	go func() {
		if err := httpServer.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("local server error: %v", err)
		}
	}()

	localURL := fmt.Sprintf("http://%s/", localAddr)
	if runtime.GOOS == "darwin" {
		localURL = fmt.Sprintf("http://%s/?desktop=darwin", localAddr)
	}
	log.Printf("VPSCoop desktop backend listening on %s (data: %s)", localURL, dataDir)

	err = wails.Run(&options.App{
		Title:     "VPSCoop",
		Width:     1320,
		Height:    840,
		MinWidth:  960,
		MinHeight: 640,
		Mac: &mac.Options{
			// Standard-height hidden title bar: the traffic lights sit in the sidebar's top strip.
			TitleBar: mac.TitleBarHidden(),
		},
		AssetServer: &assetserver.Options{
			Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				w.WriteHeader(http.StatusOK)
				_, _ = fmt.Fprintf(w, `<!doctype html><html><head><meta charset="utf-8"><script>window.location.replace(%q);</script></head><body style="background:#09090b"></body></html>`, localURL)
			}),
		},
		OnShutdown: func(ctx context.Context) {
			srv.Close()
			_ = httpServer.Close()
			if st != nil {
				_ = st.Close()
			}
		},
	})
	if err != nil {
		log.Fatalf("wails run: %v", err)
	}
}
