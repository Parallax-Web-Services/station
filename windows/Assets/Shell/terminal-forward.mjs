// Terminal traffic has no authority to choose a PTY, a native method or an
// access mode. Those choices belong to the user on the Windows host.
const encoder = new TextEncoder();
const byteLength = text => encoder.encode(text).byteLength;

export function readTerminalInput(text, last) {
  if (typeof text !== 'string' || text.length > 25000) throw Error('Invalid terminal input.');
  const { type, sequence, data } = JSON.parse(text);
  if (type !== 'input' || !Number.isSafeInteger(sequence) || sequence !== last + 1 ||
      typeof data !== 'string' || !data.length || data.length > 4096 || !data.isWellFormed())
    throw Error('Invalid terminal input.');
  return { sequence, data };
}

// Limit the encoded JSON, including escaped controls. Split only between
// Unicode characters so a boundary cannot corrupt the terminal stream.
export function* terminalPackets(data, screen) {
  if (screen && byteLength(data) > 1024 * 1024) throw Error('The terminal is too large to forward.');
  let start = 0;
  do {
    let end = Math.min(start + 44000, data.length);
    for (;;) {
      if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
      const part = data.slice(start, end);
      const payload = screen ? { type: 'snapshot', ...screen, data: part, more: end < data.length }
        : { type: 'output', data: part };
      const json = JSON.stringify(payload);
      if (byteLength(json) <= 48 * 1024) {
        yield json;
        break;
      }
      end = start + Math.floor((end - start) / 2);
    }
    start = end;
  } while (start < data.length);
}

export function terminalPipe({ source, channel, invoke, active, failed }) {
  let disposed = false, sending = false, ready = false, refresh = true;
  let pending = '', sequence = 0, inputCount = 0, writes = Promise.resolve();
  const live = () => !disposed && active() && channel.readyState === 'open';
  const fail = () => { if (!disposed && active()) failed(); };

  async function send() {
    if (sending || !live()) return;
    sending = true;
    try {
      while (live() && (refresh || pending)) {
        // Re-check native ownership, lock, consent and PTY generation on
        // every batch, including when the peer was previously trusted.
        const result = await invoke('terminalCheck');
        if (!live()) return;
        if (result.terminalId !== source.id || !source.current()) throw Error();
        const screen = refresh ? { cols: source.terminal.cols, rows: source.terminal.rows } : null;
        const data = screen ? source.serializer.serialize({ scrollback: 0 }) : pending;
        pending = '';
        refresh = false;
        for (const json of terminalPackets(data, screen)) {
          if (channel.bufferedAmount > 2 * 1024 * 1024) throw Error();
          channel.send(json);
        }
        ready = true;
      }
    } catch { fail(); }
    finally { sending = false; }
  }

  const output = data => {
    if (!live()) return;
    if (data === null) refresh = true;
    if (!refresh) pending += data;
    if (pending.length > 512 * 1024) return fail();
    void send();
  };
  source.listeners.add(output);
  channel.onmessage = ({ data }) => {
    if (!live()) return;
    try {
      if (!ready || inputCount >= 16) throw Error();
      const input = readTerminalInput(data, sequence);
      sequence = input.sequence;
      inputCount++;
      writes = writes.then(async () => {
        if (!live() || !source.current()) return;
        const result = await invoke('terminalInput', { input });
        if (!result.accepted || result.sequence !== input.sequence) throw Error();
      }).catch(fail).finally(() => inputCount--);
    } catch { fail(); }
  };
  void send();
  return () => {
    disposed = true;
    source.listeners.delete(output);
    channel.onmessage = null;
    pending = '';
  };
}
