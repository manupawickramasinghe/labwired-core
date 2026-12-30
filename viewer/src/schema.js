// A small part of JSON Schema: enough to check what an agent sends, and what it gets back.

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const isA = (type, v) => (type === 'integer' ? Number.isInteger(v) : type === 'number' ? Number.isFinite(v) : kindOf(v) === type);
const WORDS = { object: 'an object', array: 'a list', string: 'a text', number: 'a number', integer: 'a whole number', boolean: 'true or false', null: 'null' };
const shown = (v) => { const said = JSON.stringify(v) ?? String(v); return said.length > 60 ? `${said.slice(0, 60)}…` : said; };
const orOf = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words.at(-1)}` : words.join(''));

/** What is wrong with a value, in sentences without a full stop: ['"ms" must be a number, not "fast"']. Empty if it fits */
export function mistakes(schema, value, name = '') {
  const it = name ? `"${name}"` : 'the whole';
  const types = [schema.type ?? []].flat();
  if (types.length && !types.some((type) => isA(type, value))) return [`${it} must be ${orOf(types.map((t) => WORDS[t]))}, not ${shown(value)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${it} must be ${orOf(schema.enum.map((v) => JSON.stringify(v)))}, not ${shown(value)}`];
  if (typeof value === 'number') {
    if (value < schema.minimum || value <= schema.exclusiveMinimum) return [`${it} must be ${schema.minimum === undefined ? `more than ${schema.exclusiveMinimum}` : `at least ${schema.minimum}`}, not ${value}`];
    if (value > schema.maximum) return [`${it} must be at most ${schema.maximum}, not ${value}`];
  }
  if (Array.isArray(value)) {
    if (value.length < schema.minItems) return [`${it} needs at least ${schema.minItems}`];
    if (value.length > schema.maxItems) return [`${it} takes at most ${schema.maxItems}, not ${value.length}`];
    return schema.items ? value.flatMap((item, i) => mistakes(schema.items, item, `${name}[${i}]`)) : [];
  }
  if (kindOf(value) !== 'object' || !schema.properties) return [];
  const inside = (key) => (name ? `${name}.${key}` : key);
  const own = Object.keys(schema.properties);
  return [
    ...(schema.required ?? []).filter((key) => value[key] === undefined).map((key) => `"${inside(key)}" is missing${schema.properties[key]?.description ? ` (${schema.properties[key].description})` : ''}`),
    ...Object.keys(value).filter((key) => schema.additionalProperties === false && !own.includes(key)).map((key) => `there is no "${inside(key)}" here, only ${own.join(', ') || 'nothing'}`),
    ...own.filter((key) => value[key] !== undefined).flatMap((key) => mistakes(schema.properties[key], value[key], inside(key))),
  ];
}

/** Puts right what agents often send: "300" for 300 and the other way round, "true" for true, one thing for a list of one, a list as JSON text, null for nothing */
export function lenient(schema, value) {
  const types = [schema.type ?? []].flat();
  let v = value;
  if (typeof v === 'string' && !types.includes('string')) {
    if (types.includes('number') || types.includes('integer')) v = v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v;
    else if (types.includes('boolean')) v = { true: true, false: false }[v.toLowerCase()] ?? v;
    else if (/^\s*[[{]/.test(v)) try { v = JSON.parse(v); } catch { /* it stays a text, and is refused as one */ }
  }
  if (typeof v === 'number' && types.includes('string')) v = String(v); // pad 3
  if (types.includes('array') && v !== undefined && v !== null && !Array.isArray(v)) v = [v];
  if (Array.isArray(v)) return schema.items ? v.map((item) => lenient(schema.items, item)) : v;
  if (kindOf(v) !== 'object' || !schema.properties) return v;
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([key, x]) => [key, schema.properties[key] ? lenient(schema.properties[key], x) : x]));
}
