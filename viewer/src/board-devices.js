// Sensors and displays on the I2C bus of a KiCad board: which chip pins they reach, at which address, and LabWired's model for them.
//
// A device is one line of the circuit, so it can be changed, removed or added by hand:
// * device U2 = bme280 sda=GPIO6 scl=GPIO7 address=0x76
import { C3, NO_CHIP } from './chips.js';
import { readValue } from './kicad-parts.js';

const strap = (pins, low, high, more) => ({ pins, low, high, ...more });
const [SDO, AD0] = [['SDO', 'SDO/ADR', 'SDO/SA0', 'ADDR'], ['AD0', 'AP_AD0', 'AD0/SDO', 'SDO', 'SDO/AD0', 'AP_SDO/AP_AD0']];
const OLED = strap(['SA0', 'D/C', 'D/C#', 'DC'], 0x3c, 0x3d);

/** [what the value or part number says, the type of LabWired's model, its address: fixed, or chosen by a pin]. The first that fits wins */
export const DEVICES = [
  [/BME280/i, 'bme280', strap(SDO, 0x76, 0x77)],
  [/BMP280/i, 'bmp280', strap(SDO, 0x76, 0x77)],
  [/BME68[08]/i, 'bme680', strap(SDO, 0x76, 0x77)],
  [/SHT30/i, 'sht30', strap(['ADDR'], 0x44, 0x45)],
  [/SHT3[15]/i, 'sht31', strap(['ADDR'], 0x44, 0x45)],
  [/SHT4\d-?A/i, 'sht40', 0x44],
  [/SHT4\d-?B/i, 'sht40', 0x45],
  [/SHT4[0135]\b/i, 'sht40', 0x44],
  [/AHT[23]\d/i, 'aht20', 0x38],
  [/DHT20/i, 'dht20', 0x38],
  [/SCD4[01]/i, 'scd41', 0x62],
  [/SGP40/i, 'sgp40', 0x59],
  [/SGP41/i, 'sgp41', 0x59],
  [/SPS30/i, 'sps30', 0x69],
  [/ENS160/i, 'ens160', strap(['MISO/ADDR', 'ADDR', 'MISO'], 0x52, 0x53)],
  [/MPU-?6050/i, 'mpu6050', strap(AD0, 0x68, 0x69)],
  [/MPU-?9250/i, 'mpu9250', strap(AD0, 0x68, 0x69)],
  [/ICM-?42688/i, 'icm42688', strap(AD0, 0x68, 0x69)],
  [/ICM-?20948/i, 'icm20948', strap(AD0, 0x68, 0x69)],
  [/BMI160/i, 'bmi160', strap([...SDO, ...AD0], 0x68, 0x69)],
  [/BMI270/i, 'bmi270', strap([...SDO, ...AD0], 0x68, 0x69)],
  [/BNO055/i, 'bno055', strap(['COM3', 'ADR'], 0x28, 0x29)],
  [/ADXL345/i, 'adxl345', strap(['SDO/ADDRESS', 'ALT_ADDRESS', 'SDO', 'SDO/ALT_ADDRESS'], 0x53, 0x1d)],
  [/BH1750/i, 'bh1750', strap(['ADDR', 'ADD'], 0x23, 0x5c)],
  [/VEML7700/i, 'veml7700', 0x10],
  [/TSL2591/i, 'tsl2591', 0x29],
  [/VL53L0/i, 'vl53l0x', 0x29],
  [/MLX90614/i, 'mlx90614', 0x5a],
  [/AS5600/i, 'as5600', 0x36],
  [/DS3231/i, 'ds3231', 0x68],
  [/TMP117/i, 'tmp117', strap(['ADD0'], 0x48, 0x49, { sda: 0x4a, scl: 0x4b })],
  [/SSD1306.*128\s*x\s*32|SSD1306.*0\.91/i, 'oled-ssd1306-128x32', OLED],
  [/SSD1306/i, 'oled-ssd1306', OLED],
  [/SSD1309/i, 'oled-ssd1309', OLED],
  [/SH1107/i, 'oled-sh1107', OLED],
];
const TYPES = new Set(DEVICES.map(([, type]) => type));
export const isDisplay = (type) => type.startsWith('oled-');

/** Known parts that stay dark, and why */
const NOT_YET = [
  [/SK9822|APA102/i, 'an LED with a chip inside that wants a clock signal too: not connected here yet'],
  [/SH1106/i, 'a display that has no model yet'],
  [/ST77\d\d|GC9A01|ILI9\d{3}|SSD16\d\d|SSD13[35]\d/i, 'a display on the SPI bus: not connected here yet'],
  [/LIS[23]DH|LSM6DS|LSM303|LSM9DS|ICM-?426[07]\d|KXTJ3|QMI8658|MMA845|QMC5883|HMC5883|MMC5/i, 'a motion sensor or compass that has no model yet'],
  [/SHTC[13]|HDC[123]\d{3}|SI70\d\d|BMP3[89]\d|BMP58\d|DPS3\d\d|LPS\d\d|HTU21|AHT10|AHT15|MS5611/i, 'a weather sensor that has no model yet'],
  [/INA2[1-6]\d|INA3221|ADS1[01]15|MCP3\d{3}/i, 'a measuring chip: its model cannot read the voltages of this circuit yet'],
  [/OLED/i, 'a display, but the board does not say which kind'],
];

