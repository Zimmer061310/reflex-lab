# Reflex Lab — Reaction Time Tester

A polished, self-contained visual reaction time test that runs entirely in your browser. Five rounds per session, millisecond timing, instant feedback, a progress chart, and a private session log — with no build step, no dependencies, no accounts, and no network requests.

**Live demo:** [zimmer061310.github.io/reflex-lab](https://zimmer061310.github.io/reflex-lab/)

![Reflex Lab — reaction time tester](assets/preview.png)

*Preview with sample history stored locally.*

## Run it

- **Windows:** double-click `start.bat` (or open `index.html` in any modern browser).
- **Any OS:** open `index.html` directly — everything, including the fonts, is bundled locally.
- **Optional local server:**

  ```bash
  python serve.py
  # → http://127.0.0.1:8765/  (opens your browser; Ctrl+C to stop)
  # python serve.py --port 9000 --no-open
  ```

No install is required. The app works offline, straight from `file://`.

## How to use

1. Click **Start test** (or press `Space`).
2. Wait while the arena is orange — it says *Wait for green*.
3. The instant it flips lime and shows **GO!**, click, tap, or press `Space` as fast as you can.
4. Clicking early is a **false start**: the round restarts and a foul is added, but nothing counts against your times.
5. Each round shows your time, rating, and how it compares to the 273 ms human average. After five valid rounds a summary appears with your average, best round, consistency, and fouls. The finished session is saved automatically.

| Input | Action |
| --- | --- |
| Click / tap the arena | Start, react, retry, or continue |
| `Space` | Same — when focus is not on a button |
| `Enter` / `Space` on a focused button | Normal button activation (the summary focuses **New session** for you) |
| Sound toggle (top right) | Plays a short tone at **GO**; remembered between visits |

On touch screens, swiping across the arena on the start, false-start, or result screens scrolls the page normally; a quick tap still activates it. While a round is live, any contact counts immediately.

## What gets measured

- **Delay:** a random 1.5–4.0 seconds between starting a round and the green cue, using `crypto.getRandomValues` when available.
- **Cue:** the stage switches from orange to lime and the **GO!** screen appears in the same frame with zero motion — no colour transition, fade, pop, or blinking chrome — so nothing overlaps the interval you are being timed on. The word **GO!** provides a second, colour-independent cue.
- **Clock:** starts in the animation frame where the lime panel is painted and stops on the next `pointerdown` or `keydown` using `performance.now()`. Early presses before that frame are treated as false starts, not reactions.
- **Ratings:**

  | Rating | Time |
  | --- | --- |
  | Lightning | under 180 ms |
  | Quick | 180–219 ms |
  | Sharp | 220–269 ms |
  | Average | 270–329 ms |
  | Warming up | 330–419 ms |
  | Slow burn | 420 ms and above |

- **Comparison figure:** 273 ms is a commonly cited average for simple visual reaction time (as popularised by Human Benchmark). Comparisons are against that fixed figure — they are not a population percentile.
- **Session stats:** average (rounded to the nearest ms), best round, and consistency (sample standard deviation, shown as `± ms`; lower is steadier).
- **All-time stats:** fastest single round, average across every saved round, and the number of saved sessions and rounds.

## Progress and history

Finished sessions are stored in this browser only, under the key `reflex-lab:v1`. Only complete five-round sessions are saved; reloading part-way through a session discards that partial session.

- The chart shows the session averages of your latest 12 sessions against the dashed 273 ms benchmark. Hover a point for its date and value. Labels scale for small screens.
- The log shows your latest 5 sessions with their round times (fastest highlighted), false starts, and change in average versus the previous session (`−` is faster, `+` is slower, shown in green/red plus the sign).
- Up to 60 sessions are kept; older ones roll off.
- **Clear history** asks for confirmation first. If a round is live when the dialog opens, that round is paused and restarted once the dialog closes, so a modal can never create a bogus time.
- If the tab is hidden mid-round, timers are cancelled and the round restarts when you return.

> **Storage note:** browsers keep `file://` and `http://localhost` data separate. Pick one way of opening the app if you want your history to stay in one place. If storage is blocked by privacy settings, the test still works, and the log footer tells you that sessions cannot be saved.

## Project layout

```
reaction-time-tester/
├── index.html                 Markup for the arena, stats cards, chart, log, and dialog
├── styles.css                 Design system, states, responsive rules, reduced-motion support
├── app.js                     State machine, timing, storage, chart renderer, events
├── assets/fonts/
│   ├── fonts.css              Fonts embedded as data URIs so file:// works offline
│   ├── *.woff2                Original font files
│   └── LICENSES.txt           SIL Open Font License notices
├── serve.py                   Optional no-dependency localhost server
├── start.bat                  Windows one-click launcher
└── README.md
```

## Accessibility and polish

- Full keyboard path using `Space` plus real buttons, visible focus rings, skip link, and `aria-live` announcements for round cues and results.
- Status is never communicated by colour alone: each phase has a distinct heading/prompt and the progress pips fill in as rounds complete.
- The waiting screen has nothing pulsing, blinking, or flashing — no pulsing circle, blinking progress pip, or blinking status dot — so nothing pulls your attention away while you hold focus for the green cue.
- `prefers-reduced-motion` removes remaining panel entrance animations and transitions.
- On short screens the arena is automatically brought into view when a round starts or ends so the cue and **Next round** button are not missed.
- No external requests, fonts, analytics, or trackers. Fonts are embedded so the page looks identical offline.

## Browser support

Built for current Chrome, Edge, Firefox, and Safari. It relies on standard modern APIs (`<dialog>`, Pointer Events, Web Audio API, `localStorage`, `requestAnimationFrame`); if `<dialog>` is unavailable, clearing history falls back to a native confirm prompt.

## Credits

Typography by [Space Grotesk](https://github.com/floriankarsten/space-grotesk), [Instrument Serif](https://github.com/Instrument/instrument-serif), and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), all under the SIL Open Font License 1.1 (see `assets/fonts/LICENSES.txt`).
