// Minimal UI panel for board overrides (<board>.labwired.json):
// chip selector, part value / fitted / jumper editor, active overrides list, and JSON download.
import { CHIPS } from './chips.js';
import { make } from './make.js';
import {
  clearOverrides,
  compatibleChips,
  emptyOverrides,
  hasOverrides,
  mergeOverrides,
  overridesFileName,
  saveOverrides,
  serializeOverrides,
} from './overrides.js';

export function overrideElements(container) {
  const chipSelect = make('select', { id: 'override-chip', 'aria-label': 'Override chip' });
  const hint = make('p', { className: 'override-hint hint', hidden: true });
  const partList = make('datalist', { id: 'override-parts' });
  const refInput = make('input', {
    id: 'override-ref',
    type: 'text',
    list: 'override-parts',
    placeholder: 'e.g. R1, JP1',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Part reference',
  });
  const valueInput = make('input', {
    id: 'override-value',
    type: 'text',
    placeholder: 'e.g. 10k',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Part value override',
  });
  const fittedInput = make('input', { id: 'override-fitted', type: 'checkbox', checked: true });
  const closedSelect = make('select', { id: 'override-closed', 'aria-label': 'Jumper state' },
    make('option', { value: '', textContent: '—' }),
    make('option', { value: 'closed', textContent: 'Closed' }),
    make('option', { value: 'open', textContent: 'Open' }));
  const applyBtn = make('button', { type: 'button', textContent: 'Set part' });
  const listEl = make('ul', { className: 'override-list' });
  const downloadBtn = make('button', { type: 'button', textContent: 'Download .labwired.json' });
  const resetBtn = make('button', { type: 'button', textContent: 'Reset' });
  const errorEl = make('p', { className: 'override-error hint', role: 'alert', hidden: true });

  const form = make('div', { className: 'override-form' },
    make('label', { className: 'override-field' }, make('span', { textContent: 'Chip' }), chipSelect),
    hint,
    make('div', { className: 'override-part-row' },
      make('label', { className: 'override-field' }, make('span', { textContent: 'Part' }), refInput),
      make('label', { className: 'override-field' }, make('span', { textContent: 'Value' }), valueInput)),
    make('div', { className: 'override-flags-row' },
      make('label', { className: 'tick' }, fittedInput, make('span', { textContent: 'Fitted' })),
      make('label', { className: 'override-field' }, make('span', { textContent: 'Jumper' }), closedSelect),
      applyBtn),
    partList,
    listEl,
    errorEl,
    make('div', { className: 'override-actions' }, downloadBtn, resetBtn));

  container.classList.add('override-panel');
  container.replaceChildren(form);
  return { chipSelect, hint, partList, refInput, valueInput, fittedInput, closedSelect, applyBtn, listEl, downloadBtn, resetBtn, errorEl };
}

export class OverridePanel {
  #where;
  #onApply;
  #program = null;
  #overrides = emptyOverrides();
  #boardKey = 'board';

  constructor(where, { onApply } = {}) {
    this.#where = where;
    this.#onApply = onApply;
    where.chipSelect.onchange = () => this.#applyPatch({ chip: where.chipSelect.value || null });
    where.applyBtn.onclick = () => this.#applyPart();
    where.downloadBtn.onclick = () => this.download();
    where.resetBtn.onclick = () => this.reset();
  }

  open(program, contents) {
    this.#program = program ?? null;
    this.#boardKey = program?.files?.circuit?.from ?? program?.files?.circuit?.name ?? program?.board ?? program?.id ?? 'board';
    this.#overrides = program?.overrides ? structuredClone(program.overrides) : emptyOverrides();
    this.#where.errorEl.hidden = true;
    this.#renderChipOptions();
    this.#renderPartList(contents);
    this.#renderActive();
    this.#renderHint();
  }

