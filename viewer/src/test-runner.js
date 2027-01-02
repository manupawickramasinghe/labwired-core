// Recorded firmware test runner & session recorder (<board>.test.json).
// Pure ESM, browser- and Node-safe (no node:* imports).
// Exit codes: 0 = pass, 1 = fail, 2 = not checked / error (never passes on missing data).

export const TEST_SCHEMA_VERSION = 1;
export const EXIT_CODES = Object.freeze({ PASS: 0, FAIL: 1, NOT_CHECKED: 2 });
export const STEP_TYPES = Object.freeze([
  'run',
  'press',
  'release',
  'set_control',
  'set_sensor',
  'wait_output',
  'assert',
]);
export const ASSERT_KINDS = Object.freeze([
  'net_voltage',
  'pin_state',
  'console_regex',
  'part_power',
  'part_temp',
  'find_problems',
]);
const VOLTAGE_MODES = new Set(['dc', 'ac', 'rms', 'pp', 'min', 'max']);
const PIN_STATES = new Set(['high', 'low', 'not driven']);
const SEVERITIES = ['advice', 'warning', 'error'];
const NOT_PROOF = 'A simulation. It does not show that a real board works, or that it is safe on mains.';
const DEFAULT_TOL_V = 0.05;
const DEFAULT_AIR_C = 25;
const POLL_MS = 10;

const isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNonEmpty = (v) => typeof v === 'string' && v.trim().length > 0;

/** Maps a verdict string to its strict CLI/process exit code. */
export function inferExitCode(verdict) {
  if (verdict === 'pass') return EXIT_CODES.PASS;
  if (verdict === 'fail') return EXIT_CODES.FAIL;
  return EXIT_CODES.NOT_CHECKED;
}

/** Infers the assertion kind when omitted, or returns null if unsupported. */
export function inferAssertKind(step) {
  if (!isObj(step)) return null;
  if (step.kind !== undefined) return ASSERT_KINDS.includes(step.kind) ? step.kind : null;
  if (step.net !== undefined || step.red !== undefined) return 'net_voltage';
  if (step.pin !== undefined) return 'pin_state';
  if (step.pattern !== undefined || step.regex !== undefined) return 'console_regex';
  if (step.min_w !== undefined || step.max_w !== undefined) return 'part_power';
  if (step.min_c !== undefined || step.max_c !== undefined) return 'part_temp';
  if (step.max_severity !== undefined || step.expect_none !== undefined || step.max_findings !== undefined) return 'find_problems';
  return null;
}

