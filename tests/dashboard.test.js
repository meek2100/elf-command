'use strict';

/*
 * North Pole Reporting Center - W1 jsdom suite.
 * Covers the W1 acceptance ledger: A1, A2, A3, A6, A7, A8, A13, A14.
 * Run with: NODE_PATH=<workspace>/.agents/node_modules node --test tests/
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const KEY = 'north-pole-command-center:v1';
const SEED_VERSION = 1;
const YEAR = new Date().getFullYear();
const MONTH_DAY = (day) => YEAR + '-12-' + String(day).padStart(2, '0');

/* The pre-v4 baseline: a valid ledger that has already had its one backfill,
   with an empty desk. Tests that are not about seeding start from this. */
function bareLedger() {
  const member = (id, name, kind, motif) => ({
    id, name, kind, species: kind === 'pet' ? 'dog' : null, avatarMotif: motif,
    memberSince: '2024-12-01T00:00:00.000Z', score: 50, openKnot: null, archivedAt: null, archivedBy: null
  });
  return {
    schemaVersion: 3,
    app: 'north-pole-reporting-center',
    settings: { theme: 'system', sound: false, grownUpPin: null, seedsApplied: true, seedVersion: SEED_VERSION },
    members: [
      member('mem_kid', 'You', 'kid', 'star'),
      member('mem_mongo', 'Mongo', 'pet', 'paw'),
      member('mem_sophie', 'Sophie', 'pet', 'bone')
    ],
    wishes: [], reports: [], events: [], draft: null, reportSeq: 0, legacy: null
  };
}

const openWindows = [];
afterEach(() => {
  while (openWindows.length) {
    const win = openWindows.pop();
    try { win.close(); } catch (err) { /* already closed */ }
  }
});

function boot(options = {}) {
  const jsdomErrors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => jsdomErrors.push(err.message));
  virtualConsole.on('error', (...args) => jsdomErrors.push(args.join(' ')));

  const dom = new JSDOM(HTML, {
    url: 'https://north-pole.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      if (options.seed !== undefined) {
        window.localStorage.setItem(KEY, typeof options.seed === 'string' ? options.seed : JSON.stringify(options.seed));
      }
      if (options.beforeParse) options.beforeParse(window);
    }
  });
  openWindows.push(dom.window);
  return { dom, window: dom.window, document: dom.window.document, jsdomErrors };
}

/* Freeze the page clock for one boot: the app's Date sees `when`, while the
   test process keeps the real one for its own assertions. */
function freezeDate(win, y, m, d) {
  const RealDate = win.Date;
  const fixed = new RealDate(y, m, d, 12, 0, 0).getTime();
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  }
  win.Date = FixedDate;
}

function go(window, path) {
  window.location.hash = '#' + path;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
}

function submit(window, form) {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
}

function stored(window) {
  return JSON.parse(window.localStorage.getItem(KEY));
}

