// UF8 Trim and Phase: DOM wiring. Connects to LUNA, hands the focused session to an
// AddOnLogic.Surface (which hears the UF8 and edits LUNA), and paints what it reports.

const $ = (id) => document.getElementById(id);
const { UNIT, STRIPS, SELECTED, TAPE_KEYS, SUMS, SUM_ORDER, UF1_PAGES, SUM_ACTIONS, PAGE_COUNT } = AddOnLogic;

let storage;
try {
  storage = window.localStorage;       // settings are namespaced by the Add On's id in logic.js
} catch {
  storage = undefined;
}
const surface = new AddOnLogic.Surface({ storage });
let luna;
let session;
let sessionName = '';
let nameOff;
let connectError = '';

// ---- build the rows once; paint() only changes text and classes --------------------------

function makeStrip(index) {
  const selected = index === SELECTED;
  const row = document.createElement('div');
  row.className = selected ? 'strip selected' : 'strip';
  const make = (cls, tag = 'div') => Object.assign(document.createElement(tag), { className: cls });
  const parts = { row, num: make('num'), name: make('name'), value: make('value'), sat: make('sat'), phase: make('phase', 'button'), bar: make('bar'), fill: make('fill') };
  parts.phase.textContent = '\u00D8';
  parts.phase.title = 'Invert phase';
  parts.phase.onclick = () => void surface.togglePhase(index);
  parts.value.ondblclick = () => void surface.resetStrip(index);
  parts.bar.append(parts.fill);
  if (selected) row.append(parts.name, parts.value, parts.phase, parts.bar);
  else row.append(parts.num, parts.name, parts.value, parts.sat, parts.phase, parts.bar);
  return parts;
}

const rows = Array.from({ length: STRIPS }, (_, i) => makeStrip(i));
const selectedRow = makeStrip(SELECTED);
$('strips').append(...rows.map((r) => r.row));
$('selected').append(selectedRow.row);

// The tape page: one button for each of the eight tape keys.
const tapeRows = TAPE_KEYS.map((key) => {
  const row = Object.assign(document.createElement('button'), { className: 'tapekey' });
  const parts = { row, n: document.createElement('span'), label: document.createElement('span'), v: document.createElement('span') };
  parts.n.className = 'n';
  parts.v.className = 'v';
  parts.n.textContent = key.n;
  row.append(parts.n, parts.label, parts.v);
  row.onclick = () => void surface.tapeKey(key.n);
  return parts;
});
$('tapeKeys').append(...tapeRows.map((r) => r.row));

// The selected track's output: the same two steps the output keys make.
$('outputPrev').onclick = () => void surface.stepOutput(-1);
$('outputNext').onclick = () => void surface.stepOutput(1);

// The summing rows: two for each UF1 page, its V-Pots 1-2 and its V-Pots 3-4. `index` is the
// bus's number in AddOnLogic (0-4 are the V-Pots 1-2 of pages 1-5, 5-9 the V-Pots 3-4).
const sumPlace = (index) => ({ page: index % UF1_PAGES, pair: Math.floor(index / UF1_PAGES) });
const sumRows = SUM_ORDER.map((index) => {
  const make = (cls, tag = 'div') => Object.assign(document.createElement(tag), { className: cls });
  const parts = { index, row: make('sumrow'), num: make('num'), pots: make('pots'), who: make('who'), name: make('name'), console: make('console'), hr: make('v'), trim: make('v'), power: make('power', 'button') };
  const { page, pair } = sumPlace(index);
  parts.num.textContent = pair ? '' : page + 1;
  parts.pots.textContent = pair ? '3\u20134' : '1\u20132';
  parts.row.classList.toggle('second', pair === 1);
  parts.row.title = `UF1 page ${page + 1}, V-Pots ${pair ? '3 and 4' : '1 and 2'}`;
  parts.who.append(parts.name, parts.console);
  parts.power.onclick = () => void surface.sumPress(index, 'power');
  parts.hr.ondblclick = () => void surface.sumPress(index, 'resetHr');
  parts.trim.ondblclick = () => void surface.sumPress(index, 'resetTrim');
  parts.row.append(parts.num, parts.pots, parts.who, parts.hr, parts.trim, parts.power);
  return parts;
});
$('sums').append(...sumRows.map((r) => r.row));

