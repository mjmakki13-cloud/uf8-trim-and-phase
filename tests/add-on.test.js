// Runs against Luna.MockEngine: no LUNA and no UF8 needed. `npm test`.
import { describe, expect, it, vi } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna; // logic.js is a classic script that reads the Luna global
await import('../logic.js');
const logic = globalThis.AddOnLogic;

const NAMES = ['Kick', 'Snare', 'Hat', 'Bass', 'Keys', 'Gtr', 'Vox', 'BGV', 'Pad', 'FX'];
const CONTEXT = '/sessions/abc/contexts/main';
const controlPath = (id, name) => `/sessions/abc/tracks/${id}/controls/${name}`;
const trimPath = (id, side = 'mono') => controlPath(id, `input_trim_${side}`);
const phasePath = (id, side = 'mono') => controlPath(id, `input_trim_invert_${side}`);
const UNITY = 0.78;                         // where the mock trims start: 99 on the UF8's 0..127
const UNITY_CC = 99;

// The controllers the tests give each job, as a UF8 MIDI CC layer on channel 1 might.
const CC = { trim: 20, phase: 30, selTrim: 40, selPhase: 41, reset: 50, sat: 60 };
// A controller is known by its port, channel and number: '5|0:20' is Port 5, channel 1, CC 20.
const MAP = { selTrim: `5|0:${CC.selTrim}`, selPhase: `5|0:${CC.selPhase}` };
for (let i = 0; i < 8; i++) {
  MAP[`trim${i + 1}`] = `5|0:${CC.trim + i}`;
  MAP[`phase${i + 1}`] = `5|0:${CC.phase + i}`;
  MAP[`reset${i + 1}`] = `5|0:${CC.reset + i}`;
  MAP[`sat${i + 1}`] = `5|0:${CC.sat + i}`;
}
// The tape keys are the soft keys again, as the UF8's page 5 sends them: on channel 5.
const TAPE_MAP = { ...MAP };
for (let i = 0; i < 8; i++) TAPE_MAP[`tape${i + 1}`] = `5|4:${CC.phase + i}`;
// A second UF8 sends the same numbers as the first, on the layer's next port.
const MAP16 = { ...MAP };
for (let i = 0; i < 8; i++) {
  MAP16[`trim${i + 9}`] = `6|0:${CC.trim + i}`;
  MAP16[`phase${i + 9}`] = `6|0:${CC.phase + i}`;
  MAP16[`reset${i + 9}`] = `6|0:${CC.reset + i}`;
  MAP16[`sat${i + 9}`] = `6|0:${CC.sat + i}`;
}
const NAMES70 = Array.from({ length: 70 }, (_, i) => `T${i + 1}`);
const NAMES20 = Array.from({ length: 20 }, (_, i) => `T${i + 1}`);

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/** LUNA's input trim and phase invert, which the mock's tracks do not come with. */
function addUtility(engine, id, sides = ['mono']) {
  for (const side of sides) {
    engine.addControl(trimPath(id, side), `input_trim_${side}`, { value: 0, real: 0, normalized: UNITY, str: '0.0', automatable: true, discrete: false });
    engine.addControl(phasePath(id, side), `input_trim_invert_${side}`, { value: 0, real: false, normalized: 0, str: 'false', automatable: false, discrete: true });
  }
}

const tapeParam = (id, name, owner = 'tracks') => `/sessions/abc/${owner}/${id}/effects/tape/controls/${name}`;
const MACHINE = '/sessions/abc/tape_machines/1';

/** A stepped plugin parameter, which the mock makes only as an on/off switch. */
function addSteps(engine, path, name, steps, at = 0) {
  engine.addControl(path, 'parameter', { value: at, real: at, normalized: at / (steps.length - 1), str: steps[at], automatable: true, discrete: true });
  engine.setValue(path, 'name', name);
  engine.setValue(path, 'num_steps', steps.length);
  engine.setValue(path, 'real_values', steps.map((_, i) => i));
  engine.setValue(path, 'string_values', steps);
}

/** A tape machine in a channel's tape slot, with the track's own Saturation. */
function addTape(engine, id, { plugin = 'uaudio_studer_a800_console', name = 'Studer A800', owner = 'tracks' } = {}) {
  const slot = `/sessions/abc/${owner}/${id}/effects/tape`;
  engine.setValue(slot, 'plugin_id', plugin);
  engine.setValue(slot, 'plugin_name', name);
  engine.setValue(slot, 'external_sdk_instance_id', 1);
  engine.setValue(slot, 'bypass_control', 'bypass');
  engine.setValue(slot, 'bypass_control_active_low', false);
  engine.addControl(`${slot}/controls/bypass`, 'parameter', { discrete: true, value: 0, real: false, str: 'in', automatable: true });
  engine.addControl(`${slot}/controls/sat_amt`, 'parameter', { discrete: false, value: 0.25, real: 0.25, normalized: 0.25, str: '25', automatable: true });
  engine.setValue(`${slot}/controls/sat_amt`, 'name', 'Saturation');
}

/** LUNA's shared tape machines: the machine named by a track's tape_machine_uid holds the tape type, speed and calibration. */
function addMachines(engine, tracks) {
  engine.addNode('/sessions/abc/tape_machines', {});
  engine.addNode('/sessions/abc/tape_machines/0', { properties: { uid: 'machine-a', name: 'A' } });
  engine.addNode('/sessions/abc/tape_machines/0/controls', {});
  addSteps(engine, '/sessions/abc/tape_machines/0/controls/p3', 'Tape Type', ['250', '456', '900', 'GP9']);
  engine.addNode(MACHINE, { properties: { uid: 'machine-b', name: 'B' } });
  engine.addNode(`${MACHINE}/controls`, {});
  addSteps(engine, `${MACHINE}/controls/p3`, 'Tape Type', ['250', '456', '900', 'GP9']);
  addSteps(engine, `${MACHINE}/controls/p4`, 'IPS', ['OFF', '7.5 IPS', '15 IPS', '30 IPS'], 2);
  addSteps(engine, `${MACHINE}/controls/p5`, 'Cal', ['+3', '+6', '+7.5', '+9'], 1);
  engine.addControl(`${MACHINE}/controls/p6`, 'parameter', { discrete: false, value: 0.5, real: 0.5, normalized: 0.5, str: '50', automatable: true });
  engine.setValue(`${MACHINE}/controls/p6`, 'name', 'Hiss Noise');
  for (const id of tracks) engine.setValue(`/sessions/abc/tracks/${id}`, 'tape_machine_uid', 'machine-b');
}

/** LUNA's track delay (the Utility row's Delay), which the mock's tracks do not come with. */
const delayPath = (id) => controlPath(id, 'latency_offset');
function addDelay(engine, id, at = 0) {
  engine.addControl(delayPath(id), 'latency_offset', { value: at, real: at * 1000, normalized: at, str: `${at * 1000} ms`, automatable: true, discrete: false });
  engine.setValue(delayPath(id), 'name', 'Delay');
}
const delayOf = (ctx, id) => ctx.engine.value(delayPath(id), 'normalized_value');

/** A summing console in a bus's `bus_input` slot, which the mock's buses do not come with. */
const sumParam = (bus, name) => `/sessions/abc/buses/${bus}/effects/bus_input/controls/${name}`;
function addSumming(engine, bus, { neve = true } = {}) {
  const slot = `/sessions/abc/buses/${bus}/effects/bus_input`;
  engine.addNode(slot, { properties: {
    uid: `${bus}_bus_input`, insert_type: 'bus_input', plugin_id: neve ? 'uaudio_neve_summing' : 'uaudio_api_summing', plugin_name: neve ? 'Neve Summing' : 'API Summing',
    external_sdk_instance_id: 1, bypass_control: 'bypass', bypass_control_active_low: false, enabled: true, plugin_power: true,
  } });
  engine.addNode(`${slot}/controls`);
  engine.addControl(sumParam(bus, 'bypass'), 'parameter', { discrete: true, value: 0, real: false, str: 'in', automatable: true });
  engine.addControl(sumParam(bus, 'p1'), 'parameter', { discrete: false, value: 0.5, real: 0.5, normalized: 0.5, str: '16 dB', automatable: true });
  engine.setValue(sumParam(bus, 'p1'), 'name', 'Headroom');
  engine.addControl(sumParam(bus, 'p2'), 'parameter', { discrete: false, value: 0.5, real: 0.5, normalized: 0.5, str: '0.0 dB', automatable: true });
  engine.setValue(sumParam(bus, 'p2'), 'name', 'Trim');
  if (neve) addSteps(engine, sumParam(bus, 'p3'), 'Impedance', ['Hi', 'Lo']);
}
const sumValue = (ctx, bus, name) => ctx.engine.value(sumParam(bus, name), 'normalized_value');
// A UF1 on Port 5, channel 16. On page N, V-Pots 1-2 and their pushes send CC N1 to N4 (the
// page's first bus, 1-5 in the Add On) and V-Pots 3-4 and theirs CC N5 to N8 (its second, 6-10).
const SUM_MAP = { ...MAP };
for (let page = 1; page <= 5; page++) {
  ['sumHr', 'sumTrim', 'sumA', 'sumB'].forEach((kind, i) => {
    SUM_MAP[`${kind}${page}`] = `5|15:${page * 10 + i + 1}`;
    SUM_MAP[`${kind}${page + 5}`] = `5|15:${page * 10 + i + 5}`;
  });
}
/** The UF1: [cc, value] pairs on Port 5, channel 16. */
async function uf1(ctx, messages) {
  ctx.engine.receiveMidi('p5', messages.map(([cc, value]) => [0xbf, cc, value]));
  await quiet(ctx);
}

async function connected({ map = MAP, settings = {}, idleMs = 60_000, stereo = [], bare = [], names = NAMES, tape = [], machines = false, setup, stored, computer } = {}) {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks: names });
  for (const id of names) {
    if (!bare.includes(id)) addUtility(engine, id, stereo.includes(id) ? ['left', 'right'] : ['mono']);
  }
  for (const id of tape) addTape(engine, id);
  if (machines) addMachines(engine, tape);
  setup?.(engine);
  engine.addMidiDevice('SSL V-MIDI Port 1', { uid: 'p1' });   // the UF8's LUNA (MCU) layer
  engine.addMidiDevice('SSL V-MIDI Port 5', { uid: 'p5' });   // its MIDI CC layer
  engine.addMidiDevice('SSL V-MIDI Port 6', { uid: 'p6' });   // a second UF8's MIDI CC layer
  engine.addMidiDevice('SSL V-MIDI Port 9', { uid: 'p9' });   // Layer 3
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  const clock = { ms: 10_000 };
  const storage = stored ?? memoryStorage();
  const surface = new logic.Surface({ storage, computer, idleMs, now: () => clock.ms });
  // The tests are one UF8 (eight strips to a page) unless they say otherwise.
  if (!stored) Object.assign(surface.settings, { map: { ...map }, units: 1 }, settings);
  await surface.attach(luna);
  await surface.setSession(session);
  await surface.settle();
  await engine.settled();
  await luna.settled();
  const ctx = { engine, luna, session, surface, clock, storage };
  engine.touches.length = 0;
  return ctx;
}

async function quiet({ engine, luna, surface }) {
  await engine.settled();
  await luna.settled();
  await surface.queue;
  await engine.settled();
  await luna.settled();
}

/**
 * The UF8 sends controller messages on a port, as [cc, value] pairs. Its MIDI CC page N is set
 * to MIDI channel N in SSL 360, so `page` 1-5 is also the channel.
 */
async function uf8(ctx, messages, port = 'p5', page = 1) {
  ctx.engine.receiveMidi(port, messages.map(([cc, value]) => [0xb0 + page - 1, cc, value]));
  await quiet(ctx);
}
const onPage = (page) => (ctx, messages, port = 'p5') => uf8(ctx, messages, port, page);

/** Every touch that was taken has been released: a release is sent without being awaited. */
async function untouched(ctx) {
  const count = (suffix) => ctx.engine.touches.filter((t) => t.endsWith(suffix)).length;
  await vi.waitFor(() => expect(count(':off')).toBe(count(':on')));
  await quiet(ctx);
}

/** All trim moves released and everything written. */
async function released(ctx) {
  await ctx.surface.settle();
  await quiet(ctx);
  await untouched(ctx);
}

async function selectInLuna(ctx, id) {
  ctx.engine.setValue(CONTEXT, 'last_selected_track', id);
  ctx.engine.setValue(CONTEXT, 'selection_tracks', id ? [id] : null);
  await quiet(ctx);
}

const normalized = (ctx, id, side = 'mono') => ctx.engine.value(trimPath(id, side), 'normalized_value');
const inverted = (ctx, id, side = 'mono') => ctx.engine.value(phasePath(id, side), 'real_value');
const saturation = (ctx, id) => ctx.engine.value(tapeParam(id, 'sat_amt'), 'normalized_value');
const shown = (ctx, path) => ctx.engine.value(path, 'string_value');
// What was written to LUNA's mixer: not the touches, and not the Add On's own backup of its settings.
const writes = (ctx) => ctx.engine.requests.filter((r) => r.verb !== 'get' && !r.verb.endsWith('subscribe') && !r.path.endsWith('/set_touch') && !r.path.includes('/storage') && !r.path.startsWith('/preferences'));

