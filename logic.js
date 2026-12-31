// UF8 Trim and Phase: logic that does not touch the DOM, so tests can exercise it against
// Luna.MockEngine. main.js turns what Surface.view() returns into DOM.
//
// An SSL UF8 layer set to MIDI CC sends plain controller messages on an SSL V-MIDI port. A
// Surface listens to that port through Luna.MidiInput and turns the messages into edits of
// LUNA's input trim and phase invert controls:
//
//   - eight strips (one UF8) or sixteen (two). Each strip has a trim (V-Pot), a trim reset
//     (V-Pot switch), a phase key (soft key) and the track's tape saturation (fader);
//   - the UF8's own MIDI CC pages choose which tracks the strips act on. SSL 360 is set to
//     send page N on MIDI channel N, so a control's channel says which page the UF8 is on:
//     the controls are learned on page 1, and the same port and number arriving one to four
//     channels higher is the same control on pages 2 to 5. Nothing is sent when a PAGE key is
//     pressed, so the Add On learns of a page change from the first control moved on it;
//   - page 5 is the tape page: eight keys act on the tape machine of the track selected in
//     LUNA, and the strip controls do nothing;
//   - one more trim and phase pair, which always follows the track selected in LUNA: a UF1's
//     fader and a key, say.
//
// Which controller does what is learned from the hardware rather than fixed, because SSL 360
// lets the user give every fader, V-Pot and key any channel and CC number. A controller is
// known by the port it arrived on as well as its channel and number: SSL 360 gives each UF8
// unit its own SSL V-MIDI port per layer, and two units send the same numbers by default.

