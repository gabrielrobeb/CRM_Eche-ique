package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/skip2/go-qrcode"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	_ "modernc.org/sqlite"
)

type status struct {
	State       string  `json:"state"`
	Account     *string `json:"account"`
	QR          *string `json:"qr"`
	QRExpiresAt *int64  `json:"qrExpiresAt"`
}

type message struct {
	Event     string  `json:"event"`
	Account   string  `json:"account"`
	ID        string  `json:"id"`
	Chat      string  `json:"chat"`
	Phone     *string `json:"phone"`
	Name      string  `json:"name"`
	Text      string  `json:"text"`
	Type      string  `json:"type"`
	FromMe    bool    `json:"fromMe"`
	Timestamp int64   `json:"timestamp"`
}

type bridge struct {
	op         sync.Mutex // Serializa cambios de sesión y envíos: nunca cruzar números.
	mu         sync.RWMutex
	client     *whatsmeow.Client
	store      *sqlstore.Container
	db         *sql.DB
	state      status
	secret     string
	webhook    string
	httpClient *http.Client
	ctx        context.Context
}

func privateChat(jid types.JID) bool {
	if jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
		return false
	}
	if jid.User == "" {
		return false
	}
	for _, c := range jid.User {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func accountOf(client *whatsmeow.Client) string {
	if client.Store.ID == nil {
		return ""
	}
	return client.Store.ID.ToNonAD().String()
}

func (b *bridge) snapshot() status {
	b.mu.RLock()
	defer b.mu.RUnlock()
	s := b.state
	if s.QRExpiresAt != nil && time.Now().Unix() >= *s.QRExpiresAt {
		s.QR = nil
	}
	return s
}

func (b *bridge) update(c *whatsmeow.Client, s status) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.client == c {
		b.state = s
	}
}

func (b *bridge) newClient(ctx context.Context) error {
	device, err := b.store.GetFirstDevice(ctx)
	if err != nil {
		return err
	}
	c := whatsmeow.NewClient(device, nil)
	if b.ctx != nil {
		c.BackgroundEventCtx = b.ctx
	}
	c.AddEventHandler(func(evt any) { b.event(c, evt) })
	b.mu.Lock()
	b.client = c
	b.state = status{State: "disconnected"}
	b.mu.Unlock()
	return nil
}

func (b *bridge) connect(ctx context.Context) error {
	b.op.Lock()
	defer b.op.Unlock()
	b.mu.RLock()
	c := b.client
	current := b.state
	b.mu.RUnlock()
	if c.IsConnected() && c.IsLoggedIn() {
		return nil
	}
	if current.State == "connecting" {
		return nil
	}
	c.Disconnect()
	// Nuevo cliente invalida eventos y lectores QR de un intento anterior.
	if err := b.newClient(ctx); err != nil {
		return err
	}
	b.mu.RLock()
	c = b.client
	b.mu.RUnlock()
	b.update(c, status{State: "connecting"})
	if c.Store.ID == nil {
		ch, err := c.GetQRChannel(context.Background())
		if err != nil {
			b.update(c, status{State: "disconnected"})
			return err
		}
		go func() {
			for item := range ch {
				if item.Event == "code" {
					png, err := qrcode.Encode(item.Code, qrcode.Medium, 256)
					if err != nil {
						log.Print("No se pudo renderizar QR")
						continue
					}
					encoded := base64.StdEncoding.EncodeToString(png)
					expires := time.Now().Add(item.Timeout).Unix()
					b.update(c, status{State: "qr", QR: &encoded, QRExpiresAt: &expires})
				} else if item.Event != "success" {
					b.update(c, status{State: "disconnected"})
				}
			}
		}()
	}
	// El contexto de una petición expira al devolver la respuesta; el socket y
	// sus reconexiones pertenecen a la vida del servicio, no a esa petición.
	if err := c.Connect(); err != nil {
		b.update(c, status{State: "disconnected"})
		return err
	}
	return nil
}

func (b *bridge) logout(ctx context.Context) error {
	b.op.Lock()
	defer b.op.Unlock()
	b.mu.RLock()
	c := b.client
	b.mu.RUnlock()
	if c.Store.ID != nil {
		if err := c.Logout(ctx); err != nil {
			return err
		}
	}
	c.Disconnect()
	return b.newClient(ctx)
}

func textOf(m *waE2E.Message) (string, string) {
	switch {
	case m.GetConversation() != "":
		return m.GetConversation(), "text"
	case m.GetExtendedTextMessage() != nil:
		return m.GetExtendedTextMessage().GetText(), "text"
	case m.GetImageMessage() != nil:
		return m.GetImageMessage().GetCaption(), "image"
	case m.GetAudioMessage() != nil:
		return "", "audio"
	case m.GetVideoMessage() != nil:
		return m.GetVideoMessage().GetCaption(), "video"
	case m.GetDocumentMessage() != nil:
		return m.GetDocumentMessage().GetCaption(), "document"
	case m.GetStickerMessage() != nil:
		return "", "sticker"
	default:
		return "", "other"
	}
}

