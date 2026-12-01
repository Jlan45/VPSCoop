package app

import (
	"embed"
	"encoding/base64"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"vpscoop/internal/api"
	"vpscoop/internal/crypto"
	"vpscoop/internal/store"
)

// ResolveDataDir returns the data directory for server or desktop mode.
func ResolveDataDir(desktop bool) string {
	if d := strings.TrimSpace(os.Getenv("VPSCOOP_DATA_DIR")); d != "" {
		return d
	}
	if desktop {
		if cfgDir, err := os.UserConfigDir(); err == nil && cfgDir != "" {
			return filepath.Join(cfgDir, "VPSCoop")
		}
	}
	return "./data"
}

// OpenInitialStore opens either a remote store (when VPSCOOP_REMOTE_URL is set)
// or an existing local SQLite store when VPSCOOP_MASTER_KEY / legacy key is present.
// Returns an untyped nil DataStore when locked or uninitialized.
func OpenInitialStore(dataDir string) store.DataStore {
	if remoteURL := strings.TrimSpace(os.Getenv("VPSCOOP_REMOTE_URL")); remoteURL != "" {
		if master := os.Getenv("VPSCOOP_MASTER_KEY"); master != "" {
			if rs, err := store.NewRemoteStore(remoteURL, master); err == nil {
				return rs
			} else {
				log.Printf("remote store connect failed: %v", err)
			}
		}
	}

	dbPath := filepath.Join(dataDir, "vpscoop.db")
	saltB64, verifier, _ := store.ReadMasterMeta(dbPath)
	if saltB64 != "" && verifier != "" {
		if envMaster := os.Getenv("VPSCOOP_MASTER_KEY"); envMaster != "" {
			if salt, decErr := base64.StdEncoding.DecodeString(saltB64); decErr == nil {
				if cipher, cErr := crypto.DeriveCipher(envMaster, salt); cErr == nil {
					if plain, vErr := cipher.Decrypt(verifier); vErr == nil && plain == "vpscoop-ok" {
						if st, err := store.New(dbPath, cipher); err == nil && st != nil {
							return st
						}
					}
				}
			}
		}
		return nil
	}

	if crypto.HasLegacyKey(dataDir) {
		cipher, err := crypto.NewCipher(dataDir)
		if err != nil {
			log.Fatalf("init cipher: %v", err)
		}
		st, err := store.New(dbPath, cipher)
		if err != nil {
			log.Fatalf("init store: %v", err)
		}
		if st != nil {
			return st
		}
	}
	return nil
}

// BuildHandler wires all API, MCP, and embedded SPA routes onto an http.Handler.
func BuildHandler(srv *api.Server, distFS embed.FS) http.Handler {
	mux := http.NewServeMux()
	srv.RegisterRoutes(mux)

	subFS, err := fs.Sub(distFS, "web/dist")
	if err == nil {
		fileServer := http.FileServer(http.FS(subFS))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				http.NotFound(w, r)
				return
			}
			cleanPath := strings.TrimPrefix(r.URL.Path, "/")
			if cleanPath != "" {
				if _, err := fs.Stat(subFS, cleanPath); err == nil {
					if cleanPath == "sw.js" {
						w.Header().Set("Cache-Control", "no-cache")
					} else if cleanPath == "manifest.webmanifest" {
						w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
					}
					fileServer.ServeHTTP(w, r)
					return
				}
			}
			r.URL.Path = "/"
			fileServer.ServeHTTP(w, r)
		})
	}
	return mux
}