// The bus picker for each pair of UF1 V-Pots, and what the pushes of a pair do.
const busPicks = SUM_ORDER.map((index) => {
  const select = document.createElement('select');
  const { page, pair } = sumPlace(index);
  select.dataset.index = index;
  select.onchange = () => {
    const summing = surface.view().summing.rows.map((r) => r.assigned);
    summing[index] = select.value;
    void surface.configure({ summing });
    select.blur();
  };
  $('sumBuses').append(Object.assign(document.createElement('span'), { textContent: `Page ${page + 1}, ${pair ? '3\u20134' : '1\u20132'}` }), select);
  return select;
});
const keyPicks = [$('sumKeyA'), $('sumKeyB')];
keyPicks.forEach((select, which) => {
  select.replaceChildren(...Object.entries(SUM_ACTIONS).map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })));
  select.onchange = () => {
    const sumKeys = [...surface.view().summing.keys];
    sumKeys[which] = select.value;
    void surface.configure({ sumKeys });
    select.blur();
  };
});

function paintSums(summing) {
  const arrow = (way) => (way === 'up' ? '\u25B2' : way === 'down' ? '\u25BC' : '');
  sumRows.forEach((parts) => {
    const row = summing.rows[parts.index];
    parts.row.classList.toggle('empty', !row.hasBus);
    parts.row.classList.toggle('active', summing.page === row.page);
    parts.name.textContent = row.hasBus ? row.name : 'No summing bus';
    parts.name.title = row.name;
    parts.console.textContent = !row.hasBus ? '' : !row.console ? 'No summing on this bus' : row.hasImp ? `${row.console} \u00B7 ${row.imp}` : row.console;
    parts.hr.textContent = row.hasHr ? `${row.hr}${arrow(row.hrWaiting)}` : row.console ? '\u2013' : '';
    parts.hr.className = `v${row.hrMoving ? ' moving' : ''}${row.hrWaiting ? ' waiting' : ''}`;
    parts.hr.title = row.hasHr ? 'Headroom. Double-click for LUNA\'s default' : row.console ? 'No headroom control found: see LUNA report under UF8 setup' : '';
    parts.trim.textContent = row.hasTrim ? `${row.trim}${arrow(row.trimWaiting)}` : row.console ? '\u2013' : '';
    parts.trim.className = `v${row.trimMoving ? ' moving' : ''}${row.trimWaiting ? ' waiting' : ''}`;
    parts.trim.title = row.hasTrim ? 'Trim. Double-click for 0 dB' : row.console ? 'No trim control found: see LUNA report under UF8 setup' : '';
    parts.power.textContent = row.on ? 'On' : 'Off';
    parts.power.classList.toggle('on', row.on);
    parts.power.disabled = !row.canPower;
    parts.power.hidden = !row.hasBus;
  });

  // The pickers are rebuilt only when the buses change, so an open list is not closed.
  const wanted = summing.buses.join('\n');
  busPicks.forEach((select) => {
    const assigned = summing.rows[select.dataset.index].assigned;
    const names = assigned && !summing.buses.includes(assigned) ? [...summing.buses, assigned] : summing.buses;
    const signature = `${wanted}\n\n${names.length}`;
    if (select.dataset.options !== signature) {
      select.dataset.options = signature;
      select.replaceChildren(
        Object.assign(document.createElement('option'), { value: '', textContent: 'Automatic' }),
        ...names.map((name) => Object.assign(document.createElement('option'), { value: name, textContent: summing.buses.includes(name) ? name : `${name} (not in this session)` })),
      );
    }
    select.value = assigned;
  });
  keyPicks.forEach((select, which) => {
    select.value = summing.keys[which];
  });
}

