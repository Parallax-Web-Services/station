import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { digest, directory, fdPath, installation, readFlags, sensitive, sessionId, stateDirectory } from './observation.mjs';
import { clean } from './router.mjs';

const CHUNK_BYTES = 500 * 1024;
const READ_BYTES = 2 * 1024 * 1024;
const MAX_RECORD = 32 * 1024 * 1024;
const MAX_CHUNKS = 8;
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

function inventory(env, salt) {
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
        const stem = name.slice(0,-6);
        const key = uuid.exec(stem)?.[1].toLowerCase() || join(relative(root.path,path),stem);
        const id = sessionId(salt, root.provider, (root.platform === 'windows' ? 'windows:' : '') + key);
        try {
          const stat = lstatSync(fdPath(fd)+'/'+name);
          if (!stat.isFile() || !stat.size || stat.nlink !== 1 || stat.uid !== process.getuid()) continue;
          if (!items.has(id) || items.get(id).modified < stat.mtimeMs)
            items.set(id, {id, provider:root.provider, name, path, modified:stat.mtimeMs, size:stat.size});
        } catch { /* The file may have been archived during the scan. */ }
      }
    } catch (error) {
      if (!['ENOENT','EACCES','ENOTDIR','ELOOP','EPERM'].includes(error.code)) throw error;
    } finally { if (fd !== undefined) closeSync(fd); }
  }
  for (const root of sources(env)) walk(root,root.path,root.depth);
  return [...items.values()];
}