func (b *bridge) event(c *whatsmeow.Client, evt any) {
	b.mu.RLock()
	active := b.client == c
	b.mu.RUnlock()
	if !active {
		return
	}
	switch e := evt.(type) {
	case *events.Connected:
		account := accountOf(c)
		b.update(c, status{State: "connected", Account: &account})
	case *events.Disconnected, *events.LoggedOut:
		b.update(c, status{State: "disconnected"})
	case *events.Message:
		if e.Info.IsGroup || !privateChat(e.Info.Chat) || e.Info.Edit != "" || e.Message == nil {
			return
		}
		text, kind := textOf(e.Message)
		if kind == "other" || (kind == "text" && strings.TrimSpace(text) == "") {
			return
		}
		account := accountOf(c)
		if account == "" {
			return
		}
		chat := e.Info.Chat.ToNonAD()
		var phone *string
		if chat.Server == types.DefaultUserServer {
			value := chat.User
			phone = &value
		} else {
			alt := e.Info.SenderAlt
			if e.Info.IsFromMe {
				alt = e.Info.RecipientAlt
			}
			if alt.Server != types.DefaultUserServer {
				if pn, err := c.Store.LIDs.GetPNForLID(context.Background(), chat); err == nil {
					alt = pn
				}
			}
			if alt.Server == types.DefaultUserServer {
				value := alt.User
				phone = &value
			}
		}
		// Canonicalizar PN cuando se conoce; el CRM conserva el JID de destino aparte.
		if phone != nil {
			chat = types.NewJID(*phone, types.DefaultUserServer)
		}
		payload := message{Event: "message", Account: account, ID: e.Info.ID, Chat: chat.String(), Phone: phone,
			Name: e.Info.PushName, Text: text, Type: kind, FromMe: e.Info.IsFromMe, Timestamp: e.Info.Timestamp.Unix()}
		if err := b.enqueue(payload); err != nil {
			log.Printf("No se pudo guardar el evento: %v", err)
		}
	}
}

func (b *bridge) enqueue(m message) error {
	raw, err := json.Marshal(m)
	if err != nil {
		return err
	}
	tx, err := b.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Solo chats que escribieron primero pueden recibir respuestas desde el CRM.
	if !m.FromMe {
		_, err = tx.Exec("INSERT INTO peers(account, chat) VALUES(?, ?) ON CONFLICT DO NOTHING", m.Account, m.Chat)
		if err != nil {
			return err
		}
	}
	_, err = tx.Exec("INSERT INTO outbox(id, payload) VALUES(?, ?) ON CONFLICT DO NOTHING", m.Account+":"+m.ID, string(raw))
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (b *bridge) deliverEvents(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		for i := 0; i < 30; i++ {
			var id, body string
			err := b.db.QueryRowContext(ctx, "SELECT id, payload FROM outbox ORDER BY rowid LIMIT 1").Scan(&id, &body)
			if errors.Is(err, sql.ErrNoRows) {
				break
			}
			if err != nil {
				log.Print("No se pudo leer la cola")
				break
			}
			stamp := strconv.FormatInt(time.Now().Unix(), 10)
			mac := hmac.New(sha256.New, []byte(b.secret))
			mac.Write([]byte(stamp + "." + body))
			req, err := http.NewRequestWithContext(ctx, "POST", b.webhook, strings.NewReader(body))
			if err != nil {
				break
			}
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Bridge-Timestamp", stamp)
			req.Header.Set("X-Bridge-Signature", hex.EncodeToString(mac.Sum(nil)))
			res, err := b.httpClient.Do(req)
			if err != nil {
				log.Print("CRM no disponible; se conserva el mensaje para reintentar")
				break
			}
			io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
			res.Body.Close()
			if res.StatusCode < 200 || res.StatusCode >= 300 {
				log.Printf("CRM respondió %d; se conserva el mensaje", res.StatusCode)
				break
			}
			if _, err = b.db.ExecContext(ctx, "DELETE FROM outbox WHERE id = ?", id); err != nil {
				break
			}
		}
	}
}

func jsonResponse(w http.ResponseWriter, code int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(value)
}