function paintStrip(parts, strip, emptyName, delay = false) {
  parts.row.classList.toggle('empty', !strip.hasTrack);
  if (delay) {
    // Page 5: the strip's fader sets the track's delay, and nothing else on the strip is used.
    parts.row.classList.toggle('moving', strip.delayMoving);
    parts.num.textContent = strip.number ?? '';
    parts.name.textContent = strip.hasTrack ? strip.name : '';
    parts.name.title = strip.name;
    const way = strip.delayWaiting === 'up' ? ' \u25B2' : strip.delayWaiting === 'down' ? ' \u25BC' : '';
    const text = /^[-+]?[\d.]+$/.test(strip.delay) ? `${strip.delay} ms` : strip.delay;
    parts.value.textContent = strip.hasDelay ? `${text}${way}` : strip.hasTrack ? 'no delay' : '';
    parts.value.classList.toggle('waiting', Boolean(strip.delayWaiting));
    parts.value.title = strip.delayWaiting ? `Move the UF8 fader ${strip.delayWaiting} to reach this delay, then it takes over` : '';
    parts.fill.style.transform = `scaleX(${strip.hasDelay ? strip.delayPosition : 0})`;
    return;
  }
  parts.row.classList.toggle('moving', strip.moving);
  if (parts.num.isConnected) parts.num.textContent = strip.number ?? '';
  parts.name.textContent = strip.hasTrack ? strip.name : emptyName;
  parts.name.title = strip.name;
  const arrow = strip.waiting === 'up' ? ' \u25B2' : strip.waiting === 'down' ? ' \u25BC' : '';
  const trim = /^[-+]?[\d.]+$/.test(strip.trim) ? `${strip.trim} dB` : strip.trim;   // LUNA formats the number
  parts.value.textContent = strip.hasTrim ? `${trim}${arrow}` : strip.hasTrack ? 'no trim' : '';
  parts.value.classList.toggle('waiting', Boolean(strip.waiting));
  parts.value.title = strip.waiting ? `Turn the UF8 control ${strip.waiting} to reach this trim, then it takes over` : strip.hasTrim ? 'Double-click to set the trim back to 0 dB' : '';
  if (parts.sat.isConnected) {
    const satArrow = strip.satWaiting === 'up' ? '\u25B2' : strip.satWaiting === 'down' ? '\u25BC' : '';
    parts.sat.textContent = strip.hasSat ? `${strip.sat}${satArrow}` : strip.hasTrack ? '\u2013' : '';
    parts.sat.className = `sat${strip.hasSat ? ' on' : ''}${strip.satMoving ? ' moving' : ''}${strip.satWaiting ? ' waiting' : ''}`;
    parts.sat.title = !strip.hasSat ? (strip.hasTrack ? 'No tape saturation found on this track' : '')
      : strip.satWaiting ? `Move the UF8 fader ${strip.satWaiting} to reach this saturation, then it takes over` : 'Tape saturation';
  }
  parts.fill.style.transform = `scaleX(${strip.hasTrim ? strip.position : 0})`;
  parts.phase.disabled = !strip.hasPhase;
  parts.phase.classList.toggle('on', strip.inverted);
  parts.phase.setAttribute('aria-pressed', String(strip.inverted));
}

function paintStatus(view) {
  const connected = luna?.status.value === 'connected';
  let text;
  let state = '';
  if (connectError) [text, state] = [connectError, 'error'];
  else if (!luna) text = 'Connecting...';
  else if (!connected) [text, state] = ['Reconnecting to LUNA...', 'error'];
  else if (view.error) [text, state] = [view.error, 'error'];
  else if (!view.session) text = 'Open a session in LUNA';
  else if (!view.listening.length) text = LAYERS[view.deviceSetting] ? 'No SSL V-MIDI port found. Is SSL 360\u00B0 running?' : `${view.deviceSetting} is not connected`;
  else [text, state] = [`${sessionName ? `${sessionName} \u00B7 ` : ''}${portsText(view.listening)}`, 'ok'];
  $('status').className = state;
  $('statusText').textContent = text;
  $('statusText').title = view.listening.length > 1 && state === 'ok' ? `${text}: ${view.listening.join(', ')}` : text;
}