function text(el) {
  return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

function pinFormSubmit(window, document, selector, pin) {
  const form = document.querySelector(selector);
  assert.ok(form, 'expected form ' + selector);
  form.elements.pin.value = pin;
  if (form.elements.pinConfirm) form.elements.pinConfirm.value = pin;
  submit(window, form);
}

function unlockDrawer(window, document, pin) {
  go(window, '/grownups');
  const setForm = document.querySelector('form[data-form="pin-set"]');
  if (setForm) pinFormSubmit(window, document, 'form[data-form="pin-set"]', pin || '1234');
  else pinFormSubmit(window, document, 'form[data-form="pin-enter"]', pin || '1234');
  assert.ok(document.querySelector('[data-view="grownups"]'), 'the drawer is open');
}

function chooseSubject(window, document, memberId) {
  const radio = document.querySelector('input[name="subject"][value="' + memberId + '"]');
  assert.ok(radio, 'subject radio for ' + memberId);
  radio.checked = true;
  radio.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function subjectIdByName(document, name) {
  const card = [...document.querySelectorAll('.subject-card')].find((c) => text(c.querySelector('.subject-name')) === name);
  return card ? card.querySelector('input[name="subject"]').value : null;
}

function memberIdFromBoard(document, name) {
  const card = [...document.querySelectorAll('.member-card')].find((c) => text(c.querySelector('.member-name')) === name);
  return card ? decodeURIComponent(card.getAttribute('href').split('/').pop()) : null;
}

function fileReport(window, document, options) {
  const opts = options || {};
  go(window, '/compose');
  const memberId = opts.memberId || document.querySelector('input[name="subject"]').value;
  chooseSubject(window, document, memberId);
  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  assert.ok(document.querySelector('form[data-form="compose-deeds"]'), 'on the deeds step');
  (opts.deedIds || []).forEach((id) => {
    const box = document.querySelector('input[name="deed"][value="' + id + '"]');
    assert.ok(box, 'deed ' + id);
    box.checked = true;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  if (opts.knot) {
    const details = document.querySelector('.knot-box');
    details.open = true;
    details.dispatchEvent(new window.Event('toggle', { bubbles: true }));
    const note = document.querySelector('#knotNote');
    note.value = opts.knot.note;
    note.dispatchEvent(new window.Event('input', { bubbles: true }));
    const repair = document.querySelector('#knotRepair');
    repair.value = opts.knot.repair;
    repair.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  submit(window, document.querySelector('form[data-form="compose-deeds"]'));
  const noteForm = document.querySelector('form[data-form="compose-note"]');
  assert.ok(noteForm, 'on the note step');
  if (opts.comment) {
    const field = document.querySelector('#composeComment');
    field.value = opts.comment;
    field.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  submit(window, noteForm);
  assert.ok(document.querySelector('form[data-form="compose-seal"]'), 'on the preview step');
}

function useReducedMotion(window) {
  window.matchMedia = () => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; }
  });
}

function sealAndWait(window, document) {
  useReducedMotion(window);
  submit(window, document.querySelector('form[data-form="compose-seal"]'));
  return new Promise((resolve) => setTimeout(resolve, 220));
}

function audioStub(win) {
  const stats = { contexts: 0, oscillators: 0 };
  class FakeGain {
    constructor() { this.gain = { setValueAtTime() {}, exponentialRampToValueAtTime() {} }; }
    connect(node) { return node; }
  }
  class FakeOsc {
    constructor() { stats.oscillators += 1; this.frequency = { value: 0 }; this.type = 'sine'; }
    connect(node) { return node; }
    start() {}
    stop() {}
  }
  class FakeCtx {
    constructor() { stats.contexts += 1; this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createOscillator() { return new FakeOsc(); }
    createGain() { return new FakeGain(); }
    resume() {}
  }
  win.AudioContext = FakeCtx;
  win.webkitAudioContext = FakeCtx;
  return stats;
}

/* ---------------------------------------------------------------- fixtures */

function v2Fixture() {
  return {
    schemaVersion: 1,
    app: 'north-pole-reporting-center',
    /* A ledger from after the v4 backfill: tests about other features keep the
       pre-v4 counts. The backfill itself is tested with `v2Backup()`. */
    settings: { theme: 'light', sound: false, grownUpPin: '1234', seedVersion: SEED_VERSION },
    members: [
      { id: 'mem_child', name: 'Robin', kind: 'kid', score: 72, openKnot: null, memberSince: '2024-12-01T00:00:00.000Z' },
      { id: 'mem_mongo', name: 'Mongo', kind: 'pet', species: 'dog', score: 66, openKnot: null, memberSince: '2024-12-01T00:00:00.000Z' },
      { id: 'mem_sophie', name: 'Sophie', kind: 'pet', species: 'dog', score: 58, openKnot: { note: 'Ate the mail', repair: 'Leave letters on the desk' }, memberSince: '2024-12-01T00:00:00.000Z' }
    ],
    wishes: [
      { id: 'wish_1', memberId: 'mem_mongo', text: 'A bone that is also a snack', sticker: '🦴', status: 'wished', createdAt: '2026-12-03T08:12:00.000Z', receivedAt: null }
    ],
    reports: [
      {
        id: 'rep_1', number: 'NPC-2026-0041', memberId: 'mem_mongo', createdAt: '2026-12-16T19:04:00.000Z',
        tasks: [{ id: 't1', label: 'Did not eat the mail', marks: 5 }], knot: null,
        comment: 'A very good dog.', elfId: 'snowflake', scoreDelta: 5, status: 'filed'
      }
    ],
    draft: null,
    reportSeq: 41,
    legacy: null
  };
}

function secondFixture() {
  const fixture = v2Fixture();
  fixture.settings = { theme: 'dark', sound: true, grownUpPin: '4321', seedVersion: SEED_VERSION };
  fixture.members = [
    { id: 'mem_robin', name: 'Robin II', kind: 'kid', score: 80, openKnot: null, memberSince: '2025-01-02T00:00:00.000Z' },
    { id: 'mem_sophie', name: 'Sophie', kind: 'pet', species: 'dog', score: 55, openKnot: null, memberSince: '2025-01-02T00:00:00.000Z' }
  ];
  fixture.wishes = [
    { id: 'wish_a', memberId: 'mem_robin', text: 'A telescope', sticker: '⭐', status: 'wished', createdAt: '2026-12-10T10:00:00.000Z', receivedAt: null },
    { id: 'wish_b', memberId: 'mem_sophie', text: 'A quiet mail slot', sticker: '🐾', status: 'received', createdAt: '2026-12-01T10:00:00.000Z', receivedAt: '2026-12-05T10:00:00.000Z', stampedBy: 'grown-up' }
  ];
  fixture.reports = [
    {
      id: 'rep_a', number: 'NPC-2026-0050', memberId: 'mem_robin', createdAt: '2026-12-15T12:00:00.000Z',
      tasks: [{ id: 't1', label: 'Helped someone without being asked', marks: 5 }], knot: null,
      comment: 'Quietly kind.', elfId: 'snowball', scoreDelta: 5, status: 'filed'
    },
    {
      id: 'rep_b', number: 'NPC-2026-0051', memberId: 'mem_sophie', createdAt: '2026-12-16T12:00:00.000Z',
      tasks: [{ id: 't2', label: 'Apologized with a tail wag', marks: 5 }], knot: null,
      comment: 'All is forgiven.', elfId: 'flower', scoreDelta: 5, status: 'filed'
    }
  ];
  fixture.reportSeq = 51;
  return fixture;
}

/* A genuinely pre-v4 backup: no seedVersion, one November letter, seq 41. */
function v2Backup() {
  const fixture = v2Fixture();
  delete fixture.settings.seedVersion;
  fixture.reports = [Object.assign({}, fixture.reports[0], { createdAt: '2026-11-20T12:00:00.000Z' })];
  fixture.reportSeq = 41;
  return fixture;
}

function legacyFixture() {
  return {
    kids: [
      { id: 'k1', name: 'Kid 1', spirit: 60 },
      { id: 'k2', name: 'Mongo', spirit: 70 },
      { id: 'k3', name: 'Sophie', spirit: 40 },
      { id: 'k4', name: 'Dad', spirit: 55 }
    ],
    missions: [
      { id: 'm1', text: 'Make your bed', done: true },
      { id: 'm2', text: 'Read for 20 minutes', done: false }
    ],
    elf: 'Snowball',
    reports: [
      {
        id: 'r1', at: Date.UTC(2026, 11, 16, 19, 4), elf: 'Snowflake',
        overall: 80, avg: 60, done: 2, missionsTotal: 5,
        kids: [{ name: 'Mongo', spirit: 70 }, { name: 'Kid 1', spirit: 60 }],
        missions: ['Make your bed', 'Read for 20 minutes'],
        verdict: 'Nice List bound'
      }
    ],
    sound: true,
    lastReport: Date.UTC(2026, 11, 16, 19, 4),
    dateKey: '2026-12-16'
  };
}

/* ------------------------------------------------------------------- tests */

test('A1: the board shows exactly the kid, Mongo and Sophie with rating and status', () => {
  const { window, document, jsdomErrors } = boot({ seed: bareLedger() });
  const cards = [...document.querySelectorAll('.member-card')];
  assert.equal(cards.length, 3, 'exactly three member cards');
  const names = cards.map((card) => text(card.querySelector('.member-name'))).sort();
  assert.deepEqual(names, ['Mongo', 'Sophie', 'You']);
  for (const card of cards) {
    const meter = card.querySelector('[role="meter"]');
    assert.ok(meter, 'every card has a rating meter');
    const value = Number(meter.getAttribute('aria-valuenow'));
    assert.ok(Number.isInteger(value) && value >= 0 && value <= 100, 'meter has a 0-100 value');
    assert.match(text(card.querySelector('.chip')), /^Nice$|^Untangling$/);
    assert.ok(card.querySelector('.member-reason'), 'one-line reason');
    assert.ok(card.querySelector('.postmark-line'), 'last postmark line');
  }
  assert.deepEqual(cards.map((card) => text(card.querySelector('.chip'))), ['Nice', 'Nice', 'Nice'], 'everyone starts on the Nice List');
  assert.ok(document.querySelector('.waiting-strip'), 'the waiting strip names members without a report');
  assert.match(text(document.querySelector('#sleeps')), /sleeps? until Christmas|Merry Christmas/);
  assert.match(text(document.querySelector('#dateline')), /North Pole Time/);
  assert.deepEqual(jsdomErrors, [], 'no runtime errors on boot');
  assert.equal(text(document.querySelector('main h1')), 'The Lists');
  assert.equal(document.activeElement, document.querySelector('main h1'), 'route focus lands on h1');
  assert.match(document.title, /North Pole Reporting Center/);
  window.close();
});

test('A2: no reset, new-day or export control in the child UI', () => {
  const { window, document } = boot();
  const childViews = ['/', '/member/' + document.querySelector('.member-card').getAttribute('href').split('/').pop(), '/compose', '/archive'];
  for (const route of childViews) {
    go(window, route);
    const main = document.querySelector('main');
    assert.equal(main.querySelector('[data-action="reset"], [data-action="new-day"], [data-action="export-backup"], [data-action="start-over"]'), null, 'no destructive/backup control on ' + route);
    assert.doesNotMatch(text(main), /new day|\breset\b|export/i, 'no reset/new-day/export copy on ' + route);
  }
  go(window, '/grownups');
  assert.ok(document.querySelector('[data-form="pin-set"]'), 'the grown-ups gate is the only way in');
  window.close();
});

test('A3: the child member page is read-only; the drawer manages wishes and stamps received', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/member/mem_mongo');

  const history = [...document.querySelectorAll('.report-row')].map(text);
  assert.equal(history.length, 1);
  assert.match(history[0], /NPC-2026-0041/);

  const childPage = document.querySelector('main');
  assert.equal(childPage.querySelector('[data-action="add-wish"], [data-action="edit-wish"], [data-action="remove-wish"], [data-action="stamp-wish"]'), null, 'no wish editing for the child');
  assert.match(text(childPage), /The elves keep this list/);
  assert.equal(childPage.querySelector('a[href*="grownups"]'), null, 'no route to the PIN');
  assert.doesNotMatch(text(childPage), /\bPIN\b/);

  unlockDrawer(window, document, '1234');
  document.querySelector('[data-action="add-wish"]').click();
  document.querySelector('#wishMember').value = 'mem_mongo';
  document.querySelector('#wishText').value = 'A ball that squeaks';
  submit(window, document.querySelector('form[data-form="wish"]'));

  let saved = stored(window);
  const added = saved.wishes.find((w) => w.text === 'A ball that squeaks');
  assert.ok(added, 'wish persisted from the drawer');

  document.querySelector('[data-action="edit-wish"][data-id="' + added.id + '"]').click();
  assert.equal(document.querySelector('#wishText').value, 'A ball that squeaks');
  document.querySelector('#wishText').value = 'A ball that squeaks twice';
  submit(window, document.querySelector('form[data-form="wish"]'));
  saved = stored(window);
  assert.ok(saved.wishes.find((w) => w.id === added.id && w.text === 'A ball that squeaks twice'), 'wish edit persisted');

  document.querySelector('[data-action="stamp-wish-growup"][data-id="' + added.id + '"]').click();
  const stamped = stored(window).wishes.find((w) => w.id === added.id);
  assert.equal(stamped.status, 'received');
  assert.equal(stamped.stampedBy, 'grown-up');

  go(window, '/member/mem_mongo');
  const received = document.querySelector('.wish-item.is-received[data-wish-id="' + added.id + '"]');
  assert.ok(received, 'received wish rendered in its own group');
  assert.match(text(received), /Stamped by Santa Security/);
  assert.equal(received.querySelector('[data-action="edit-wish"]'), null, 'received wishes are read-only');
  window.close();
});

test('A6: JSON export/import round-trips and invalid files lose nothing', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');

  document.querySelector('[data-action="export-backup"]').click();
  const exported = document.querySelector('#exportText');
  assert.ok(exported, 'fallback export text is shown when downloads are unavailable');
  const exportedText = exported.value;
  const parsedExport = JSON.parse(exportedText);
  assert.equal(parsedExport.app, 'north-pole-reporting-center');
  assert.equal(parsedExport.members.length, 3);
  assert.equal(parsedExport.wishes.length, 1);
  assert.equal(parsedExport.reports.length, 1);
  assert.equal(parsedExport.settings.grownUpPin, '1234');
  document.querySelector('[data-action="close-modal"]').click();

  const next = secondFixture();
  document.querySelector('#importText').value = JSON.stringify(next);
  document.querySelector('[data-action="check-import"]').click();
  assert.match(text(document.querySelector('#importStatus')), /This backup looks good/);
  document.querySelector('[data-action="confirm-import"]').click();
  let saved = stored(window);
  assert.equal(saved.members[0].name, 'Robin II');
  assert.equal(saved.settings.theme, 'dark');
  assert.equal(saved.settings.grownUpPin, '4321');
  assert.equal(saved.wishes.length, 2);
  assert.equal(saved.reports.length, 2);

  const beforeBadImport = window.localStorage.getItem(KEY);
  document.querySelector('#importText').value = '{ this is not json';
  document.querySelector('[data-action="check-import"]').click();
  assert.match(text(document.querySelector('#importStatus')), /not valid JSON/);
  assert.equal(window.localStorage.getItem(KEY), beforeBadImport, 'invalid import does not touch the ledger');

  window.localStorage.removeItem(KEY);
  document.querySelector('#importText').value = exportedText;
  document.querySelector('[data-action="check-import"]').click();
  document.querySelector('[data-action="confirm-import"]').click();
  saved = stored(window);
  assert.equal(saved.members.length, 3, 'empty storage is restored from the backup');
  assert.equal(saved.settings.grownUpPin, '1234');
  window.close();
});

test('A7: legacy v1 payload migrates with a verbatim backup and no data loss', () => {
  const legacyRaw = JSON.stringify(legacyFixture());
  const { window, document } = boot({ seed: legacyRaw });

  const saved = stored(window);
  assert.equal(saved.schemaVersion, 3);
  assert.equal(saved.app, 'north-pole-reporting-center');
  assert.ok(saved.legacy, 'legacy backup exists');
  assert.equal(saved.legacy.raw, legacyRaw, 'verbatim backup string');
  assert.match(saved.legacy.raw, /Make your bed/);
  assert.match(saved.legacy.raw, /"id":"r1"/);

  assert.equal(saved.members.length, 4, 'every crew member is kept');
  const mongo = saved.members.find((m) => m.name === 'Mongo');
  const sophie = saved.members.find((m) => m.name === 'Sophie');
  const kid = saved.members.find((m) => m.name === 'Kid 1');
  const dad = saved.members.find((m) => m.name === 'Dad');
  assert.equal(mongo.kind, 'pet');
  assert.equal(sophie.kind, 'pet');
  assert.equal(kid.kind, 'kid');
  assert.ok(dad, 'the old crew is not silently thrown away');
  assert.ok(Number.isInteger(mongo.score) && mongo.score >= 0 && mongo.score <= 100, 'the migrated member keeps a valid rating');

  assert.equal(saved.reports.length, 49, 'the old report is kept and one backfilled letter joins it for each day and member');
  const legacyReport = saved.reports.find((r) => r.legacy);
  assert.ok(legacyReport, 'old report becomes a legacy letter');
  assert.match(legacyReport.number, /^NPC-\d{4}-L01$/);
  assert.equal(legacyReport.legacyLetter.crew[0].name, 'Mongo');
  assert.equal(saved.reports.filter((r) => r.id.startsWith('rep_seed_')).length, 48, 'the backfill is seeded once');

  assert.match(text(document.querySelector('main')), /The old ledger was bound into this one/);

  go(window, '/archive');
  const row = [...document.querySelectorAll('.report-row')].find((r) => /Old letter/.test(text(r)));
  assert.ok(row, 'the legacy letter is on the shelf');
  row.click();
  assert.match(text(document.querySelector('.letter-sheet')), /Bound in from the old Command Center ledger/);
  assert.match(text(document.querySelector('.legacy-details')), /Mongo/);
  assert.match(text(document.querySelector('.legacy-details')), /70%/);
  assert.match(text(document.querySelector('.legacy-details')), /From the old page/);
  window.close();
});

test('A8: a storage write failure shows the visible mailbag recovery UI', () => {
  const control = {};
  const { window, document } = boot({
    beforeParse(win) {
      const proto = win.Storage.prototype;
      const original = proto.setItem;
      proto.setItem = function () { throw new win.DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
      control.restore = () => { proto.setItem = original; };
    }
  });

  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  document.querySelector('[data-action="add-wish"]').click();
  document.querySelector('#wishText').value = 'A wish that must not vanish';
  submit(window, document.querySelector('form[data-form="wish"]'));

  const banner = document.querySelector('#saveError');
  assert.equal(banner.hidden, false, 'save failure is visible');
  assert.match(text(banner), /mailbag is full/i);
  assert.equal(window.localStorage.getItem(KEY), null, 'nothing was written');

  control.restore();
  document.querySelector('[data-action="retry-save"]').click();
  assert.equal(document.querySelector('#saveError').hidden, true, 'banner clears after a successful retry');
  const saved = stored(window);
  assert.ok(saved.wishes.find((w) => w.text === 'A wish that must not vanish'), 'the in-memory change is saved on retry');
  window.close();
});

test('A13: the grown-ups drawer requires the 4-digit PIN, stays locked on misses and recovers', () => {
  const { window, document } = boot();
  go(window, '/grownups');

  assert.ok(document.querySelector('form[data-form="pin-set"]'), 'first entry sets the PIN');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  assert.ok(document.querySelector('[data-view="grownups"]'), 'drawer opens after setting the PIN');

  go(window, '/');
  go(window, '/grownups');
  assert.ok(document.querySelector('form[data-form="pin-enter"]'), 'leaving the drawer relocks it');

  for (let attempt = 0; attempt < 3; attempt += 1) {
    pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '0000');
    assert.equal(document.querySelector('[data-view="grownups"]'), null, 'wrong PIN stays locked');
  }
  assert.ok(document.querySelector('[data-action="forgot-pin"]'), '"Forgot it?" appears after three misses');

  document.querySelector('[data-action="forgot-pin"]').click();
  const phraseForm = document.querySelector('form[data-form="pin-forgot"]');
  phraseForm.elements.forgotPhrase.value = 'ELF';
  submit(window, phraseForm);
  assert.equal(document.querySelector('#pinError').hidden, false, 'wrong phrase shows an error');

  const phraseAgain = document.querySelector('form[data-form="pin-forgot"]');
  phraseAgain.elements.forgotPhrase.value = 'NORTH POLE';
  submit(window, phraseAgain);
  assert.ok(document.querySelector('form[data-form="pin-set"]'), 'new PIN form after the phrase');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '5678');
  assert.ok(document.querySelector('[data-view="grownups"]'));

  go(window, '/');
  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '5678');
  assert.ok(document.querySelector('[data-view="grownups"]'), 'the new PIN opens the drawer');
  window.close();
});

