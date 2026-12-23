import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export class BusyError extends Error {
  constructor() {
    super('Too many documents are being made. Try again shortly.');
    this.name = 'BusyError';
  }
}

function run(command, args, timeout) {
  return new Promise((resolve, reject) => {
    // soffice starts child processes. Its own process group lets a timeout stop all of them.
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }, timeout);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`PDF conversion took longer than ${timeout} ms`));
      else if (code !== 0) reject(new Error(`PDF conversion failed with exit code ${code}`));
      else resolve();
    });
  });
}

/** Converts .docx bytes to PDF bytes with LibreOffice. Temporary files are always deleted. */
export async function convertToPdf(docx, { timeout = 60_000, command = 'soffice' } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'docgen-'));
  try {
    const input = path.join(dir, 'document.docx');
    await writeFile(input, docx);
    // A profile per run lets conversions happen at the same time.
    const profile = pathToFileURL(path.join(dir, 'profile')).href;
    await run(command, [
      `-env:UserInstallation=${profile}`,
      '--headless', '--convert-to', 'pdf:writer_pdf_Export', '--outdir', dir, input,
    ], timeout);
    return await readFile(path.join(dir, 'document.pdf'));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Runs at most `active` tasks at once, keeps up to `waiting` more, and refuses the rest. */
export function limit(task, { active = 2, waiting = 20 } = {}) {
  let running = 0;
  const queue = [];
  return async (...args) => {
    if (running >= active) {
      if (queue.length >= waiting) throw new BusyError();
      // The finishing task hands its place over, so `running` stays the same.
      await new Promise((resolve) => queue.push(resolve));
    } else {
      running += 1;
    }
    try {
      return await task(...args);
    } finally {
      const next = queue.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