describe('pickup and naming rules', () => {
  it('lets a control take over only once it reaches the trim', () => {
    const pick = (previous, value, extra = {}) => logic.takesOver({ mode: 'pickup', active: false, previous, value, target: 99, ...extra });
    expect(pick(undefined, 10)).toBe(false);       // far away, first message
    expect(pick(10, 60)).toBe(false);              // still below
    expect(pick(120, 110)).toBe(false);            // still above
    expect(pick(undefined, 98)).toBe(true);        // arrives at it
    expect(pick(90, 104)).toBe(true);              // passes it in one step
    expect(pick(99, 110)).toBe(true);              // already agreed, so it follows straight away
    expect(pick(10, 60, { active: true })).toBe(true);
    expect(pick(undefined, 10, { mode: 'jump' })).toBe(true);
  });

  it('names a controller by port, channel and number', () => {
    expect(logic.portOf('SSL V-MIDI Port 6 Source')).toBe('6');
    expect(logic.portOf('IAC Driver Bus 1')).toBe('IAC Driver Bus 1');
    expect(logic.keyOf('6', 0, 65)).toBe('6|0:65');
    expect(logic.keyText('6|0:65')).toBe('P6 Ch 1 CC 65');
    expect(logic.keyText('IAC Driver Bus 1|1:7')).toBe('IAC Driver Bus 1 Ch 2 CC 7');
  });

  it('names a key that sends a program change apart from a controller', () => {
    expect(logic.keyOf('5', 0, 3, true)).toBe('5|0:p3');
    expect(logic.keyText('5|0:p3')).toBe('P5 Ch 1 PC 3');
  });
});

