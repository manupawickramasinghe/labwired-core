// The table of all commands: names, keys and what they do. The page, the keyboard, the search and agents use nothing else.
import { CHOICES } from './result-kinds.js';

const SPEEDS = { slow: 'Slow motion', full: 'Full speed' };
const THEMES = { dark: 'Dark', light: 'Light', auto: 'Same as the device' };
const LEVELS = { off: null, low: 0, high: 1 };
const onOff = 'optional: true or false; without it, it changes';

/**
 * app: { bench(): from main.js or undefined while no project is open, files: { open, folder, focusImport, newCircuit, edit, canEdit(), start },
 *        docks, search(), dialog(id), theme(), setTheme(name) }
 */
export function actions(app) {
  const bench = () => app.bench();
  /** Only while a project is open, and if more() is true; more() may say why not */
  const open = (more = () => true) => () => (bench() ? more(bench()) : 'Open a project first.');
  const circuit = open((b) => (b.program.circuit ? true : 'This project has no circuit to measure.'));
  const running = open((b) => (b.state === 'running' ? true : 'Run the program first.'));
  const waveOf = (net) => {
    if (net === undefined) return {};
    const found = bench().select('net', net);
    if (!found.wave) throw new Error(`${net} has no voltage to measure${found.wave === null ? ': it is the ground' : ''}.`);
    return { red: found.wave };
  };
  const view = (name, title, keys, icon, hint) => ({ id: `view.${name}`, title, group: 'View', keys, icon, hint, enabled: open(), run: () => bench().look(name) });
  const dock = (name, title, keys, id = name) => ({
    id: `view.${name}`, title, group: 'View', keys, icon: name, hint: 'Show or hide it', args: { on: onOff }, enabled: open(), checked: () => Boolean(bench()) && app.docks.isOpen(id), run: ({ on }) => app.docks.toggle(id, on),
  });
  const panel = (name, title, icon) => ({ id: `view.${name}`, title, group: 'View', icon, enabled: open(), run: () => app.docks.show(name) });

  return [
    { id: 'file.open', title: 'Open file…', group: 'File', keys: 'Mod+O', icon: 'open', hint: 'A KiCad board, a circuit, a program or a .zip', run: app.files.open },
    { id: 'file.open-folder', title: 'Open folder…', group: 'File', icon: 'file', hint: 'A whole project from this device', run: app.files.folder },
    { id: 'file.import', title: 'Import from GitHub…', group: 'File', icon: 'import', hint: 'A board and its program from public repositories', run: app.files.focusImport },
    { id: 'file.new-circuit', title: 'New circuit…', group: 'File', icon: 'add', hint: 'Write a SPICE circuit around the chip', run: app.files.newCircuit },
    { id: 'file.edit-circuit', title: 'Edit circuit…', group: 'File', icon: 'edit', hint: 'Change the circuit as text', enabled: open(() => app.files.canEdit() || 'Only a circuit of your own can be edited.'), run: app.files.edit },
    { id: 'file.start-page', title: 'Start page', group: 'File', icon: 'start-page', hint: 'Recent projects, examples and boards', run: app.files.start },

    {
      id: 'sim.run', group: 'Simulation', keys: ' ', hint: 'Start the program, pause it, or let it go on',
      get title() { return { loading: 'Loading…', running: 'Pause', paused: 'Continue' }[bench()?.state] ?? 'Run'; },
      get icon() { return bench()?.state === 'running' ? 'pause' : 'run'; },
      enabled: open((b) => (b.state === 'loading' ? 'The program is loading.' : b.program.parts ? true : 'This chip cannot run programs here yet.')),
      run: () => bench().toggleRun(),
    },
    { id: 'sim.restart', title: 'Restart', group: 'Simulation', icon: 'restart', hint: 'Start the program from its beginning', enabled: open((b) => ['running', 'paused'].includes(b.state) || 'Run the program first.'), run: () => bench().restart() },
    { id: 'sim.speed', title: 'Change the speed', group: 'Simulation', icon: 'speed', hint: 'Slow motion or full speed', args: { speed: 'optional: "slow" or "full"; without it, the other one' }, enabled: open((b) => Boolean(b.program.parts) || 'This chip cannot run programs here yet.'), run: ({ speed = bench().speed === 'slow' ? 'full' : 'slow' }) => bench().setSpeed(speed) },

    ...CHOICES.map(({ name, title, hint }, i) => ({
      id: `result.${name}`, title: name === 'none' ? 'Show no result' : title, group: 'Results', keys: String(i), icon: name, hint, enabled: open((b) => b.results.available(name)), checked: () => (bench()?.results.name ?? 'none') === name, run: () => bench().results.show(name),
    })),

    { id: 'measure.probe', title: 'Probe', group: 'Measure', keys: 'P', icon: 'probe', hint: 'Click on the copper to measure there', args: { on: onOff, pad: 'optional: where the red lead goes, such as R1.1', black: 'optional: where the black lead goes; without it, the ground' }, enabled: circuit, checked: () => Boolean(bench()?.probe.on), run: async ({ on, pad, black }) => {
      if (pad === undefined && black === undefined) return bench().turnProbe(on);
      if (pad !== undefined) await bench().probePad(pad);
      if (black !== undefined) await bench().probePad(black, true);
      return { on: true };
    } },
    { id: 'measure.voltmeter', title: 'Add a voltmeter', group: 'Measure', icon: 'voltmeter', args: { net: 'optional: name of a net' }, enabled: circuit, run: ({ net }) => bench().addVoltmeter({ ...waveOf(net), ...(net === undefined ? {} : { mode: 'dc' }) }) },
    { id: 'measure.ammeter', title: 'Add an ammeter', group: 'Measure', icon: 'ammeter', enabled: circuit, run: () => bench().addAmmeter() },
    { id: 'measure.scope-channel', title: 'Add an oscilloscope channel', group: 'Measure', icon: 'scope', args: { net: 'optional: name of a net' }, enabled: open((b) => (!b.program.circuit ? 'This project has no circuit to measure.' : b.instruments.scope.traces.length < 4 || 'The oscilloscope has four channels.')), run: ({ net }) => bench().addTrace(waveOf(net)) },
    { id: 'measure.ac-sweep', title: 'AC / Sensitivity', group: 'Measure', icon: 'noise', hint: 'Bode plot and passive part sensitivity for the open circuit', enabled: circuit, run: () => bench().showAcSensitivity() },
    { id: 'measure.clear', title: 'Remove the leads of the probe', group: 'Measure', icon: 'clear', enabled: open((b) => b.probe.on || 'The probe is off.'), run: () => bench().clearProbe() },

    view('fit', 'Fit to view', 'F', 'fit', 'See the whole board, from the same side'),
    view('top', 'Top view', 'T', 'view-top'),
    view('bottom', 'Bottom view', 'B', 'view-bottom'),
    view('three-quarter', 'Three-quarter view', 'Q', 'view-three-quarter'),
    { id: 'view.turn-over', title: 'Turn over', group: 'View', keys: 'O', icon: 'turn-over', hint: 'See the other side', enabled: open(), run: () => bench().turnOver() },
    { id: 'view.pin-names', title: 'Pin names', group: 'View', keys: 'N', icon: 'pin-names', hint: 'Names next to the header pins', args: { on: onOff }, enabled: open((b) => b.pinNames.any || 'This board has no header.'), checked: () => Boolean(bench()?.pinNames.on), run: ({ on = !bench().pinNames.on }) => bench().pinNames.turn(on) },
    dock('explorer', 'Explorer', 'E'),
    dock('inspector', 'Inspector', 'I'),
    {
      ...dock('console', 'Console', 'C', 'bottom'), hint: 'Bring it to the front, or fold the dock away',
      run: ({ on = !app.docks.isShown('console') }) => (on ? app.docks.show('console') : app.docks.toggle('bottom', false)),
    },
    panel('selection', 'Show the selection', 'part'),
    panel('instruments', 'Show the instruments', 'voltmeter'),
    panel('controls', 'Show the controls', 'button'),
    panel('scope', 'Show the oscilloscope', 'scope'),
    panel('tables', 'Show the tables', 'more'),
    panel('messages', 'Show the messages', 'info'),
    { id: 'view.theme', title: 'Dark or light', group: 'View', icon: 'theme', args: { theme: 'optional: "dark", "light" or "auto", as the device has it; without it, the other one' }, run: ({ theme = app.theme() === 'light' ? 'dark' : 'light' }) => {
      if (!(theme in THEMES)) throw new Error(`The look is ${Object.keys(THEMES).join(', ')}.`);
      app.setTheme(theme);
    } },

    ...['part', 'net', 'pin'].map((kind) => ({ id: `select.${kind}`, title: `Select a ${kind}`, group: 'Select', icon: kind, args: { [kind]: { part: 'its reference, such as R1', net: 'its name, such as GND', pin: 'its name, such as GPIO8 or PA5' }[kind] }, enabled: open(), run: (args) => bench().select(kind, args[kind]) })),
    { id: 'select.nothing', title: 'Select nothing', group: 'Select', keys: 'Escape', icon: 'none', hint: 'Also puts the probe away', enabled: open(), run: () => (bench().probe.on ? bench().turnProbe(false) : bench().selection.nothing()) },

    { id: 'control.pin', title: 'Set a pin by hand', group: 'Control', icon: 'pin', args: { pin: 'its name, such as GPIO8 or PA5', level: '"off", "low" or "high"' }, enabled: open((b) => ['idle', 'error'].includes(b.state) || 'The program drives the pins now.'), run: ({ pin, level }) => {
      if (!(level in LEVELS)) throw new Error('The level is "off", "low" or "high".');
      const found = bench().contents.pins.find((p) => p.id === pin || p.header === pin);
      if (!found) throw new Error(`There is no pin "${pin}".`);
      bench().setPin(found.gpio, LEVELS[level]);
    } },
    { id: 'control.press', title: 'Press a button of the circuit', group: 'Control', icon: 'button', args: { name: 'what is written on the button in Controls' }, enabled: running, run: ({ name }) => bench().controls.pressCalled(name) },
    { id: 'control.measure', title: 'Set what a sensor measures', group: 'Control', icon: 'sensor', args: { part: 'reference of the sensor', quantity: 'such as temperature', value: 'a number, in the unit that Controls shows' }, enabled: open(), run: ({ part, quantity, value }) => bench().controls.measure(part, quantity, value) },
    { id: 'control.supply', title: 'Set the supply', group: 'Control', icon: 'supply', args: { volts: 'from 0 to 3.6' }, enabled: open((b) => Boolean(b.controls.supply?.signal) || 'The supply of this circuit cannot be changed.'), run: ({ volts }) => bench().controls.setVolts(Number(volts)) },
    { id: 'control.dip', title: 'Dip the supply to 2.2 V for 5 ms', group: 'Control', icon: 'supply', enabled: open((b) => (!b.controls.supply?.signal ? 'The supply of this circuit cannot be changed.' : b.state === 'running' || 'Run the program first.')), run: () => bench().controls.dip() },

    { id: 'app.search', title: 'Search', group: 'Help', keys: 'Mod+K', icon: 'search', hint: 'Commands, parts, nets and pins', run: app.search },
    { id: 'app.settings', title: 'Settings', group: 'Help', icon: 'settings', hint: 'Appearance and 3D detail', run: () => app.dialog('settings') },
    { id: 'app.keys', title: 'Keys and mouse', group: 'Help', keys: '?', icon: 'keys', run: () => app.dialog('keys') },
    { id: 'app.help', title: 'About LabWired', group: 'Help', icon: 'help', run: () => app.dialog('help') },
  ];
}

