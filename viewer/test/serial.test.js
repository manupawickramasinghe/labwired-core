import assert from 'node:assert/strict';
import { test } from 'node:test';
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
