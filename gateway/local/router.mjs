// Bind once, before any client connects. The MCP client and forwarded
// terminal have no session picker, shell escape or protocol passthrough.
const codexId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const claudeId = /^[a-f0-9]{8}$/i;
export function target(provider, id) {
  if (typeof id !== 'string' || !(provider === 'codex' ? codexId.test(id) :
    provider === 'claude' && claudeId.test(id))) throw Error('Select a valid local session.');
  return { provider, id: id.toLowerCase() };
}

export function argumentsFor(argv) {
  const [action, provider, id, mode] = argv;
  if (argv.length === 1 && ['list','presence','sync-history','help'].includes(action)) return { action };
  if (argv.length < 3 || argv.length > 4 || !['console','status','mcp','attach'].includes(action) ||
      (action === 'attach' && provider !== 'claude') ||
      (mode !== undefined && !(mode === '--allow-send' && provider === 'codex' && ['console','mcp'].includes(action))))
    throw Error('Invalid local session options.');
  return { action, ...target(provider,id), allowSend: mode === '--allow-send' };
}

export function bind({ provider, id, allowSend = false }, { codexAdapter, claudeAdapter }) {
  const selected = target(provider, id);
  const impl = provider === 'codex' ? codexAdapter({threadId:selected.id}) : claudeAdapter({sessionId:selected.id});
  const adapter = {
    provider,
    status: () => impl.status(),
    read: ({ limit = 10 } = {}) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw Error('Invalid message limit.');
      return impl.read({limit});
    },
    close: () => impl.close(),
  };
  if (allowSend === true && provider === 'codex' && impl.send) {
    adapter.send = ({ text }) => {
      if (typeof text !== 'string' || !text.trim() || text.length > 8000 || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text))
        throw Error('Invalid session input.');
      return impl.send({text});
    };
  }
  return Object.freeze(adapter);
}

export function clean(text) {
  return String(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
}

export async function discover({listCodex, listClaude}) {
  const results = await Promise.allSettled([listCodex(), listClaude()]);
  const sessions = [], unavailable = [];
  for (const [index, result] of results.entries()) {
    const provider = index === 0 ? 'codex' : 'claude';
    if(result.status === 'rejected') { unavailable.push(provider); continue; }
    for(const row of result.value.slice(0,100)) {
      const id = index === 0 ? row.threadId : row.id;
      if(typeof id !== 'string' || !(index === 0 ? codexId : claudeId).test(id)) continue;
      sessions.push({...target(provider,id), title:typeof row.title === 'string'
        ? clean(row.title).replace(/\s+/g, ' ').trim().slice(0,100) : ''});
    }
  }
  return {sessions,unavailable};
}
