// The tests of the tool "check": pass, fail, or not checked if the simulator cannot tell.
import { degreesText, powerText } from '../src/heat.js';
import { withUnit } from '../src/waves.js';
import { boardUnder } from './results.js';

/** The test cannot be judged. Different from a fail: nothing was found to be wrong */
class NotChecked extends Error {}
const limit = (t, name) => { if (!Number.isFinite(t[name])) throw new NotChecked(`the test says no "${name}"`); return t[name]; };
const between = (t, value, unit) => {
  if (t.min === undefined && t.max === undefined) throw new NotChecked('the test says no "min" and no "max"');
  return { ok: value >= (t.min ?? -Infinity) && value <= (t.max ?? Infinity), found: withUnit(value, unit) };
};
/** A part without a model is missing in the simulation, so its net may behave differently on the real board. Nor does a part without supply say anything */
function complete(session, t, names) {
  for (const name of names) {
    const dead = session.project.unpowered?.find((u) => u.reach.has(session.nodeOf(name).toLowerCase()));
    if (dead) throw new NotChecked(`${dead.ref} decides the voltage there, and it has no supply on ${dead.net}`);
  }
  const missing = names.flatMap((name) => session.missingAt(session.nodeOf(name))).filter((ref) => !(t.ignore ?? []).includes(ref));
  if (missing.length) throw new NotChecked(`the current of ${[...new Set(missing)].join(', ')} on this net is not simulated`);
}
const when = ({ value, at_ms: ms, coil, brief }, unit) => `${withUnit(value, unit)} at ${ms.toFixed(2)} ms${coil && brief && unit === 'V' ? `, for one or two steps, at the coil ${coil}. A coil makes such peaks when its current is switched off` : ''}`;
/** Modes min and max: the furthest value since the start or since "since", so a peak counts however long ago it was */
function furthest(session, t, unit) {
  if (t.min === undefined && t.max === undefined) throw new NotChecked('the test says no "min" and no "max"');
  const seen = session.extreme(t);
  const [sign, limit, other] = t.mode === 'max' ? [1, t.max, t.min] : [-1, t.min, t.max];
  const beyond = (value) => limit !== undefined && value !== null && (value - limit) * sign > 0;
  const found = when(seen, unit);
  const at = { at_ms: seen.at_ms };
  if (beyond(seen.value)) {
    if (seen.early) throw new NotChecked(`it was ${found}, which may be before "since". Use a time at which a run ended`);
    if (!seen.coil && !beyond(seen.held)) throw new NotChecked(`it was ${found} for one or two steps of the calculation only. That may be a rounding or real, and no coil is there that would explain it. Look at it with waveform`);
    return { ok: false, found, ...at, final: true };
  }
  if (!seen.whole) throw new NotChecked(`it is only known since ${seen.since_ms.toFixed(1)} ms (${found}). ${t.black === undefined ? 'Some steps before are missing' : 'Between two nodes only the last moments are kept: say "since", or test each node against ground'}`);
  // a peak that has to be reached counts if it lasted
  const reached = seen.coil ? seen.value : seen.held ?? seen.value;
  return { ok: other === undefined || (reached - other) * sign >= 0, found, ...at };
}
/** An average says nothing about the short peak of a coil that is switched off */
function jumps(session, t) {
  for (const mode of ['max', 'min']) {
    if (t[mode] === undefined) continue;
    const seen = session.extreme?.({ ...t, mode });
    const beyond = (value) => value !== null && (value - t[mode]) * (mode === 'max' ? 1 : -1) > 0;
    if (seen?.coil && beyond(seen.value) && !beyond(seen.held)) return seen;
  }
  return null;
}
function heatOf(session, t) {
  if (session.project.unpowered?.some((u) => u.ref === t.ref)) throw new NotChecked(`${t.ref} has no supply, so its power means nothing`);
  const part = session.heat(t.air).find((p) => p.ref === t.ref);
  if (!part?.watts) throw new NotChecked(`the power of ${t.ref} is not known${session.ms ? '' : ', because the chip has not run yet'}`);
  return part;
}
const nothing = (session) => {
  const last = session.serial().text.trimEnd().split('\n').at(-1);
  return `the text did not come. ${last ? `The last line was ${JSON.stringify(last.slice(0, 100))}` : 'The program printed nothing'}`;
};
export const TESTS = {
  serial_contains: (session, t) => ({ ok: session.serial().text.includes(t.text), found: nothing(session) }),
  serial_matches: (session, t) => {
    const hit = new RegExp(t.text, 'm').exec(session.serial().text);
    return { ok: Boolean(hit), found: hit ? hit[0].slice(0, 200) : nothing(session) };
  },
  volts: (session, t) => {
    complete(session, t, [t.red, t.black].filter((name) => name !== undefined));
    if (['min', 'max'].includes(t.mode)) return furthest(session, t, 'V');
    const seen = between(t, session.measure(t), 'V');
    const peak = (t.mode ?? 'dc') === 'dc' ? jumps(session, t) : null;
    return peak ? { ok: false, found: `${seen.found} on average, but ${when(peak, 'V')}`, at_ms: peak.at_ms } : seen;
  },
  amps: (session, t) => {
    const amps = session.measure(t);
    complete(session, t, session.endsOf(t.wire));
    return ['min', 'max'].includes(t.mode) ? furthest(session, t, 'A') : between(t, amps, 'A');
  },
  level: (session, t) => {
    const pin = session.pins.find((p) => p.pin.toLowerCase() === String(t.pin).toLowerCase());
    if (!pin) throw new NotChecked(`${t.pin} is not connected, and the program did not move it`);
    return { ok: pin.level === t.is, found: pin.level };
  },
  watts_below: (session, t) => {
    const { watts } = heatOf(session, t);
    return { ok: watts[1] < limit(t, 'max'), found: powerText(watts) };
  },
  degrees_below: (session, t) => {
    const { parts, missing } = boardUnder(session, { air: t.air });
    const under = parts.get(t.ref);
    const hot = under && `the board under it gets ${under.highest.toFixed(0)} °C, by estimate${missing.length ? ` without the heat of ${missing.join(', ')}` : ''}`;
    // the part is at least as warm as its board, so this is enough for a fail, but not for a pass
    if (under && under.highest >= limit(t, 'max')) return { ok: false, found: hot };
    const part = heatOf(session, t);
    if (!part.celsius) throw new NotChecked(`only the power of ${t.ref} is known, not its temperature${under ? `: ${hot}, and how much warmer the part is than its board is not known` : ''}`);
    const ok = part.celsius[1] < limit(t, 'max');
    if (ok && part.atLeast) throw new NotChecked(`${t.ref} gets ${degreesText(part, part.celsius)}, so it may be hotter`);
    return { ok, found: `${degreesText(part, part.celsius)}${under ? ` alone, and ${hot}` : ''}` };
  },
};
const PART_MS = 10;

