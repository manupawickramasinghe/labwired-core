// What the board shows: one result at a time, whatever draws it.
export const RESULTS = [
  { name: 'none', title: 'None', icon: 'none', hint: 'The board as it looks' },
  { name: 'temperature', title: 'Temperature of the parts', icon: 'temperature', hint: 'Each part in the colour of the temperature at which it settles' },
  { name: 'parts-heat', title: 'Heat of the parts', icon: 'parts-heat', hint: 'Each part in the colour of the power that it turns into heat' },
  { name: 'heat-flow', title: 'Temperature and heat flow', icon: 'heat-flow', hint: 'The temperature of the board, with arrows that show where the heat goes' },
  { name: 'current-density', title: 'Current density', icon: 'current-density', hint: 'How much current each piece of copper carries for its size' },
  { name: 'current-flow', title: 'Current flow', icon: 'current-flow', hint: 'Which way the current goes in the copper' },
  { name: 'voltage-drop', title: 'Voltage drop', icon: 'voltage-drop', hint: 'How much voltage is lost on the way through the copper' },
];
const COPPER = { 'current-density': 'density', 'current-flow': 'flow', 'voltage-drop': 'lost' };
const PARTS = { temperature: 'degrees', 'parts-heat': 'watts' };

/** true, or why this project cannot show a result */
export function canShow(name, { circuit, copper, ownBoard }) {
  if (name === 'none') return true;
  if (!circuit) return 'This project has no circuit, so there is nothing to work out.';
  if (name in PARTS) return circuit.heat?.length ? true : 'No part of this project has a known power.';
  return copper && ownBoard ? true : 'Only for a KiCad board: this 3D model has no copper data.';
}

export class Results {
  #program = {};
  current = 'none';

  /** copper: CopperPanel, board: BoardHeatPanel, parts('degrees', 'watts' or null): colours the parts, changed(result): after each choice */
  constructor({ copper, board, parts, changed }) {
    Object.assign(this, { copper, board, parts, changed });
  }

  /** Another project: shows the board as it looks */
  open(program) {
    this.#program = program;
    this.choose('none');
  }

  whyNot(name) {
    return canShow(name, this.#program);
  }

  choose(name) {
    const result = RESULTS.find((r) => r.name === name);
    if (!result) throw new Error(`There is no result "${name}". There are ${RESULTS.map((r) => r.name).join(', ')}.`);
    const why = this.whyNot(name);
    if (why !== true) throw new Error(why);
    const { view } = this.copper.where;
    this.current = name;
    if (this.board.on) this.board.turn(false);
    if (view.checked && !(name in COPPER)) {
      view.checked = false;
      this.copper.show('density');
    }
    this.parts(PARTS[name] ?? null);
    if (name in COPPER) {
      view.checked = true;
      this.copper.show(COPPER[name]);
    }
    if (name === 'heat-flow') this.board.turn(true);
    this.changed(result);
  }
}