function validateAssert(step, at, errors) {
  const kind = inferAssertKind(step);
  if (!kind) {
    errors.push(`${at}: unsupported or ambiguous assertion${step.kind ? ` kind "${step.kind}"` : ''}`);
    return;
  }
  if (step.within_ms !== undefined && (!isNum(step.within_ms) || step.within_ms < 0)) {
    errors.push(`${at}: "within_ms" must be a non-negative finite number`);
  }
  if (kind === 'net_voltage') {
    const net = step.net ?? step.red;
    if (!isNonEmpty(net)) errors.push(`${at}: net_voltage requires "net" (or "red") string`);
    if (step.black !== undefined && !isNonEmpty(step.black)) errors.push(`${at}: "black" must be a non-empty string`);
    if (step.mode !== undefined && !VOLTAGE_MODES.has(step.mode)) errors.push(`${at}: invalid voltage mode "${step.mode}"`);
    const hasBound = step.min_v !== undefined || step.max_v !== undefined || step.approx_v !== undefined;
    if (!hasBound) errors.push(`${at}: net_voltage requires at least one of "min_v", "max_v", or "approx_v"`);
    if (step.min_v !== undefined && !isNum(step.min_v)) errors.push(`${at}: "min_v" must be a finite number`);
    if (step.max_v !== undefined && !isNum(step.max_v)) errors.push(`${at}: "max_v" must be a finite number`);
    if (step.approx_v !== undefined && !isNum(step.approx_v)) errors.push(`${at}: "approx_v" must be a finite number`);
    if (step.tol_v !== undefined && (!isNum(step.tol_v) || step.tol_v < 0)) errors.push(`${at}: "tol_v" must be a non-negative finite number`);
    if (isNum(step.min_v) && isNum(step.max_v) && step.min_v > step.max_v) errors.push(`${at}: "min_v" (${step.min_v}) exceeds "max_v" (${step.max_v})`);
    if (step.since !== undefined && (!isNum(step.since) || step.since < 0)) errors.push(`${at}: "since" must be a non-negative finite number`);
    if (step.ignore !== undefined && (!Array.isArray(step.ignore) || step.ignore.some((x) => !isNonEmpty(x)))) {
      errors.push(`${at}: "ignore" must be an array of part reference strings`);
    }
  } else if (kind === 'pin_state') {
    if (!isNonEmpty(step.pin)) errors.push(`${at}: pin_state requires "pin" string`);
    const state = step.state ?? step.is;
    if (!PIN_STATES.has(state)) errors.push(`${at}: pin_state requires "state" (or "is") to be "high", "low", or "not driven"`);
  } else if (kind === 'console_regex') {
    const pattern = step.pattern ?? step.regex;
    if (!isNonEmpty(pattern)) {
      errors.push(`${at}: console_regex requires non-empty "pattern" (or "regex") string`);
    } else {
      try {
        new RegExp(pattern, step.flags ?? 'm');
      } catch (err) {
        errors.push(`${at}: invalid regular expression "${pattern}": ${err.message}`);
      }
    }
    if (step.flags !== undefined && typeof step.flags !== 'string') errors.push(`${at}: "flags" must be a string`);
  } else if (kind === 'part_power') {
    if (!isNonEmpty(step.ref)) errors.push(`${at}: part_power requires "ref" string`);
    if (step.min_w === undefined && step.max_w === undefined) errors.push(`${at}: part_power requires "min_w" and/or "max_w"`);
    if (step.min_w !== undefined && !isNum(step.min_w)) errors.push(`${at}: "min_w" must be a finite number`);
    if (step.max_w !== undefined && !isNum(step.max_w)) errors.push(`${at}: "max_w" must be a finite number`);
    if (isNum(step.min_w) && isNum(step.max_w) && step.min_w > step.max_w) errors.push(`${at}: "min_w" exceeds "max_w"`);
  } else if (kind === 'part_temp') {
    if (!isNonEmpty(step.ref)) errors.push(`${at}: part_temp requires "ref" string`);
    if (step.min_c === undefined && step.max_c === undefined) errors.push(`${at}: part_temp requires "min_c" and/or "max_c"`);
    if (step.min_c !== undefined && !isNum(step.min_c)) errors.push(`${at}: "min_c" must be a finite number`);
    if (step.max_c !== undefined && !isNum(step.max_c)) errors.push(`${at}: "max_c" must be a finite number`);
    if (step.air !== undefined && !isNum(step.air)) errors.push(`${at}: "air" must be a finite number`);
    if (isNum(step.min_c) && isNum(step.max_c) && step.min_c > step.max_c) errors.push(`${at}: "min_c" exceeds "max_c"`);
  } else if (kind === 'find_problems') {
    if (step.max_severity !== undefined && !SEVERITIES.includes(step.max_severity)) {
      errors.push(`${at}: "max_severity" must be one of ${SEVERITIES.join(', ')}`);
    }
    if (step.max_findings !== undefined && (!Number.isInteger(step.max_findings) || step.max_findings < 0)) {
      errors.push(`${at}: "max_findings" must be a non-negative integer`);
    }
    if (step.allow_not_checked !== undefined && typeof step.allow_not_checked !== 'boolean') {
      errors.push(`${at}: "allow_not_checked" must be a boolean`);
    }
  }
}

