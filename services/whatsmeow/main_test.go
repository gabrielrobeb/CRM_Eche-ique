package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
)

func TestPrivateChatsOnly(t *testing.T) {
	for _, value := range []string{"12345@s.whatsapp.net", "12345@lid"} {
		jid, _ := types.ParseJID(value)
		if !privateChat(jid) {
			t.Fatal(value)
		}
	}
	for _, value := range []string{"12345@g.us", "status@broadcast", "123@newsletter", "abc@s.whatsapp.net", "@lid"} {
		jid, _ := types.ParseJID(value)
		if privateChat(jid) {
			t.Fatal(value)
		}
	}
}

func TestAuthenticationAndGroupRejection(t *testing.T) {
	b := &bridge{secret: strings.Repeat("a", 64), state: status{State: "disconnected"}}
	for _, endpoint := range []string{"GET /status", "POST /connect", "POST /logout", "POST /send"} {
		parts := strings.Split(endpoint, " ")
		r := httptest.NewRequest(parts[0], parts[1], nil)
		w := httptest.NewRecorder()
		b.routes().ServeHTTP(w, r)
		if w.Code != 401 {
			t.Fatalf("%s: %d", endpoint, w.Code)
		}
	}
	r := httptest.NewRequest("POST", "/send", strings.NewReader(`{"account":"123@s.whatsapp.net","chat":"456@g.us","text":"Hola"}`))
	r.Header.Set("Authorization", "Bearer "+b.secret)
	w := httptest.NewRecorder()
	b.routes().ServeHTTP(w, r)
	if w.Code != 400 {
		t.Fatalf("group accepted: %d", w.Code)
	}
}

func TestExpiredQRIsHidden(t *testing.T) {
	encoded := "not-a-qr"
	expires := time.Now().Add(-time.Second).Unix()
	b := &bridge{state: status{State: "qr", QR: &encoded, QRExpiresAt: &expires}}
	if b.snapshot().QR != nil {
		t.Fatal("expired QR exposed")
	}
}

func TestDurableQueueRetriesAndAuthenticates(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "queue.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`CREATE TABLE peers(account TEXT, chat TEXT, PRIMARY KEY(account,chat)); CREATE TABLE outbox(id TEXT PRIMARY KEY, payload TEXT NOT NULL);`)
	if err != nil {
		t.Fatal(err)
	}
	var attempts atomic.Int32
	secret := strings.Repeat("b", 64)
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(r.Header.Get("X-Bridge-Timestamp") + "." + string(raw)))
		if hex.EncodeToString(mac.Sum(nil)) != r.Header.Get("X-Bridge-Signature") {
			t.Error("invalid signature")
		}
		if attempts.Add(1) == 1 {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(200)
	}))
	defer receiver.Close()
	b := &bridge{db: db, secret: secret, webhook: receiver.URL, httpClient: receiver.Client()}
	m := message{Event: "message", Account: "111@s.whatsapp.net", ID: "same", Chat: "222@s.whatsapp.net"}
	if err := b.enqueue(m); err != nil {
		t.Fatal(err)
	}
	if err := b.enqueue(m); err != nil {
		t.Fatal(err)
	}
	var count int
	db.QueryRow("SELECT count(*) FROM outbox").Scan(&count)
	if count != 1 {
		t.Fatal("not deduplicated")
	}
	db.QueryRow("SELECT count(*) FROM peers").Scan(&count)
	if count != 1 {
		t.Fatal("no reply permission")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { b.deliverEvents(ctx); close(done) }()
	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		db.QueryRow("SELECT count(*) FROM outbox").Scan(&count)
		if count == 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	cancel()
	<-done
	if count != 0 || attempts.Load() != 2 {
		t.Fatalf("queue=%d attempts=%d", count, attempts.Load())
	}
}
