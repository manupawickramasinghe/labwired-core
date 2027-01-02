// Converts older KiCad and foreign PCB files by running KiCad's command-line program as a separate process.
// KiCad is GPL-3.0 and stays strictly external: no KiCad code is linked or copied.
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { convertArgs, detectEdaFormat, isInPlaceUpgrade } from '../src/eda-formats.js';

export const DEFAULT_TIMEOUT_SECONDS = 120;
const HEAD_BYTES = 65536;
const MOST_SAID = 100_000;

const notChecked = (why) => ({ ok: false, notChecked: { check: 'convert', why, important: true } });

function readHead(path) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(HEAD_BYTES);
    const n = readSync(fd, buf, 0, HEAD_BYTES, 0);
    return new Uint8Array(buf.buffer, buf.byteOffset, n);
  } finally {
    closeSync(fd);
  }
}

function run(program, args, seconds) {
  const ms = Math.max(1, Math.round(seconds * 1000));
  return new Promise((done) => {
    let said = '';
    let late = false;
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(answer);
    };
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      late = true;
      child.kill('SIGKILL');
    }, ms);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => { said = (said + chunk).slice(-MOST_SAID); });
    }
    child.on('error', (error) => finish({
      why: error.code === 'ENOENT'
        ? `KiCad's ${basename(program)} was not found. Install KiCad 10, or set KICAD_CLI to its kicad-cli`
        : `KiCad could not be started: ${error.message}`,
    }));
    child.on('close', (code) => {
      if (late) return finish({ why: `kicad-cli took longer than ${seconds} s and was stopped` });
      if (code !== 0) return finish({ why: `kicad-cli exited with code ${code}: ${said.trim().split('\n').at(-1) || 'it said nothing'}` });
      finish({ said });
    });
  });
}

function looksLikeKicadBoard(path) {
  try {
    if (lstatSync(path).isSymbolicLink()) return false;
    const head = readHead(path);
    if (!head.length) return false;
    const text = new TextDecoder('utf8', { fatal: false }).decode(head.subarray(0, 1024));
    return /^\uFEFF?\s*\(kicad_pcb\b/.test(text);
  } catch {
    return false;
  }
}

/**
 * Converts an older KiCad or foreign PCB file to KiCad 10 `.kicad_pcb` via external `kicad-cli`.
 * Refuses symlinks and never modifies the input file.
 *
 * Options:
 * - program: executable path (default: KICAD_CLI env var or 'kicad-cli')
 * - seconds: timeout in seconds (default: DEFAULT_TIMEOUT_SECONDS)
 * - outDir: optional directory to place the converted .kicad_pcb (otherwise a temp dir is returned with cleanup())
 *
 * Returns { ok: true, path, format, warnings, cleanup? } or { ok: false, notChecked: { check: 'convert', why, important: true } }.
 */
export async function convertBoard(inputPath, { program = process.env.KICAD_CLI || 'kicad-cli', seconds = DEFAULT_TIMEOUT_SECONDS, outDir } = {}) {
  if (!inputPath || typeof inputPath !== 'string') return notChecked('no input file path was given');
  if (!Number.isFinite(seconds) || seconds <= 0) return notChecked('timeout must be a positive number of seconds');

  const absInput = resolve(inputPath);
  let stat;
  try {
    stat = lstatSync(absInput);
  } catch (error) {
    return notChecked(`cannot read ${absInput}: ${error.message}`);
  }
  if (stat.isSymbolicLink()) return notChecked(`refusing to convert symbolic link ${absInput}`);
  if (!stat.isFile()) return notChecked(`${absInput} is not a regular file`);

  let head;
  try {
    head = readHead(absInput);
  } catch (error) {
    return notChecked(`cannot read ${absInput}: ${error.message}`);
  }

  const format = detectEdaFormat(basename(absInput), head);
  if (!format) return notChecked(`${basename(absInput)} is not a recognised older KiCad or foreign EDA board`);
  if (!format.command) return notChecked(`${basename(absInput)} is ${format.label}, which cannot be converted as a PCB; open or import the project in KiCad and use its .kicad_pcb file`);

  const stem = basename(absInput).replace(/\.[^.]*$/, '') || 'board';
  const outName = `${stem}.kicad_pcb`;

  let targetPath = null;
  if (outDir !== undefined) {
    const absOutDir = resolve(outDir);
    if (existsSync(absOutDir) && lstatSync(absOutDir).isSymbolicLink()) return notChecked(`refusing to write into symbolic link directory ${absOutDir}`);
    targetPath = join(absOutDir, outName);
    if (targetPath === absInput) targetPath = join(absOutDir, `${stem}.kicad10.kicad_pcb`);
    if (existsSync(targetPath) && lstatSync(targetPath).isSymbolicLink()) return notChecked(`refusing to overwrite symbolic link ${targetPath}`);
  }

  const stagingDir = mkdtempSync(join(tmpdir(), 'labwired-convert-'));
  const stagingOut = join(stagingDir, outName);
  let keepStaging = false;
  try {
    const args = convertArgs(format, absInput, stagingOut);
    if (!args) return notChecked(`no kicad-cli conversion command for ${format.label}`);
    if (isInPlaceUpgrade(format)) {
      // KiCad 10 `pcb upgrade` rewrites its argument in place, so operate strictly on the staging copy.
      copyFileSync(absInput, stagingOut);
      chmodSync(stagingOut, 0o644);
    }
    const ran = await run(program, args, seconds);
    if (ran.why) return notChecked(ran.why);
    if (!existsSync(stagingOut) || !looksLikeKicadBoard(stagingOut)) {
      return notChecked(`kicad-cli did not produce a valid .kicad_pcb file: ${ran.said.trim().split('\n').at(-1) || 'missing or unreadable output'}`);
    }

    const warnings = [...(format.zoneWarning ? [format.zoneWarning] : [])];
    if (targetPath) {
      mkdirSync(resolve(outDir), { recursive: true });
      if (existsSync(targetPath) && lstatSync(targetPath).isSymbolicLink()) return notChecked(`refusing to overwrite symbolic link ${targetPath}`);
      copyFileSync(stagingOut, targetPath);
      return { ok: true, path: targetPath, format, warnings };
    }
    keepStaging = true;
    const cleanup = () => rmSync(stagingDir, { recursive: true, force: true });
    return { ok: true, path: stagingOut, format, warnings, cleanup };
  } catch (error) {
    return notChecked(`conversion failed: ${error.message}`);
  } finally {
    if (!keepStaging) rmSync(stagingDir, { recursive: true, force: true });
  }
}