// The port choices that stand for every UF8 unit of one SSL 360 layer (logic.js LAYER_PORTS).
const LAYERS = { '': 'Layer 2 (SSL V-MIDI Ports 5\u20138)', '@3': 'Layer 3 (SSL V-MIDI Ports 9\u201312)', '@1': 'Layer 1 (SSL V-MIDI Ports 1\u20134)' };

/** One port by its name; several as "UF8 ports 5-8" or "UF8 ports 5, 7". */
function portsText(names) {
  if (names.length === 1) return names[0];
  const ports = names.map((n) => Number(AddOnLogic.portOf(n))).sort((a, b) => a - b);
  if (ports.some(Number.isNaN)) return `${names.length} MIDI ports`;
  const run = ports.every((p, i) => i === 0 || p === ports[i - 1] + 1);
  return `UF8 ports ${run ? `${ports[0]}\u2013${ports[ports.length - 1]}` : ports.join(', ')}`;
}

function paintSetup(view) {
  for (const button of $('units').children) button.classList.toggle('active', Number(button.dataset.value) === view.units);
  for (const el of document.querySelectorAll('.second')) el.hidden = view.units < 2;
  for (const button of document.querySelectorAll('[data-learn]')) {
    const ids = learnIds(button);
    button.classList.toggle('done', ids.every((id) => view.mapped[id]));
    button.classList.toggle('active', Boolean(view.learning) && ids.includes(view.learning.id));
  }

  // Port list: keep the user's choice even while its device is offline.
  const select = $('device');
  const names = [...view.devices];
  if (view.deviceSetting && !LAYERS[view.deviceSetting] && !names.includes(view.deviceSetting)) names.push(view.deviceSetting);
  const wanted = names.join('\n');
  if (select.dataset.options !== wanted) {
    select.dataset.options = wanted;
    select.replaceChildren(
      ...Object.entries(LAYERS).map(([value, textContent]) => Object.assign(document.createElement('option'), { value, textContent })),
      ...names.map((name) => Object.assign(document.createElement('option'), { value: name, textContent: view.devices.includes(name) ? `Only ${name}` : `Only ${name} (offline)` })),
    );
  }
  select.value = view.deviceSetting;

  const learning = view.learning;
  $('learnBox').classList.toggle('show', Boolean(learning));
  $('learnBox').classList.toggle('clash', Boolean(learning?.clash));
  $('learnText').textContent = !learning ? ''
    : learning.clash
      ? `${learning.clash.control} is already ${learning.clash.owner} (strip controls also own the next three channels, one for each page). If this is a different control, give it another channel in SSL 360\u00B0: channels 9\u201313 for a second UF8's pages 1\u20135, channel 16 for a UF1. Then move it again. Still waiting for ${learning.label}.`
      : `Move now: ${learning.label}${learning.left > 1 ? ` (${learning.left} to go)` : ''}`;

  // The mapping list is rebuilt only when it changes, so its clear buttons stay clickable.
  const entries = [];
  for (let i = 1; i <= view.page.size; i++) entries.push([`trim${i}`, `Trim ${i}`], [`reset${i}`, `Reset ${i}`], [`phase${i}`, `Phase ${i}`], [`sat${i}`, `Sat ${i}`]);
  for (const key of TAPE_KEYS) entries.push([`tape${key.n}`, `Tape ${key.n}`]);
  for (const index of SUM_ORDER) {
    const { page, pair } = sumPlace(index);
    const [n, a, b] = [index + 1, pair * 2 + 1, pair * 2 + 2];
    entries.push([`sumHr${n}`, `UF1 ${page + 1} V${a}`], [`sumTrim${n}`, `UF1 ${page + 1} V${b}`], [`sumA${n}`, `UF1 ${page + 1} P${a}`], [`sumB${n}`, `UF1 ${page + 1} P${b}`], [`sumSa${n}`, `UF1 ${page + 1} S${a}`], [`sumSb${n}`, `UF1 ${page + 1} S${b}`]);
  }
  entries.push(['selTrim', 'Sel trim'], ['selPhase', 'Sel phase']);
  const signature = entries.map(([id]) => `${id}=${view.mapped[id]}`).join(';');
  const map = $('map');
  if (map.dataset.signature !== signature) {
    map.dataset.signature = signature;
    map.replaceChildren(...entries.map(([id, label]) => {
      const row = document.createElement('span');
      const key = view.mapped[id];
      row.append(Object.assign(document.createElement('i'), { textContent: label }), Object.assign(document.createElement('b'), { textContent: key || '\u2013', title: key }));
      if (key) {
        const clear = Object.assign(document.createElement('button'), { textContent: '\u00D7', title: `Clear ${label}` });
        clear.setAttribute('aria-label', `Clear ${label}`);
        clear.onclick = () => surface.forget(id);
        row.append(clear);
      }
      return row;
    }));
  }
  const learned = entries.filter(([id]) => view.mapped[id]).length;
  $('mapSummary').textContent = `Learned controls (${learned} of ${entries.length})`;

  for (const button of $('mode').children) button.classList.toggle('active', button.dataset.value === view.mode);
  $('modeNote').textContent = view.mode === 'pickup'
    ? 'Nothing changes until the knob or fader reaches LUNA\'s current value. An arrow shows which way to move. Faders are in a new place on every page, so this is the safe choice.'
    : 'The value jumps to the knob or fader as soon as it moves.';
  for (const button of $('delayRange').children) button.classList.toggle('active', Number(button.dataset.value) === view.delayRange);
  $('delayNote').textContent = view.delayRange === 1
    ? 'The fader runs LUNA\'s whole delay range (0 to 1000 ms), in steps of about 8 ms.'
    : `The fader runs the first ${view.delayRange === 0.1 ? 'tenth' : 'hundredth'} of LUNA's delay range, for finer steps. A longer delay is left alone.`;
  for (const button of $('keys').children) button.classList.toggle('active', button.dataset.value === view.keys);
  $('keysNote').textContent = view.keys === 'latching'
    ? 'Every press acts once. This is how the MIDI CC layer sends keys.'
    : 'Acts on press only and ignores the release. Use this if every press acts twice.';
  $('faderSelect').checked = view.faderSelect;
  $('feedback').checked = view.feedback;
  $('feedbackNote').textContent = view.feedback && view.listening.length && !view.canSend
    ? 'LUNA lists no MIDI output for these ports, so nothing can be sent.'
    : 'Tries to keep the UF8\'s values in step with LUNA. SSL does not document the MIDI CC layer accepting this; turn it off if the UF8 misbehaves.';
  $('activity').textContent = view.activity ? `Last message: ${view.activity}` : 'No message heard yet';
}

