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
const SEED_VERSION = 2;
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
   test process keeps the real one for its own assertions. Returns a setter so
   a test can move the frozen clock (e.g. to the next day) without rebooting. */
function freezeDate(win, y, m, d, hour) {
  const RealDate = win.Date;
  let fixed = new RealDate(y, m, d, hour === undefined ? 12 : hour, 0, 0).getTime();
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  }
  win.Date = FixedDate;
  return (ny, nm, nd, nhour) => {
    fixed = new RealDate(ny, nm, nd, nhour === undefined ? 12 : nhour, 0, 0).getTime();
  };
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

/* Make every localStorage write throw, like a full mailbag or private mode. */
function blockWrites(window) {
  const proto = window.Storage.prototype;
  const original = proto.setItem;
  const block = () => {
    proto.setItem = function () { throw new window.DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  };
  block();
  return { block, restore() { proto.setItem = original; } };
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
  assert.match(text(document.querySelector('#sleeps')), /sleeps? until Christmas|Tonight is the night|Merry Christmas/);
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
  const { window, document } = boot({ seed: legacyRaw, beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });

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

  assert.equal(saved.reports.length, 52, 'the old report is kept and the backfilled letters join it');
  const legacyReport = saved.reports.find((r) => r.legacy);
  assert.ok(legacyReport, 'old report becomes a legacy letter');
  assert.match(legacyReport.number, /^NPC-\d{4}-L01$/);
  assert.equal(legacyReport.legacyLetter.crew[0].name, 'Mongo');
  assert.equal(saved.reports.filter((r) => r.id.startsWith('rep_seed_')).length, 51, 'the backfill is seeded once');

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
  const { window, document } = boot();

  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  const storage = blockWrites(window);
  const before = window.localStorage.getItem(KEY);

  document.querySelector('[data-action="add-wish"]').click();
  document.querySelector('#wishText').value = 'A wish that must not vanish';
  submit(window, document.querySelector('form[data-form="wish"]'));

  const banner = document.querySelector('#saveError');
  assert.equal(banner.hidden, false, 'save failure is visible');
  assert.match(text(banner), /mailbag is full/i);
  assert.equal(window.localStorage.getItem(KEY), before, 'nothing was written');

  storage.restore();
  document.querySelector('[data-action="retry-save"]').click();
  assert.equal(document.querySelector('#saveError').hidden, true, 'banner clears after a successful retry');
  const saved = stored(window);
  assert.ok(saved.wishes.find((w) => w.text === 'A wish that must not vanish'), 'the in-memory change is saved on retry');
});

test('DEF-01: a failed wish save keeps the form open, never toasts success, and retries', () => {
  const { window, document } = boot();
  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  const storage = blockWrites(window);
  const wishesBefore = stored(window).wishes.length;

  document.querySelector('[data-action="add-wish"]').click();
  document.querySelector('#wishText').value = 'A wish that must not vanish';
  submit(window, document.querySelector('form[data-form="wish"]'));

  const form = document.querySelector('form[data-form="wish"]');
  assert.ok(form, 'the wish form stays open after a failed save');
  assert.equal(document.querySelector('#wishText').value, 'A wish that must not vanish', 'the typed wish is preserved');
  assert.doesNotMatch(text(document.querySelector('#toastRegion')), /Wish put on the registry/, 'no success toast');
  assert.equal(document.querySelector('#saveError').hidden, false, 'the mailbag recovery UI is shown');
  assert.equal(stored(window).wishes.length, wishesBefore, 'nothing reached the device');

  storage.restore();
  document.querySelector('[data-action="retry-save"]').click();
  const saved = stored(window);
  const retried = saved.wishes.filter((w) => w.text === 'A wish that must not vanish');
  assert.equal(retried.length, 1, 'the in-memory wish is saved once');
  assert.equal(document.querySelector('#saveError').hidden, true);

  /* Submitting the still-open form again updates that wish, never duplicates it. */
  document.querySelector('#wishText').value = 'A wish that must not vanish twice';
  submit(window, document.querySelector('form[data-form="wish"]'));
  const after = stored(window).wishes.filter((w) => w.id === retried[0].id);
  assert.equal(after.length, 1, 'no duplicate wish after the retry');
  assert.equal(after[0].text, 'A wish that must not vanish twice', 'the follow-up edit is applied to the retried wish');
});

test('DEF-01: a failed member save keeps the sheet open and saves on retry', () => {
  const { window, document } = boot();
  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  const storage = blockWrites(window);

  document.querySelector('[data-action="add-member"]').click();
  document.querySelector('#memberName').value = 'Tinsel';
  submit(window, document.querySelector('form[data-form="member"]'));

  assert.ok(document.querySelector('form[data-form="member"]'), 'the member sheet stays open after a failed save');
  assert.equal(document.querySelector('#memberName').value, 'Tinsel', 'the typed name is preserved');
  assert.doesNotMatch(text(document.querySelector('#toastRegion')), /new member joined/i, 'no success toast');
  assert.equal(document.querySelector('#saveError').hidden, false, 'the mailbag recovery UI is shown');

  storage.restore();
  document.querySelector('[data-action="retry-save"]').click();
  assert.ok(stored(window).members.find((m) => m.name === 'Tinsel'), 'the in-memory member is saved on retry');
});

test('DEF-01: a failed PIN save does not open the drawer and persists on retry', () => {
  const { window, document } = boot();
  go(window, '/grownups');
  const storage = blockWrites(window);

  pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');

  assert.ok(document.querySelector('form[data-form="pin-set"]'), 'the PIN sheet stays open after a failed save');
  assert.doesNotMatch(text(document.querySelector('#toastRegion')), /brass drawer is open/i, 'no success toast');
  assert.equal(document.querySelector('#saveError').hidden, false, 'the mailbag recovery UI is shown');

  storage.restore();
  document.querySelector('[data-action="retry-save"]').click();
  assert.equal(stored(window).settings.grownUpPin, '1234', 'the in-memory PIN is saved on retry');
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
  const { window } = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  let saved = stored(window);
  assert.equal(saved.events.length, 34, 'the V3-UXR-01 December set plus the past events through Dec 17 is pinned');
  assert.equal(saved.settings.seedsApplied, true);
  assert.equal(saved.events.filter((e) => e.recurring).length, 11, 'yearly events recur, 2026-only ones do not');
  assert.ok(saved.events.every((e) => e.seeded === true));

  const raw = window.localStorage.getItem(KEY);
  window.close();
  const again = boot({ seed: raw, beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  assert.equal(stored(again.window).events.length, 34, 'a reload does not duplicate the seeds');

  unlockDrawer(again.window, again.document, '1234');
  again.document.querySelector('.drawer-event[data-event-id="evt_seed_01"] [data-action="remove-event"]').click();
  again.document.querySelector('[data-action="remove-event-confirm"]').click();
  assert.equal(stored(again.window).events.length, 33, 'a seeded event can be removed');

  const afterRemove = again.window.localStorage.getItem(KEY);
  again.window.close();
  const third = boot({ seed: afterRemove, beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  assert.equal(stored(third.window).events.length, 33, 'removed seeds do not come back');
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

test('v5 backfill: on Dec 18 every member has 17 letters, numbered in order with consistent scores and statuses', () => {
  const { window, document, jsdomErrors } = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const saved = stored(window);

  assert.equal(saved.settings.seedVersion, 0, 'the flag waits for the season to end');
  assert.equal(saved.reports.length, 51, 'seventeen days for three members');
  const members = saved.members.filter((m) => ['You', 'Mongo', 'Sophie'].includes(m.name));
  assert.equal(members.length, 3);
  members.forEach((m) => {
    const mine = saved.reports.filter((r) => r.memberId === m.id);
    assert.equal(mine.length, 17, m.name + ' has one letter a day');
    assert.equal(new Set(mine.map((r) => r.number)).size, 17, 'numbers are unique');
    const expected = Math.min(100, Math.max(0, 50 + mine.reduce((sum, r) => sum + r.scoreDelta, 0)));
    assert.equal(m.score, expected, m.name + ' rating matches the filed letters');
    assert.equal(mine.reduce((sum, r) => sum + r.tasks.length, 0) > 0, true, 'letters carry real deeds');
  });
  /* Dec 17 mends Sophie\'s day-16 ribbon knot, so the board starts the last week clean. */
  assert.equal(saved.members.find((m) => m.name === 'Sophie').openKnot, null, 'Sophie\'s ribbon knot was mended on Dec 17');
  assert.equal(saved.members.find((m) => m.name === 'Mongo').openKnot, null, 'Mongo\'s knots were all mended');
  assert.equal(saved.members.find((m) => m.name === 'You').openKnot, null, 'the kid\'s knots were all mended');

  const numbers = saved.reports.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => r.number);
  assert.deepEqual(numbers, Array.from({ length: 51 }, (_, i) => 'NPC-' + YEAR + '-' + String(i + 1).padStart(4, '0')), 'NPC-YYYY-0001 onward, in order');
  assert.equal(saved.reportSeq, 51);
  assert.ok(saved.reports.every((r) => new Date(r.createdAt).getMonth() === 11 && new Date(r.createdAt).getDate() <= 17), 'December 1-17 only; today stays open');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, 51);
  assert.ok(saved.reports.every((r) => ['snowball', 'snowflake', 'flower'].includes(r.elfId)), 'signed by the elf clerks');
  assert.ok(saved.reports.every((r) => r.comment.length > 0), 'every letter has a comment');

  go(window, '/');
  const chips = [...document.querySelectorAll('.member-card')].map((c) => text(c.querySelector('.chip')));
  assert.deepEqual(chips, ['Nice', 'Nice', 'Nice'], 'no knot is open on Dec 18');
  assert.equal(document.querySelector('.waiting-strip'), null, 'every member has letters');

  go(window, '/archive');
  assert.equal(document.querySelectorAll('.report-row').length, 50, 'the archive lists the first page of letters');
  assert.equal(document.querySelectorAll('.archive-month').length, 1, 'one December shelf');
  const mongoChip = [...document.querySelectorAll('.filter-chip')].find((chip) => /Mongo/.test(text(chip)));
  assert.ok(mongoChip, 'the archive filters by member');
  mongoChip.click();
  assert.equal(document.querySelectorAll('.report-row').length, 17, 'the filter narrows to Mongo\'s seventeen days');
  assert.deepEqual(jsdomErrors, []);
  window.close();
});

test('v4 backfill: the next filed report continues after the seeded sequence', async () => {
  const { window, document } = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  fileReport(window, document, { deedIds: ['kid-help'] });
  await sealAndWait(window, document);
  const saved = stored(window);
  const filed = saved.reports[saved.reports.length - 1];
  assert.equal(filed.number, 'NPC-' + YEAR + '-0052', 'the sequence continues, no collision');
  assert.equal(saved.reportSeq, 52);
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, 52, 'every number is unique');
  window.close();
});

test('v4 backfill: both dogs get four wishes and the calendar gains lived-in past events', () => {
  const { window, document } = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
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
    return d.getMonth() === 11 && d.getDate() <= 17;
  }), 'all extra events land December 1-17');
  assert.ok(past.every((e) => e.seeded === true));

  go(window, '/calendar?day=' + MONTH_DAY(5));
  assert.ok(document.querySelectorAll('.cal-detail .event-card').length >= 1, 'a past day shows its events');
  window.close();
});

test('v4 backfill: an existing ledger gets it exactly once; reload and export/import never duplicate', async () => {
  const freeze = { beforeParse(win) { freezeDate(win, YEAR, 11, 18); } };
  const { window, document, jsdomErrors } = boot({ seed: v2Backup(), beforeParse: freeze.beforeParse });
  let saved = stored(window);
  assert.equal(saved.settings.seedVersion, 0, 'mid-season the rolling window stays open');
  assert.equal(saved.reports.length, 52, 'one old letter plus 51 seeded');
  assert.equal(saved.wishes.length, 9, 'one old wish plus eight dog wishes');
  assert.equal(saved.events.length, 34, 'the base calendar plus the past events');
  assert.equal(saved.reportSeq, 92, 'the counter continues past the seeded numbers');
  assert.ok(saved.reports.find((r) => r.number === 'NPC-' + YEAR + '-0041'), 'the old letter is kept');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, saved.reports.length);

  const raw = window.localStorage.getItem(KEY);
  window.close();
  const reloaded = boot({ seed: raw, beforeParse: freeze.beforeParse });
  saved = stored(reloaded.window);
  assert.equal(saved.reports.length, 52, 'reload does not duplicate');
  assert.equal(saved.wishes.length, 9);
  assert.equal(saved.events.length, 34);

  unlockDrawer(reloaded.window, reloaded.document, '1234');
  reloaded.document.querySelector('[data-action="export-backup"]').click();
  const exported = reloaded.document.querySelector('#exportText').value;
  reloaded.document.querySelector('.modal [data-action="close-modal"]').click();
  reloaded.document.querySelector('#importText').value = exported;
  reloaded.document.querySelector('[data-action="check-import"]').click();
  reloaded.document.querySelector('[data-action="confirm-import"]').click();
  saved = stored(reloaded.window);
  assert.equal(saved.reports.length, 52, 'export/import does not duplicate');
  assert.equal(saved.wishes.length, 9);
  assert.equal(saved.events.length, 34);

  fileReport(reloaded.window, reloaded.document, { deedIds: ['kid-help'] });
  await sealAndWait(reloaded.window, reloaded.document);
  saved = stored(reloaded.window);
  assert.equal(saved.reports[saved.reports.length - 1].number, 'NPC-' + YEAR + '-0093', 'the next report follows the seeds');
  assert.deepEqual(jsdomErrors, []);
  reloaded.window.close();
});

