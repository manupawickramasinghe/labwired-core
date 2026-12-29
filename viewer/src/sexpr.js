// Reads the bracketed text that KiCad writes: (name value "text" (name ...))

const ESCAPES = { n: '\n', r: '\r', t: '\t' };

/** -> nested arrays of strings: ['kicad_pcb', ['version', '20260206'], ...], or null if the text is not one whole list */
export function parse(text) {
  const token = /\s*(?:([()])|"((?:[^"\\]|\\[\s\S])*)"|([^\s()"]+))/y;
  const open = [[]];
  const from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  token.lastIndex = from;
  let end = from;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    end = token.lastIndex;
    const [, bracket, quoted, word] = m;
    if (bracket === '(') open.push([]);
    else if (bracket === ')') {
      const list = open.pop();
      if (!open.length) return null; // one bracket too many
      open.at(-1).push(list);
    } else open.at(-1).push(word ?? (quoted.includes('\\') ? quoted.replace(/\\([\s\S])/g, (_, c) => ESCAPES[c] ?? c) : quoted));
  }
  const [[root, ...rest], ...unclosed] = open;
  return unclosed.length || rest.length || !Array.isArray(root) || text.slice(end).trim() ? null : root;
}

/** The lists with this name directly inside a list */
export const all = (list, name) => list.filter((x) => Array.isArray(x) && x[0] === name);
/** The first of them, or an empty list */
export const one = (list, name) => list.find((x) => Array.isArray(x) && x[0] === name) ?? [];
/** Its values as numbers */
export const numbers = (list) => list.slice(1).filter((x) => !Array.isArray(x)).map(Number);