test('A14: grown-ups create a Kid or Pet member; the child UI exposes no add/edit', () => {
  const { window, document } = boot();
  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');

  document.querySelector('[data-action="add-member"]').click();
  const addForm = document.querySelector('form[data-form="member"]');
  addForm.elements.memberName.value = 'Biscuit';
  addForm.querySelector('input[name="memberKind"][value="pet"]').checked = true;
  submit(window, addForm);

  let row = [...document.querySelectorAll('.drawer-member')].find((el) => text(el).includes('Biscuit'));
  assert.ok(row, 'new member listed in the drawer');
  assert.match(text(row), /Pet/);
  const biscuitId = row.dataset.memberId;

  row.querySelector('[data-action="edit-member"]').click();
  const editForm = document.querySelector('form[data-form="member"]');
  assert.equal(editForm.elements.memberName.value, 'Biscuit');
  editForm.elements.memberName.value = 'Biscuit II';
  editForm.querySelector('input[name="memberKind"][value="kid"]').checked = true;
  submit(window, editForm);

  row = document.querySelector('.drawer-member[data-member-id="' + biscuitId + '"]');
  assert.match(text(row), /Biscuit II/);
  assert.match(text(row), /Kid/);

  go(window, '/');
  assert.ok([...document.querySelectorAll('.member-name')].some((el) => text(el) === 'Biscuit II'), 'member is on the board');
  assert.equal(document.querySelector('main [data-action="add-member"], main [data-action="edit-member"]'), null, 'board has no add/edit');
  assert.doesNotMatch(text(document.querySelector('main')), /add a member|edit member/i);

  go(window, '/member/' + biscuitId);
  assert.equal(document.querySelector('main [data-action="add-member"], main [data-action="edit-member"]'), null, 'member page has no add/edit');
  window.close();
});

/* ------------------------------------------------- v3 W1: archive, events, import */

test('v3: retiring a member keeps reports and wishes, filters the archive and brings back', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  unlockDrawer(window, document, '1234');

  document.querySelector('.drawer-member[data-member-id="mem_mongo"] [data-action="retire-member"]').click();
  const dialog = document.querySelector('.modal');
  assert.match(text(dialog), /Retire Mongo's page\?/);
  assert.match(text(dialog), /1 filed report/);
  assert.match(text(dialog), /1 wish/);
  assert.match(text(dialog), /What stays/);
  dialog.querySelector('[data-action="retire-member-confirm"]').click();

  let saved = stored(window);
  const mongo = saved.members.find((m) => m.id === 'mem_mongo');
  assert.ok(mongo.archivedAt, 'the member is archived, not deleted');
  assert.equal(mongo.archivedBy, 'grown-up');
  assert.equal(saved.reports.filter((r) => r.memberId === 'mem_mongo').length, 1, 'reports are kept');
  assert.equal(saved.wishes.filter((w) => w.memberId === 'mem_mongo').length, 1, 'wishes are kept');

  go(window, '/');
  assert.ok(![...document.querySelectorAll('.member-name')].some((el) => text(el) === 'Mongo'), 'retired member leaves the board');

  go(window, '/archive');
  const chip = [...document.querySelectorAll('.filter-chip')].find((c) => /Mongo \(retired\)/.test(text(c)));
  assert.ok(chip, 'the archive still filters by the retired member');
  chip.click();
  assert.match(text(document.querySelector('.archive-count')), /Mongo \(retired\)/);
  assert.equal(document.querySelectorAll('.report-row').length, 1, 'the filed report is still readable');

  go(window, '/member/mem_mongo');
  assert.match(text(document.querySelector('main')), /This page is retired\. The history is kept\./);
  assert.ok(![...document.querySelectorAll('main a')].some((a) => /File a report/.test(text(a))), 'no new reports for a retired page');

  unlockDrawer(window, document, '1234');
  document.querySelector('[data-action="restore-member"][data-id="mem_mongo"]').click();
  saved = stored(window);
  assert.equal(saved.members.find((m) => m.id === 'mem_mongo').archivedAt, null, 'bring back clears the archive');
  go(window, '/');
  assert.ok([...document.querySelectorAll('.member-name')].some((el) => text(el) === 'Mongo'), 'back on the board');
  window.close();
});

test('v3: the last active member cannot be retired', () => {
  const fixture = v2Fixture();
  fixture.members = [fixture.members[1]];
  fixture.reports = fixture.reports.filter((r) => r.memberId === 'mem_mongo');
  fixture.wishes = fixture.wishes.filter((w) => w.memberId === 'mem_mongo');
  const { window, document } = boot({ seed: fixture });
  unlockDrawer(window, document, '1234');

  document.querySelector('[data-action="retire-member"]').click();
  const confirm = document.querySelector('[data-action="retire-member-confirm"]');
  assert.ok(confirm, 'the guarded dialog opens and explains');
  assert.equal(confirm.disabled, true, 'the destructive button is blocked');
  assert.match(text(document.querySelector('.modal')), /at least one member/);

  confirm.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(stored(window).members[0].archivedAt, null, 'nothing was retired');
  window.close();
});

test('v3: seeded December events load once, never duplicate, and stay removed', () => {
  const { window } = boot();
  let saved = stored(window);
  assert.equal(saved.events.length, 32, 'the V3-UXR-01 December set plus 18 backfilled past events is pinned');
  assert.equal(saved.settings.seedsApplied, true);
  assert.equal(saved.events.filter((e) => e.recurring).length, 11, 'yearly events recur, 2026-only ones do not');
  assert.ok(saved.events.every((e) => e.seeded === true));

  const raw = window.localStorage.getItem(KEY);
  window.close();
  const again = boot({ seed: raw });
  assert.equal(stored(again.window).events.length, 32, 'a reload does not duplicate the seeds');

  unlockDrawer(again.window, again.document, '1234');
  again.document.querySelector('.drawer-event[data-event-id="evt_seed_01"] [data-action="remove-event"]').click();
  again.document.querySelector('[data-action="remove-event-confirm"]').click();
  assert.equal(stored(again.window).events.length, 31, 'a seeded event can be removed');

  const afterRemove = again.window.localStorage.getItem(KEY);
  again.window.close();
  const third = boot({ seed: afterRemove });
  assert.equal(stored(third.window).events.length, 31, 'removed seeds do not come back');
  third.window.close();
});

test('v3: grown-ups add, edit and remove calendar events', () => {
  const { window, document } = boot();
  unlockDrawer(window, document, '1234');

  document.querySelector('[data-action="add-event"]').click();
  const form = document.querySelector('form[data-form="event"]');
  form.elements.eventTitle.value = 'Sleigh drill';
  form.elements.eventDate.value = '2026-12-18';
  form.elements.eventTime.value = '16:00';
  form.elements.eventCategory.value = 'sleigh';
  form.elements.eventIcon.value = '🛷';
  form.elements.eventNote.value = 'Runners waxed.';
  submit(window, form);

  let saved = stored(window);
  const added = saved.events.find((e) => e.title === 'Sleigh drill');
  assert.ok(added, 'the event persisted');
  assert.equal(added.date, '2026-12-18');
  assert.equal(added.time, '16:00');
  assert.equal(added.category, 'sleigh');
  assert.equal(added.icon, '🛷');
  assert.equal(added.note, 'Runners waxed.');

  document.querySelector('[data-action="add-event"]').click();
  submit(window, document.querySelector('form[data-form="event"]'));
  assert.match(text(document.querySelector('#eventError')), /needs a title/);
  document.querySelector('.modal [data-action="close-modal"]').click();

  document.querySelector('[data-action="edit-event"][data-id="' + added.id + '"]').click();
  const editForm = document.querySelector('form[data-form="event"]');
  assert.equal(editForm.elements.eventTitle.value, 'Sleigh drill');
  editForm.elements.eventTitle.value = 'Sleigh drill II';
  editForm.elements.eventTime.value = '';
  submit(window, editForm);
  saved = stored(window);
  assert.equal(saved.events.find((e) => e.id === added.id).title, 'Sleigh drill II');
  assert.equal(saved.events.find((e) => e.id === added.id).time, null, 'an empty time is stored as null');

  document.querySelector('[data-action="remove-event"][data-id="' + added.id + '"]').click();
  assert.match(text(document.querySelector('.modal h2')), /Strike this event/);
  document.querySelector('[data-action="remove-event-confirm"]').click();
  assert.equal(stored(window).events.some((e) => e.id === added.id), false, 'the event is gone');
  window.close();
});

test('v3: export/import round-trips events, retired members and wishes', () => {
  const fixture = v2Fixture();
  fixture.members[1].archivedAt = '2026-12-10T00:00:00.000Z';
  fixture.members[1].archivedBy = 'grown-up';
  fixture.events = [{ id: 'evt_custom', title: 'Cocoa night', date: '2026-12-21', time: '19:00', note: 'Warm mugs.', icon: '☕', category: 'kitchen', recurring: true, seeded: false }];
  fixture.settings.seedsApplied = true;
  const { window, document } = boot({ seed: fixture });
  unlockDrawer(window, document, '1234');

  document.querySelector('[data-action="export-backup"]').click();
  const exported = JSON.parse(document.querySelector('#exportText').value);
  assert.equal(exported.events.length, 1, 'events are exported');
  assert.equal(exported.wishes.length, 1, 'wishes are exported');
  assert.ok(exported.members.find((m) => m.id === 'mem_mongo').archivedAt, 'retired members are exported');
  document.querySelector('.modal [data-action="close-modal"]').click();

  document.querySelector('#importText').value = JSON.stringify(exported);
  document.querySelector('[data-action="check-import"]').click();
  assert.match(text(document.querySelector('#importStatus')), /1 retired/);
  document.querySelector('[data-action="confirm-import"]').click();

  const saved = stored(window);
  assert.equal(saved.events.length, 1);
  assert.equal(saved.events[0].id, 'evt_custom');
  assert.equal(saved.events[0].recurring, true);
  assert.equal(saved.wishes.length, 1);
  assert.equal(saved.members.find((m) => m.id === 'mem_mongo').archivedAt, '2026-12-10T00:00:00.000Z');
  window.close();
});

test('v3: a v2 backup still imports, then receives the seeded calendar once', () => {
  const { window, document } = boot();
  unlockDrawer(window, document, '1234');

  document.querySelector('#importText').value = JSON.stringify(v2Fixture());
  document.querySelector('[data-action="check-import"]').click();
  assert.match(text(document.querySelector('#importStatus')), /This backup looks good/);
  document.querySelector('[data-action="confirm-import"]').click();

  const saved = stored(window);
  assert.equal(saved.schemaVersion, 3);
  assert.equal(saved.members.length, 3);
  assert.equal(saved.wishes.length, 1);
  assert.equal(saved.reports.length, 1);
  assert.equal(saved.settings.grownUpPin, '1234');
  assert.equal(saved.events.length, 14, 'the seeded calendar is added once');
  assert.ok(saved.members.every((m) => m.archivedAt === null), 'v2 members migrate with no archive');

  const raw = window.localStorage.getItem(KEY);
  window.close();
  const second = boot({ seed: raw });
  assert.equal(stored(second.window).events.length, 14, 'no duplicate seeds after reload');
  second.window.close();
});

test('v3: wish, event and roster editors exist only behind the PIN', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  const editorSelector = '[data-action="add-wish"], [data-action="edit-wish"], [data-action="remove-wish"], [data-action="stamp-wish-growup"], [data-action="add-event"], [data-action="edit-event"], [data-action="remove-event"], [data-action="retire-member"], [data-action="restore-member"]';
  for (const route of ['/', '/member/mem_mongo', '/archive', '/compose']) {
    go(window, route);
    assert.equal(document.querySelector('main').querySelector(editorSelector), null, 'no editor on ' + route);
  }
  go(window, '/member/mem_mongo');
  assert.equal(document.querySelector('main a[href*="grownups"]'), null, 'no route to the PIN');

  go(window, '/grownups');
  assert.equal(document.querySelector('[data-view="grownups"]'), null, 'the drawer is locked');
  assert.ok(document.querySelector('form[data-form="pin-enter"]'));
  assert.equal(document.querySelector('[data-action="add-event"]'), null);
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  assert.ok(document.querySelector('[data-action="add-event"]'), 'editors appear only after the PIN');
  window.close();
});