/** Validates a `<board>.test.json` specification. Returns `{ ok, errors, warnings, spec }`. */
export function validateTestSpec(spec) {
  const errors = [];
  const warnings = [];
  if (!isObj(spec)) {
    return { ok: false, errors: ['Test spec must be a JSON object.'], warnings, spec: null };
  }
  if (spec.version !== undefined && spec.version !== TEST_SCHEMA_VERSION) {
    errors.push(`Unsupported test spec version "${spec.version}" (expected ${TEST_SCHEMA_VERSION}).`);
  }
  if (spec.name !== undefined && typeof spec.name !== 'string') errors.push('"name" must be a string.');
  if (spec.description !== undefined && typeof spec.description !== 'string') errors.push('"description" must be a string.');

  const targets = [spec.board, spec.circuit, spec.example].filter((x) => x !== undefined);
  if (targets.length > 1) errors.push('Specify at most one of "board", "circuit", or "example".');
  for (const key of ['board', 'circuit', 'example', 'firmware', 'add']) {
    if (spec[key] !== undefined && typeof spec[key] !== 'string') errors.push(`"${key}" must be a string.`);
  }
  if (spec.overrides !== undefined && !isObj(spec.overrides)) errors.push('"overrides" must be an object.');
  if (spec.air !== undefined && !isNum(spec.air)) errors.push('"air" must be a finite number.');

  if (!Array.isArray(spec.steps) || spec.steps.length === 0) {
    errors.push('"steps" must be a non-empty array.');
  } else {
    spec.steps.forEach((step, idx) => {
      const at = `steps[${idx}]`;
      if (!isObj(step)) {
        errors.push(`${at}: step must be an object`);
        return;
      }
      if (!STEP_TYPES.includes(step.type)) {
        errors.push(`${at}: unsupported step type "${step.type}"`);
        return;
      }
      if (step.type === 'run') {
        if (!isNum(step.ms) || step.ms <= 0) errors.push(`${at}: run requires positive finite "ms"`);
      } else if (step.type === 'press') {
        if (!isNonEmpty(step.control)) errors.push(`${at}: press requires "control" string`);
        if (step.ms !== undefined && (!isNum(step.ms) || step.ms <= 0)) errors.push(`${at}: press "ms" must be a positive finite number`);
      } else if (step.type === 'release') {
        if (!isNonEmpty(step.control)) errors.push(`${at}: release requires "control" string`);
      } else if (step.type === 'set_control') {
        if (!isNonEmpty(step.control)) errors.push(`${at}: set_control requires "control" string`);
        if (typeof step.on !== 'boolean') errors.push(`${at}: set_control requires boolean "on"`);
      } else if (step.type === 'set_sensor') {
        if (!isNonEmpty(step.id)) errors.push(`${at}: set_sensor requires "id" string`);
        if (!isNonEmpty(step.channel)) errors.push(`${at}: set_sensor requires "channel" string`);
        if (!isNum(step.value)) errors.push(`${at}: set_sensor requires finite numeric "value"`);
      } else if (step.type === 'wait_output') {
        const hasText = step.text !== undefined;
        const hasRegex = step.regex !== undefined || step.pattern !== undefined;
        if (!hasText && !hasRegex) errors.push(`${at}: wait_output requires "text" or "regex"`);
        if (hasText && typeof step.text !== 'string') errors.push(`${at}: wait_output "text" must be a string`);
        if (hasRegex) {
          const pat = step.regex ?? step.pattern;
          if (!isNonEmpty(pat)) errors.push(`${at}: wait_output "regex" must be a non-empty string`);
          else {
            try { new RegExp(pat, step.flags ?? 'm'); } catch (err) { errors.push(`${at}: invalid regex "${pat}": ${err.message}`); }
          }
        }
        if (!isNum(step.timeout_ms) || step.timeout_ms <= 0) errors.push(`${at}: wait_output requires positive finite "timeout_ms"`);
      } else if (step.type === 'assert') {
        validateAssert(step, at, errors);
      }
    });
  }

  return { ok: errors.length === 0, errors, warnings, spec };
}

class NotCheckedError extends Error {}

function formatValue(value, unit) {
  if (!isNum(value)) return 'unknown';
  const abs = Math.abs(value);
  if (abs === 0) return `0 ${unit}`;
  if (abs < 1e-3) return `${(value * 1e6).toPrecision(4)} µ${unit}`;
  if (abs < 1) return `${(value * 1e3).toPrecision(4)} m${unit}`;
  return `${Number(value.toPrecision(5))} ${unit}`;
}

function assertNameOf(step, kind) {
  if (step.name) return step.name;
  switch (kind) {
    case 'net_voltage': return `net_voltage ${step.net ?? step.red}${step.black ? ` to ${step.black}` : ''}`;
    case 'pin_state': return `pin_state ${step.pin} == ${step.state ?? step.is}`;
    case 'console_regex': return `console_regex /${step.pattern ?? step.regex}/${step.flags ?? 'm'}`;
    case 'part_power': return `part_power ${step.ref}`;
    case 'part_temp': return `part_temp ${step.ref}`;
    case 'find_problems': return 'find_problems';
    default: return `assert ${step.kind ?? 'unknown'}`;
  }
}