/**
 * Looks at once, and again until the test passes or its time is over. until: when it has to answer, on the clock of this computer
 * -> { result: 'pass' | 'fail' | 'not checked', found or why }
 */
export async function judge(session, t, until = Infinity) {
  const look = () => {
    try {
      const { ok, found, at_ms: at, final } = TESTS[t.type](session, t);
      return { result: ok ? 'pass' : 'fail', found: ok && t.type === 'serial_contains' ? t.text : found, ...(at === undefined ? {} : { at_ms: at }), ...(final ? { final } : {}) };
    } catch (error) {
      // a mistake in this program is not an answer about the board
      if (error.constructor !== Error && !(error instanceof NotChecked) && !(error instanceof SyntaxError)) throw error;
      return { result: 'not checked', why: error.message };
    }
  };
  // "never above" holds only at the end of its time, and every other test as soon as it is met
  const never = ['min', 'max'].includes(t.mode) && t[t.mode] !== undefined;
  let seen = look();
  for (let left = t.within_ms ?? 0; left > 0 && !seen.final && (never || seen.result !== 'pass'); left -= PART_MS) {
    // the chip had less time than the test gives it, so this is no fail
    if (performance.now() > until) return { result: 'not checked', why: `it takes this computer too long: ${Math.round(left)} of ${t.within_ms} ms were not run. Call check again with this test, the chip goes on from here` };
    const ran = await session.run(Math.min(PART_MS, left));
    seen = look();
    if (!ran) break;
  }
  delete seen.final;
  return seen;
}

/** The whole passes only if every test did. A fail counts more than what was not checked */
export const verdict = (results) => ['fail', 'not checked', 'pass'].find((r) => results.some(({ result }) => result === r)) ?? 'not checked';

/** What the result calls a test */
export const nameOf = (t) => t.name ?? [t.type, t.ref ?? t.pin ?? t.wire ?? t.red ?? JSON.stringify(t.text ?? ''), t.black && `to ${t.black}`].filter(Boolean).join(' ');