/** What is in the menus at the top. bench: as above. theme(): the look now */
export function menus({ bench, theme }) {
  const ids = (...names) => names.map((id) => (id === '-' ? id : { id }));
  return {
    File: () => ids('file.open', 'file.open-folder', 'file.import', '-', 'file.new-circuit', 'file.edit-circuit', '-', 'file.start-page'),
    View: () => [
      ...ids('view.fit', 'view.three-quarter', 'view.top', 'view.bottom', 'view.turn-over', '-', 'view.pin-names', '-', 'view.explorer', 'view.inspector', 'view.console', '-'),
      ...Object.entries(THEMES).map(([name, title]) => ({ id: 'view.theme', args: { theme: name }, title: name === 'auto' ? 'Look as on the device' : `${title} look`, radio: true, checked: () => theme() === name })),
      ...ids('-', 'app.settings'),
    ],
    Simulation: () => [
      ...ids('sim.run', 'sim.restart', '-'),
      ...Object.entries(SPEEDS).map(([name, title]) => ({ id: 'sim.speed', args: { speed: name }, title, radio: true, checked: () => bench()?.speed === name })),
      ...ids('-', 'measure.probe', 'measure.voltmeter', 'measure.ammeter', 'measure.scope-channel'),
    ],
    Results: resultItems,
    Help: () => [
      ...ids('app.search', 'app.keys'),
      { href: 'https://github.com/manupawickramasinghe/labwired-core/blob/main/viewer/README.md', title: 'How to use it' },
      { href: 'https://github.com/manupawickramasinghe/labwired-core', title: 'Source code' },
      ...ids('-', 'app.help'),
    ],
  };
}
export const resultItems = () => CHOICES.map(({ name, title }) => ({ id: `result.${name}`, title, radio: true }));
