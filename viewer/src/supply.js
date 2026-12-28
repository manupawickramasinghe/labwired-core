/** What the supply does to the chip, in words */
export function supplyText({ vdd_volts: volts, held_in_reset: held, reset_volts: limit, brown_out_resets: brownOuts, power_on_resets: starts }) {
  const again = brownOuts + Math.max(0, starts - 1);
  const count = again ? ` Restarted ${again === 1 ? 'once' : `${again} times`} by its supply.` : '';
  if (held) return `Held in reset: ${volts.toFixed(2)} V is below about ${limit} V.${count}`;
  if (volts < 3) return `Running, but the datasheet asks for at least 3.0 V.${count}`;
  return `Running.${count}`;
}
