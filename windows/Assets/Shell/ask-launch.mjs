// The first composer lives in the shell. Its workspace WebView is a transport
// until the user asks for a hosted operation. Never serialize drafts in tabs.
const sessions = new Map();
export const askLaunch = id => sessions.get(id);

export function startAsk(tab, {call, mount, reveal, current}) {
  const {browserId:id, workspace, url} = tab;
  let connection, closed = false, committing = false;
  let wait;
  const valid = () => !closed && sessions.get(id) === session;
  function connect() {
    if (!valid()) return Promise.reject(Error('This Ask tab was closed.'));
    if (!connection) {
      connection = call('browser.open', {url, workspace, forceInside:true, askId:id}).then(reply => {
        if (!valid() || reply.workspace !== workspace || reply.id !== id || reply.authenticationRequired)
          throw Error('Reopen Ask in the current workspace.');
      }).catch(error => {
        connection = null;
        throw error;
      });
    }
    return connection;
  }

  async function waitForConnection() {
    if (committing || wait || !valid() || !current()) throw Error('Return to this Ask tab to continue.');
    const controller = wait = new AbortController();
    try {
      await Promise.race([connect(), new Promise((_,reject) => {
        controller.signal.addEventListener('abort', () => reject(Error('Canceled. Your draft is still here.')), {once:true});
      })]);
      if (controller.signal.aborted || !valid() || !current()) throw Error('Canceled. Your draft is still here.');
    } finally { wait = null; }
  }

  async function transfer(action, draft) {
    await waitForConnection();
    if (!valid() || !current()) throw Error('Return to this Ask tab to continue.');
    try {
      // No automatic retries beyond this point. The one-use ticket can be
      // consumed only by the current tab while its workspace is active.
      committing = true;
      session.composer.sending();
      await reveal(action, draft);
      if (valid()) sessions.delete(id);
    } catch (error) {
      // A failed transfer may have staged part of the draft. Only the next
      // deliberate action can request a fresh connection.
      connection = null;
      throw error;
    } finally {
      committing = false;
    }
  }
  const session = {
    composer:mount({transfer, cancel:() => wait?.abort()}),
    get busy() { return committing || !!wait; },
    connect, waitForConnection,
    cancel:() => wait?.abort(),
    close() {
      closed = true;
      wait?.abort();
      sessions.delete(id);
    }
  };
  sessions.set(id,session);
  return session;
}