test('offline: the file references no external resource', () => {
  assert.doesNotMatch(HTML, /(?:src|href)="https?:\/\//);
  assert.doesNotMatch(HTML, /@import\s+url/);
  assert.doesNotMatch(HTML, /\bfetch\s*\(/);
  assert.doesNotMatch(HTML, /https?:\/\//);
});

/* ------------------------------------------------- W2: A4, A5, A12, A15 */

test('A4: the composer takes exactly one subject, prefilled from a member page, with dog-specific deeds', () => {
  const { window, document, jsdomErrors } = boot({ seed: v2Fixture() });
  go(window, '/member/mem_mongo');
  const link = [...document.querySelectorAll('main a')].find((a) => /File a report/.test(text(a)));
  assert.ok(link, 'member page offers File a report');
  link.click();

  const radios = [...document.querySelectorAll('input[name="subject"]')];
  assert.equal(radios.length, 3, 'one card per household member');
  assert.equal(radios.filter((r) => r.checked).length, 1, 'exactly one subject may be chosen');
  assert.equal(radios.find((r) => r.checked).value, 'mem_mongo', 'prefilled from the member page');
  assert.equal(radios[0].type, 'radio', 'radio semantics');

  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const labels = [...document.querySelectorAll('.task-row .task-label')].map(text);
  assert.ok(labels.includes('Came when called'), 'dog deeds are offered for Mongo');
  assert.ok(!labels.includes('Shared something'), 'the child list is replaced, not mixed in');

  submit(window, document.querySelector('form[data-form="compose-deeds"]'));
  assert.equal(window.location.hash, '#/compose/2', 'invalid deeds stay on step 2');
  assert.equal(document.querySelector('#composeError').hidden, false, 'inline validation, no toast');

  const knot = document.querySelector('.knot-box');
  knot.open = true;
  knot.dispatchEvent(new window.Event('toggle', { bubbles: true }));
  document.querySelector('#knotNote').value = 'Chewed a slipper';
  document.querySelector('#knotNote').dispatchEvent(new window.Event('input', { bubbles: true }));
  submit(window, document.querySelector('form[data-form="compose-deeds"]'));
  assert.equal(window.location.hash, '#/compose/2', 'a knot needs both lines');
  assert.deepEqual(jsdomErrors, []);
  window.close();
});

test('A4: sealing files one report with one subject, then clears the tasks and the draft', async () => {
  const { window, document, jsdomErrors } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'], comment: 'I helped without being asked.' });

  const preview = document.querySelector('.letter-preview');
  const number = text(preview.querySelector('.letter-head h2')).replace('Report ', '');
  assert.match(number, /^NPC-\d{4}-\d{4}$/);
  assert.match(text(preview), /Subject: You/);
  assert.match(text(preview), /Helped someone without being asked/);
  assert.match(text(preview), /I helped without being asked\./);
  assert.ok(preview.querySelector('.seal'), 'wax seal on the preview');
  assert.match(text(preview.querySelector('.letter-sign')), /Snowball|Snowflake|Flower/);

  await sealAndWait(window, document);
  assert.equal(window.location.hash, '#/compose/done');
  assert.equal(text(document.querySelector('main h1')), 'Filed.');
  assert.match(text(document.querySelector('.filed-number')), new RegExp(number));
  assert.match(text(document.querySelector('.filed-sheet')), /Santa's mail sleigh leaves at midnight/);
  assert.match(text(document.querySelector('.filed-sheet')), /A copy stays in the mailbag on this device/);
  assert.ok([...document.querySelectorAll('.filed-sheet a')].some((a) => /Read the letter/.test(text(a))));
  assert.ok([...document.querySelectorAll('.filed-sheet a')].some((a) => /Back to the Lists/.test(text(a))));

  const saved = stored(window);
  assert.equal(saved.reports.length, 1);
  assert.equal(saved.reports[0].memberId, saved.members[0].id, 'the report has exactly one subject');
  assert.equal(typeof saved.reports[0].memberId, 'string');
  assert.equal(saved.reports[0].tasks.length, 1);
  assert.equal(saved.reports[0].comment, 'I helped without being asked.');
  assert.equal(saved.reports[0].number, number, 'the preview number is the filed number');
  assert.equal(saved.draft, null, 'draft is cleared after sending');

  [...document.querySelectorAll('.filed-sheet a')].find((a) => /Read the letter/.test(text(a))).click();
  assert.match(text(document.querySelector('.letter-sheet')), new RegExp(number));

  go(window, '/compose');
  assert.equal(document.querySelectorAll('input[name="deed"]:checked').length, 0, 'checked tasks clear after send');
  assert.equal(document.querySelector('.draft-notice'), null, 'no restore prompt after a clean send');
  assert.deepEqual(jsdomErrors, []);
  window.close();
});

test('scoring: a knot sets Untangling without subtracting, a clean follow-up mends +5, scores clamp at 100', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const mongoId = memberIdFromBoard(document, 'Mongo');

  fileReport(window, document, {
    memberId: mongoId,
    deedIds: ['dog-call'],
    knot: { note: 'Ate the mail', repair: 'Leave the letters on the desk' }
  });
  await sealAndWait(window, document);

  let saved = stored(window);
  let mongo = saved.members.find((m) => m.id === mongoId);
  assert.equal(mongo.score, 55, 'deed marks only: the knot never subtracts');
  assert.equal(mongo.openKnot.note, 'Ate the mail');
  assert.equal(saved.reports[0].knot.repair, 'Leave the letters on the desk');
  assert.equal(saved.reports[0].scoreDelta, 5);

  go(window, '/');
  const naughty = [...document.querySelectorAll('.list-naughty .member-card')].map(text);
  assert.ok(naughty.some((t) => /Mongo/.test(t)), 'an open knot waits in the Naughty List');
  const mongoCard = [...document.querySelectorAll('.member-card')].find((c) => /Mongo/.test(text(c)));
  assert.equal(text(mongoCard.querySelector('.chip')), 'Untangling');

  fileReport(window, document, { memberId: mongoId, deedIds: ['dog-mail'] });
  await sealAndWait(window, document);
  saved = stored(window);
  mongo = saved.members.find((m) => m.id === mongoId);
  assert.equal(mongo.openKnot, null, 'a clean follow-up mends the knot');
  assert.equal(mongo.score, 65, '+5 deed and +5 mended');
  assert.equal(saved.reports[1].scoreDelta, 10);

  const fixture = v2Fixture();
  fixture.members[0].score = 98;
  const { window: clampWindow, document: clampDocument } = boot({ seed: fixture });
  fileReport(clampWindow, clampDocument, { memberId: 'mem_child', deedIds: ['kid-help', 'kid-share', 'kid-truth'] });
  await sealAndWait(clampWindow, clampDocument);
  const clamped = stored(clampWindow).members.find((m) => m.id === 'mem_child');
  assert.equal(clamped.score, 100, 'score is clamped to 100');
  clampWindow.close();
  window.close();
});

test('A5: report numbers persist, stay unique and are never reused; the archive filters, groups and deep-links', async () => {
  const { window, document } = boot({ seed: v2Fixture() });
  fileReport(window, document, { memberId: 'mem_mongo', deedIds: ['dog-mail'] });
  await sealAndWait(window, document);
  let saved = stored(window);
  const firstNumber = saved.reports[saved.reports.length - 1].number;
  assert.match(firstNumber, /^NPC-\d{4}-0042$/, 'sequence continues from the persisted reportSeq');
  assert.equal(saved.reportSeq, 42);

  const raw = window.localStorage.getItem(KEY);
  window.close();
  const second = boot({ seed: raw });
  fileReport(second.window, second.document, { memberId: 'mem_child', deedIds: ['kid-help'] });
  await sealAndWait(second.window, second.document);
  saved = stored(second.window);
  const secondNumber = saved.reports[saved.reports.length - 1].number;
  assert.match(secondNumber, /^NPC-\d{4}-0043$/, 'the sequence survives a reload');
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, saved.reports.length, 'every number is unique');
  assert.equal(saved.reportSeq, 43);
  second.window.close();

  const year = new Date().getFullYear();
  const dup = v2Fixture();
  dup.reportSeq = 0;
  dup.reports = [Object.assign({}, dup.reports[0], { number: 'NPC-' + year + '-0001' })];
  const third = boot({ seed: dup });
  fileReport(third.window, third.document, { memberId: 'mem_mongo', deedIds: ['dog-call'] });
  await sealAndWait(third.window, third.document);
  const dupSaved = stored(third.window);
  assert.equal(dupSaved.reports[dupSaved.reports.length - 1].number, 'NPC-' + year + '-0002', 'an existing number is skipped, never reused');
  third.window.close();

  const grouped = v2Fixture();
  grouped.reports.push(Object.assign({}, grouped.reports[0], {
    id: 'rep_2', number: 'NPC-2026-0042', memberId: 'mem_child', createdAt: '2026-11-20T12:00:00.000Z'
  }));
  const { window: archiveWindow, document: archiveDocument } = boot({ seed: grouped });
  go(archiveWindow, '/archive');
  assert.equal(archiveDocument.querySelectorAll('.archive-month').length, 2, 'grouped by month');
  assert.match(text(archiveDocument.querySelector('.archive-month h2')), /December 2026/, 'newest month first');
  const rows = [...archiveDocument.querySelectorAll('.report-row')].map(text);
  assert.ok(rows.some((t) => /NPC-2026-0042/.test(t)), 'the November letter is listed');
  assert.ok(rows.some((t) => /Mongo/.test(t)));
  assert.ok(rows.some((t) => /Snowflake/.test(t)));
  assert.ok(rows.some((t) => /deed/.test(t)));
  assert.ok(rows.some((t) => /Filed/.test(t)));

  archiveDocument.querySelector('a[href="#/archive?member=mem_mongo"]').click();
  assert.equal(archiveDocument.querySelectorAll('.report-row').length, 1, 'filter chip narrows the shelf');
  assert.match(text(archiveDocument.querySelector('.archive-count')), /about Mongo/);

  go(archiveWindow, '/archive/rep_1?member=mem_mongo');
  assert.ok(archiveDocument.querySelector('[data-view="archive-letter"]'));
  assert.equal(archiveDocument.querySelector('.back-link').getAttribute('href'), '#/archive?member=mem_mongo', 'back keeps the filter');

  go(archiveWindow, '/archive/not-a-report');
  assert.match(text(archiveDocument.querySelector('main')), /ink has faded/, 'item-level error state');
  archiveWindow.close();

  const { window: emptyWindow, document: emptyDocument } = boot({ seed: bareLedger() });
  go(emptyWindow, '/archive');
  assert.match(text(emptyDocument.querySelector('.welcome-letter')), /The shelf is empty/);
  emptyWindow.close();
});

test('A12: the archive letter is read-only, printable, and the print stylesheet is a clean white letter', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/archive/rep_1');
  const sheet = document.querySelector('.letter-sheet');
  assert.ok(sheet, 'letter sheet');
  assert.ok(sheet.querySelector('.seal'), 'wax seal');
  assert.match(text(sheet.querySelector('.letter-postmark')), /Postmarked/);
  assert.match(text(sheet.querySelector('.letter-sign')), /Snowflake/);
  assert.match(text(sheet.querySelector('.letter-lock')), /Filed in ink/);
  assert.equal(sheet.querySelector('[contenteditable="true"], input, textarea'), null, 'letter is read-only');

  let printed = 0;
  window.print = () => { printed += 1; };
  document.querySelector('[data-action="print-letter"]').click();
  assert.equal(printed, 1, 'Print button calls the print dialog');

  assert.match(HTML, /@page \{ margin: 16mm; \}/);
  assert.match(HTML, /@media print \{[\s\S]*?\.letter-sheet[\s\S]*?background: #fff/);
  assert.match(HTML, /@media print \{[\s\S]*?\.seal[\s\S]*?border: 2px solid #000/);
  assert.match(HTML, /@media print \{[\s\S]*?a\[href\^="#"\]::after \{ content: " \(" attr\(href\) "\)"/);
  window.close();
});

test('A15: WebAudio is off by default; enabling it turns on Secret Elf Mode copy and soft chimes', () => {
  let stats;
  const { window, document } = boot({ beforeParse(win) { stats = audioStub(win); } });
  assert.equal(stats.contexts, 0, 'no AudioContext before any sound is asked for');
  assert.equal(document.querySelector('#elfBadge').hidden, true, 'sound starts off');
  const plainLede = text(document.querySelector('.lede'));

  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  const toggle = document.querySelector('[data-action="toggle-sound"]');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  toggle.click();
  assert.equal(stored(window).settings.sound, true);
  assert.equal(document.querySelector('[data-action="toggle-sound"]').getAttribute('aria-pressed'), 'true', 'clear toggle state');
  assert.equal(document.querySelector('#elfBadge').hidden, false);
  assert.ok(stats.contexts >= 1, 'the first chime opens the audio context');
  assert.ok(stats.oscillators > 0, 'the chime is generated in code');

  go(window, '/');
  assert.notEqual(text(document.querySelector('.lede')), plainLede, 'playful stealth copy when enabled');

  go(window, '/compose');
  chooseSubject(window, document, document.querySelector('input[name="subject"]').value);
  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const before = stats.oscillators;
  const deed = document.querySelector('input[name="deed"]');
  deed.checked = true;
  deed.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.ok(stats.oscillators > before, 'a checked deed plays the short spark chime');

  go(window, '/grownups');
  assert.ok(document.querySelector('.modal'), 'the dirty draft is guarded before leaving');
  document.querySelector('[data-action="compose-discard"]').click();
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  document.querySelector('[data-action="toggle-sound"]').click();
  assert.equal(stored(window).settings.sound, false, 'the toggle turns it back off');
  assert.equal(document.querySelector('#elfBadge').hidden, true);
  assert.doesNotMatch(HTML, /\.(mp3|wav|ogg|m4a)\b/, 'no audio assets');
  window.close();
});

test('draft: the composer saves after each step, restores with a prompt, and guards a dirty exit', () => {
  const { window, document } = boot();
  go(window, '/compose');
  const memberId = document.querySelector('input[name="subject"]').value;
  chooseSubject(window, document, memberId);
  submit(window, document.querySelector('form[data-form="compose-subject"]'));

  const deed = document.querySelector('input[name="deed"]');
  deed.checked = true;
  deed.dispatchEvent(new window.Event('change', { bubbles: true }));
  let draft = stored(window).draft;
  assert.equal(draft.step, 2);
  assert.equal(draft.memberId, memberId);
  assert.deepEqual(draft.taskIds, [deed.value]);

  go(window, '/');
  assert.ok(document.querySelector('.modal'), 'leaving with a dirty draft opens the guard');
  assert.match(text(document.querySelector('.modal')), /Keep this letter in the drawer\?/);
  assert.equal(window.location.hash, '#/compose/2', 'the composer is not exited by accident');
  document.querySelector('[data-action="compose-keep"]').click();
  assert.equal(document.querySelector('.modal'), null);
  assert.ok(document.querySelector('[data-view="compose"]'), 'Keep writing stays in the composer');

  go(window, '/');
  document.querySelector('[data-action="compose-discard"]').click();
  assert.ok(document.querySelector('[data-view="board"]'), 'Discard leaves the composer');
  assert.equal(stored(window).draft, null, 'the discarded draft is gone');
  window.close();
});

test('draft: a stored half-written letter is offered back and continues on its step', () => {
  const fixture = v2Fixture();
  fixture.draft = { step: 2, memberId: 'mem_mongo', taskIds: ['dog-mail'], knotOpen: false, knotNote: '', knotRepair: '', comment: '' };
  const { window, document } = boot({ seed: fixture });
  go(window, '/compose');
  assert.match(text(document.querySelector('.draft-notice')), /You left a letter half-written/);

  document.querySelector('[data-action="draft-continue"]').click();
  assert.equal(window.location.hash, '#/compose/2');
  assert.deepEqual([...document.querySelectorAll('input[name="deed"]:checked')].map((b) => b.value), ['dog-mail']);

  document.querySelector('[data-action="compose-back"]').click();
  assert.equal(window.location.hash, '#/compose/1', 'Back moves one step, never out of the composer');
  assert.equal(document.querySelector('input[name="subject"]:checked').value, 'mem_mongo', 'the subject is restored');
  window.close();
});

/* ------------------------------------------------ W3: A9, A10 (jsdom part) */

function press(window, key, opts) {
  const target = window.document.activeElement || window.document.body;
  target.dispatchEvent(new window.KeyboardEvent('keydown', Object.assign({ key, bubbles: true, cancelable: true }, opts || {})));
}

test('A9: every dialog inerts the page, traps Tab both ways, closes on Escape and restores focus', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  unlockDrawer(window, document, '1234');
  const trigger = document.querySelector('[data-action="add-wish"]');
  trigger.focus();
  trigger.click();

  const modal = document.querySelector('.modal');
  assert.ok(modal, 'dialog opened');
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(modal.getAttribute('aria-modal'), 'true', 'aria-modal only with a real trap');
  assert.equal(modal.getAttribute('aria-labelledby'), 'dialogTitle');
  assert.equal(document.querySelector('.site').hasAttribute('inert'), true, 'background is inert');
  assert.equal(document.querySelector('.skip-link').hasAttribute('inert'), true);
  assert.ok(modal.contains(document.activeElement), 'focus starts inside the dialog');

  const cancel = modal.querySelector('[data-action="close-modal"]');
  cancel.focus();
  press(window, 'Tab');
  assert.equal(document.activeElement.id, 'wishMember', 'Tab from the last control wraps to the first');
  press(window, 'Tab', { shiftKey: true });
  assert.equal(document.activeElement, cancel, 'Shift+Tab from the first wraps to the last');
  press(window, 'Tab', { shiftKey: true });
  press(window, 'Tab', { shiftKey: true });
  assert.ok(modal.contains(document.activeElement), 'focus never leaves the dialog');

  press(window, 'Escape');
  assert.equal(document.querySelector('.modal'), null, 'Escape closes');
  assert.equal(document.querySelector('.site').hasAttribute('inert'), false, 'inert is lifted');
  assert.equal(document.activeElement, trigger, 'focus returns to the trigger');

  trigger.click();
  document.querySelector('.modal [data-action="close-modal"]').click();
  assert.equal(document.querySelector('.modal'), null);
  assert.equal(document.activeElement, trigger, 'the close button restores focus too');
  window.close();
});

test('A9: a second overlay replaces the first and Escape always returns focus to the page', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  unlockDrawer(window, document, '1234');
  const trigger = document.querySelector('[data-action="remove-wish"]');
  trigger.focus();
  trigger.click();
  assert.match(text(document.querySelector('.modal h2')), /Remove this wish/);
  press(window, 'Escape');
  assert.equal(document.activeElement, trigger);
  window.close();
});

test('A9: a polite live region announces deed ticks, the filed report and a stamped wish', async () => {
  const { window, document } = boot({ seed: v2Fixture() });
  const live = () => text(document.querySelector('#liveRegion'));
  assert.ok(document.querySelector('#liveRegion').getAttribute('aria-live') === 'polite');

  go(window, '/compose');
  const memberId = document.querySelector('input[name="subject"]').value;
  chooseSubject(window, document, memberId);
  assert.match(live(), /Report about/);
  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const deed = document.querySelector('input[name="deed"]');
  deed.checked = true;
  deed.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.match(live(), /Ticked .+, \+5 marks\. 1 deed ticked\./);
  submit(window, document.querySelector('form[data-form="compose-deeds"]'));
  submit(window, document.querySelector('form[data-form="compose-note"]'));
  await sealAndWait(window, document);
  assert.match(live(), /Report NPC-\d{4}-\d{4} filed for .+\. Rating now \d+ out of 100/);

  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  document.querySelector('[data-action="stamp-wish-growup"]').click();
  assert.match(live(), /Wish stamped received: A bone that is also a snack\./);
  window.close();
});

test('A9: the skip link is the first focusable and the board cards expose no aria-label mismatch', () => {
  const { window, document } = boot();
  const first = document.querySelector('.skip-link');
  assert.ok(first, 'skip link exists');
  assert.equal(first.getAttribute('href'), '#main');
  const focusable = [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter((el) => !el.closest('.sprite'));
  assert.equal(focusable[0], first, 'skip link comes first');
  const card = document.querySelector('.member-card');
  assert.equal(card.getAttribute('aria-label'), null, 'no name-from-author override');
  assert.match(text(card), /Open member page/);
  assert.match(text(card), /\d+ out of 100/);
  window.close();
});

test('A9: the archive is a list + letter layout with a roving-tabindex filter', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/archive');
  assert.ok(document.querySelector('.archive-pane-list'), 'list pane');
  assert.ok(document.querySelector('.archive-placeholder-pane'), 'letter pane placeholder at first');
  let chips = [...document.querySelectorAll('.filter-chip')];
  assert.equal(chips.filter((c) => c.getAttribute('tabindex') === '0').length, 1, 'one tab stop');
  assert.equal(chips.find((c) => c.getAttribute('tabindex') === '0').getAttribute('aria-current'), 'page');
  chips[0].focus();
  press(window, 'ArrowRight');
  assert.equal(document.activeElement, chips[1], 'ArrowRight moves focus');
  chips = [...document.querySelectorAll('.filter-chip')];
  assert.equal(chips[1].getAttribute('tabindex'), '0');
  assert.equal(chips[0].getAttribute('tabindex'), '-1');
  press(window, 'End');
  assert.equal(document.activeElement, chips[chips.length - 1], 'End goes to the last chip');

  go(window, '/archive/rep_1');
  assert.ok(document.querySelector('[data-view="archive-letter"]'), 'letter rendered');
  assert.ok(document.querySelector('.archive-pane-list'), 'list stays beside the letter for the two-pane layout');
  assert.equal(document.querySelector('.report-row[aria-current="page"]').getAttribute('href'), '#/archive/rep_1');
  assert.ok(document.activeElement.hasAttribute('data-letter-head'), 'focus lands on the letter heading');
  window.close();
});

test('A9: a subject change clears the previous subject\'s tasks and an empty letter cannot be sealed', async () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/compose');
  chooseSubject(window, document, 'mem_child');
  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const deed = document.querySelector('input[name="deed"]');
  deed.checked = true;
  deed.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.deepEqual(stored(window).draft.taskIds, [deed.value]);

  document.querySelector('[data-action="compose-back"]').click();
  assert.equal(window.location.hash, '#/compose/1');
  chooseSubject(window, document, 'mem_mongo');
  assert.deepEqual(stored(window).draft.taskIds, [], 'the old subject\'s deeds do not follow');
  assert.equal(stored(window).draft.memberId, 'mem_mongo');

  go(window, '/compose/3');
  assert.equal(document.querySelector('[data-view="compose"]').dataset.step, '2', 'a URL jump cannot skip the deeds page');
  assert.equal(document.querySelectorAll('input[name="deed"]:checked').length, 0, 'the deeds page starts clean');
  assert.match(text(document.querySelector('.compose-notice')), /Finish the earlier page first/);

  const fixture = v2Fixture();
  fixture.draft = { step: 4, memberId: 'mem_mongo', taskIds: ['kid-help'], knotOpen: false, knotNote: '', knotRepair: '', comment: '' };
  const guarded = boot({ seed: fixture });
  go(guarded.window, '/compose/4');
  assert.ok(guarded.document.querySelector('form[data-form="compose-seal"]'), 'preview reached with a mismatched draft');
  const before = stored(guarded.window).reports.length;
  submit(guarded.window, guarded.document.querySelector('form[data-form="compose-seal"]'));
  assert.equal(guarded.document.querySelector('#composeError').hidden, false, 'sealing an empty letter is refused');
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(stored(guarded.window).reports.length, before, 'no report was filed');
  guarded.window.close();
  window.close();
});

test('A10: motion is CSS-only, reduced motion is a media query, and nothing is fetched', () => {
  assert.match(HTML, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(HTML, /animation-duration: 0\.01ms !important/);
  assert.match(HTML, /transition-duration: 0\.01ms !important/);
  assert.doesNotMatch(HTML, /setInterval\([^)]*\)?\s*;?\s*\/\/\s*snow/i, 'no JS snow loop');
  assert.doesNotMatch(HTML, /(?:src|href)="https?:\/\//);
  assert.doesNotMatch(HTML, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
  assert.doesNotMatch(HTML, /@import|url\((?!#)/);
});

test('standing: Waiting is derived until the first report, and the archive pages through a large shelf', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  assert.deepEqual([...document.querySelectorAll('.member-card')].map((c) => c.dataset.standing), ['waiting', 'waiting', 'waiting']);
  assert.match(text(document.querySelector('.waiting-strip')), /Waiting for a first report/);
  window.close();

  const big = v2Fixture();
  big.reports = Array.from({ length: 105 }, (_, i) => Object.assign({}, big.reports[0], {
    id: 'rep_big_' + i,
    number: 'NPC-2026-' + String(1000 + i),
    createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 28), 12, i)).toISOString()
  }));
  const large = boot({ seed: big });
  go(large.window, '/archive');
  assert.equal(large.document.querySelector('[data-view="archive"]').getAttribute('aria-busy'), 'true', 'large shelf shows a loading page');
  assert.ok(large.document.querySelector('.archive-skeleton'));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(large.document.querySelector('.archive-skeleton'), null, 'skeleton is replaced');
  assert.equal(large.document.querySelectorAll('.report-row').length, 50, 'first page is capped at 50');
  large.document.querySelector('[data-action="archive-more"]').click();
  large.document.querySelector('[data-action="archive-more"]').click();
  assert.equal(large.document.querySelectorAll('.report-row').length, 105, 'Show older letters pages the rest in');
  large.window.close();
});

/* ------------------------------------------- v3 W2: console, calendar, fixes */

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CAL_YEAR = new Date().getFullYear();

function keyOfDate(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function weekdayName(y, m, d) {
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(y, m - 1, d).getDay()];
}

function calendarFixture() {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.events = [
    { id: 'evt_a', title: 'Sleigh drill', date: CAL_YEAR + '-12-17', time: '16:00', note: 'Runners waxed.', icon: '🛷', category: 'sleigh', recurring: false, seeded: false },
    { id: 'evt_b', title: 'Cookie tasting', date: CAL_YEAR + '-12-17', time: null, note: '', icon: '🍪', category: 'kitchen', recurring: false, seeded: false },
    { id: 'evt_c', title: 'Candle parade', date: CAL_YEAR + '-12-13', time: '18:00', note: '', icon: '🕯️', category: 'story', recurring: true, seeded: false },
    { id: 'evt_d', title: 'Big flight', date: CAL_YEAR + '-12-24', time: '20:00', note: '', icon: '🛷', category: 'sleigh', recurring: true, seeded: false }
  ];
  return fixture;
}

test('v3 console: the board is a grid of stamped panels with a duty strip', () => {
  const { window, document } = boot();
  const titles = [...document.querySelectorAll('.console .panel-title')].map(text);
  ['Elf on duty', 'Nice List', 'Naughty List', 'The Report Desk', 'North Pole Events', 'Elf Calendar', 'Wish Registry'].forEach((t) => {
    assert.ok(titles.includes(t), 'panel ' + t);
  });
  assert.equal(document.querySelectorAll('.console .panel-head').length, document.querySelectorAll('.console .panel').length, 'every panel has a stamped header');
  assert.match(text(document.querySelector('.panel-duty')), /DUTY-\d{4}/);
  assert.ok(document.querySelector('.panel-duty .enamel-badge.is-duty'), 'duty enamel badge');
  assert.ok(document.querySelector('.panel-action .action-seal[href="#/compose"]'), 'primary report action');
  assert.ok(document.querySelector('.panel-wishes .wish-stat'), 'wish registry stats');
  assert.ok(document.querySelector('.panel-calendar .cal-preview-link'), 'calendar preview is one link');
  assert.equal(document.querySelector('.panel-calendar .cal-preview-link [data-action]'), null, 'no controls inside the preview link');

  const first = text(document.querySelector('.panel-duty .enamel-badge.is-duty'));
  window.close();
  const again = boot();
  assert.equal(text(again.document.querySelector('.panel-duty .enamel-badge.is-duty')), first, 'the duty elf is deterministic for a day');
  again.window.close();
});

test('v3 console: the board lede is derived from the roster, not hardcoded', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  assert.match(text(document.querySelector('.lede')), /Reporting on one child and two dogs, by elf order\./);
  unlockDrawer(window, document, '1234');
  document.querySelector('.drawer-member[data-member-id="mem_mongo"] [data-action="retire-member"]').click();
  document.querySelector('[data-action="retire-member-confirm"]').click();
  go(window, '/');
  const lede = text(document.querySelector('.lede'));
  assert.match(lede, /Reporting on one child and one dog, by elf order\./);
  assert.doesNotMatch(lede, /two dogs/);
  window.close();
});

test('v3 console: the North Pole Events feed is stamped, soonest first and opens the day', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  const rows = [...document.querySelectorAll('.panel-events .feed-row')];
  assert.ok(rows.length >= 1 && rows.length <= 5, '3-5 upcoming cards at most');
  rows.forEach((row) => {
    assert.ok(row.querySelector('.feed-dot'), 'category dot');
    assert.ok(row.querySelector('.feed-stamp'), 'date stamp');
    assert.ok(row.querySelector('.feed-cat'), 'category badge');
    assert.match(row.getAttribute('href'), /^#\/calendar\?day=\d{4}-\d{2}-\d{2}$/);
  });
  const dates = rows.map((r) => r.getAttribute('href').split('day=')[1]);
  assert.deepEqual(dates, dates.slice().sort(), 'soonest first');
  rows[0].click();
  const parts = dates[0].split('-').map(Number);
  assert.equal(text(document.querySelector('#cal-month-label')), MONTHS_LONG[parts[1] - 1] + ' ' + parts[0]);
  assert.match(text(document.querySelector('#calendar-detail-title')), new RegExp(MONTHS_LONG[parts[1] - 1] + ' ' + parts[2]));
  window.close();
});

test('v3 console: an empty calendar says so without a dead end', () => {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.events = [];
  const { window, document } = boot({ seed: fixture });
  assert.match(text(document.querySelector('.panel-events')), /The calendar is clear\. Even elves rest\./);
  assert.ok(document.querySelector('.panel-events a[href="#/calendar"]'), 'calendar link stays');
  window.close();
});

test('v3 calendar: the December grid renders dots, the Christmas star and one tab stop', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  go(window, '/calendar');
  assert.equal(text(document.querySelector('#cal-month-label')), 'December ' + CAL_YEAR);
  const grid = document.querySelector('[data-cal-grid]');
  assert.ok(grid, 'the interactive grid');
  assert.equal(grid.getAttribute('role'), 'grid');
  assert.equal(document.querySelectorAll('.cal-day').length % 7, 0, 'full weeks');
  assert.equal(document.querySelectorAll('.cal-day').length, 7 * Math.ceil((new Date(CAL_YEAR, 11, 1).getDay() + 31) / 7));
  const day17 = document.querySelector('.cal-day[data-day="' + CAL_YEAR + '-12-17"]');
  assert.equal(day17.querySelectorAll('.cal-dot').length, 2, 'two events on Dec 17');
  assert.equal(document.querySelector('.cal-day[data-day="' + CAL_YEAR + '-12-13"]').querySelectorAll('.cal-dot').length, 1, 'recurring events dot too');
  assert.equal(document.querySelector('.cal-day[data-day="' + CAL_YEAR + '-12-25"] .cal-star').textContent, '★', 'Christmas Day is a star, not just a color');
  assert.equal(document.querySelectorAll('.cal-day[tabindex="0"]').length, 1, 'one roving tab stop');
  assert.ok(text(document.querySelector('.cal-day[data-day="' + CAL_YEAR + '-12-17"]')).includes('2 events'));
  window.close();
});

test('v3 calendar: the child steps months and jumps back to today', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  go(window, '/calendar');
  const label = () => text(document.querySelector('#cal-month-label'));
  document.querySelector('[data-action="calendar-next"]').click();
  assert.equal(label(), 'January ' + (CAL_YEAR + 1));
  document.querySelector('[data-action="calendar-prev"]').click();
  document.querySelector('[data-action="calendar-prev"]').click();
  assert.equal(label(), 'November ' + CAL_YEAR);
  document.querySelector('[data-action="calendar-today"]').click();
  const now = new Date();
  assert.equal(label(), MONTHS_LONG[now.getMonth()] + ' ' + now.getFullYear());
  const todayCell = document.querySelector('.cal-day[data-day="' + keyOfDate(now) + '"]');
  assert.ok(todayCell.classList.contains('is-today'));
  assert.equal(todayCell.getAttribute('aria-current'), 'date');
  window.close();
});

test('v3 calendar: selecting a day opens its detail, moves focus and announces', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  go(window, '/calendar');
  document.querySelector('.cal-day[data-day="' + CAL_YEAR + '-12-17"]').click();
  const heading = document.querySelector('#calendar-detail-title');
  assert.equal(text(heading), weekdayName(CAL_YEAR, 12, 17) + ', December 17');
  assert.equal(document.activeElement, heading, 'focus lands on the day detail');
  assert.match(text(document.querySelector('#liveRegion')), /December 17\. 2 events\./);
  assert.equal(document.querySelectorAll('.cal-detail .event-card').length, 2);
  assert.ok(document.querySelector('.cal-detail .event-card.event-sleigh'), 'category class on the card');
  assert.match(text(document.querySelector('.cal-detail .event-card')), /SLEIGH · DEC 17 · 16:00/);

  const outside = document.querySelector('.cal-day.is-outside');
  outside.click();
  assert.match(text(document.querySelector('.cal-detail')), /This day is in /);
  window.close();
});

test('v3 calendar: the grid is one tab stop with arrow, Home/End and month keys', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  go(window, '/calendar');
  const start = document.querySelector('.cal-day[tabindex="0"]');
  start.focus();
  const dayOf = () => document.activeElement.getAttribute('data-day');

  press(window, 'ArrowRight');
  assert.notEqual(dayOf(), start.getAttribute('data-day'), 'ArrowRight moves one day');
  press(window, 'Home');
  const sunday = document.activeElement;
  assert.equal(new Date(sunday.getAttribute('data-day') + 'T12:00:00').getDay(), 0, 'Home goes to Sunday');
  press(window, 'End');
  assert.equal(new Date(document.activeElement.getAttribute('data-day') + 'T12:00:00').getDay(), 6, 'End goes to Saturday');
  assert.equal(document.querySelectorAll('.cal-day[tabindex="0"]').length, 1, 'roving tabindex stays single');

  press(window, 'PageDown');
  assert.equal(text(document.querySelector('#cal-month-label')), 'January ' + (CAL_YEAR + 1), 'PageDown steps the month');
  press(window, 'PageUp');
  assert.equal(text(document.querySelector('#cal-month-label')), 'December ' + CAL_YEAR, 'PageUp steps back');
  window.close();
});