describe('UF8 Trim and Phase', () => {
  it('hears only the chosen ports, and finds the MIDI CC layer ports by itself', async () => {
    const ctx = await connected({ settings: { mode: 'jump' } });
    expect(ctx.surface.view().listening).toEqual(['SSL V-MIDI Port 5', 'SSL V-MIDI Port 6']);
    expect(ctx.surface.view().devices).toEqual(['SSL V-MIDI Port 1', 'SSL V-MIDI Port 5', 'SSL V-MIDI Port 6', 'SSL V-MIDI Port 9']);

    // LUNA's own control-surface traffic on Port 1 uses these controller numbers too.
    await uf8(ctx, [[CC.trim, 30], [CC.phase, 127]], 'p1');
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBe(UNITY);
    expect(inverted(ctx, 'Kick')).toBe(false);

    // The same numbers on the second UF8's port are a different controller.
    await uf8(ctx, [[CC.trim, 30]], 'p6');
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBe(UNITY);

    // One port alone, by name: the other ports go quiet.
    ctx.surface.setDevice('SSL V-MIDI Port 5');
    await quiet(ctx);
    expect(ctx.surface.view().listening).toEqual(['SSL V-MIDI Port 5']);
    await uf8(ctx, [[CC.trim, 30]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(30 / 127, 6);
    // The choice is kept by name, for the next launch.
    expect(new logic.Surface({ storage: ctx.storage }).settings.device).toBe('SSL V-MIDI Port 5');

    // Another layer's ports.
    ctx.surface.setDevice('@3');
    await quiet(ctx);
    expect(ctx.surface.view().listening).toEqual(['SSL V-MIDI Port 9']);
    ctx.surface.setDevice('Gone');
    await quiet(ctx);
    expect(ctx.surface.view().listening).toEqual([]);
    await uf8(ctx, [[CC.trim, 90]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(30 / 127, 6);
  });

  it('runs sixteen strips from two UF8s that send the same numbers on their own ports', async () => {
    const ctx = await connected({ map: MAP16, names: NAMES70, settings: { mode: 'jump', units: 2 } });
    expect(ctx.surface.view().page).toEqual({ index: 0, number: 1, tape: false, from: 1, to: 16, total: 70, size: 16, label: 'Tracks 1\u201316 of 70' });
    expect(ctx.surface.view().strips.map((s) => s.name)).toEqual(NAMES70.slice(0, 16));

    await uf8(ctx, [[CC.trim, 40], [CC.phase + 1, 127]]);          // first UF8: strips 1 and 2
    await uf8(ctx, [[CC.trim, 80], [CC.phase + 1, 127]], 'p6');    // second UF8: strips 9 and 10
    await released(ctx);
    expect(normalized(ctx, 'T1')).toBeCloseTo(40 / 127, 6);
    expect(normalized(ctx, 'T9')).toBeCloseTo(80 / 127, 6);
    expect(inverted(ctx, 'T2')).toBe(true);
    expect(inverted(ctx, 'T10')).toBe(true);

    // Back to one UF8: eight strips, eight tracks to a page, and the second unit's controls do nothing.
    await ctx.surface.configure({ units: 1 });
    await quiet(ctx);
    expect(ctx.surface.view().page).toMatchObject({ from: 1, to: 8, size: 8 });
    expect(ctx.surface.view().strips.length).toBe(8);
    await uf8(ctx, [[CC.trim + 1, 20]], 'p6');
    await released(ctx);
    expect(normalized(ctx, 'T10')).toBe(UNITY);
    expect(new logic.Surface({ storage: ctx.storage }).settings.units).toBe(1);
    // A new install is two UF8s.
    expect(new logic.Surface({ storage: memoryStorage() }).settings.units).toBe(2);
  });

  it('follows the UF8 pages: page N arrives on channel N and shows the next sixteen tracks', async () => {
    const ctx = await connected({ map: MAP16, names: NAMES70, settings: { mode: 'jump', units: 2 } });
    // Nothing is sent when PAGE is pressed: the first control moved on a page says which it is.
    await onPage(2)(ctx, [[CC.trim, 30]]);                         // UF8 1, V-Pot 1 on page 2
    expect(ctx.surface.view().page).toMatchObject({ number: 2, from: 17, to: 32, label: 'Tracks 17\u201332 of 70' });
    expect(ctx.surface.view().strips[0]).toMatchObject({ number: 17, name: 'T17' });
    await onPage(2)(ctx, [[CC.trim + 7, 31], [CC.phase, 127]], 'p6');   // UF8 2: strips 16 and 9
    await released(ctx);
    expect(normalized(ctx, 'T17')).toBeCloseTo(30 / 127, 6);
    expect(normalized(ctx, 'T32')).toBeCloseTo(31 / 127, 6);
    expect(inverted(ctx, 'T25')).toBe(true);
    expect(normalized(ctx, 'T1')).toBe(UNITY);

    await onPage(3)(ctx, [[CC.trim, 33]]);
    await onPage(4)(ctx, [[CC.trim, 34]], 'p6');                   // strip 9 on page 4 is track 57
    await released(ctx);
    expect(normalized(ctx, 'T33')).toBeCloseTo(33 / 127, 6);
    expect(normalized(ctx, 'T57')).toBeCloseTo(34 / 127, 6);
    expect(ctx.surface.view().page).toMatchObject({ number: 4, from: 49, to: 64, label: 'Tracks 49\u201364 of 70' });

    // Page 5 is the tape page: a V-Pot or soft key there shows the page and edits nothing.
    const before = writes(ctx).length;
    await onPage(5)(ctx, [[CC.trim, 99], [CC.phase, 127]]);
    await released(ctx);
    expect(ctx.surface.view().page).toMatchObject({ number: 5, tape: true, label: 'Tape keys and delay' });
    expect(writes(ctx).length).toBe(before);
    // A sixth channel is no page of this control.
    expect(await ctx.surface.receive('5', 5, CC.trim, 10)).toBe('unmapped');

    // Back on page 1, and the panel's own page tabs do the same.
    await uf8(ctx, [[CC.trim + 1, 12]]);
    await released(ctx);
    expect(ctx.surface.view().page.number).toBe(1);
    expect(normalized(ctx, 'T2')).toBeCloseTo(12 / 127, 6);
    await ctx.surface.setPage(2);
    expect(ctx.surface.view().strips[0].name).toBe('T33');
  });

  it('shows a page that is past the last track as empty', async () => {
    const ctx = await connected({ map: MAP16, names: NAMES20, settings: { mode: 'jump', units: 2 } });
    await onPage(2)(ctx, [[CC.trim + 3, 50]]);                     // strip 4 is track 20
    await onPage(2)(ctx, [[CC.trim + 4, 51]]);                     // strip 5 has no track
    await released(ctx);
    expect(ctx.surface.view().page.label).toBe('Tracks 17\u201320 of 20');
    expect(normalized(ctx, 'T20')).toBeCloseTo(50 / 127, 6);
    expect(await ctx.surface.receive('5', 2, CC.trim, 10)).toBe('no-track');
    expect(ctx.surface.view().page.label).toBe('No tracks on this page (20 in session)');
    expect(ctx.surface.view().strips.every((s) => !s.hasTrack)).toBe(true);
  });

  it('refuses to learn a controller that already has another job', async () => {
    // Two UF8s sharing one port send the same numbers: learning the second must not undo the first.
    const ctx = await connected({ map: { trim1: MAP.trim1, trim2: MAP.trim2 }, settings: { units: 2 } });
    await ctx.surface.rebind();
    ctx.surface.learn(['trim9', 'trim10']);
    await uf8(ctx, [[CC.trim, 64]]);
    expect(ctx.surface.view().learning).toMatchObject({ id: 'trim9', left: 2, clash: { control: `P5 Ch 1 CC ${CC.trim}`, owner: 'Strip 1 trim' } });
    expect(ctx.surface.settings.map).toEqual({ trim1: MAP.trim1, trim2: MAP.trim2 });

    // The same knob on the second UF8's own port, or on another channel, is fine.
    await uf8(ctx, [[CC.trim, 64]], 'p6');
    expect(ctx.surface.view().learning).toMatchObject({ id: 'trim10', left: 1, clash: null });
    // Channels 2-4 of the same port are strip 1's trim on pages 2-4, so they are refused too.
    await onPage(4)(ctx, [[CC.trim, 64]]);
    expect(ctx.surface.view().learning).toMatchObject({ id: 'trim10', clash: { control: `P5 Ch 4 CC ${CC.trim}`, owner: 'Strip 1 trim' } });
    await onPage(9)(ctx, [[CC.trim, 64]]);
    expect(ctx.surface.view().learning).toBeNull();
    expect(ctx.surface.settings.map).toEqual({ trim1: MAP.trim1, trim2: MAP.trim2, trim9: `6|0:${CC.trim}`, trim10: `5|8:${CC.trim}` });
    // The second UF8 on channel 9 pages on channels 9-12.
    ctx.clock.ms += 1000;
    ctx.surface.configure({ mode: 'jump' });
    await onPage(10)(ctx, [[CC.trim, 22]]);
    await released(ctx);
    expect(ctx.surface.view().page.number).toBe(2);
    await uf8(ctx, [[CC.trim, 23]]);
    await released(ctx);

    // Learning a group again may reshuffle that group's own controllers.
    ctx.clock.ms += 1000;
    ctx.surface.learn(['trim1', 'trim2']);
    await uf8(ctx, [[CC.trim + 1, 5]]);
    expect(ctx.surface.settings.map.trim1).toBe(MAP.trim2);
    expect(ctx.surface.settings.map.trim2).toBeUndefined();      // one controller, one job
    await uf8(ctx, [[CC.trim, 5]]);
    expect(ctx.surface.settings.map).toMatchObject({ trim1: MAP.trim2, trim2: MAP.trim1 });

    // One job can be cleared by itself, which frees its controller for another.
    ctx.surface.forget('trim9');
    ctx.surface.learn(['selTrim']);
    await uf8(ctx, [[CC.trim, 64]], 'p6');
    expect(ctx.surface.settings.map.selTrim).toBe(`6|0:${CC.trim}`);
    expect(ctx.surface.settings.map.trim9).toBeUndefined();
  });

  it('learns controllers in order, skipping a knob that is still turning', async () => {
    const ctx = await connected({ map: {} });
    ctx.surface.learn(['trim1', 'trim2']);
    expect(ctx.surface.view().learning).toMatchObject({ id: 'trim1', left: 2 });
    await uf8(ctx, [[50, 64], [50, 65], [50, 66]]);            // V-Pot 1, still turning
    expect(ctx.surface.view().learning).toMatchObject({ id: 'trim2', left: 1 });
    await uf8(ctx, [[51, 10], [51, 11]]);                      // V-Pot 2
    expect(ctx.surface.view().learning).toBeNull();
    expect(ctx.surface.settings.map).toEqual({ trim1: '5|0:50', trim2: '5|0:51' });
    expect(ctx.surface.view().mapped.trim2).toBe('P5 Ch 1 CC 51');

    // The knob that was just learned comes to rest without editing anything...
    ctx.surface.configure({ mode: 'jump' });
    await uf8(ctx, [[51, 12], [51, 13]]);
    await released(ctx);
    expect(normalized(ctx, 'Snare')).toBe(UNITY);
    expect(ctx.engine.touches).toEqual([]);
    // ...and works once it has.
    ctx.clock.ms += 1000;
    await uf8(ctx, [[51, 14]]);
    await released(ctx);
    expect(normalized(ctx, 'Snare')).toBeCloseTo(14 / 127, 6);

    // The map is saved for the next launch.
    expect(new logic.Surface({ storage: ctx.storage }).settings.map).toEqual({ trim1: '5|0:50', trim2: '5|0:51' });
  });

  it('picks a trim up, then follows the knob as one touched move', async () => {
    const ctx = await connected();
    const requestsBefore = writes(ctx).length;

    // The UF8 knob sits far below the trim: nothing moves, and the panel says which way to turn.
    await uf8(ctx, [[CC.trim + 2, 10], [CC.trim + 2, 40]]);
    expect(ctx.surface.view().strips[2]).toMatchObject({ name: 'Hat', waiting: 'up', moving: false });
    expect(writes(ctx).length).toBe(requestsBefore);
    expect(ctx.engine.touches).toEqual([]);

    // It reaches the trim (99) and carries on up.
    await uf8(ctx, [[CC.trim + 2, 98], [CC.trim + 2, 104], [CC.trim + 2, 110]]);
    expect(ctx.surface.view().strips[2]).toMatchObject({ waiting: '', moving: true });
    await released(ctx);
    expect(normalized(ctx, 'Hat')).toBeCloseTo(110 / 127, 6);
    expect(ctx.engine.touches).toEqual([`${trimPath('Hat')}:on`, `${trimPath('Hat')}:off`]);
    expect(ctx.surface.view().strips[2].moving).toBe(false);
    for (const id of NAMES.filter((n) => n !== 'Hat')) expect(normalized(ctx, id)).toBe(UNITY);

    // The knob and the trim now agree, so the next move follows at once, as a second step.
    await uf8(ctx, [[CC.trim + 2, 100]]);
    await released(ctx);
    expect(normalized(ctx, 'Hat')).toBeCloseTo(100 / 127, 6);
    expect(ctx.engine.touches.length).toBe(4);

    // Changed in LUNA meanwhile: the knob no longer matches and has to pick up again.
    ctx.engine.setValue(trimPath('Hat'), 'normalized_value', 0.2);
    await quiet(ctx);
    await uf8(ctx, [[CC.trim + 2, 101]]);
    await released(ctx);
    expect(normalized(ctx, 'Hat')).toBe(0.2);
    expect(ctx.surface.view().strips[2].waiting).toBe('down');
  });

  it('jumps straight to the knob in jump mode', async () => {
    const ctx = await connected({ settings: { mode: 'jump' } });
    await uf8(ctx, [[CC.trim, 10]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(10 / 127, 6);
    expect(ctx.engine.touches).toEqual([`${trimPath('Kick')}:on`, `${trimPath('Kick')}:off`]);
  });

  it('releases a move by itself once the knob has been still', async () => {
    const ctx = await connected({ settings: { mode: 'jump' }, idleMs: 15 });
    await uf8(ctx, [[CC.trim, 64]]);
    await ctx.surface.idle();                  // no settle(): the idle timer ends the move
    await untouched(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(64 / 127, 6);
    expect(ctx.engine.touches).toEqual([`${trimPath('Kick')}:on`, `${trimPath('Kick')}:off`]);
  });

  it('flips phase on every press of a latching key, one touched edit each', async () => {
    const ctx = await connected();
    await uf8(ctx, [[CC.phase + 1, 127]]);                       // key goes on
    expect(inverted(ctx, 'Snare')).toBe(true);
    expect(ctx.surface.view().strips[1].inverted).toBe(true);
    expect(ctx.engine.touches).toEqual([`${phasePath('Snare')}:on`, `${phasePath('Snare')}:off`]);
    await uf8(ctx, [[CC.phase + 1, 0]]);                         // next press: key goes off
    expect(inverted(ctx, 'Snare')).toBe(false);
    expect(ctx.engine.touches.length).toBe(4);
    expect(inverted(ctx, 'Kick')).toBe(false);
  });

  it('acts on press only when the keys are momentary', async () => {
    const ctx = await connected({ settings: { keys: 'momentary' } });
    await uf8(ctx, [[CC.phase, 127], [CC.phase, 0]]);            // press and release
    expect(inverted(ctx, 'Kick')).toBe(true);
    // The trim reset key likewise: its release does not reset again.
    expect(await ctx.surface.receive('5', 0, CC.reset, 127)).toBe('reset');
    expect(await ctx.surface.receive('5', 0, CC.reset, 0)).toBe('release');
  });

  it('gives the ninth pair to the track selected in LUNA, and to none when nothing is', async () => {
    const ctx = await connected({ settings: { mode: 'jump' } });
    // With nothing selected the SDK still names a track; the pair must not edit it.
    expect(ctx.session.focusedTrack.value?.id).toBe('Kick');
    expect(ctx.surface.view().selected.hasTrack).toBe(false);
    await uf8(ctx, [[CC.selTrim, 20], [CC.selPhase, 127]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBe(UNITY);
    expect(inverted(ctx, 'Kick')).toBe(false);
    expect(ctx.engine.touches).toEqual([]);

    await selectInLuna(ctx, 'Bass');
    expect(ctx.surface.view().selected).toMatchObject({ name: 'Bass', hasTrim: true, hasPhase: true, inverted: false });
    await uf8(ctx, [[CC.selTrim, 20], [CC.selPhase, 0]]);
    await released(ctx);
    expect(normalized(ctx, 'Bass')).toBeCloseTo(20 / 127, 6);
    expect(inverted(ctx, 'Bass')).toBe(true);

    await selectInLuna(ctx, 'Vox');
    expect(ctx.surface.view().selected.name).toBe('Vox');
    await uf8(ctx, [[CC.selPhase, 127]]);
    expect(inverted(ctx, 'Vox')).toBe(true);
    expect(inverted(ctx, 'Bass')).toBe(true);                    // left as it was
  });

  it('ends a move whose strip changed track when the page changes', async () => {
    const ctx = await connected({ settings: { mode: 'jump' } });
    expect(ctx.surface.view().page).toMatchObject({ from: 1, to: 8, total: 10, size: 8 });
    expect(ctx.surface.view().strips.map((s) => s.name)).toEqual(NAMES.slice(0, 8));

    await uf8(ctx, [[CC.trim, 50]]);                             // Kick, move still open
    expect(ctx.surface.view().strips[0].moving).toBe(true);
    await onPage(2)(ctx, [[CC.phase + 1, 127]]);                 // page 2, strip 2: FX
    await untouched(ctx);
    expect(ctx.surface.view().page).toMatchObject({ from: 9, to: 10, label: 'Tracks 9\u201310 of 10' });
    expect(ctx.surface.view().strips.map((s) => s.name)).toEqual(['Pad', 'FX', '', '', '', '', '', '']);
    expect(ctx.surface.view().strips[0].number).toBe(9);
    expect(ctx.engine.touches.slice(0, 2)).toEqual([`${trimPath('Kick')}:on`, `${trimPath('Kick')}:off`]);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(50 / 127, 6);
    expect(inverted(ctx, 'FX')).toBe(true);

    await onPage(2)(ctx, [[CC.trim, 60], [CC.trim + 4, 60]]);    // strip 5 is empty now
    await released(ctx);
    expect(normalized(ctx, 'Pad')).toBeCloseTo(60 / 127, 6);
    expect(normalized(ctx, 'Keys')).toBe(UNITY);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(50 / 127, 6);
  });

  it('leaves a track without trim or phase controls alone', async () => {
    const ctx = await connected({ settings: { mode: 'jump' }, bare: ['Kick'] });
    expect(ctx.surface.view().strips[0]).toMatchObject({ name: 'Kick', hasTrim: false, hasPhase: false });
    const before = writes(ctx).length;
    await uf8(ctx, [[CC.trim, 50], [CC.phase, 127]]);
    await released(ctx);
    expect(writes(ctx).length).toBe(before);
    expect(ctx.engine.touches).toEqual([]);
  });

  it('moves and inverts both sides of a left/right pair together', async () => {
    const ctx = await connected({ settings: { mode: 'jump' }, stereo: ['Keys'] });
    await uf8(ctx, [[CC.trim + 4, 80], [CC.phase + 4, 127]]);
    await released(ctx);
    expect(normalized(ctx, 'Keys', 'left')).toBeCloseTo(80 / 127, 6);
    expect(normalized(ctx, 'Keys', 'right')).toBeCloseTo(80 / 127, 6);
    expect(inverted(ctx, 'Keys', 'left')).toBe(true);
    expect(inverted(ctx, 'Keys', 'right')).toBe(true);
  });

  it('flips phase from the panel button', async () => {
    const ctx = await connected();
    await ctx.surface.togglePhase(3);
    await quiet(ctx);
    expect(inverted(ctx, 'Bass')).toBe(true);
    await ctx.surface.togglePhase(logic.SELECTED);               // nothing selected: nothing to flip
    await quiet(ctx);
    expect(ctx.engine.touches).toEqual([`${phasePath('Bass')}:on`, `${phasePath('Bass')}:off`]);
  });

  it('sends nothing to the UF8 unless feedback is turned on', async () => {
    const ctx = await connected();
    await uf8(ctx, [[CC.phase, 127]]);
    ctx.engine.setValue(trimPath('Kick'), 'normalized_value', 0.5);
    await released(ctx);
    expect(ctx.engine.midiSent).toEqual([]);
  });

  it('with feedback on, tells the UF8 what LUNA shows and ignores the echo', async () => {
    const ctx = await connected({ map: { trim1: MAP.trim1, phase1: MAP.phase1 }, settings: { feedback: true } });
    await released(ctx);
    const sent = () => ctx.engine.midiSent.map((m) => m.bytes);
    // Both mapped controls are announced once: trim at 99, phase off.
    expect(sent()).toEqual([[0xb0, CC.trim, UNITY_CC], [0xb0, CC.phase, 0]]);
    expect(ctx.engine.midiSent.every((m) => ctx.engine.isMidiOutputPortUid(m.outputPortUid))).toBe(true);

    // A UF8 that plays the values straight back must not flip the phase or start a move.
    await uf8(ctx, [[CC.trim, UNITY_CC], [CC.phase, 0]]);
    await released(ctx);
    expect(inverted(ctx, 'Kick')).toBe(false);
    expect(ctx.engine.touches).toEqual([]);
    expect(sent().length).toBe(2);

    // Trim changed in LUNA: the UF8 is told, once.
    ctx.engine.setValue(trimPath('Kick'), 'normalized_value', 0.5);
    await quiet(ctx);
    await released(ctx);
    expect(sent().slice(2)).toEqual([[0xb0, CC.trim, 64]]);

    // The UF8 now sits on the trim, so its knob follows without pickup; what the UF8 itself
    // sent is not sent back to it.
    ctx.clock.ms += 1000;
    await uf8(ctx, [[CC.trim, 66], [CC.phase, 127]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(66 / 127, 6);
    expect(inverted(ctx, 'Kick')).toBe(true);
    expect(sent().length).toBe(3);
  });
  it('resets a trim with the V-Pot switch, and the V-Pot carries on from there', async () => {
    const ctx = await connected({ settings: { mode: 'jump' } });
    await uf8(ctx, [[CC.trim, 30]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo(30 / 127, 6);
    ctx.engine.touches.length = 0;

    await uf8(ctx, [[CC.reset, 127]]);                           // V-Pot 1 pressed
    await untouched(ctx);
    expect(normalized(ctx, 'Kick')).toBe(UNITY);                 // LUNA's default for the control
    expect(ctx.engine.touches).toEqual([`${trimPath('Kick')}:on`, `${trimPath('Kick')}:off`]);   // one undo step
    expect(ctx.engine.requests.some((r) => r.path === `${trimPath('Kick')}/set_control_default_value`)).toBe(true);

    // The V-Pot still holds 30. Its next step moves the trim one step from 0 dB, not back to 30.
    await uf8(ctx, [[CC.trim, 31]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo((UNITY_CC + 1) / 127, 6);
    await uf8(ctx, [[CC.trim, 28]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo((UNITY_CC - 2) / 127, 6);

    // In pick up mode the V-Pot is not left waiting either.
    await ctx.surface.configure({ mode: 'pickup' });
    await uf8(ctx, [[CC.reset + 1, 0]]);                         // a latching key's second press sends 0
    await uf8(ctx, [[CC.trim, 29]]);
    await released(ctx);
    expect(normalized(ctx, 'Kick')).toBeCloseTo((UNITY_CC - 1) / 127, 6);
    expect(normalized(ctx, 'Snare')).toBe(UNITY);

    // A reset on page 2 resets that page's track, and the panel can reset too.
    await onPage(2)(ctx, [[CC.trim, 99]]);
    await onPage(2)(ctx, [[CC.trim, 90]]);
    await released(ctx);
    expect(normalized(ctx, 'Pad')).toBeCloseTo(90 / 127, 6);
    await onPage(2)(ctx, [[CC.reset, 127]]);
    await untouched(ctx);
    expect(normalized(ctx, 'Pad')).toBe(UNITY);
    expect(normalized(ctx, 'Kick')).toBeCloseTo((UNITY_CC - 1) / 127, 6);
    // Page 2's V-Pot (it holds 90) carries on from 0 dB too: each page's V-Pot is its own control.
    await onPage(2)(ctx, [[CC.trim, 91]]);
    await released(ctx);
    expect(normalized(ctx, 'Pad')).toBeCloseTo((UNITY_CC + 1) / 127, 6);
    await uf8(ctx, [[CC.trim + 1, 99]]);
    await uf8(ctx, [[CC.trim + 1, 80]]);
    await released(ctx);
    await ctx.surface.resetStrip(1);
    await untouched(ctx);
    expect(normalized(ctx, 'Snare')).toBe(UNITY);
  });

  it('sets tape saturation from the faders, on the track the page puts under them', async () => {
    const ctx = await connected({ tape: ['Kick', 'Pad'] });
    expect(ctx.surface.view().strips[0]).toMatchObject({ hasSat: true, sat: '25', satPosition: 0.25 });
    expect(ctx.surface.view().strips[1]).toMatchObject({ hasSat: false });     // Snare has no tape machine

    // Pick up: the fader does nothing until it reaches the saturation's value (25% is 32).
    await uf8(ctx, [[CC.sat, 100]]);
    expect(ctx.surface.view().strips[0].satWaiting).toBe('down');
    expect(saturation(ctx, 'Kick')).toBe(0.25);
    await uf8(ctx, [[CC.sat, 60], [CC.sat, 31], [CC.sat, 20]]);
    expect(ctx.surface.view().strips[0].satMoving).toBe(true);
    await released(ctx);
    expect(saturation(ctx, 'Kick')).toBeCloseTo(20 / 127, 6);
    const sat = tapeParam('Kick', 'sat_amt');
    expect(ctx.engine.touches).toEqual([`${sat}:on`, `${sat}:off`]);          // one undo step for the move
    expect(normalized(ctx, 'Kick')).toBe(UNITY);                              // the trim is another control

    await uf8(ctx, [[CC.sat + 1, 32]]);                                       // no tape on Snare
    expect(await ctx.surface.receive('5', 0, CC.sat + 1, 33)).toBe('no-control');
    await onPage(2)(ctx, [[CC.sat, 32], [CC.sat, 50]]);                       // page 2, fader 1: Pad
    await released(ctx);
    expect(saturation(ctx, 'Pad')).toBeCloseTo(50 / 127, 6);
    expect(saturation(ctx, 'Kick')).toBeCloseTo(20 / 127, 6);

    // A value changed in LUNA shows in the panel.
    ctx.engine.setValue(tapeParam('Pad', 'sat_amt'), 'string_value', '77');
    await quiet(ctx);
    expect(ctx.surface.view().strips[0].sat).toBe('77');
  });

  it('finds the saturation of a tape machine put on a track later', async () => {
    const ctx = await connected({ settings: { mode: 'jump' } });
    expect(ctx.surface.view().strips[0].hasSat).toBe(false);
    addTape(ctx.engine, 'Kick');
    await quiet(ctx);
    await ctx.surface.settle();
    await quiet(ctx);
    expect(ctx.surface.view().strips[0]).toMatchObject({ hasSat: true, sat: '25' });
    await uf8(ctx, [[CC.sat, 64]]);
    await released(ctx);
    expect(saturation(ctx, 'Kick')).toBeCloseTo(64 / 127, 6);
  });

  it('works the selected track\'s tape machine from the eight tape keys on page 5', async () => {
    const ctx = await connected({ map: TAPE_MAP, tape: ['Kick', 'Snare'], machines: true });
    const tape = onPage(5);
    // No track selected: the keys show the tape page and change nothing.
    const before = writes(ctx).length;
    await tape(ctx, [[CC.phase + 1, 127]]);
    expect(ctx.surface.view().page).toMatchObject({ number: 5, tape: true });
    expect(ctx.surface.view().tape).toMatchObject({ hasTrack: false });
    expect(writes(ctx).length).toBe(before);

    await selectInLuna(ctx, 'Snare');
    expect(ctx.surface.view().tape).toMatchObject({ hasTrack: true, name: 'Snare', machine: 'Studer A800' });
    expect(ctx.surface.view().tape.keys.map((k) => [k.n, k.label, k.found, k.value])).toEqual([
      [1, 'Tape on/off', true, 'On'],
      [2, 'Tape type', true, '250'],
      [3, 'IPS', true, '15 IPS'],
      [4, 'CAL', true, '+6'],
      [5, 'ATR-102 controls', true, 'Opens the editor'],
      [6, 'Auto Cal', false, ''],
      [7, 'Noise', false, ''],                                   // "Hiss Noise" is a level, not a switch
      [8, 'NAB', false, ''],
    ]);

    // Key 1: the track's tape Power, through LUNA's own in/out command.
    await tape(ctx, [[CC.phase, 127]]);
    expect(ctx.engine.value(tapeParam('Snare', 'bypass'), 'string_value')).toBe('bypassed');
    expect(ctx.surface.view().tape.keys[0].value).toBe('Off');
    expect(ctx.engine.value(tapeParam('Kick', 'bypass'), 'string_value')).toBe('in');
    await tape(ctx, [[CC.phase, 0]]);                            // latching: the next press sends 0
    expect(ctx.surface.view().tape.keys[0].value).toBe('On');

    // Key 2 steps the tape type on the track's machine (B), wrapping after GP9; machine A is left alone.
    const type = `${MACHINE}/controls/p3`;
    const seen = [];
    for (let press = 0; press < 5; press++) {
      await tape(ctx, [[CC.phase + 1, press % 2 ? 0 : 127]]);
      await untouched(ctx);
      seen.push(shown(ctx, type));
    }
    expect(seen).toEqual(['456', '900', 'GP9', '250', '456']);
    expect(shown(ctx, '/sessions/abc/tape_machines/0/controls/p3')).toBe('250');
    expect(ctx.surface.view().tape.keys[1].value).toBe('456');
    // Each press is one touched edit: one undo step.
    expect(ctx.engine.touches.filter((t) => t.startsWith(type)).length).toBe(10);

    // Key 3 steps the speed from 15 on to 30, OFF and 7.5; key 4 the calibration from +6.
    for (const expected of ['30 IPS', 'OFF', '7.5 IPS']) {
      await tape(ctx, [[CC.phase + 2, 127]]);
      expect(shown(ctx, `${MACHINE}/controls/p4`)).toBe(expected);
    }
    for (const expected of ['+7.5', '+9', '+3']) {
      await tape(ctx, [[CC.phase + 3, 127]]);
      expect(shown(ctx, `${MACHINE}/controls/p5`)).toBe(expected);
    }
    // Key 5 opens the machine's editor, as no parameter opens its extra controls.
    await tape(ctx, [[CC.phase + 4, 127]]);
    expect(ctx.engine.requests.some((r) => r.path === '/gui/show_plugin' && r.data.insert_type === 'tape')).toBe(true);
    // Keys 6-8 find nothing on this machine and change nothing.
    const quietKeys = writes(ctx).length;
    expect(await ctx.surface.receive('5', 4, CC.phase + 5, 127)).toBe('no-control');
    expect(await ctx.surface.receive('5', 4, CC.phase + 6, 127)).toBe('no-control');
    expect(await ctx.surface.receive('5', 4, CC.phase + 7, 127)).toBe('no-control');
    expect(writes(ctx).length).toBe(quietKeys);
    // The phase keys these are on page 1 did nothing on page 5.
    expect(inverted(ctx, 'Kick')).toBe(false);
    expect(inverted(ctx, 'Snare')).toBe(false);

    // The report lists what LUNA has, for when a name does not match.
    const report = ctx.surface.tapeReport();
    expect(report).toContain('plugin_id=uaudio_studer_a800_console');
    expect(report).toContain('sat_amt | Saturation | 25 | continuous');
    expect(report).toContain('p4 | IPS | 7.5 IPS | steps: OFF, 7.5 IPS, 15 IPS, 30 IPS');
    expect(report).toContain(`Machine: uid=machine-b path=${MACHINE}`);
    expect(report).toContain('key 7 Noise: not found');
  });

  it('steps a tape key only through the values asked for, skipping any others the machine has', async () => {
    const ctx = await connected({
      map: TAPE_MAP, tape: ['Kick'], machines: true,
      setup: (engine) => addSteps(engine, `${MACHINE}/controls/p4`, 'IPS', ['OFF', '3.75 IPS', '7.5 IPS', '15 IPS', '30 IPS'], 0),
    });
    await selectInLuna(ctx, 'Kick');
    const seen = [];
    for (let press = 0; press < 5; press++) {
      await onPage(5)(ctx, [[CC.phase + 2, 127]]);
      seen.push(shown(ctx, `${MACHINE}/controls/p4`));
    }
    expect(seen).toEqual(['7.5 IPS', '15 IPS', '30 IPS', 'OFF', '7.5 IPS']);
  });

  it('works an ATR-102 on a selected bus: head for key 3, and keys 6 to 8', async () => {
    const atr = (name) => tapeParam('Mix', name, 'buses');
    const ctx = await connected({
      map: TAPE_MAP,
      setup: (engine) => {
        engine.addBus('abc', 'Mix', {});
        addTape(engine, 'Mix', { plugin: 'uaudio_ampex_atr_102_ext', name: 'Ampex ATR-102', owner: 'buses' });
        addSteps(engine, atr('tape_type'), 'Tape Type', ['250', '456', '900', 'GP9', '35-90', '111'], 3);
        addSteps(engine, atr('speed'), 'Tape Speed', ['3.75 IPS', '7.5 IPS', '15 IPS', '30 IPS'], 2);
        addSteps(engine, atr('head'), 'Head Width', ['1/4"', '1/2"', '1"'], 1);
        addSteps(engine, atr('cal'), 'Cal Level', ['+3 dB', '+6 dB', '+7.5 dB', '+9 dB']);
        addSteps(engine, atr('auto_cal'), 'Auto Cal', ['Off', 'On']);
        addSteps(engine, atr('noise'), 'Noise', ['Off', 'On'], 1);
        addSteps(engine, atr('emphasis'), 'Emphasis EQ', ['NAB', 'CCIR']);
      },
    });
    const tape = onPage(5);
    await selectInLuna(ctx, 'Mix');
    expect(ctx.surface.view().tape).toMatchObject({ name: 'Mix', machine: 'Ampex ATR-102' });
    expect(ctx.surface.view().tape.keys.map((k) => [k.label, k.value])).toEqual([
      ['Tape on/off', 'On'], ['Tape type', 'GP9'], ['Head', '1/2"'], ['CAL', '+3 dB'],
      ['ATR-102 controls', 'Opens the editor'], ['Auto Cal', 'Off'], ['Noise', 'On'], ['NAB', 'NAB'],
    ]);
    // The selected-track pair is for tracks: a bus gives it nothing.
    expect(ctx.surface.view().selected.hasTrack).toBe(false);

    await tape(ctx, [[CC.phase + 1, 127]]);                      // tape type: GP9 wraps to 250, past the others
    expect(shown(ctx, atr('tape_type'))).toBe('250');
    await tape(ctx, [[CC.phase + 2, 127]]);                      // head, not speed
    expect(shown(ctx, atr('head'))).toBe('1"');
    expect(shown(ctx, atr('speed'))).toBe('15 IPS');
    await tape(ctx, [[CC.phase + 3, 127]]);
    expect(shown(ctx, atr('cal'))).toBe('+6 dB');
    await tape(ctx, [[CC.phase + 5, 127]]);
    expect(shown(ctx, atr('auto_cal'))).toBe('On');
    await tape(ctx, [[CC.phase + 6, 127]]);
    expect(shown(ctx, atr('noise'))).toBe('Off');
    await tape(ctx, [[CC.phase + 7, 127]]);
    expect(shown(ctx, atr('emphasis'))).toBe('CCIR');
    await tape(ctx, [[CC.phase + 7, 0]]);
    expect(shown(ctx, atr('emphasis'))).toBe('NAB');
    expect(ctx.surface.view().tape.keys[7].value).toBe('NAB');
    // The panel's own buttons press the same keys.
    expect(await ctx.surface.tapeKey(7)).toBe('tape');
    await quiet(ctx);
    expect(shown(ctx, atr('noise'))).toBe('On');
  });

  it('turns the selected track\'s tape on and off from SEND/PLUG-IN 1, a program change that differs on each page', async () => {
    const ctx = await connected({ tape: ['Kick', 'Snare'], machines: true });
    const press = async (program, port = 'p5', rest = 1000) => {
      ctx.engine.receiveMidi(port, [[0xc0, program, 0]]);
      await quiet(ctx);
      ctx.clock.ms += rest;
    };
    const power = (id) => ctx.engine.value(tapeParam(id, 'bypass'), 'string_value');

    // Learned once on each of the five pages: SSL 360 gives the key programs 1, 9, 17, 25 and 33.
    ctx.surface.learn(['tapeOn1', 'tapeOn2', 'tapeOn3', 'tapeOn4', 'tapeOn5']);
    expect(ctx.surface.view().learning).toMatchObject({ label: 'SEND/PLUG-IN 1 on page 1 (tape on/off)', left: 5 });
    for (const program of [0, 8, 8, 16, 24, 32]) await press(program, 'p5', 0);     // a repeat is not taken twice
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().mapped).toMatchObject({ tapeOn1: 'P5 Ch 1 PC 0', tapeOn2: 'P5 Ch 1 PC 8', tapeOn5: 'P5 Ch 1 PC 32', tapeOn6: '' });
    ctx.clock.ms += 5000;                                                   // the keys have come to rest

    // No track selected: nothing happens.
    const before = writes(ctx).length;
    await press(0);
    expect(writes(ctx).length).toBe(before);

    // The selected track's tape, from whichever page the UF8 is on; the page shown stays.
    await selectInLuna(ctx, 'Snare');
    await press(16);
    expect(power('Snare')).toBe('bypassed');
    expect(power('Kick')).toBe('in');
    expect(ctx.surface.view().page.number).toBe(1);
    await press(0);
    expect(power('Snare')).toBe('in');
    await selectInLuna(ctx, 'Kick');
    await press(32);
    expect(power('Kick')).toBe('bypassed');
    expect(power('Snare')).toBe('in');

    // Another program, the same program on another port, and a track without tape: nothing.
    const after = writes(ctx).length;
    await press(1);
    await press(0, 'p6');
    await selectInLuna(ctx, 'Hat');
    await press(0);
    expect(writes(ctx).length).toBe(after);
    expect(power('Kick')).toBe('bypassed');

    // The second UF8 has its own key, on its own port.
    ctx.surface.learn(['tapeOn6']);
    await press(0, 'p6');
    ctx.clock.ms += 5000;
    await selectInLuna(ctx, 'Kick');
    await press(0, 'p6');
    expect(power('Kick')).toBe('in');
  });

  it('takes SEND/PLUG-IN 1 as its program change when SSL 360 sends a bank select ahead of it, as on a real UF8', async () => {
    // The layout of a real pair of UF8s, and what 0.5.8 learned from three messages a press:
    // the bank select (CC 0, CC 32) in place of the key, and only two of the five pages.
    const rig = { tapeOn1: '5|5:0', tapeOn2: '5|5:32', tapeOn3: '5|5:p0', tapeOn4: '5|12:0', tapeOn5: '5|12:p0' };
    for (let i = 0; i < 8; i++) {
      Object.assign(rig, {
        [`sat${i + 1}`]: `5|0:${1 + i}`, [`trim${i + 1}`]: `5|0:${9 + i}`, [`reset${i + 1}`]: `5|0:${17 + i}`, [`phase${i + 1}`]: `5|0:${25 + i}`,
        [`sat${i + 9}`]: `5|8:${9 + i}`, [`trim${i + 9}`]: `5|8:${17 + i}`, [`reset${i + 9}`]: `5|8:${25 + i}`, [`phase${i + 9}`]: `5|8:${33 + i}`,
      });
    }
    const ctx = await connected({ map: {}, tape: ['Kick', 'Snare'], machines: true });
    expect(ctx.surface.importSettings(JSON.stringify({ map: rig, units: 1 }))).toBe(true);
    await quiet(ctx);
    expect(ctx.surface.settings.map).toMatchObject({ tapeOn3: '5|5:p0', tapeOn5: '5|12:p0', reset16: '5|8:32' });
    for (const id of ['tapeOn1', 'tapeOn2', 'tapeOn4']) expect(ctx.surface.settings.map[id]).toBeUndefined();

    // Set to one UF8 with a second one's controls learned: the panel says so, and offers it back.
    expect(ctx.surface.view().secondOff).toBe(true);
    await ctx.surface.configure({ units: 2 });
    expect(ctx.surface.view().secondOff).toBe(false);

    // One press: bank select MSB, bank select LSB, program change, all on the key's channel.
    const press = async (channel, bank = 0) => {
      ctx.engine.receiveMidi('p5', [[0xb0 + channel, 0, 0], [0xb0 + channel, 32, bank], [0xc0 + channel, 0, 0]]);
      await quiet(ctx);
      ctx.clock.ms += 1000;
    };
    const power = (id) => ctx.engine.value(tapeParam(id, 'bypass'), 'string_value');
    const left = () => ctx.surface.view().learning?.left;

    ctx.surface.learn(['tapeOn1', 'tapeOn2', 'tapeOn3', 'tapeOn4', 'tapeOn5']);
    await press(5);                                   // page 1
    expect(left()).toBe(4);
    await press(5);                                   // page 2 sends what page 1 did: covered
    expect(left()).toBe(3);
    await uf8(ctx, [[1, 64]]);                        // a fader knocked meanwhile is not the key
    expect(left()).toBe(3);
    await press(5, 1);                                // page 3: the same program in another bank
    await press(12);                                  // page 4: page 1's program on another channel, covered
    expect(left()).toBe(1);
    await press(12, 2);                               // page 5
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().mapped).toMatchObject({
      tapeOn1: 'P5 Ch 6 PC 0', tapeOn2: '', tapeOn3: 'P5 Ch 6 PC 0 bank 1', tapeOn4: '', tapeOn5: 'P5 Ch 13 PC 0 bank 2',
    });
    ctx.clock.ms += 5000;

    // The second UF8 is on the same port and sends the same: each of its pages is covered.
    ctx.surface.learn(['tapeOn6', 'tapeOn7', 'tapeOn8', 'tapeOn9', 'tapeOn10']);
    for (const [channel, bank] of [[6, 0], [13, 0], [0, 1], [6, 2], [12, 2]]) await press(channel, bank);
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().mapped).toMatchObject({ tapeOn6: '', tapeOn10: '' });
    ctx.clock.ms += 5000;

    // One press is one switch, on every page. Its CC 32 on channel 13 is also the last V-Pot
    // push of the second UF8's page 5: it must not act as that, nor turn the page.
    await selectInLuna(ctx, 'Kick');
    // The channel the key arrives on varies on a real UF8 (1, 6, 7, 13 and 14 were heard): any will do.
    for (const [channel, bank, state] of [[5, 0, 'bypassed'], [5, 1, 'in'], [12, 0, 'bypassed'], [12, 2, 'in'], [13, 0, 'bypassed'], [0, 0, 'in']]) {
      const before = writes(ctx).length;
      await press(channel, bank);
      expect(power('Kick')).toBe(state);
      expect(writes(ctx).length).toBe(before + 1);
      expect(ctx.surface.view().page.number).toBe(1);
    }
    expect(power('Snare')).toBe('in');

    // A bank that was not learned is another key; soft key 8, CC 32 by itself, is still phase.
    const after = writes(ctx).length;
    await press(5, 7);
    expect(writes(ctx).length).toBe(after);
    const phase = shown(ctx, phasePath('BGV'));
    await uf8(ctx, [[32, 127]]);
    expect(shown(ctx, phasePath('BGV'))).not.toBe(phase);
  });

  it('switches a track\'s tape, which has no IN/OUT, with the slot\'s enabled: what LUNA\'s own Power button sets', async () => {
    const slot = '/sessions/abc/tracks/Kick/effects/tape';
    const posts = [];
    const ctx = await connected({
      map: { tapeOn1: '5|0:p0' },
      tape: ['Kick', 'Snare'],
      machines: true,
      setup: (engine) => {
        // As a real LUNA 3.1 reports a Studer A800 on a track: no bypass control, enabled, and
        // powered off by an earlier version of this Add On.
        engine.setValue(slot, 'bypass_control', '');
        engine.setValue(slot, 'enabled', true);
        engine.setValue(slot, 'plugin_power', false);
        // The mock of SDK 3.1.2 has no set_inserts_power; this is what LUNA does with it.
        engine.nodes.get(`${CONTEXT}/commands`).commands.set('set_inserts_power', (data, e) => {
          posts.push(data);
          for (const insert of data.inserts) e.setValue(`/sessions/abc/tracks/${data.channel_uid}/effects/${insert}`, 'plugin_power', data.value !== false);
          return null;
        });
      },
    });
    const key1 = () => ctx.surface.view().tape.keys[0];
    const state = () => [ctx.engine.value(slot, 'enabled'), ctx.engine.value(slot, 'plugin_power')];
    const press = async () => {
      ctx.engine.receiveMidi('p5', [[0xc0, 0, 0]]);
      await quiet(ctx);
      ctx.clock.ms += 1000;
    };
    await selectInLuna(ctx, 'Kick');
    expect(key1()).toMatchObject({ found: true, value: 'Off' });   // enabled, yet no tape sound: off
    await press();                                                 // on: the power comes back with it
    expect(state()).toEqual([true, true]);
    expect(posts).toEqual([{ session_uid: 'abc', channel_uid: 'Kick', inserts: ['tape'], value: true }]);
    expect(key1()).toMatchObject({ found: true, value: 'On' });
    await press();                                                 // off: enabled alone, as LUNA's button
    expect(state()).toEqual([false, true]);
    expect(key1().value).toBe('Off');
    await ctx.surface.tapeKey(1);                                  // the panel's row does the same
    await quiet(ctx);
    expect(state()).toEqual([true, true]);
    expect(key1().value).toBe('On');
    expect(posts.length).toBe(1);
    expect(ctx.surface.report()).toContain('switched by=enabled');

    // LUNA's own Power button shows in the panel.
    ctx.engine.setValue(slot, 'enabled', false);
    await quiet(ctx);
    expect(key1().value).toBe('Off');
    ctx.engine.setValue(slot, 'enabled', true);
    await quiet(ctx);
    expect(key1().value).toBe('On');

    // One press as a real UF8 sends it: the program change on several channels, each with its
    // bank select. It is one press and switches the tape once, not once per channel.
    const burst = [5, 12, 13, 0].flatMap((channel) => [[0xb0 + channel, 0, 0], [0xb0 + channel, 32, 0], [0xc0 + channel, 0, 0]]);
    ctx.engine.receiveMidi('p5', burst);
    await quiet(ctx);
    expect(state()).toEqual([false, true]);
    ctx.clock.ms += 1000;
    ctx.engine.receiveMidi('p5', burst);
    await quiet(ctx);
    expect(state()).toEqual([true, true]);
    ctx.clock.ms += 1000;

    // A tape with IN/OUT keeps using it, and leaves the slot's own switches alone.
    await selectInLuna(ctx, 'Snare');
    await press();
    expect(ctx.engine.value(tapeParam('Snare', 'bypass'), 'string_value')).toBe('bypassed');
    expect(ctx.engine.value('/sessions/abc/tracks/Snare/effects/tape', 'enabled')).toBe(true);
    expect(posts.length).toBe(1);

    // Watch LUNA: what changes while LUNA's own button is clicked goes in the report.
    const watching = ctx.surface.watchLuna(300);
    ctx.engine.setValue('/sessions/abc/tracks/Snare/effects/tape', 'enabled', false);
    await watching;
    const report = ctx.surface.report();
    expect(report).toMatch(/Watched LUNA for 0.3 s[^]*<channel>\/effects\/tape\/enabled: \d\d:\d\d:\d\d false/);
    expect(report).toMatch(/Edit command names: \[[^\]]*"set_inserts_in_out"/);
    expect(report).toContain('Tape slot and all below it: {');
  });

  it('steps the selected track\'s output through Main and the buses from two SEND/PLUG-IN keys', async () => {
    const main = (id) => `/sessions/abc/tracks/${id}/outputs/main`;
    const route = (engine, id, bus) => {
      engine.setValue(main(id), 'assignments', []);
      engine.addAssignment(main(id), bus, `/sessions/abc/buses/${bus}`);
    };
    let refuse = false;
    const ctx = await connected({
      map: { tapeOn1: '5|0:p0', outNext: '5|0:p1', outPrev: '5|0:p2' },
      tape: ['Kick'],
      machines: true,
      setup: (engine) => {
        engine.addBus('abc', 'Drums', { name: 'Drums' });
        engine.addBus('abc', 'FX', { name: 'FX' });
        // As LUNA has a new track: its main output on the Main bus.
        for (const id of ['Kick', 'Snare']) route(engine, id, 'master_abc');
        const begin = engine.nodes.get('/sessions/abc').commands.get('begin_transaction');
        engine.nodes.get('/sessions/abc').commands.set('begin_transaction', (data, e) => {
          if (refuse) throw Object.assign(new Error('busy'), { code: 'uasrv.invalid_object' });
          return begin(data, e);
        });
      },
    });
    const goes = (id) => ctx.engine.value(main(id), 'assignments').map((row) => row.name);
    const output = () => ctx.surface.view().output;
    // One press as a real UF8 sends it: the program change on several channels, with bank selects.
    const press = async (program) => {
      ctx.engine.receiveMidi('p5', [5, 12, 0].flatMap((channel) => [[0xb0 + channel, 0, 0], [0xb0 + channel, 32, 0], [0xc0 + channel, program, 0]]));
      await quiet(ctx);
      ctx.clock.ms += 1000;
    };
    await selectInLuna(ctx, 'Kick');
    expect(output()).toMatchObject({ hasTrack: true, name: 'Main Output', choices: ['Main Output', 'Drums', 'FX'], at: 0 });

    await press(1);                                   // next: one step for the whole press
    expect(goes('Kick')).toEqual(['Drums']);
    expect(output()).toMatchObject({ name: 'Drums', at: 1 });
    await press(1);
    expect(goes('Kick')).toEqual(['FX']);
    await press(1);                                   // round to the start
    expect(goes('Kick')).toEqual(['Main Output']);
    await press(2);                                   // previous: back round to the end
    expect(goes('Kick')).toEqual(['FX']);
    await ctx.surface.stepOutput(-1);                 // the panel's buttons do the same
    await quiet(ctx);
    expect(goes('Kick')).toEqual(['Drums']);
    await ctx.surface.stepOutput(1);
    await quiet(ctx);
    expect(goes('Kick')).toEqual(['FX']);
    expect(goes('Snare')).toEqual(['Main Output']);   // only the selected track
    expect(ctx.engine.value('/sessions/abc/tracks/Kick/effects/tape', 'enabled')).toBe(true);

    // SEND/PLUG-IN 1 still switches the tape, and is not an output key.
    await press(0);
    expect(goes('Kick')).toEqual(['FX']);
    expect(ctx.surface.view().tape.keys[0].value).toBe('Off');

    // An output changed in LUNA shows in the panel.
    route(ctx.engine, 'Kick', 'Drums');
    await quiet(ctx);
    expect(output().name).toBe('Drums');

    // LUNA refusing the one-step way: the two commands by themselves do it.
    refuse = true;
    await press(1);
    expect(goes('Kick')).toEqual(['FX']);
    expect(ctx.surface.view().error).toBe('');
    refuse = false;

    // A selected bus is stepped too, and never onto itself.
    await selectInLuna(ctx, 'Drums');
    expect(output().choices).toEqual(['Main Output', 'FX']);

    const report = ctx.surface.report();
    expect(report).toContain('Output of the selected track:');
    expect(report).toMatch(/Kick: Main Output -> Drums: done/);
    expect(report).toMatch(/Kick: Drums -> FX: done with the two commands/);
    expect(report).toMatch(/Left out: .*CUE 1 \(cue_0\)/);
  }, 20000);

  it('learns an output key from its program change, once for every page, and keeps it apart from the tape key', async () => {
    const ctx = await connected({
      map: { tapeOn1: '5|0:p0' },
      tape: ['Kick'],
      machines: true,
      setup: (engine) => {
        engine.addBus('abc', 'Drums', { name: 'Drums' });
        engine.setValue('/sessions/abc/tracks/Kick/outputs/main', 'assignments', []);
        engine.addAssignment('/sessions/abc/tracks/Kick/outputs/main', 'master_abc', '/sessions/abc/buses/master_abc');
      },
    });
    const goes = () => ctx.engine.value('/sessions/abc/tracks/Kick/outputs/main', 'assignments').map((row) => row.name);
    const press = async (program, channels = [5, 12, 0]) => {
      ctx.engine.receiveMidi('p5', channels.flatMap((channel) => [[0xb0 + channel, 0, 0], [0xb0 + channel, 32, 0], [0xc0 + channel, program, 0]]));
      await quiet(ctx);
    };
    await selectInLuna(ctx, 'Kick');

    // A key that still sends what SEND/PLUG-IN 1 sends cannot be an output key.
    ctx.surface.learn(['outNext']);
    await press(0);
    expect(ctx.surface.view().learning.clash.owner).toContain('tape on/off');
    expect(ctx.surface.view().tape.keys[0].value).toBe('On');          // and switched nothing
    // A fader moved meanwhile is not the key either.
    await uf8(ctx, [[40, 64]]);
    expect(ctx.surface.view().learning.id).toBe('outNext');
    // Its own program: learned from the first message, and the rest of the press does nothing.
    await press(1);
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().mapped.outNext).toBe('P5 Ch 6 PC 1');
    expect(goes()).toEqual(['Main Output']);
    ctx.clock.ms += 5000;
    await press(1, [9]);                                               // any page, any channel
    expect(goes()).toEqual(['Drums']);
    ctx.clock.ms += 5000;

    // The other key cannot take the same program.
    ctx.surface.learn(['outPrev']);
    await press(1);
    expect(ctx.surface.view().learning.clash.owner).toContain('Next output');
    await press(2);
    expect(ctx.surface.view().mapped.outPrev).toBe('P5 Ch 6 PC 2');
    ctx.clock.ms += 5000;
    await press(2);
    expect(goes()).toEqual(['Main Output']);
  }, 20000);

  it('falls back to the tape\'s power when LUNA will not take enabled, and reports what it tried', async () => {
    const slot = '/sessions/abc/tracks/Kick/effects/tape';
    let refuse = false;
    const ctx = await connected({
      map: { tapeOn1: '5|0:p0' },
      tape: ['Kick'],
      machines: true,
      setup: (engine) => {
        engine.setValue(slot, 'bypass_control', '');
        engine.setValue(slot, 'enabled', true);
        engine.setValue(slot, 'plugin_power', true);
        engine.nodes.get(`${CONTEXT}/commands`).commands.set('set_inserts_power', () => null);   // success, no change
        const set = engine.set.bind(engine);
        engine.set = (from, path, data) => {
          if (path.endsWith('/enabled')) return undefined;                                       // answered, ignored
          if (refuse && path.endsWith('/plugin_power')) throw Object.assign(new Error('read only'), { code: 'uasrv.read_only' });
          return set(from, path, data);
        };
      },
    });
    const press = async () => {
      ctx.engine.receiveMidi('p5', [[0xc0, 0, 0]]);
      await quiet(ctx, 1500);
      ctx.clock.ms += 1000;
    };
    await selectInLuna(ctx, 'Kick');
    await press();
    expect(ctx.engine.value(slot, 'enabled')).toBe(true);
    expect(ctx.engine.value(slot, 'plugin_power')).toBe(false);
    expect(ctx.surface.view().tape.keys[0].value).toBe('Off');
    expect(ctx.surface.view().error).toBe('');

    // No way works: the panel says so, and the report carries what was tried and seen.
    refuse = true;
    await press();
    expect(ctx.engine.value(slot, 'plugin_power')).toBe(false);
    expect(ctx.surface.view().error).toContain('LUNA did not switch this tape');
    ctx.engine.setValue(slot, 'enabled', false);         // LUNA's own tape button, clicked off and on
    await quiet(ctx);
    ctx.engine.setValue(slot, 'enabled', true);
    await quiet(ctx);
    await ctx.surface.probeTape();
    const report = ctx.surface.report();
    expect(report).toContain('enabled written: LUNA answered');
    expect(report).toContain('using the slot power instead');
    expect(report).toContain('set_inserts_power: LUNA answered null and plugin_power still reads true');
    expect(report).toContain('plugin_power written: plugin_power now reads false');
    expect(report).toContain('plugin_power written: LUNA refused');
    expect(report).toMatch(/Changes LUNA reported on this channel[^]*\/effects\/tape\/enabled = false/);
    expect(report).toContain('Tape slot as LUNA gives it: {');
    expect(report).toContain('set_inserts_in_out');

    refuse = false;
    await press();
    expect(ctx.engine.value(slot, 'plugin_power')).toBe(true);
    expect(ctx.surface.view().error).toBe('');
  }, 30000);

  it('learns the tape keys on page 5, where the soft keys are also the phase keys of page 1', async () => {
    const ctx = await connected({ tape: ['Kick'], machines: true });
    await selectInLuna(ctx, 'Kick');
    ctx.surface.learn(['tape1', 'tape2']);
    // A soft key on pages 1-4 is a phase key there and is refused; on page 5 it is free.
    await onPage(3)(ctx, [[CC.phase, 127]]);
    expect(ctx.surface.view().learning).toMatchObject({ id: 'tape1', clash: { owner: 'Strip 1 phase' } });
    await onPage(5)(ctx, [[CC.phase, 127]]);
    expect(ctx.surface.view().learning).toMatchObject({ id: 'tape2', left: 1, clash: null });
    // A key that sends a program change (the UF8's SEND/PLUG-IN keys) can be a tape key too.
    ctx.engine.receiveMidi('p5', [[0xc0, 3, 0]]);
    await quiet(ctx);
    expect(ctx.surface.view().learning).toBeNull();
    expect(ctx.surface.view().mapped).toMatchObject({ tape1: `P5 Ch 5 CC ${CC.phase}`, tape2: 'P5 Ch 1 PC 3' });

    ctx.clock.ms += 1000;
    ctx.engine.receiveMidi('p5', [[0xc0, 3, 0]]);
    await quiet(ctx);
    expect(shown(ctx, `${MACHINE}/controls/p3`)).toBe('456');
    expect(ctx.surface.view().page.number).toBe(1);              // a program change key says nothing about the page
    ctx.engine.receiveMidi('p5', [[0xc0, 4, 0]]);                   // another program: nothing
    await quiet(ctx);
    expect(shown(ctx, `${MACHINE}/controls/p3`)).toBe('456');
    expect(ctx.surface.view().activity).toBe('P5 Ch 1 PC 4');

    // A program change cannot be a knob, and a strip control may not take a tape key's place on pages 1-4.
    ctx.surface.learn(['trim1']);
    ctx.engine.receiveMidi('p5', [[0xc0, 9, 0]]);
    await quiet(ctx);
    expect(ctx.surface.view().learning).toMatchObject({ id: 'trim1', clash: null });
    ctx.surface.cancelLearn();
    // Anything else a key sends is shown, so the panel tells what the PAGE keys send, if anything.
    ctx.engine.receiveMidi('p5', [[0x90, 60, 100]]);
    await quiet(ctx);
    expect(ctx.surface.view().activity).toBe('P5 Ch 1 noteOn 60 100');
  });

  it('keeps the learned controls in the session, and takes them back after a reinstall', async () => {
    const ctx = await connected({ map: {}, settings: { units: 2 } });
    ctx.surface.learn(['trim1']);
    await uf8(ctx, [[70, 64]]);
    await ctx.surface.settle();
    await quiet(ctx);
    expect(ctx.engine.children('/sessions/abc/storage')).toEqual([logic.ID]);

    // A new install has empty web storage: the same session gives the controls back.
    const storage = memoryStorage();
    const fresh = new logic.Surface({ storage, now: () => ctx.clock.ms });
    expect(fresh.settings.map).toEqual({});
    await fresh.attach(ctx.luna);
    await fresh.setSession(ctx.session);
    await fresh.settle();
    expect(fresh.settings.map).toEqual({ trim1: '5|0:70' });
    expect(fresh.view().notice).toBe('Learned controls were restored from this session.');
    expect(new logic.Surface({ storage }).settings.map).toEqual({ trim1: '5|0:70' });

    // The same settings travel as text, and anything else is refused.
    const other = new logic.Surface({ storage: memoryStorage() });
    expect(other.importSettings('not settings')).toBe(false);
    expect(other.importSettings('{"map":{"trim1":"5|0:70","bankNext":"5|0:1","sat2":"bad"},"units":1}')).toBe(true);
    expect(other.settings).toMatchObject({ map: { trim1: '5|0:70' }, units: 1, mode: 'pickup' });
    expect(JSON.parse(fresh.exportSettings()).map).toEqual({ trim1: '5|0:70' });

    // Clearing every control clears the copy too, so it does not come back.
    fresh.forget();
    await fresh.settle();
    await quiet(ctx);
    const again = new logic.Surface({ storage: memoryStorage(), now: () => ctx.clock.ms });
    await again.attach(ctx.luna);
    await again.setSession(ctx.session);
    await again.settle();
    expect(again.settings.map).toEqual({});
    fresh.dispose();
    again.dispose();
  });

  it('keeps the learned controls on the computer: a new session and an update both find them', async () => {
    // What LUNA keeps on this computer, outside the Add On and outside any session.
    const computer = { value: undefined, sets: 0, async get() { return this.value; }, async set(value) { this.value = value; this.sets++; } };
    const ctx = await connected({ map: {}, settings: { units: 2 }, computer });
    expect(computer.sets).toBe(0);                                // nothing learned, nothing written
    ctx.surface.learn(['trim1']);
    await uf8(ctx, [[CC.trim, 64]]);
    await ctx.surface.settle();
    await quiet(ctx);
    expect(JSON.parse(computer.value)).toMatchObject({ map: { trim1: `5|0:${CC.trim}` }, units: 2 });
    ctx.surface.dispose();

    // An update (empty web storage), and a session the Add On has never been open in.
    const next = await connected({ stored: memoryStorage(), computer, settings: {} });
    expect(next.engine.children('/sessions/abc/storage')).toEqual([logic.ID]);   // and this session now carries them too
    expect(next.surface.settings).toMatchObject({ map: { trim1: `5|0:${CC.trim}` }, units: 2 });
    expect(next.surface.view().notice).toBe('Learned controls were restored from this computer.');
    expect(new logic.Surface({ storage: next.storage }).settings.map).toEqual({ trim1: `5|0:${CC.trim}` });
    next.surface.configure({ mode: 'jump' });
    await uf8(next, [[CC.trim, 30]]);
    await released(next);
    expect(normalized(next, 'Kick')).toBeCloseTo(30 / 127, 6);    // the control works without learning it again

    // An install that has learned something keeps its own, and the computer's copy follows it.
    const sets = computer.sets;
    const mine = memoryStorage();
    mine.setItem(`${logic.ID}.settings`, JSON.stringify({ map: { trim1: '5|0:99' } }));
    const own = await connected({ stored: mine, computer });
    await own.surface.settle();
    await quiet(own);
    expect(own.surface.settings.map).toEqual({ trim1: '5|0:99' });
    expect(JSON.parse(computer.value).map).toEqual({ trim1: '5|0:99' });
    expect(computer.sets).toBe(sets + 1);                         // written once, not again while unchanged

    // Clearing every control clears the computer's copy, so it does not come back.
    own.surface.forget();
    await own.surface.settle();
    await quiet(own);
    expect(computer.value).toBe(null);
    const again = await connected({ stored: memoryStorage(), computer });
    expect(again.surface.settings.map).toEqual({});
    expect(again.surface.view().notice).toBe('');

    // A store that fails or never answers changes nothing and stalls nothing.
    const broken = { get: () => Promise.reject(new Error('no such command')), set: () => new Promise(() => {}) };
    const safe = await connected({ computer: broken });
    await uf8(safe, [[CC.trim, UNITY_CC]]);
    await released(safe);
    expect(safe.surface.settings.map).toEqual(MAP);
    for (const c of [next, own, again, safe]) c.surface.dispose();
  }, 15000);   // one store here never answers, and is given up on after three real seconds

  it('reads and writes LUNA\'s preferences for this computer, initialising the value first each time', async () => {
    const calls = [];
    const held = {};
    const luna = { raw: {
      post: async (path, data) => { calls.push(['post', path, data]); held[data.preference] ??= null; return null; },
      get: async (path, options) => { calls.push(['get', path, options]); return { properties: Object.fromEntries(Object.entries(held).map(([k, value]) => [k, { value }])) }; },
      set: async (path, value) => { calls.push(['set', path, value]); held[path.split('/').pop()] = value; },
    } };
    const store = logic.lunaStore(luna);
    const init = ['post', '/preferences/init_preference', { context: logic.ID, preference: 'settings' }];
    expect(await store.get()).toBe(undefined);                    // never set: LUNA holds null
    await store.set('{"map":{}}');
    expect(await store.get()).toBe('{"map":{}}');
    expect(calls).toEqual([
      init, ['get', `/preferences/${logic.ID}`, { properties: true }],
      init, ['set', `/preferences/${logic.ID}/settings`, '{"map":{}}'],
      init, ['get', `/preferences/${logic.ID}`, { properties: true }],
    ]);
    await store.set(undefined);
    expect(held.settings).toBe(null);

    // A LUNA that answers the properties flat, and one without the command.
    luna.raw.get = async () => ({ properties: { settings: '{"map":{}}' } });
    expect(await store.get()).toBe('{"map":{}}');
    luna.raw.post = () => Promise.reject(new Error('uasrv.invalid_object'));
    await expect(store.get()).rejects.toThrow('invalid_object');
  });

  it('selects a strip\'s track in LUNA when its fader moves, and only then', async () => {
    const ctx = await connected({ tape: ['Kick', 'Snare'], setup: (engine) => ['Kick', 'Hat'].forEach((id) => addDelay(engine, id)) });
    const selection = () => [ctx.engine.value(CONTEXT, 'selection_tracks'), ctx.engine.value(CONTEXT, 'last_selected_track')];
    const selects = () => writes(ctx).filter((r) => r.path.startsWith(CONTEXT)).length;
    const range = () => [ctx.engine.value(CONTEXT, 'selection_start'), ctx.engine.value(CONTEXT, 'selection_stop'), ctx.engine.value(CONTEXT, 'focus')];
    const rangeBefore = range();
    const satBefore = saturation(ctx, 'Snare');
    // A V-Pot, its push and a soft key select nothing.
    const none = selection();
    await uf8(ctx, [[CC.trim + 1, 64], [CC.reset + 1, 127], [CC.phase + 1, 127]]);
    expect(selection()).toEqual(none);
    expect(selects()).toBe(0);
    // The fader far from the saturation is waiting to pick up: it changes nothing but the selection.
    expect(await ctx.surface.receive('5', 0, CC.sat + 1, 120)).toBe('pickup');
    await quiet(ctx);
    expect(selection()).toEqual([['Snare'], 'Snare']);
    expect(saturation(ctx, 'Snare')).toBe(satBefore);
    expect(ctx.surface.view().strips[1].satWaiting).toBe('down');  // the hint outlives the selection changing
    expect(ctx.surface.view().selected.name).toBe('Snare');        // the selected-track pair and the tape keys follow
    // It selects once: the rest of the move writes no selection.
    const once = selects();
    await uf8(ctx, [[CC.sat + 1, 119], [CC.sat + 1, 118]]);
    expect(selects()).toBe(once);
    // A track with no tape has no saturation to move, and is selected all the same.
    expect(await ctx.surface.receive('5', 0, CC.sat + 2, 50)).toBe('no-control');
    await quiet(ctx);
    expect(selection()).toEqual([['Hat'], 'Hat']);
    // Page 5's delay faders select too.
    expect(await ctx.surface.receive('5', 4, CC.sat, 0)).toBe('delay');
    await quiet(ctx);
    expect(selection()).toEqual([['Kick'], 'Kick']);
    expect(range()).toEqual(rangeBefore);                         // the range and LUNA's focus are left alone
    expect(ctx.engine.undoStack?.length ?? 0).toBe(0);
    // Turned off, a fader only moves its own control.
    await ctx.surface.configure({ faderSelect: false, mode: 'jump' });
    expect(ctx.surface.view().faderSelect).toBe(false);
    await uf8(ctx, [[CC.sat + 1, 64]]);
    await released(ctx);
    expect(saturation(ctx, 'Snare')).toBeCloseTo(64 / 127, 6);
    expect(selection()).toEqual([['Kick'], 'Kick']);
    expect(logic.Surface.clean({}).faderSelect).toBe(true);        // on unless turned off
    expect(logic.Surface.clean({ faderSelect: false }).faderSelect).toBe(false);
  });

  it('sets track delay from the faders on page 5, for the page of strips holding the selected track', async () => {
    const ctx = await connected({
      names: NAMES20, tape: ['T9'], settings: { mode: 'jump' },
      setup: (engine) => NAMES20.filter((id) => id !== 'T11').forEach((id) => addDelay(engine, id)),
    });
    await selectInLuna(ctx, 'T12');                              // with eight strips to a page: tracks 9-16
    const tape = onPage(5);
    expect(await ctx.surface.receive('5', 4, CC.sat, 64)).toBe('delay');
    await released(ctx);
    expect(delayOf(ctx, 'T9')).toBeCloseTo(64 / 127, 6);
    expect(saturation(ctx, 'T9')).toBe(0.25);                    // the fader is not the saturation here
    expect(ctx.surface.view().page).toMatchObject({ number: 5, tape: true, from: 9, to: 16 });
    expect(ctx.surface.view().strips[0]).toMatchObject({ number: 9, name: 'T9', hasDelay: true });
    expect(ctx.engine.touches).toEqual([`${delayPath('T9')}:on`, `${delayPath('T9')}:off`]);   // one undo step
    // A track with no delay control is left alone, and so is everything by a V-Pot or a soft key.
    // (The fader still selects its track, T11: that is the only thing written.)
    const edits = () => writes(ctx).filter((r) => !r.path.startsWith(CONTEXT)).length;
    const before = edits();
    expect(await ctx.surface.receive('5', 4, CC.sat + 2, 64)).toBe('no-control');
    expect(await ctx.surface.receive('5', 4, CC.trim, 64)).toBe('tape-page');
    expect(edits()).toBe(before);
    expect(ctx.engine.value(CONTEXT, 'last_selected_track')).toBe('T11');

    // The selection moving to another page of strips takes the faders with it.
    await selectInLuna(ctx, 'T3');
    await tape(ctx, [[CC.sat + 1, 20]]);
    await released(ctx);
    expect(delayOf(ctx, 'T2')).toBeCloseTo(20 / 127, 6);
    expect(delayOf(ctx, 'T10')).toBe(0);
    // With nothing selected they keep to the page of strips last shown.
    await selectInLuna(ctx, null);
    await onPage(3)(ctx, [[CC.trim, 99]]);
    await tape(ctx, [[CC.sat, 30]]);
    await released(ctx);
    expect(delayOf(ctx, 'T17')).toBeCloseTo(30 / 127, 6);
    expect(ctx.surface.view().page).toMatchObject({ from: 17, to: 20 });
    expect(saturation(ctx, 'T9')).toBe(0.25);
  });

  it('gives the delay faders a finer reach, and leaves a delay beyond it alone until asked to jump', async () => {
    const ctx = await connected({
      settings: { delayRange: 0.1 },
      setup: (engine) => {
        addDelay(engine, 'Kick');
        addDelay(engine, 'Snare', 0.5);
      },
    });
    const tape = onPage(5);
    await tape(ctx, [[CC.sat, 0]]);                              // picks up at the bottom, where the delay is
    await tape(ctx, [[CC.sat, 127]]);
    await released(ctx);
    expect(delayOf(ctx, 'Kick')).toBeCloseTo(0.1, 6);            // the top of the fader is a tenth of LUNA's range
    expect(ctx.surface.view().strips[0].delayPosition).toBeCloseTo(1, 6);
    // Snare's delay is past the fader's reach: in pick up mode no fader position may take it.
    await tape(ctx, [[CC.sat + 1, 126], [CC.sat + 1, 127]]);
    await released(ctx);
    expect(delayOf(ctx, 'Snare')).toBe(0.5);
    expect(ctx.surface.view().strips[1].delayWaiting).toBe('up');
    await ctx.surface.configure({ mode: 'jump', delayRange: 1 });
    await tape(ctx, [[CC.sat + 1, 127]]);
    await released(ctx);
    expect(delayOf(ctx, 'Snare')).toBe(1);
    expect(new logic.Surface({}).settings.delayRange).toBe(1);
    expect(logic.Surface.clean({ delayRange: 7 }).delayRange).toBe(1);
  });

  it('works two buses\' summing from each UF1 page: V-Pots 1-2 and 3-4 and their pushes', async () => {
    const ctx = await connected({
      map: SUM_MAP, settings: { mode: 'jump' },
      setup: (engine) => {
        for (const bus of ['Drums', 'FX', 'Vox', 'Low']) engine.addBus('abc', bus, { name: bus });
        addSumming(engine, 'Drums');
        addSumming(engine, 'Vox', { neve: false });
        addSumming(engine, 'Low');
        addSumming(engine, 'master_abc', { neve: false });
      },
    });
    // The buses that have summing fill the pages in order, two to a page, the Main track first.
    // Rows 1-5 are the V-Pots 1-2 of pages 1-5 and rows 6-10 the V-Pots 3-4.
    const rows = () => ctx.surface.view().summing.rows;
    const shownRows = () => ctx.surface.view().summing.order.map((n) => rows()[n]);
    expect(shownRows().map((r) => [r.n, r.page + 1, r.pair, r.name, r.console])).toEqual([
      [1, 1, 0, 'Main Output', 'API Summing'], [6, 1, 1, 'Drums', 'Neve Summing'],
      [2, 2, 0, 'Vox', 'API Summing'], [7, 2, 1, 'Low', 'Neve Summing'],
      [3, 3, 0, '', ''], [8, 3, 1, '', ''], [4, 4, 0, '', ''], [9, 4, 1, '', ''], [5, 5, 0, '', ''], [10, 5, 1, '', ''],
    ]);
    expect(rows()[5]).toMatchObject({ hasHr: true, hr: '16 dB', hasTrim: true, trim: '0.0 dB', hasImp: true, imp: 'Hi', on: true, canPower: true });
    expect(rows()[1]).toMatchObject({ hasImp: false });
    expect(ctx.surface.view().summing.buses).toEqual(['Main Output', 'Drums', 'FX', 'Vox', 'Low']);

    // Page 1's V-Pots 3 and 4: headroom and trim of Drums, each one touched move.
    await uf1(ctx, [[15, 100], [16, 30]]);
    await released(ctx);
    expect(sumValue(ctx, 'Drums', 'p1')).toBeCloseTo(100 / 127, 6);
    expect(sumValue(ctx, 'Drums', 'p2')).toBeCloseTo(30 / 127, 6);
    expect(sumValue(ctx, 'master_abc', 'p1')).toBe(0.5);          // V-Pots 1 and 2 are another bus
    expect(ctx.surface.view().summing.page).toBe(0);
    expect(ctx.engine.touches.filter((t) => t.startsWith(sumParam('Drums', 'p1')))).toEqual([`${sumParam('Drums', 'p1')}:on`, `${sumParam('Drums', 'p1')}:off`]);
    // Page 1's V-Pot 1 is the Main track; page 2's V-Pots 1 and 3 are Vox and Low.
    await uf1(ctx, [[11, 10]]);
    await released(ctx);
    expect(sumValue(ctx, 'master_abc', 'p1')).toBeCloseTo(10 / 127, 6);
    expect(sumValue(ctx, 'Drums', 'p1')).toBeCloseTo(100 / 127, 6);
    await uf1(ctx, [[21, 90], [25, 40]]);
    await released(ctx);
    expect(sumValue(ctx, 'Vox', 'p1')).toBeCloseTo(90 / 127, 6);
    expect(sumValue(ctx, 'Low', 'p1')).toBeCloseTo(40 / 127, 6);
    expect(ctx.surface.view().summing.page).toBe(1);

    // V-Pot 3's push turns its bus's summing off and on; V-Pot 4's steps Neve's impedance.
    await uf1(ctx, [[17, 127]]);
    expect(shown(ctx, sumParam('Drums', 'bypass'))).toBe('bypassed');
    expect(rows()[5].on).toBe(false);
    expect(rows()[0].on).toBe(true);                               // the page's other bus is left alone
    await uf1(ctx, [[17, 0]]);
    expect(rows()[5].on).toBe(true);
    await uf1(ctx, [[18, 127]]);
    expect(shown(ctx, sumParam('Drums', 'p3'))).toBe('Lo');
    await uf1(ctx, [[18, 0]]);
    expect(shown(ctx, sumParam('Drums', 'p3'))).toBe('Hi');
    // V-Pot 1's push does the same to the page's first bus.
    await uf1(ctx, [[13, 127]]);
    expect(shown(ctx, sumParam('master_abc', 'bypass'))).toBe('bypassed');
    expect(rows()[5].on).toBe(true);
    await uf1(ctx, [[13, 0]]);
    expect(await ctx.surface.receive('5', 15, 14, 127)).toBe('no-control');   // API Summing has no impedance
    expect(await ctx.surface.receive('5', 15, 51, 64)).toBe('no-bus');        // page 5 has no bus
    expect(await ctx.surface.receive('5', 15, 35, 64)).toBe('no-bus');        // nor page 3's V-Pot 3
    // None of it touched a track.
    expect(normalized(ctx, 'Kick')).toBe(UNITY);

    // The pushes can reset the knobs instead, and the V-Pot carries on from the reset value.
    await ctx.surface.configure({ sumKeys: ['resetHr', 'resetTrim'] });
    await uf1(ctx, [[18, 127]]);
    await untouched(ctx);
    expect(ctx.engine.requests.some((r) => r.path === `${sumParam('Drums', 'p2')}/set_control_default_value`)).toBe(true);
    const reset = sumValue(ctx, 'Drums', 'p2');
    expect(reset).not.toBeCloseTo(30 / 127, 6);
    await uf1(ctx, [[16, 31]]);                                  // the V-Pot still held 30
    await released(ctx);
    expect(sumValue(ctx, 'Drums', 'p2')).toBeCloseTo((Math.round(reset * 127) + 1) / 127, 6);
    expect(sumValue(ctx, 'Drums', 'p1')).toBeCloseTo(100 / 127, 6);          // the other push was not pressed

    // V-Pots given a bus by name keep it, or stay empty without it; the rest fill in order.
    // Five names, as saved when each page had one bus, are still the V-Pots 1-2 of pages 1-5.
    await ctx.surface.configure({ summing: ['', 'FX', 'Low', '', 'No such bus'] });
    expect(logic.Surface.clean(JSON.parse(ctx.surface.exportSettings())).summing).toEqual(['', 'FX', 'Low', '', 'No such bus', '', '', '', '', '']);
    expect(shownRows().map((r) => r.name)).toEqual(['Main Output', 'Drums', 'FX', 'Vox', 'Low', '', '', '', '', '']);
    expect(rows()[4]).toMatchObject({ hasBus: false, assigned: 'No such bus' });
    expect(await ctx.surface.receive('5', 15, 51, 5)).toBe('no-bus');
    expect(rows()[1]).toMatchObject({ console: '', hasHr: false, canPower: false, assigned: 'FX' });
    expect(await ctx.surface.receive('5', 15, 21, 5)).toBe('no-control');
    await uf1(ctx, [[31, 7]]);
    await released(ctx);
    expect(sumValue(ctx, 'Low', 'p1')).toBeCloseTo(7 / 127, 6);
    // Page 5's V-Pots 3-4 can be given a bus too.
    const pinned = rows().map((r) => r.assigned);
    pinned[9] = 'Vox';
    pinned[5] = 'Gone';                                           // page 1's V-Pots 3-4: a bus this session lacks
    await ctx.surface.configure({ summing: pinned });
    expect(shownRows().map((r) => r.name)).toEqual(['Main Output', '', 'FX', 'Drums', 'Low', '', '', '', '', 'Vox']);
    expect(await ctx.surface.receive('5', 15, 15, 5)).toBe('no-bus');
    await uf1(ctx, [[55, 12]]);
    await released(ctx);
    expect(sumValue(ctx, 'Vox', 'p1')).toBeCloseTo(12 / 127, 6);
    expect(ctx.surface.view().summing.page).toBe(4);
    // The panel's button, and the report that shows what LUNA calls the knobs.
    expect(await ctx.surface.sumPress(2, 'power')).toBe('summing');
    await quiet(ctx);
    expect(shown(ctx, sumParam('Low', 'bypass'))).toBe('bypassed');
    const report = ctx.surface.report();
    expect(report).toContain('page 3, V-Pots 1-2: Low | headroom: p1 | trim: p2 | impedance: p3');
    expect(report).toContain('page 5, V-Pots 3-4: Vox | headroom: p1 | trim: p2 | impedance: not found');
    expect(report).toContain('bus_input: plugin_id=uaudio_neve_summing name=Neve Summing in=false');
    expect(report).toContain('p1 | Headroom | ');
    expect(report).toContain('Track delay (page 5 faders):');
  });

  it('lists the names and colours SSL 360 should show, from what was learned', async () => {
    const map = { ...SUM_MAP };
    delete map.sat2;                                              // strip 2's fader was never learned
    delete map.phase3;
    for (const kind of ['sumHr', 'sumTrim']) for (const n of [3, 4, 5, 7, 8, 9, 10]) delete map[`${kind}${n}`];
    // The UF1's soft keys: all four of page 1 (CC 61-64), and only the first of page 2 (CC 71).
    Object.assign(map, { sumSa1: '5|15:61', sumSb1: '5|15:62', sumSa6: '5|15:63', sumSb6: '5|15:64', sumSa2: '5|15:71' });
    const ctx = await connected({
      map, names: NAMES20,
      setup: (engine) => {
        engine.addBus('abc', 'Drums', { name: 'Drum & Perc', color: 0xff20c040 });
        addSumming(engine, 'Drums');
        addSumming(engine, 'master_abc', { neve: false });
        engine.setValue('/sessions/abc/tracks/T1', 'color', 0xffe02020);
        engine.setValue('/sessions/abc/tracks/T9', 'color', 0xff909090);
        engine.setValue('/sessions/abc/tracks/T20', 'color', 0xffa0e8a0);
      },
    });
    const sheet = JSON.parse(ctx.surface.labelSheet());
    expect(sheet).toMatchObject({ uf8Labels: 1, tracks: 20, buses: 2 });
    const item = (channel, cc) => sheet.items.filter((i) => i.port === '5' && i.channel === channel && i.cc === cc);
    // Page 1 is channel 1: the fader is named after the track, the phase key takes its colour.
    expect(item(1, CC.sat)).toEqual([{ port: '5', channel: 1, cc: CC.sat, label: 'T1' }]);
    expect(item(1, CC.phase)).toEqual([{ port: '5', channel: 1, cc: CC.phase, colour: 'Red', luna: '#e02020' }]);
    expect(item(1, CC.phase + 1)).toEqual([{ port: '5', channel: 1, cc: CC.phase + 1, colour: 'Blue', luna: '#0000ff' }]);
    // Page 2 is channel 2 and holds tracks 9-16; page 3 the last four, then empty strips.
    expect(item(2, CC.sat)[0].label).toBe('T9');
    expect(item(2, CC.phase)[0].colour).toBe('White');            // a grey track
    expect(item(3, CC.sat + 3)[0].label).toBe('T20');
    expect(item(3, CC.phase + 3)[0].colour).toBe('LightGreen');
    expect(item(3, CC.sat + 4)).toEqual([{ port: '5', channel: 3, cc: CC.sat + 4, label: '-' }]);
    expect(item(4, CC.phase)).toEqual([{ port: '5', channel: 4, cc: CC.phase, colour: 'White', luna: '' }]);
    // Nothing is said about a control that was not learned, about the trims, or about page 5.
    for (const channel of [1, 2, 3, 4]) {
      expect(item(channel, CC.sat + 1)).toEqual([]);
      expect(item(channel, CC.phase + 2)).toEqual([]);
      expect(item(channel, CC.trim)).toEqual([]);
    }
    expect(sheet.items.some((i) => i.channel === 5)).toBe(false);
    // The UF1: each bus's name on its headroom V-Pot, its colour on both of its V-Pots.
    expect(item(16, 11)).toEqual([{ port: '5', channel: 16, cc: 11, label: 'Main Output', colour: 'Orange', luna: '#ffb86a' }]);
    expect(item(16, 12)).toEqual([{ port: '5', channel: 16, cc: 12, label: 'TRIM', colour: 'Orange', luna: '#ffb86a' }]);
    expect(item(16, 15)).toEqual([{ port: '5', channel: 16, cc: 15, label: 'Drum & Perc', colour: 'Green', luna: '#20c040' }]);
    expect(item(16, 16)[0]).toMatchObject({ label: 'TRIM', colour: 'Green' });
    expect(item(16, 21)).toEqual([{ port: '5', channel: 16, cc: 21, label: '-', colour: 'White', luna: '' }]);   // no bus here
    expect(item(16, 13)).toEqual([]);                              // the pushes keep their labels
    // The UF1 lights its soft keys, so the two above each pair of V-Pots take the bus's colour
    // and keep whatever label they have.
    expect(item(16, 61)).toEqual([{ port: '5', channel: 16, cc: 61, colour: 'Orange', luna: '#ffb86a' }]);
    expect(item(16, 62)).toEqual([{ port: '5', channel: 16, cc: 62, colour: 'Orange', luna: '#ffb86a' }]);
    expect(item(16, 63)).toEqual([{ port: '5', channel: 16, cc: 63, colour: 'Green', luna: '#20c040' }]);
    expect(item(16, 64)).toEqual([{ port: '5', channel: 16, cc: 64, colour: 'Green', luna: '#20c040' }]);
    expect(item(16, 71)).toEqual([{ port: '5', channel: 16, cc: 71, colour: 'White', luna: '' }]);   // no bus here
    expect(item(16, 72)).toEqual([]);                              // never learned
    expect(sheet.items.length).toBe(7 * 4 + 7 * 4 + 6 + 5);
    // A soft key changes no summing value. It shows which UF1 page is up, and a press selects
    // its bus in LUNA (a latching key's "off" message is a press too); a key with no bus under
    // it, and a momentary key's release, select nothing.
    const before = JSON.stringify(ctx.surface.view().summing.rows);
    const selection = () => [ctx.engine.value(CONTEXT, 'selection_tracks'), ctx.engine.value(CONTEXT, 'last_selected_track'), ctx.engine.value(CONTEXT, 'selection_playlists')];
    const [tracksBefore, lastBefore] = selection();
    const range = () => [ctx.engine.value(CONTEXT, 'selection_start'), ctx.engine.value(CONTEXT, 'selection_stop'), ctx.engine.value(CONTEXT, 'focus')];
    const rangeBefore = range();
    expect(await ctx.surface.receive('5', 15, 71, 127)).toBe('no-bus');
    expect(ctx.surface.view().summing.page).toBe(1);
    expect(selection().slice(0, 2)).toEqual([tracksBefore, lastBefore]);
    expect(await ctx.surface.receive('5', 15, 63, 127)).toBe('select');
    expect(selection()).toEqual([['Drums'], 'Drums', []]);
    expect(await ctx.surface.receive('5', 15, 62, 0)).toBe('select');     // the second key above the Main output, latching
    expect(selection()).toEqual([['master_abc'], 'master_abc', []]);
    await ctx.surface.configure({ keys: 'momentary' });
    expect(await ctx.surface.receive('5', 15, 63, 0)).toBe('release');
    expect(selection()).toEqual([['master_abc'], 'master_abc', []]);
    expect(await ctx.surface.receive('5', 15, 64, 127)).toBe('select');
    expect(selection()).toEqual([['Drums'], 'Drums', []]);
    expect(range()).toEqual(rangeBefore);                         // the range and LUNA's focus are left alone
    expect(ctx.engine.undoStack?.length ?? 0).toBe(0);
    expect(ctx.surface.view().summing.page).toBe(0);
    expect(JSON.stringify(ctx.surface.view().summing.rows)).toBe(before);
    // With only its soft keys learned, a bus still counts.
    const softOnly = Object.fromEntries(Object.entries(ctx.surface.settings.map).filter(([id]) => !/^sum(Hr|Trim)/.test(id)));
    ctx.surface.settings.map = softOnly;
    const softSheet = JSON.parse(ctx.surface.labelSheet());
    expect(softSheet.buses).toBe(2);
    expect(softSheet.items.filter((i) => i.channel === 16).map((i) => [i.cc, i.colour, i.label])).toEqual([[61, 'Orange', undefined], [62, 'Orange', undefined], [63, 'Green', undefined], [64, 'Green', undefined], [71, 'White', undefined]]);
    ctx.surface.settings.map = { ...softOnly, ...Object.fromEntries(['sumHr1', 'sumTrim1', 'sumHr6', 'sumTrim6', 'sumHr2', 'sumTrim2'].map((id) => [id, map[id]])) };

    // A renamed, recoloured track shows in the next sheet.
    await ctx.session.tracks.byId('T1').name.set('Lead Vox');
    ctx.engine.setValue('/sessions/abc/tracks/T1', 'color', 0xff7030f0);
    await quiet(ctx);
    const next = JSON.parse(ctx.surface.labelSheet());
    expect(next.items.find((i) => i.channel === 1 && i.cc === CC.sat).label).toBe('Lead Vox');
    expect(next.items.find((i) => i.channel === 1 && i.cc === CC.phase).colour).toBe('Purple');

    // Every colour is one SSL 360 has.
    const colours = { 0xffff0000: 'Red', 0xffff8000: 'Orange', 0xffffe000: 'Yellow', 0xff00c000: 'Green', 0xff00e0e0: 'Cyan', 0xff0020ff: 'Blue', 0xff8000ff: 'Purple', 0xffff00ff: 'Magenta',
      0xffff4090: 'Pink', 0xffffb0c0: 'Pink', 0xff40a0ff: 'LightBlue', 0xffa0b0f0: 'LightBlue', 0xffa0e8a0: 'LightGreen', 0xff80ff00: 'LightGreen', 0xffffffff: 'White', 0xff000000: 'White', 0xff808890: 'White' };
    for (const [argb, name] of Object.entries(colours)) expect([argb, logic.sslColour(Number(argb))]).toEqual([argb, name]);
    expect(logic.sslColour(undefined)).toBe('White');
    expect(logic.SSL_COLOURS).toContain(logic.sslColour(0x12345678));
  });

  it('picks a summing knob up, learns the UF1 controls, and keeps them out of the UF8 pages', async () => {
    const ctx = await connected({
      setup: (engine) => {
        engine.addBus('abc', 'Drums', { name: 'Drums' });
        addSumming(engine, 'Drums');
      },
    });
    // The same page's V-Pots 3 and 4 are learned by themselves, as its second bus.
    ctx.surface.learn(['sumHr6', 'sumTrim6', 'sumA6', 'sumB6']);
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: V-Pot 3 (summing headroom)');
    expect(await ctx.surface.receive('5', 15, 15, 5)).toBe('learned');
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: V-Pot 4 (summing trim)');
    expect(await ctx.surface.receive('5', 15, 16, 5)).toBe('learned');
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: V-Pot 3 push');
    expect(await ctx.surface.receive('5', 15, 17, 127)).toBe('learned');
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: V-Pot 4 push');
    expect(await ctx.surface.receive('5', 15, 18, 127)).toBe('learned');
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().summing.rows[5]).toMatchObject({ page: 0, pair: 1, learned: 4 });
    // The page's four soft keys, left to right; one cannot take a V-Pot's controller.
    ctx.clock.ms += 5_000;
    ctx.surface.learn(['sumSa1', 'sumSb1', 'sumSa6', 'sumSb6']);
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: soft key 1 (bus colour, select bus)');
    expect(await ctx.surface.receive('5', 15, 15, 127)).toBe('learn-clash');
    expect(await ctx.surface.receive('5', 15, 61, 127)).toBe('learned');
    expect(await ctx.surface.receive('5', 15, 61, 0)).toBe('learn-repeat');     // its release
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: soft key 2 (bus colour, select bus)');
    expect(await ctx.surface.receive('5', 15, 62, 127)).toBe('learned');
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: soft key 3 (bus colour, select bus)');
    expect(await ctx.surface.receive('5', 15, 63, 127)).toBe('learned');
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: soft key 4 (bus colour, select bus)');
    expect(await ctx.surface.receive('5', 15, 64, 127)).toBe('learned');
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().mapped).toMatchObject({ sumSa1: expect.stringContaining('61'), sumSb1: expect.stringContaining('62'), sumSa6: expect.stringContaining('63'), sumSb6: expect.stringContaining('64') });
    ctx.clock.ms += 5_000;
    ctx.surface.learn(['sumHr1', 'sumTrim1', 'sumA1', 'sumB1']);
    expect(ctx.surface.view().learning.label).toBe('UF1 page 1: V-Pot 1 (summing headroom)');
    expect(await ctx.surface.receive('5', 15, 15, 5)).toBe('learn-clash');     // V-Pot 3 is taken
    // Channel 2's CC 20 is where the first UF8's page 2 puts V-Pot 1: refused.
    expect(await ctx.surface.receive('5', 1, CC.trim, 5)).toBe('learn-clash');
    expect(await ctx.surface.receive('5', 15, 11, 5)).toBe('learned');
    expect(await ctx.surface.receive('5', 15, 11, 6)).toBe('learn-repeat');
    expect(await ctx.surface.receive('5', 15, 12, 5)).toBe('learned');
    expect(await ctx.surface.receive('5', 15, 13, 127)).toBe('learned');
    expect(await ctx.surface.receive('5', 15, 14, 127)).toBe('learned');
    expect(ctx.surface.view().learning).toBe(null);
    expect(ctx.surface.view().summing.rows[0]).toMatchObject({ name: 'Drums', learned: 4 });
    ctx.clock.ms += 5_000;

    // Pick up: the knob does nothing until it reaches the headroom (0.5 is 64).
    const before = writes(ctx).length;
    await uf1(ctx, [[11, 20]]);
    expect(writes(ctx).length).toBe(before);
    expect(ctx.surface.view().summing.rows[0].hrWaiting).toBe('up');
    await uf1(ctx, [[11, 63], [11, 70]]);
    await released(ctx);
    expect(sumValue(ctx, 'Drums', 'p1')).toBeCloseTo(70 / 127, 6);

    // Summing taken off the bus: the page has nothing to work, and says so.
    ctx.engine.setValue('/sessions/abc/buses/Drums/effects/bus_input', 'plugin_id', null);
    await quiet(ctx);
    await ctx.surface.settle();
    expect(ctx.surface.view().summing.rows[0]).toMatchObject({ hasBus: false });
    expect(await ctx.surface.receive('5', 15, 11, 80)).toBe('no-bus');
  });
});
