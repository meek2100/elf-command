# 🎅 North Pole Command Center

A single-file, offline Christmas dashboard for the family. Everything lives in
[`index.html`](index.html) — no build step, no dependencies, no network requests.

## Features

- **Christmas countdown** — a live days/hours/minutes/seconds timer to December 25, with a celebration on the day itself
- **The Crew** — editable family names (kids, grown-ups, even the dogs), add or remove members, each with their own mood avatar
- **Naughty/Nice spirit meter** — per-kid spirit scores plus a household Nice-o-Meter that reacts to missions
- **Daily missions** — a checklist you can extend, with an automatic fresh start each day
- **Elf senders** — reports are signed by Snowball ⛄, Snowflake ❄️ or Flower 🌸
- **Report archive** — every report sent to Santa is saved, with the elf who sent it, and can be reopened later
- **Send Report to Santa** — sleigh fly-by, confetti, a stamp and a jingle-bell chime
- **Auto-save** — names, scores, missions, elf choice and history persist in `localStorage`
- **Offline first** — open it from disk or any static server; it never calls out
- **Accessible** — labelled controls, meter semantics, keyboard-friendly, reduced-motion aware

## Quick start

Open `index.html` in any modern browser. That's it.

Or serve the folder:

```sh
python3 -m http.server 8080
# then visit http://localhost:8080
```

## Personalizing

- Rename kids, add missions and pick an elf directly in the dashboard.
- The default crew (one kid, Dad, Mom, Mongo and Sophie), missions and elves live in
  `defaultState()` and `ELVES` in the inline script of `index.html`.
- Saved data uses the `north-pole-command-center:v1` key. The **Reset** button
  wipes it; the **New day** button only unchecks missions.

## Project layout

```
index.html                     the whole app (markup + styles + script)
.github/workflows/ci.yml       HTML validation + offline-resource check
.github/workflows/pages.yml    deploy to GitHub Pages on main
.github/dependabot.yml        weekly GitHub Actions updates
.pre-commit-config.yaml       whitespace / YAML / conflict checks
.editorconfig                 shared editor settings
AGENTS.md                     notes for coding agents
```

## Development

No install is required. To run the same checks as CI:

```sh
# must not reference any external resource
grep -nE '(src|href)="https?://' index.html

# HTML validation
npx --yes html-validate@9 index.html
```

Optionally install the git hooks:

```sh
pre-commit install
```

## Deployment

Pushing to `main` deploys the dashboard with GitHub Pages
(`.github/workflows/pages.yml`). Enable **Pages → Source: GitHub Actions** once in the
repository settings.

## License

[MIT](LICENSE)