func (b *bridge) authorized(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		value := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if subtle.ConstantTimeCompare([]byte(value), []byte(b.secret)) != 1 {
			jsonResponse(w, 401, map[string]string{"error": "Unauthorized"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (b *bridge) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) { jsonResponse(w, 200, b.snapshot()) })
	mux.HandleFunc("POST /connect", func(w http.ResponseWriter, r *http.Request) {
		// La sesión no pertenece a la request: cerrar la pestaña no la cancela.
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := b.connect(ctx); err != nil {
			log.Printf("Conexión: %v", err)
			jsonResponse(w, 502, map[string]string{"error": "No se pudo conectar con WhatsApp. Vuelve a intentar."})
			return
		}
		jsonResponse(w, 200, b.snapshot())
	})
	mux.HandleFunc("POST /logout", func(w http.ResponseWriter, r *http.Request) {
		if err := b.logout(r.Context()); err != nil {
			log.Printf("Desconexión: %v", err)
			jsonResponse(w, 502, map[string]string{"error": "No se pudo desvincular el número. Revisa la conexión y vuelve a intentar."})
			return
		}
		jsonResponse(w, 200, b.snapshot())
	})
	mux.HandleFunc("POST /send", b.send)
	return b.authorized(mux)
}

func (b *bridge) send(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Account string `json:"account"`
		Chat    string `json:"chat"`
		Text    string `json:"text"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 96*1024))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || strings.TrimSpace(input.Text) == "" || len(input.Text) > 65536 {
		jsonResponse(w, 400, map[string]string{"error": "Mensaje inválido"})
		return
	}
	jid, err := types.ParseJID(input.Chat)
	if err != nil || !privateChat(jid) {
		jsonResponse(w, 400, map[string]string{"error": "Solo se permiten chats privados"})
		return
	}
	b.op.Lock()
	defer b.op.Unlock()
	b.mu.RLock()
	c := b.client
	b.mu.RUnlock()
	if !c.IsLoggedIn() || !c.IsConnected() || input.Account != accountOf(c) {
		jsonResponse(w, 409, map[string]string{"error": "El número de esta conversación está desconectado"})
		return
	}
	var exists int
	if err := b.db.QueryRow("SELECT 1 FROM peers WHERE account = ? AND chat = ?", input.Account, jid.ToNonAD().String()).Scan(&exists); err != nil {
		jsonResponse(w, 403, map[string]string{"error": "Solo se puede responder a contactos que escribieron primero"})
		return
	}
	result, err := c.SendMessage(r.Context(), jid, &waE2E.Message{Conversation: proto.String(input.Text)})
	if err != nil {
		log.Printf("Envío fallido: %v", err)
		jsonResponse(w, 502, map[string]string{"error": "WhatsApp no confirmó el envío. Revisa la conversación antes de reintentar."})
		return
	}
	jsonResponse(w, 200, map[string]string{"id": result.ID})
}

func main() {
	secret, webhook := os.Getenv("WHATSMEOW_BRIDGE_SECRET"), os.Getenv("WHATSMEOW_WEBHOOK_URL")
	if len(secret) < 32 {
		log.Fatal("WHATSMEOW_BRIDGE_SECRET debe tener al menos 32 caracteres")
	}
	parsed, err := url.Parse(webhook)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		log.Fatal("WHATSMEOW_WEBHOOK_URL inválida")
	}
	dir := os.Getenv("WHATSMEOW_DATA_DIR")
	if dir == "" {
		dir = "./data"
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		log.Fatal(err)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	sessionDB, err := sql.Open("sqlite", "file:"+filepath.ToSlash(filepath.Join(dir, "session.db"))+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		log.Fatal(err)
	}
	sessionDB.SetMaxOpenConns(1)
	defer sessionDB.Close()
	store := sqlstore.NewWithDB(sessionDB, "sqlite3", nil)
	if err := store.Upgrade(ctx); err != nil {
		log.Fatal(err)
	}
	queueDB, err := sql.Open("sqlite", "file:"+filepath.ToSlash(filepath.Join(dir, "queue.db"))+"?_pragma=busy_timeout(5000)")
	if err != nil {
		log.Fatal(err)
	}
	queueDB.SetMaxOpenConns(1)
	defer queueDB.Close()
	if _, err := queueDB.Exec(`CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS peers(account TEXT NOT NULL, chat TEXT NOT NULL, PRIMARY KEY(account,chat));`); err != nil {
		log.Fatal(err)
	}
	b := &bridge{store: store, db: queueDB, secret: secret, webhook: webhook, httpClient: &http.Client{Timeout: 25 * time.Second}, ctx: ctx}
	if err := b.newClient(ctx); err != nil {
		log.Fatal(err)
	}
	if b.client.Store.ID != nil {
		go func() {
			if err := b.connect(ctx); err != nil {
				log.Print("No se pudo restaurar sesión; reconectar desde Configuración")
			}
		}()
	}
	go b.deliverEvents(ctx)
	address := os.Getenv("WHATSMEOW_LISTEN")
	if address == "" {
		address = "127.0.0.1:8080"
	}
	server := &http.Server{Addr: address, Handler: b.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, done := context.WithTimeout(context.Background(), 5*time.Second)
		defer done()
		server.Shutdown(shutdown)
	}()
	log.Printf("Bridge listo en %s", address)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(fmt.Errorf("HTTP: %w", err))
	}
	b.mu.RLock()
	c := b.client
	b.mu.RUnlock()
	c.Disconnect()
}
