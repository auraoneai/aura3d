package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const proxyAddr = "127.0.0.1:8443"

// agent runs in the page after probe.js and reports to the runner on the page's own origin.
const agent = `
;(async () => {
  const p = window.__a3dProbe, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const send = (path, body) => fetch("/__a3d/" + path, { method: "POST", body: JSON.stringify(body) });
  const start = performance.now();
  while (p.state().readyMs === null && performance.now() - start < 60000) await wait(250);
  const photos = [], clock = () => (performance.now() - p.state().readyMs) / 1000;
  if (p.state().readyMs !== null) for (const at of window.__a3dShots || []) {
    await wait(Math.max(0, (at - clock()) * 1000));
    const asked = clock();
    await send("photo?at=" + at, {});
    photos.push({ at, asked, taken: clock() });
  }
  await wait(3000);
  const fps = await p.fps(8000);
  await p.gpu();
  await send("measured", { fps, photos, state: p.state() }); // answered after the runner has touched the screen
  await send("final", { fps, photos, state: p.state() });
})();
`

type measurement struct {
	FPS    json.RawMessage `json:"fps"`
	State  json.RawMessage `json:"state"`
	Photos json.RawMessage `json:"photos"`
}

// proxy passes the live site through unchanged, except that HTML documents get the probe script first in <head>.
type proxy struct {
	spki     string
	probe    []byte
	measured chan measurement
	final    chan measurement
	tapped   chan struct{}
	mu       sync.Mutex
	bad      []string
	shots    []float64
	shoot    func(name string)
}

func (p *proxy) note(text string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.bad) < 40 {
		p.bad = append(p.bad, text)
	}
}

// reset starts a new page: reports still on their way from the previous one are dropped.
func (p *proxy) reset(shots []float64, shoot func(name string)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.bad, p.shots, p.shoot = []string{}, shots, shoot
	p.measured, p.final, p.tapped = make(chan measurement, 1), make(chan measurement, 1), make(chan struct{})
}

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !strings.HasPrefix(r.URL.Path, "/__a3d/") {
		p.forward(w, r)
		return
	}
	p.mu.Lock()
	measured, final, tapped, shots, shoot := p.measured, p.final, p.tapped, p.shots, p.shoot
	p.mu.Unlock()
	switch strings.TrimPrefix(r.URL.Path, "/__a3d/") {
	case "probe.js":
		w.Header().Set("Content-Type", "text/javascript")
		w.Header().Set("Cache-Control", "no-store")
		list, _ := json.Marshal(shots)
		fmt.Fprintf(w, "window.__a3dShots = %s;\n%s", list, p.probe)
	case "photo":
		if at, err := strconv.ParseFloat(r.URL.Query().Get("at"), 64); err == nil {
			shoot(fmt.Sprintf("at%d", int(at)))
		}
	case "measured", "final":
		var m measurement
		if json.NewDecoder(r.Body).Decode(&m) != nil {
			http.Error(w, "bad report", 400)
			return
		}
		ch := final
		if strings.HasSuffix(r.URL.Path, "measured") {
			ch = measured
		}
		select {
		case ch <- m:
		default:
		}
		if ch == measured {
			select {
			case <-tapped:
			case <-r.Context().Done():
			}
		}
	}
}

var head = regexp.MustCompile("(?i)<head[^>]*>")

func (p *proxy) forward(w http.ResponseWriter, r *http.Request) {
	host := r.Host
	// Cloudflare Pages serves a build at "/", but the site's scripts ask for /aura3d/..., as in production.
	pages := strings.HasSuffix(host, ".pages.dev") && strings.HasPrefix(r.URL.Path, "/aura3d/")
	document := r.Header.Get("Sec-Fetch-Dest") == "document"
	(&httputil.ReverseProxy{
		Transport: upstream,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(&url.URL{Scheme: "https", Host: host})
			pr.Out.Host = host
			if pages {
				pr.Out.URL.Path = strings.TrimPrefix(pr.Out.URL.Path, "/aura3d")
				pr.Out.URL.RawPath = strings.TrimPrefix(pr.Out.URL.RawPath, "/aura3d")
			}
			if document {
				pr.Out.Header.Del("Accept-Encoding") // so the HTML arrives readable
			}
		},
		ModifyResponse: func(res *http.Response) error {
			res.Header.Del("Alt-Svc")
			if res.StatusCode >= 400 {
				p.note(fmt.Sprintf("%d %s", res.StatusCode, r.URL))
			}
			if !document || !strings.Contains(res.Header.Get("Content-Type"), "text/html") {
				return nil
			}
			body, err := io.ReadAll(res.Body)
			if err != nil {
				return err
			}
			if at := head.FindIndex(body); at != nil {
				body = bytes.Join([][]byte{body[:at[1]], []byte(`<script src="/__a3d/probe.js"></script>`), body[at[1]:]}, nil)
			}
			res.Body = io.NopCloser(bytes.NewReader(body))
			res.ContentLength = int64(len(body))
			res.Header.Set("Content-Length", fmt.Sprint(len(body)))
			res.Header.Set("Cache-Control", "no-store")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			p.note(err.Error() + " " + r.URL.String())
			w.WriteHeader(502)
		},
	}).ServeHTTP(w, r)
}

var upstream = &http.Transport{ForceAttemptHTTP2: true, MaxIdleConnsPerHost: 16, DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, _ := net.SplitHostPort(addr)
	ip, err := lookup(host)
	if err != nil {
		return nil, err
	}
	return (&net.Dialer{Timeout: 15 * time.Second}).DialContext(ctx, network, net.JoinHostPort(ip, port))
}}

var (
	addresses   sync.Map
	pingAddress = regexp.MustCompile("^PING [^(]*\\(([0-9a-fA-F.:]+)\\)")
)

// lookup asks Android's resolver through ping: a Go program without cgo cannot find the phone's DNS servers.
func lookup(host string) (string, error) {
	if ip, ok := addresses.Load(host); ok {
		return ip.(string), nil
	}
	out, _ := exec.Command("ping", "-c", "1", "-W", "1", host).CombinedOutput()
	m := pingAddress.FindSubmatch(out)
	if m == nil {
		return "", fmt.Errorf("cannot resolve %s: %.200s", host, out)
	}
	addresses.Store(host, string(m[1]))
	return string(m[1]), nil
}

func startProxy(hosts []string, probe []byte) (*proxy, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: "aura3d device test"}, DNSNames: hosts,
		NotBefore: time.Now().Add(-24 * time.Hour), NotAfter: time.Now().Add(24 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return nil, err
	}
	spki, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(spki)
	p := &proxy{spki: base64.StdEncoding.EncodeToString(sum[:]), probe: append(probe, agent...)}
	p.reset(nil, nil)
	listener, err := net.Listen("tcp", proxyAddr)
	if err != nil {
		return nil, err
	}
	server := &http.Server{Handler: p, TLSConfig: &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}}}
	go server.ServeTLS(listener, "", "")
	return p, nil
}
