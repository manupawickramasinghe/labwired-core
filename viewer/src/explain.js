// The longer explanations. An info button shows them, and Messages lists those that say how far a result can be trusted.
import { RESULTS } from './result-kinds.js';

export const EXPLAIN = {
  devices: 'Made up here, and handed to the program over I2C as the real part would. They always count as powered.',
  strips: 'Each LED shows the last colour that it was sent. Their own current is not simulated: at full white one LED takes up to about 60 mA.',
  copper: 'The highest resistance between two pads of a net, and what the net loses now: an estimate from the board file, for steady current in copper at 20 °C, averaged over the last period. Solder is left out, and so is copper that is warm or thinner than it should be. What you connected counts as on the net\'s connector: the first line on its first pin, the next on its next. The warming is a rule of thumb (IPC-2221) for one long track in still air. This cannot show that a board is safe.',
  temperature: RESULTS['parts-temperature'].about,
  limits: 'Limits from the ESP32-C3 datasheet. Protection inside the chip is not simulated, so a weak source may do less harm than it seems.',
};
