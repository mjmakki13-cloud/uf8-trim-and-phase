// Preview data for the mock (`ua-builder preview`): a session with tape machines on most
// tracks, so both the strip pages and the tape page have something to show.
globalThis.LunaMockSetup = (engine) => {
  const names = ['Kick', 'Kick 2', 'Snare', 'Clap', 'Open Hat', 'Closed Hat', 'Hat 2', '808 Hi', '808 Lo', 'Bass DI', 'Keys', 'Guitar', 'Lead Vox', 'BGV', 'Pad', 'FX', 'Strings', 'Brass', 'Perc', 'Riser'];
  engine.addSession('abc', { name: 'MoPacks 07', tracks: names });
  const steps = (path, name, values, at) => {
    engine.addControl(path, 'parameter', { value: at, real: at, normalized: at / (values.length - 1), str: values[at], automatable: true, discrete: true });
    engine.setValue(path, 'name', name);
    engine.setValue(path, 'num_steps', values.length);
    engine.setValue(path, 'real_values', values.map((_, i) => i));
    engine.setValue(path, 'string_values', values);
  };
  names.forEach((id, i) => {
    const base = `/sessions/abc/tracks/${id}/controls`;
    engine.addControl(`${base}/input_trim_mono`, 'input_trim_mono', { value: 0, real: 0, normalized: 0.78, str: '0.0', automatable: true, discrete: false });
    engine.addControl(`${base}/input_trim_invert_mono`, 'input_trim_invert_mono', { value: 0, real: false, normalized: 0, str: 'false', automatable: false, discrete: true });
    const ms = { Snare: 1.2, 'Open Hat': 0.4, 'Bass DI': 3.5, 'Lead Vox': 12 }[id] ?? 0;
    engine.addControl(`${base}/latency_offset`, 'latency_offset', { value: ms / 1000, real: ms, normalized: ms / 1000, str: ms.toFixed(1), automatable: true, discrete: false });
    engine.setValue(`${base}/latency_offset`, 'name', 'Delay');
    if (id === 'FX' || id === 'Riser') return;                  // two tracks without tape
    const slot = `/sessions/abc/tracks/${id}/effects/tape`;
    const sat = [25, 40, 55, 30, 20, 20, 35, 60, 60, 45][i % 10];
    engine.setValue(slot, 'plugin_id', 'uaudio_studer_a800_console');
    engine.setValue(slot, 'plugin_name', 'Studer A800');
    engine.setValue(slot, 'external_sdk_instance_id', 1);
    engine.setValue(slot, 'bypass_control', 'bypass');
    engine.setValue(slot, 'bypass_control_active_low', false);
    engine.addControl(`${slot}/controls/bypass`, 'parameter', { discrete: true, value: 0, real: false, str: 'in', automatable: true });
    engine.addControl(`${slot}/controls/sat_amt`, 'parameter', { discrete: false, value: sat / 100, real: sat / 100, normalized: sat / 100, str: String(sat), automatable: true });
    engine.setValue(`${slot}/controls/sat_amt`, 'name', 'Saturation');
    engine.setValue(`/sessions/abc/tracks/${id}`, 'tape_machine_uid', 'machine-b');
  });
  const machine = '/sessions/abc/tape_machines/1';
  engine.addNode('/sessions/abc/tape_machines', {});
  engine.addNode(machine, { properties: { uid: 'machine-b', name: 'B' } });
  engine.addNode(`${machine}/controls`, {});
  steps(`${machine}/controls/p3`, 'Tape Type', ['250', '456', '900', 'GP9'], 1);
  steps(`${machine}/controls/p4`, 'IPS', ['OFF', '7.5', '15', '30'], 2);
  steps(`${machine}/controls/p5`, 'Cal', ['+3', '+6', '+7.5', '+9'], 1);
  engine.setValue('/sessions/abc/tracks/Snare/controls/input_trim_invert_mono', 'real_value', true);
  engine.setValue('/sessions/abc/tracks/Snare/controls/input_trim_invert_mono', 'value', 1);
  engine.setValue('/sessions/abc/tracks/Bass DI/controls/input_trim_mono', 'normalized_value', 0.6);
  engine.setValue('/sessions/abc/tracks/Bass DI/controls/input_trim_mono', 'string_value', '-10.0');
  // Summing consoles in the bus input slot of the main output and two buses.
  const summing = (bus, neve, hr, trim) => {
    const slot = `/sessions/abc/buses/${bus}/effects/bus_input`;
    engine.addNode(slot, { properties: {
      uid: `${bus}_bus_input`, insert_type: 'bus_input', plugin_id: neve ? 'uaudio_neve_summing' : 'uaudio_api_summing', plugin_name: neve ? 'Neve Summing' : 'API Summing',
      external_sdk_instance_id: 1, bypass_control: 'bypass', bypass_control_active_low: false, enabled: true, plugin_power: true,
    } });
    engine.addNode(`${slot}/controls`);
    engine.addControl(`${slot}/controls/bypass`, 'parameter', { discrete: true, value: 0, real: false, str: 'in', automatable: true });
    engine.addControl(`${slot}/controls/p1`, 'parameter', { discrete: false, value: 0.5, real: 0.5, normalized: 0.5, str: hr, automatable: true });
    engine.setValue(`${slot}/controls/p1`, 'name', 'Headroom');
    engine.addControl(`${slot}/controls/p2`, 'parameter', { discrete: false, value: 0.5, real: 0.5, normalized: 0.5, str: trim, automatable: true });
    engine.setValue(`${slot}/controls/p2`, 'name', 'Trim');
    if (neve) steps(`${slot}/controls/p3`, 'Impedance', ['Hi', 'Lo'], 0);
  };
  engine.addBus('abc', 'Drums', { name: 'Drum Bus', busType: 'aux' });
  engine.addBus('abc', 'Music', { name: 'Music Bus', busType: 'aux' });
  summing('master_abc', true, '16 dB', '0.0 dB');
  summing('Drums', false, '20 dB', '-1.5 dB');
  summing('Music', true, '12 dB', '+2.0 dB');
  engine.addBus('abc', 'VoxBus', { name: 'Vocal Bus', busType: 'aux' });
  summing('VoxBus', true, '16 dB', '0.0 dB');
  for (const n of [1, 2, 5, 6, 7, 8]) engine.addMidiDevice(`SSL V-MIDI Port ${n} Source`, { uid: `p${n}` });
  engine.setValue('/sessions/abc/contexts/main', 'last_selected_track', 'Lead Vox');
  engine.setValue('/sessions/abc/contexts/main', 'selection_tracks', ['Lead Vox']);
  globalThis.mockEngine = engine;
};