  #renderChipOptions() {
    const { chipSelect } = this.#where;
    const baseChip = this.#program?.chipName ?? '';
    const compatIds = new Set(compatibleChips(baseChip).map((c) => c.id));
    chipSelect.replaceChildren(
      make('option', { value: '', textContent: baseChip ? `Board default (${baseChip})` : 'Board default' }),
      ...CHIPS.map((c) => make('option', {
        value: c.name,
        textContent: compatIds.has(c.id) ? `${c.name} (pin-compatible)` : c.name,
      })),
      make('option', { value: 'none', textContent: 'none (circuit only)' }),
    );
    chipSelect.value = this.#overrides.chip ?? '';
  }

  #renderPartList(contents) {
    const refs = [...new Set((contents?.parts ?? []).map((p) => p.id).filter(Boolean))];
    this.#where.partList.replaceChildren(...refs.map((ref) => make('option', { value: ref })));
  }

  #renderHint() {
    const message = this.#program?.files?.circuit?.chipSuggestion?.message ?? '';
    this.#where.hint.textContent = message;
    this.#where.hint.hidden = !message;
  }

  #renderActive() {
    const { listEl, downloadBtn, resetBtn } = this.#where;
    const items = [];
    const pushItem = (label, onRemove) => {
      items.push(make('li', { className: 'override-item' },
        make('span', { textContent: label }),
        make('button', { type: 'button', className: 'override-remove', title: `Remove ${label}`, 'aria-label': `Remove ${label}`, textContent: '×', onclick: onRemove })));
    };
    if (this.#overrides.chip) pushItem(`chip: ${this.#overrides.chip}`, () => this.#applyPatch({ chip: null }));
    for (const [ref, spec] of Object.entries(this.#overrides.parts ?? {})) {
      const attrs = Object.entries(spec).map(([k, v]) => `${k}=${v}`).join(', ');
      pushItem(`${ref}: ${attrs}`, () => this.#applyPatch({ parts: { [ref]: null } }));
    }
    for (const [net, volts] of Object.entries(this.#overrides.supplies ?? {})) {
      pushItem(`${net}: ${volts} V`, () => this.#applyPatch({ supplies: { [net]: null } }));
    }
    for (const m of this.#overrides.models ?? []) {
      pushItem(`model: ${m.name}`, () => this.#applyPatch({ models: [{ name: m.name, text: null }] }));
    }
    listEl.replaceChildren(...items);
    const active = hasOverrides(this.#overrides);
    downloadBtn.disabled = !this.#program;
    resetBtn.disabled = !active;
    downloadBtn.textContent = `Download ${overridesFileName(this.#boardKey)}`;
  }

  #showError(message) {
    this.#where.errorEl.textContent = message;
    this.#where.errorEl.hidden = !message;
  }

  #applyPart() {
    const { refInput, valueInput, fittedInput, closedSelect } = this.#where;
    const ref = refInput.value.trim();
    if (!ref) return this.#showError('Enter a part reference such as R1 or JP1.');
    const spec = {};
    const val = valueInput.value.trim();
    if (val) spec.value = val;
    if (!fittedInput.checked) spec.fitted = false;
    if (closedSelect.value === 'closed') spec.closed = true;
    else if (closedSelect.value === 'open') spec.closed = false;
    if (!Object.keys(spec).length) spec.fitted = true;
    this.#applyPatch({ parts: { [ref]: spec } });
    refInput.value = '';
    valueInput.value = '';
    fittedInput.checked = true;
    closedSelect.value = '';
  }

  #applyPatch(patch) {
    try {
      const next = mergeOverrides(this.#overrides, patch);
      this.#overrides = next;
      this.#showError('');
      saveOverrides(this.#boardKey, next);
      this.#renderChipOptions();
      this.#renderActive();
      this.#onApply?.(next);
    } catch (error) {
      this.#showError(error.message);
    }
  }

  reset() {
    this.#overrides = emptyOverrides();
    this.#showError('');
    clearOverrides(this.#boardKey);
    this.#renderChipOptions();
    this.#renderActive();
    this.#onApply?.(this.#overrides);
  }

  download() {
    const file = overridesFileName(this.#boardKey);
    const href = URL.createObjectURL(new Blob([serializeOverrides(this.#overrides)], { type: 'application/json' }));
    make('a', { href, download: file }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  get overrides() {
    return this.#overrides;
  }
}
