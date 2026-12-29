// Files from a .zip or a folder on this computer, in the same form as those of a repository: { name, files, read }.

export const LARGEST = 64 * 1024 * 1024;
const LFS = 'version https://git-lfs.github.com/spec/';
const [END, ENTRY, LOCAL] = [0x06054b50, 0x02014b50, 0x04034b50];

/** Read a stream, but not without end. only: stop after so many bytes; most: refuse more than that */
export async function take(stream, { most = LARGEST, only = Infinity } = {}) {
  const reader = stream.getReader();
  const pieces = [];
  let size = 0;
  while (size < only) {
    const { done, value } = await reader.read();
    if (done) break;
    pieces.push(value);
    size += value.length;
    if (size > most) {
      reader.cancel().catch(() => {});
      throw new Error(`This file is larger than ${most / 1024 / 1024} MB.`);
    }
  }
  if (size >= only) reader.cancel().catch(() => {});
  const all = new Uint8Array(await new Blob(pieces).arrayBuffer());
  if (new TextDecoder().decode(all.subarray(0, LFS.length)) === LFS) throw new Error('The repository holds only a note in place of this file, because the file itself is kept in Git LFS. Download it from GitHub and open it here.');
  return all.subarray(0, only);
}

const viewOf = async (blob) => new DataView(await blob.arrayBuffer());

/** The list of files is at the end of a .zip. Files are unpacked only when they are read */
export async function openZip(file) {
  const damaged = () => new Error(`${file.name}: This .zip file is damaged or of a kind that this page cannot read.`);
  const tailAt = Math.max(0, file.size - 65_557); // a comment of up to 64 KB can follow
  const tail = await viewOf(file.slice(tailAt));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end -= 1;
  if (end < 0) throw damaged();
  const at = tail.getUint32(end + 16, true);
  const list = await viewOf(file.slice(at, at + tail.getUint32(end + 12, true)));
  const entries = new Map();
  try {
    for (let i = 0, n = tail.getUint16(end + 10, true); n > 0; n -= 1) {
      if (list.getUint32(i, true) !== ENTRY) throw damaged();
      const [name, extra, comment] = [28, 30, 32].map((o) => list.getUint16(i + o, true));
      const path = new TextDecoder().decode(new Uint8Array(list.buffer, i + 46, name));
      if (!path.endsWith('/')) entries.set(path, { locked: list.getUint16(i + 8, true) & 1, method: list.getUint16(i + 10, true), packed: list.getUint32(i + 20, true), size: list.getUint32(i + 24, true), at: list.getUint32(i + 42, true) });
      i += 46 + name + extra + comment;
    }
  } catch {
    throw damaged();
  }
  return {
    name: file.name,
    files: [...entries].map(([path, { size }]) => ({ path, size })),
    async read(path, limits) {
      const { locked, method, packed, at: start } = entries.get(path);
      if (locked) throw new Error('This .zip file has a password.');
      const head = await viewOf(file.slice(start, start + 30));
      if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL || ![0, 8].includes(method)) throw damaged();
      const from = start + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const data = file.slice(from, from + packed).stream();
      try {
        return await take(method ? data.pipeThrough(new DecompressionStream('deflate-raw')) : data, limits);
      } catch (error) {
        throw error instanceof TypeError ? damaged() : error;
      }
    },
  };
}

/** list: what a folder picker gives */
export function openFolder(list) {
  const files = new Map([...list].map((f) => [f.webkitRelativePath || f.name, f]));
  return {
    name: [...files.keys()][0]?.split('/')[0] ?? 'folder',
    files: [...files].map(([path, { size }]) => ({ path, size })),
    read: (path, limits) => take(files.get(path).stream(), limits),
  };
}
