# North Pole Reporting Center

A single-file, offline Christmas ledger for the household: one child, Mongo and Sophie.
Open [`index.html`](index.html) in any modern browser - there is no build step, no server
and no network request.

## What is inside

- **The Lists** - Nice and Naughty lists with a card per member: avatar, status chip,
  rating meter, a one-line reason and the last postmark. A waiting strip names anyone who
  has not filed a report yet.
- **Member pages** - rating, status, Christmas wishes (the child adds and edits while a
  wish is *wished*; only Santa Security stamps it *received*) and that member's report history.
- **The Archive** - every filed letter, including letters bound in from the old Command
  Center ledger.
- **The Santa Security Drawer** - behind a 4-digit PIN: member create/edit with an explicit
  Kid or Pet type, wish stamping, JSON backup export/import, theme, sound (off by default -
  when on, Secret Elf Mode) and a double-confirmed "Start over" that saves a backup first.
- **The letter room** - the four-step composer is a polite placeholder in this wave; the
  full flow arrives with W2.

## Data & privacy

Everything stays in this browser under `north-pole-command-center:v1`, with a
`schemaVersion` and app id. Old v1 payloads are migrated with a verbatim backup kept inside
the new payload - nothing is thrown away. The PIN is a privacy curtain, not encryption.
Export a backup from the Santa Security drawer before clearing browser data.

## Tests

```sh
npm install
npm test        # jsdom acceptance suite (A1, A2, A3, A6, A7, A8, A13, A14)
npm run validate # html-validate on index.html
```

The suite lives in `tests/dashboard.test.js` and needs nothing but jsdom.

## Layout

```
index.html              the whole app (markup + tokens + script)
tests/dashboard.test.js jsdom acceptance tests
package.json            test / validate scripts and devDependencies
AGENTS.md               working rules for coding agents
NOTES.md                build notes and known gaps
```

## License

[MIT](LICENSE)