function checkNetComplete(session, step, names) {
  const unpowered = session.project?.unpowered ?? [];
  for (const name of names) {
    const node = session.nodeOf(name);
    const dead = unpowered.find((u) => u.reach?.has(node.toLowerCase()));
    if (dead) throw new NotCheckedError(`${dead.ref} decides the voltage on ${name}, and it has no supply on ${dead.net}`);
  }
  const ignore = new Set(step.ignore ?? []);
  const missing = names.flatMap((name) => session.missingAt(session.nodeOf(name))).filter((ref) => !ignore.has(ref));
  if (missing.length) throw new NotCheckedError(`the current of ${[...new Set(missing)].join(', ')} on this net is not simulated`);
}

function evaluateAssert(step, session, options) {
  const kind = inferAssertKind(step);
  if (!kind) throw new NotCheckedError(`unsupported assertion "${step.kind ?? 'unknown'}"`);

  if (kind === 'net_voltage') {
    const red = step.net ?? step.red;
    const black = step.black;
    const mode = step.mode ?? 'dc';
    const names = [red, black].filter((n) => n !== undefined);
    // Validate nodes exist first (throws -> NotCheckedError).
    checkNetComplete(session, step, names);
    const where = { red, ...(black !== undefined ? { black } : {}), mode, ...(step.since !== undefined ? { since: step.since } : {}) };
    let value;
    let detail = '';
    if (mode === 'min' || mode === 'max') {
      const seen = session.extreme(where);
      value = seen?.value;
      if (isNum(seen?.at_ms)) detail = ` at ${seen.at_ms.toFixed(2)} ms`;
      if (seen && !seen.coil && seen.brief) {
        const beyondMax = step.max_v !== undefined && isNum(value) && value > step.max_v;
        const beyondMin = step.min_v !== undefined && isNum(value) && value < step.min_v;
        if (beyondMax || beyondMin) throw new NotCheckedError(`brief spike ${formatValue(value, 'V')}${detail} without a coil`);
      }
      if (seen?.early) throw new NotCheckedError(`extreme ${formatValue(value, 'V')}${detail} may be before "since"`);
    } else {
      value = session.measure(where);
    }
    if (!isNum(value)) throw new NotCheckedError(`voltage on ${red} is not known`);
    const tol = step.tol_v ?? DEFAULT_TOL_V;
    const low = Math.max(step.min_v ?? -Infinity, step.approx_v !== undefined ? step.approx_v - tol : -Infinity);
    const high = Math.min(step.max_v ?? Infinity, step.approx_v !== undefined ? step.approx_v + tol : Infinity);
    const ok = value >= low && value <= high;
    const expectedParts = [];
    if (step.approx_v !== undefined) expectedParts.push(`${step.approx_v}±${tol} V`);
    if (step.min_v !== undefined) expectedParts.push(`>= ${step.min_v} V`);
    if (step.max_v !== undefined) expectedParts.push(`<= ${step.max_v} V`);
    return { ok, found: `${formatValue(value, 'V')} (${mode}${detail}; expected ${expectedParts.join(', ')})` };
  }

  if (kind === 'pin_state') {
    const expected = step.state ?? step.is;
    const target = String(step.pin).toLowerCase();
    const pin = (session.pins ?? []).find((p) => String(p.pin).toLowerCase() === target);
    if (!pin) throw new NotCheckedError(`pin "${step.pin}" is not connected and was not driven`);
    return { ok: pin.level === expected, found: `${pin.pin} is ${pin.level} (expected ${expected})` };
  }

  if (kind === 'console_regex') {
    const pattern = step.pattern ?? step.regex;
    const flags = step.flags ?? 'm';
    let re;
    try { re = new RegExp(pattern, flags); } catch (err) { throw new NotCheckedError(`invalid regex: ${err.message}`); }
    const text = session.serial?.().text ?? '';
    const match = re.exec(text);
    return { ok: Boolean(match), found: match ? match[0].slice(0, 200) : `no match for /${pattern}/${flags}` };
  }

  if (kind === 'part_power') {
    if (session.project?.unpowered?.some((u) => u.ref === step.ref)) {
      throw new NotCheckedError(`${step.ref} has no supply, so its power means nothing`);
    }
    const row = (session.heat?.(step.air ?? options.air ?? DEFAULT_AIR_C) ?? []).find((p) => p.ref === step.ref);
    if (!row?.watts || !isNum(row.watts[0]) || !isNum(row.watts[1])) {
      throw new NotCheckedError(`power of "${step.ref}" is not known`);
    }
    const [lowW, highW] = row.watts;
    if (step.max_w !== undefined && highW > step.max_w) {
      return { ok: false, found: `${formatValue(highW, 'W')} (max ${formatValue(step.max_w, 'W')})` };
    }
    if (step.min_w !== undefined && lowW < step.min_w) {
      return { ok: false, found: `${formatValue(lowW, 'W')} (min ${formatValue(step.min_w, 'W')})` };
    }
    return { ok: true, found: `${formatValue((lowW + highW) / 2, 'W')}` };
  }

  if (kind === 'part_temp') {
    const air = step.air ?? options.air ?? DEFAULT_AIR_C;
    if (session.project?.unpowered?.some((u) => u.ref === step.ref)) {
      throw new NotCheckedError(`${step.ref} has no supply, so its temperature means nothing`);
    }
    let under;
    if (typeof options.boardUnder === 'function') {
      try {
        const res = options.boardUnder(session, { air });
        under = res?.parts?.get?.(step.ref);
      } catch { /* no board thermal grid */ }
    }
    if (under && step.max_c !== undefined && under.highest >= step.max_c) {
      return { ok: false, found: `board under ${step.ref} reaches ${under.highest.toFixed(1)} °C (max ${step.max_c} °C)` };
    }
    const row = (session.heat?.(air) ?? []).find((p) => p.ref === step.ref);
    if (!row?.celsius || !isNum(row.celsius[0]) || !isNum(row.celsius[1])) {
      throw new NotCheckedError(`temperature of "${step.ref}" is not known`);
    }
    const [lowC, highC] = row.celsius;
    if (step.max_c !== undefined) {
      if (highC > step.max_c) return { ok: false, found: `${highC.toFixed(1)} °C (max ${step.max_c} °C)` };
      if (row.atLeast) throw new NotCheckedError(`${step.ref} is at least ${lowC.toFixed(1)} °C; true peak may exceed ${step.max_c} °C`);
    }
    if (step.min_c !== undefined && lowC < step.min_c) {
      return { ok: false, found: `${lowC.toFixed(1)} °C (min ${step.min_c} °C)` };
    }
    return { ok: true, found: `${((lowC + highC) / 2).toFixed(1)} °C` };
  }

  if (kind === 'find_problems') {
    const finder = options.findProblems;
    if (typeof finder !== 'function') throw new NotCheckedError('find_problems checker is not available in this environment');
    const { findings = [], checks = [] } = finder(session.project);
    const maxSeverity = step.max_severity;
    const relevant = maxSeverity
      ? findings.filter((f) => SEVERITIES.indexOf(f.severity) >= SEVERITIES.indexOf(maxSeverity))
      : findings;
    const maxAllowed = step.max_findings ?? 0;
    if (relevant.length > maxAllowed) {
      const summary = relevant.slice(0, 5).map((f) => `${f.severity}: ${f.says}`).join('; ');
      return { ok: false, found: `${relevant.length} problem(s) found (max ${maxAllowed}): ${summary}` };
    }
    const unchecked = checks.filter((c) => c.not_checked?.length);
    if (unchecked.length && !step.allow_not_checked) {
      throw new NotCheckedError(`not checked: ${unchecked.map((c) => `${c.check} (${c.not_checked.join('; ')})`).join('; ')}`);
    }
    return { ok: true, found: `${relevant.length} finding(s) (max ${maxAllowed})` };
  }

  throw new NotCheckedError(`unsupported assertion "${kind}"`);
}

