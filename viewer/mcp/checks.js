// The tests of the tool "check": pass, fail, or not checked if the simulator cannot tell.
import { degreesText, powerText } from '../src/heat.js';
import { withUnit } from '../src/waves.js';

/** The test cannot be judged. Different from a fail: nothing was found to be wrong */
class NotChecked extends Error {}
const limit = (t, name) => { if (!Number.isFinite(t[name])) throw new NotChecked(`the test says no "${name}"`); return t[name]; };
const between = (t, value, unit) => {
  if (t.min === undefined && t.max === undefined) throw new NotChecked('the test says no "min" and no "max"');
  return { ok: value >= (t.min ?? -Infinity) && value <= (t.max ?? Infinity), found: withUnit(value, unit) };
};
/** A part without a model is missing in the simulation, so its net may behave differently on the real board */
function complete(session, t, names) {
  const missing = names.flatMap((name) => session.missingAt(session.nodeOf(name))).filter((ref) => !(t.ignore ?? []).includes(ref));
  if (missing.length) throw new NotChecked(`the current of ${[...new Set(missing)].join(', ')} on this net is not simulated`);
}
function heatOf(session, t) {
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
    return between(t, session.measure({ red: t.red, black: t.black, mode: t.mode }), 'V');
  },
  amps: (session, t) => {
    const amps = session.measure({ wire: t.wire, mode: t.mode });
    complete(session, t, session.endsOf(t.wire));
    return between(t, amps, 'A');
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
    const part = heatOf(session, t);
    if (!part.celsius) throw new NotChecked(`only the power of ${t.ref} is known, not its temperature`);
    const ok = part.celsius[1] < limit(t, 'max');
    if (ok && part.atLeast) throw new NotChecked(`${t.ref} gets ${degreesText(part, part.celsius)}, so it may be hotter`);
    return { ok, found: degreesText(part, part.celsius) };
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
      const { ok, found } = TESTS[t.type](session, t);
      return { result: ok ? 'pass' : 'fail', found: ok && t.type === 'serial_contains' ? t.text : found };
    } catch (error) {
      // a mistake in this program is not an answer about the board
      if (error.constructor !== Error && !(error instanceof NotChecked) && !(error instanceof SyntaxError)) throw error;
      return { result: 'not checked', why: error.message };
    }
  };
  let seen = look();
  for (let left = t.within_ms ?? 0; left > 0 && seen.result !== 'pass'; left -= PART_MS) {
    // the chip had less time than the test gives it, so this is no fail
    if (performance.now() > until) return { result: 'not checked', why: `it takes this computer too long: ${Math.round(left)} of ${t.within_ms} ms were not run. Call check again with this test, the chip goes on from here` };
    const ran = await session.run(Math.min(PART_MS, left));
    seen = look();
    if (!ran) break;
  }
  return seen;
}

/** The whole passes only if every test did. A fail counts more than what was not checked */
export const verdict = (results) => ['fail', 'not checked', 'pass'].find((r) => results.some(({ result }) => result === r)) ?? 'not checked';

/** What the result calls a test */
export const nameOf = (t) => t.name ?? [t.type, t.ref ?? t.pin ?? t.wire ?? t.red ?? JSON.stringify(t.text ?? ''), t.black && `to ${t.black}`].filter(Boolean).join(' ');
