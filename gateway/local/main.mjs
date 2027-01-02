import { argumentsFor, bind, discover } from './router.mjs';
import { runConsole } from './console.mjs';
import { codexAdapter, listCodex } from './codex.mjs';
import { attachClaude, claudeAdapter, listClaude } from './claude.mjs';
import { presence } from './presence.mjs';
import { syncHistory } from './sync-history.mjs';
import { serveMcp } from './mcp.mjs';

async function main() {
  const options = argumentsFor(process.argv.slice(2));
  if (options.action === 'help') {
    console.log('Station local sessions\n  list\n  presence\n  sync-history (acknowledged JSON lines over stdio)\n  status <codex|claude> <id>\n  console <codex|claude> <id> [--allow-send]\n  attach claude <id>\n  mcp <codex|claude> <id> [--allow-send]\n\nOnly Codex supports queuing messages. The console and MCP are read-only by default.');
    return;
  }
  if (options.action === 'sync-history') return syncHistory();
  if (options.action === 'presence') { console.log(JSON.stringify(await presence())); return; }
  if (options.action === 'list') {
    console.log(JSON.stringify(await discover({listCodex,listClaude})));
    return;
  }
  if (options.action === 'attach') return attachClaude({sessionId:options.id});
  const adapter = bind(options, {codexAdapter,claudeAdapter});
  if (options.action === 'mcp') {
    const server = await serveMcp(adapter);
    const prior = server.onclose;
    server.onclose = () => { adapter.close(); prior?.(); };
    return;
  }
  try {
    if (options.action === 'status') console.log(JSON.stringify(await adapter.status()));
    else await runConsole(adapter,options.id);
  } finally { adapter.close(); }
}

main().catch(() => {
  console.error('Station could not open this local session. Check the target, local app and permissions.');
  process.exitCode = 1;
});