function summarizeVerdict(stepResults, hasWarnings) {
  if (hasWarnings) return 'fail';
  const verdicts = stepResults.filter((s) => s.type === 'assert' || s.status === 'fail' || s.status === 'not checked');
  if (verdicts.some((s) => s.status === 'fail')) return 'fail';
  if (verdicts.some((s) => s.status === 'not checked')) return 'not checked';
  if (stepResults.some((s) => s.status === 'pass')) return 'pass';
  // A test with zero assertions didn't check anything.
  return 'not checked';
}

/**
 * Executes a recorded test spec against a Session-compatible object.
 * Guarantees strict exit codes: 0 (pass), 1 (fail), 2 (not checked / error).
 */
export async function runRecordedTest(spec, session, options = {}) {
  const validation = validateTestSpec(spec);
  if (!validation.ok) {
    return {
      name: spec?.name ?? 'unnamed test',
      verdict: 'not checked',
      exit_code: EXIT_CODES.NOT_CHECKED,
      counts: { pass: 0, fail: 0, not_checked: 1, total: 0 },
      chip_ms: session?.ms ?? 0,
      steps: [],
      warnings: [],
      errors: validation.errors,
      not_proof: NOT_PROOF,
    };
  }

  const name = spec.name ?? spec.board ?? spec.circuit ?? spec.example ?? 'recorded test';
  const hasTarget = Boolean(spec.board || spec.circuit || spec.example);
  const shouldOpen = options.open ?? (hasTarget && !options.alreadyOpen && typeof session?.open === 'function');
  const errors = [];
  const stepResults = [];

  if (shouldOpen) {
    try {
      const openArgs = {};
      if (spec.example !== undefined) openArgs.example = spec.example;
      if (spec.board !== undefined) openArgs.board = spec.board;
      if (spec.circuit !== undefined) openArgs.circuit = spec.circuit;
      if (spec.firmware !== undefined) openArgs.firmware = spec.firmware;
      if (spec.add !== undefined) openArgs.add = spec.add;
      if (spec.overrides !== undefined) openArgs.overrides = spec.overrides;
      session.open(openArgs);
    } catch (err) {
      return {
        name,
        verdict: 'not checked',
        exit_code: EXIT_CODES.NOT_CHECKED,
        counts: { pass: 0, fail: 0, not_checked: 1, total: spec.steps.length },
        chip_ms: 0,
        steps: [{ index: -1, type: 'open', name: 'open project', status: 'not checked', why: err.message, duration_ms: 0 }],
        warnings: [],
        errors: [err.message],
        not_proof: NOT_PROOF,
      };
    }
  } else if (!session?.project) {
    const why = 'No project is open and the test spec does not specify a board, circuit, or example.';
    return {
      name,
      verdict: 'not checked',
      exit_code: EXIT_CODES.NOT_CHECKED,
      counts: { pass: 0, fail: 0, not_checked: 1, total: spec.steps.length },
      chip_ms: 0,
      steps: [{ index: -1, type: 'open', name: 'open project', status: 'not checked', why, duration_ms: 0 }],
      warnings: [],
      errors: [why],
      not_proof: NOT_PROOF,
    };
  }

  for (let i = 0; i < spec.steps.length; i += 1) {
    const step = spec.steps[i];
    const t0 = performance.now();
    try {
      if (step.type === 'run') {
        const ran = await session.run(step.ms);
        stepResults.push({ index: i, type: 'run', status: 'ok', found: `ran ${Number(ran.toFixed(3))} ms`, duration_ms: Math.round(performance.now() - t0) });
      } else if (step.type === 'press') {
        if (step.ms !== undefined) {
          const ran = await session.press(step.control, step.ms);
          stepResults.push({ index: i, type: 'press', status: 'ok', found: `pressed ${step.control} for ${Number(ran.toFixed(3))} ms`, duration_ms: Math.round(performance.now() - t0) });
        } else {
          session.switch(step.control, true);
          stepResults.push({ index: i, type: 'press', status: 'ok', found: `held ${step.control}`, duration_ms: Math.round(performance.now() - t0) });
        }
      } else if (step.type === 'release') {
        session.switch(step.control, false);
        stepResults.push({ index: i, type: 'release', status: 'ok', found: `released ${step.control}`, duration_ms: Math.round(performance.now() - t0) });
      } else if (step.type === 'set_control') {
        session.switch(step.control, step.on);
        stepResults.push({ index: i, type: 'set_control', status: 'ok', found: `${step.control} = ${step.on}`, duration_ms: Math.round(performance.now() - t0) });
      } else if (step.type === 'set_sensor') {
        session.setSensor(step.id, step.channel, step.value);
        stepResults.push({ index: i, type: 'set_sensor', status: 'ok', found: `${step.id}.${step.channel} = ${step.value}`, duration_ms: Math.round(performance.now() - t0) });
      } else if (step.type === 'wait_output') {
        const from = session.serial().next;
        const matcher = step.text !== undefined
          ? (txt) => txt.includes(step.text)
          : (() => {
            const re = new RegExp(step.regex ?? step.pattern, step.flags ?? 'm');
            return (txt) => re.test(txt);
          })();
        const hit = () => matcher(session.serial(from).text);
        const already = hit();
        const ran = already ? 0 : await session.run(step.timeout_ms, hit);
        const found = already || hit();
        if (found) {
          stepResults.push({ index: i, type: 'wait_output', name: step.name ?? `wait_output ${step.text ?? step.regex ?? step.pattern}`, status: 'pass', found: `matched after ${Number(ran.toFixed(3))} ms`, duration_ms: Math.round(performance.now() - t0) });
        } else {
          const last = session.serial().text.trimEnd().split('\n').at(-1);
          stepResults.push({ index: i, type: 'wait_output', name: step.name ?? `wait_output ${step.text ?? step.regex ?? step.pattern}`, status: 'fail', found: `timed out after ${step.timeout_ms} ms${last ? `; last line: ${JSON.stringify(last.slice(0, 100))}` : ''}`, duration_ms: Math.round(performance.now() - t0) });
        }
      } else if (step.type === 'assert') {
        const kind = inferAssertKind(step);
        const label = assertNameOf(step, kind);
        const runOnce = () => {
          try {
            const { ok, found } = evaluateAssert(step, session, { ...options, air: step.air ?? spec.air });
            return { status: ok ? 'pass' : 'fail', found };
          } catch (err) {
            if (err instanceof NotCheckedError || err.constructor === Error || err instanceof SyntaxError) {
              return { status: 'not checked', why: err.message };
            }
            throw err;
          }
        };
        let res = runOnce();
        for (let left = step.within_ms ?? 0; left > 0 && res.status !== 'pass'; left -= POLL_MS) {
          const ran = await session.run(Math.min(POLL_MS, left));
          res = runOnce();
          if (!ran) break;
        }
        stepResults.push({ index: i, type: 'assert', kind: kind ?? step.kind, name: label, ...res, duration_ms: Math.round(performance.now() - t0) });
      } else {
        stepResults.push({ index: i, type: step.type, status: 'not checked', why: `unsupported step type "${step.type}"`, duration_ms: Math.round(performance.now() - t0) });
      }
    } catch (err) {
      errors.push(`steps[${i}] (${step.type}): ${err.message}`);
      stepResults.push({ index: i, type: step.type, name: step.name, status: 'not checked', why: err.message, duration_ms: Math.round(performance.now() - t0) });
    }
  }

  const warnings = [...(session.warnings ?? [])];
  const counts = {
    pass: stepResults.filter((s) => s.status === 'pass').length,
    fail: stepResults.filter((s) => s.status === 'fail').length,
    not_checked: stepResults.filter((s) => s.status === 'not checked').length,
    total: stepResults.length,
  };
  const verdict = summarizeVerdict(stepResults, warnings.length > 0);
  if (warnings.length) {
    stepResults.push({ index: stepResults.length, type: 'assert', kind: 'safety', name: 'voltage on the chip', status: 'fail', found: warnings.join(' '), duration_ms: 0 });
    counts.fail += 1;
  }

  return {
    name,
    verdict,
    exit_code: inferExitCode(verdict),
    counts,
    chip_ms: typeof session.ms === 'number' ? Number(session.ms.toPrecision(6)) : 0,
    steps: stepResults,
    warnings,
    errors,
    not_proof: NOT_PROOF,
  };
}