test('v4 backfill: outside December it seeds the last December in full, never a future date (V4-W1-QA Low)', () => {
  const realYear = new Date().getFullYear();
  const { window } = boot({ beforeParse(win) { freezeDate(win, realYear + 1, 0, 15); } });
  const saved = stored(window);
  const today = new Date(realYear + 1, 0, 15, 12);
  assert.equal(saved.settings.seedVersion, SEED_VERSION, 'the complete window is flagged');
  assert.equal(saved.reports.length, 72, 'the full Dec 1-24 window is written');
  assert.ok(saved.reports.every((r) => new Date(r.createdAt) < today), 'no letter is in the future');
  assert.ok(saved.reports.every((r) => new Date(r.createdAt).getFullYear() === realYear && new Date(r.createdAt).getMonth() === 11), 'December of the year that just passed');
  assert.deepEqual(
    saved.reports.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => r.number),
    Array.from({ length: 72 }, (_, i) => 'NPC-' + realYear + '-' + String(i + 1).padStart(4, '0')),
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
  assert.equal(saved.settings.seedVersion, 0, 'still not final on Dec 10');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, saved.reports.length, 'no duplicate letters');
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, saved.reports.length, 'no duplicate numbers');
  second.window.close();
});

/* --------------------------------------------------------- v5: rolling window */

const seedDays = (saved) => [...new Set(saved.reports.map((r) => new Date(r.createdAt).getDate()))].sort((a, b) => a - b);
const memberLetters = (saved, name) => {
  const member = saved.members.find((m) => m.name === name);
  return saved.reports.filter((r) => r.memberId === member.id);
};

test('v5 backfill: a Dec 19 boot after Dec 18 adds exactly one day per member, no duplicates', () => {
  const first = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const raw = first.window.localStorage.getItem(KEY);
  first.window.close();

  const second = boot({ seed: raw, beforeParse(win) { freezeDate(win, YEAR, 11, 19); } });
  const saved = stored(second.window);
  assert.equal(saved.settings.seedVersion, 0, 'the season is still rolling');
  assert.equal(saved.reports.length, 54, 'eighteen days for three members');
  ['You', 'Mongo', 'Sophie'].forEach((name) => {
    const mine = memberLetters(saved, name);
    assert.equal(mine.length, 18, name + ' has Dec 1-18');
    assert.deepEqual([...new Set(mine.map((r) => new Date(r.createdAt).getDate()))].sort((a, b) => a - b), Array.from({ length: 18 }, (_, i) => i + 1));
  });
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, 54, 'stable ids: no duplicate letters');
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, 54, 'no duplicate numbers');
  assert.equal(saved.reportSeq, 54);
  assert.equal(new Set(saved.events.map((e) => e.id)).size, saved.events.length, 'no duplicate events');
  assert.equal(new Set(saved.wishes.map((w) => w.id)).size, saved.wishes.length, 'no duplicate wishes');

  /* The rolling path lands on the same page as a one-shot Dec 19 boot. */
  const oneShot = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 19); } });
  const full = stored(oneShot.window);
  ['You', 'Mongo', 'Sophie'].forEach((name) => {
    const rolling = memberLetters(saved, name).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const fresh = memberLetters(full, name).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    assert.deepEqual(rolling.map((r) => r.number), fresh.map((r) => r.number), name + ' numbering matches a one-shot boot');
    assert.deepEqual(rolling.map((r) => r.tasks.map((t) => t.id)), fresh.map((r) => r.tasks.map((t) => t.id)), name + ' deeds match a one-shot boot');
    assert.equal(memberLetters(saved, name).length, memberLetters(full, name).length);
  });
  assert.deepEqual(saved.members.map((m) => m.openKnot), full.members.map((m) => m.openKnot), 'the knot story continues across boots');
  oneShot.window.close();
  second.window.close();
});

test('v5 backfill: an old mid-December ledger (seedVersion 1, letters through Dec 16) upgrades once', () => {
  /* Build the old build's ledger: Dec 1-16 written, then the premature flag. */
  const old = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 17); } });
  const oldSaved = stored(old.window);
  assert.equal(oldSaved.reports.length, 48, 'sixteen days per member');
  oldSaved.settings.seedVersion = 1;
  oldSaved.members.forEach((m) => { if (m.openKnot) delete m.openKnot.seeded; });
  const oldRaw = JSON.stringify(oldSaved);
  old.window.close();

  const upgraded = boot({ seed: oldRaw, beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const saved = stored(upgraded.window);
  assert.equal(saved.reports.length, 51, 'three Dec 17 letters join the old 48');
  ['You', 'Mongo', 'Sophie'].forEach((name) => {
    const mine = memberLetters(saved, name);
    assert.equal(mine.length, 17, name + ' has Dec 1-17');
    assert.equal(mine.filter((r) => new Date(r.createdAt).getDate() === 17).length, 1, name + ' gets Dec 17 exactly once');
  });
  assert.equal(saved.reportSeq, 51, 'numbering continues after the old sequence');
  assert.equal(new Set(saved.reports.map((r) => r.id)).size, 51, 'no duplicate ids');
  assert.equal(new Set(saved.reports.map((r) => r.number)).size, 51, 'no duplicate numbers');
  assert.equal(saved.settings.seedVersion, 1, 'not final until the season completes');

  const raw = upgraded.window.localStorage.getItem(KEY);
  upgraded.window.close();
  const reload = boot({ seed: raw, beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const again = stored(reload.window);
  assert.equal(again.reports.length, 51, 'a reload adds nothing');
  assert.equal(again.events.length, saved.events.length, 'no duplicate events');
  assert.equal(again.wishes.length, saved.wishes.length, 'no duplicate wishes');
  reload.window.close();
});

test('v5 backfill: the seed flag becomes final only when Dec 24 is complete', () => {
  const dec24 = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 24); } });
  let saved = stored(dec24.window);
  assert.equal(saved.settings.seedVersion, 0, 'Dec 24 itself stays open');
  assert.equal(saved.reports.length, 69, 'Dec 1-23 for three members');
  assert.deepEqual(seedDays(saved), Array.from({ length: 23 }, (_, i) => i + 1));
  const raw = dec24.window.localStorage.getItem(KEY);
  dec24.window.close();

  const dec25 = boot({ seed: raw, beforeParse(win) { freezeDate(win, YEAR, 11, 25); } });
  saved = stored(dec25.window);
  assert.equal(saved.settings.seedVersion, SEED_VERSION, 'the season is complete');
  assert.equal(saved.reports.length, 72, 'Dec 1-24 for three members');
  assert.deepEqual(seedDays(saved), Array.from({ length: 24 }, (_, i) => i + 1));
  assert.equal(saved.reportSeq, 72);
  const complete = dec25.window.localStorage.getItem(KEY);
  dec25.window.close();

  const dec26 = boot({ seed: complete, beforeParse(win) { freezeDate(win, YEAR, 11, 26); } });
  saved = stored(dec26.window);
  assert.equal(saved.reports.length, 72, 'nothing is added after the season is flagged');
  assert.equal(saved.events.length, 48);
  dec26.window.close();
});

test('v5 backfill: past events, knots and numbering follow the new days', () => {
  const dec18 = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  let saved = stored(dec18.window);
  const pastDates = (s) => s.events.filter((e) => e.id.startsWith('evt_seed_past_')).map((e) => e.date);
  assert.ok(pastDates(saved).includes(MONTH_DAY(17)), 'Dec 17 past events are seeded');
  assert.ok(!pastDates(saved).includes(MONTH_DAY(18)), 'today is never seeded');
  const before = saved.events.length;
  const raw = dec18.window.localStorage.getItem(KEY);
  dec18.window.close();

  const dec24 = boot({ seed: raw, beforeParse(win) { freezeDate(win, YEAR, 11, 24); } });
  saved = stored(dec24.window);
  assert.ok(pastDates(saved).includes(MONTH_DAY(23)), 'Dec 23 past events join later');
  assert.ok(!pastDates(saved).includes(MONTH_DAY(24)), 'Dec 24 is still today');
  assert.ok(saved.events.length > before, 'the calendar keeps growing');
  assert.equal(saved.members.find((m) => m.name === 'Mongo').openKnot.note, 'Counter-surfed the cooling pies', 'the last Mongo knot is open');
  const mongoNumbers = memberLetters(saved, 'Mongo').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => r.number);
  assert.equal(mongoNumbers[mongoNumbers.length - 1], 'NPC-' + YEAR + '-0068', 'Mongo\'s Dec 23 letter continues the shared sequence');
  dec24.window.close();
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

/* ------------------------------------------------------------- v6: magic, season, media */

const MAGIC_KEY = 'north-pole-command-center:magic:v1';

function waitFor(check, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      let value = null;
      try { value = check(); } catch (err) { value = null; }
      if (value) { clearInterval(timer); resolve(value); return; }
      if (Date.now() - started > timeout) { clearInterval(timer); reject(new Error('waitFor timed out')); }
    }, 15);
  });
}

function chooseFile(window, selector, file) {
  const input = window.document.querySelector(selector);
  assert.ok(input, 'file input ' + selector);
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function mediaFile(window, bytes, type, name) {
  return new window.File([new Uint8Array(bytes)], name || 'media', { type });
}

function boxBytes(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  const size = out.length;
  out[0] = (size >>> 24) & 255; out[1] = (size >>> 16) & 255; out[2] = (size >>> 8) & 255; out[3] = size & 255;
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function joinBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part) => { out.set(part, offset); offset += part.length; });
  return out;
}

