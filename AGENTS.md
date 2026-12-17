# AGENTS.md

## Project

North Pole Reporting Center - a single-file, offline Christmas dashboard for one child,
Mongo and Sophie. The child sees the Nice and Naughty lists, member pages, wishes and the
archive; grown-ups open the brass drawer for backup, restore and household settings.

## Rules

- Everything ships in `index.html`: inline CSS, inline SVG, one JS IIFE. No build step, no
  runtime dependencies, no external fonts, images, CDNs or `fetch` calls.
- Persist user data only through `localStorage` under `north-pole-command-center:v1`. Every
  payload keeps `schemaVersion` and `app: "north-pole-reporting-center"`.
- Never orphan or delete saved data. Legacy v1 payloads migrate in place, with the original
  string kept verbatim under `legacy.raw` until a grown-up explicitly starts over.
- Writes are one atomic `setItem` of the full serialized state inside try/catch, with the
  visible "mailbag is full" recovery UI - never a silent failure.
- The child UI has no reset, new-day or export controls. Destructive actions live in the
  grown-ups drawer behind the 4-digit PIN and require confirmation.
- Keep the design tokens in `:root` (light) plus the dark overrides; no one-off colors in
  component rules. Text never drops below 14 px.
- Run `npm test` (jsdom acceptance suite) and `npm run validate` (html-validate) before
  committing. CI runs the same checks.
- Local scratch work (scripts, logs, drafts) goes in `.agents/`, which is git-ignored.
