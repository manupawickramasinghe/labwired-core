// Touchstone files (.s1p, .s2p), version 1: what every network analyser and radio program reads and writes.
const UNITS = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 };
const ORDER = { 1: ['s11'], 2: ['s11', 's21', 's12', 's22'] }; // the format puts s21 before s12

/** points: [{ hz, s11, s21, s12, s22 }], or with s11 only. ohms: what the ends have -> text of the file */
export function writeTouchstone(points, ohms = 50, notes = []) {
  const names = ORDER[points[0]?.s21 ? 2 : 1];
  const said = (v) => Number(v.toPrecision(12)).toString();
  return `${[...notes.flatMap((n) => n.split('\n')).map((n) => `! ${n}`), `# HZ S RI R ${ohms}`, ...points.map((p) => [p.hz, ...names.flatMap((n) => p[n])].map(said).join(' '))].join('\n')}\n`;
}

/** -> { ohms, points }. ports: 1 or 2, as in the ending of the file */
export function readTouchstone(text, ports) {
  const names = ORDER[ports];
  if (!names) throw new Error('Only .s1p and .s2p files can be read.');
  let [unit, form, ohms, set] = [1e9, 'MA', 50, false];
  const values = [];
  for (const [i, whole] of text.split(/\r?\n/).entries()) {
    const said = whole.replace(/!.*$/, '').trim();
    if (!said) continue;
    if (said.startsWith('[')) throw new Error(`Line ${i + 1}: this is version 2 of the format, which cannot be read here.`);
    if (said.startsWith('#')) {
      if (set) continue; // only the first counts
      set = true;
      const words = said.slice(1).trim().toUpperCase().split(/\s+/);
      for (let k = 0; k < words.length; k++) {
        if (UNITS[words[k]]) unit = UNITS[words[k]];
        else if (['MA', 'DB', 'RI'].includes(words[k])) form = words[k];
        else if (words[k] === 'R') ohms = Number(words[++k]);
        else if (words[k] && words[k] !== 'S') throw new Error(`Line ${i + 1}: only S-parameters can be read, not ${words[k]}.`);
      }
      continue;
    }
    const numbers = said.split(/\s+/).map(Number);
    if (numbers.some(Number.isNaN)) throw new Error(`Line ${i + 1} has something that is no number.`);
    values.push(...numbers);
  }
  const width = 1 + 2 * names.length;
  const turn = (a, b) => { if (form === 'RI') return [a, b]; const size = form === 'DB' ? 10 ** (a / 20) : a; const angle = (b * Math.PI) / 180; return [size * Math.cos(angle), size * Math.sin(angle)]; };
  const points = [];
  for (let i = 0; i < values.length; i += width) {
    const hz = values[i] * unit;
    if (points.length && hz <= points.at(-1).hz) return { ohms, points }; // the noise of an amplifier follows, starting at a lower frequency
    if (i + width > values.length) throw new Error('The numbers in this file do not fit its number of ports.');
    points.push({ hz, ...Object.fromEntries(names.map((name, k) => [name, turn(values[i + 1 + 2 * k], values[i + 2 + 2 * k])])) });
  }
  if (!points.length) throw new Error('There are no points in this file.');
  return { ohms, points };
}