/* A minimal MP4: ftyp + moov > trak > mdia > hdlr('soun') - it has an audio track. */
function mp4WithAudioTrack() {
  const hdlr = boxBytes('hdlr', new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0x73, 0x6f, 0x75, 0x6e, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  return joinBytes([
    boxBytes('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0])),
    boxBytes('moov', boxBytes('trak', boxBytes('mdia', hdlr)))
  ]);
}

function openEventForm(window, document, title) {
  go(window, '/grownups');
  if (document.querySelector('form[data-form="pin-set"]')) pinFormSubmit(window, document, 'form[data-form="pin-set"]', '1234');
  else pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  document.querySelector('[data-action="add-event"]').click();
  const form = document.querySelector('form[data-form="event"]');
  assert.ok(form, 'the event sheet is open');
  form.elements.eventTitle.value = title || 'A media event';
  form.elements.eventDate.value = YEAR + '-12-18';
  form.elements.eventCategory.value = 'sleigh';
  return form;
}

test('v6 magic: kept in its own store, reset quietly, and never in the ledger', () => {
  const payload = JSON.stringify({
    schemaVersion: 1, app: 'north-pole-reporting-center-magic',
    dispatch: { lastDay: '2026-12-18', caught: true },
    eggs: { chimney: '2026-12-18', keyhole: 'once' },
    seen: { confetti: '2026-12-25' }
  });
  const first = boot({ seed: bareLedger(), beforeParse(win) { win.localStorage.setItem(MAGIC_KEY, payload); } });
  assert.equal(first.window.localStorage.getItem(MAGIC_KEY), payload, 'a valid magic store is left alone');
  assert.doesNotMatch(first.window.localStorage.getItem(KEY), /dispatch|"eggs"|"seen"/, 'the ledger never carries magic');
  assert.doesNotMatch(first.window.localStorage.getItem(KEY), /north-pole-reporting-center-magic/, 'the magic app id never leaks into the ledger');
  first.window.close();

  const second = boot({ seed: bareLedger(), beforeParse(win) { win.localStorage.setItem(MAGIC_KEY, '{ this is not magic'); } });
  const reset = JSON.parse(second.window.localStorage.getItem(MAGIC_KEY));
  assert.equal(reset.schemaVersion, 1);
  assert.equal(reset.app, 'north-pole-reporting-center-magic');
  assert.deepEqual(reset.eggs, {});
  assert.deepEqual(reset.dispatch, { lastDay: null, caught: false });
  assert.deepEqual(second.jsdomErrors, [], 'the reset is quiet - no error reaches the page');
  second.window.close();
});

test('v6 season: the real date and hour drive the mood data attributes', () => {
  const cases = [
    { when: [2026, 11, 1, 12], season: 'advent', part: 'day', week: '1', sleeps: 24 },
    { when: [2026, 11, 24, 22], season: 'eve', part: 'night', week: '4', sleeps: 1 },
    { when: [2026, 11, 25, 9], season: 'christmas', part: 'day', week: '4', sleeps: 0 },
    { when: [2026, 11, 26, 8], season: 'thanks', part: 'day', week: '4', sleeps: 364 },
    { when: [2027, 0, 2, 18], season: 'new-year', part: 'dusk', week: '0', sleeps: 357 },
    { when: [2027, 5, 10, 6], season: 'quiet', part: 'dawn', week: '0' }
  ];
  cases.forEach((c) => {
    const { window, document } = boot({ beforeParse(win) { freezeDate(win, c.when[0], c.when[1], c.when[2], c.when[3]); } });
    const root = document.documentElement;
    const label = ' for ' + c.when.join('-');
    assert.equal(root.getAttribute('data-season'), c.season, 'season' + label);
    assert.equal(root.getAttribute('data-part'), c.part, 'part of day' + label);
    assert.equal(root.getAttribute('data-advent-week'), c.week, 'advent week' + label);
    if (c.sleeps !== undefined) assert.equal(root.getAttribute('data-sleeps'), String(c.sleeps), 'sleeps' + label);
    assert.ok(root.getAttribute('data-moon'), 'moon phase' + label);
    assert.ok(['snowball', 'snowflake', 'flower'].includes(root.getAttribute('data-elf')), 'elf of the day' + label);
    window.close();
  });
});

test('v6 media: unsupported and oversize files are refused and the event keeps its words', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'No picture event');
  const status = () => text(document.querySelector('[data-media-status]'));

  chooseFile(window, '#eventMediaFile', mediaFile(window, 512, 'application/pdf', 'note.pdf'));
  await waitFor(() => /cannot be shown/.test(status()));
  chooseFile(window, '#eventMediaFile', mediaFile(window, 900 * 1024, 'image/png', 'huge.png'));
  await waitFor(() => /800 KB/.test(status()));
  chooseFile(window, '#eventMediaFile', mediaFile(window, 2 * 1024 * 1024, 'image/gif', 'huge.gif'));
  await waitFor(() => /1.5 MB/.test(status()));
  chooseFile(window, '#eventMediaFile', mediaFile(window, 9 * 1024 * 1024, 'video/mp4', 'long.mp4'));
  await waitFor(() => /8 MB/.test(status()));

  submit(window, form);
  const saved = stored(window).events.find((e) => e.title === 'No picture event');
  assert.ok(saved, 'the event is still saved');
  assert.ok(!saved.media, 'no refused file is attached');
  window.close();
});

test('v6 media: a picture needs alt text, gets a thumb and a lightbox with restored focus', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'Sleigh with a picture');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 1024, 'image/webp', 'sleigh.webp'));
  await waitFor(() => /Ready/.test(text(document.querySelector('[data-media-status]'))));

  submit(window, form);
  assert.match(text(document.querySelector('#eventError')), /alt text/i, 'alt text is required');
  assert.ok(document.querySelector('form[data-form="event"]'), 'the sheet stays open');

  form.elements.eventMediaAlt.value = 'A sleigh by the workshop';
  submit(window, form);
  const saved = await waitFor(() => stored(window).events.find((e) => e.title === 'Sleigh with a picture' && e.media));
  assert.equal(saved.media.kind, 'image');
  assert.equal(saved.media.alt, 'A sleigh by the workshop');
  assert.ok(saved.media.bytes > 0);
  assert.ok(!saved.media.embedded, 'the ledger keeps a reference, not the picture');
  assert.ok(JSON.stringify(saved.media).length < 1024, 'the reference is small');

  go(window, '/calendar?day=' + YEAR + '-12-18');
  const thumb = document.querySelector('.media-thumb');
  assert.ok(thumb, 'the event card shows a thumbnail button');
  assert.match(thumb.getAttribute('aria-label'), /Open picture for Sleigh with a picture/);
  thumb.focus();
  thumb.click();
  const dialog = document.querySelector('.modal [data-media-lightbox]');
  assert.ok(dialog, 'the lightbox opens');
  assert.match(text(dialog), /A sleigh by the workshop/);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(document.querySelector('.modal'), null, 'Escape closes it');
  assert.equal(document.activeElement, thumb, 'focus returns to the thumbnail');
  window.close();
});

test('v6 media: a video with an audio track needs captions, and a video needs a caption', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'A talking video');
  const status = () => text(document.querySelector('[data-media-status]'));
  const clip = mp4WithAudioTrack();

  chooseFile(window, '#eventMediaFile', new window.File([clip], 'clip.mp4', { type: 'video/mp4' }));
  await waitFor(() => /has sound/.test(status()));

  document.querySelector('#eventMediaVtt').value = 'WEBVTT\n\n00:00.000 --> 00:02.000\nA sleigh bell rings.';
  chooseFile(window, '#eventMediaFile', new window.File([clip], 'clip.mp4', { type: 'video/mp4' }));
  await waitFor(() => /Ready/.test(status()));

  submit(window, form);
  assert.match(text(document.querySelector('#eventError')), /caption/i, 'a video needs a caption');

  form.elements.eventMediaCaption.value = 'A sleigh bell rings';
  submit(window, form);
  const saved = await waitFor(() => stored(window).events.find((e) => e.title === 'A talking video' && e.media));
  assert.equal(saved.media.kind, 'video');
  assert.match(saved.media.captions, /^WEBVTT/);
  window.close();
});

test('v6 backup: media references travel, small pictures can embed, and a missing blob shows a placeholder', async () => {
  const first = boot({ seed: bareLedger() });
  const form = openEventForm(first.window, first.document, 'A picture to back up');
  chooseFile(first.window, '#eventMediaFile', mediaFile(first.window, 1024, 'image/webp', 'small.webp'));
  await waitFor(() => /Ready/.test(text(first.document.querySelector('[data-media-status]'))));
  form.elements.eventMediaAlt.value = 'A tiny picture';
  submit(first.window, form);
  await waitFor(() => stored(first.window).events.find((e) => e.title === 'A picture to back up' && e.media));

  const embed = first.document.querySelector('[data-embed-media]');
  embed.checked = true;
  embed.dispatchEvent(new first.window.Event('change', { bubbles: true }));
  first.document.querySelector('[data-action="export-backup"]').click();
  const field = await waitFor(() => first.document.querySelector('#exportText'));
  const exported = JSON.parse(field.value);
  const withMedia = exported.events.find((e) => e.media);
  assert.match(withMedia.media.embedded, /^data:image\/webp;base64,/);
  assert.ok(!Object.prototype.hasOwnProperty.call(exported, 'magic'), 'a backup never carries magic');
  first.window.close();

  const stripped = JSON.parse(JSON.stringify(exported));
  stripped.events.forEach((e) => { if (e.media) delete e.media.embedded; });
  const second = boot({ seed: bareLedger() });
  go(second.window, '/grownups');
  pinFormSubmit(second.window, second.document, 'form[data-form="pin-set"]', '1234');
  second.document.querySelector('#importText').value = JSON.stringify(stripped);
  second.document.querySelector('[data-action="check-import"]').click();
  assert.match(text(second.document.querySelector('#importStatus')), /This backup looks good/);
  second.document.querySelector('[data-action="confirm-import"]').click();
  go(second.window, '/calendar?day=' + YEAR + '-12-18');
  const missing = await waitFor(() => second.document.querySelector('.media-missing'));
  assert.match(text(missing), /could not be shown/);
  assert.match(text(second.document.querySelector('.event-card')), /A picture to back up/, 'the event text survives');
  second.window.close();
});

test('v6 backup: importing never deletes pictures already on the device, and unused ones clean up', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'An orphan picture');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 1024, 'image/webp', 'orphan.webp'));
  await waitFor(() => /Ready/.test(text(document.querySelector('[data-media-status]'))));
  form.elements.eventMediaAlt.value = 'A picture that will be orphaned';
  submit(window, form);
  await waitFor(() => stored(window).events.find((e) => e.title === 'An orphan picture' && e.media));

  document.querySelector('#importText').value = JSON.stringify(bareLedger());
  document.querySelector('[data-action="check-import"]').click();
  document.querySelector('[data-action="confirm-import"]').click();
  assert.ok(!stored(window).events.some((e) => e.title === 'An orphan picture'), 'the ledger was restored');

  document.querySelector('[data-action="check-orphans"]').click();
  await waitFor(() => /Unused pictures: 1/.test(text(document.querySelector('[data-orphan-list]'))));
  document.querySelector('[data-action="remove-orphans"]').click();
  await waitFor(() => document.querySelector('[data-action="remove-orphans-confirm"]'));
  document.querySelector('[data-action="remove-orphans-confirm"]').click();
  await waitFor(() => !document.querySelector('.modal'));
  document.querySelector('[data-action="check-orphans"]').click();
  await waitFor(() => /No unused pictures/.test(text(document.querySelector('[data-orphan-list]'))));
  window.close();
});

test('v6 media: a full mailbag keeps the sheet open and never claims the picture was saved', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'A picture that cannot be kept');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 1024, 'image/webp', 'small.webp'));
  await waitFor(() => /Ready/.test(text(document.querySelector('[data-media-status]'))));
  form.elements.eventMediaAlt.value = 'A small picture';
  const storage = blockWrites(window);
  submit(window, form);
  await waitFor(() => document.querySelector('#eventError') && !document.querySelector('#eventError').hidden);
  assert.match(text(document.querySelector('#eventError')), /mailbag is full/i);
  assert.ok(document.querySelector('form[data-form="event"]'), 'the sheet stays open');
  assert.doesNotMatch(text(document.querySelector('#toastRegion')), /Pinned|updated/, 'no success is claimed');
  assert.ok(!stored(window).events.some((e) => e.title === 'A picture that cannot be kept'), 'nothing reached the device');
  storage.restore();
  window.close();
});

test('v6 media: a GIF opens in the lightbox with a working Stop control', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'A wiggly GIF');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 2048, 'image/gif', 'wiggle.gif'));
  await waitFor(() => /Ready/.test(text(document.querySelector('[data-media-status]'))));
  form.elements.eventMediaAlt.value = 'A wiggling reindeer';
  submit(window, form);
  await waitFor(() => stored(window).events.find((e) => e.title === 'A wiggly GIF' && e.media));

  go(window, '/calendar?day=' + YEAR + '-12-18');
  const thumb = document.querySelector('.media-thumb');
  assert.match(thumb.getAttribute('aria-label'), /GIF/);
  thumb.click();
  const image = await waitFor(() => document.querySelector('[data-gif-image]'));
  assert.equal(image.alt, 'A wiggling reindeer');
  const stop = document.querySelector('[data-action="stop-gif"]');
  assert.ok(stop, 'a GIF has a Stop control');
  stop.click();
  await waitFor(() => !document.querySelector('[data-gif-image]'));
  assert.equal(document.querySelector('[data-action="stop-gif"]').hidden, true);
  window.close();
});

test('v6 media: a picture can be replaced and removed while the event stays', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  const form = openEventForm(window, document, 'A changing picture');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 1024, 'image/webp', 'first.webp'));
  await waitFor(() => /Ready/.test(text(document.querySelector('[data-media-status]'))));
  form.elements.eventMediaAlt.value = 'The first picture';
  submit(window, form);
  const first = await waitFor(() => stored(window).events.find((e) => e.title === 'A changing picture' && e.media));
  assert.equal(first.media.alt, 'The first picture');

  document.querySelector('[data-action="edit-event"][data-id="' + first.id + '"]').click();
  const edit = document.querySelector('form[data-form="event"]');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 2048, 'image/webp', 'second.webp'));
  await waitFor(() => /Ready/.test(text(document.querySelector('[data-media-status]'))));
  edit.elements.eventMediaAlt.value = 'The second picture';
  submit(window, edit);
  const second = await waitFor(() => {
    const event = stored(window).events.find((e) => e.id === first.id);
    return event && event.media && event.media.alt === 'The second picture' ? event : null;
  });
  assert.notEqual(second.media.id, first.media.id, 'the new picture gets its own id');

  document.querySelector('[data-action="edit-event"][data-id="' + first.id + '"]').click();
  document.querySelector('[data-action="remove-event-media"]').click();
  submit(window, document.querySelector('form[data-form="event"]'));
  await waitFor(() => stored(window).events.find((e) => e.id === first.id && !e.media));
  assert.equal(stored(window).events.filter((e) => e.id === first.id).length, 1, 'the event itself is kept');
  window.close();
});