/** Formats a test run result into a concise plain-text report. */
export function formatTestReport(result) {
  const lines = [
    `${String(result.verdict).toUpperCase()} (exit ${result.exit_code}): ${result.name}`,
    `Counts: ${result.counts.pass} pass, ${result.counts.fail} fail, ${result.counts.not_checked} not checked (chip ${result.chip_ms} ms)`,
  ];
  for (const step of result.steps ?? []) {
    if (step.status === 'ok') continue;
    const label = step.name ?? step.type;
    const detail = step.found ?? step.why ?? '';
    lines.push(`- [${step.status}] ${label}${detail ? `: ${detail}` : ''}`);
  }
  if (result.errors?.length && !result.steps?.length) {
    for (const err of result.errors) lines.push(`- error: ${err}`);
  }
  lines.push(result.not_proof ?? NOT_PROOF);
  return lines.join('\n');
}

/** Records user interactions & measurements into a reproducible `<board>.test.json`. */
export class SessionRecorder {
  #meta;
  #steps = [];

  constructor(meta = {}) {
    this.#meta = { ...meta };
  }

  get meta() { return { ...this.#meta }; }
  get steps() { return this.#steps.map((s) => ({ ...s })); }

  setMeta(patch) {
    Object.assign(this.#meta, patch);
    return this;
  }

  clear() {
    this.#steps = [];
    return this;
  }

  recordRun(ms) {
    this.#steps.push({ type: 'run', ms: Number(ms) });
    return this;
  }

  recordPress(control, ms) {
    const step = { type: 'press', control };
    if (ms !== undefined) step.ms = Number(ms);
    this.#steps.push(step);
    return this;
  }

  recordRelease(control) {
    this.#steps.push({ type: 'release', control });
    return this;
  }

  recordControl(control, on) {
    this.#steps.push({ type: 'set_control', control, on: Boolean(on) });
    return this;
  }

  recordSensor(id, channel, value) {
    this.#steps.push({ type: 'set_sensor', id, channel, value: Number(value) });
    return this;
  }

  recordWaitOutput(textOrOpts, timeoutMs = 1000) {
    if (typeof textOrOpts === 'string') {
      this.#steps.push({ type: 'wait_output', text: textOrOpts, timeout_ms: Number(timeoutMs) });
    } else {
      this.#steps.push({ type: 'wait_output', timeout_ms: Number(textOrOpts.timeout_ms ?? timeoutMs), ...textOrOpts });
    }
    return this;
  }

  recordVoltage(net, valueOrOpts, opts = {}) {
    if (typeof valueOrOpts === 'number') {
      this.#steps.push({
        type: 'assert',
        kind: 'net_voltage',
        net,
        approx_v: Number(valueOrOpts.toPrecision(5)),
        tol_v: opts.tol_v ?? DEFAULT_TOL_V,
        ...(opts.mode ? { mode: opts.mode } : {}),
        ...(opts.black ? { black: opts.black } : {}),
        ...(opts.name ? { name: opts.name } : {}),
      });
    } else {
      this.#steps.push({ type: 'assert', kind: 'net_voltage', net, ...valueOrOpts });
    }
    return this;
  }

  recordPinState(pin, state, name) {
    this.#steps.push({ type: 'assert', kind: 'pin_state', pin, state, ...(name ? { name } : {}) });
    return this;
  }

  recordConsoleRegex(pattern, opts = {}) {
    this.#steps.push({ type: 'assert', kind: 'console_regex', pattern, ...opts });
    return this;
  }

  recordPartPower(ref, opts = {}) {
    this.#steps.push({ type: 'assert', kind: 'part_power', ref, ...opts });
    return this;
  }

  recordPartTemp(ref, opts = {}) {
    this.#steps.push({ type: 'assert', kind: 'part_temp', ref, ...opts });
    return this;
  }

  recordFindProblems(opts = {}) {
    this.#steps.push({ type: 'assert', kind: 'find_problems', ...opts });
    return this;
  }

  recordAssertion(assertion) {
    this.#steps.push({ type: 'assert', ...assertion });
    return this;
  }

  toSpec(overrides = {}) {
    const base = {
      version: TEST_SCHEMA_VERSION,
      ...this.#meta,
      ...overrides,
      steps: this.steps,
    };
    for (const key of Object.keys(base)) if (base[key] === undefined) delete base[key];
    return base;
  }

  toJSON(overrides = {}, indent = 2) {
    return `${JSON.stringify(this.toSpec(overrides), null, indent)}\n`;
  }

  static fromJSON(json) {
    const parsed = typeof json === 'string' ? JSON.parse(json) : json;
    const validation = validateTestSpec(parsed);
    const { steps = [], ...meta } = isObj(parsed) ? parsed : {};
    const recorder = new SessionRecorder(meta);
    if (Array.isArray(steps)) {
      for (const s of steps) recorder.#steps.push({ ...s });
    }
    return { recorder, validation };
  }
}
