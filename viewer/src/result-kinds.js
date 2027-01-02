// The results that can be shown on the board: their names, units and what they rest on. Without any drawing, for the start page too.
// The names are those of the commands, of the page's state and of the MCP server, see fork/DESIGN.md.
const WARMER = 10; // °C: the smallest range of a temperature. A board 1 °C warmer than the air must not look red-hot
const DROPS = 'Where alternating current flows, this is the moment when it is strongest, the same for all nets.';
const TWO = 'The two temperatures can differ by tens of degrees: the board\'s adds up the heat of all parts and of the copper, and a part\'s own figure knows only its own heat.';
const MAP = `The board after a long time, as one layer of cells: heat spreads through its copper and glass fibre and leaves to the air from both sides. The power of each part goes into the board under it. Tall parts such as a relay give heat to the air by their own surface too, by the usual height of their kind. Without a case or a heat sink. ${TWO}`;

export const RESULTS = {
  temperature: {
    title: 'Temperature of the board', unit: '°C', scale: 'warm', least: WARMER, hint: 'Colours the board by how warm each place gets', about: MAP,
  },
  'heat-flow': {
    title: 'Heat flow', unit: '°C', scale: 'warm', least: WARMER, hint: 'The temperature of the board, with arrows that show where the heat goes',
    about: `Arrows: which way the heat goes, larger where it is more. ${MAP}`,
  },
  'parts-temperature': {
    title: 'Temperature of the parts', unit: '°C', scale: 'warm', least: WARMER, hint: 'Colours each part by the temperature at which it settles',
    about: `Each part: its simulated power times the degrees per watt from its datasheet, after a long time at this power. The parts do not warm each other here. Grey: not worked out, because no datasheet figure or no simulated power is known. Nobody has measured this board, and in a closed box the air is warmer than the room. ${TWO}`,
  },
  'parts-heat': {
    title: 'Heat of the parts', unit: 'W', scale: 'amount', hint: 'Colours each part by the power that it turns into heat',
    about: 'The power that each part turns into heat, averaged, from its simulated voltage and current. Grey: not worked out.',
  },
  'current-density': {
    title: 'Current density', unit: 'A/mm²', scale: 'amount', hint: 'Colours the copper by how much current its cross-section carries',
    about: 'The current through each mm² of the copper\'s cross-section, RMS over the last period, for steady current in copper at 20 °C. The highest value is the average over a whole track or a straight cut across an area. Next to a pad, which counts as a perfect conductor, single places show more than there is. Grey copper carries next to none, or a current that the simulator does not show. The inner layers cannot be seen here.',
  },
  'current-flow': {
    title: 'Current flow', unit: 'A/mm²', scale: 'amount', hint: 'The current density, with arrows along the copper, from plus to minus',
    about: `Colours: the current density, RMS over the last period. Arrows go from plus to minus, larger and faster where the current is denser. ${DROPS}`,
  },
  'voltage-drop': {
    title: 'Voltage drop', unit: 'V', scale: 'amount', hint: 'Colours the copper by the voltage that is lost on the way',
    about: `The voltage lost in the copper since the highest place of the same net, at 20 °C. ${DROPS} Solder is left out.`,
  },
  impedance: {
    title: 'Track impedance', unit: 'Ω', scale: 'amount', hint: 'Colours tracks by estimated Z0 around 50 Ω single-ended / 90 Ω differential',
    about: 'Estimated characteristic impedance Z0 of each track segment from the stack-up and cross-section field solver. Green is within tolerance of target (50 Ω single-ended, 90 Ω differential), blue is low, orange-red is high, grey has no nearby reference plane. If the board file has no stack-up, a typical one is assumed and noted.',
  },
};

/** For lists and menus: [{ name, title, hint }], 'none' first */
export const CHOICES = [{ name: 'none', title: 'None', hint: 'The board as it looks' }, ...Object.entries(RESULTS).map(([name, { title, hint }]) => ({ name, title, hint }))];