test('v3 calendar: editing stays behind the PIN while the child browses', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  go(window, '/calendar');
  assert.equal(document.querySelector('[data-action="add-event"]'), null, 'no add for the child');
  assert.equal(document.querySelector('[data-action="edit-event"], [data-action="remove-event"]'), null, 'no edit for the child');
  const gate = document.querySelector('.calendar-actions a[href="#/grownups"]');
  assert.ok(gate, 'a path to the drawer');
  assert.doesNotMatch(text(document.querySelector('.calendar-actions')), /\bPIN\b/, 'the PIN is never exposed');

  gate.click();
  assert.ok(document.querySelector('form[data-form="pin-enter"]'), 'the drawer asks for the PIN');
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  go(window, '/calendar');
  assert.ok(document.querySelector('[data-action="add-event"]'), 'editors appear after the PIN');
  document.querySelector('.cal-day[data-day="' + CAL_YEAR + '-12-17"]').click();
  assert.ok(document.querySelector('.cal-detail [data-action="edit-event"]'), 'edit on the selected day');

  document.querySelector('[data-action="add-event"]').click();
  const form = document.querySelector('form[data-form="event"]');
  form.elements.eventTitle.value = 'New tinsel order';
  form.elements.eventDate.value = CAL_YEAR + '-12-17';
  form.elements.eventTime.value = '09:00';
  const radio = form.querySelector('input[name="eventCategory"][value="sleigh"]');
  radio.checked = true;
  radio.dispatchEvent(new window.Event('change', { bubbles: true }));
  submit(window, form);
  const saved = stored(window).events.find((e) => e.title === 'New tinsel order');
  assert.ok(saved, 'the event persisted');
  assert.equal(saved.time, '09:00');
  assert.match(text(document.querySelector('.cal-detail')), /New tinsel order/);
  window.close();
});