const AddOnLogic = (() => {
  const ID = 'com.momakkimusic.uf8_trim_phase';
  const UNIT = 8;                     // strips on one UF8
  const STRIPS = 16;                  // most strips: two UF8s
  const SELECTED = STRIPS;            // index of the selected-track strip in Surface.strips
  const PAGES = 4;                    // UF8 MIDI CC pages that hold strips: 1-4
  const TAPE_PAGE = 4;                // index of page 5, the tape page
  const PAGE_COUNT = 5;
  const UF1_PAGES = 5;                // a UF1's MIDI CC pages
  // The buses the UF1 works: two on each page, one on V-Pots 1-2 and one on V-Pots 3-4.
  // Bus n (0-based) is on page n % 5; 0-4 are the V-Pots 1-2 of pages 1-5 (as they were when
  // each page had one bus, so what was learned and set then still holds), 5-9 the V-Pots 3-4.
  const SUMS = UF1_PAGES * 2;
  const sumPlace = (n) => ({ page: n % UF1_PAGES, pair: Math.floor(n / UF1_PAGES) });
  // The buses in the order the UF1 shows them: page 1's two, page 2's two, and so on.
  const SUM_ORDER = Array.from({ length: SUMS }, (_, i) => (i % 2) * UF1_PAGES + Math.floor(i / 2));
  // What a UF1 V-Pot's push can do to its bus's summing.
  const SUM_ACTIONS = { power: 'Summing on/off', imp: 'Impedance', resetHr: 'Headroom to default', resetTrim: 'Trim to 0 dB' };
  const DELAY_RANGES = [1, 0.1, 0.01];  // how much of LUNA's delay range a fader's full travel covers
  // Which SSL V-MIDI ports a layer's UF8 units use (SSL UF8 User Guide, "SSL V-MIDI Ports").
  // The device setting is one of these keys, or one device's name.
  const LAYER_PORTS = { '': [5, 6, 7, 8], '@1': [1, 2, 3, 4], '@3': [9, 10, 11, 12] };
  const NEAR = 2;                     // CC steps within which the UF8 and LUNA count as agreeing
  const SELECT_HOLD_MS = 1000;        // a track a fader just selected is not selected again within this
  const ECHO_MS = 300;                // a value just sent to the UF8 coming straight back is an echo
  const LEARN_HOLD_MS = 600;          // a knob still turning after it was learned edits nothing
  const BANK_MS = 500;                // a bank select this long before a program change belongs to it
  const OUT_TRIES = 30;               // output changes kept for the report
  const TAPE_PRESS_MS = 500;          // SEND/PLUG-IN 1 heard again this soon is the same press (see SLOTS)
  const WATCH_MS = 10000;             // how long "Watch LUNA" notes what LUNA changes
  // Changes LUNA makes all the time, which say nothing about a button being clicked.
  const WATCH_NOISE = /meter|device_sample|\/level|\/peak|\/clip$|spectrum|midi_events|\/silent$|skip_plugin_processing|restoring_state|\/latency$|playhead|\/position|\/stats/i;
  const FEEDBACK_MS = 40;
  const REBIND_MS = 150;
  // LUNA's strip controls (docs/EVIDENCE.md, facts 26 and 134). A mono track has the `_mono`
  // pair; `_left`/`_right` are matched for a stereo one.
  const TRIM = /^input_trim_(mono|left|right)$/;
  const PHASE = /^input_trim_invert_(mono|left|right)$/;

  // What the eight tape keys do, on the tape machine of the track selected in LUNA.
  const TAPE_KEYS = [
    { n: 1, role: 'power', label: 'Tape on/off' },
    { n: 2, role: 'type', label: 'Tape type' },
    { n: 3, role: 'speed', label: 'IPS' },             // Head on an ATR-102
    { n: 4, role: 'cal', label: 'CAL' },
    { n: 5, role: 'open', label: 'ATR-102 controls' },
    { n: 6, role: 'autocal', label: 'Auto Cal' },
    { n: 7, role: 'noise', label: 'Noise' },
    { n: 8, role: 'nab', label: 'NAB' },
  ];
  // The values a key steps through when the parameter lists them; any others are skipped.
  const WANT = { type: ['250', '456', '900', 'gp9'], speed: ['off', '7.5', '15', '30'], cal: ['3', '6', '7.5', '9'], nab: ['nab', 'ccir'] };
  // How a tape machine's parameters are recognised. Neither the SDK nor its snapshot of LUNA
  // names them, so they are matched by what they are likely called (id or name, letters and
  // digits only), most exact first. tapeReport() lists what LUNA really has.
  const ROLES = {
    type: [/^tapetype$/, /^tape$/, /^formula$/, /tapetype|tapeformula|formula/],
    speed: [/^ips$/, /^(tape)?speed$/, /ips|speed/],
    head: [/^head(width)?$/, /head/],
    cal: [/^cal$/, /^cal(ibration)?(level)?$/, /^cal/],
    autocal: [/^autocal(ibration)?$/, /autocal/],
    noise: [/^noise$/, /^noise(enable|on|onoff|switch)$/, /noise/],
    nab: [/^emphasis(eq)?$/, /emphasis/, /nab|ccir/],
    open: [/^open$/, /^(open|show)(controls|panel)$/, /^(controls|panel)open$/],
    power: [/^power$/, /^(tape)?(in|on|enable|enabled|onoff)$/],
    sat: [/^saturation$/, /satur/],
    level: [/^(input|inputlevel|level|drive|record|recordlevel)$/],
    // The Utility row's track delay. LUNA's snapshot lists a track control `latency_offset`
    // and nothing named delay, so both are tried.
    delay: [/^(track)?delay$/, /^latencyoffset$/, /delay/],
    // A summing console's knobs (UA's manuals: Headroom, Trim and, on Neve Summing, Impedance).
    headroom: [/^(hr|headroom)$/, /headroom/],
    sumTrim: [/^trim$/, /^(output|out|level)trim$/, /trim/],
    imp: [/^(imp|impedance|z)$/, /imped/],
  };
  const SWITCHES = new Set(['autocal', 'noise', 'nab', 'open', 'power']);

  const STRIP_KINDS = [['trim', 'trim'], ['reset', 'trim reset'], ['phase', 'phase'], ['sat', 'saturation']];
  const SLOTS = [];
  for (const [kind, text] of STRIP_KINDS) {
    for (let i = 0; i < STRIPS; i++) SLOTS.push({ id: `${kind}${i + 1}`, kind, strip: i, paged: true, label: `Strip ${i + 1} ${text}` });
  }
  SLOTS.push(
    { id: 'selTrim', kind: 'trim', strip: SELECTED, label: 'Selected track trim' },
    { id: 'selPhase', kind: 'phase', strip: SELECTED, label: 'Selected track phase' },
  );
  for (const key of TAPE_KEYS) SLOTS.push({ id: `tape${key.n}`, kind: 'tape', tape: key, label: `Tape key ${key.n} (${key.label})` });
  // Tape on/off for the selected track from any page: a UF8's SEND/PLUG-IN key 1. SSL 360
  // has it send a program change, which can differ on each of the five pages (in program,
  // bank or channel), so it is learned page by page (1-5 are the first UF8's pages, 6-10
  // the second's). Each press sends three messages: bank select (CC 0, then CC 32) and
  // the program change. Only the program change is the key; see bankSelect. On a real pair
  // of UF8s the same key was heard on channels 1, 6, 7, 13 and 14, always as the same
  // program, and nothing in SSL 360's documentation says how the channel is chosen. So the
  // key is its port and program (with bank) on any channel: see sameProgram.
  for (let unit = 0; unit < 2; unit++) {
    for (let page = 0; page < PAGE_COUNT; page++) {
      SLOTS.push({ id: `tapeOn${unit * PAGE_COUNT + page + 1}`, kind: 'tapeOn', unit, tape: TAPE_KEYS[0], label: `${unit ? 'Second UF8: ' : ''}SEND/PLUG-IN 1 on page ${page + 1} (tape on/off)` });
    }
  }
  // The selected track's output, stepped through LUNA's Main and buses: two more SEND/PLUG-IN
  // keys (2 and 3 are suggested), each given a program number of its own in SSL 360. Like
  // SEND/PLUG-IN 1, a key is its port and program on any channel, so each is learned once
  // and works from every page of either UF8.
  SLOTS.push(
    { id: 'outNext', kind: 'out', step: 1, label: 'Next output for the selected track (SEND/PLUG-IN 2)' },
    { id: 'outPrev', kind: 'out', step: -1, label: 'Previous output for the selected track (SEND/PLUG-IN 3)' },
  );
  // The UF1: on each of its five pages, V-Pots 1-2 and their pushes work one bus's summing
  // and V-Pots 3-4 and theirs another's. Each is learned as it is, so SSL 360 may tell the
  // pages apart by channel or by CC number.
  for (let n = 0; n < SUMS; n++) {
    const { page, pair } = sumPlace(n);
    const where = `UF1 page ${page + 1}: V-Pot`;
    SLOTS.push(
      { id: `sumHr${n + 1}`, kind: 'sumHr', sum: n, label: `${where} ${pair * 2 + 1} (summing headroom)` },
      { id: `sumTrim${n + 1}`, kind: 'sumTrim', sum: n, label: `${where} ${pair * 2 + 2} (summing trim)` },
      { id: `sumA${n + 1}`, kind: 'sumKey', sum: n, which: 0, label: `${where} ${pair * 2 + 1} push` },
      { id: `sumB${n + 1}`, kind: 'sumKey', sum: n, which: 1, label: `${where} ${pair * 2 + 2} push` },
      // The soft key above each of the two V-Pots: its light takes the bus's colour (see
      // labelSheet), and a press selects the bus in LUNA (see selectInLuna).
      { id: `sumSa${n + 1}`, kind: 'sumSoft', sum: n, label: `UF1 page ${page + 1}: soft key ${pair * 2 + 1} (bus colour, select bus)` },
      { id: `sumSb${n + 1}`, kind: 'sumSoft', sum: n, label: `UF1 page ${page + 1}: soft key ${pair * 2 + 2} (bus colour, select bus)` },
    );
  }
  const SLOT = Object.fromEntries(SLOTS.map((s) => [s.id, s]));

  /** The number in a port's name ("SSL V-MIDI Port 6 Source" is '6'), else the whole name. */
  const portOf = (name) => /Port\s*(\d+)/i.exec(name ?? '')?.[1] ?? String(name ?? '').replace(/\|/g, ' ');
  /**
   * A controller's name: `port` is from portOf, `channel` is 0-based as Luna.MidiInput reports
   * it, and `number` is the CC number, or the program number of a program change (`pc`).
   * A program change sent with a bank select carries the bank too: bank * 128 + program.
   */
  const keyOf = (port, channel, number, pc = false) => `${port}|${channel}:${pc ? 'p' : ''}${number}`;
  const KEY = /^[^|]+\|\d+:p?\d+$/;
  const parseKey = (key) => {
    const at = key.lastIndexOf('|');
    const [channel, number] = key.slice(at + 1).split(':');
    const pc = number.startsWith('p');
    return { port: key.slice(0, at), channel: Number(channel), pc, number: Number(pc ? number.slice(1) : number) };
  };
  /** True when two keys are the same program change on the same port, whatever the channel. */
  const sameProgram = (a, b) => {
    const [x, y] = [parseKey(a), parseKey(b)];
    return x.pc && y.pc && x.port === y.port && x.number === y.number;
  };
  /** The time of day as HH:MM:SS, for the report's notes. */
  const clockText = () => new Date().toTimeString().slice(0, 8);
  const keyText = (key) => {
    if (!key) return '';
    const { port, channel, pc, number } = parseKey(key);
    const bank = pc && number >= 128 ? ` bank ${Math.floor(number / 128)}` : '';
    return `${/^\d+$/.test(port) ? `P${port}` : port} Ch ${channel + 1} ${pc ? 'PC' : 'CC'} ${pc ? number % 128 : number}${bank}`;
  };
  /** A control's 0..1 position as the 0..127 the UF8 would show for it. */
  const toCc = (normalized) => Math.max(0, Math.min(127, Math.round((normalized ?? 0) * 127)));

  // SSL 360's colour picker has twelve fixed colours; these are the hues they are taken to
  // sit at (SSL publishes no values). LUNA's colours are packed ARGB (docs/QUICKSTART.md).
  const SSL_COLOURS = ['White', 'Red', 'Green', 'Blue', 'Cyan', 'Magenta', 'Yellow', 'Orange', 'Purple', 'LightGreen', 'Pink', 'LightBlue'];
  const SSL_HUES = [['Red', 0], ['Orange', 30], ['Yellow', 60], ['LightGreen', 90], ['Green', 120], ['Cyan', 180], ['LightBlue', 200], ['Blue', 240], ['Purple', 270], ['Magenta', 300], ['Pink', 330], ['Red', 360]];
  const PALE = { Red: 'Pink', Magenta: 'Pink', Green: 'LightGreen', Blue: 'LightBlue' };
  /** A LUNA colour as '#rrggbb' ('' when there is none). */
  const hexOf = (argb) => (Number.isFinite(argb) ? `#${(argb & 0xffffff).toString(16).padStart(6, '0')}` : '');
  /** The SSL 360 colour nearest a LUNA colour: by hue, a pale one taking the light version, a grey one White. */
  const sslColour = (argb) => {
    if (!Number.isFinite(argb)) return 'White';
    const [r, g, b] = [(argb >>> 16) & 255, (argb >>> 8) & 255, argb & 255];
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (max < 40 || chroma / max < 0.2) return 'White';
    const sixth = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const hue = (sixth * 60 + 360) % 360;
    const [name] = SSL_HUES.reduce((best, next) => (Math.abs(next[1] - hue) < Math.abs(best[1] - hue) ? next : best));
    return chroma / max < 0.5 ? PALE[name] ?? name : name;
  };

  /**
   * The track the selected-track pair acts on, or undefined when the user has no track
   * selected. session.focusedTrack falls back to the first visible track when nothing is
   * selected; that would edit a track the user never picked, so it counts only when the
   * selection actually names it.
   */
  function selectedTrack(session) {
    const track = session.focusedTrack.value;
    if (!track) return undefined;
    const context = session.context;
    const selected = context.selectionTracks.value ?? [];
    const picked = context.lastSelectedTrack.value === track.id || selected.includes(track.id);
    return picked ? track : undefined;
  }

  /**
   * The channel selected in LUNA for the tape keys: the selected track, or else the selected
   * bus (an ATR-102 sits on a bus or the Main track).
   */
  function selectedChannel(session) {
    const track = selectedTrack(session);
    if (track) return track;
    const context = session.context;
    const ids = [context.lastSelectedTrack.value, ...(context.selectionTracks.value ?? [])].filter(Boolean);
    return session.buses.items.find((bus) => ids.includes(bus.id));
  }

  const nameOf = (channel) => channel.name.value ?? channel.id;
  const norm = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  /** A step's display text as WANT lists it: "+7.5 dB" and "7.5 IPS" are both '7.5'. */
  const stepName = (text) => String(text ?? '').toLowerCase().replace(/ips|db|[\s+"]/g, '');

  /** The parameter among `controls` that plays `role`, or undefined. */
  function findRole(controls, role) {
    const pool = SWITCHES.has(role) ? controls.filter((c) => c.discrete.value !== false) : controls;
    for (const pattern of ROLES[role]) {
      const hit = pool.find((c) => pattern.test(norm(c.id)) || pattern.test(norm(c.name.value)));
      if (hit) return hit;
    }
    return undefined;
  }

  /**
   * Move a stepped parameter to its next value, wrapping; with `want`, only through the steps
   * it names when the parameter lists at least two of them. False when it has no steps.
   */
  async function stepControl(control, want) {
    const reals = control.realValues.value ?? [];
    const names = (control.displayValues.value ?? []).map(String);
    const count = Math.max(reals.length, names.length, control.discrete.value ? (control.numSteps.value ?? 0) : 0);
    if (count < 2) return false;
    let at = reals.findIndex((real) => real === control.real.value);
    if (at < 0) at = names.indexOf(String(control.display.value));
    if (at < 0) at = Math.round((control.normalized.value ?? 0) * (count - 1));
    let allowed = Array.from({ length: count }, (_, i) => i);
    if (want && names.length === count) {
      const named = allowed.filter((i) => want.includes(stepName(names[i])));
      if (named.length >= 2) allowed = named;
    }
    const next = allowed.find((i) => i > at) ?? allowed[0];
    // A stepped parameter's real value is its step's own number (docs/EVIDENCE.md, fact 142).
    if (reals.length === count) await control.real.set(reals[next]);
    else await control.normalized.set(next / (count - 1));
    return true;
  }

  /**
   * Whether a trim message may write. The UF8 sends absolute values and (as far as SSL
   * documents) is not told LUNA's, so in `pickup` mode a control does nothing until it
   * reaches the trim's current position; then it holds on until the move ends.
   *
   * @param active   a move on this control is already under way
   * @param previous the last value the UF8 sent for this controller, if any
   * @param target   the trim's current position, 0..127
   */
  function takesOver({ mode, active, previous, value, target }) {
    if (mode === 'jump' || active) return true;
    if (Math.abs(value - target) <= NEAR) return true;
    if (previous === undefined) return false;
    if (Math.abs(previous - target) <= NEAR) return true;       // it already agreed with LUNA
    return (previous - target) * (value - target) < 0;           // it just passed LUNA's value
  }

  /**
   * LUNA's own preferences on this computer (`/preferences/<ID>`, one value, `settings`).
   * LUNA keeps them outside the Add On's folder and outside any session, so they are still
   * there after an update of the Add On and in a session it has never been open in. LUNA
   * reads a context from disk only once a preference in it is initialised, and can drop a
   * write to one that never was, so every read and write initialises it first (an existing
   * value is kept). The settings go in as JSON text. A LUNA without the command rejects.
   */
  const lunaStore = (luna) => {
    const raw = luna.raw;
    const init = () => raw.post('/preferences/init_preference', { context: ID, preference: 'settings' });
    return {
      async get() {
        await init();
        const node = await raw.get(`/preferences/${ID}`, { properties: true });
        const value = node?.properties?.settings;
        return (value && typeof value === 'object' && 'value' in value ? value.value : value) ?? undefined;
      },
      async set(value) {
        await init();
        await raw.set(`/preferences/${ID}/settings`, value ?? null);
      },
    };
  };
  /** `promise`, or a rejection if it has not settled in `ms`: LUNA not answering must not stall the Add On. */
  const within = (ms, promise) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
  /** Settings as they come back from a store: JSON text, or the object itself. */
  const readSaved = (value) => {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch {
      return undefined;
    }
  };
  const FROM_COMPUTER = 'Learned controls were restored from this computer.';

  const emptyStrip = () => ({ track: undefined, trim: [], phase: [], sat: [], delay: [], slot: undefined });
  const emptySum = () => ({ channel: undefined, slot: undefined, plugin: '', params: [], hr: undefined, trim: undefined, imp: undefined });
  const emptyDeck = () => ({ channel: undefined, slot: undefined, kind: '', roles: {}, slotParams: [], machine: null });

  class Surface {
    /**
     * @param options.storage  `{ getItem, setItem }` (localStorage) for the settings; optional
     * @param options.computer `{ get(), set(value) }`, async, for the copy of the settings that
     *                         outlives updates and sessions; LUNA's preferences when left out
     * @param options.idleMs   quiet time after which a knob or fader move counts as finished
     * @param options.now      clock in ms, for tests
     */
    constructor(options = {}) {
      this.storage = options.storage;
      this.computer = options.computer;
      this.idleMs = options.idleMs ?? 400;
      this.now = options.now ?? (() => Date.now());
      this.settings = Surface.clean({});
      this.restore();
      this.listeners = new Set();
      this.queue = Promise.resolve();
      this.session = undefined;
      this.page = 0;                 // the UF8's MIDI CC page, 0-based; TAPE_PAGE is the tape page
      this.stripPage = 0;            // the last page of strips shown
      this.start = 0;                // index of the track the first strip shows
      this.total = 0;
      this.sums = Array.from({ length: SUMS }, emptySum);   // the bus each pair of UF1 V-Pots works (see SUMS)
      this.sumPage = -1;             // the UF1 page last used
      this.buses = [];               // every bus that can carry summing, for the panel and the report
      this.strips = Array.from({ length: STRIPS + 1 }, emptyStrip);
      this.deck = emptyDeck();       // the selected channel's tape machine, for the tape keys
      this.tapeOnAt = -Infinity;     // when SEND/PLUG-IN 1 was last heard
      this.lunaSeen = [];            // what "Watch LUNA" saw change
      this.lunaWatch = null;         // the watch under way
      this.tapeTried = [];           // what each tape on/off did, for the report
      this.outTried = [];            // what each output change did, for the report
      this.outAt = {};               // when each output key was last heard
      this.programAt = -Infinity;    // when a SEND/PLUG-IN key was last learned
      this.tapeSeen = [];            // what LUNA said changed on the selected channel, for the report
      this.tapeProbe = [];           // the selected channel's tape slot as LUNA gives it, for the report
      this.watched = '';             // the channel whose changes are being noted
      this.watchOffs = [];
      this.loaded = new WeakMap();   // track or bus -> its controls and tape slot being loaded
      this.machines = new Map();     // tape machine uid -> what was found under tape_machines
      this.gestures = new Map();     // slot id -> the knob or fader move under way
      this.closing = new Set();      // moves being released
      this.heard = new Map();        // controller key -> last value the UF8 sent
      this.assumed = new Map();      // controller key -> value the UF8 is believed to show
      this.sent = new Map();         // controller key -> { value, at } last sent to the UF8
      this.offsets = new Map();      // controller key -> steps added to what it sends, after a trim reset
      this.learned = new Map();      // controller key -> when it last spoke after being learned
      this.banks = new Map();        // port|channel -> { msb, lsb, at }: the bank select just heard there
      this.waiting = new Map();      // slot id -> 'up' | 'down': which way to turn to pick up
      this.learning = null;          // { ids: slot ids still to learn, all: every id of the run, taken: keys learned, clash }
      this.activity = '';            // the last message heard, for the panel
      this.notice = '';
      this.error = '';
      this.listening = [];           // the MIDI devices being heard
      this.listeningTo = '';
      this.stops = [];
      this.sessionOffs = [];
      this.stripOffs = [];
      this.idleWaiters = [];
      this.feedbackTimer = null;
      this.backupTimer = null;
      this.rebindTimer = null;
    }

    // ---- settings -------------------------------------------------------------------------

    /** Settings as saved, with anything unreadable dropped; undefined when `saved` is not settings. */
    static clean(saved) {
      if (!saved || typeof saved !== 'object') return undefined;
      const map = {};
      for (const [id, key] of Object.entries(saved.map ?? {})) {
        if (!SLOT[id] || !KEY.test(String(key))) continue;
        // SEND/PLUG-IN 1 is its program change; 0.5.8 could learn the bank select before it instead.
        if (SLOT[id].kind === 'tapeOn' && !parseKey(String(key)).pc) continue;
        map[id] = String(key);
      }
      return {
        map,
        mode: saved.mode === 'jump' ? 'jump' : 'pickup',
        keys: saved.keys === 'momentary' ? 'momentary' : 'latching',
        feedback: saved.feedback === true,
        // Moving a strip's fader also selects its track in LUNA, as a touch does on a DAW layer.
        faderSelect: saved.faderSelect !== false,
        device: typeof saved.device === 'string' ? saved.device : '',
        units: saved.units === 1 ? 1 : 2,
        // Page 5's faders set track delay; this is how much of LUNA's range their travel covers.
        delayRange: DELAY_RANGES.includes(saved.delayRange) ? saved.delayRange : 1,
        // The bus each pair of UF1 V-Pots works (see SUMS), by name ('' picks the next bus that
        // has summing). Five names, from when each page had one bus, are the V-Pots 1-2.
        summing: Array.from({ length: SUMS }, (_, i) => (typeof saved.summing?.[i] === 'string' ? saved.summing[i] : '')),
        // What the pushes of a pair of UF1 V-Pots do: the first's (V-Pots 1 and 3), the second's (2 and 4).
        sumKeys: [0, 1].map((i) => (SUM_ACTIONS[saved.sumKeys?.[i]] ? saved.sumKeys[i] : ['power', 'imp'][i])),
      };
    }

    restore() {
      try {
        const saved = Surface.clean(JSON.parse(this.storage?.getItem(`${ID}.settings`) ?? 'null'));
        if (saved) this.settings = saved;
      } catch {
        // Unreadable settings: start from the defaults.
      }
    }

    save() {
      try {
        this.storage?.setItem(`${ID}.settings`, JSON.stringify(this.settings));
      } catch {
        // Storage refused; the settings last until the page reloads.
      }
      this.backupSoon();
    }

    /**
     * Change `mode` ('pickup' | 'jump'), `keys` ('latching' | 'momentary'), `feedback`, `faderSelect` or
     * `units` (1 | 2 UF8s: 8 or 16 strips, and as many tracks to a page).
     */
    configure(change) {
      this.settings = Surface.clean({ ...this.settings, ...change });
      this.save();
      if (this.settings.feedback) this.scheduleFeedback();
      this.notify();
      if ('units' in change || 'summing' in change) return this.rebind();
      return Promise.resolve();
    }

    /** How many strips are in use: eight for each UF8. */
    get count() {
      return this.settings.units === 2 ? STRIPS : UNIT;
    }

    /** The settings as text, to keep and give back to importSettings after a reinstall. */
    exportSettings() {
      return JSON.stringify(this.settings);
    }

    /** Take settings from exportSettings' text. False when the text is not settings. */
    importSettings(text) {
      let saved;
      try {
        saved = Surface.clean(JSON.parse(text));
      } catch {
        saved = undefined;
      }
      if (!saved) return false;
      this.settings = saved;
      this.save();
      this.listen();
      void this.rebind();
      return true;
    }

    // Installing a new version of the Add On starts it with empty web storage, which would
    // mean learning every control again. So the settings are kept in two more places, and
    // taken back when this install has learned nothing: LUNA's preferences on this computer
    // (see lunaStore), which a new session and an update both leave alone, and the LUNA
    // session (session.storage), which carries them to another computer.

    backupSoon() {
      if ((!this.session && !this.computer) || this.backupTimer !== null) return;
      this.backupTimer = setTimeout(() => {
        this.backupTimer = null;
        this.enqueue(() => this.backupNow()).catch(() => {});
      }, 300);
    }

    async sessionStore() {
      const store = this.session.storage.context(ID);
      await store.load();
      return store;
    }

    async backupNow() {
      // Nothing learned: a fresh install must not wipe a copy; "clear all" removes them.
      const learned = Object.keys(this.settings.map).length > 0;
      const cleared = this.cleared;
      this.cleared = false;
      await this.backupToComputer(learned, cleared);
      await this.backupToSession(learned, cleared);
    }

    async backupToComputer(learned, cleared) {
      if (!this.computer || (!learned && !cleared)) return;
      const text = learned ? JSON.stringify(this.settings) : null;
      if (text === this.onComputer) return;
      try {
        await within(3000, this.computer.set(text));
        this.onComputer = text;
      } catch {
        // A LUNA without these preferences: the session and web storage still hold them.
      }
    }

    async backupToSession(learned, cleared) {
      if (!this.session) return;
      try {
        const store = await this.sessionStore();
        const kept = store.value('backup', 'settings').value;
        if (!learned) {
          if (kept !== undefined && cleared) await store.remove('backup');
          return;
        }
        if (JSON.stringify(kept) === JSON.stringify(this.settings)) return;
        if (kept === undefined) await store.add('backup', 'settings', this.settings);
        else await store.set('backup', 'settings', this.settings);
      } catch {
        // A LUNA without session storage: the settings live elsewhere only.
      }
    }

    /** With nothing learned in this install, take the settings LUNA keeps on this computer. */
    async restoreFromComputer() {
      if (!this.computer || Object.keys(this.settings.map).length) return;
      try {
        const saved = Surface.clean(readSaved(await within(3000, this.computer.get())));
        if (!saved || !Object.keys(saved.map).length) return;
        this.settings = saved;
        this.onComputer = JSON.stringify(saved);
        this.notice = FROM_COMPUTER;
        try {
          this.storage?.setItem(`${ID}.settings`, JSON.stringify(this.settings));
        } catch {
          // Kept for this run only.
        }
      } catch {
        // Nothing to restore.
      }
    }

    async restoreFromSession() {
      if (!this.session || Object.keys(this.settings.map).length) return;
      try {
        const store = await this.sessionStore();
        const saved = Surface.clean(store.value('backup', 'settings').value);
        if (!saved || !Object.keys(saved.map).length) return;
        this.settings = saved;
        this.notice = 'Learned controls were restored from this session.';
        try {
          this.storage?.setItem(`${ID}.settings`, JSON.stringify(this.settings));
        } catch {
          // Kept for this run only.
        }
        this.listen();
      } catch {
        // Nothing to restore.
      }
    }

    // ---- listeners ------------------------------------------------------------------------

    onChange(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    notify() {
      for (const listener of [...this.listeners]) listener();
    }

    fail(error) {
      this.error = error?.message ?? String(error);
      this.notify();
    }

    /** Run `work` after everything queued before it, so messages are handled in order. */
    enqueue(work) {
      const run = this.queue.then(work);
      this.queue = run.catch((e) => this.fail(e));
      return run;
    }

    // ---- MIDI device ----------------------------------------------------------------------

    /** Start hearing the UF8 through LUNA. Call once after connecting. */
    async attach(luna) {
      this.luna = luna;
      this.midiIn = new Luna.MidiInput(luna);
      this.midiOut = new Luna.SendMidi(luna);
      await luna.midiDevices.watch().ready;
      this.computer ??= lunaStore(luna);
      await this.restoreFromComputer();
      this.backupSoon();
      // Also fires once a new device's name and ports arrive, just after the device itself.
      this.devicesOff = luna.midiDevices.onChange(() => this.listen());
      this.listen();
    }

    /** MIDI devices LUNA lists that have a MIDI in. */
    devices() {
      return this.luna ? this.luna.midiDevices.items.filter((d) => d.isPhysical && d.inputPort) : [];
    }

    /**
     * The devices to hear: every port of a layer's UF8 units (Layer 2's unless the settings
     * name another layer), or the one device the settings name.
     */
    chosenDevices() {
      const devices = this.devices();
      const ports = LAYER_PORTS[this.settings.device];
      if (!ports) return devices.filter((d) => d.name.value === this.settings.device);
      return devices.filter((d) => {
        const port = /V-MIDI Port\s*(\d+)\b/i.exec(d.name.value ?? '')?.[1];
        return port !== undefined && ports.includes(Number(port));
      });
    }

    /** '' or '@1' / '@3' for a layer's ports, or one device's name (uids change when LUNA restarts). */
    setDevice(name) {
      this.settings.device = name;
      this.save();
      this.listen();
    }

    /**
     * Where values for the controller on `port` go: that device's own MIDI out, or, when LUNA
     * lists the port's two ends apart ("... Source" and "... Destination"), the other end.
     */
    outputDevice(port) {
      const device = this.listening.find((d) => portOf(d.name.value) === port);
      if (!device) return undefined;
      if (device.outputPort) return device;
      const name = device.name.value ?? '';
      const twin = name.replace(/source/i, 'Destination');
      if (twin === name) return undefined;
      return this.luna.midiDevices.items.find((d) => d.name.value === twin && d.outputPort);
    }

    listen() {
      if (!this.midiIn) return;
      const devices = this.chosenDevices();
      const paths = devices.map((d) => d.inputPort.path).sort().join('\n');
      if (paths === this.listeningTo) return this.notify();
      for (const stop of this.stops.splice(0)) stop();
      this.listeningTo = paths;
      this.listening = devices;
      this.heard.clear();
      this.assumed.clear();
      this.offsets.clear();
      for (const device of devices) {
        const port = portOf(device.name.value);
        this.stops.push(this.midiIn.listen(device, (message) => {
          if (message.type === 'controlChange') this.receive(port, message.channel, message.data1, message.data2).catch(() => {});
          else if (message.type === 'programChange') this.receive(port, message.channel, message.data1, 127, true).catch(() => {});
          else {
            // Anything else is only shown, so the panel tells what a key really sends.
            this.activity = `${/^\d+$/.test(port) ? `P${port}` : port} Ch ${message.channel + 1} ${message.type} ${message.data1} ${message.data2}`;
            this.notify();
          }
        }));
      }
      this.scheduleFeedback();
      this.notify();
    }

    // ---- session, page and strips ---------------------------------------------------------

    /** Follow `session` (or none). Resolves once the strips are bound. */
    setSession(session) {
      for (const off of this.sessionOffs.splice(0)) off();
      this.session = session;
      this.machines.clear();
      // What was just restored from this computer stays on show in the first session.
      if (this.notice !== FROM_COMPUTER || this.sessionSeen) this.notice = '';
      if (session) this.sessionSeen = true;
      if (session) {
        const rebind = () => void this.rebind();
        this.sessionOffs.push(
          session.tracks.onChange(rebind),
          session.buses.onChange(rebind),
          session.focusedTrack.onChange(rebind),
          session.context.lastSelectedTrack.onChange(rebind),
          session.context.selectionTracks.onChange(rebind),
        );
      }
      return this.enqueue(async () => {
        await this.restoreFromSession();
        await this.bindNow();
        this.backupSoon();
      });
    }

    rebind() {
      return this.enqueue(() => this.bindNow());
    }

    /**
     * Bind again shortly. A tape machine arrives in pieces (the slot's plugin, then its
     * parameters, then their names), so this waits for them to stop coming.
     */
    rebindSoon() {
      clearTimeout(this.rebindTimer);
      this.rebindTimer = setTimeout(() => {
        this.rebindTimer = null;
        void this.rebind();
      }, REBIND_MS);
    }

    /** Load a track's or bus's strip controls and, when it has one, its tape slot's parameters. */
    async loadChannel(channel) {
      await channel.controls.load();
      await this.loadOutput(channel).catch(() => {});   // where it is routed, for the output keys
      try {
        await channel.effects.load();
        await channel.effects.byId('tape')?.controls.load();
        await channel.effects.byId('bus_input')?.controls.load();
      } catch {
        // No tape slot to read: the strip has no saturation and the tape keys find nothing.
      }
    }

    async ready(channel) {
      if (!this.loaded.has(channel)) this.loaded.set(channel, this.loadChannel(channel));
      try {
        await this.loaded.get(channel);
      } catch (e) {
        this.loaded.delete(channel);
        throw e;
      }
    }

    /** A track's tape slot and the id of the machine in it, '' while it is empty. */
    tapeSlot(channel) {
      const slot = channel.effects.byId('tape');
      return { slot, plugin: slot ? (slot.pluginId.value ?? '') : '' };
    }

    async utility(track) {
      await this.ready(track);
      const items = track.controls.items;
      const { slot, plugin } = this.tapeSlot(track);
      const params = slot ? slot.params : [];
      // The track's own tape level: LUNA shows it as the Saturation knob.
      const sat = findRole(params, 'sat') ?? findRole(items, 'sat') ?? findRole(params.filter((c) => c.discrete.value === false), 'level');
      const delay = findRole(items.filter((c) => c.discrete.value !== true), 'delay');
      return {
        track, slot, plugin,
        trim: items.filter((c) => TRIM.test(c.id)),
        phase: items.filter((c) => PHASE.test(c.id)),
        sat: sat ? [sat] : [],
        delay: delay ? [delay] : [],
      };
    }

    /**
     * A bus's summing console: LUNA puts it in the bus's `bus_input` slot (docs/EVIDENCE.md,
     * fact 127). Its parameters are not documented, so the knobs are matched by likely name.
     */
    summingOf(bus) {
      const slot = bus.effects.byId('bus_input')
        ?? bus.effects.items.find((e) => /summing/i.test(`${e.pluginId.value ?? ''} ${e.pluginName.value ?? ''}`));
      const plugin = slot ? (slot.pluginId.value ?? '') : '';
      const params = slot && plugin ? slot.params : [];
      return {
        channel: bus, slot, plugin, params,
        hr: findRole(params, 'headroom') ?? findRole(bus.controls.items, 'headroom'),
        trim: findRole(params.filter((c) => c.discrete.value !== true), 'sumTrim'),
        imp: findRole(params, 'imp'),
      };
    }

    /**
     * The bus each pair of UF1 V-Pots works. A pair the user gave a bus (by name, so it holds
     * in every session made from the same template) gets that bus, or nothing when the
     * session has no bus of that name, so the pair never works a bus it was not given. The
     * others take, page by page, the buses that have a summing console: Main first, then the rest.
     */
    async sumsOf(session) {
      if (!session) return { sums: Array.from({ length: SUMS }, emptySum), buses: [] };
      const mixes = session.buses.items.filter((bus) => bus.isMaster || !bus.busType.value || bus.busType.value === 'aux');
      const ordered = [...mixes.filter((bus) => bus.isMaster), ...mixes.filter((bus) => !bus.isMaster)];
      const buses = [];
      for (const bus of ordered) {
        try {
          await this.ready(bus);
          buses.push(this.summingOf(bus));
        } catch (e) {
          this.fail(e);
        }
      }
      const named = this.settings.summing.map((name) => (name ? buses.find((b) => nameOf(b.channel) === name) : undefined));
      const free = buses.filter((b) => b.plugin && !named.includes(b));
      const sums = Array.from({ length: SUMS }, emptySum);
      for (const n of SUM_ORDER) sums[n] = named[n] ?? (this.settings.summing[n] ? emptySum() : free.shift() ?? emptySum());
      return { sums, buses };
    }

    /**
     * What is under `/sessions/<s>/tape_machines` for the machine `channel` is assigned to.
     * LUNA keeps tape type, speed and calibration on the machine (A to D), shared by every
     * track on it. The SDK has no class for that node, so it is read as it is found: the
     * machine whose node names the track's `tape_machine_uid`, and every `controls` folder
     * below it.
     */
    async machineOf(channel) {
      const info = { uid: null, path: '', controls: [], note: '', tree: null };
      try {
        const reply = await this.luna.raw.get(channel.path, { propfilter: ['tape_machine_uid'], flatvalue: true, children: false, commands: false });
        info.uid = reply?.properties?.tape_machine_uid ?? null;
      } catch (e) {
        info.note = `tape_machine_uid: ${e?.code ?? e?.message ?? e}`;
      }
      const cached = this.machines.get(String(info.uid));
      if (cached) return cached;
      const base = `${this.session.path}/tape_machines`;
      try {
        info.tree = await this.luna.raw.get(base, { levels: 4, flatvalue: true, commands: false });
      } catch (e) {
        info.note = `tape_machines: ${e?.code ?? e?.message ?? e}`;
        return info;
      }
      const machines = info.tree?.children ?? [];
      const names = (node) => node.path === info.uid || Object.values(node.properties ?? {}).includes(info.uid);
      const machine = (info.uid ? machines.find(names) : undefined) ?? (machines.length === 1 ? machines[0] : undefined);
      if (!machine) {
        info.note = machines.length ? 'cannot tell which tape machine this track uses' : 'no tape machines listed';
        return info;
      }
      info.path = `${base}/${machine.path}`;
      const folders = [];
      const walk = (node, path) => {
        for (const child of node.children ?? []) {
          if (child.path === 'controls') folders.push(`${path}/controls`);
          else walk(child, `${path}/${child.path}`);
        }
      };
      walk(machine, info.path);
      for (const folder of folders) {
        try {
          const controls = new Luna.Controls(this.luna, folder);
          await controls.load();
          info.controls.push(...controls.items.filter((c) => c.initialized.value !== null));
        } catch (e) {
          info.note = `${folder}: ${e?.code ?? e?.message ?? e}`;
        }
      }
      this.machines.set(String(info.uid), info);
      return info;
    }

    /** The tape machine of `channel`: its tape slot, and each key's parameter where one is found. */
    async deckOf(channel) {
      if (!channel) return emptyDeck();
      await this.ready(channel);
      const { slot, plugin } = this.tapeSlot(channel);
      const slotParams = slot ? slot.params : [];
      const roles = {};
      const fill = (controls) => {
        for (const role of ['type', 'speed', 'head', 'cal', 'autocal', 'noise', 'nab', 'open', 'power']) roles[role] ??= findRole(controls, role);
      };
      fill(slotParams);
      let machine = null;
      // The slot's own parameters come first; the shared machine is read only for what is missing.
      if (!roles.type || !roles.cal || !(roles.speed || roles.head)) {
        machine = await this.machineOf(channel);
        fill(machine.controls);
      }
      const name = `${plugin} ${slot?.pluginName.value ?? ''}`;
      return { channel, slot, plugin, kind: /atr|ampex/i.test(name) ? 'atr' : '', roles, slotParams, machine };
    }

    /** The first track a page's strips show: page 1 starts at track 1, page 2 one page of strips later. */
    pageStart(page = this.page) {
      return page * this.count;
    }

    async bindNow() {
      const session = this.session;
      const tracks = session ? session.visibleTracks : [];
      this.total = tracks.length;
      const count = this.count;
      // Page 5's faders set track delay. That page has no tracks of its own, so its strips
      // show the page of strips holding the track selected in LUNA (the track the tape keys
      // work), or the page of strips last shown when no track is selected.
      let start = this.pageStart();
      if (this.page >= PAGES) {
        const selected = session ? selectedTrack(session) : undefined;
        const at = selected ? tracks.findIndex((t) => t.id === selected.id) : -1;
        start = (at >= 0 ? Math.floor(at / count) : this.stripPage) * count;
      }
      const wanted = [];
      for (let i = 0; i < STRIPS; i++) wanted.push(i < count ? tracks[start + i] : undefined);
      wanted.push(session ? selectedTrack(session) : undefined);
      const strips = [];
      for (const track of wanted) {
        try {
          strips.push(track ? await this.utility(track) : emptyStrip());
        } catch (e) {
          strips.push({ ...emptyStrip(), track });
          this.fail(e);
        }
      }
      let deck = emptyDeck();
      try {
        deck = await this.deckOf(session ? selectedChannel(session) : undefined);
      } catch (e) {
        this.fail(e);
      }
      let sums = Array.from({ length: SUMS }, emptySum);
      let buses = [];
      try {
        ({ sums, buses } = await this.sumsOf(session));
      } catch (e) {
        this.fail(e);
      }
      if (session !== this.session) return;         // a newer setSession is queued behind this
      // A move whose knob or fader now works another control (its strip shows another track,
      // its page another bus) is over.
      const at = (id, in_ = { strips, sums }) => {
        const [, kind, n] = /^([a-zA-Z]+?)(\d*)$/.exec(id);
        if (kind === 'selTrim') return in_.strips[SELECTED]?.trim[0];
        if (kind === 'sumHr') return in_.sums[n - 1]?.hr;
        if (kind === 'sumTrim') return in_.sums[n - 1]?.trim;
        return in_.strips[n - 1]?.[kind]?.[0];
      };
      for (const [id, gesture] of [...this.gestures]) {
        if (at(id) !== gesture.controls[0]) await this.finish(id);
      }
      // A knob or fader waiting to pick up keeps waiting while it still works the same control
      // (the selection changing binds again without moving any strip).
      for (const id of [...this.waiting.keys()]) {
        if (at(id) !== at(id, this)) this.waiting.delete(id);
      }
      for (const off of this.stripOffs.splice(0)) off();
      this.strips = strips;
      this.start = start;
      this.deck = deck;
      this.watchDeck();
      this.sums = sums;
      this.buses = buses;
      const changed = () => this.changed();
      const seen = new Set();
      // A tape machine put on a track, or taken off it, changes what the strip can reach.
      const follow = (channel, slot, plugin) => {
        if (!channel || seen.has(channel)) return;
        seen.add(channel);
        this.stripOffs.push(channel.name.onChange(changed));
        this.stripOffs.push(channel.controls.onChange(() => void this.rebind()));
        this.stripOffs.push(channel.main.assignments.onChange(changed));
        if (!slot) return;
        const reload = () => {
          if ((slot.pluginId.value ?? '') !== plugin) this.loaded.delete(channel);
          this.rebindSoon();
        };
        this.stripOffs.push(slot.pluginId.onChange(reload), slot.controls.onChange(reload), slot.in.onChange(changed));
        this.stripOffs.push(slot.pluginPower.onChange(changed), slot.bypassControl.onChange(changed), slot.enabled.onChange(changed));
      };
      for (const strip of strips) {
        follow(strip.track, strip.slot, strip.plugin);
        for (const control of [...strip.trim, ...strip.sat, ...strip.delay]) {
          this.stripOffs.push(control.normalized.onChange(changed), control.display.onChange(changed));
        }
        for (const control of strip.phase) this.stripOffs.push(control.real.onChange(changed));
      }
      follow(deck.channel, deck.slot, deck.plugin);
      for (const control of Object.values(deck.roles)) {
        if (control) this.stripOffs.push(control.display.onChange(changed));
      }
      // Summing put on a bus, taken off it or swapped for another changes what a UF1 page reaches.
      for (const bus of buses) {
        const { channel, slot, plugin } = bus;
        this.stripOffs.push(channel.name.onChange(() => this.rebindSoon()));
        if (!slot) {
          this.stripOffs.push(channel.effects.onChange(() => {
            this.loaded.delete(channel);
            this.rebindSoon();
          }));
          continue;
        }
        const reload = () => {
          if ((slot.pluginId.value ?? '') !== plugin) this.loaded.delete(channel);
          this.rebindSoon();
        };
        this.stripOffs.push(slot.pluginId.onChange(reload), slot.controls.onChange(reload), slot.in.onChange(changed));
        for (const control of [bus.hr, bus.trim, bus.imp]) {
          if (control) this.stripOffs.push(control.normalized.onChange(changed), control.display.onChange(changed));
        }
      }
      this.changed();
    }

    /** Something a strip shows changed in LUNA. */
    changed() {
      this.scheduleFeedback();
      this.notify();
    }

    /**
     * Show page `page` (0-3 strips, TAPE_PAGE the tape keys). The UF8 does this by itself: a
     * control that arrives on another page's channel switches to that page before it acts.
     */
    setPage(page) {
      return this.enqueue(() => this.setPageNow(page));
    }

    async setPageNow(page) {
      const next = Math.max(0, Math.min(PAGE_COUNT - 1, Math.trunc(page) || 0));
      if (next === this.page) return;
      this.page = next;
      if (next < PAGES) this.stripPage = next;
      await this.bindNow();
    }

    /** Read the selected channel's tape machine again, as after assigning one in LUNA. */
    rescanTape() {
      this.machines.clear();
      const channel = this.deck.channel;
      if (channel) this.loaded.delete(channel);
      return this.rebind();
    }

    // ---- learning -------------------------------------------------------------------------

    /**
     * Learn controllers for `ids`, in order: each controller the UF8 moves next is given to
     * the next slot. A controller already learned in this run is skipped, since a knob keeps
     * sending while it turns. One that belongs to a slot outside the run is refused rather
     * than taken from it: two UF8s on one port send the same numbers until SSL 360 is told
     * otherwise, and learning the second must not quietly undo the first.
     *
     * Strip controls are learned with the UF8 on page 1; tape keys on page 5.
     */
    learn(ids) {
      const list = ids.filter((id) => SLOT[id]);
      this.learning = list.length ? { ids: list, all: new Set(list), taken: new Set(), clash: null } : null;
      this.notify();
    }

    cancelLearn() {
      this.learning = null;
      this.notify();
    }

    /** Forget one slot's controller, or every slot's. */
    forget(id) {
      if (id) delete this.settings.map[id];
      else {
        this.settings.map = {};
        this.cleared = true;
      }
      this.save();
      this.notify();
    }

    /**
     * The slot outside `run` that `key` would collide with were `slot` to learn it. A strip
     * control owns its controller on four channels, one for each page of strips, so two strip
     * controls collide when those ranges overlap, and a selected-track control must stay out
     * of them. A tape key may sit where page 5 puts a strip's control, since strips rest there.
     */
    clashWith(slot, key, run) {
      const at = parseKey(key);
      for (const other of SLOTS) {
        const theirs = this.settings.map[other.id];
        if (!theirs || run.has(other.id)) continue;
        const base = parseKey(theirs);
        if (base.port !== at.port || base.pc !== at.pc || base.number !== at.number) continue;
        // A SEND/PLUG-IN key is its program on any channel (see SLOTS).
        if (at.pc && [slot.kind, other.kind].some((kind) => kind === 'tapeOn' || kind === 'out')) return other;
        const ahead = at.channel - base.channel;         // how far `key` is above the other's
        let hit;
        if (slot.paged && other.paged) hit = Math.abs(ahead) < PAGES;
        else if (slot.paged) hit = -ahead >= 0 && -ahead < (other.kind === 'tape' ? PAGES : PAGE_COUNT);
        else if (other.paged) hit = ahead >= 0 && ahead < (slot.kind === 'tape' ? PAGES : PAGE_COUNT);
        else hit = ahead === 0;
        if (hit) return other;
      }
      return undefined;
    }

    learnKey(key) {
      const run = this.learning;
      const slot = SLOT[run.ids[0]];
      // SEND/PLUG-IN 1 is learned from its program change alone, whatever else is moved.
      if (slot.kind === 'tapeOn' && !parseKey(key).pc) return 'learn-skip';
      if (slot.kind === 'tapeOn') {
        // The key on the next page sending what a page already learned does, on whichever
        // channel (either UF8's: they share the port): that page is covered and needs no
        // controller of its own. A second message straight after the first is the same press.
        const known = [...run.taken].some((taken) => sameProgram(taken, key))
          || SLOTS.some((s) => s.kind === 'tapeOn' && !run.all.has(s.id) && this.settings.map[s.id] && sameProgram(this.settings.map[s.id], key));
        if (known) {
          if (this.now() - (run.at ?? -Infinity) < LEARN_HOLD_MS) return 'learn-repeat';
          delete this.settings.map[run.ids.shift()];
          run.at = this.now();
          this.programAt = this.now();
          this.learned.set(key, this.now());
          if (!run.ids.length) this.learning = null;
          this.save();
          this.notify();
          return 'learned';
        }
        run.at = this.now();
      } else if (slot.kind === 'out') {
        // A SEND/PLUG-IN key: its program change alone, and the rest of the same press (the
        // same program on the other channels SSL 360 sends it on) is not a second key.
        if (!parseKey(key).pc) return 'learn-skip';
        if ([...run.taken].some((taken) => sameProgram(taken, key))) return 'learn-repeat';
      } else if (run.taken.has(key)) return 'learn-repeat';
      // A key that sends a program change has no position: it cannot be a knob or fader.
      if (parseKey(key).pc && ['trim', 'sat', 'sumHr', 'sumTrim'].includes(slot.kind)) return 'learn-skip';
      const clash = this.clashWith(slot, key, run.all);
      if (clash) {
        run.clash = { key, owner: clash.id };
        this.notify();
        return 'learn-clash';
      }
      run.clash = null;
      const id = run.ids.shift();
      const owner = SLOTS.find((s) => this.settings.map[s.id] === key);
      if (owner) delete this.settings.map[owner.id];
      this.settings.map[id] = key;
      run.taken.add(key);
      this.learned.set(key, this.now());
      if (parseKey(key).pc) this.programAt = this.now();
      if (!run.ids.length) {
        this.learning = null;
        for (const taken of run.taken) this.learned.set(taken, this.now());
      }
      this.save();
      this.notify();
      return 'learned';
    }

    // ---- messages from the UF8 ------------------------------------------------------------

    /**
     * What `key` is: `fixed`, the selected-track control or tape key learned as exactly this
     * controller, and `paged`, the strip control it is on some page (the same port and number,
     * 0 to 4 channels above where it was learned on page 1) with that `page`.
     */
    resolve(key) {
      const map = this.settings.map;
      const at = parseKey(key);
      const fixed = SLOTS.find((s) => !s.paged && map[s.id] === key)
        // SEND/PLUG-IN 1 is its program on any channel (see SLOTS).
        ?? (at.pc ? SLOTS.find((s) => (s.kind === 'tapeOn' || s.kind === 'out') && map[s.id] && sameProgram(map[s.id], key)) : undefined);
      let paged;
      for (const slot of SLOTS) {
        if (!slot.paged || !map[slot.id]) continue;
        const base = parseKey(map[slot.id]);
        if (base.port !== at.port || base.pc !== at.pc || base.number !== at.number) continue;
        const page = at.channel - base.channel;
        if (page < 0 || page >= PAGE_COUNT) continue;
        if (!paged || page < paged.page) paged = { slot, page };
      }
      return { fixed, paged };
    }

    /**
     * One message from the UF8: a controller change, or with `pc` a program change (a key
     * that sends one has no value; it counts as pressed). Resolves to what it did: 'trim',
     * 'sat', 'reset', 'phase', 'tape', 'tape-page', 'select', 'learned', 'pickup' (waiting for the
     * control to reach LUNA's value), or why nothing happened.
     */
    receive(port, channel, number, value, pc = false) {
      const heard = this.now();        // when it arrived: the queue may hold it back behind a tape switch
      return this.enqueue(() => this.handle(port, channel, number, value, pc, heard));
    }

    pressed(value, pc) {
      return pc || this.settings.keys !== 'momentary' || value > 0;
    }

    /**
     * True when this controller change is a bank select, the two messages (CC 0, then CC 32)
     * a key sends ahead of its program change: SSL 360 does for SEND/PLUG-IN. They are kept
     * for the program change and are not controls themselves, or CC 32 would work whichever
     * strip control has that number. CC 0 counts unless it was learned as a control (or
     * while SEND/PLUG-IN is being learned), and CC 32 only straight after it.
     */
    bankSelect(at, key, number, value) {
      if (number !== 0 && number !== 32) return false;
      const now = this.now();
      if (number === 32) {
        const bank = this.banks.get(at);
        if (!bank || now - bank.at >= BANK_MS) return false;
        bank.lsb = value;
        bank.at = now;
        return true;
      }
      const run = this.learning;
      if (run) {
        if (!['tapeOn', 'out'].includes(SLOT[run.ids[0]].kind)) return false;
      } else {
        const { fixed, paged } = this.resolve(key);
        if (fixed || paged) return false;
      }
      this.banks.set(at, { msb: value, lsb: 0, at: now });
      return true;
    }

    async handle(port, channel, number, value, pc, heard = this.now()) {
      const at = `${port}|${channel}`;
      if (pc) {
        const bank = this.banks.get(at);
        this.banks.delete(at);
        if (bank && this.now() - bank.at < BANK_MS) number += (bank.msb * 128 + bank.lsb) * 128;
      }
      const key = keyOf(port, channel, number, pc);
      const echo = this.sent.get(key);
      if (echo && echo.value === value && this.now() - echo.at < ECHO_MS) return 'echo';
      if (!pc && this.bankSelect(at, key, number, value)) {
        this.activity = `${keyText(key)} = ${value}`;
        this.notify();
        return 'bank';
      }
      const before = this.heard.get(key);
      this.heard.set(key, value);
      this.assumed.set(key, value);
      this.activity = pc ? keyText(key) : `${keyText(key)} = ${value}`;

      if (this.learning) return this.learnKey(key);
      // The control that was just learned is usually still moving: let it come to rest.
      const learnedAt = this.learned.get(key);
      if (learnedAt !== undefined) {
        if (this.now() - learnedAt < LEARN_HOLD_MS) {
          this.learned.set(key, this.now());
          return 'learn-repeat';
        }
        this.learned.delete(key);
      }

      const { fixed, paged } = this.resolve(key);
      if (!fixed && !paged) {
        this.notify();
        return 'unmapped';
      }
      // The channel a strip control arrives on is the page the UF8 is showing: follow it.
      if (paged && (!fixed || paged.page === TAPE_PAGE)) await this.setPageNow(paged.page);
      const slot = fixed ?? paged.slot;
      if (!fixed && paged.page === TAPE_PAGE) {
        // On page 5 the faders set track delay; the other strip controls rest.
        const strip = this.strips[slot.strip];
        if (slot.kind !== 'sat' || pc) {
          this.notify();
          return 'tape-page';
        }
        if (!strip.track) {
          this.notify();
          return 'no-track';
        }
        await this.faderSelects(strip);
        if (!strip.delay.length) return 'no-control';
        return this.move(`delay${slot.strip + 1}`, 'delay', strip.delay, before, value, this.settings.delayRange);
      }
      // The rest of the press that was just learned, on another channel, is not a press.
      if (pc && (slot.kind === 'tapeOn' || slot.kind === 'out') && heard - this.programAt < LEARN_HOLD_MS) {
        this.programAt = heard;
        return 'learn-repeat';
      }
      if (slot.kind === 'out') {
        // As for SEND/PLUG-IN 1: one press arrives on several channels and is one step.
        const again = heard - (this.outAt[slot.id] ?? -Infinity) < TAPE_PRESS_MS;
        this.outAt[slot.id] = heard;
        if (again) return 'same-press';
        return this.stepOutputNow(slot.step);
      }
      if (slot.kind === 'tape' || slot.kind === 'tapeOn') {
        if (!this.pressed(value, pc)) return 'release';
        if (slot.kind === 'tapeOn') {
          // One press of SEND/PLUG-IN 1 arrives as several program changes, one per channel
          // SSL 360 sends it on: each would switch the tape again, and an even number of them
          // would leave it as it was. Those close together are one press.
          const again = heard - this.tapeOnAt < TAPE_PRESS_MS;
          this.tapeOnAt = heard;
          if (again) return 'same-press';
        }
        return this.pressTape(slot.tape);
      }
      if (slot.sum !== undefined) return this.handleSum(slot, key, before, value, pc);
      const strip = this.strips[slot.strip];
      if (!strip.track) {
        this.notify();
        return 'no-track';
      }
      if (slot.kind === 'phase') {
        if (!this.pressed(value, pc)) return 'release';
        if (!strip.phase.length) return 'no-control';
        await this.invert(strip);
        return 'phase';
      }
      if (slot.kind === 'reset') {
        if (!this.pressed(value, pc)) return 'release';
        if (!strip.trim.length) return 'no-control';
        await this.resetTrim(slot.strip);
        return 'reset';
      }
      if (pc) return 'no-value';
      if (slot.kind === 'sat') await this.faderSelects(strip);
      const controls = slot.kind === 'sat' ? strip.sat : strip.trim;
      if (!controls.length) return 'no-control';
      // After a trim reset the V-Pot carries on from the reset value (see resetTrim).
      const offset = this.offsets.get(key) ?? 0;
      const shift = (v) => (v === undefined ? undefined : Math.max(0, Math.min(127, v + offset)));
      return this.move(slot.id, slot.kind, controls, shift(before), shift(value));
    }

    /** A message from one of the UF1's summing controls: `slot` names the bus (see SUMS) it works. */
    async handleSum(slot, key, before, value, pc) {
      const sum = this.sums[slot.sum];
      const { page } = sumPlace(slot.sum);
      if (this.sumPage !== page) {
        this.sumPage = page;
        this.notify();
      }
      if (!sum.channel) return 'no-bus';
      if (slot.kind === 'sumSoft') return this.pressed(value, pc) ? this.selectInLuna(sum.channel) : 'release';
      if (slot.kind === 'sumKey') {
        if (!this.pressed(value, pc)) return 'release';
        return this.pressSum(slot.sum, this.settings.sumKeys[slot.which]);
      }
      if (pc) return 'no-value';
      const control = slot.kind === 'sumHr' ? sum.hr : sum.trim;
      if (!control) return 'no-control';
      // After a reset the V-Pot carries on from the reset value (see rebase).
      const offset = this.offsets.get(key) ?? 0;
      const shift = (v) => (v === undefined ? undefined : Math.max(0, Math.min(127, v + offset)));
      return this.move(slot.id, 'summing', [control], shift(before), shift(value));
    }

    /**
     * A strip's fader moved: with the `faderSelect` setting its track becomes the one selected
     * in LUNA. The MIDI CC layer sends nothing for a touch alone, so the first step of a move
     * stands in for it. A track that is already the only one selected is left alone, and so
     * is one this just selected (LUNA takes a moment to report the selection back).
     */
    async faderSelects(strip) {
      const context = this.session?.context;
      if (!this.settings.faderSelect || !context || !strip.track) return false;
      const id = strip.track.id;
      const selected = context.selectionTracks.value ?? [];
      if (context.lastSelectedTrack.value === id && selected.length === 1 && selected[0] === id) return false;
      if (this.picked && this.picked.id === id && this.now() - this.picked.at < SELECT_HOLD_MS) return false;
      this.picked = { id, at: this.now() };
      try {
        await this.selectInLuna(strip.track);
      } catch (e) {
        this.fail(e);                               // the fader still does its own work
      }
      return true;
    }

    /**
     * Select `channel` (a track or a bus) in LUNA, as clicking it there does: it becomes the
     * only selected channel and the one LUNA counts as selected last. Buses have no playlist,
     * so none stays selected; the range and LUNA's focus are left alone. No undo entry
     * (docs/EVIDENCE.md, fact 74).
     */
    async selectInLuna(channel) {
      const context = this.session?.context;
      if (!context) return 'no-session';
      const lane = this.session.tracks.byId(channel.id) ? this.session.playlistFor(channel) : undefined;
      await context.select({ trackUids: [channel.id], playlistUids: lane ? [lane.id] : [] });
      await context.lastSelectedTrack.set(channel.id);
      return 'select';
    }

    /** One press of a UF1 V-Pot, or of the panel: `action` (a SUM_ACTIONS key) on bus `index`'s summing (see SUMS). */
    async pressSum(index, action) {
      const sum = this.sums[index];
      if (!sum?.channel) return 'no-bus';
      if (action === 'power') {
        const { slot } = sum;
        if (!slot || slot.isEmpty || slot.in.value === undefined) return 'no-control';
        await slot.setIn(!slot.in.value);
        return 'summing';
      }
      if (action === 'imp') return sum.imp && (await stepControl(sum.imp)) ? 'summing' : 'no-control';
      const [control, id] = action === 'resetHr' ? [sum.hr, `sumHr${index + 1}`] : [sum.trim, `sumTrim${index + 1}`];
      if (!control) return 'no-control';
      await this.finish(id);
      await control.resetToDefault();
      this.rebase(id, control);
      return 'summing';
    }

    /** The panel's summing buttons. */
    sumPress(index, action) {
      return this.enqueue(() => this.pressSum(index, action));
    }

    /** Flip a strip's phase. One write per control, which the SDK touches and releases. */
    async invert(strip) {
      const next = !strip.phase[0].on;
      for (const control of strip.phase) {
        if (control.on !== next) await control.real.set(next);
      }
    }

    /** Flip the phase of strip `index` (0-15, or SELECTED for the selected track): the panel's buttons. */
    togglePhase(index) {
      return this.enqueue(async () => {
        const strip = this.strips[index];
        if (strip?.track && strip.phase.length) await this.invert(strip);
      });
    }

    /**
     * Put strip `index`'s trim back to LUNA's default for it, 0 dB. The V-Pot that turns this
     * trim is not told: it still holds the old value, and its next step would bring that value
     * back (or, in pick up mode, do nothing until it had been turned all the way to 0 dB). So
     * what it sends from now on is shifted by the distance the reset moved the trim, and it
     * carries on from 0 dB.
     */
    async resetTrim(index) {
      const strip = this.strips[index];
      const id = index === SELECTED ? 'selTrim' : `trim${index + 1}`;
      await this.finish(id);
      for (const control of strip.trim) await control.resetToDefault();
      this.rebase(id, strip.trim[0]);
    }

    /**
     * `control` was just reset from a key. The knob learned as slot `id` still holds the old
     * value: shift what it sends from now on so that it carries on from where the control is.
     */
    rebase(id, control) {
      const learned = this.settings.map[id];
      if (!learned) return;
      const base = parseKey(learned);
      const key = keyOf(base.port, base.channel + (SLOT[id].paged ? this.page : 0), base.number, base.pc);
      const shows = this.heard.get(key);
      if (shows === undefined) this.offsets.delete(key);
      else this.offsets.set(key, toCc(control.normalized.value) - shows);
    }

    /** The panel's reset: double-click a strip's trim. */
    resetStrip(index) {
      return this.enqueue(async () => {
        const strip = this.strips[index];
        if (strip?.track && strip.trim.length) await this.resetTrim(index);
      });
    }

    /** A knob or fader message for `controls` (a strip's trim or its tape saturation). */
    move(id, kind, controls, previous, value, reach = 1) {
      let gesture = this.gestures.get(id);
      // `reach` is the part of the control's range the fader's whole travel covers (track
      // delay only). A value beyond it is out of the fader's reach: in pick up mode it waits.
      const at = controls[0].normalized.value ?? 0;
      const target = toCc(at / reach);
      const beyond = at > reach + 0.5 / 127;
      if ((beyond && !gesture && this.settings.mode !== 'jump')
        || !takesOver({ mode: this.settings.mode, active: Boolean(gesture), previous, value, target })) {
        this.waiting.set(id, value < target || beyond ? 'up' : 'down');
        this.notify();
        return 'pickup';
      }
      this.waiting.delete(id);
      if (!gesture) {
        // A hardware knob has no press and release, so the move is bracketed here: touch on the
        // first message, release once it has been quiet for idleMs. LUNA then records one undo
        // step and one automation pass for the whole move.
        gesture = { id, controls, pending: null, writing: null, timer: null };
        for (const control of gesture.controls) control.begin();
        this.gestures.set(id, gesture);
      }
      clearTimeout(gesture.timer);
      gesture.timer = setTimeout(() => void this.finish(id), this.idleMs);
      gesture.pending = (value / 127) * reach;
      this.pump(gesture);
      return kind;
    }

    /** Write the newest position; values that arrive while a write is in flight replace each other. */
    pump(gesture) {
      if (gesture.writing) return;
      gesture.writing = (async () => {
        try {
          while (gesture.pending !== null) {
            const position = gesture.pending;
            gesture.pending = null;
            await Promise.all(gesture.controls.map((c) => c.normalized.set(position)));
          }
        } catch (e) {
          this.fail(e);
        } finally {
          gesture.writing = null;
        }
      })();
    }

    /** End a move: let its last write land, then release the touch. */
    async finish(id) {
      const gesture = this.gestures.get(id);
      if (!gesture) return;
      this.gestures.delete(id);
      clearTimeout(gesture.timer);
      this.closing.add(gesture);
      try {
        while (gesture.writing) await gesture.writing;
      } finally {
        for (const control of gesture.controls) control.end();
        this.closing.delete(gesture);
      }
      this.changed();
      if (!this.gestures.size && !this.closing.size) {
        for (const resolve of this.idleWaiters.splice(0)) resolve();
      }
    }

    /** Resolves when no move is under way (each ends idleMs after its last message). */
    idle() {
      if (!this.gestures.size && !this.closing.size) return Promise.resolve();
      return new Promise((resolve) => this.idleWaiters.push(resolve));
    }

    // ---- tape keys ------------------------------------------------------------------------

    /** The parameter tape key `key` works, on the selected channel's machine. */
    /**
     * How a tape slot is switched off and on.
     *  'in'       its IN/OUT control, where the plugin has one (the ATR-102 on a bus).
     *  'enabled'  the slot's own `enabled`, where it has none. That is what the Power button
     *             of a track's tape sets in LUNA ("Enable Tape Machine" in its undo list),
     *             found by watching a real LUNA 3.1 while the button was clicked. The slot's
     *             power (`plugin_power`) is a different switch: it silences the tape too, but
     *             LUNA's button neither sets nor shows it.
     *  'power'    the slot's power, where LUNA reports no `enabled`.
     * Undefined for an empty slot and until LUNA has said which it is.
     */
    tapeSwitch(slot) {
      if (!slot || slot.isEmpty) return undefined;
      if (slot.in.value !== undefined) return 'in';
      if (slot.bypassControl.value) return undefined;          // has IN/OUT; its state is still to come
      if (typeof slot.enabled.value === 'boolean') return 'enabled';
      return typeof slot.pluginPower.value === 'boolean' ? 'power' : undefined;
    }

    /**
     * Whether the tape in `slot` is on; undefined when it cannot be switched (see tapeSwitch).
     * A tape that is enabled but powered off passes no tape sound, so it reads as off.
     */
    tapeOn(slot) {
      const how = this.tapeSwitch(slot);
      if (how === 'in') return slot.in.value;
      if (how === 'enabled') return slot.enabled.value && slot.pluginPower.value !== false;
      return how === 'power' ? slot.pluginPower.value : undefined;
    }

    /** Switch the tape in `slot` on or off, each as LUNA's own button does, in one undo step. */
    async setTapeOn(slot, on) {
      const note = (text) => {
        this.tapeTried.push(`${clockText()} ${on ? 'on' : 'off'}: ${text}`);
        this.tapeTried.splice(0, Math.max(0, this.tapeTried.length - 30));
      };
      if (this.tapeSwitch(slot) === 'in') {
        await slot.setIn(on);
        note('set_inserts_in_out sent');
        return true;
      }
      const how = this.tapeSwitch(slot);
      const sessionUid = slot.sessionUid ?? slot.path.split('/')[2];
      const channelUid = slot.channelUid ?? slot.path.split('/')[4];
      const reads = (prop) => (prop === 'enabled' ? slot.enabled.value : slot.pluginPower.value);
      // LUNA answers success to a write that changed nothing, so each way is judged by
      // whether the slot then reads as asked; the next way is tried when it does not.
      const took = async (prop, value) => {
        for (let i = 0; i < 6; i += 1) {
          await this.luna.store.load(slot.path, { children: false, commands: false, flatvalue: true }).catch(() => {});
          if (reads(prop) === value) return true;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return reads(prop) === value;
      };
      const power = (value) => this.luna.raw.post(`/sessions/${sessionUid}/contexts/main/commands/set_inserts_power`, {
        session_uid: sessionUid, channel_uid: channelUid, inserts: [slot.id], value,
      });
      const attempt = async (name, prop, value, run) => {
        try {
          const reply = await run();
          if (await took(prop, value)) {
            note(`${name}: ${prop} now reads ${value}`);
            return true;
          }
          note(`${name}: LUNA answered ${JSON.stringify(reply) ?? 'nothing'} and ${prop} still reads ${reads(prop)}`);
        } catch (e) {
          note(`${name}: LUNA refused, ${e?.code ?? ''} ${e?.message ?? e}`);
        }
        return false;
      };
      if (how === 'enabled') {
        let done = slot.enabled.value === on || await attempt('enabled written', 'enabled', on, () => this.luna.raw.set(`${slot.path}/enabled`, on));
        // Switching on also powers the slot: an earlier version of this Add On powered tapes off.
        if (done && on && slot.pluginPower.value === false) done = await attempt('set_inserts_power', 'plugin_power', true, () => power(true));
        if (done) return true;
        note('enabled could not be set: using the slot power instead, which LUNA\'s Power button does not show');
      }
      if (slot.pluginPower.value === on && how !== 'enabled') return true;
      return await attempt('set_inserts_power', 'plugin_power', on, () => power(on))
        || await attempt('plugin_power written', 'plugin_power', on, () => this.luna.raw.set(`${slot.path}/plugin_power`, on));
    }

    /** Note what LUNA says changes on the selected channel, so the report can show what its own tape button does. */
    watchDeck() {
      const path = this.deck.channel?.path ?? '';
      if (path === this.watched) return;
      for (const off of this.watchOffs.splice(0)) off();
      this.watched = path;
      this.tapeSeen = [];
      if (!path) return;
      const seen = (event) => {
        if (!event?.path || !`${event.path}/`.startsWith(`${path}/`) || WATCH_NOISE.test(event.path.slice(path.length))) return;
        if (/\/controls\/[^/]+\/(?!(value|string_value)$)[^/]+$/.test(event.path)) return;   // a control's description, re-read
        const text = `${event.path.slice(path.length) || '/'}${event.operation ? ` (${event.operation})` : ''} = ${(JSON.stringify(event.data) ?? '').slice(0, 160)}`;
        if (this.tapeSeen.slice(-4).some((line) => line.slice(9) === text)) return;
        this.tapeSeen.push(`${clockText()} ${text}`);
        this.tapeSeen.splice(0, Math.max(0, this.tapeSeen.length - 60));
      };
      this.watchOffs.push(this.luna.store.onEvent(seen));
    }

    /**
     * Note everything LUNA changes for WATCH_MS around the selected channel: the channel and
     * all below it, the session's tape machines, its undo steps and the session itself. Click
     * a button in LUNA meanwhile and the report shows what that button really sets.
     * The subscriptions are left in place afterwards: ending one could end the SDK's own on
     * the same path. This is for finding things out, not for everyday use.
     */
    async watchLuna(ms = WATCH_MS) {
      const { channel } = this.deck;
      if (!channel) {
        this.lunaSeen = ['No track or bus is selected in LUNA.'];
        return;
      }
      const session = channel.path.split('/').slice(0, 3).join('/');
      const seen = new Map();
      const watch = { on: true };
      this.lunaWatch = watch;
      const note = (event) => {
        if (!watch.on || !event?.path || WATCH_NOISE.test(event.path)) return;
        const key = event.path.startsWith(channel.path) ? `<channel>${event.path.slice(channel.path.length)}` : event.path.startsWith(session) ? `<session>${event.path.slice(session.length)}` : event.path;
        const value = `${event.operation ? `(${event.operation}) ` : ''}${(JSON.stringify(event.data) ?? '').slice(0, 200)}`;
        const had = seen.get(key);
        if (had) had.values.length < 8 && !had.values[had.values.length - 1].endsWith(` ${value}`) && had.values.push(`${clockText()} ${value}`);
        else if (seen.size < 150) seen.set(key, { values: [`${clockText()} ${value}`] });
      };
      const lines = [`Watched LUNA for ${ms / 1000} s from ${clockText()}, selected: ${nameOf(channel)}`];
      for (const [path, recursive] of [[channel.path, true], [`${session}/tape_machines`, true], [`${session}/undo_queues`, true], [session, false]]) {
        try {
          this.luna.raw.subscribe(path, note, { recursive });
        } catch (e) {
          lines.push(`could not watch ${path}: ${e?.message ?? e}`);
        }
      }
      const off = this.luna.store.onEvent(note);
      await new Promise((resolve) => setTimeout(resolve, ms));
      watch.on = false;
      off();
      lines.push(...(seen.size ? [...seen].map(([key, { values }]) => `  ${key}: ${values.join(' | ')}`) : ['  nothing changed']));
      const read = async (title, path, options, pick, most) => {
        try {
          const data = await this.luna.raw.get(path, options);
          lines.push(`${title}: ${(JSON.stringify(pick ? pick(data) : data) ?? '').slice(0, most)}`);
        } catch (e) {
          lines.push(`${title}: could not be read, ${e?.code ?? ''} ${e?.message ?? e}`);
        }
      };
      const names = (data) => (data?.commands ?? []).map((c) => c.path ?? c);
      const slot = this.deck.slot;
      await read('Edit command names', `${session}/contexts/main/commands`, { properties: false, children: false, commands: true }, names, 6000);
      await read('Session command names', session, { properties: false, children: false, commands: true }, names, 4000);
      await read('Channel command names', channel.path, { properties: false, children: false, commands: true }, names, 1500);
      if (slot) {
        await read('Tape slot command names', slot.path, { properties: false, children: false, commands: true }, names, 1500);
        await read('Tape slot and all below it', slot.path, { recursive: true, levels: 3, commands: false, flatvalue: true, propfilter: ['uid', 'name', 'type', 'control_type', 'value', 'string_value', 'enabled', 'plugin_power', 'bypass_control', 'plugin_id'] }, null, 7000);
      }
      await read('Tape machines', `${session}/tape_machines`, { recursive: true, levels: 2, commands: true, flatvalue: true }, null, 5000);
      await read('Undo steps', `${session}/undo_queues`, { recursive: true, levels: 3, commands: false, flatvalue: true }, (data) => {
        const text = JSON.stringify(data) ?? '';
        return text.length > 5000 ? `${text.slice(0, 1500)} ... ${text.slice(-3500)}` : text;
      }, 5200);
      this.lunaSeen = lines;
      if (this.lunaWatch === watch) this.lunaWatch = null;
    }

    /** Read the selected channel's tape slot, and the commands LUNA offers for it, as LUNA gives them: for the report. */
    async probeTape() {
      const { channel, slot } = this.deck;
      const lines = [];
      const read = async (title, path, options, most) => {
        try {
          lines.push(`${title}: ${(JSON.stringify(await this.luna.raw.get(path, options)) ?? '').slice(0, most)}`);
        } catch (e) {
          lines.push(`${title}: could not be read, ${e?.code ?? ''} ${e?.message ?? e}`);
        }
      };
      if (channel) {
        const session = channel.path.split('/').slice(0, 3).join('/');
        if (slot) await read('Tape slot as LUNA gives it', slot.path, { children: false, commands: true, flatvalue: true }, 2500);
        await read('Channel as LUNA gives it', channel.path, { children: false, commands: true, flatvalue: true }, 3500);
        await read('Edit commands', `${session}/contexts/main/commands`, { properties: false, children: false, commands: true }, 3500);
        await read('LUNA', '/', { children: false, commands: false, flatvalue: true }, 600);
      }
      this.tapeProbe = lines;
    }

    tapeControl(key) {
      const { roles, kind } = this.deck;
      if (key.role === 'speed') return kind === 'atr' && roles.head ? roles.head : roles.speed ?? roles.head;
      return roles[key.role];
    }

    /** One press of a tape key. 'tape' when it did something, else why not. */
    // ---- the selected track's output -------------------------------------------------------

    /** Read where `channel`'s main output goes: its rows, and the handle of each one below it. */
    loadOutput(channel) {
      return this.luna.store.load(channel.main.path, { levels: 3, commands: false, flatvalue: true });
    }

    /** Where `channel`'s main output goes now: the first destination's bus uid and name. */
    outputOf(channel) {
      const rows = channel?.main.assignments.value;
      const row = Array.isArray(rows) ? rows[0] : undefined;
      return row ? { uid: typeof row.value === 'string' ? row.value : '', name: String(row.name ?? '') } : undefined;
    }

    /**
     * What `channel`'s output can be stepped through, in LUNA's order: the Main bus first, then
     * every bus it could feed. Not the cue buses (LUNA routes those itself), not a folder that
     * only holds tracks, and not the channel itself. Hardware outputs are not here: LUNA does
     * not list them for an Add On.
     */
    outputChoices(channel) {
      if (!this.session || !channel) return [];
      const type = (bus) => String(bus.busType.value ?? '');
      const buses = this.session.buses.items.filter((bus) => bus.id !== channel.id && !type(bus).startsWith('cue_') && bus.folderMode?.value !== 'container');
      return [...buses.filter((bus) => type(bus) === 'master'), ...buses.filter((bus) => type(bus) !== 'master')];
    }

    /**
     * Route the selected track (or bus) to the next of outputChoices, or with `step` -1 the
     * one before; the list goes round. An output that is none of them (a hardware output, or
     * none at all) steps to the first, or backwards to the last.
     */
    async stepOutputNow(step) {
      const channel = this.deck.channel;
      const fail = (text) => {
        this.error = text;
        this.notify();
        return 'no-control';
      };
      if (!channel) {
        this.notify();
        return 'no-track';
      }
      const note = (text) => {
        this.outTried.push(`${clockText()} ${nameOf(channel)}: ${text}`);
        this.outTried.splice(0, Math.max(0, this.outTried.length - OUT_TRIES));
      };
      await this.loadOutput(channel).catch(() => {});
      const choices = this.outputChoices(channel);
      const from = this.outputOf(channel);
      const at = choices.findIndex((bus) => bus.id === from?.uid);
      if (!choices.length || (choices.length === 1 && at === 0)) {
        note('no other output to step to');
        this.notify();
        return 'no-control';
      }
      const to = choices[at < 0 ? (step > 0 ? 0 : choices.length - 1) : (at + step + choices.length) % choices.length];
      const went = () => this.outputOf(channel)?.uid === to.id;
      const took = async () => {
        for (let i = 0; i < 8 && !went(); i += 1) {
          await this.loadOutput(channel).catch(() => {});
          if (!went()) await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return went();
      };
      const main = channel.main;
      const posts = `/sessions/${this.session.id}`;
      const source = main.path.includes('/tracks/') ? { track_uid: channel.id } : { bus_src_uid: channel.id };
      const assign = (bus) => this.luna.raw.post(`${posts}/new_output_assignment`, { session_uid: this.session.id, ...source, output_type: 'main', bus_uid: bus });
      const label = `${from?.name || 'no output'} -> ${nameOf(to)}`;
      // The SDK's way first: old destination out, new one in, as one step of LUNA's undo.
      try {
        await main.retarget(to.id, 'Change Output');      // it gives up by itself, and ends its batch, when LUNA does not follow
        if (await took()) {
          note(`${label}: done`);
          if (this.error.startsWith('LUNA did not change')) this.error = '';
          this.notify();
          return 'output';
        }
        note(`${label}: LUNA answered, and the output still reads ${this.outputOf(channel)?.name || 'none'}`);
      } catch (e) {
        note(`${label}: ${e?.code ?? ''} ${e?.message ?? e}`);
      }
      // Then the two commands by themselves: two steps of undo, the same result.
      try {
        await this.loadOutput(channel).catch(() => {});
        if (!went()) {
          const old = main.destinations.value ?? [];
          for (const d of old) await this.luna.raw.post(`${posts}/delete_output_assignment`, { session_uid: this.session.id, uid: d.uid });
          try {
            await assign(to.id);
          } catch (e) {
            // Never leave the track going nowhere: put it back where it was.
            if (from?.uid) await assign(from.uid).catch(() => {});
            throw e;
          }
        }
        if (await took()) {
          note(`${label}: done with the two commands`);
          if (this.error.startsWith('LUNA did not change')) this.error = '';
          this.notify();
          return 'output';
        }
        note(`${label}: the two commands were answered, and the output still reads ${this.outputOf(channel)?.name || 'none'}`);
      } catch (e) {
        note(`${label}: the two commands: ${e?.code ?? ''} ${e?.message ?? e}`);
      }
      return fail('LUNA did not change this output. In UF8 setup, click Read under LUNA report, then Copy, and send it.');
    }

    /** The panel's output buttons: `step` 1 for the next output, -1 for the one before. */
    stepOutput(step) {
      return this.enqueue(() => this.stepOutputNow(step < 0 ? -1 : 1));
    }

    /** The selected channel's output for the panel: its name, and what the keys step through. */
    outputView() {
      const channel = this.deck.channel;
      const choices = this.outputChoices(channel);
      const now = this.outputOf(channel);
      return {
        hasTrack: Boolean(channel),
        name: now ? (now.name || 'unnamed') : channel ? 'none' : '',
        choices: choices.map(nameOf),
        at: choices.findIndex((bus) => bus.id === now?.uid),
      };
    }

    /** The selected channel's output and what it could be, for the report. */
    outputReport() {
      const channel = this.deck.channel;
      const lines = ['', 'Output of the selected track:'];
      if (!channel) return [...lines, '  no track selected'];
      const short = (uid) => String(uid ?? '').slice(0, 8);
      lines.push(`  ${nameOf(channel)}: ${JSON.stringify(channel.main.assignments.value ?? null)}`);
      lines.push(`  handles: ${(channel.main.destinations.value ?? []).map((d) => `${short(d.uid)}>${short(d.busUid)}`).join(', ') || 'none'}`);
      lines.push('  Steps through:', ...this.outputChoices(channel).map((bus) => `    ${nameOf(bus)} | ${bus.busType.value ?? ''} | ${bus.folderMode?.value ?? ''} | ${short(bus.id)}`));
      const left = this.session.buses.items.filter((bus) => !this.outputChoices(channel).includes(bus));
      lines.push(`  Left out: ${left.map((bus) => `${nameOf(bus)} (${bus.busType.value ?? ''})`).join(', ') || 'none'}`);
      lines.push('  Output changes (newest last):', ...(this.outTried.length ? this.outTried.map((t) => `    ${t}`) : ['    none yet']));
      return lines;
    }

    async pressTape(key) {
      const deck = this.deck;
      if (!deck.channel) {
        this.notify();
        return 'no-track';
      }
      const { slot } = deck;
      if (key.role === 'power') {
        // The track's tape on/off: the slot's IN/OUT, or its power where it has none.
        const on = this.tapeOn(slot);
        if (on !== undefined) {
          if (await this.setTapeOn(slot, !on)) {
            if (this.error.startsWith('LUNA did not switch')) this.error = '';
            return 'tape';
          }
          this.error = 'LUNA did not switch this tape. In UF8 setup, click Read under LUNA report, then Copy, and send it.';
          this.notify();
          return 'no-control';
        }
      }
      const control = this.tapeControl(key);
      if (control) {
        const head = key.role === 'speed' && control === deck.roles.head;
        return (await stepControl(control, head ? undefined : WANT[key.role])) ? 'tape' : 'no-control';
      }
      if (key.role === 'open' && slot && !slot.isEmpty) {
        // No parameter opens the machine's extra controls, so open (or close) its editor.
        try {
          if (slot.editorOpen.value) await slot.closeEditor({ wait: false });
          else await slot.openEditor({ wait: false });
          return 'tape';
        } catch {
          return 'no-control';
        }
      }
      return 'no-control';
    }

    /** The panel's tape buttons: tape key `n` (1-8). */
    tapeKey(n) {
      const key = TAPE_KEYS.find((k) => k.n === n);
      return key ? this.enqueue(() => this.pressTape(key)) : Promise.resolve('no-control');
    }

    /**
     * Everything LUNA shows about the selected channel's tape machine, as text. The parameter
     * names are not documented, so this is what to read when a tape key finds nothing.
     */
    tapeReport() {
      const deck = this.deck;
      const lines = [`UF8 Trim and Phase tape report`];
      if (!deck.channel) return [...lines, 'No track or bus is selected in LUNA.'].join('\n');
      const describe = (c) => {
        const steps = c.displayValues.value ?? [];
        return `  ${c.id} | ${c.name.value ?? ''} | ${c.display.value ?? ''} | ${c.discrete.value ? `steps: ${steps.join(', ') || c.numSteps.value}` : 'continuous'}`;
      };
      const { slot, machine } = deck;
      lines.push(`Selected: ${deck.channel.name.value ?? deck.channel.id} (${deck.channel.path})`);
      lines.push(slot
        ? `Tape slot: plugin_id=${slot.pluginId.value ?? 'none'} name=${slot.pluginName.value ?? ''} in=${slot.in.value} enabled=${slot.enabled.value} power=${slot.pluginPower.value} bypass_control=${JSON.stringify(slot.bypassControl.value)} switched by=${this.tapeSwitch(slot) ?? 'nothing'}`
        : 'Tape slot: none');
      lines.push(`Slot parameters (${deck.slotParams.length}):`, ...deck.slotParams.map(describe));
      lines.push(`Channel controls: ${deck.channel.controls.items.map((c) => c.id).join(', ')}`);
      if (machine) {
        lines.push(`Machine: uid=${machine.uid} path=${machine.path || 'not found'}${machine.note ? ` (${machine.note})` : ''}`);
        lines.push(`Machine parameters (${machine.controls.length}):`, ...machine.controls.map(describe));
        if (machine.tree) lines.push(`tape_machines: ${JSON.stringify(machine.tree).slice(0, 3000)}`);
      } else {
        lines.push('Machine: not read (the slot has the parameters)');
      }
      lines.push('Tape on/off tries (newest last):', ...(this.tapeTried.length ? this.tapeTried.map((t) => `  ${t}`) : ['  none yet']));
      lines.push('Changes LUNA reported on this channel (newest last):', ...(this.tapeSeen.length ? this.tapeSeen.map((t) => `  ${t}`) : ['  none yet']));
      lines.push(...this.tapeProbe);
      if (this.lunaSeen.length) lines.push('', ...this.lunaSeen, '');
      lines.push('Matched:', ...TAPE_KEYS.map((key) => `  key ${key.n} ${key.label}: ${key.role === 'power' && this.tapeSwitch(slot) ? { in: 'slot in/out', enabled: 'slot enabled (LUNA\'s Power button)', power: 'slot power' }[this.tapeSwitch(slot)] : this.tapeControl(key)?.id ?? 'not found'}`));
      return lines.join('\n');
    }

    /**
     * What SSL 360 should show, as text for the label page to put into a MIDI CC profile
     * (SSL 360's labels and colours are fixed text in that file; nothing sets them by MIDI).
     * Worked out from what was learned, so it follows any CC layout: on pages 1-4 each strip's
     * fader (the saturation control) is labelled with its track's name and its phase key takes
     * the track's colour; each summing bus's name goes on its headroom V-Pot, and its colour on
     * that V-Pot, the trim one and the two UF1 soft keys above them. Nothing else is named, so every other label and colour in
     * the profile stays as it is. A strip or pair with nothing on it gets '-' and White, so no
     * name is left over from another session.
     */
    labelSheet() {
      const tracks = this.session ? this.session.visibleTracks : [];
      const items = [];
      const at = (id, page = 0) => {
        const learned = this.settings.map[id];
        const base = learned ? parseKey(learned) : undefined;
        return base && !base.pc && base.channel + page < 16 ? { port: base.port, channel: base.channel + page + 1, cc: base.number } : undefined;
      };
      const tint = (channel) => ({ colour: sslColour(channel?.color.value), luna: hexOf(channel?.color.value) });
      const count = { tracks: 0, buses: 0 };
      for (let page = 0; page < PAGES; page++) {
        for (let i = 0; i < this.count; i++) {
          const track = tracks[page * this.count + i];
          const fader = at(`sat${i + 1}`, page);
          const key = at(`phase${i + 1}`, page);
          if (fader) items.push({ ...fader, label: track ? nameOf(track) : '-' });
          if (key) items.push({ ...key, ...tint(track) });
          if (track && (fader || key)) count.tracks += 1;
        }
      }
      for (const n of SUM_ORDER) {
        const bus = this.sums[n].channel;
        const hr = at(`sumHr${n + 1}`);
        const trim = at(`sumTrim${n + 1}`);
        if (hr) items.push({ ...hr, label: bus ? nameOf(bus) : '-', ...tint(bus) });
        if (trim) items.push({ ...trim, label: bus ? 'TRIM' : '-', ...tint(bus) });
        // The UF1 lights a soft key in its colour, but a V-Pot's colour only shows once it is
        // flipped to the fader: so the two soft keys above the pair carry the bus's colour too.
        const softs = [at(`sumSa${n + 1}`), at(`sumSb${n + 1}`)].filter(Boolean);
        for (const soft of softs) items.push({ ...soft, ...tint(bus) });
        if (bus && (hr || trim || softs.length)) count.buses += 1;
      }
      return JSON.stringify({ uf8Labels: 1, tracks: count.tracks, buses: count.buses, items });
    }

    /** tapeReport, then the same for track delay and for the summing buses. */
    report() {
      const describe = (c) => `  ${c.id} | ${c.name.value ?? ''} | ${c.display.value ?? ''} | ${c.discrete.value ? `steps: ${(c.displayValues.value ?? []).join(', ') || c.numSteps.value}` : 'continuous'}`;
      const lines = [this.tapeReport(), ...this.outputReport(), '', 'Track delay (page 5 faders):'];
      const shown = this.strips.slice(0, this.count).filter((s) => s.track);
      lines.push(...shown.map((s, i) => `  ${this.start + i + 1} ${nameOf(s.track)}: ${s.delay[0]?.id ?? 'not found'}`));
      const sample = this.strips[SELECTED].track ?? shown[0]?.track;
      if (sample) lines.push(`Controls of ${nameOf(sample)}:`, ...sample.controls.items.map(describe));
      lines.push('', 'Summing (UF1 pages):');
      SUM_ORDER.forEach((n) => {
        const sum = this.sums[n];
        const { page, pair } = sumPlace(n);
        lines.push(`  page ${page + 1}, V-Pots ${pair * 2 + 1}-${pair * 2 + 2}: ${sum.channel ? nameOf(sum.channel) : 'no bus'}${sum.channel ? ` | headroom: ${sum.hr?.id ?? 'not found'} | trim: ${sum.trim?.id ?? 'not found'} | impedance: ${sum.imp?.id ?? 'not found'}` : ''}`);
      });
      for (const bus of this.buses) {
        const { channel, slot } = bus;
        lines.push(`Bus ${nameOf(channel)} (${channel.busType.value ?? ''}): slots ${channel.effects.items.map((e) => `${e.id}${e.isEmpty ? '' : `=${e.pluginId.value}`}`).join(', ')}`);
        if (slot && bus.plugin) lines.push(`  ${slot.id}: plugin_id=${bus.plugin} name=${slot.pluginName.value ?? ''} in=${slot.in.value}`, ...bus.params.map((c) => `  ${describe(c)}`));
        lines.push(`  controls: ${channel.controls.items.map((c) => c.id).join(', ')}`);
      }
      return lines.join('\n');
    }

    // ---- values back to the UF8 -----------------------------------------------------------

    scheduleFeedback() {
      if (!this.settings.feedback || this.feedbackTimer !== null) return;
      this.feedbackTimer = setTimeout(() => {
        this.feedbackTimer = null;
        this.enqueue(() => this.feedbackNow()).catch(() => {});
      }, FEEDBACK_MS);
    }

    /**
     * Send the UF8 the value of every mapped control that differs from what it is believed to
     * show, on the channel of the page it is on. Off unless the user turns it on: SSL does not
     * document the MIDI CC layer taking values in, so whether the UF8 follows is for the user
     * to try.
     */
    async feedbackNow() {
      if (!this.settings.feedback) return 0;
      let count = 0;
      for (const slot of SLOTS) {
        const learned = this.settings.map[slot.id];
        if (!learned || slot.kind === 'tape' || slot.kind === 'tapeOn' || slot.kind === 'out' || slot.kind === 'reset' || slot.sum !== undefined || this.gestures.has(slot.id)) continue;
        if (slot.paged && this.page >= PAGES) continue;
        const base = parseKey(learned);
        if (base.pc) continue;
        const strip = this.strips[slot.strip];
        const controls = slot.kind === 'trim' ? strip.trim : slot.kind === 'sat' ? strip.sat : strip.phase;
        if (!strip.track || !controls.length) continue;
        const channel = base.channel + (slot.paged ? this.page : 0);
        const key = keyOf(base.port, channel, base.number);
        const want = slot.kind === 'phase' ? (controls[0].on ? 127 : 0) : toCc(controls[0].normalized.value);
        if (this.assumed.get(key) === want) continue;
        const output = this.outputDevice(base.port);
        if (!output) continue;
        this.assumed.set(key, want);
        this.sent.set(key, { value: want, at: this.now() });
        this.offsets.delete(key);
        await this.midiOut.sendControllerToOutput(output, base.number, want, channel);
        count++;
      }
      return count;
    }

    // ---- for the panel and for tests ------------------------------------------------------

    /** Everything queued has run, every move is released, and feedback and the backup are sent. */
    async settle() {
      if (this.rebindTimer !== null) {
        clearTimeout(this.rebindTimer);
        this.rebindTimer = null;
        await this.rebind();
      }
      await this.queue;
      for (const id of [...this.gestures.keys()]) await this.finish(id);
      await this.idle();
      if (this.feedbackTimer !== null) {
        clearTimeout(this.feedbackTimer);
        this.feedbackTimer = null;
      }
      await this.enqueue(() => this.feedbackNow());
      if (this.backupTimer !== null) {
        clearTimeout(this.backupTimer);
        this.backupTimer = null;
        await this.enqueue(() => this.backupNow());
      }
      await this.queue;
    }

    /** Stop listening and release everything held. */
    dispose() {
      for (const stop of this.stops.splice(0)) stop();
      this.devicesOff?.();
      for (const off of this.sessionOffs.splice(0)) off();
      for (const off of this.stripOffs.splice(0)) off();
      for (const off of this.watchOffs.splice(0)) off();
      for (const id of [...this.gestures.keys()]) void this.finish(id);
      clearTimeout(this.feedbackTimer);
      clearTimeout(this.backupTimer);
      clearTimeout(this.rebindTimer);
      this.rebindTimer = null;
      this.feedbackTimer = null;
      this.backupTimer = null;
      this.listeners.clear();
    }

    stripView(index) {
      const strip = this.strips[index];
      const selected = index === SELECTED;
      const trimId = selected ? 'selTrim' : `trim${index + 1}`;
      const satId = `sat${index + 1}`;
      const delayId = `delay${index + 1}`;
      const trim = strip.trim[0];
      const sat = strip.sat[0];
      const delay = strip.delay[0];
      return {
        index,
        number: selected ? null : this.start + index + 1,
        name: strip.track ? (strip.track.name.value ?? strip.track.id) : '',
        hasTrack: Boolean(strip.track),
        hasTrim: Boolean(trim),
        trim: trim ? (trim.display.value ?? '') : '',
        position: trim ? (trim.normalized.value ?? 0) : 0,
        moving: this.gestures.has(trimId),
        waiting: this.waiting.get(trimId) ?? '',
        hasPhase: strip.phase.length > 0,
        inverted: strip.phase.length > 0 && strip.phase[0].on,
        hasSat: Boolean(sat),
        sat: sat ? (sat.display.value ?? '') : '',
        satPosition: sat ? (sat.normalized.value ?? 0) : 0,
        satMoving: !selected && this.gestures.has(satId),
        satWaiting: selected ? '' : (this.waiting.get(satId) ?? ''),
        hasDelay: Boolean(delay),
        delay: delay ? (delay.display.value ?? '') : '',
        delayPosition: delay ? Math.min(1, (delay.normalized.value ?? 0) / this.settings.delayRange) : 0,
        delayMoving: !selected && this.gestures.has(delayId),
        delayWaiting: selected ? '' : (this.waiting.get(delayId) ?? ''),
      };
    }

    sumView(index) {
      const sum = this.sums[index];
      const { slot, hr, trim, imp } = sum;
      const ids = ['sumHr', 'sumTrim', 'sumA', 'sumB'].map((kind) => `${kind}${index + 1}`);
      return {
        n: index + 1,
        ...sumPlace(index),
        hasBus: Boolean(sum.channel),
        name: sum.channel ? nameOf(sum.channel) : '',
        console: sum.plugin ? (slot.pluginName.value ?? sum.plugin) : '',
        canPower: Boolean(slot) && Boolean(sum.plugin) && slot.in.value !== undefined,
        on: Boolean(slot) && Boolean(sum.plugin) && slot.in.value !== false,
        hasHr: Boolean(hr),
        hr: hr ? (hr.display.value ?? '') : '',
        hrMoving: this.gestures.has(ids[0]),
        hrWaiting: this.waiting.get(ids[0]) ?? '',
        hasTrim: Boolean(trim),
        trim: trim ? (trim.display.value ?? '') : '',
        trimMoving: this.gestures.has(ids[1]),
        trimWaiting: this.waiting.get(ids[1]) ?? '',
        hasImp: Boolean(imp),
        imp: imp ? (imp.display.value ?? '') : '',
        assigned: this.settings.summing[index],
        learned: ids.filter((id) => this.settings.map[id]).length,
      };
    }

    tapeView() {
      const deck = this.deck;
      const { slot } = deck;
      const atr = deck.kind === 'atr';
      return {
        hasTrack: Boolean(deck.channel),
        name: deck.channel ? (deck.channel.name.value ?? deck.channel.id) : '',
        machine: slot ? (slot.pluginName.value ?? slot.pluginId.value ?? '') : '',
        keys: TAPE_KEYS.map((key) => {
          const control = this.tapeControl(key);
          const viaSlot = key.role === 'power' && this.tapeOn(slot) !== undefined;
          const viaEditor = key.role === 'open' && !control && Boolean(slot) && !slot.isEmpty;
          let value = control ? (control.display.value ?? '') : '';
          if (viaSlot) value = this.tapeOn(slot) ? 'On' : 'Off';
          if (viaEditor) value = 'Opens the editor';
          return {
            n: key.n,
            label: key.role === 'speed' && atr && control === deck.roles.head ? 'Head' : key.label,
            found: Boolean(control) || viaSlot || viaEditor,
            value,
            control: keyText(this.settings.map[`tape${key.n}`]),
          };
        }),
      };
    }

    /** Plain data for the panel. */
    view() {
      const count = this.count;
      const run = this.learning;
      const tape = this.page >= PAGES;
      const from = this.start + 1;
      const to = Math.min(this.total, this.start + count);
      let label = 'Tracks';
      if (tape) label = 'Tape keys and delay';
      else if (this.total && from > this.total) label = `No tracks on this page (${this.total} in session)`;
      else if (this.total) label = `Tracks ${from}\u2013${to} of ${this.total}`;
      return {
        devices: this.devices().map((d) => d.name.value),
        listening: this.listening.map((d) => d.name.value),
        deviceSetting: this.settings.device,
        canSend: this.listening.some((d) => this.outputDevice(portOf(d.name.value))),
        session: Boolean(this.session),
        units: this.settings.units,
        // Set to one UF8 while a second one's controls are learned: the panel offers it back.
        secondOff: this.settings.units === 1 && SLOTS.some((s) => this.settings.map[s.id] && (s.unit === 1 || (s.strip >= UNIT && s.strip < STRIPS))),
        page: { index: this.page, number: this.page + 1, tape, from, to, total: this.total, size: count, label },
        strips: Array.from({ length: count }, (_, i) => this.stripView(i)),
        selected: this.stripView(SELECTED),
        tape: this.tapeView(),
        output: this.outputView(),
        summing: {
          page: this.sumPage,
          rows: Array.from({ length: SUMS }, (_, i) => this.sumView(i)),
          order: [...SUM_ORDER],
          buses: this.buses.map((b) => nameOf(b.channel)),
          keys: [...this.settings.sumKeys],
        },
        delayRange: this.settings.delayRange,
        learning: run ? {
          id: run.ids[0],
          label: SLOT[run.ids[0]].label,
          left: run.ids.length,
          clash: run.clash ? { control: keyText(run.clash.key), owner: SLOT[run.clash.owner].label } : null,
        } : null,
        mapped: Object.fromEntries(SLOTS.map((s) => [s.id, keyText(this.settings.map[s.id])])),
        mode: this.settings.mode,
        keys: this.settings.keys,
        feedback: this.settings.feedback,
        faderSelect: this.settings.faderSelect,
        activity: this.activity,
        notice: this.notice,
        error: this.error,
      };
    }
  }

  return {
    ID, lunaStore, UNIT, STRIPS, SELECTED, PAGES, TAPE_PAGE, PAGE_COUNT, UF1_PAGES, SUMS, SUM_ORDER, SUM_ACTIONS, DELAY_RANGES, SLOTS, TAPE_KEYS, LAYER_PORTS,
    SSL_COLOURS, sslColour, portOf, keyOf, keyText, toCc, selectedTrack, selectedChannel, findRole, stepControl, takesOver, Surface,
  };
})();

globalThis.AddOnLogic = AddOnLogic;