/* --------------------------------------------- v6 wave 1b: fixes, amendments, arcs */

test('v6 sw: activation clears only this app\'s old caches, never another project on the shared origin', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const listeners = {};
  const deleted = [];
  const existing = [
    'npc-shell-npc-v6-0', 'npc-assets-npc-v6-0',
    'npc-shell-npc-v6-1', 'npc-assets-npc-v6-1',
    'another-app-shell-v3', 'workbox-precache-v2-https://example.github.io/'
  ];
  const context = {
    self: {
      addEventListener(type, fn) { listeners[type] = fn; },
      location: { origin: 'https://example.github.io' },
      skipWaiting() {},
      clients: { claim: async () => {} }
    },
    caches: {
      keys: async () => existing.slice(),
      delete: async (key) => { deleted.push(key); return true; },
      open: async () => ({ addAll: async () => {}, put: async () => {} }),
      match: async () => null
    },
    URL,
    fetch: async () => ({ ok: true, clone() { return this; } }),
    Promise,
    console
  };
  vm.runInNewContext(source, context);
  assert.ok(listeners.activate, 'the worker registers an activate handler');
  let waited = null;
  listeners.activate({ waitUntil(promise) { waited = promise; } });
  await waited;
  assert.deepEqual(deleted.sort(), ['npc-assets-npc-v6-0', 'npc-shell-npc-v6-0'], 'only older caches of this app are deleted');
  assert.ok(!deleted.includes('another-app-shell-v3'), 'another project keeps its cache');
  assert.ok(!deleted.some((key) => key.indexOf('workbox') === 0), 'other tooling keeps its cache');
});

test('v6 media: a picture still over the hard cap after downscaling is refused', async () => {
  const { window, document } = boot({
    seed: bareLedger(),
    beforeParse(win) {
      win.URL.createObjectURL = () => 'blob:stub';
      win.URL.revokeObjectURL = () => {};
      class FakeImage {
        constructor() { this.naturalWidth = 0; this.naturalHeight = 0; }
        set src(value) {
          this.naturalWidth = 2000;
          this.naturalHeight = 1000;
          setTimeout(() => { if (this.onload) this.onload(); }, 0);
        }
      }
      win.Image = FakeImage;
      win.HTMLCanvasElement.prototype.getContext = function () { return { drawImage() {} }; };
      win.HTMLCanvasElement.prototype.toBlob = function (callback) {
        callback(new win.Blob([new Uint8Array(900 * 1024)], { type: 'image/png' }));
      };
    }
  });
  openEventForm(window, document, 'A picture too heavy to shrink');
  chooseFile(window, '#eventMediaFile', mediaFile(window, 100 * 1024, 'image/png', 'big.png'));
  const status = () => text(document.querySelector('[data-media-status]'));
  await waitFor(() => /Even after shrinking/.test(status()));
  assert.match(status(), /800 KB/, 'the message names the real cap');
  assert.doesNotMatch(status(), /Ready/);

  submit(window, document.querySelector('form[data-form="event"]'));
  const saved = await waitFor(() => stored(window).events.find((e) => e.title === 'A picture too heavy to shrink'));
  assert.ok(!saved.media, 'the oversize result is not attached');
  window.close();
});

test('v6 amendments: a filed letter is amended by Santa Security; number and first stamp stay, AMENDED and What changed appear, the rating stays consistent', async () => {
  const { window, document, jsdomErrors } = boot({ seed: bareLedger() });

  fileReport(window, document, { deedIds: ['kid-help'], comment: 'A first draft.' });
  await sealAndWait(window, document);
  const filed = stored(window).reports[0];
  assert.equal(filed.number, 'NPC-' + YEAR + '-0001');
  const memberId = filed.memberId;
  assert.equal(stored(window).members.find((m) => m.id === memberId).score, 55);

  unlockDrawer(window, document, '1234');
  document.querySelector('[data-action="amend-report"][data-id="' + filed.id + '"]').click();
  const form = document.querySelector('form[data-form="amend"]');
  assert.ok(form, 'the amendment desk opens the two-page form');
  assert.ok(document.querySelector('.amend-original'), 'the original page is shown beside it');
  form.querySelector('input[name="amendDeed"][value="kid-help"]').checked = false;
  form.querySelector('input[name="amendDeed"][value="kid-truth"]').checked = true;
  form.elements.amendComment.value = 'A second look, in red ink.';
  submit(window, form);

  const amended = stored(window).reports.find((r) => r.id === filed.id);
  assert.equal(amended.number, filed.number, 'the number is kept');
  assert.equal(amended.createdAt, filed.createdAt, 'the original date is kept');
  assert.equal(amended.elfId, filed.elfId, 'the first stamp is kept');
  assert.equal(amended.amendments.length, 1);
  const first = amended.amendments[0];
  assert.ok(['snowball', 'snowflake', 'flower'].includes(first.elf), 'the elf is recorded');
  assert.equal(first.scoreAdjust, 3, 'the deed change is recorded: +8 - +5');
  assert.deepEqual(first.changes.map((c) => c.field).sort(), ['comment', 'deeds']);
  assert.equal(amended.scoreDelta, filed.scoreDelta + 3, 'the letter records the delta');
  const memberAfter = stored(window).members.find((m) => m.id === memberId);
  assert.equal(memberAfter.score, 58, 'the rating moved by the recorded delta');
  assert.equal(memberAfter.score, Math.min(100, 50 + stored(window).reports.reduce((sum, r) => sum + r.scoreDelta, 0)), 'the rating matches the letters');

  go(window, '/archive/' + encodeURIComponent(filed.id));
  const sheet = text(document.querySelector('.letter-sheet'));
  assert.match(sheet, /AMENDED/, 'the second stamp is on the page');
  assert.match(sheet, /What changed\?/);
  assert.match(sheet, /Deeds:/);
  assert.match(sheet, /Comment:/);
  assert.ok(sheet.includes('→'), 'before and after are shown');
  assert.match(sheet, /A second look, in red ink\./);
  assert.match(sheet, new RegExp(filed.number.replace(/-/g, '\\-')), 'the original number is still the title');

  unlockDrawer(window, document, '1234');
  document.querySelector('[data-action="amend-report"][data-id="' + filed.id + '"]').click();
  const second = document.querySelector('form[data-form="amend"]');
  second.elements.amendComment.value = 'One more line.';
  submit(window, second);
  const twice = stored(window).reports.find((r) => r.id === filed.id);
  assert.equal(twice.number, filed.number, 'a second amendment keeps the number too');
  assert.equal(twice.amendments.length, 2, 'both amendments are kept');
  assert.deepEqual(jsdomErrors, []);
  window.close();
});

test('v6 arcs: a fresh Dec 18 ledger tells the Sophie, Mongo and kid stories', () => {
  const { window } = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const saved = stored(window);
  const byName = (name) => saved.members.find((m) => m.name === name);
  const letters = (member) => saved.reports.filter((r) => r.memberId === member.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const sophie = byName('Sophie');
  const mongo = byName('Mongo');
  const kid = byName('You');

  assert.equal(sophie.openKnot, null);
  assert.ok(sophie.score >= 90, 'Sophie is high: ' + sophie.score);
  assert.ok(letters(sophie).every((r) => !r.knot), 'Sophie never gets a knot');
  assert.ok(letters(sophie).every((r) => r.scoreDelta >= 0), 'Sophie never loses a mark');

  const mongoLetters = letters(mongo);
  const mongoKnots = mongoLetters.filter((r) => r.knot);
  assert.ok(mongoKnots.length >= 5, 'the puppy gets into things: ' + mongoKnots.length + ' knots');
  assert.equal(mongo.openKnot, null, 'the last puppy knot was mended by Dec 18');
  mongoKnots.forEach((knotLetter) => {
    const next = mongoLetters[mongoLetters.indexOf(knotLetter) + 1];
    assert.ok(next, 'a later page exists');
    assert.equal(next.knot, null, 'the next page does not pile on another knot');
  });
  assert.ok(mongoLetters.filter((r) => r.scoreDelta < 0).length >= 5, 'the puppy rating dips');
  assert.ok(mongo.score > 50 && mongo.score < sophie.score, 'the puppy sits between middling and perfect: ' + mongo.score);

  const kidLetters = letters(kid);
  const rough = kidLetters.filter((r) => r.scoreDelta < 0);
  assert.ok(rough.length >= 2, 'a few rough days: ' + rough.length);
  rough.forEach((roughDay) => {
    const repair = kidLetters[kidLetters.indexOf(roughDay) + 1];
    assert.ok(repair, 'a repair follows every rough day');
    assert.equal(repair.knot, null);
    assert.ok(repair.scoreDelta >= 10, 'the repair mends the knot and earns marks back');
  });
  assert.ok(kidLetters.filter((r) => r.scoreDelta > 0).length > rough.length * 2, 'mostly up');
  assert.equal(kid.openKnot, null);
  assert.ok(kid.score >= mongo.score, 'the kid is ahead of the puppy: ' + kid.score);

  [sophie, mongo, kid].forEach((m) => {
    const expected = Math.min(100, Math.max(0, 50 + letters(m).reduce((sum, r) => sum + r.scoreDelta, 0)));
    assert.equal(m.score, expected, m.name + ' rating matches the filed letters');
  });
  window.close();

  const eve = boot({ beforeParse(win) { freezeDate(win, YEAR, 11, 24); } });
  const eveSaved = stored(eve.window);
  assert.ok(eveSaved.members.find((m) => m.name === 'Mongo').openKnot, 'the puppy has one open knot on Christmas Eve morning');
  assert.equal(eveSaved.members.find((m) => m.name === 'Sophie').openKnot, null, 'Sophie still has none');
  eve.window.close();
});

test('v6 arcs: upgrading a v5 ledger migrates seeded letters only, once, keeping ids and numbers', () => {
  const freeze = { beforeParse(win) { freezeDate(win, YEAR, 11, 18); } };
  const first = boot({ beforeParse: freeze.beforeParse });
  const ledger = JSON.parse(first.window.localStorage.getItem(KEY));
  first.window.close();

  /* Make it look like a v5 ledger: old-style seeded pages, no seed flag and no
     arc version, plus one letter the household wrote itself. */
  ledger.settings.arcVersion = 0;
  delete ledger.settings.arcMigratedAt;
  ledger.settings.seedVersion = 1;
  ledger.reports.forEach((r) => {
    if (!/^rep_seed_/.test(r.id)) return;
    delete r.seeded;
    r.tasks = [{ id: 'dog-call', label: 'Came when called', marks: 1 }];
    r.knot = null;
    r.comment = 'An old page from before the arcs.';
    r.scoreDelta = 1;
  });
  const mongoId = ledger.members.find((m) => m.name === 'Mongo').id;
  const household = {
    id: 'rep_household_1',
    number: 'NPC-' + YEAR + '-9001',
    memberId: mongoId,
    subjectName: null,
    createdAt: YEAR + '-12-16T19:04:00.000Z',
    tasks: [{ id: 'dog-call', label: 'Came when called', marks: 5 }],
    knot: null,
    comment: 'Written by the family, not the elves.',
    elfId: 'snowflake',
    scoreDelta: 5,
    status: 'filed',
    legacy: false,
    legacyLetter: null
  };
  ledger.reports.push(household);
  ledger.reportSeq = 9001;
  ledger.members.forEach((m) => { m.openKnot = null; });
  const sumFor = (reports, id) => reports.filter((r) => r.memberId === id).reduce((s, r) => s + r.scoreDelta, 0);
  ledger.members.forEach((m) => { m.score = Math.min(100, Math.max(0, 50 + sumFor(ledger.reports, m.id))); });
  const scoresBefore = {};
  ledger.members.forEach((m) => { scoresBefore[m.id] = m.score; });
  const sumsBefore = {};
  ledger.members.forEach((m) => { sumsBefore[m.id] = sumFor(ledger.reports, m.id); });
  const seededBefore = ledger.reports.filter((r) => /^rep_seed_/.test(r.id));

  const upgraded = boot({ seed: ledger, beforeParse: freeze.beforeParse });
  const saved = stored(upgraded.window);
  assert.equal(saved.settings.arcVersion, 1, 'the migration version is recorded');
  assert.ok(saved.settings.arcMigratedAt, 'the migration date is recorded');

  const seededAfter = saved.reports.filter((r) => /^rep_seed_/.test(r.id));
  assert.equal(seededAfter.length, seededBefore.length, 'no seeded page was added or lost');
  seededBefore.forEach((before) => {
    const after = seededAfter.find((r) => r.id === before.id);
    assert.ok(after, 'the page keeps its stable id');
    assert.equal(after.number, before.number, 'the page keeps its report number');
    assert.equal(after.createdAt, before.createdAt, 'the page keeps its date');
    assert.equal(after.seeded, true, 'the page is marked seeded for the next run');
  });
  assert.ok(seededAfter.some((r) => r.knot && r.scoreDelta < 0), 'the arcs arrived in the seeded pages');
  assert.deepEqual(saved.reports.find((r) => r.id === household.id), household, 'the household letter is byte-identical');
  saved.members.forEach((m) => {
    const expected = Math.min(100, Math.max(0, scoresBefore[m.id] + sumFor(saved.reports, m.id) - sumsBefore[m.id]));
    assert.equal(m.score, expected, m.name + ' rating follows the recorded deltas');
  });

  const migratedRaw = upgraded.window.localStorage.getItem(KEY);
  upgraded.window.close();
  const again = boot({ seed: migratedRaw, beforeParse: freeze.beforeParse });
  assert.equal(again.window.localStorage.getItem(KEY), migratedRaw, 'a reload changes nothing: the migration is idempotent');
  again.window.close();
});

/* ------------------------------------------------- v6 W2a: stage + dispatch */

test('v6 stage: inline scene symbols, real sky and moon, and one ambient slot', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 22); } });
  const stage = document.querySelector('.magic-stage[data-stage="board"]');
  assert.ok(stage, 'the board has a stage');
  ['m-roof', 'm-chimney', 'm-window', 'm-moon', 'm-hill', 'm-aurora', 'm-tree', 'm-wreath', 'm-star-burst',
    'm-sleigh', 'm-reindeer', 'm-mailbox', 'm-elf', 'm-present', 'm-candle', 'm-mug', 'm-string'].forEach((id) => {
    assert.ok(document.getElementById(id), 'sprite symbol #' + id + ' is inline');
  });
  stage.querySelectorAll('use').forEach((use) => {
    const href = use.getAttribute('href') || '';
    if (href.indexOf('#m-') !== 0) return;
    assert.ok(document.getElementById(href.slice(1)), 'every scene use resolves: ' + href);
  });
  assert.ok(stage.querySelector('.magic-scene'), 'the scene is there');
  assert.equal(stage.querySelector('.magic-scene').getAttribute('aria-hidden'), 'true', 'the scene is decoration');
  assert.equal(stage.dataset.part, 'night', 'the real hour drives the sky');
  assert.equal(stage.dataset.moon, document.documentElement.getAttribute('data-moon'), 'the real moon phase');
  assert.match(HTML, /\[data-moon="full"\] \.moon-shadow/, 'the moon phase is drawn, not faked');
  assert.equal(stage.dataset.ambient, 'twinkle', 'one ambient: the evening festoon');
  assert.equal(stage.querySelectorAll('.snow-flake').length, 16, 'the snow slot holds 16 flakes, never 100');
  assert.equal(stage.querySelectorAll('.string-bulb').length, 8, 'the festoon is capped at 8 bulbs');
  assert.match(HTML, /\[data-ambient="twinkle"\] \.string-bulb/, 'only the active slot animates');
  assert.match(HTML, /\[data-ambient="snow"\] \.ambient-snow/, 'the snow animates only in its slot');
  assert.match(HTML, /\[data-ambient-paused="true"\] \.string-bulb/, 'the twinkle pauses too, not just the ambient layer');
  assert.match(HTML, /\.stage-caption \{[^}]*font-size: 14px/s, 'magic text never drops below 14 px');
  window.close();
});

