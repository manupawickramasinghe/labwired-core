// Finds and fetches files of public GitHub repositories. No account and no token: GitHub lets any page read these two hosts.
// Links and addresses come from anyone, so every piece of them is checked before it goes into a request.
import { LARGEST, take } from './files.js';

const API = 'https://api.github.com/repos';
const RAW = 'https://raw.githubusercontent.com';
const COMMIT = /^[0-9a-f]{40}$/;
const OWNER = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const REPO = /^(?!\.{1,2}$)[\w.-]{1,100}$/;
const HOW = 'Use a link such as https://github.com/owner/repository.';
const BRANCH_PARTS = 4; // a branch name can contain slashes: how many to try

const wrong = (why) => new Error(`${why} ${HOW}`);
const goodPath = (parts) => parts.length < 50 && parts.every((p) => p && p !== '.' && p !== '..' && p.length < 256 && !/[\p{Cc}\\]/u.test(p));
const encoded = (path) => path.split('/').map(encodeURIComponent).join('/');

function repository(owner = '', repo = '') {
  const name = repo.replace(/\.git$/, '');
  if (!OWNER.test(owner) || !REPO.test(name)) throw wrong('This is not the name of a GitHub repository.');
  return { owner, repo: name };
}

/** What people paste -> { owner, repo, rest }. rest: the branch and the path in one, because a link does not say where the one ends */
export function parseLink(text) {
  const link = text.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com(?=\/)/i, '');
  if (/^[a-z][a-z\d+.-]*:|^[^/\s]+@/i.test(link)) throw wrong('Only public repositories on GitHub can be imported.');
  let parts;
  try {
    // a name such as "a#b" is written a%23b in a link, so what follows # or ? is not part of the path
    parts = link.replace(/[?#].*$/s, '').replace(/^\/|\/+$/g, '').split('/').map(decodeURIComponent);
  } catch {
    throw wrong('This link is damaged.');
  }
  const [owner, repo, kind, ...rest] = parts;
  const found = repository(owner, repo);
  if (kind === undefined) return { ...found, rest: [] };
  if (!['tree', 'blob', 'raw'].includes(kind)) throw wrong('This link does not lead to the files of a repository.');
  if (!rest.length || !goodPath(rest)) throw wrong('This link is damaged.');
  return { ...found, rest };
}

/** "owner/repo/path@commit", as in the address of this page -> { owner, repo, path, commit } */
export function parsePlace(text) {
  const [, whole, commit] = /^(.*)@([^@/]*)$/s.exec(text) ?? [];
  const [owner, repo, ...path] = (whole ?? '').split('/');
  if (text.length > 2000 || !COMMIT.test(commit) || !path.length || !goodPath(path)) throw new Error('The address of this import is damaged, so nothing was fetched.');
  return { ...repository(owner, repo), path: path.join('/'), commit };
}
const placeText = ({ owner, repo, path, commit }) => `${owner}/${repo}/${path}@${commit}`;

/** The address that opens the same files again. hw, fw: { owner, repo, path, commit } */
export const addressOf = (places) => `#/import?${Object.entries(places).filter(([, p]) => p)
  .map(([key, p]) => `${key}=${encodeURIComponent(placeText(p)).replaceAll('%2F', '/').replaceAll('%40', '@')}`).join('&')}`;

/** The other way round. Throws if anything in it is not as addressOf writes it */
export function readAddress(hash) {
  const said = new URLSearchParams(hash.replace(/^[^?]*\?/, ''));
  const [hw, fw] = ['hw', 'fw'].map((key) => (said.has(key) ? parsePlace(said.get(key)) : undefined));
  if (!hw && !fw) throw new Error('The address of this import is damaged, so nothing was fetched.');
  return { hw, fw };
}

export const nameOf = ({ owner, repo }) => `${owner}/${repo}`;
export const pageOf = ({ owner, repo, commit, path }, kind = 'blob') => `https://github.com/${owner}/${repo}${commit ? `/${kind}/${commit}${path ? `/${encoded(path)}` : ''}` : ''}`;

async function ask(url, options) {
  try {
    return await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', ...options });
  } catch {
    throw new Error('GitHub cannot be reached. Check your internet connection and try again.');
  }
}

async function api(place, what, accept = 'application/vnd.github+json') {
  const reply = await ask(`${API}/${nameOf(place)}/${what}`, { headers: { Accept: accept } });
  if (reply.ok) return reply;
  if (reply.headers.get('x-ratelimit-remaining') === '0' || reply.status === 429) {
    const until = Number(reply.headers.get('x-ratelimit-reset')) * 1000;
    const when = until ? `after ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'later';
    throw new Error(`GitHub answers only 60 questions an hour without an account, and they are used up. Try again ${when}, or download the repository from GitHub as a .zip file and open that here.`);
  }
  throw Object.assign(new Error(`GitHub did not answer as expected (${reply.status}). Try again later.`), { status: reply.status });
}

/** Which commit is meant, and which part of the link is the path */
async function findCommit(place) {
  const { rest } = place;
  if (COMMIT.test(rest[0])) return { commit: rest[0], path: rest.slice(1).join('/') };
  for (let n = Math.min(rest.length, 1); n <= Math.min(rest.length, BRANCH_PARTS); n += 1) {
    try {
      const reply = await api(place, `commits/${encoded(rest.slice(0, n).join('/') || 'HEAD')}`, 'application/vnd.github.sha');
      const commit = (await reply.text()).trim();
      if (!COMMIT.test(commit)) throw new Error('GitHub did not answer as expected. Try again later.');
      return { commit, path: rest.slice(n).join('/') };
    } catch (error) {
      if (error.status === 404) throw new Error(`GitHub has no public repository ${nameOf(place)}. The name may be wrong, or it is private.`);
      if (error.status === 409) throw new Error(`The repository ${nameOf(place)} is empty.`);
      if (error.status !== 422) throw error;
    }
  }
  throw new Error(`The branch in this link was not found in ${nameOf(place)}.`);
}

async function tree(place, folder) {
  const answer = await (await api(place, `git/trees/${place.commit}${folder ? `:${encoded(folder)}` : ''}?recursive=1`)).json();
  return {
    cut: Boolean(answer.truncated),
    files: answer.tree.filter((f) => f.type === 'blob' && goodPath(f.path.split('/'))).map(({ path, size }) => ({ path: folder ? `${folder}/${path}` : path, size })),
  };
}

/** One file. only: stop after so many bytes */
export async function readFile(place, { most = LARGEST, only } = {}) {
  const reply = await ask(`${RAW}/${nameOf(place)}/${place.commit}/${encoded(place.path)}`);
  if (reply.status === 404) throw new Error(`${place.path} was not found in ${nameOf(place)}.`);
  if (!reply.ok) throw new Error(`GitHub did not send ${place.path} (${reply.status}). Try again later.`);
  try {
    return await take(reply.body, { most, only });
  } catch (error) {
    throw error instanceof TypeError ? new Error('The connection to GitHub broke off. Try again.') : error;
  }
}

/**
 * The files of a repository at one commit. Asks GitHub two questions, or one if the link names a commit.
 * -> { name, place, path, cut, files: [{ path, size }], read(path, limits) }. path: what the link points to; cut: the list is not complete
 */
export async function openRepository(link) {
  const { rest, ...repo } = parseLink(link);
  const { commit, path } = await findCommit({ ...repo, rest });
  const place = { ...repo, commit };
  let found = await tree(place);
  if (found.cut && path) {
    // too many files for one answer, but the folder in the link may fit
    found = await tree(place, path).catch((error) => { if (error.status === undefined) throw error; return found; });
  }
  return { name: nameOf(place), place, path, ...found, read: (file, limits) => readFile({ ...place, path: file }, limits) };
}

/** What the authors offer as a download with their latest release that has a program, or else a .zip. This page cannot fetch those: GitHub lets other pages read only the files in a repository */
export async function downloads(place) {
  const releases = await (await api(place, 'releases?per_page=5')).json();
  const from = (kind) => releases.map((r) => r.assets.filter((a) => kind.test(a.name) && a.browser_download_url.startsWith('https://github.com/'))).find((a) => a.length) ?? [];
  const programs = from(/\.(bin|elf)$/i);
  return (programs.length ? programs : from(/\.zip$/i)).map((a) => ({ name: a.name, url: a.browser_download_url }))
    .sort((a, b) => /c3|merged|factory/i.test(b.name) - /c3|merged|factory/i.test(a.name));
}