test('v3 calendar: the drawer offers Manage events', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  unlockDrawer(window, document, '1234');
  const link = document.querySelector('.drawer-card a[href="#/calendar"]');
  assert.ok(link, 'manage events link');
  assert.match(text(link), /Manage events/);
  window.close();
});

test('v3 member: the page is a dense elf-first file with read-only wishes and reports', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/member/mem_mongo');
  assert.ok(document.querySelector('.member-file'));
  assert.match(text(document.querySelector('.member-serial')), /VOL\. IV/);
  assert.ok(document.querySelector('#panel-meter-title'));
  assert.ok(document.querySelector('#panel-wishes-page-title'));
  assert.ok(document.querySelector('#panel-reports-title'));
  assert.ok(document.querySelector('.member-file .ink-stamp'), 'a stamp on the file');
  assert.match(text(document.querySelector('.disclosure')), /What the elves look at/);
  assert.equal(document.querySelector('.wish-item [data-action]'), null, 'wishes are read-only');
  assert.ok(document.querySelector('.report-list .report-row').getAttribute('href').startsWith('#/archive/'), 'per-member reports link to their letters');
  assert.ok(document.querySelector('main a[href="#/archive"]'), 'archive link kept');
  window.close();
});

test('v3 copy: child-addressed leftovers are rewritten in the elf-office voice', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/member/mem_mongo');
  assert.doesNotMatch(text(document.querySelector('main')), /Ask a grown-up if a wish needs changing/);
  assert.match(text(document.querySelector('main')), /The elves keep this list/);

  go(window, '/archive/rep_1');
  assert.doesNotMatch(text(document.querySelector('.letter-lock')), /Ask a grown-up/);
  assert.match(text(document.querySelector('.letter-lock')), /front desk/);

  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  document.querySelector('[data-action="add-wish"]').click();
  assert.doesNotMatch(text(document.querySelector('.modal')), /What would you ask for/);
  assert.match(text(document.querySelector('.modal')), /The wish, in a few words/);
  document.querySelector('.modal [data-action="close-modal"]').click();

  go(window, '/');
  go(window, '/grownups');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '0000');
  }
  document.querySelector('[data-action="forgot-pin"]').click();
  const phrase = text(document.querySelector('.pin-card'));
  assert.match(phrase, /Santa Security can reset it/);
  assert.doesNotMatch(phrase, /Then you can choose a new PIN/);
  window.close();
});

