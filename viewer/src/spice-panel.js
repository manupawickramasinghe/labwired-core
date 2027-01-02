// AC frequency sweep (Bode plot) and passive part sensitivity panel for the workbench.
import { bodeSvg, runBode } from './bode.js';
import { make } from './make.js';
import { runSensitivity, sensitivityTableHtml } from './spread.js';

function spiceNodeName(wave) {
  const match = /^board\.v\(([^)]+)\)$/i.exec(String(wave ?? ''));
  return match ? match[1] : String(wave ?? '');
}

function fmtHz(hz) {
  if (typeof hz !== 'number' || !Number.isFinite(hz) || hz <= 0) return 'n/a';
  if (hz >= 1e6) return `${Number((hz / 1e6).toPrecision(4))} MHz`;
  if (hz >= 1e3) return `${Number((hz / 1e3).toPrecision(4))} kHz`;
  return `${Number(hz.toPrecision(4))} Hz`;
}

export function spiceElements(container) {
  const nodeList = make('datalist', { id: 'spice-nodes' });
  const nodeInput = make('input', {
    id: 'spice-node',
    type: 'text',
    list: 'spice-nodes',
    placeholder: 'e.g. out',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'SPICE node',
  });
  const kindSelect = make('select', { 'aria-label': 'Sweep spacing' },
    make('option', { value: 'dec', textContent: 'dec' }),
    make('option', { value: 'oct', textContent: 'oct' }),
    make('option', { value: 'lin', textContent: 'lin' }));
  const startInput = make('input', { type: 'number', min: '0.001', step: 'any', value: '10', 'aria-label': 'Start frequency in Hz' });
  const stopInput = make('input', { type: 'number', min: '0.001', step: 'any', value: '100000', 'aria-label': 'Stop frequency in Hz' });
  const pointsInput = make('input', { type: 'number', min: '1', max: '10000', step: '1', value: '50', 'aria-label': 'Sweep points' });
  const runBodeBtn = make('button', { type: 'button', textContent: 'Run Bode' });
  const bodeSummaryEl = make('p', { className: 'spice-summary hint' });
  const bodeOut = make('div', { className: 'bode-plot', 'aria-live': 'polite' });

  const sensFreqInput = make('input', {
    type: 'text',
    value: 'dc',
    placeholder: 'dc or Hz',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Sensitivity frequency (dc or Hz)',
  });
  const runSensBtn = make('button', { type: 'button', textContent: 'Sensitivity' });
  const sensOut = make('div', { className: 'spread-out', 'aria-live': 'polite' });

  const form = make('div', { className: 'spice-form' },
    make('label', { className: 'spice-field' }, make('span', { textContent: 'Node' }), nodeInput),
    nodeList,
    make('div', { className: 'spice-sweep-row' },
      make('label', { className: 'spice-field' }, make('span', { textContent: 'Sweep' }), kindSelect),
      make('label', { className: 'spice-field' }, make('span', { textContent: 'Start Hz' }), startInput),
      make('label', { className: 'spice-field' }, make('span', { textContent: 'Stop Hz' }), stopInput),
      make('label', { className: 'spice-field' }, make('span', { textContent: 'Points' }), pointsInput)),
    make('div', { className: 'spice-actions' }, runBodeBtn),
    bodeSummaryEl,
    bodeOut,
    make('div', { className: 'spice-sens-row' },
      make('label', { className: 'spice-field' }, make('span', { textContent: 'At (dc or Hz)' }), sensFreqInput),
      runSensBtn),
    sensOut);

  container.classList.add('spice-panel');
  container.replaceChildren(form);
  return { nodeList, nodeInput, kindSelect, startInput, stopInput, pointsInput, runBodeBtn, bodeSummaryEl, bodeOut, sensFreqInput, runSensBtn, sensOut };
}

export class SpicePanel {
  #netlist = '';
  #engine;
  #where;

  constructor(where, engine) {
    this.#where = where;
    this.#engine = engine;
    where.runBodeBtn.onclick = () => this.runBode();
    where.runSensBtn.onclick = () => this.runSensitivity();
  }

  open(program) {
    this.#netlist = program?.netlist ?? program?.files?.circuit?.text ?? '';
    const nodes = (program?.circuit?.nodes ?? []).map(([wave]) => spiceNodeName(wave)).filter(Boolean);
    const unique = [...new Set(nodes)];
    this.#where.nodeList.replaceChildren(...unique.map((name) => make('option', { value: name })));
    this.#where.nodeInput.value = unique[0] ?? '';
    this.#where.bodeSummaryEl.textContent = '';
    this.#where.bodeOut.replaceChildren();
    this.#where.sensOut.replaceChildren();
  }

  focus() {
    this.#where.nodeInput.focus();
  }

  async runBode() {
    const { nodeInput, kindSelect, startInput, stopInput, pointsInput, runBodeBtn, bodeSummaryEl, bodeOut } = this.#where;
    const node = nodeInput.value.trim();
    const sweep = {
      kind: kindSelect.value,
      start_hz: Number(startInput.value),
      stop_hz: Number(stopInput.value),
      points: Number(pointsInput.value),
    };
    runBodeBtn.disabled = true;
    bodeSummaryEl.textContent = 'Running AC sweep…';
    try {
      const res = await runBode(this.#engine, this.#netlist, node, sweep);
      if (!res.ok) {
        bodeSummaryEl.textContent = res.reason;
        bodeOut.replaceChildren();
        return res;
      }
      const { summary } = res;
      const parts = [];
      if (summary.passband_db !== null) parts.push(`Passband ${Number(summary.passband_db.toFixed(2))} dB at ${fmtHz(summary.peak_hz)}`);
      if (summary.low_3db_hz !== null) parts.push(`Low −3 dB ${fmtHz(summary.low_3db_hz)}`);
      if (summary.high_3db_hz !== null) parts.push(`High −3 dB ${fmtHz(summary.high_3db_hz)}`);
      if (summary.bandwidth_3db_hz !== null) parts.push(`BW ${fmtHz(summary.bandwidth_3db_hz)}`);
      bodeSummaryEl.textContent = parts.length ? parts.join(' · ') : 'AC sweep complete (no finite passband peak).';
      bodeOut.innerHTML = bodeSvg(res.points, { title: `Bode: ${res.node}`, summary });
      return res;
    } finally {
      runBodeBtn.disabled = false;
    }
  }

  async runSensitivity() {
    const { nodeInput, sensFreqInput, runSensBtn, sensOut } = this.#where;
    runSensBtn.disabled = true;
    sensOut.replaceChildren(make('p', { className: 'hint', textContent: 'Computing sensitivity…' }));
    try {
      const res = await runSensitivity(this.#engine, this.#netlist, nodeInput.value.trim(), sensFreqInput.value.trim() || 'dc');
      sensOut.innerHTML = sensitivityTableHtml(res);
      return res;
    } finally {
      runSensBtn.disabled = false;
    }
  }
}