test('v6 dispatch: below the fold it stays pending until the stage is on screen', () => {
  const observers = [];
  const installFakeIO = (win) => {
    class FakeIO {
      constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
      observe(el) { this.targets.push(el); }
      disconnect() { this.targets = []; }
      unobserve() {}
    }
    win.IntersectionObserver = FakeIO;
  };
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); installFakeIO(win); } });
  const stage = document.querySelector('.magic-stage');
  const dispatch = () => document.querySelector('.magic-dispatch');
  const observer = observers[observers.length - 1];
  assert.ok(observer, 'the stage is observed');
  assert.equal(dispatch().dataset.dispatch, 'idle', 'nothing plays before the stage is visible');
  assert.equal(window.localStorage.getItem(MAGIC_KEY), null, 'the day stays pending');
  observer.cb([{ isIntersecting: false, target: stage }]);
  assert.equal(dispatch().dataset.dispatch, 'idle');
  assert.equal(stage.getAttribute('data-ambient-paused'), 'true', 'offscreen pauses the ambient');
  observer.cb([{ isIntersecting: true, target: stage }]);
  assert.equal(stage.getAttribute('data-ambient-paused'), 'false');
  assert.equal(dispatch().dataset.dispatch, 'playing', 'it plays once the stage is on screen');
  window.close();
});

test('v6 motion: the footer control persists still mode, removes the ambient and stills the dispatch', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const toggle = document.querySelector('#motionToggle');
  assert.ok(toggle, 'the footer control exists');
  assert.equal(toggle.textContent, 'Snow on');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(document.querySelector('.magic-stage').dataset.ambient, 'snow');

  toggle.click();
  const saved = stored(window);
  assert.equal(saved.settings.motion, 'still', 'the choice is a real setting');
  assert.equal(document.documentElement.getAttribute('data-motion'), 'still');
  assert.equal(toggle.textContent, 'Snow off');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  const stage = document.querySelector('.magic-stage');
  assert.equal(stage.dataset.ambient, 'none', 'no ambient loop in still mode');
  assert.equal(stage.querySelector('.magic-dispatch').dataset.dispatch, 'static', 'the dispatch is the still frame');
  const still = stage.querySelector('.dispatch-static-letter');
  assert.ok(still, 'the FILED letter is there');
  assert.match(text(still), /FILED/);
  window.close();

  const again = boot({ seed: saved, beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  assert.equal(again.document.querySelector('#motionToggle').textContent, 'Snow off', 'the setting survives a reload');
  assert.equal(again.document.querySelector('.magic-stage').dataset.ambient, 'none');
  again.window.close();
});

test('v6 reduced motion: the stage is static, the dispatch is a FILED letter, and catching still works', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); useReducedMotion(win); } });
  const stage = document.querySelector('.magic-stage');
  assert.equal(stage.dataset.ambient, 'none', 'no ambient under prefers-reduced-motion');
  const dispatch = stage.querySelector('.magic-dispatch');
  assert.equal(dispatch.dataset.dispatch, 'static');
  const letter = stage.querySelector('.dispatch-static-letter');
  assert.ok(letter, 'the letter sits still with its stamp');
  letter.click();
  const magic = JSON.parse(window.localStorage.getItem(MAGIC_KEY));
  assert.equal(magic.dispatch.lastDay, MONTH_DAY(18));
  assert.equal(magic.dispatch.caught, true, 'catching works without motion');
  assert.equal(document.querySelector('.dispatch-note').getAttribute('role'), 'status');
  window.close();
});

test('v6 dispatch: plays once per local day and Skip records the day', () => {
  let setClock = null;
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { setClock = freezeDate(win, YEAR, 11, 18); } });
  const dispatch = () => document.querySelector('.magic-dispatch');
  assert.equal(dispatch().dataset.dispatch, 'playing', 'the first board view of the day plays it');
  const skip = document.querySelector('.dispatch-skip');
  assert.ok(skip, 'Skip is there for the whole run');
  assert.equal(skip.tagName, 'BUTTON');
  assert.equal(text(skip), 'Skip');
  const envelope = document.querySelector('.dispatch-letter');
  envelope.focus();
  assert.ok(dispatch().classList.contains('is-paused'), 'the walk pauses while the envelope has focus');
  skip.focus();
  assert.ok(!dispatch().classList.contains('is-paused'), 'and resumes when focus leaves');
  skip.click();
  assert.equal(document.querySelector('.dispatch-skip'), null, 'Skip leaves with the run');
  assert.equal(document.activeElement.tagName, 'H1', 'focus leaves the removed Skip for the page heading');
  const magic = JSON.parse(window.localStorage.getItem(MAGIC_KEY));
  assert.equal(magic.dispatch.lastDay, MONTH_DAY(18), 'a skipped dispatch counts as played');
  assert.equal(magic.dispatch.caught, false);

  go(window, '/grownups');
  go(window, '/');
  assert.equal(dispatch().dataset.dispatch, 'idle', 'never twice on the same day');

  setClock(YEAR, 11, 19);
  go(window, '/grownups');
  go(window, '/');
  assert.equal(dispatch().dataset.dispatch, 'playing', 'a new day plays it again');
  window.close();
});

test('v6 dispatch: the envelope is a real 44 px button; catching writes caught and opens an announced note', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  const stage = document.querySelector('.magic-stage');
  const letter = document.querySelector('.dispatch-letter');
  assert.ok(letter, 'the letter is a button');
  assert.equal(letter.tagName, 'BUTTON');
  assert.match(letter.getAttribute('aria-label'), /Open the morning mail from \w+/);
  assert.equal(stage.querySelector('.magic-dispatch').dataset.elf, document.documentElement.getAttribute('data-elf'), 'the elf on duty carries the mail');
  assert.match(HTML, /\.dispatch-letter \{[^}]*width: var\(--magic-catch\); height: var\(--magic-catch\);/s, '44 x 44 hit area');
  letter.focus();
  letter.click();
  const magic = JSON.parse(window.localStorage.getItem(MAGIC_KEY));
  assert.equal(magic.dispatch.lastDay, MONTH_DAY(18));
  assert.equal(magic.dispatch.caught, true);
  assert.equal(document.querySelector('.dispatch-skip'), null, 'Skip is gone after a catch');
  const note = document.querySelector('.dispatch-note');
  assert.ok(note, 'the note unfolds after the stage');
  assert.equal(note.previousElementSibling.dataset.stage, 'board', 'inserted after the stage');
  assert.equal(note.getAttribute('role'), 'status', 'the note is the one announced part');
  assert.match(text(note), /Caught me/);
  assert.equal(document.activeElement, letter, 'focus stays on the envelope button');
  const close = note.querySelector('button');
  close.focus();
  close.click();
  assert.equal(document.querySelector('.dispatch-note'), null);
  assert.equal(document.activeElement.tagName, 'H1', 'activating Close returns focus to the page heading, never body');
  window.close();

  const afternoon = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 16); } });
  assert.match(afternoon.document.querySelector('.dispatch-letter').getAttribute('aria-label'), /4 o'clock mail/, 'after 15:00 it is the 4 o\'clock mail');
  assert.equal(afternoon.document.querySelector('.magic-stage').dataset.mail, 'four');
  afternoon.window.close();
});

test('v6 dispatch: Escape skips, and it never plays on the PIN gate, a modal or an error view', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  assert.equal(document.querySelector('.magic-dispatch').dataset.dispatch, 'playing');
  press(window, 'Escape');
  assert.ok(JSON.parse(window.localStorage.getItem(MAGIC_KEY)).dispatch.lastDay, 'Escape skips and records the day');
  window.close();

  const gate = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  go(gate.window, '/grownups');
  assert.equal(gate.document.querySelector('.magic-stage'), null, 'no magic stage on the PIN gate');
  gate.window.close();

  const underModal = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18); } });
  unlockDrawer(underModal.window, underModal.document, '1234');
  underModal.document.querySelector('[data-action="add-member"]').click();
  assert.ok(underModal.document.querySelector('.modal'), 'a modal is open');
  go(underModal.window, '/');
  assert.notEqual(underModal.document.querySelector('.magic-dispatch').dataset.dispatch, 'playing', 'no dispatch under a modal');
  assert.equal(underModal.window.localStorage.getItem(MAGIC_KEY), null, 'the day stays pending');
  press(underModal.window, 'Escape');
  assert.equal(underModal.document.querySelector('.magic-dispatch').dataset.dispatch, 'playing', 'it plays once the modal closes');
  underModal.window.close();

  const broken = boot({ seed: { schemaVersion: 99, app: 'north-pole-reporting-center' } });
  assert.ok(broken.document.querySelector('.problem-view'), 'the newer-ledger problem view renders');
  assert.equal(broken.document.querySelector('.magic-dispatch'), null, 'no magic on an error view');
  assert.equal(broken.window.localStorage.getItem(MAGIC_KEY), null);
  broken.window.close();
});

