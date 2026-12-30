// What the name of a net says about its voltage. A name that does not say it clearly gives no number.

const HIGHEST = 60; // V: a larger number in a name is a rating or a part number

/** Signals about a supply, not the supply itself: 5V_EN, 3V3_PG, VBUS_DET */
const SIGNAL = /^(N?EN\d?|ENA(BLE)?|PG|PGOOD|PWRGD|GOOD|OK|FB|SENSE|SNS|DET(ECT)?|MON(ITOR)?|MEAS|CTRL|CTL|ADC|DIV|LED|FLT|FAULT|N?FLG|STAT|N?INT|N?RST|RESET|GATE|G|SEL|N?CS|TX|RX|SDA|SCL|SCK|MOSI|MISO|CLK|DATA|D[PNM]|TOL(ERANT)?|K|A\d|ON|OFF|N?SHDN)$/i;
/** What may stand before the volts: VCC_3V3, P5V, USB_5V. After other words it is a signal, such as SDA_3V3 */
const BEFORE = /^([+-]|P|V|N|(VCC|VDD|VDDA|VCCA|AVDD|DVDD|AVCC|VCCIO|VDDIO|VIN|VOUT|VO|VSYS|SYS|VREG|LDO|BUCK|BOOST|DC|DCIN|PWR|POWER|SUPPLY|RAIL|MAIN|USB|VUSB|VBUS|BUS|BAT|VBAT|BATT|EXT|ISO|MCU|IO|SW|INPUT|IN)_?)?$/i;
const USB = /^(VBUS|VUSB|USB_?VBUS|VBUS_?USB|USB_?VCC|VCC_?USB|USB_?PWR|USB_?POWER)(?=_|\d?$)/i;
const SUPPLY = /^\+?(VIN|VCC|VDD|VDDA|VCCA|AVDD|DVDD|AVCC|VCCIO|VDDIO|VBAT|VBATT|V?BATT?[+-]?|BATT?ERY|VSYS|VM|VMOT(OR)?|VS|V\+|V-|VEE|VPP|VDC|DC_?IN|DC\+|PWR|PWR_?IN|POWER|VPWR|VSUPPLY|PVIN|PVCC|PVDD|VOUT|VEXT|VRAW|RAW|VLED|VREF|HV|VCORE|VINT|VPOWER)(?=[_\d]|$)/i;

/** '/power/+5V' -> '+5V'. null for a net that KiCad named itself, after one of its pads */
const own = (net) => (!net || /^(unconnected-|Net-\(|no_connect)/i.test(net.replace(/^.*\//, '')) || /^(unconnected-|Net-\()/i.test(net) ? null : net.replace(/^.*\//, '').replace(/[~{}]/g, '').trim());
const isSignal = (words) => words.split(/[_\-\s.]+/).some((word) => SIGNAL.test(word));

/** The volts that the name of a net promises: '+5V', 'VCC_3V3', '3.3VA', '-12V', 'VBUS' -> number, or null */
export function voltsOfNet(net) {
  const name = own(net);
  if (!name) return null;
  if (USB.test(name) && !/\d+V|\d+\.\d+/i.test(name)) return isSignal(name.replace(USB, '')) ? null : 5;
  const found = [...name.matchAll(/(\d{1,2})(?:[.,](\d{1,2})V|V(\d{1,2})?)(?![\d.])/gi)];
  if (found.length !== 1) return null; // none, or two that disagree
  const [{ 0: text, 1: whole, 2: point, 3: after, index }] = found;
  const [before, rest] = [name.slice(0, index), name.slice(index + text.length)];
  if (!BEFORE.test(before) || isSignal(rest)) return null;
  const volts = Number(`${whole}.${point ?? after ?? 0}`);
  if (!volts || volts > HIGHEST) return null;
  return before.startsWith('-') || /^N$/i.test(before) ? -volts : volts;
}

/** Is it a supply by its name, although the name does not say how many volts? 'VIN', 'VBAT', 'VCC' */
export function isSupplyName(net) {
  const name = own(net);
  return Boolean(name) && voltsOfNet(net) === null && SUPPLY.test(name) && !isSignal(name.replace(SUPPLY, ''));
}

/** The volts in the value of a connector or battery: '12V', 'DC 12V IN'. Not of part numbers or ratings */
export function voltsSaid(value) {
  const said = /^(?:(?:DC|POWER|INPUT|SUPPLY|PWR|VIN|IN)[\s_-]*)*\+?(\d{1,2}(?:\.\d+)?)\s?V(?:DC)?(?:[\s_-]*(?:DC|IN|INPUT|POWER|SUPPLY|PWR|JACK))*$/i.exec(value.trim())?.[1];
  const volts = Number(said ?? 0);
  return volts > 0 && volts <= HIGHEST ? volts : null;
}
