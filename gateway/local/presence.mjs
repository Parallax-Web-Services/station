import { closeSync, fstatSync, openSync, readlinkSync, readdirSync, readSync } from 'node:fs';
import { basename } from 'node:path';
import { listCodex } from './codex.mjs';
import { listClaude } from './claude.mjs';
import { discover } from './router.mjs';
import { claudeRecent } from './claude-desktop.mjs';
import { inventory, newestBySource } from './history-inventory.mjs';
import { installation, readFlags, sensitive, sessionId } from './observation.mjs';

const providers = ['codex', 'claude', 'cursor', 'antigravity', 'gemini', 'copilot'];
const names = new Map(providers.map(name => [name,name]));
names.set('cursor-agent', 'cursor');
names.set('antigravity-cli', 'antigravity');
names.set('github-copilot', 'copilot');

export function executable(exe, script) {
  const name = basename(exe).toLowerCase().replace(/\.exe$/, '');
  if (names.has(name)) return names.get(name);
  if (!['node','nodejs','bun'].includes(name) || !script || script.startsWith('-')) return;
  const entry = basename(script).replace(/\.[cm]?js$/, '');
  if (names.has(entry)) return names.get(entry);
  if (script.endsWith('/@anthropic-ai/claude-code/cli.js')) return 'claude';
  if (script.endsWith('/@google/gemini-cli/dist/index.js')) return 'gemini';
  if (script.endsWith('/@github/copilot/index.js')) return 'copilot';
}

export function processCounts(proc = '/proc') {
  const counts = new Map();
  for (const pid of readdirSync(proc)) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    let fd;
    try {
      const path = proc + '/' + pid;
      const exe = readlinkSync(path + '/exe');
      fd = openSync(path + '/cmdline', readFlags);
      if (fstatSync(fd).uid !== process.getuid()) continue;
      let script;
      // For a JS runtime only, inspect the entry point. Never search prompts
      // or shell command arguments for product names.
      if (/\/(node|nodejs|bun)(\.exe)?$/i.test(exe)) {
        const buf = Buffer.alloc(4096);
        const length = readSync(fd, buf);
        const args = buf.toString('utf8',0,length).split('\0',3);
        if (args.length === 3) script = args[1];
      }
      const provider = executable(exe, script);
      if (provider) counts.set(provider, (counts.get(provider) || 0) + 1);
    } catch { /* Process ended or belongs to another user. */ }
    finally { if (fd !== undefined) closeSync(fd); }
  }
  return counts;
}

export async function presence({home, env = home ? {HOME:home} : process.env, counts = processCounts(),
  codex = listCodex, claude = listClaude, now} = {}) {
  const salt = installation(env.HOME);
  const conversations = new Map();
  const result = await discover({listCodex:codex, listClaude:async () => {
    const rows = await claude({ includeConversationId:true });
    for (const row of rows) if (row.conversationId) conversations.set(row.id, row.conversationId);
    return rows;
  }});
  const live = new Map();
  const agents = providers.map(provider => {
    const rows = result.sessions.filter(s => s.provider === provider);
    for (const item of rows) {
      const id = sessionId(salt, provider, conversations.get(item.id) || item.id);
      const title = sensitive(item.title) ? '' : item.title.toWellFormed().replace(/[\p{Cc}\p{Cf}]/gu,'').trim();
      live.set(id,{provider, id, title, active:true});
    }
    const count = Math.min(100, Math.max(counts.get(provider) || 0, rows.length));
    return {provider, active:count > 0, count};
  });
  // Recency alone never marks a session as live or increases process counts.
  const until = now ?? Date.now();
  const files = inventory(env,salt,{provider:'claude',since:until - 24*60*60*1000,until});
  const recent = newestBySource(claudeRecent(files,env,until,live),{slots:12})
    .map(({provider,id,source,modified,title}) => ({
      provider, id, source, active:false, updatedAt:new Date(modified).toISOString(), title,
    }));
  // Share the remaining live rows between providers. A full Codex server
  // cannot crowd out an active Claude job or the recent session directory.
  const sessions = [];
  const jobs = ['codex','claude'].map(provider => [...live.values()].filter(row => row.provider === provider));
  const rounds = Math.max(...jobs.map(group => group.length));
  for (let i=0; i<rounds; i++) {
    for (const group of jobs) if (group[i]) sessions.push(group[i]);
  }
  return {agents, sessions:[...sessions.slice(0,100 - recent.length), ...recent]};
}
