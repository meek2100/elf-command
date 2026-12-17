# AGENTS.md

## Project

Single-file offline dashboard. Everything ships in `index.html` — no build step,
no dependencies, no external requests.

## Rules

- Keep `index.html` self-contained: no CDN links, web fonts, remote images or `fetch` calls.
- Persist user data only through `localStorage` (key `north-pole-command-center:v1`).
- Test changes by opening `index.html`; CI validates the HTML and rejects external resources.
- Local scratch work (scripts, logs, drafts) goes in `.agents/`, which is git-ignored.
