import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DevicePhoneMobileIcon } from '@heroicons/react/20/solid';
import { call, subscribe } from './bridge';
import { Sharing } from './station-host.mjs';
import './forward-terminal.css';

export default function ForwardTerminal({ workspace, selected, instances, sessions, name, banner }) {
  const host = useRef(null);
  const [status, setStatus] = useState({});
  const { request, stage, busy, enabled, count, error } = status;

  useEffect(() => {
    const off = subscribe(event => {
      const current = host.current;
      if (current && event.type === 'desktop.stopped' && event.workspace === workspace && event.page === current.page)
        current.disable(event.reason || '', false);
    });
    return () => {
      off();
      const previous = host.current;
      host.current = null;
      previous?.disable();
    };
  }, [workspace]);

  function start() {
    const source = instances.get(selected);
    if (!source || (host.current && !host.current.closed)) return;
    setStatus({ busy: true });
    const next = host.current = new Sharing((method, params) => call(method, { workspace, ...params }),
      change => { if (host.current === next) setStatus(old => ({ ...old, ...change })); }, source);
    next.enable().catch(e => next.disable(e.message));
  }

  const target = host.current?.source;
  const number = sessions.findIndex(s => s.id === target?.id) + 1;
  const waiting = stage === 'waiting';
  return <div className="terminal-forward">
    <button className="forward-toggle" aria-pressed={!!enabled} disabled={!selected && !enabled}
      title={enabled ? 'Stop forwarding this terminal' : 'Allow Shuttle to read and type in this terminal'}
      onClick={busy || enabled ? () => host.current.disable() : start}>
      <DevicePhoneMobileIcon aria-hidden="true" />
      {busy ? 'Cancel' : enabled ? 'Stop forwarding' : 'Forward to Shuttle'}
    </button>
    {banner.current && createPortal(<>
    {error && <div className="forward-status" role="alert">{error}
      <button onClick={() => setStatus({})}>Dismiss</button>
    </div>}
    {enabled && <div className="forward-status" role="status">
      <strong>{name(target)} {number || ''}</strong>
      {request ? <>
        <span><bdi>{request.viewerName}</bdi> · {waiting ? 'Requesting terminal access' :
          stage === 'confirming' ? 'Confirm in Windows' : stage === 'connected' ? 'Connected' : 'Connecting…'}</span>
        {waiting && <>
          <button className="allow" onClick={() => host.current.approve(false)}>Allow once</button>
          <button onClick={() => host.current.approve(true)}>Trust until forwarding stops</button>
        </>}
        <button onClick={() => host.current.end()}>{waiting || stage === 'confirming' ? 'Decline' : 'Disconnect'}</button>
      </> : <span>Open Stations in Shuttle to connect. Keep this terminal open and Windows unlocked.</span>}
      {!!count && <button onClick={() => host.current.end(true)}>Revoke trust ({count})</button>}
    </div>}
    </>, banner.current)}
  </div>;
}