// Project only explicit conversational text. Exclude injected environment,
// app context, commands and common secret-bearing messages as a whole.
function visible(role, content) {
  if (!['user','assistant'].includes(role)) return;
  const text = clean(typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(p => typeof p === 'string' ? p : ['text','input_text','output_text','inputText','outputText'].includes(p?.type) ? p.text : null)
      .filter(value => typeof value === 'string').join('\n') : '').toWellFormed();
  if (!text.trim() || /<(environment_context|permissions instructions|system-reminder|system_instruction|local-command-|command-name|tool_result|turn_aborted|user_instructions|instructions>|developer_instructions|collaboration_mode|subagent_notification)|^# AGENTS\.md instructions for /im.test(text)) return;
  if (sensitive(text)) return;
  return {role,text};
}

export function message(provider, row) {
  if (provider === 'claude') {
    if (row?.isMeta || row?.isSidechain || row?.toolUseResult || row?.type !== row?.message?.role) return;
    return visible(row?.type,row?.message?.content);
  }
  const item = row?.payload;
  if (row?.type === 'response_item' && item?.type === 'message') return visible(item.role,item.content);
  if (row?.type !== 'event_msg') return;
  if (item?.type === 'user_message') return visible('user', item.message);
  if (item?.type === 'agent_message') return visible('assistant', item.message);
  if (item?.type === 'item_completed') {
    const kind = typeof item.item?.type === 'string' && item.item.type.toLowerCase().replaceAll('_','');
    if (kind === 'usermessage') return visible('user', item.item.content);
    if (kind === 'agentmessage') return visible('assistant', item.item.text || item.item.content);
  }
}

function read(fd, start, length) {
  const bytes = Buffer.allocUnsafe(length);
  let used = 0;
  while (used < length) {
    const size = readSync(fd, bytes, used, length-used, start+used);
    if (!size) throw Error('History changed during synchronization.');
    used += size;
  }
  return bytes;
}

function signature(fd, end) {
  const size = Math.min(end,4096);
  return digest(Buffer.concat([read(fd,0,size), read(fd,end-size,size)]));
}

// The native transport can expand Unicode and HTML characters into six-byte
// escapes. Keep both the UTF-8 line and its re-encoded server request bounded.
function weight(item) {
  const raw = JSON.stringify(item);
  const expanded = raw.replace(/[^\x20-\x7e]|[<>"&'\x60+]/g,'XXXXXX').length;
  return 1 + Math.max(Buffer.byteLength(raw), Math.ceil(expanded / 3));
}

function chunk(fd, job, cursor) {
  const {id,offset} = cursor;
  const start = cursor.fragment?.start ?? offset;
  const pinned = cursor.pending?.end ?? cursor.fragment?.end;
  let end = pinned ?? Math.min(job.size,start+READ_BYTES);
  let data = read(fd, start, end-start);
  // Grow only for an individual record, never the entire log. Ignore an
  // unfinished tail until its writer flushes the terminating newline.
  if (!pinned && !cursor.skip && !data.includes(10) && end < job.size) {
    const blocks = [data];
    while (end < job.size && end-start < MAX_RECORD) {
      const block = read(fd,end,Math.min(job.size-end,READ_BYTES));
      blocks.push(block);
      end += block.length;
      if (block.includes(10)) break;
    }
    data = Buffer.concat(blocks);
  }
  const messages = [];
  let index = 0, used = 0, skip = cursor.skip, previous = cursor.previous, fragment, skipped = false;
  while (index < data.length && messages.length < 100) {
    const nl = data.indexOf(10,index);
    if (nl === -1) {
      if (index === 0 && (skip || data.length === MAX_RECORD)) {
        skipped = !skip;
        skip = true;
        index = data.length;
      }
      break;
    }
    let row;
    if (!skip) {
      try { row = JSON.parse(data.toString('utf8',index,nl)); } catch { /* Malformed record. */ }
    }
    skip = false;
    const item = message(job.provider, row);
    if (item) {
      const fingerprint = digest(item.role+'\0'+item.text);
      // Codex can include a completed item, response and event for one
      // message. Repeats from the same representation are genuine turns.
      const kind = row.type === 'event_msg' ? row.payload.type : row.type;
      const duplicate = job.provider === 'codex' && previous?.hash === fingerprint && !previous.kinds.includes(kind);
      if (!duplicate) {
        // Re-read a large JSONL record at its pinned start on each pass. Its
        // intermediate cursor advances by decoded UTF-16 units, which cannot
        // exceed the underlying UTF-8 record length. Finish at the exact byte
        // following the newline. No transcript fragments enter checkpoints.
        const size = cursor.fragment || item.text.length > CHUNK_BYTES ? Infinity : weight(item);
        if (size > CHUNK_BYTES) {
          if (index !== 0) break;
          const from = offset - start;
          let to = Math.min(from+120000,item.text.length);
          if (to < item.text.length) {
            if (/[\uD800-\uDBFF]/.test(item.text[to-1])) to--;
            fragment = {start,end:start+nl+1};
          }
          const text = item.text.slice(from,to);
          if (text.trim()) messages.push({role:item.role,text});
          else skipped = true;
          if (fragment) { index = to; break; }
          index = nl+1;
          previous = {hash:fingerprint,kinds:[kind]};
          break;
        }
        if (used + size > CHUNK_BYTES) break;
        messages.push(item);
        used += size;
      }
      previous = {hash:fingerprint,kinds:duplicate ? [...previous.kinds,kind] : [kind]};
    }
    index = nl+1;
  }
  if (!index) return;
  const nextOffset = start + index;
  const title = (job.provider === 'codex' ? 'Codex' : 'Claude Code') + ' · ' + id.slice(0,8);
  const payload = {provider:job.provider,id,title,offset,nextOffset,messages};
  const next = {id,offset:nextOffset,skip,previous,fragment,modified:job.modified,signature:signature(fd,fragment?.end ?? nextOffset)};
  return {payload,next,skipped,more:!!fragment || end < job.size || data.indexOf(10,index) !== -1};
}

async function transfer(job, state, acknowledge) {
  let folder, file;
  try {
    folder = directory(job.path);
    file = openSync(fdPath(folder)+'/'+job.name,readFlags);
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid()) return;
    job.size = stat.size;
    job.modified = stat.mtimeMs;
    const cursor = state.read(job.id) || {id:job.id,offset:0};
    const checked = cursor.pending || { end:cursor.fragment?.end ?? cursor.offset, signature:cursor.signature };
    if (checked.end && (checked.end > job.size || signature(file,checked.end) !== checked.signature)) {
      // A replacement cannot append at a cursor belonging to a different log.
      const replacement = sessionId(cursor.id, 'rotation', checked.signature);
      state.write(job.id,{id:replacement,offset:0});
      return {retry:true};
    }
    const part = chunk(file,job,cursor);
    if (!part) return;
    const {next,payload,more} = part;
    // Persist the retry boundary, never message text. A writer may append
    // after a lost ack and the server must receive the identical range again.
    state.write(job.id, {...cursor,pending:{end:next.fragment?.end ?? next.offset,signature:next.signature}});
    await acknowledge(payload);
    state.write(job.id,next);
    return {more,skipped:part.skipped};
  } finally {
    if (file !== undefined) closeSync(file);
    if (folder !== undefined) closeSync(folder);
  }
}

export async function historyPass(env, account, acknowledge, warnings = {}) {
  const salt = installation(env.HOME);
  const state = stateDirectory(env.HOME,account);
  try {
    const items = inventory(env,salt);
    const newest = items.sort((a,b) => b.modified - a.modified).slice(0,2);
    items.sort((a,b) => a.id.localeCompare(b.id));
    const after = state.read('after') || '';
    const index = Math.max(0, items.findIndex(job => job.id > after));
    const order = [...new Set([...newest,...items.slice(index),...items.slice(0,index)])];
    let sent = 0, more = false;
    for (const job of order) {
      const saved = state.read(job.id);
      if (saved && !saved.pending && saved.offset === job.size && saved.modified === job.modified) continue;
      let result;
      try {
        result = await transfer(job,state,acknowledge);
        if (result?.retry) result = await transfer(job,state,acknowledge);
      } catch (err) {
        if (['ENOENT','ENOTDIR','ELOOP'].includes(err.code)) continue;
        throw err;
      }
      if (!result) continue;
      if (result.skipped) warnings.skippedLargeRecords = (warnings.skippedLargeRecords || 0) + 1;
      if (!newest.includes(job)) state.write('after',job.id);
      more ||= !!result.more;
      if (++sent === MAX_CHUNKS) return true;
    }
    return more;
  } finally { state.close(); }
}

export async function syncHistory({env=process.env, input=process.stdin, output=process.stdout} = {}) {
  const lines = createInterface({input,crlfDelay:Infinity,terminal:false});
  const reader = lines[Symbol.asyncIterator]();
  const receive = async () => {
    const {value,done} = await reader.next();
    if (done || !value || value.length > 128) throw Error('Expected a history receipt.');
    return JSON.parse(value);
  };
  const send = data => new Promise((resolve,reject) => {
    output.write(JSON.stringify(data)+'\n', error => error ? reject(error) : resolve());
  });
  try {
    const {account} = await receive();
    if (typeof account !== 'string' || !/^[0-9a-f]{64}$/.test(account)) throw Error('Invalid history account.');
    const warnings = {};
    const more = await historyPass(env,account,async payload => {
      await send(payload);
      const ack = await receive();
      if (ack?.nextOffset !== payload.nextOffset) throw Error('History was not acknowledged.');
    },warnings);
    await send({done:true,more,...warnings});
  } finally { lines.close(); }
}
