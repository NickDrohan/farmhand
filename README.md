# farmhand — the farm's hands on a real browser

farmhand is a single native program, written in [Mach](https://github.com/briar-systems/mach),
that drives Google Chrome on a Mac test machine with real pointer
and keyboard input. Farm machines call it over SSH to test any web UI the way a person would use it.

There is no Node, no Playwright and no WebDriver underneath. The binary starts Chrome, opens a
WebSocket to its debugging port and speaks the Chrome DevTools Protocol itself: every click is a
pointer move followed by a button press at a point on screen, every keystroke a key going down and
coming up. A selector is only used to find *where* to point. A click on a covered element **fails**
and names what is covering it.

The debugging port listens on loopback only. The way in from the farm is an SSH login on the
test machine; the examples below call it `user@testmac`.

## From a farm machine

```sh
FARMHAND='ssh user@testmac ~/farmhand/bin/farmhand'

$FARMHAND selftest                             # 41 steps proving input works on this machine

$FARMHAND start --url http://192.168.1.50:3000 # open a live session (add --headed to see it on the Mac)
$FARMHAND do click "'#login'"                  # one step per call…
$FARMHAND do type "'nick@example.com'"
$FARMHAND do press Tab
$FARMHAND do click 640 300                     # …or raw coordinates
$FARMHAND do snapshot                          # the page as text: roles, names, where each thing is
$FARMHAND do - < steps.json                    # …or a batch from stdin (easiest for quoting)
$FARMHAND stop                                 # closes the browser, writes report.json

scp 'user@testmac:farmhand/runs/<run>/*.png' .     # fetch the screenshots
```

Each call prints one JSON object (per-step result, where the click landed, screenshot path, console
output, page errors, failed requests, HTTP >= 400) and exits 1 if a step failed. A line per step goes
to stderr. A call starts in a few milliseconds, so one step per SSH command is practical.

A dev server that only listens on the *calling* machine's localhost: reverse-tunnel it.

```sh
ssh -R 3000:localhost:3000 user@testmac '~/farmhand/bin/farmhand run -' < steps.json   # url: http://localhost:3000
```

## Real time: `play`

`play` keeps one connection open and takes one JSON step (or list of steps) per line on stdin,
answering each with one line on stdout. Use it for anything that will not wait for you — a game, an
animation, a drag you steer as you go.

```sh
ssh user@testmac '~/farmhand/bin/farmhand play' <<'EOF'
{"hold": {"key": "ArrowUp", "ms": 900}}
[{"keydown": "ArrowRight"}, {"wait": 350}, {"keyup": "ArrowRight"}]
[{"click": "#screen"}, {"moveby": [60, 0]}, {"moveby": [60, 0]}]
[{"mousedown": "left"}, {"wait": 120}, {"mouseup": "left"}, {"shot": "now"}]
EOF
```

Held keys and buttons stay held between lines and between commands. `moveby` sends one pointer event
carrying the whole delta, which a page under pointer lock reads as `movementX`/`movementY`. `play`
takes no pictures unless asked (`shot`, or `--shots all`).

## Steps

```json
{ "url": "http://192.168.1.50:3000", "viewport": { "width": 1280, "height": 800 },
  "steps": [
    { "click": "#email" },
    { "type": "nick@example.com" },
    { "press": "Tab" },
    { "click": "text=Sign in", "label": "submit" },
    { "expect": { "selector": ".welcome", "text": "Hello" } },
    { "shot": "after-login" }
  ] }
```

| action | value |
| --- | --- |
| `goto` `reload` `back` | URL / `true` |
| `click` `dblclick` `rightclick` `hover` | target |
| `move` | target: glide the pointer there |
| `moveby` | `[dx, dy]`: one relative pointer event |
| `mousedown` `mouseup` | `"left"`, `"right"` or `"middle"`, at the pointer's position |
| `drag` | `{ "from": target, "to": target }` — pointer drags and HTML5 drag-and-drop |
| `type` | text, sent key by key to whatever has focus (`"delay"`: ms between keys) |
| `press` | a chord or a list of chords: `"Enter"`, `"ControlOrMeta+A"`, `"Shift+Tab"` |
| `keydown` `keyup` | a key or a list of keys, held until released |
| `hold` | `{ "key": name or list, "ms": duration }` |
| `scroll` | `dy`, `[dx, dy]` or `{ "dy": 300, "at": target }` (mouse wheel) |
| `wait` | ms, a selector, `{ "hidden": selector }`, `"load"` or `"networkidle"` |
| `expect` | `{ selector, text, exactText, value, visible, hidden, count, checked, focused, hovered, url, title, js }` — polls up to 5 s |
| `shot` | name (`"fullPage": true` for the whole page) |
| `snapshot` | selector (default `body`) → an outline of the page as text |
| `eval` | JS expression → its value (for reading state, not for acting) |
| `viewport` | `[width, height]` |

Target: a CSS selector, `text=Save` (`text="Save"` for an exact match), `xpath=//a`, `[x, y]` viewport
coordinates, or `{ "selector": "...", "at": [dx, dy] }` for an offset inside an element. A selector
that matches more than one visible element is an error. Elements inside iframes: use coordinates.

Keys: a character, a DOM key name (`Enter`, `ArrowLeft`, `F5`), a DOM code (`KeyW`, `ShiftRight`,
`ControlLeft`), or an alias (`Esc`, `Ctrl`, `Cmd`, `ControlOrMeta`). US layout.

Step extras: `label`, `timeout` (ms), `modifiers: ["Shift"]`, `force` (click the point even if
covered), `expectFail` (the step passes only if it fails), `settle` (ms before the screenshot).

Flags for `start` / `run` / `selftest`: `--headed`, `--viewport 1280x800`, `--shots all|fail|none`,
`--no-cursor` (drop the red pointer marker), `--chrome PATH`, `-s NAME` (several sessions side by side).

## What it does not do

- **Chrome only.** It speaks Chrome's protocol; Firefox and Safari/WebKit are not driven.
- **Inside the page only.** Input is delivered to the browser's own input pipeline, not through
  macOS, so it cannot operate native apps, the browser's toolbar, or system dialogs.
- **No video or trace recording.** Evidence is screenshots plus `report.json`.
- A session lives until `farmhand stop`. `farmhand list` shows what is running; `farmhand stop --all`
  clears everything, including browsers left behind by a command that was killed.
- Headed mode needs that user logged in at the Mac's screen; headless does not.

## Building

```sh
curl -fsSL https://machlang.org/install.sh | sh        # the Mach compiler, into ~/.local/bin
mach dep pull .                                        # the standard library, into dep/
mach build . -p release && cp out/darwin-x86_64/release/bin/farmhand bin/farmhand
mach test .                                            # unit tests
bin/farmhand selftest                                  # the real thing, against real Chrome
```

| file | what it is |
| --- | --- |
| `src/bin/main.mach` | the command line |
| `src/engine.mach` | steps → pointer and key events; hit-testing, polling, screenshots |
| `src/cdp.mach` | Chrome DevTools Protocol session: commands, replies, events |
| `src/ws.mach` | loopback HTTP and the WebSocket client |
| `src/session.mach` | launching Chrome, session state, reports |
| `src/keys.mach` | the keyboard: names, codes, macOS editing commands |
| `src/json.mach` `src/buf.mach` `src/b64.mach` | JSON reader, byte buffer, base64 |
| `src/page.js` | the part that must run in the page: finding and hit-testing elements. It never acts. |

`FARMHAND_TRACE=1` prints the protocol traffic on stderr. `FARMHAND_HOME` moves the folder that
holds `runs/` and `.sessions/` (default `~/farmhand`).

## License

MIT — see [LICENSE](LICENSE).