test('v6 stage: Dec 24, Dec 25, Dec 26 and January each dress the stage', () => {
  const bootDay = (m, d, y) => boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, y || YEAR, m - 1, d); } });
  const advent = bootDay(12, 18);
  const adventStage = advent.document.querySelector('.magic-stage');
  assert.equal(adventStage.dataset.season, 'advent');
  assert.equal(adventStage.querySelectorAll('.wreath-candle.is-lit').length, 3, 'advent week 3 lights 3 candles');
  advent.window.close();

  const eve = bootDay(12, 24);
  const eveStage = eve.document.querySelector('.magic-stage');
  assert.equal(eveStage.dataset.season, 'eve');
  assert.ok(eveStage.querySelector('.stage-sleigh'), 'the loaded sleigh is on the roof');
  assert.ok(eveStage.querySelector('.stage-reindeer'), 'the reindeer is harnessed');
  assert.ok(eveStage.querySelector('.stage-aurora'), 'aurora on Christmas Eve');
  assert.equal(text(eveStage.querySelector('.stage-caption')), 'Tonight');
  assert.equal(text(eve.document.querySelector('#sleeps')), 'Tonight is the night!', 'the sleeps line says Tonight on Dec 24');
  eve.window.close();

  const christmas = bootDay(12, 25);
  const christmasStage = christmas.document.querySelector('.magic-stage');
  assert.equal(christmasStage.dataset.season, 'christmas');
  assert.ok(christmasStage.querySelector('.stage-boot'), 'one boot print stays');
  assert.equal(christmasStage.querySelector('.stage-sleigh'), null, 'the sleigh is gone');
  assert.equal(text(christmasStage.querySelector('.stage-caption')), 'Merry Christmas');
  christmas.document.querySelector('.dispatch-skip').click();
  assert.equal(christmasStage.querySelectorAll('.confetti-piece').length, 24, 'one confetti burst');
  assert.equal(JSON.parse(christmas.window.localStorage.getItem(MAGIC_KEY)).seen.confetti, MONTH_DAY(25));
  christmas.window.close();

  const thanks = bootDay(12, 26);
  assert.equal(thanks.document.querySelector('.magic-stage').dataset.season, 'thanks');
  assert.equal(thanks.document.querySelectorAll('.stage-mail-return').length, 2, 'the mail comes back');
  thanks.window.close();

  const january = bootDay(1, 2, YEAR + 1);
  const januaryStage = january.document.querySelector('.magic-stage');
  assert.equal(januaryStage.dataset.season, 'new-year');
  assert.ok(januaryStage.querySelector('.stage-sparkler'), 'the ledger closes with a sparkler');
  assert.match(text(januaryStage.querySelector('.stage-caption')), /Bound for next year/i);
  january.window.close();
});

test('v6 stage: the hour moves the sky, never the theme', () => {
  const day = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 11); } });
  const night = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 23); } });
  assert.equal(day.document.querySelector('.magic-stage').dataset.part, 'day');
  assert.equal(night.document.querySelector('.magic-stage').dataset.part, 'night');
  assert.equal(day.document.documentElement.getAttribute('data-theme'), null);
  assert.equal(night.document.documentElement.getAttribute('data-theme'), null, 'the hour never flips the theme');
  assert.equal(JSON.parse(day.window.localStorage.getItem(KEY)).settings.theme, JSON.parse(night.window.localStorage.getItem(KEY)).settings.theme, 'the hour never changes the saved theme choice');
  day.window.close();
  night.window.close();
});

/* ------------------------------------- v6 W2b: member, calendar, archive */

function memberLedger() {
  const ledger = bareLedger();
  const mongo = ledger.members.find((m) => m.id === 'mem_mongo');
  mongo.openKnot = { note: 'Ate the mail', repair: 'Leave it on the desk' };
  ledger.reports = [
    {
      id: 'rep_knot', number: 'NPC-' + YEAR + '-0101', memberId: 'mem_mongo', createdAt: YEAR + '-12-16T19:04:00.000Z',
      tasks: [{ id: 't1', label: 'Ate the mail', marks: 2 }], knot: { note: 'Ate the mail', repair: 'Leave it on the desk' },
      comment: 'A knot.', elfId: 'snowflake', scoreDelta: -3, status: 'filed'
    },
    {
      id: 'rep_ok', number: 'NPC-' + YEAR + '-0102', memberId: 'mem_mongo', createdAt: YEAR + '-12-17T19:04:00.000Z',
      tasks: [{ id: 't2', label: 'Said sorry', marks: 5 }], knot: null,
      comment: 'Mended.', elfId: 'snowball', scoreDelta: 5, status: 'filed'
    }
  ];
  return ledger;
}

function typeSecret(window, word) {
  for (const letter of word) press(window, letter);
}

test('v6 member magic: a compact stage, the page press and its own dispatch note', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/member/mem_mongo');
  const stage = document.querySelector('.magic-stage[data-stage="member"]');
  assert.ok(stage, 'the member page has its stage');
  assert.ok(stage.classList.contains('magic-stage--compact'), 'the compact variant');
  assert.equal(stage.dataset.ambient, 'dust', 'daylight keeps the dust loop');
  assert.equal(document.querySelectorAll('.magic-stage').length, 1, 'one stage per view');
  assert.ok(document.querySelector('.member-file.is-pressed'), 'the page settles on entry');
  const dispatch = stage.querySelector('.magic-dispatch');
  assert.equal(dispatch.dataset.view, 'member');
  assert.equal(dispatch.dataset.walk, 'ledger');
  assert.equal(dispatch.querySelector('.dispatch-mailbox use').getAttribute('href'), '#m-mailbox', 'the brass post box');
  assert.equal(dispatch.dataset.dispatch, 'playing');
  dispatch.querySelector('.dispatch-letter').click();
  const note = document.querySelector('.dispatch-note');
  assert.match(text(note), /I was reading your page/);
  assert.doesNotMatch(text(note), /Caught me/);
  window.close();
});

test('v6 ambient: the member page keeps one loop - dust by day, a candle at night', () => {
  const dark = bareLedger();
  dark.settings.theme = 'dark';
  const { window, document } = boot({ seed: dark, beforeParse(win) { freezeDate(win, YEAR, 11, 18, 23); } });
  go(window, '/member/mem_mongo');
  const stage = document.querySelector('.magic-stage[data-stage="member"]');
  assert.equal(stage.dataset.ambient, 'candle', 'the night shift lights one candle');
  assert.equal(stage.querySelectorAll('.ambient-candle .candle-flame').length, 1);
  assert.match(HTML, /\[data-ambient="candle"\] \.ambient-candle/);
  window.close();
});

