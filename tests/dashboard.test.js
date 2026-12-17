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
    settings: { theme: 'light', sound: false, grownUpPin: '1234' },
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
  fixture.settings = { theme: 'dark', sound: true, grownUpPin: '4321' };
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
  const { window, document, jsdomErrors } = boot();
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

test('A3: member page wish add/edit, received gating and member history', () => {
  const { window, document } = boot({ seed: v2Fixture() });
  go(window, '/member/mem_mongo');

  const history = [...document.querySelectorAll('.report-row')].map(text);
  assert.equal(history.length, 1);
  assert.match(history[0], /NPC-2026-0041/);

  document.querySelector('[data-action="add-wish"]').click();
  document.querySelector('#wishText').value = 'A ball that squeaks';
  submit(window, document.querySelector('form[data-form="wish"]'));

  let saved = stored(window);
  const added = saved.wishes.find((w) => w.text === 'A ball that squeaks');
  assert.ok(added, 'wish persisted');
  assert.ok(document.querySelector('.wish-item[data-wish-id="' + added.id + '"]'), 'wish rendered');

  document.querySelector('[data-action="edit-wish"][data-id="' + added.id + '"]').click();
  assert.equal(document.querySelector('#wishText').value, 'A ball that squeaks');
  document.querySelector('#wishText').value = 'A ball that squeaks twice';
  submit(window, document.querySelector('form[data-form="wish"]'));
  saved = stored(window);
  assert.ok(saved.wishes.find((w) => w.id === added.id && w.text === 'A ball that squeaks twice'), 'wish edit persisted');

  document.querySelector('[data-action="stamp-wish"][data-id="' + added.id + '"]').click();
  assert.match(text(document.querySelector('.modal h2')), /Only Santa's post stamps a wish/);
  assert.equal(stored(window).wishes.find((w) => w.id === added.id).status, 'wished', 'child cannot stamp');
  document.querySelector('.modal [data-action="close-modal"]').click();

  go(window, '/grownups');
  pinFormSubmit(window, document, 'form[data-form="pin-enter"]', '1234');
  document.querySelector('[data-action="stamp-wish-growup"][data-id="' + added.id + '"]').click();
  const stamped = stored(window).wishes.find((w) => w.id === added.id);
  assert.equal(stamped.status, 'received');
  assert.equal(stamped.stampedBy, 'grown-up');

  go(window, '/member/mem_mongo');
  const received = document.querySelector('.wish-item.is-received[data-wish-id="' + added.id + '"]');
  assert.ok(received, 'received wish rendered in its own group');
  assert.match(text(received), /Stamped by a grown-up/);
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
  assert.equal(saved.schemaVersion, 1);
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
  assert.equal(mongo.score, 70);

  assert.equal(saved.reports.length, 1, 'old report becomes a legacy letter');
  assert.equal(saved.reports[0].legacy, true);
  assert.match(saved.reports[0].number, /^NPC-\d{4}-L01$/);
  assert.equal(saved.reports[0].legacyLetter.crew[0].name, 'Mongo');

  assert.match(text(document.querySelector('main')), /The old ledger was bound into this one/);

  go(window, '/archive');
  const row = document.querySelector('.report-row');
  assert.ok(row);
  assert.match(text(row), /Old letter/);
  row.click();
  assert.match(text(document.querySelector('.letter-sheet')), /Bound in from the old Command Center ledger/);
  assert.match(text(document.querySelector('.legacy-details')), /Mongo/);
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

  document.querySelector('.member-card').click();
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
  const { window, document, jsdomErrors } = boot();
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
  const { window, document } = boot();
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

  const { window: emptyWindow, document: emptyDocument } = boot();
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
  go(window, '/member/mem_mongo');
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
  assert.equal(document.activeElement.id, 'wishText', 'Tab from the last control wraps to the first');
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
  go(window, '/member/mem_mongo');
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
  const { window, document } = boot();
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
