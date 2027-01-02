import { closeSync, lstatSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { directory, fdPath, sessionId } from './observation.mjs';

const uuid = /([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

function sources(env) {
  const roots = [];
  function add(codex, claude, platform) {
    if (isAbsolute(codex)) for (const sub of ['sessions','archived_sessions'])
      roots.push({ provider:'codex', path:join(codex,sub), platform, depth:4 });
    if (isAbsolute(claude)) roots.push({ provider:'claude', path:join(claude,'projects'), platform, depth:1 });
  }
  add(env.CODEX_HOME || join(env.HOME,'.codex'), env.CLAUDE_CONFIG_DIR || join(env.HOME,'.claude'),'wsl');
  // The native launcher supplies this via WSLENV /p. Paths never come from
  // uploaded JSON, saved chat records or requests from the browser.
  if (env.STATION_WINDOWS_HOME && isAbsolute(env.STATION_WINDOWS_HOME))
    add(join(env.STATION_WINDOWS_HOME,'.codex'), join(env.STATION_WINDOWS_HOME,'.claude'),'windows');
  return roots;
}

// Only directory handles and non-following metadata queries are used here.
// Reading the contents of a history file belongs exclusively to sync-history.
export function inventory(env, salt, {provider, since = -Infinity, until = Infinity} = {}) {
  const items = new Map();
  function walk(root, path, depth) {
    let fd;
    try {
      fd = directory(path);
      for (const entry of readdirSync(fdPath(fd), {withFileTypes:true})) {
        const name = entry.name;
        if (name.startsWith('.') || entry.isSymbolicLink()) continue;
        if (entry.isDirectory() && depth > 0) { walk(root, join(path,name), depth-1); continue; }
        if (!entry.isFile() || !name.endsWith('.jsonl') || name.startsWith('agent-')) continue;
        try {
          const stat = lstatSync(fdPath(fd)+'/'+name);
          if (!stat.isFile() || !stat.size || stat.nlink !== 1 || stat.uid !== process.getuid()) continue;
          if (stat.mtimeMs < since || stat.mtimeMs > until) continue;
          const stem = name.slice(0,-6);
          const key = uuid.exec(stem)?.[1].toLowerCase() || join(relative(root.path,path),stem);
          const id = sessionId(salt, root.provider, (root.platform === 'windows' ? 'windows:' : '') + key);
          if (!items.has(id) || items.get(id).modified < stat.mtimeMs)
            items.set(id, {id, provider:root.provider, source:root.platform, name, path, modified:stat.mtimeMs, size:stat.size});
        } catch { /* The file may have been archived during the scan. */ }
      }
    } catch (error) {
      if (!['ENOENT','EACCES','ENOTDIR','ELOOP','EPERM'].includes(error.code)) throw error;
    } finally { if (fd !== undefined) closeSync(fd); }
  }
  for (const root of sources(env)) {
    if (!provider || provider === root.provider) walk(root,root.path,root.depth);
  }
  return [...items.values()];
}

// Reserve one newest eligible entry for each provider on each platform
// before filling remaining slots by recency. At most four sources exist.
export function newestBySource(items, {slots = 2, eligible = () => true} = {}) {
  const heads = new Map(), extras = [];
  for (const item of items.toSorted((a,b) => b.modified - a.modified)) {
    const key = item.provider + ':' + item.source;
    if (heads.has(key) && heads.size + extras.length >= slots) continue;
    if (!eligible(item)) continue;
    if (heads.has(key)) extras.push(item);
    else heads.set(key,item);
  }
  return [...heads.values(), ...extras.slice(0,Math.max(0,slots-heads.size))]
    .sort((a,b) => b.modified - a.modified);
}