function paintTape(tape) {
  $('tapeHead').textContent = tape.hasTrack ? tape.name : 'Select a track in LUNA';
  $('tapeMachine').textContent = !tape.hasTrack ? '' : tape.machine || 'No tape machine on this track';
  tapeRows.forEach((parts, i) => {
    const key = tape.keys[i];
    parts.row.classList.toggle('missing', !key.found);
    parts.row.disabled = !tape.hasTrack;
    parts.label.textContent = key.label;
    const atrOnly = key.n >= 6 && tape.machine && !/atr|ampex/i.test(tape.machine);
    parts.v.textContent = key.found ? key.value : !tape.hasTrack ? '' : atrOnly ? 'ATR-102 only' : 'not found';
    parts.row.title = `${key.control ? `UF8: ${key.control}` : 'No UF8 key learned yet'}${key.found || !tape.hasTrack ? '' : '. LUNA shows no such control here: see Tape report under UF8 setup.'}`;
  });
}

function paint() {
  const view = surface.view();
  paintStatus(view);
  paintStrip(selectedRow, view.selected, view.session ? 'Select a track in LUNA' : '');
  $('outputRow').hidden = !view.output.hasTrack;
  $('outputName').textContent = view.output.name;
  $('outputRow').title = view.output.choices.length ? `Steps through: ${view.output.choices.join(', ')}` : 'No bus to route to';
  for (const id of ['outputPrev', 'outputNext']) $(id).disabled = view.output.choices.length < 1;
  rows.forEach((parts, i) => {
    parts.row.hidden = i >= view.strips.length;
    if (i < view.strips.length) paintStrip(parts, view.strips[i], '', view.page.tape);
  });
  $('stripsBox').classList.toggle('delay', view.page.tape);
  $('valueCol').textContent = view.page.tape ? 'Delay' : 'Trim';
  $('delayLabel').textContent = !view.page.total ? 'Delay' : view.page.from > view.page.total ? 'Delay \u00B7 no tracks' : `Delay \u00B7 tracks ${view.page.from}\u2013${view.page.to} of ${view.page.total}`;
  paintSums(view.summing);
  $('strips').classList.toggle('compact', view.strips.length > UNIT);
  $('pageLabel').textContent = view.page.label;
  for (const button of $('pages').children) button.classList.toggle('active', Number(button.dataset.page) === view.page.index);
  $('tapeBox').hidden = !view.page.tape;
  paintTape(view.tape);
  $('secondOff').hidden = !view.secondOff;
  $('notice').hidden = !view.notice;
  $('notice').textContent = view.notice ?? '';
  paintSetup(view);
}

