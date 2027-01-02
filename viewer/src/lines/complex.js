// The little arithmetic with complex numbers that lines need. A number is [real, imaginary].
export const add = (...list) => list.reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
export const sub = ([a, b], [c, d]) => [a - c, b - d];
export const mul = (...list) => list.reduce(([a, b], [c, d]) => [a * c - b * d, a * d + b * c], [1, 0]);
export const div = ([a, b], [c, d]) => { const m = c * c + d * d; return [(a * c + b * d) / m, (b * c - a * d) / m]; };
export const abs = ([a, b]) => Math.hypot(a, b);
export const cosh = ([a, b]) => [Math.cosh(a) * Math.cos(b), Math.sinh(a) * Math.sin(b)];
export const sinh = ([a, b]) => [Math.sinh(a) * Math.cos(b), Math.cosh(a) * Math.sin(b)];
