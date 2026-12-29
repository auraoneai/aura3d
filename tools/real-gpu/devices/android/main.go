// Command a3d-android opens pages in the phone's own Chrome and records how they behave.
//
// It runs on the phone as the shell user (Google Device Run "android-executable"), so no APK is needed. Phones refuse
// the shell user access to Chrome's DevTools socket, so the probe reaches the page through a proxy on the phone: Chrome
// is started with test flags that send only the tested hosts to it. Address, origin and site code stay the live ones.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	chrome    = "com.android.chrome"
	flagsFile = "/data/local/tmp/chrome-command-line"
)

// page.Shots: seconds after ready at which to photograph the page, before its speed is measured.
type page struct {
	ID, URL string
	Shots   []float64
}

type result struct {
	ID           string          `json:"id"`
	URL          string          `json:"url"`
	Ready        bool            `json:"ready"`
	ReadySec     *float64        `json:"readySeconds"`
	FPS          json.RawMessage `json:"fps"`
	State        json.RawMessage `json:"state"`
	Tapped       bool            `json:"tapReachedPage"`
	Requests     []string        `json:"failedRequests"`
	Thermal      string          `json:"thermalStatus"`
	ThermalStart string          `json:"thermalAtStart"`
	BatteryTemp  string          `json:"batteryTempC"`
	Failure      string          `json:"failure,omitempty"`
	Shots        []string        `json:"screenshots"`
	Photos       json.RawMessage `json:"photos,omitempty"`
	PeakMB       map[string]int  `json:"peakMemoryMB,omitempty"`
	System       []string        `json:"systemLog"`
}

func sh(command string) string {
	out, err := exec.Command("/system/bin/sh", "-c", command).CombinedOutput()
	text := strings.TrimSpace(string(out))
	if err != nil {
		fmt.Printf("sh %q: %v: %.300s\n", command, err, text)
	}
	return text
}

func after(text, marker string) string {
	i := strings.Index(text, marker)
	if i < 0 {
		return ""
	}
	return strings.TrimSpace(strings.SplitN(text[i+len(marker):], "\n", 2)[0])
}

func main() {
	pagesFile := flag.String("pages", "/data/local/tmp/a3d-pages.json", "JSON list of {id, url}")
	probeFile := flag.String("probe", "/data/local/tmp/a3d-probe.js", "page probe")
	out := flag.String("out", "/data/local/tmp/a3d-out", "output folder")
	plain := flag.Bool("plain", false, "no proxy and no probe: screenshots, memory and crashes only")
	flag.Parse()
	os.MkdirAll(*out, 0o777)

	var pages []page
	raw, err := os.ReadFile(*pagesFile)
	check(err)
	check(json.Unmarshal(raw, &pages))
	probe, err := os.ReadFile(*probeFile)
	check(err)
	hosts, rules := []string{}, []string{}
	for _, p := range pages {
		u, err := url.Parse(p.URL)
		check(err)
		if !strings.Contains(strings.Join(rules, ","), "MAP "+u.Host+":443 ") {
			hosts, rules = append(hosts, u.Host), append(rules, "MAP "+u.Host+":443 "+proxyAddr)
		}
	}
	proxy, err := startProxy(hosts, probe)
	check(err)

	// Same steps as chromedriver: Chrome reads the flags file only while it is the phone's debug app.
	flags := fmt.Sprintf("_ --disable-fre --no-first-run --no-default-browser-check --disable-quic --user-data-dir=/data/data/%s/app_chrome --host-resolver-rules=\"%s\" --ignore-certificate-errors-spki-list=%s\n", chrome, strings.Join(rules, ","), proxy.spki)
	if *plain {
		flags = "_ --disable-fre --no-first-run --no-default-browser-check\n"
	}
	check(os.WriteFile(flagsFile, []byte(flags), 0o644))
	sh("am set-debug-app --persistent " + chrome)
	defer sh("am force-stop " + chrome + "; am clear-debug-app; rm -f " + flagsFile)
	sh("svc power stayon true; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard")

	var results []*result
	report := map[string]any{
		"kind": "real device", "browser": "Chrome (the phone's own browser, not a WebView; live site through a proxy on the phone that adds the probe)",
		"model": sh("getprop ro.product.manufacturer") + " " + sh("getprop ro.product.model"), "os": "Android " + sh("getprop ro.build.version.release"),
		"soc": sh("getprop ro.soc.model"), "chromeVersion": after(sh("dumpsys package "+chrome), "versionName="), "screen": sh("wm size"), "memory": after(sh("cat /proc/meminfo"), "MemTotal:"), "startedAt": time.Now().UTC().Format(time.RFC3339),
	}
	if sh("getprop ro.kernel.qemu") == "1" || sh("getprop ro.boot.qemu") == "1" {
		report["kind"] = "simulated"
	}
	if *plain {
		report["browser"] = "Chrome (the phone's own browser, live site opened directly, no proxy and no probe)"
	}
	for _, p := range pages {
		r := visit(p, proxy, *out, *plain)
		results = append(results, r)
		report["results"] = results
		body, _ := json.MarshalIndent(report, "", " ")
		os.WriteFile(filepath.Join(*out, "results.json"), body, 0o666)
		fmt.Printf("%s ready=%v fps=%s failure=%q\n", p.ID, r.Ready, r.FPS, r.Failure)
	}
}