// Many values can change in one burst (a page switch, a knob turning): paint once per burst.
let painting = false;
function schedulePaint() {
  if (painting) return;
  painting = true;
  setTimeout(() => {
    painting = false;
    paint();
  }, 0);
}
surface.onChange(schedulePaint);

// ---- controls in the panel ------------------------------------------------------------------

for (const button of $('pages').children) button.onclick = () => void surface.setPage(Number(button.dataset.page));

/** The slots a learn button fills: a numbered button learns one UF8's eight (1-8 or 9-16). */
function learnIds(button) {
  const what = button.dataset.learn;
  const from = Number(button.dataset.from);
  if (what === 'sum') return ['sumHr', 'sumTrim', 'sumA', 'sumB'].map((kind) => `${kind}${button.dataset.sum}`);
  // A UF1 page's four soft keys, left to right: two above each pair of V-Pots.
  if (what === 'soft') return [0, UF1_PAGES].flatMap((pair) => ['sumSa', 'sumSb'].map((kind) => `${kind}${Number(button.dataset.page) + pair}`));
  // SEND/PLUG-IN 1 of one UF8, once on each of its five pages.
  if (what === 'tapeOn') return Array.from({ length: PAGE_COUNT }, (_, i) => `${what}${from + i}`);
  return from ? Array.from({ length: UNIT }, (_, i) => `${what}${from + i}`) : [what];
}
$('device').onchange = () => {
  surface.setDevice($('device').value);
  $('device').blur();
};
for (const button of document.querySelectorAll('[data-learn]')) {
  button.onclick = () => surface.learn(learnIds(button));
}
$('secondOn').onclick = () => void surface.configure({ units: 2 });
for (const button of $('units').children) button.onclick = () => void surface.configure({ units: Number(button.dataset.value) });
$('learnCancel').onclick = () => surface.cancelLearn();
for (const button of $('delayRange').children) button.onclick = () => void surface.configure({ delayRange: Number(button.dataset.value) });
for (const button of $('mode').children) button.onclick = () => surface.configure({ mode: button.dataset.value });
for (const button of $('keys').children) button.onclick = () => surface.configure({ keys: button.dataset.value });
$('faderSelect').onchange = () => {
  surface.configure({ faderSelect: $('faderSelect').checked });
  $('faderSelect').blur();
};
$('feedback').onchange = () => {
  surface.configure({ feedback: $('feedback').checked });
  $('feedback').blur();
};
$('forget').onclick = () => surface.forget();

