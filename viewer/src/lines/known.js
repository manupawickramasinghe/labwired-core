// Impedances with a formula: the exact ones to test the field calculation with, the others as a second opinion. Lengths are in mm.

/** Complete elliptic integral of the first kind, by the mean of Gauss */
function K(k) {
  let [a, b] = [1, Math.sqrt(1 - k * k)];
  while (Math.abs(a - b) > 1e-15 * a) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  return Math.PI / 2 / a;
}
const other = (k) => Math.sqrt(1 - k * k);
const between = (k, er) => ((30 * Math.PI) / Math.sqrt(er)) * (K(other(k)) / K(k));

/** A thin track in the middle between two planes b apart. Exact (Cohn 1954) */
export const stripline = (w, b, er) => between(Math.tanh((Math.PI * w) / 2 / b), er);

/** Two of them beside each other, s apart: ohms of one track when both have the same voltage (even) or opposite ones (odd). Exact (Cohn 1955) */
export function striplinePair(w, s, b, er) {
  const [p, q] = [Math.tanh((Math.PI * w) / 2 / b), Math.tanh((Math.PI * (w + s)) / 2 / b)];
  return { even: between(p * q, er), odd: between(p / q, er) };
}

/** A thin track over a plane at distance h, with air above. Hammerstad and Jensen 1980, within about 0.2 % -> { ohms, eps } */
export function microstrip(w, h, er) {
  const u = w / h;
  const inAir = 59.9585 * Math.log((6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / u) ** 0.7528))) / u + Math.sqrt(1 + 4 / u ** 2));
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7;
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const eps = (er + 1) / 2 + ((er - 1) / 2) * (1 + 10 / u) ** (-a * b);
  return { ohms: inAir / Math.sqrt(eps), eps };
}

/** A thin track with ground beside it at distance g and below it at distance h. By conformal mapping, which is not exact (Ghione and Naldi 1987) -> { ohms, eps } */
export function coplanar(w, g, h, er) {
  const [a, b] = [w, w + 2 * g];
  const [k, below] = [a / b, Math.tanh((Math.PI * a) / 4 / h) / Math.tanh((Math.PI * b) / 4 / h)];
  const [top, bottom] = [K(k) / K(other(k)), K(below) / K(other(below))];
  const eps = (top + er * bottom) / (top + bottom);
  return { ohms: (60 * Math.PI) / Math.sqrt(eps) / (top + bottom), eps };
}
