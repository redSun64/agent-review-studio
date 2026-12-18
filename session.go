package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"os"
	"time"
)

const sessionTTL = 7 * 24 * time.Hour

func digestSession(id string) []byte {
	mac := hmac.New(sha256.New, []byte(os.Getenv("STUDIO_ADMIN_TOKEN")))
	mac.Write([]byte(id))
	return mac.Sum(nil)
}

// The raw session identifier is only stored by the browser.
func authorize(w http.ResponseWriter, r *http.Request) (bool, error) {
	direct := equal(os.Getenv("STUDIO_ADMIN_TOKEN"), r.Header.Get("X-Admin-Token"))
	web := r.Header.Get("X-Pi-Studio") == "1"
	name := "pi_cr_" + env("PORT", "3000")
	cookie := http.Cookie{Name: name, Path: "/api/studio/", HttpOnly: true, Secure: r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https", SameSite: http.SameSiteStrictMode}
	previous, _ := r.Cookie(name)
	now := time.Now()
	switch r.Method + " " + r.URL.Path {
	case "POST /api/studio/login":
		if !direct || !web {
			reply(w, 401, M{"error": "请检查管理员令牌"})
			return false, nil
		}
		tx, err := db.Begin()
		if err != nil {
			return false, err
		}
		defer tx.Rollback()
		var old []byte
		if previous != nil {
			old = digestSession(previous.Value)
		}
		if _, err = tx.Exec("DELETE FROM sessions WHERE expires<=? OR digest=?", now.Unix(), old); err != nil {
			return false, err
		}
		var id [32]byte
		rand.Read(id[:])
		cookie.Value = hex.EncodeToString(id[:])
		cookie.Expires = now.Add(sessionTTL)
		cookie.MaxAge = int(sessionTTL.Seconds())
		if _, err = tx.Exec("INSERT INTO sessions(digest,expires) VALUES(?,?)", digestSession(cookie.Value), cookie.Expires.Unix()); err != nil {
			return false, err
		}
		if err = tx.Commit(); err != nil {
			return false, err
		}
		http.SetCookie(w, &cookie)
		reply(w, 200, M{"ok": true})
		return false, nil
	case "POST /api/studio/logout":
		if !web {
			reply(w, 403, M{"error": "请求无效"})
			return false, nil
		}
		if previous != nil {
			if _, e := db.Exec("DELETE FROM sessions WHERE digest=?", digestSession(previous.Value)); e != nil {
				return false, e
			}
		}
		cookie.MaxAge = -1
		http.SetCookie(w, &cookie)
		reply(w, 200, M{"ok": true})
		return false, nil
	}
	if direct {
		return true, nil
	}
	if web && previous != nil {
		var valid bool
		if e := db.QueryRow("SELECT EXISTS(SELECT 1 FROM sessions WHERE digest=? AND expires>?)", digestSession(previous.Value), now.Unix()).Scan(&valid); e != nil {
			return false, e
		}
		if valid {
			return true, nil
		}
	}
	reply(w, 401, M{"error": "请重新登录"})
	return false, nil
}
