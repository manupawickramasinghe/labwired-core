/** What the supply does to the chip, in words. enable: its EN pin is connected too, and does the same */
export function supplyText({ vdd_volts: volts, held_in_reset: held, reset_volts: limit, brown_out_resets: brownOuts, power_on_resets: starts }, enable = false) {
  const again = brownOuts + Math.max(0, starts - 1);
  const count = again ? ` Restarted ${again === 1 ? 'once' : `${again} times`} ${enable ? 'by its supply or its EN pin' : 'by its supply'}.` : '';
  if (held && enable) return `Held in reset: its EN pin is low, or its supply is below about ${limit} V.${count}`;
  if (held) return `Held in reset: ${volts.toFixed(2)} V is below about ${limit} V.${count}`;
  if (volts < 3) return `Running, but the datasheet asks for at least 3.0 V.${count}`;
  return `Running.${count}`;
}
