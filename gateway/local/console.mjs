import { createInterface } from 'node:readline';
import { clean } from './router.mjs';

// Render only normalized message text. A local agent's output is untrusted
// and must not generate OSC sequences, clipboard actions or terminal replies.
export function renderMessages(messages) {
  return messages.map(({role,text}) => {
    const name = role === 'user' ? 'You' : role === 'assistant' ? 'Assistant' : 'Output';
    return name + '\n' + clean(text).trim().slice(-10000);
  }).join('\n\n').slice(-30000);
}

export async function runConsole(adapter, id) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive terminal required.');
  const io = createInterface({input:process.stdin,output:process.stdout,historySize:0,terminal:true});
  const name = adapter.provider === 'codex' ? 'Codex' : 'Claude Code';
  let closed=false, busy=false, writing=false, last='', timer;
  const print = data => process.stdout.write(data+'\n');
  const end = new Promise(resolve => io.once('close',()=>{
    closed=true;
    clearTimeout(timer);
    resolve();
  }));
  io.on('SIGINT',()=>io.close());
  const show = async () => {
    if (closed || busy) return;
    busy=true;
    clearTimeout(timer);
    try {
      const {state} = await adapter.status();
      const {messages} = await adapter.read({limit:10});
      if (closed) return;
      const current = clean(state)+'\n'+renderMessages(messages);
      if (current !== last && !io.line && !writing) {
        process.stdout.write('\x1b[2J\x1b[H');
        print(name+' · '+id.slice(0,8)+' · '+clean(state)+'\n');
        print(renderMessages(messages) || 'No messages yet.');
        print(adapter.send ? '\nSend a line to queue it. Ctrl+C leaves the session.' :
          '\nRead only. Ctrl+C leaves the session.');
        io.setPrompt(adapter.send ? '› ' : '');
        io.prompt();
        last=current;
      }
    } catch {
      if (!closed) print('\nThis local session is unavailable. Reopen it from Station.');
      io.close();
    } finally {
      busy=false;
      if (!closed) timer=setTimeout(show,4000);
    }
  };
  io.on('line',async text=>{
    if (closed) return;
    if (!text.trim()) { last=''; await show(); return; }
    if (!adapter.send) { print('Read only. No message sent.'); return; }
    if (writing) { print('One message is pending. This line was not sent.'); return; }
    writing=true;
    try {
      await adapter.send({text});
      if (!closed) print('Queued. Delivery depends on the running session.');
    } catch {
      if (!closed) print('Delivery unconfirmed. Check the original session before trying again.');
    } finally {
      writing=false;
      if (!closed) io.prompt();
    }
  });
  await show();
  await end;
}