const short = (name) => name?.toUpperCase().replace(/[~{}\s]/g, '') ?? '';
const isSda = (name) => /^(SDA|SDI)([/_]|$)|[/_]SDA([/_]|$)/.test(name);
const isScl = (name) => /^(SCL|SCK|SCLK)([/_]|$)|[/_]SCL([/_]|$)/.test(name);
const hex = (address) => `0x${address.toString(16).toUpperCase().padStart(2, '0')}`;
/** The name of a part as a device in the circuit */
export const idOf = ({ ref }) => ref.replace(/\W/g, '_');
const saysPart = (part) => `${part.value} ${part.fields.MPN ?? ''} ${part.footprint.replace(/^[^:]*:/, '')}`;
/** Is this part a display that the 3D board can show a picture on? */
export const mayShow = (part) => /OLED|SSD130\d|SH110\d/i.test(saysPart(part));

/**
 * board: from readBoard(). from circuitFromBoard(): text, left, and wired: Map(net -> 'GPIO6', '3V3', 'GND' or 'EN')
 * -> { lines: [text for the circuit], left: what is still not simulated }
 */
export function devicesOf(board, { text, left, wired, kind = C3 }) {
  const fitted = board.parts.filter((p) => !left.some((l) => l.ref === p.ref && !l.fitted));
  const resistors = fitted.filter((p) => /^R\d/i.test(p.ref) && p.pads.length === 2)
    .map((p) => ({ nets: p.pads.map((pad) => pad.net), ohms: readValue(p.value) })).filter((r) => r.ohms !== null);
  const beyond = (net, most) => resistors.filter((r) => r.nets.includes(net) && r.ohms <= most).map((r) => r.nets.find((n) => n !== net));
  const isLow = (net) => wired.get(net) === 'GND' || /^\/?GND$/i.test(net ?? '');
  const isHigh = (net) => wired.get(net) === '3V3' || /^\/?\+?(3V3|3\.3V|VCC|VDD|VDDIO)$/i.test(net ?? '');
  /** The chip's pin on a net, also behind a small resistor in the line */
  const gpio = (net) => (net ? [net, ...beyond(net, 1000)] : []).map((n) => wired.get(n)).find((pin) => /^GPIO/.test(pin));

  const lines = [];
  const reasons = new Map();
  for (const { ref } of left.filter((l) => l.fitted)) {
    const part = fitted.find((p) => p.ref === ref);
    if (!part) continue;
    const said = saysPart(part);
    const id = idOf(part);
    const [, type, address] = DEVICES.find(([name]) => name.test(said)) ?? [];
    const why = type ? undefined : NOT_YET.find(([name]) => name.test(said))?.[1];
    if (!type && !why) continue;
    // the names of its pins, else of the nets on them, as on a plug-in module
    const find = (is) => part.pads.find((p) => is(short(p.name))) ?? part.pads.find((p) => !p.name && is(short(p.net?.replace(/^.*\//, ''))));
    if (kind !== C3) {
      reasons.set(ref, kind === NO_CHIP ? 'sensors and displays are simulated together with a program only' : `sensors and displays work with the ESP32-C3 only for now, not with the ${kind.name}`);
      continue;
    }
    const [sda, scl] = [find(isSda), find(isScl)].map((pad) => ({ net: pad?.net, pin: gpio(pad?.net) }));
    if (why) {
      reasons.set(ref, mayShow(part) && sda.pin && scl.pin ? `${why}. If it is an SSD1306, add this line to the circuit: * device ${id} = oled-ssd1306 sda=${sda.pin} scl=${scl.pin}` : why);
      continue;
    }
    const select = part.pads.find((p) => /(^|[_/])(CSB?|NCS|CSN|CS#)([/_]|$)/.test(short(p.name)));
    if (select && gpio(select.net)) reasons.set(ref, 'connected by SPI: only sensors and displays on the I2C bus are simulated');
    else if (!sda.net || !scl.net) reasons.set(ref, 'its pins SDA and SCL are not known');
    else if (!sda.pin || !scl.pin) reasons.set(ref, `${[!sda.pin && 'SDA', !scl.pin && 'SCL'].filter(Boolean).join(' and ')} not connected to a pin of the chip`);
    if (reasons.has(ref)) continue;

    const notes = [];
    let at = address;
    if (typeof address === 'object') {
      const net = part.pads.find((p) => address.pins.includes(short(p.name)))?.net;
      const near = net ? [net, ...beyond(net, 1e5)] : [];
      at = near.some(isLow) ? address.low : near.some(isHigh) ? address.high : net && net === sda.net ? address.sda : net && net === scl.net ? address.scl : undefined;
      if (at === undefined) {
        at = address.low;
        notes.push(`* The board does not say the address of ${ref}, so the usual one is taken`);
      }
    }
    lines.push(...notes, `* device ${id} = ${type} sda=${sda.pin} scl=${scl.pin} address=${hex(at)}`);
  }
  // a board with nothing but sensors is a circuit too
  if (lines.length && !/^[a-z]/im.test(text)) lines.push('V3V3 3V3 0 3.3');
  return {
    lines,
    left: left.filter((l) => !lines.some((line) => line.startsWith(`* device ${idOf(l)} = `))).map((l) => (reasons.has(l.ref) ? { ...l, why: reasons.get(l.ref) } : l)),
  };
}

/**
 * The devices that a circuit names, one a line. lines: of the circuit. pins: the GPIOs that a circuit can use
 * -> [{ id, type, sda, scl: 'GPIO6', address }]
 */
export function readDevices(lines, pins) {
  const devices = [];
  lines.forEach((line, i) => {
    const refuse = (why) => { throw new Error(`Line ${i + 1}: ${why}`); };
    const [, id, type, rest] = /^\*\s*device\s+(\S+)\s*=\s*(\S+)\s*(.*)$/i.exec(line) ?? [];
    if (!id) return;
    if (!TYPES.has(type.toLowerCase())) refuse(`"${type}" is not a sensor or display that is known here. Known are ${[...TYPES].join(', ')}.`);
    if (devices.some((d) => d.id === id)) refuse(`there are two devices called ${id}.`);
    const said = Object.fromEntries(rest.split(/\s+/).filter(Boolean).map((word) => word.toLowerCase().split('=')));
    const [sda, scl] = ['sda', 'scl'].map((name) => {
      const gpio = /^(?:gpio|io)(\d+)$/.exec(said[name] ?? '');
      if (!gpio || !pins.includes(Number(gpio[1]))) refuse(`say which pin of the chip is ${name.toUpperCase()}, such as ${name}=GPIO6.`);
      return `GPIO${Number(gpio[1])}`;
    });
    if (sda === scl) refuse('SDA and SCL need two different pins.');
    const usual = DEVICES.find(([, t]) => t === type.toLowerCase())[2];
    const address = said.address === undefined ? usual.low ?? usual : Number(said.address);
    if (!Number.isInteger(address) || address < 0x08 || address > 0x77) refuse('an I2C address is a number from 0x08 to 0x77.');
    devices.push({ id, type: type.toLowerCase(), sda, scl, address });
  });
  return devices;
}

/** For the simulator's description of the system */
export const externalDevices = (devices) => devices.map(({ id, type, sda, scl, address }) => ({ id, type, connection: 'i2c0', route: { sda, scl }, config: { i2c_address: address } }));

/** What can be set on a device, from LabWired's own description of it -> [{ key, label, unit, min, max, value }] */
export function inputsOf(description) {
  const field = (line, name) => new RegExp(`[{,]\\s*${name}:\\s*("[^"]*"|'[^']*'|[^,}]+)`).exec(line)?.[1].trim().replace(/^["']|["']$/g, '');
  const from = description.indexOf('\n  inputs:');
  if (from === -1) return [];
  const found = [];
  for (const line of description.slice(from + 1).split('\n').slice(1)) {
    if (/^ {0,3}\S/.test(line)) break;
    if (!/^\s*-\s*\{\s*key:/.test(line)) continue;
    const [min, max, value] = ['min', 'max', 'default'].map((name) => Number(field(line, name)));
    found.push({ key: field(line, 'key'), label: field(line, 'label'), unit: field(line, 'unit') === 'C' ? '°C' : field(line, 'unit') ?? '', min, max, value: Number.isFinite(value) ? value : Math.min(Math.max(25, min), max) });
  }
  return found;
}

/** Where a device is, in words */
export const deviceNote = ({ sda, scl, address }) => `SDA on ${sda}, SCL on ${scl}, address ${hex(address)}.`;

/**
 * The lines of the bus that no resistor of 1 k to 100 k pulls up. The simulator takes them as pulled up, so this is all there is to warn with.
 * elements, pins, supply: from readCircuit(). number: reads a SPICE value -> ['SCL (GPIO7)']
 */
export function withoutPullUp(devices, { elements, pins, supply }, number) {
  const parts = [...elements.values()];
  const fed = new Set([supply, ...parts.filter(([name]) => /^V/i.test(name)).map((words) => words[1]), ...parts.filter(([name]) => /^X/i.test(name)).map((words) => words[2])].filter(Boolean).map((node) => node.toLowerCase()));
  const pulled = (pin) => {
    const node = pins.get(Number(pin.slice(4)))?.toLowerCase();
    return parts.some(([name, a = '', b = '', value]) => {
      const ends = [a.toLowerCase(), b.toLowerCase()];
      return /^R/i.test(name) && ends.includes(node) && ends.some((end) => fed.has(end)) && number(value) >= 1000 && number(value) <= 1e5;
    });
  };
  const lines = new Map(devices.flatMap(({ sda, scl }) => [[sda, `SDA (${sda})`], [scl, `SCL (${scl})`]]));
  return [...lines].filter(([pin]) => !pulled(pin)).map(([, said]) => said);
}