// Text out of the panel: the clipboard may be closed to an Add On, so the text is also
// selected for Cmd-C.
function copyFrom(area) {
  area.focus();
  area.select();
  // Either way may be refused inside LUNA; the text stays selected for Cmd+C.
  try {
    document.execCommand('copy');
  } catch { /* not allowed here */ }
  navigator.clipboard?.writeText(area.value).catch(() => {});
}
$('labelsCopy').onclick = async () => {
  await surface.settle().catch(() => {});
  const text = surface.labelSheet();
  const { tracks, buses, items } = JSON.parse(text);
  $('labels').value = text;
  copyFrom($('labels'));
  $('labelsNote').textContent = items.length
    ? `Copied: ${tracks} track${tracks === 1 ? '' : 's'} and ${buses} summing bus${buses === 1 ? '' : 'es'}. Paste it into the label page. If the paste is empty, press Cmd+C here first.`
    : 'Nothing to label yet: learn the faders and the phase soft keys first.';
};
$('reportRead').onclick = async () => {
  $('report').value = 'Reading...';
  await surface.rescanTape().catch(() => {});
  await surface.probeTape().catch(() => {});
  $('report').value = surface.report();
};
$('reportWatch').onclick = async () => {
  // Ten seconds of noting what LUNA changes: click the button in question in LUNA meanwhile.
  const started = Date.now();
  const tick = setInterval(() => {
    $('report').value = `Watching LUNA: click the button in LUNA now. ${Math.max(0, 10 - Math.round((Date.now() - started) / 1000))} s left...`;
  }, 250);
  $('reportWatch').disabled = true;
  try {
    await surface.watchLuna();
    await surface.rescanTape().catch(() => {});
    await surface.probeTape().catch(() => {});
  } finally {
    clearInterval(tick);
    $('reportWatch').disabled = false;
  }
  $('report').value = surface.report();
};
$('reportCopy').onclick = () => copyFrom($('report'));
$('backupShow').onclick = () => {
  $('backup').value = surface.exportSettings();
  $('backupNote').textContent = '';
};
$('backupCopy').onclick = () => copyFrom($('backup'));
$('backupRestore').onclick = () => {
  const ok = surface.importSettings($('backup').value.trim());
  $('backupNote').textContent = ok ? 'Restored.' : 'That text is not a backup from this Add On.';
};

// Keep keyboard focus off the buttons. Inside LUNA, keys the page does not claim go to LUNA,
// and a focused button would also take Space as a click: play/stop would flip a phase.
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) e.preventDefault();
});
document.addEventListener('focusin', (e) => {
  if (e.target.tagName === 'BUTTON') e.target.blur();
});

// ---- LUNA ---------------------------------------------------------------------------------

async function bindSession() {
  const next = luna.sessions.current();
  if (next === session) return;
  session = next;
  nameOff?.();
  nameOff = undefined;
  sessionName = '';
  schedulePaint();
  if (session) {
    await session.ready();
    if (session !== next) return;               // the focus moved on while this loaded
    sessionName = session.name.value ?? '';
    nameOff = session.name.onChange(() => {
      sessionName = session.name.value ?? '';
      schedulePaint();
    });
  }
  await surface.setSession(session);
  schedulePaint();
}

async function connect() {
  for (;;) {
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on
      // localhost.
      luna = await Luna.connect();
      connectError = '';
      break;
    } catch (e) {
      connectError = e instanceof Luna.NotRunning ? 'Waiting for LUNA...' : e.message;
      paint();
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  // LUNA's standard undo, redo, play and record keys, for when the page runs outside LUNA.
  Luna.bindShortcuts(luna);
  luna.status.onChange(schedulePaint);
  await luna.sessions.ready();
  await surface.attach(luna);
  const rebind = () => bindSession().catch((e) => surface.fail(e));
  luna.sessions.focused.onChange(rebind);
  luna.sessions.items.onChange(rebind);
  await bindSession();
}

paint();
connect().catch((e) => {
  connectError = e.message;
  paint();
});
