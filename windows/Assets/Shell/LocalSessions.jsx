import React, { useEffect, useRef, useState } from 'react';
import { ArrowsRightLeftIcon, XMarkIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './local-sessions.css';

const name = provider => provider === 'codex' ? 'Codex' : 'Claude Code';

export default function LocalSessions({ active, workspace, open }) {
  const dialog = useRef(null), revision = useRef(0);
  const selection = useRef(null), refresh = useRef(null), request = useRef(null);
  const [list, setList] = useState(null), [error, setError] = useState('');
  const [chosen, setChosen] = useState(null), [write, setWrite] = useState(false);
  const [notice, setNotice] = useState('');
  function choose(item) {
    revision.current++;
    selection.current = item;
    setChosen(item);
    setNotice('');
    setWrite(false);
  }
  function clear() {
    clearTimeout(refresh.current);
    request.current = null;
    setList(null);
    setError('');
    choose(null);
  }
  useEffect(() => {
    const current = dialog.current;
    return () => {
      clearTimeout(refresh.current);
      request.current = null;
      revision.current++;
      if (current?.open) current.close();
    };
  }, [active, workspace]);
  async function load() {
    if (!active || !dialog.current?.open || request.current) return;
    clearTimeout(refresh.current);
    const pending = request.current = call('local.sessions', {workspace});
    try {
      const result = await pending;
      if (pending !== request.current || !dialog.current?.open) return;
      const prior = selection.current;
      if (prior) {
        const matches = result.sessions.filter(row => row.provider === prior.provider && row.id === prior.id);
        if (matches.length !== 1) choose(null);
        else {
          selection.current = matches[0];
          setChosen(matches[0]);
        }
      }
      setList(result);
      setError('');
    } catch (e) {
      if (pending !== request.current || !dialog.current?.open) return;
      choose(null);
      setList(null);
      setError(e.message);
    } finally {
      if (pending === request.current) {
        request.current = null;
        if (dialog.current?.open) refresh.current = setTimeout(load, 10000);
      }
    }
  }
  async function copySetup() {
    const generation = revision.current;
    try {
      const {text} = await call('local.mcp', {workspace, provider:chosen.provider, id:chosen.id, mode:'read'});
      if (!text || generation !== revision.current || !dialog.current?.open) return;
      await call('clipboard.copy', {text});
      if (generation === revision.current) setNotice('Read-only setup copied. Merge the server entry into your desktop client’s MCP settings.');
    } catch {
      if (generation === revision.current) setNotice('Could not copy the setup. Select the session again.');
    }
  }
  function launch() {
    if (!chosen || !active) return;
    const { provider, id } = chosen;
    dialog.current.close();
    open({ provider, id, mode: write ? provider === 'codex' ? 'queue' : 'attach' : 'read' });
  }
  return <>
    <button type="button" className="pick-session" disabled={!active} onClick={() => {
      clear();
      dialog.current.showModal();
      load();
    }}><ArrowsRightLeftIcon aria-hidden="true" />Agent sessions</button>
    <dialog className="local-sessions" ref={dialog} aria-label="Local agent sessions" onClose={clear}>
      <header><h2>Agent sessions</h2><button type="button" aria-label="Close agent sessions"
        onClick={() => dialog.current.close()}><XMarkIcon aria-hidden="true" /></button></header>
      <p>Running WSL sessions refresh automatically. Opening one here keeps it on this PC.</p>
      {error ? <p role="alert">{error}</p> : !list ? <p role="status">Checking Codex and Claude Code…</p> : <>
        {!!list.sessions.length && <div className="agent-choices" role="group" aria-label="Running sessions">
          {list.sessions.map(item => <button type="button" key={item.provider + item.id}
            aria-pressed={item === chosen} onClick={() => choose(item)}>
            <strong><bdi>{item.title || name(item.provider)}</bdi></strong>
            <span>{name(item.provider)} · {item.id.slice(0,8)}</span>
          </button>)}
        </div>}
        {!list.sessions.length && <p role="status">No running sessions found. Start Codex on its shared app server or launch a Claude Code background session in WSL.</p>}
        {!!list.unavailable.length && <p>Unavailable in WSL — {list.unavailable.map(name).join(', ')}</p>}
        {chosen && <label><input type="checkbox" checked={write} onChange={e => setWrite(e.currentTarget.checked)} />
          {chosen.provider === 'codex' ? 'Allow messages to be queued in this thread' : 'Attach interactively to this background agent'}</label>}
      </>}
      {notice && <p role="status">{notice}</p>}
      <footer><button type="button" disabled={!list && !error} onClick={load}>Refresh</button>
        {chosen && <button type="button" onClick={copySetup} title="Copy a read-only MCP configuration for this session">Copy MCP setup</button>}
        <button type="button" disabled={!chosen || !active} onClick={launch}>{write ? 'Open interactive session' : 'Open read-only'}</button></footer>
    </dialog>
  </>;
}
