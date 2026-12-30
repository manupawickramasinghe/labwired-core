// Average and alternating voltage of every net at once, for the lists.
import { withUnit } from './waves.js';

const SOME_AC = 0.01; // V: less is not worth a word

/** samples: of the last period, see Waves.last(). -> [{ dc, ac: RMS without the average }], one for each channel */
export function levelsOf(samples) {
  const count = samples.length;
  return samples[0].values.map((_, i) => {
    let [sum, squares] = [0, 0];
    for (const { values } of samples) sum += values[i];
    const dc = sum / count;
    for (const { values } of samples) squares += (values[i] - dc) ** 2;
    return { dc, ac: Math.sqrt(squares / count) };
  });
}

/** 3.300 V, 230.1 V AC, or both */
export function levelText({ dc, ac }) {
  if (ac < SOME_AC) return withUnit(dc, 'V');
  if (Math.abs(dc) < ac / 20) return `${withUnit(ac, 'V')} AC`;
  return `${withUnit(dc, 'V')} + ${withUnit(ac, 'V')} AC`;
}