test('v6 member magic: the knot ribbon unties into a bow after a repair', () => {
  const knotted = boot({ seed: memberLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(knotted.window, '/member/mem_mongo');
  const tangled = knotted.document.querySelector('.knot-ribbon');
  assert.ok(tangled, 'the margin ribbon is drawn');
  assert.ok(!tangled.classList.contains('is-untied'), 'an open knot stays tangled');
  assert.match(text(knotted.document.querySelector('.knot-count')), /1 knot/);
  knotted.window.close();

  const repaired = memberLedger();
  repaired.members.find((m) => m.id === 'mem_mongo').openKnot = null;
  const after = boot({ seed: repaired, beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(after.window, '/member/mem_mongo');
  assert.ok(after.document.querySelector('.knot-ribbon').classList.contains('is-untied'), 'the repair unties the ribbon into a bow');
  assert.match(text(after.document.querySelector('.knot-count')), /0 knots/, 'the knot count drops');
  assert.match(HTML, /@keyframes knot-loose/);
  assert.match(HTML, /@keyframes bow-in/);
  after.window.close();
});

test('v6 member magic: DELIVERED stamp, a warm seal and the page trinkets by pointer and keyboard', () => {
  const ledger = memberLedger();
  ledger.wishes = [{
    id: 'wish_r', memberId: 'mem_mongo', text: 'A quiet mail slot', sticker: '🦴', status: 'received',
    createdAt: YEAR + '-12-01T10:00:00.000Z', receivedAt: YEAR + '-12-05T10:00:00.000Z', stampedBy: 'grown-up'
  }];
  const { window, document } = boot({ seed: ledger, beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/member/mem_mongo');

  const received = document.querySelector('.wish-item.is-received');
  const badge = received.querySelector('.stamp-badge');
  assert.equal(text(badge), 'DELIVERED', 'the brass stamp is real text');
  assert.ok(badge.classList.contains('is-fresh'), 'the newest received wish is stamped once');
  assert.match(HTML, /@keyframes stamp-press/);

  const row = document.querySelector('.report-row');
  assert.ok(row.classList.contains('is-warm'), 'the newest envelope seal is warm');
  assert.equal(row.querySelector('.row-seal').dataset.eggTarget, 'mouse');

  const blot = document.querySelector('[data-egg-target="inkblot"]');
  blot.click();
  assert.ok(blot.classList.contains('is-revealed'));
  assert.ok(blot.querySelector('.inkblot-reveal use').getAttribute('href'), 'the blot becomes a paw print');
  const bone = document.querySelector('[data-egg-target="bone"]');
  bone.click();
  assert.ok(bone.classList.contains('is-flipped'), 'the bone flips');
  const globe = document.querySelector('[data-egg-target="globe"]');
  globe.click();
  assert.ok(globe.classList.contains('is-shaking'), 'the globe shakes');

  typeSecret(window, 'serial');
  assert.ok(document.querySelector('[data-egg-target="serial"]').classList.contains('is-restamped'), 'the serial restamps by keyboard');
  typeSecret(window, 'mouse');
  assert.ok(document.querySelector('.page-mouse').classList.contains('is-running'), 'the mouse runs by keyboard');

  const serial = document.querySelector('[data-egg-target="serial"]');
  serial.click(); serial.click();
  assert.ok(serial.classList.contains('is-restamped'), 'a double tap restamps too');
  const seal = document.querySelector('.row-seal');
  seal.click(); seal.click(); seal.click();
  assert.ok(document.querySelector('.page-mouse').classList.contains('is-running'), 'three taps on the wax seal run the mouse');
  window.close();
});

test('v6 member magic: the dog page gets paw prints, and the ear flicks only under pointer-fine with a focus twin', () => {
  const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/member/mem_mongo');
  assert.ok(document.querySelector('.page-companion .paw-trail svg'), 'paw prints on the dog page');
  assert.ok(document.querySelector('.page-companion .dog-ear'), 'the ear is its own group');
  assert.match(HTML, /@media \(hover: hover\) and \(pointer: fine\) \{[\s\S]{0,220}\.member-file:hover \.dog-ear/);
  assert.match(HTML, /\.member-file:focus-within \.dog-ear/);
  go(window, '/member/mem_kid');
  assert.equal(document.querySelector('[data-egg-target="bone"]'), null, 'no bone bookmark on a kid page');
  assert.ok(document.querySelector('.page-companion .train-wheel'), 'the child page has the toy train');
  window.close();
});

test('v6 calendar magic: advent doors open only by selecting, the month turns and Today blushes', () => {
  const { window, document } = boot({ seed: calendarFixture(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/calendar');
  const stage = document.querySelector('.magic-stage[data-stage="calendar"]');
  assert.ok(stage, 'the calendar has its stage');
  assert.equal(stage.dataset.ambient, 'dust');
  const dispatch = stage.querySelector('.magic-dispatch');
  assert.equal(dispatch.dataset.view, 'calendar');
  assert.equal(dispatch.dataset.walk, 'rail');
  assert.equal(dispatch.querySelector('.dispatch-mailbox use').getAttribute('href'), '#m-mail-slot', 'the wall mail slot');

  const cell = (d) => document.querySelector('.cal-day[data-day="' + YEAR + '-12-' + d + '"]');
  assert.ok(cell(17).classList.contains('is-past'), 'a past door is lifted');
  assert.ok(cell(18).classList.contains('is-door-today'), 'today glows at the edge');
  assert.ok(cell(20).classList.contains('is-future'), 'a future door is shut');
  assert.ok(!cell(20).classList.contains('is-open'), 'a door never opens by itself');
  assert.ok(cell(17).querySelector('.door-curl'), 'the lifted corner is drawn');

  cell(17).click();
  const opened = cell(17);
  assert.ok(opened.classList.contains('is-selected') && opened.classList.contains('is-open'), 'selecting opens the door');
  assert.ok(opened.classList.contains('is-peeled'), 'the corner peels once');
  assert.match(HTML, /\.cal-detail \.panel-body \{ min-height: 132px; \}/, 'the detail space is reserved');

  document.querySelector('[data-action="calendar-next"]').click();
  assert.ok(document.querySelector('.cal-table').classList.contains('is-turning-next'), 'the month page turns');

  document.querySelector('[data-action="calendar-today"]').click();
  document.querySelector('[data-action="calendar-today"]').click();
  const blush = document.querySelector('.cal-blush');
  assert.ok(blush, 'pressing Today when already there blushes');
  assert.equal(text(blush), 'You are already here.');
  assert.equal(blush.getAttribute('role'), 'status');
  window.close();
});

test('v6 calendar eggs: the 25th warms on a triple tap, the month name has a hand, the 24th steps the sleigh', () => {
  const { window, document } = boot({ seed: calendarFixture(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/calendar');
  const xmas = () => document.querySelector('.cal-day[data-day="' + YEAR + '-12-25"]');
  xmas().click(); xmas().click(); xmas().click();
  assert.ok(xmas().classList.contains('is-warm'), 'three taps warm the star');
  typeSecret(window, 'star');
  assert.ok(xmas().classList.contains('is-warm'), 'the secret word warms it too');

  const month = document.querySelector('#cal-month-label');
  assert.equal(month.getAttribute('tabindex'), '0', 'the month name takes focus');
  assert.ok(month.querySelector('.cal-month-hand'), 'the handwriting accent is there');
  assert.match(HTML, /\.cal-month:focus-visible \.cal-month-hand \{ opacity: 1; \}/, 'focus redraws it like hover');

  const day24 = () => document.querySelector('.cal-day[data-day="' + YEAR + '-12-24"]');
  const before = day24().querySelector('.cal-sleigh-mini').style.getPropertyValue('--step');
  day24().click();
  assert.notEqual(day24().querySelector('.cal-sleigh-mini').style.getPropertyValue('--step'), before, 'a tap moves the sleigh one step');
  window.close();
});

test('v6 archive magic: seals on the envelopes, a settling shelf and the mail room eggs', () => {
  const big = v2Fixture();
  big.reports = Array.from({ length: 60 }, (_, i) => Object.assign({}, big.reports[0], {
    id: 'rep_shelf_' + i,
    number: 'NPC-2026-' + (2000 + i),
    createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 28), 12, i)).toISOString()
  }));
  const { window, document } = boot({ seed: big, beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/archive');
  const stage = document.querySelector('.magic-stage[data-stage="archive"]');
  assert.ok(stage, 'the mail room has its stage');
  assert.equal(stage.dataset.ambient, 'dust');
  assert.equal(stage.querySelector('.dispatch-mailbox use').getAttribute('href'), '#m-chute', 'the chute mouth');
  assert.ok(document.querySelector('.report-row .row-seal'), 'every envelope edge has a wax seal');
  assert.ok(document.querySelector('.filter-chip[aria-current="page"]'));
  assert.match(HTML, /\.filter-chip\[aria-current="page"\] \{ transform: translateY\(-2px\); \}/, 'the active tab is pulled forward');

  document.querySelector('[data-action="archive-more"]').click();
  assert.equal(document.querySelectorAll('.report-row').length, 60);
  assert.ok(document.querySelector('.archive-month.is-settling'), 'the new shelf settles in');

  const bag = document.querySelector('[data-action="egg-mailbag"]');
  bag.click();
  assert.ok(bag.classList.contains('is-popped'), 'a stamp pops out of the mail bag');
  const post = document.querySelector('[data-action="egg-postmark"]');
  post.click();
  assert.ok(post.classList.contains('is-turned'), 'the postmark rotates');
  typeSecret(window, 'santa');
  assert.ok(document.querySelector('.wall-boots').classList.contains('is-walking'), 'boot prints walk up the wall');

  go(window, '/archive/rep_shelf_0');
  assert.ok(document.querySelector('.letter-sheet'));
  assert.match(HTML, /@keyframes letter-slide/, 'the letter slides out of its envelope');
  window.close();
});

test('v6 archive magic: the chute takes the envelope once after a report is filed', async () => {
  const { window, document } = boot({ seed: v2Fixture(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  fileReport(window, document, { memberId: 'mem_mongo', deedIds: ['dog-mail'] });
  await sealAndWait(window, document);
  go(window, '/archive');
  assert.ok(document.querySelector('.magic-stage[data-stage="archive"] .stage-chute.is-sending'), 'the envelope goes up the chute once');
  go(window, '/');
  go(window, '/archive');
  assert.ok(!document.querySelector('.stage-chute.is-sending'), 'never twice for the same letter');
  window.close();
});

test('v6 dispatch: member, calendar and archive each walk their own line and say their own note', () => {
  const cases = [
    ['/member/mem_mongo', 'member', 'ledger', /I was reading your page/],
    ['/calendar', 'calendar', 'rail', /The calendar gets its own mail/],
    ['/archive', 'archive', 'chute', /Filed before you saw me/]
  ];
  cases.forEach(([route, view, walk, note]) => {
    const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
    go(window, route);
    const dispatch = document.querySelector('.magic-dispatch');
    assert.equal(dispatch.dataset.view, view, route);
    assert.equal(dispatch.dataset.walk, walk, route);
    assert.equal(dispatch.dataset.dispatch, 'playing', route);
    dispatch.querySelector('.dispatch-letter').click();
    const caught = document.querySelector('.dispatch-note');
    assert.match(text(caught), note, route);
    assert.equal(JSON.parse(window.localStorage.getItem(MAGIC_KEY)).dispatch.caught, true, route);
    go(window, '/');
    go(window, route);
    assert.equal(document.querySelector('.magic-dispatch').dataset.dispatch, 'idle', 'never twice on the same day: ' + route);
    window.close();
  });
});

test('v6 budget: one ambient loop per view and one-pass micro animations', () => {
  const views = [['/', 'board'], ['/member/mem_mongo', 'member'], ['/calendar', 'calendar'], ['/archive', 'archive']];
  views.forEach(([route, name]) => {
    const { window, document } = boot({ seed: bareLedger(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
    go(window, route);
    assert.equal(document.querySelectorAll('.magic-stage').length, 1, name + ' has one stage');
    const stage = document.querySelector('.magic-stage');
    assert.equal(stage.dataset.stage, name);
    assert.ok(['snow', 'twinkle', 'dust', 'glow', 'candle'].indexOf(stage.dataset.ambient) >= 0, name + ' has one ambient');
    const active = [...stage.querySelectorAll('.magic-ambient > *')]
      .filter((el) => window.getComputedStyle(el).display !== 'none');
    assert.equal(active.length, 1, name + ' shows exactly one ambient layer');
    window.close();
  });
  const css = HTML.slice(HTML.indexOf('V6 W2b - the page'), HTML.indexOf('Motion, contrast, print'));
  const loops = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1]).filter((a) => /infinite/.test(a));
  loops.forEach((a) => assert.match(a, /^(candle-sway|candle-halo)\b/, 'only the candle ambient loops: ' + a));
});

test('v6 magic: the FILED stamp in the static letter is 14px, not 11px', () => {
  assert.match(HTML, /\.dispatch-static-letter \.ink-stamp \{ font-size: 14px; \}/);
  assert.doesNotMatch(HTML, /\.dispatch-static-letter \.ink-stamp \{[^}]*11px/);
  const still = bareLedger();
  still.settings.motion = 'still';
  const { window, document } = boot({ seed: still, beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  const stamp = document.querySelector('.dispatch-static-letter .ink-stamp');
  assert.ok(stamp);
  assert.equal(window.getComputedStyle(stamp).fontSize, '14px');
  window.close();
});

test('v6 calendar magic: the Christmas star pulses on the day and a media dot marks a picture', () => {
  const fixture = calendarFixture();
  fixture.events.push({
    id: 'evt_media', title: 'Sleigh photo', date: CAL_YEAR + '-12-18', time: null, note: '',
    icon: '🛷', category: 'sleigh', recurring: false, seeded: false,
    media: { id: 'med_1', kind: 'image', alt: 'A sleigh', bytes: 100 }
  });
  const xmas = boot({ seed: fixture, beforeParse(win) { freezeDate(win, YEAR, 11, 25, 10); } });
  go(xmas.window, '/calendar');
  const star = xmas.document.querySelector('.cal-day[data-day="' + YEAR + '-12-25"] .cal-star');
  assert.ok(star.classList.contains('is-pulsing'), 'the star pulses once on the day');
  xmas.window.close();

  const media = boot({ seed: fixture, beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(media.window, '/calendar');
  assert.ok(media.document.querySelector('.cal-day[data-day="' + YEAR + '-12-18"] .cal-media-dot'), 'a day with a picture carries the media dot');
  assert.ok(media.document.querySelector('.event-card .media-thumb'), 'the event card shows the thumbnail');
  media.window.close();
});

test('v6 QA: the open letter never dims the shelf, the blot word works, letter text is 14 px, every egg has a still', async () => {
  const { window, document } = boot({ seed: v2Fixture(), beforeParse(win) { freezeDate(win, YEAR, 11, 18, 14); } });
  go(window, '/archive/rep_1');
  const pane = document.querySelector('.archive-pane-list');
  assert.ok(pane, 'the shelf is beside the open letter');
  assert.ok(document.querySelector('.archive-layout').classList.contains('has-letter'));
  assert.equal(window.getComputedStyle(pane).opacity, '1', 'the shelf text is never dimmed below AA');
  assert.doesNotMatch(HTML, /\.archive-layout\.has-letter \.archive-pane-list \{ opacity/);

  go(window, '/member/mem_mongo');
  const blot = document.querySelector('[data-egg-target="inkblot"]');
  typeSecret(window, 'blot');
  assert.ok(blot.classList.contains('is-revealed'), 'the documented keyboard word works');
  const bone = document.querySelector('[data-egg-target="bone"]');
  bone.click();
  assert.ok(bone.classList.contains('is-flipped'));
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.ok(!bone.classList.contains('is-flipped'), 'the one-shot state is cleaned up after its pass');
  window.close();

  assert.match(HTML, /\.amended-stamp \{[^}]*font-size: 0\.875rem/);
  assert.doesNotMatch(HTML, /\.amended-stamp[^}]*font-size: 0\.(75rem|6875rem)/);
  assert.match(HTML, /\.amendment-meta \{[^}]*font-size: 0\.875rem/);

  ['.bone-bookmark.is-flipped', '.avatar-shake.is-shaking', '.member-serial-egg.is-restamped',
    '.page-mouse.is-running', '.cal-day.is-warm .cal-star', '.wall-boots.is-walking svg',
    '.mailroom-tool.is-popped .tool-stamp', '.mailroom-tool.is-turned svg',
    '.trinket-blot.is-revealed .inkblot-reveal'].forEach((selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(HTML, new RegExp('@media \\(prefers-reduced-motion: reduce\\) \\{[\\s\\S]*?' + escaped), 'a reduced-motion still exists for ' + selector);
  });
});

/* ------------------------------------------------ v6 W3: the Letter Room */

function magicStore(window) {
  const raw = window.localStorage.getItem(MAGIC_KEY);
  return raw ? JSON.parse(raw) : null;
}

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function input(window, el, value) {
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

test('v6 W3 seal: the report is saved at the press, the phases play, and Skip lands on the receipt', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'] });
  submit(window, document.querySelector('form[data-form="compose-seal"]'));

  assert.equal(stored(window).reports.length, 1, 'the report is saved before the animation, never after it');
  assert.equal(stored(window).draft, null, 'the draft is cleared at the press');
  const stage = document.querySelector('[data-seal-stage]');
  assert.ok(stage, 'the seal stage exists on the preview');
  assert.equal(stage.dataset.sealPhase, 'melt', 'press first melts the wax');
  assert.equal(window.location.hash, '#/compose/4', 'the letter stays while the wax melts');
  const skip = document.querySelector('[data-action="skip-seal"]');
  assert.ok(skip && !skip.hidden, 'Skip is offered from the first frame');

  await pause(520);
  assert.equal(stage.dataset.sealPhase, 'press', 'then the seal presses');
  skip.click();
  assert.equal(window.location.hash, '#/compose/done', 'Skip goes straight to the receipt');
  const sheet = document.querySelector('.filed-sheet');
  assert.ok(sheet && sheet.classList.contains('is-stamped'), 'the FILED postmark is there');
  assert.equal(document.querySelector('.receipt-flight.is-flying'), null, 'a skipped show has no flight');
  window.close();
});

test('v6 W3 seal: Escape skips the sequence and the receipt is stamped once', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'] });
  submit(window, document.querySelector('form[data-form="compose-seal"]'));
  assert.ok(document.querySelector('[data-seal-stage]'));
  press(window, 'Escape');
  assert.equal(window.location.hash, '#/compose/done');
  assert.ok(document.querySelector('.filed-sheet.is-stamped'));
  window.close();
});

test('v6 W3 seal: reduced motion is a 140 ms fade to a static FILED receipt', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'] });
  await sealAndWait(window, document);
  assert.equal(window.location.hash, '#/compose/done');
  assert.equal(document.querySelector('[data-seal-stage]'), null, 'no seal stage under reduced motion');
  const sheet = document.querySelector('.filed-sheet');
  assert.ok(sheet.classList.contains('is-stamped'), 'the FILED stamp is static');
  assert.equal(sheet.querySelector('.receipt-flight.is-flying'), null, 'no flight under reduced motion');
  assert.match(text(sheet), /FILED/);
  window.close();
});

test('v6 W3 receipt: the fresh filing flies to the chute once, then the page is quiet', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'] });
  submit(window, document.querySelector('form[data-form="compose-seal"]'));
  await pause(1300);
  assert.equal(window.location.hash, '#/compose/done');
  let sheet = document.querySelector('.filed-sheet');
  assert.ok(sheet.classList.contains('is-flying'), 'the envelope flies on the receipt');
  assert.ok(document.querySelector('.receipt-flight.is-flying'));
  await pause(1700);
  sheet = document.querySelector('.filed-sheet');
  assert.ok(!sheet.classList.contains('is-flying'));
  assert.ok(sheet.classList.contains('is-stamped'), 'the postmark lands after the flight');
  go(window, '/archive');
  go(window, '/compose/done');
  assert.equal(document.querySelector('.receipt-flight.is-flying'), null, 'a re-render never replays the show');
  window.close();
});

test('v6 W3 compose: the ink ripples, the subject slides and the deed meter ticks', () => {
  const { window, document } = boot({ seed: bareLedger() });
  go(window, '/compose');
  const ink = () => document.querySelector('[data-egg-target="inkpot"]');
  assert.ok(ink() && ink().tagName === 'BUTTON', 'the ink pot is a real button');
  const radios = [...document.querySelectorAll('input[name="subject"]')];
  radios[0].checked = true;
  radios[0].dispatchEvent(new window.Event('change', { bubbles: true }));
  const firstCard = radios[0].closest('.subject-card');
  assert.ok(firstCard.classList.contains('is-chosen'), 'the chosen card slides forward');
  radios[1].checked = true;
  radios[1].dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.ok(!firstCard.classList.contains('is-chosen'), 'the other settles back');
  assert.ok(radios[1].closest('.subject-card').classList.contains('is-chosen'), 'the new card takes the desk');
  assert.ok([...document.querySelectorAll('.subject-card.is-settling')].length >= 1, 'the rest settle');
  assert.ok(document.querySelector('.subject-star'), 'one card carries a hand-drawn star');

  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const knot = document.querySelector('.knot-box');
  knot.open = true;
  knot.dispatchEvent(new window.Event('toggle', { bubbles: true }));
  input(window, document.querySelector('#knotNote'), 'Chewed the mail');
  assert.ok(ink().classList.contains('is-rippling'), 'a keystroke ripples the ink');
  assert.match(HTML, /now - session\.lastInk < 120/, 'the ripple is throttled to 120 ms');

  const deed = document.querySelector('input[name="deed"]');
  deed.checked = true;
  deed.dispatchEvent(new window.Event('change', { bubbles: true }));
  const meter = document.querySelector('[data-deed-meter]');
  assert.ok(Number(meter.getAttribute('aria-valuenow')) > 0, 'the preview meter ticks');
  assert.ok(meter.classList.contains('is-ticking'));
  assert.ok(deed.closest('.task-row').classList.contains('is-sparked'), 'the deed gets its star');
  window.close();
});

test('v6 W3 compose: the knot ribbon straightens only when both lines are written, and stays tied until filed', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  go(window, '/compose');
  chooseSubject(window, document, document.querySelector('input[name="subject"]').value);
  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const knot = document.querySelector('.knot-box');
  knot.open = true;
  knot.dispatchEvent(new window.Event('toggle', { bubbles: true }));
  const ribbon = () => document.querySelector('[data-knot-desk] .knot-ribbon');
  assert.ok(!ribbon().classList.contains('is-straight'), 'tangled at first');
  input(window, document.querySelector('#knotNote'), 'Ate the mail');
  assert.ok(!ribbon().classList.contains('is-straight'), 'one line is still tangled');
  input(window, document.querySelector('#knotRepair'), 'Leave it on the desk');
  assert.ok(ribbon().classList.contains('is-straight'), 'both lines straighten it');
  assert.ok(!ribbon().classList.contains('is-untied'), 'it stays tied until the letter is filed');
  submit(window, document.querySelector('form[data-form="compose-deeds"]'));
  submit(window, document.querySelector('form[data-form="compose-note"]'));
  await sealAndWait(window, document);
  const bow = document.querySelector('.filed-bow .knot-ribbon');
  assert.ok(bow && bow.classList.contains('is-untied'), 'the receipt shows the untied bow');
  window.close();
});

test('v6 W3 drawer: four brass tumblers turn, a miss settles (never a buzzer), then the drawer slides open', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/grownups');
  const pin = document.querySelector('#pin');
  input(window, pin, '12');
  const discs = [...document.querySelectorAll('.tumbler')];
  assert.equal(discs.length, 4, 'four brass discs');
  assert.equal(discs.filter((d) => d.classList.contains('is-set')).length, 2, 'one disc per digit, never the digit itself');
  assert.doesNotMatch(document.querySelector('.pin-card').innerHTML, /1234/, 'the PIN is never written on the page');

  input(window, pin, '9999');
  submit(window, document.querySelector('form[data-form="pin-enter"]'));
  assert.ok(document.querySelector('[data-pin-tumblers]').classList.contains('is-settling'), 'a miss settles the discs');
  assert.match(text(document.querySelector('.pin-miss')), /not the PIN/);
  assert.doesNotMatch(HTML, /buzzer/i, 'never a buzzer');

  input(window, document.querySelector('#pin'), '1234');
  submit(window, document.querySelector('form[data-form="pin-enter"]'));
  assert.ok(document.querySelector('[data-view="grownups"]'), 'the drawer is open');
  assert.ok(document.querySelector('.drawer-grid').classList.contains('is-opening'), 'the drawer slides out');
  window.close();
});

test('v6 W3 drawer: the lantern chimes only after the click, and The magic counts eggs and resets', () => {
  const magicSeed = { schemaVersion: 1, app: 'north-pole-reporting-center-magic', dispatch: { lastDay: null, caught: false }, eggs: { window: 'once' }, seen: {} };
  const { window, document } = boot({ seed: v2Fixture(), beforeParse(win) { win.localStorage.setItem(MAGIC_KEY, JSON.stringify(magicSeed)); } });
  unlockDrawer(window, document, '1234');
  const audio = audioStub(window);
  assert.equal(audio.oscillators, 0, 'nothing plays on render');
  assert.ok(!document.querySelector('.drawer-lantern').classList.contains('is-lit'), 'the lantern starts dark');
  assert.match(text(document.querySelector('[data-magic-count]')), /^1 of the hidden delights found/);

  document.querySelector('[data-action="toggle-sound"]').click();
  assert.ok(document.querySelector('.drawer-lantern').classList.contains('is-lit'), 'the click lights it');
  assert.ok(audio.oscillators >= 2, 'the two-note chime answers the click');

  document.querySelector('[data-action="reset-magic"]').click();
  assert.equal(magicStore(window), null, 'the magic store is cleared');
  assert.match(text(document.querySelector('[data-magic-count]')), /^0 of the hidden delights found/);
  window.close();
});

test('v6 W3 eggs: the window, ink pot, quill and warm seal each work by keyboard', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  go(window, '/compose');
  typeSecret(window, 'reindeer');
  assert.ok(document.querySelector('[data-egg-target="window"]').classList.contains('is-crossing'), 'the secret word crosses the window');

  const ink = document.querySelector('[data-egg-target="inkpot"]');
  ink.focus();
  assert.equal(document.activeElement, ink, 'the ink pot takes focus');
  ink.click();
  assert.ok(ink.classList.contains('is-rippling'));

  chooseSubject(window, document, document.querySelector('input[name="subject"]').value);
  submit(window, document.querySelector('form[data-form="compose-subject"]'));
  const deed = document.querySelector('input[name="deed"]');
  deed.checked = true;
  deed.dispatchEvent(new window.Event('change', { bubbles: true }));
  submit(window, document.querySelector('form[data-form="compose-deeds"]'));
  input(window, document.querySelector('#composeComment'), 'ho ho ho');
  assert.ok(document.querySelector('[data-egg-target="quill"]').classList.contains('is-writing'), 'the quill flourishes');
  submit(window, document.querySelector('form[data-form="compose-note"]'));
  assert.ok(document.querySelector('.letter-sign .quill-flourish'), 'the preview shows the flourish');

  const seal = document.querySelector('[data-hold="warm-seal"]');
  assert.ok(seal, 'the wax seal is a real button');
  seal.focus();
  press(window, 'Enter');
  await pause(650);
  assert.ok(seal.classList.contains('is-warm'), 'holding warms the wax');
  await pause(1300);
  assert.ok(!seal.classList.contains('is-warm'), 'then it cools');
  assert.equal(window.location.hash, '#/compose/4', 'holding never sends the letter');

  ['.desk-window.is-crossing .window-reindeer', '.desk-ink.is-rippling .ink-ripple',
    '.desk-quill.is-writing .quill-flourish', '.seal-hold.is-warm .seal'].forEach((selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(HTML, new RegExp('@media \\(prefers-reduced-motion: reduce\\) \\{[\\s\\S]*?' + escaped), 'a reduced-motion still exists for ' + selector);
  });
  window.close();
});

test('v6 W3 QA: the receipt flight is skippable too', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'] });
  submit(window, document.querySelector('form[data-form="compose-seal"]'));
  await pause(1400);
  assert.ok(document.querySelector('.receipt-flight.is-flying'), 'the envelope is flying');
  press(window, 'Escape');
  assert.equal(document.querySelector('.receipt-flight.is-flying'), null, 'Escape stops the envelope');
  assert.ok(document.querySelector('.filed-sheet.is-stamped'), 'the receipt is stamped at once');
  assert.equal(window.location.hash, '#/compose/done');
  window.close();
});

test('v6 W3 QA: the drawer eggs by pointer and keyboard, and the warm seal is reachable', async () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/grownups');
  const keyhole = document.querySelector('.keyhole');
  keyhole.focus();
  await pause(2100);
  assert.ok(keyhole.classList.contains('is-blinking'), 'the keyhole blinks after a 2 s focus');
  assert.ok(magicStore(window) && magicStore(window).seen.keyhole, 'the find is remembered by id');

  input(window, document.querySelector('#pin'), '1234');
  submit(window, document.querySelector('form[data-form="pin-enter"]'));
  const handle = document.querySelector('.drawer-handle');
  assert.ok(handle, 'the drawer has a handle');
  handle.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  await pause(650);
  assert.ok(handle.classList.contains('is-rattling'), 'holding the handle rattles it');
  document.dispatchEvent(new window.Event('pointerup'));
  await pause(450);
  assert.ok(!handle.classList.contains('is-rattling'), 'the rattle is one pass');

  const stamp = document.querySelector('.about-stamp');
  assert.ok(stamp && stamp.tagName === 'BUTTON', 'the About stamp is a real button');
  stamp.click();
  assert.ok(stamp.classList.contains('is-flipped'), 'tapping the About stamp flips it');
  window.close();
});

test('v6 W3 QA: the warm seal sits above the seal line, and the 320 px rules are in the sheet', async () => {
  const { window, document } = boot({ seed: bareLedger() });
  fileReport(window, document, { deedIds: ['kid-help'] });
  const seal = document.querySelector('[data-hold="warm-seal"]');
  seal.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  await pause(650);
  assert.ok(seal.classList.contains('is-warm'), 'the pointer path warms the seal');
  document.dispatchEvent(new window.Event('pointerup'));
  window.close();

  assert.match(HTML, /\.seal-hold \{[^}]*z-index: 2/, 'the seal sits above the seal line');
  assert.match(HTML, /\.letter-seal-line \{ padding-right: 84px; \}/, 'the seal line keeps clear of the seal');
  assert.match(HTML, /@media \(max-width: 479px\) \{[\s\S]*?\.composer-actions \.btn-seal \{ width: 100%; min-height: 56px;/, 'the 320 px seal is full width and 56 px tall');
  assert.match(HTML, /\.media-embed input\[type="checkbox"\] \{[^}]*width: 44px; height: 44px/, 'the picture checkbox has a 44 px hit area');
  assert.match(HTML, /\.drawer-card details > summary \{[^}]*min-height: 44px/, 'drawer summaries are 44 px tall');
  assert.match(HTML, /\.keyhole\.is-blinking \.icon/, 'the keyhole blink has a rule');
  assert.match(HTML, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.keyhole\.is-blinking \.icon \{ animation: none; opacity: 0\.4; \}/, 'and a reduced-motion still');
});