// watchMemory opens nothing itself: for 40 s it samples the memory of Chrome's processes and returns the peaks.
func watchMemory(r *result) {
	r.PeakMB = map[string]int{}
	for start := time.Now(); time.Since(start) < 40*time.Second; time.Sleep(2 * time.Second) {
		for _, line := range strings.Split(sh("ps -A -o PID,NAME | grep com.android.chrome"), "\n") {
			f := strings.Fields(line)
			if len(f) != 2 {
				continue
			}
			kind := "browser"
			if strings.Contains(f[1], "sandboxed") {
				kind = "page"
			} else if strings.Contains(f[1], "privileged") {
				kind = "gpu"
			}
			kb, _ := strconv.Atoi(strings.Fields(after(sh("dumpsys meminfo -s "+f[0]), "TOTAL PSS:") + " 0")[0])
			r.PeakMB[kind] = max(r.PeakMB[kind], kb/1024)
		}
	}
}

func visit(p page, proxy *proxy, out string, plain bool) *result {
	r := &result{ID: p.ID, URL: p.URL, Requests: []string{}}
	shot := func(name string) {
		file := p.ID + "-" + name + ".png"
		sh("screencap -p " + filepath.Join(out, file))
		r.Shots = append(r.Shots, file)
	}
	// Chrome starts empty for every page: no memory, tabs or cache left from the one before.
	sh("pm clear " + chrome + "; pm grant " + chrome + " android.permission.POST_NOTIFICATIONS")
	since := sh("date '+%m-%d %H:%M:%S.000'")
	defer func() {
		r.System = strings.Split(sh("logcat -d -b main,system,crash -T '"+since+"' | grep -E 'chrome.*has died|Fatal signal|lowmemorykiller.*chrome|OutOfMemory|out of memory' | cut -c1-240 | tail -8; true"), "\n")
	}()
	r.ThermalStart = after(sh("dumpsys thermalservice"), "Thermal Status:")
	last := 0.0
	for _, at := range p.Shots {
		last = max(last, at)
	}
	proxy.reset(p.Shots, shot)
	sh("am start -W -a android.intent.action.VIEW --es com.android.browser.application_id a3d -d '" + p.URL + "' " + chrome)

	var m measurement
	if plain {
		watchMemory(r)
		r.Failure = "not measured: plain mode, judge by the screenshots"
	} else {
		select {
		case m = <-proxy.measured:
		case <-time.After(95*time.Second + time.Duration(last)*time.Second):
			r.Failure = "the page did not report within 95 s (blocked, frozen or crashed)"
		}
	}
	shot("play")
	// A real touch through Android's input system, in the middle of the screen, not a synthetic page event.
	w, h := screen()
	sh(fmt.Sprintf("input tap %d %d", w/2, h/2))
	time.Sleep(1200 * time.Millisecond)
	shot("tap")
	close(proxy.tapped)
	if r.Failure == "" {
		select {
		case m = <-proxy.final:
		case <-time.After(20 * time.Second):
			r.Failure = "the page stopped answering after the tap"
		}
	}
	r.FPS, r.State, r.Photos = m.FPS, m.State, m.Photos
	var state struct {
		ReadyState string
		ReadyMs    *float64
		Taps       []struct{ Trusted bool }
	}
	json.Unmarshal(m.State, &state)
	r.Ready = state.ReadyState == "true"
	if state.ReadyMs != nil {
		seconds := *state.ReadyMs / 1000
		r.ReadySec = &seconds
	}
	for _, t := range state.Taps {
		r.Tapped = r.Tapped || t.Trusted
	}
	proxy.mu.Lock()
	r.Requests = append(r.Requests, proxy.bad...)
	proxy.mu.Unlock()
	r.Thermal = after(sh("dumpsys thermalservice"), "Thermal Status:")
	if t, err := strconv.ParseFloat(after(sh("dumpsys battery"), "temperature:"), 64); err == nil {
		r.BatteryTemp = fmt.Sprintf("%.1f", t/10)
	}
	return r
}

// screen returns the size in the current orientation.
func screen() (int, int) {
	size := after(sh("wm size"), "Physical size:")
	if o := after(sh("wm size"), "Override size:"); o != "" {
		size = o
	}
	var w, h int
	fmt.Sscanf(size, "%dx%d", &w, &h)
	if rotation := after(sh("dumpsys input"), "orientation="); strings.HasPrefix(rotation, "1") || strings.HasPrefix(rotation, "3") {
		w, h = h, w
	}
	return w, h
}

func check(err error) {
	if err != nil {
		fmt.Println(err)
		os.Exit(1)
	}
}