test('v3 dates: impossible calendar dates are kept but never shown as real days', () => {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.events = [
    { id: 'evt_bad', title: 'Never a day', date: '2026-02-31', category: 'star', icon: '⭐', recurring: false, seeded: false },
    { id: 'evt_no_leap', title: 'Not a leap day', date: '2026-02-29', category: 'star', icon: '⭐', recurring: false, seeded: false },
    { id: 'evt_leap', title: 'Leap day', date: '2024-02-29', category: 'star', icon: '⭐', recurring: false, seeded: false }
  ];
  const { window, document } = boot({ seed: fixture });
  unlockDrawer(window, document, '1234');
  const rows = [...document.querySelectorAll('.drawer-event')].map(text);
  assert.ok(rows.some((r) => /NO DATE/.test(r) && /Never a day/.test(r)), 'Feb 31 reads NO DATE');
  assert.ok(rows.some((r) => /NO DATE/.test(r) && /Not a leap day/.test(r)), 'Feb 29 2026 reads NO DATE');
  assert.ok(rows.some((r) => /FEB 29/.test(r) && /Leap day/.test(r)), 'the real leap day keeps its date');

  document.querySelector('[data-action="export-backup"]').click();
  const exported = JSON.parse(document.querySelector('#exportText').value);
  assert.equal(exported.events.length, 3, 'no event is dropped');
  assert.equal(exported.events.find((e) => e.id === 'evt_bad').date, '');
  assert.equal(exported.events.find((e) => e.id === 'evt_no_leap').date, '');
  assert.equal(exported.events.find((e) => e.id === 'evt_leap').date, '2024-02-29');
  document.querySelector('.modal [data-action="close-modal"]').click();

  document.querySelector('[data-action="add-event"]').click();
  const form = document.querySelector('form[data-form="event"]');
  form.elements.eventTitle.value = 'Impossible';
  form.querySelector('input[name="eventCategory"][value="star"]').checked = true;
  Object.defineProperty(form.elements.eventDate, 'value', { configurable: true, get: () => '2026-02-31' });
  submit(window, form);
  assert.match(text(document.querySelector('#eventError')), /Pick a day for it/);
  assert.equal(stored(window).events.some((e) => e.title === 'Impossible'), false, 'the form refuses it');
  window.close();
});

test('v3 import: an all-retired ledger brings one page back so the Center stays usable', () => {
  const backup = v2Fixture();
  backup.settings.seedsApplied = true;
  backup.members.forEach((m) => { m.archivedAt = '2026-12-10T00:00:00.000Z'; m.archivedBy = 'grown-up'; });
  const { window, document } = boot();
  unlockDrawer(window, document, '1234');
  document.querySelector('#importText').value = JSON.stringify(backup);
  document.querySelector('[data-action="check-import"]').click();
  assert.match(text(document.querySelector('#importStatus')), /no active pages/);
  document.querySelector('[data-action="confirm-import"]').click();

  const saved = stored(window);
  assert.ok(saved.members.some((m) => !m.archivedAt), 'one page is active again');
  assert.match(text(document.querySelector('.toast')), /brought back from the retired pages/);
  go(window, '/');
  assert.ok(document.querySelector('.member-card'), 'the board has a member');
  go(window, '/compose');
  assert.ok(document.querySelector('input[name="subject"]'), 'the composer has a subject');
  window.close();
});

test('v3 import: an empty roster still leaves a working Center', () => {
  const backup = v2Fixture();
  backup.settings.seedsApplied = true;
  backup.members = [];
  backup.wishes = [];
  backup.reports = [];
  const { window, document } = boot();
  unlockDrawer(window, document, '1234');
  document.querySelector('#importText').value = JSON.stringify(backup);
  document.querySelector('[data-action="check-import"]').click();
  document.querySelector('[data-action="confirm-import"]').click();
  const saved = stored(window);
  assert.equal(saved.members.length, 1, 'a fresh page is opened');
  assert.equal(saved.members[0].archivedAt, null);
  go(window, '/compose');
  assert.equal(document.querySelectorAll('input[name="subject"]').length, 1);
  window.close();
});

