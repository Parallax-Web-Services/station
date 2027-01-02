import { createHash, randomBytes } from 'node:crypto';
import { constants as fs, closeSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync,
  renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

// Best-effort screening complements the strict message and metadata allowlists.
export const sensitive = text => /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:bearer|basic)\s+[a-z0-9._~+/=-]{8,}|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[a-z0-9_-]{12,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:password|passwd|api[_ -]?key|token|secret|authorization|cookie)["']?\s*[:=]\s*\S|:\/\/[^\s:/]+:[^\s@]+@/i.test(text);
export const digest = text => createHash('sha256').update(text).digest('hex');
export const sessionId = (salt, provider, id) => digest([salt, provider, id].join('\0'));
export const fdPath = fd => '/proc/self/fd/' + fd;
export const readFlags = fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK;

// Walk through pinned directories. O_NOFOLLOW on the last component alone
// would still follow a redirected parent inside a session or state tree.
export function directory(path, create = false) {
  if (!isAbsolute(path)) throw Error('Expected an absolute local directory.');
  let fd = openSync('/', readFlags | fs.O_DIRECTORY);
  try {
    for (const part of resolve(path).split('/').filter(Boolean)) {
      const child = fdPath(fd) + '/' + part;
      if (create) {
        try { mkdirSync(child, 0o700); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
      const next = openSync(child, readFlags | fs.O_DIRECTORY);
      closeSync(fd);
      fd = next;
    }
    return fd;
  } catch (error) { closeSync(fd); throw error; }
}

function readPrivate(path) {
  let file;
  try {
    file = openSync(path, readFlags);
    const info = fstatSync(file);
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) || info.size > 1024 * 1024)
      throw Error('Invalid local state.');
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  } finally { if (file !== undefined) closeSync(file); }
}

export function stateDirectory(home, account) {
  if (!home || !isAbsolute(home) || (account !== undefined && !/^[a-f0-9]{64}$/.test(account)))
    throw Error('Missing local account.');
  const root = resolve(home, '.local/state/parallax-station/agent-sync');
  const fd = directory(account ? resolve(root, account) : root, true);
  const path = fdPath(fd);
  const info = fstatSync(fd);
  if (info.uid !== process.getuid() || (info.mode & 0o077)) {
    closeSync(fd);
    throw Error('Expected a private state directory.');
  }
  return {
    read(key) {
      const text = readPrivate(path + '/' + key);
      return text === undefined ? null : JSON.parse(text);
    },
    write(key, value) {
      const temp = path + '/' + randomBytes(16).toString('hex') + '.tmp';
      const file = openSync(temp, 'wx', 0o600);
      try {
        writeFileSync(file, JSON.stringify(value));
        fsyncSync(file);
        renameSync(temp, path + '/' + key);
        fsyncSync(fd);
      } finally {
        closeSync(file);
        try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    },
    close() { closeSync(fd); },
    path,
  };
}

export function installation(home) {
  const state = stateDirectory(home);
  try {
    const key = state.path + '/installation';
    try { writeFileSync(key, randomBytes(32).toString('hex'), { mode: 0o600, flag:'wx' }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    const salt = readPrivate(key);
    if (!/^[a-f0-9]{64}$/.test(salt)) throw Error('Invalid local identity.');
    return salt;
  } finally { state.close(); }
}
