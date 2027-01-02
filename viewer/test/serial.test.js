import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Machine } from '../src/machine.js';
import { UsbText } from '../src/serial.js';

test('what a program says on USB only is shown once, and what UART0 says too is not repeated', () => {
  const usb = new UsbText();
  usb.uart('boot 1\nbo');
  usb.uart('ot 2\n');
  assert.equal(usb.read('boot 2\nhello\nhal'), '', 'not yet: UART0 may still say it');
  assert.equal(usb.read('boot 2\nhello\nhalf\n'), 'hello\n');
  assert.equal(usb.read('boot 2\nhello\nhalf\n'), 'half\n');
  assert.equal(usb.read('boot 2\nhello\nhalf\n'), '');
});

test('text that UART0 says a little later is not taken for USB only', () => {
  const usb = new UsbText();
  assert.equal(usb.read('early\n'), '');
  usb.uart('early\n');
  assert.equal(usb.read(''), '');
  assert.equal(usb.read('only here\n'), '');
  assert.equal(usb.read('only here\n'), 'only here\n');
});

test('UsbText.push deduplicates drained USB lines against slower UART0 without keeping the full log', () => {
  const usb = new UsbText();
  usb.uart('ESP-ROM:esp32s3\n');
  assert.equal(usb.push('ESP-ROM:esp32s3\nUSB ONLY\npar'), '', 'held one poll so UART0 can catch up');
  usb.uart('UART ONLY\n');
  assert.equal(usb.push('tial\n'), 'USB ONLY\n');
  assert.equal(usb.push(''), 'partial\n');
  assert.equal(usb.push(''), '');
  // USB arriving before UART0 still cancels once UART0 emits the same line
  assert.equal(usb.push('MIRROR\n'), '');
  usb.uart('MIRROR\n');
  assert.equal(usb.push(''), '');
});

function fakeSim({ uartChunks = [], usbChunks = [], unheardChunks = [], hasDrainUsb = true } = {}) {
  let u = 0;
  let j = 0;
  let h = 0;
  const enc = new TextEncoder();
  const sim = {
    watch_logic_signals: () => [],
    step_batch: (n) => n,
    read_logic_states: () => ({ cursor: 0, edges: [] }),
    drain_uart_output: () => enc.encode(uartChunks[u++] ?? ''),
    unheard_console_output: () => enc.encode(unheardChunks[h++] ?? ''),
    free: () => {},
  };
  if (hasDrainUsb) sim.drain_usb_output = () => enc.encode(usbChunks[j++] ?? '');
  return { new_from_config: () => sim };
}

test('Machine uses drain_usb_output when present, without duplicating mirrored ROM lines', () => {
  const WasmSimulator = fakeSim({
    uartChunks: ['ROM\n', 'UART\n', ''],
    usbChunks: ['ROM\nUSB\n', '', ''],
    unheardChunks: ['SHOULD_NOT_BE_USED\n', 'SHOULD_NOT_BE_USED\n', 'SHOULD_NOT_BE_USED\n'],
  });
  const m = new Machine(WasmSimulator, { system: '{}', chip: '' }, []);
  const s1 = m.step(8_000_000).text;
  const s2 = m.step(8_000_000).text;
  const s3 = m.step(8_000_000).text;
  assert.equal(s1 + s2 + s3, 'ROM\nUART\nUSB\n');
});

test('Machine falls back to unheard_console_output on older WASM without drain_usb_output', () => {
  const WasmSimulator = fakeSim({
    hasDrainUsb: false,
    uartChunks: ['ROM\n', '', ''],
    unheardChunks: ['ROM\nLEGACY_USB\n', 'ROM\nLEGACY_USB\n', 'ROM\nLEGACY_USB\n'],
  });
  const m = new Machine(WasmSimulator, { system: '{}', chip: '' }, []);
  const out = m.step(8_000_000).text + m.step(8_000_000).text + m.step(8_000_000).text;
  assert.equal(out, 'ROM\nLEGACY_USB\n');
});

test('Machine also falls back to unheard_console_output when drain_usb_output stays empty (C3 ROM-boot)', () => {
  const WasmSimulator = fakeSim({
    hasDrainUsb: true,
    uartChunks: ['ROM\n', '', ''],
    usbChunks: ['', '', ''],
    unheardChunks: ['ROM\nC3_USB\n', 'ROM\nC3_USB\n', 'ROM\nC3_USB\n'],
  });
  const m = new Machine(WasmSimulator, { system: '{}', chip: '' }, []);
  const out = m.step(8_000_000).text + m.step(8_000_000).text + m.step(8_000_000).text;
  assert.equal(out, 'ROM\nC3_USB\n');
});
