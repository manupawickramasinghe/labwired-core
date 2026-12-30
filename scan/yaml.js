// Reads the settings file: the small part of YAML 1.2 that it needs. Everything else is refused with its line, so that nothing
// is guessed. NO is a word here, as in YAML 1.2, and not "false" as in older readers: nets are called that.

const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'[\]{},#&*!|>%@`?-][^:#]*?|-[^\s:#][^:#]*?)\s*:(?:\s+(.*))?$/;
const NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i;
const WORDS = new Map([['true', true], ['false', false], ['null', null], ['~', null]]);
const wrong = (line, why) => new Error(`line ${line}: ${why}`);

/** Without the comment at its end. A # inside quotes or a word is no comment */
function uncommented(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if ((c === '"' || c === "'") && /^$|[\s[{,:]/.test(text[i - 1] ?? '')) quote = c;
    else if (c === '#' && /^$|\s/.test(text[i - 1] ?? '')) return text.slice(0, i);
  }
  return text;
}

function unquoted(word, line) {
  if (word[0] === "'") return word.slice(1, -1).replaceAll("''", "'");
  try { return JSON.parse(word); } catch { throw wrong(line, `${word} is not a text that can be read`); }
}

function put(map, key, value, line) {
  if (Object.hasOwn(map, key)) throw wrong(line, `"${key}" is there twice`);
  map[key] = value;
}

/** One value on one line: a word, a number, [a, b] or {a: 1} */
function valueOf(text, line) {
  let at = 0;
  const space = () => { while (text[at] === ' ') at++; };
  const word = (ends) => {
    space();
    const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/.exec(text.slice(at))?.[0];
    if (quoted) { at += quoted.length; space(); return unquoted(quoted, line); }
    const from = at;
    while (at < text.length && !ends(text[at], text[at + 1])) at++;
    const plain = text.slice(from, at).trim();
    if (!plain || /^[&*!|>%@`"'?]|^- /.test(plain)) throw wrong(line, `"${plain || text}" cannot be read here`);
    return WORDS.has(plain) ? WORDS.get(plain) : NUMBER.test(plain) ? Number(plain) : plain;
  };
  const inside = (c, next) => /[,\]}]/.test(c) || (c === ':' && /^$|\s/.test(next ?? ''));
  const any = (deep) => {
    space();
    const open = text[at];
    if (open !== '[' && open !== '{') return word(deep ? inside : () => false);
    const [close, found] = open === '[' ? [']', []] : ['}', Object.create(null)];
    for (at++, space(); text[at] !== close; space()) {
      if (at >= text.length) throw wrong(line, `a ${close} is missing. Write it on one line`);
      if (open === '[') found.push(any(true));
      else {
        const key = String(word(inside));
        if (text[at] !== ':') throw wrong(line, `"${key}" has no value`);
        at++;
        put(found, key, any(true), line);
      }
      space();
      if (text[at] === ',') at++;
      else if (text[at] !== close) throw wrong(line, `a comma or ${close} is missing`);
    }
    at++;
    return found;
  };
  const found = any(false);
  space();
  if (at < text.length) throw wrong(line, `"${text.slice(at)}" is too much`);
  return found;
}

/** -> the map in the file. Maps have no prototype, so no name in the file can mean anything special */
export function readYaml(text) {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).map((raw, i) => {
    const own = uncommented(raw).trimEnd();
    const indent = /^ */.exec(own)[0].length;
    if (own[indent] === '\t') throw wrong(i + 1, 'use spaces, not tabs');
    return { line: i + 1, indent, text: own.slice(indent) };
  }).filter((l) => l.text);
  let at = 0;
  const isItem = (l) => l.text === '-' || l.text.startsWith('- ');

  const below = (indent, orList) => {
    const next = lines[at];
    return next && (next.indent > indent || (orList && next.indent === indent && isItem(next))) ? block(next.indent) : null;
  };
  function block(indent) {
    const list = isItem(lines[at]);
    const found = list ? [] : Object.create(null);
    while (at < lines.length && lines[at].indent >= indent) {
      const now = lines[at];
      if (now.indent > indent) throw wrong(now.line, 'it starts too far to the right');
      if (isItem(now) !== list) { if (list) break; throw wrong(now.line, 'a list starts where a name was expected'); }
      if (list) {
        const rest = now.text.slice(1).trimStart();
        if (!rest) { at++; found.push(below(indent)); continue; }
        if (KEY.test(rest) || rest.startsWith('- ')) {
          // a map that starts behind the dash goes on in the lines below its first name
          lines[at] = { line: now.line, indent: indent + now.text.length - rest.length, text: rest };
          found.push(block(lines[at].indent));
        } else { at++; found.push(valueOf(rest, now.line)); }
        continue;
      }
      const [, key, value] = KEY.exec(now.text) ?? [];
      if (key === undefined) throw wrong(now.line, `"${now.text}" is not "name: value"`);
      at++;
      put(found, /^["']/.test(key) ? unquoted(key, now.line) : key, value ? valueOf(value, now.line) : below(indent, true), now.line);
    }
    return found;
  }
  if (!lines.length) return Object.create(null);
  const found = block(lines[0].indent);
  if (at < lines.length) throw wrong(lines[at].line, 'it starts too far to the left');
  if (Array.isArray(found)) throw wrong(lines[0].line, 'the file has to start with a name, such as "ignore:"');
  return found;
}