test('v3 responsive: the console reflows at 320, 768, 1024 and caps at 1440', () => {
  assert.match(HTML, /--content-max: 1440px/);
  assert.match(HTML, /\.console \{[\s\S]*?grid-template-columns: repeat\(12/);
  assert.match(HTML, /@media \(min-width: 768px\) \{[\s\S]*?\.console \.panel-nice/);
  assert.match(HTML, /@media \(min-width: 1024px\) \{[\s\S]*?\.console \.panel-calendar/);
  assert.match(HTML, /@media \(max-width: 479px\) \{[\s\S]*?\.panel-calendar, \.calendar-sheet \{ margin-inline: -10px/);
  assert.match(HTML, /\.cal-day \{[\s\S]*?min-height: 48px/);
  assert.match(HTML, /\.cal-nav \{[\s\S]*?width: var\(--touch-min\)/);
});

test('v3 polish: the dead event icon list is gone from the source', () => {
  assert.doesNotMatch(HTML, /EVENT_ICONS/, 'no unreferenced icon list');
});

test('v3 events: a field this version does not know survives export and import', () => {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.events = [{
    id: 'evt_future', title: 'From a newer Center', date: CAL_YEAR + '-12-18', time: null, note: '',
    icon: '⭐', category: 'star', recurring: false, seeded: false,
    futureField: { keep: 'me' }, pinnedBy: 'a later version'
  }];
  const { window, document } = boot({ seed: fixture });
  unlockDrawer(window, document, '1234');
  document.querySelector('[data-action="export-backup"]').click();
  const exported = JSON.parse(document.querySelector('#exportText').value);
  const exportedEvent = exported.events.find((e) => e.id === 'evt_future');
  assert.deepEqual(exportedEvent.futureField, { keep: 'me' }, 'unknown object field kept');
  assert.equal(exportedEvent.pinnedBy, 'a later version', 'unknown string field kept');
  document.querySelector('.modal [data-action="close-modal"]').click();

  document.querySelector('#importText').value = JSON.stringify(exported);
  document.querySelector('[data-action="check-import"]').click();
  document.querySelector('[data-action="confirm-import"]').click();
  const saved = stored(window).events.find((e) => e.id === 'evt_future');
  assert.deepEqual(saved.futureField, { keep: 'me' }, 'still there after a second normalization');
  assert.equal(saved.pinnedBy, 'a later version');
  window.close();
});

test('v3 calendar: an empty Next up offers the next month button', () => {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.events = [];
  const { window, document } = boot({ seed: fixture });
  go(window, '/calendar');
  assert.match(text(document.querySelector('.next-up')), /No more events this month/);
  const next = document.querySelector('.next-up [data-action="calendar-next"]');
  assert.ok(next, 'the month button is there');
  assert.equal(next.getAttribute('aria-label'), 'Next month');
  const before = text(document.querySelector('#cal-month-label'));
  next.click();
  assert.notEqual(text(document.querySelector('#cal-month-label')), before, 'it steps the month');
  window.close();
});

test('v3 calendar: a Next up link opens the day with focus on its detail', () => {
  const { window, document } = boot({ seed: calendarFixture() });
  go(window, '/calendar');
  const row = document.querySelector('.next-up-row');
  assert.ok(row, 'a next up row');
  row.click();
  assert.equal(document.activeElement, document.querySelector('#calendar-detail-title'), 'focus lands on the day detail');
  window.close();
});

test('v3 calendar: count stamps describe the shown month', () => {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.events = [
    { id: 'evt_dec', title: 'December one', date: CAL_YEAR + '-12-17', category: 'sleigh', icon: '🛷', recurring: false },
    { id: 'evt_nov', title: 'November one', date: CAL_YEAR + '-11-30', category: 'mail', icon: '✉️', recurring: false },
    { id: 'evt_jan', title: 'January one', date: (CAL_YEAR + 1) + '-01-02', category: 'star', icon: '⭐', recurring: false }
  ];
  const { window, document } = boot({ seed: fixture });
  assert.equal(text(document.querySelector('.panel-events .panel-note')), '1 pinned', 'the board counts the shown month, not the whole store');
  go(window, '/calendar');
  assert.equal(text(document.querySelector('.calendar-sheet .panel-meta')), '1 EVENTS PINNED');
  window.close();
});

test('v3 boot: an all-retired saved ledger is repaired on boot, not only on import', () => {
  const fixture = v2Fixture();
  fixture.settings.seedsApplied = true;
  fixture.members.forEach((m) => { m.archivedAt = '2026-12-10T00:00:00.000Z'; m.archivedBy = 'grown-up'; });
  const { window, document } = boot({ seed: fixture });
  const saved = stored(window);
  assert.equal(saved.members.filter((m) => !m.archivedAt).length, 1, 'exactly one page is active after boot');
  assert.equal(saved.members.filter((m) => m.archivedAt).length, fixture.members.length - 1, 'the retired pages stay retired');
  assert.match(text(document.querySelector('.toast')), /kept one page active/);
  assert.ok(document.querySelector('.member-card'), 'the board has a member');
  window.close();
});

/* --------------------------------------------------- v4: backfill, Santa Security */

test('v4 backfill: 48 letters, 16 per member, numbered in order with consistent scores and statuses', () => {
  const { window, document, jsdomErrors } = boot();
  const saved = stored(window);

  assert.equal(saved.settings.seedVersion, SEED_VERSION);
  assert.equal(saved.reports.length, 48, 'sixteen days for three members');
  const members = saved.members.filter((m) => ['You', 'Mongo', 'Sophie'].includes(m.name));
  assert.equal(members.length, 3);
  members.forEach((m) => {
    const mine = saved.reports.filter((r) => r.memberId === m.id);
    assert.equal(mine.length, 16, m.name + ' has one letter a day');
    assert.equal(new Set(mine.map((r) => r.number)).size, 16, 'numbers are unique');
    const expected = Math.min(100, Math.max(0, 50 + mine.reduce((sum, r) => sum + r.scoreDelta, 0)));
    assert.equal(m.score, expected, m.name + ' rating matches the filed letters');
    assert.equal(mine.reduce((sum, r) => sum + r.tasks.length, 0) > 0, true, 'letters carry real deeds');
  });
  const sophie = saved.members.find((m) => m.name === 'Sophie');
  assert.ok(sophie.openKnot, 'the last Sophie knot is still open');
  assert.equal(sophie.openKnot.note, 'Chewed the new ribbon on the archive shelf');
  assert.equal(saved.members.find((m) => m.name === 'Mongo').openKnot, null, 'Mongo\'s knots were all mended');
  assert.equal(saved.members.find((m) => m.name === 'You').openKnot, null, 'the kid\'s knots were all mended');

  const numbers = saved.reports.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => r.number);
  assert.deepEqual(numbers, Array.from({ length: 48 }, (_, i) => 'NPC-' + YEAR + '-' + String(i + 1).padStart(4, '0')), 'NPC-YYYY-0001 onward, in order');
  assert.equal(saved.reportSeq, 48);
  assert.ok(saved.reports.every((r) => new Date(r.createdAt).getMonth() === 11 && new Date(r.createdAt).getDate() <= 16), 'December 1-16 only; today stays open');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, 48);
  assert.ok(saved.reports.every((r) => ['snowball', 'snowflake', 'flower'].includes(r.elfId)), 'signed by the elf clerks');
  assert.ok(saved.reports.every((r) => r.comment.length > 0), 'every letter has a comment');

  go(window, '/');
  const chips = [...document.querySelectorAll('.member-card')].map((c) => text(c.querySelector('.chip')));
  assert.ok(chips.includes('Untangling'), 'an open knot shows Untangling tinsel');
  assert.ok(chips.includes('Nice'));
  assert.equal(document.querySelector('.waiting-strip'), null, 'every member has letters');

  go(window, '/archive');
  assert.equal(document.querySelectorAll('.report-row').length, 48, 'the archive lists every letter');
  assert.equal(document.querySelectorAll('.archive-month').length, 1, 'one December shelf');
  const mongoChip = [...document.querySelectorAll('.filter-chip')].find((chip) => /Mongo/.test(text(chip)));
  assert.ok(mongoChip, 'the archive filters by member');
  mongoChip.click();
  assert.equal(document.querySelectorAll('.report-row').length, 16, 'the filter narrows to Mongo\'s sixteen days');
  assert.deepEqual(jsdomErrors, []);
  window.close();
});

test('v4 backfill: the next filed report continues after the seeded sequence', async () => {
  const { window, document } = boot();
  fileReport(window, document, { deedIds: ['kid-help'] });
  await sealAndWait(window, document);
  const saved = stored(window);
  const filed = saved.reports[saved.reports.length - 1];
  assert.equal(filed.number, 'NPC-' + YEAR + '-0049', 'the sequence continues, no collision');
  assert.equal(saved.reportSeq, 49);
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, 49, 'every number is unique');
  window.close();
});

test('v4 backfill: both dogs get four wishes and the calendar gains lived-in past events', () => {
  const { window, document } = boot();
  const saved = stored(window);
  const mongo = saved.members.find((m) => m.name === 'Mongo');
  const sophie = saved.members.find((m) => m.name === 'Sophie');
  [mongo, sophie].forEach((dog) => {
    const wishes = saved.wishes.filter((w) => w.memberId === dog.id);
    assert.equal(wishes.length, 4, dog.name + ' has four wishes');
    assert.ok(wishes.some((w) => w.status === 'wished'), 'a wished wish');
    assert.ok(wishes.some((w) => w.status === 'received'), 'a received wish');
    assert.ok(wishes.every((w) => w.text.length > 3));
  });
  const kid = saved.members.find((m) => m.kind === 'kid');
  assert.equal(saved.wishes.filter((w) => w.memberId === kid.id).length, 0, 'the child\'s registry is untouched');

  go(window, '/member/' + mongo.id);
  assert.equal(document.querySelectorAll('.wish-item').length, 4, 'the dog page renders all four');

  const past = saved.events.filter((e) => e.id.startsWith('evt_seed_past_'));
  assert.ok(past.length >= 12, 'at least twelve more past events');
  const categories = new Set(past.map((e) => e.category));
  ['workshop', 'sleigh', 'kitchen', 'reindeer', 'mischief', 'weather', 'celebration'].forEach((category) => {
    assert.ok(categories.has(category), 'category ' + category);
  });
  assert.ok(past.every((e) => {
    const d = new Date(e.date + 'T12:00:00');
    return d.getMonth() === 11 && d.getDate() <= 16;
  }), 'all extra events land December 1-16');
  assert.ok(past.every((e) => e.seeded === true));

  go(window, '/calendar?day=' + MONTH_DAY(5));
  assert.ok(document.querySelectorAll('.cal-detail .event-card').length >= 1, 'a past day shows its events');
  window.close();
});

test('v4 backfill: an existing ledger gets it exactly once; reload and export/import never duplicate', async () => {
  const { window, document, jsdomErrors } = boot({ seed: v2Backup() });
  let saved = stored(window);
  assert.equal(saved.settings.seedVersion, SEED_VERSION);
  assert.equal(saved.reports.length, 49, 'one old letter plus 48 seeded');
  assert.equal(saved.wishes.length, 9, 'one old wish plus eight dog wishes');
  assert.equal(saved.events.length, 32, 'the base calendar plus the past events');
  assert.equal(saved.reportSeq, 89, 'the counter continues past the seeded numbers');
  assert.ok(saved.reports.find((r) => r.number === 'NPC-' + YEAR + '-0041'), 'the old letter is kept');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, saved.reports.length);

  const raw = window.localStorage.getItem(KEY);
  window.close();
  const reloaded = boot({ seed: raw });
  saved = stored(reloaded.window);
  assert.equal(saved.reports.length, 49, 'reload does not duplicate');
  assert.equal(saved.wishes.length, 9);
  assert.equal(saved.events.length, 32);

  unlockDrawer(reloaded.window, reloaded.document, '1234');
  reloaded.document.querySelector('[data-action="export-backup"]').click();
  const exported = reloaded.document.querySelector('#exportText').value;
  reloaded.document.querySelector('.modal [data-action="close-modal"]').click();
  reloaded.document.querySelector('#importText').value = exported;
  reloaded.document.querySelector('[data-action="check-import"]').click();
  reloaded.document.querySelector('[data-action="confirm-import"]').click();
  saved = stored(reloaded.window);
  assert.equal(saved.reports.length, 49, 'export/import does not duplicate');
  assert.equal(saved.wishes.length, 9);
  assert.equal(saved.events.length, 32);

  fileReport(reloaded.window, reloaded.document, { deedIds: ['kid-help'] });
  await sealAndWait(reloaded.window, reloaded.document);
  saved = stored(reloaded.window);
  assert.equal(saved.reports[saved.reports.length - 1].number, 'NPC-' + YEAR + '-0090', 'the next report follows the seeds');
  assert.deepEqual(jsdomErrors, []);
  reloaded.window.close();
});

test('v4 backfill: outside December it seeds the last December, never a future date (V4-W1-QA Low)', () => {
  const realYear = new Date().getFullYear();
  const { window } = boot({ beforeParse(win) { freezeDate(win, realYear + 1, 0, 15); } });
  const saved = stored(window);
  const today = new Date(realYear + 1, 0, 15, 12);
  assert.equal(saved.settings.seedVersion, SEED_VERSION, 'the complete window is flagged');
  assert.equal(saved.reports.length, 48, 'the full Dec 1-16 window is written');
  assert.ok(saved.reports.every((r) => new Date(r.createdAt) < today), 'no letter is in the future');
  assert.ok(saved.reports.every((r) => new Date(r.createdAt).getFullYear() === realYear && new Date(r.createdAt).getMonth() === 11), 'December of the year that just passed');
  assert.deepEqual(
    saved.reports.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => r.number),
    Array.from({ length: 48 }, (_, i) => 'NPC-' + realYear + '-' + String(i + 1).padStart(4, '0')),
    'numbers follow the seeded window year'
  );
  assert.ok(saved.events.filter((e) => e.id.startsWith('evt_seed_past_')).every((e) => new Date(e.date + 'T12:00:00') < today), 'no event is in the future');
  window.close();
});

test('v4 backfill: mid-December seeds only the days already past and finishes on a later open', () => {
  const realYear = new Date().getFullYear();
  const first = boot({ beforeParse(win) { freezeDate(win, realYear, 11, 5); } });
  let saved = stored(first.window);
  const days = (s) => [...new Set(s.reports.map((r) => new Date(r.createdAt).getDate()))].sort((a, b) => a - b);
  assert.equal(saved.settings.seedVersion, 0, 'the flag waits for the rest of the window');
  assert.deepEqual(days(saved), [1, 2, 3, 4], 'only Dec 1-4; today stays open');
  const raw = first.window.localStorage.getItem(KEY);
  first.window.close();

  const second = boot({ seed: raw, beforeParse(win) { freezeDate(win, realYear, 11, 10); } });
  saved = stored(second.window);
  assert.deepEqual(days(saved), [1, 2, 3, 4, 5, 6, 7, 8, 9], 'the later open fills Dec 5-9');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, saved.reports.length, 'no duplicate letters');
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, saved.reports.length, 'no duplicate numbers');
  second.window.close();
});

test('v4 copy: Santa Security replaces every user-facing grown-up label', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  const visible = () => text(document.querySelector('.site')) + ' ' + text(document.querySelector('#modalRoot'));
  ['/', '/archive', '/compose', '/member/mem_mongo'].forEach((route) => {
    go(window, route);
    assert.doesNotMatch(visible(), /grown[- ]?ups?/i, 'no grown-up copy on ' + route);
  });
  const keyhole = document.querySelector('.keyhole');
  assert.match(text(keyhole), /Santa Security/);
  go(window, '/grownups');
  assert.match(text(document.querySelector('.pin-card')), /Santa Security only/);
  assert.doesNotMatch(text(document.querySelector('.pin-card')), /grown[- ]?ups?/i);
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  assert.match(text(document.querySelector('[data-view="grownups"]')), /The Santa Security Drawer/);
  assert.match(text(document.querySelector('[data-view="grownups"]')), /Private · Santa Security/);
  window.close();
});

test('v3 console: a recurring event is listed once in the upcoming feeds', () => {
  const fixture = calendarFixture();
  const soon = new Date();
  soon.setDate(soon.getDate() + 40);
  const key = soon.getFullYear() + '-' + String(soon.getMonth() + 1).padStart(2, '0') + '-' + String(soon.getDate()).padStart(2, '0');
  fixture.events.push({ id: 'evt_future_recurring', title: 'Zebra parade', date: key, category: 'star', icon: '⭐', recurring: true });
  const { window, document } = boot({ seed: fixture });
  const titles = [...document.querySelectorAll('.panel-events .feed-title')].map(text);
  assert.ok(titles.includes('Zebra parade'), 'the future recurring event is listed');
  assert.equal(new Set(titles).size, titles.length, 'no event is listed twice: ' + titles.join(' | '));
  window.close();
});
