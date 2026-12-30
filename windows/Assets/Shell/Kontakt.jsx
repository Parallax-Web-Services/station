import React, { useEffect, useRef, useState } from 'react';
import { ClipboardDocumentIcon, ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline';
import { call } from './bridge';
import './kontakt.css';

const labels = {
  checking: 'Checking…', missing: 'Not installed', stopped: 'Stopped', updated: 'Updated', outside: 'Running outside Station',
  connecting: 'Connecting…', waiting: 'Waiting for Unravel', connected: 'Connected', rendering: 'Rendering',
  draining: 'Finishing work', stopping: 'Stopping…', restarting: 'Restarting…',
};
const advice = {
  missing: 'Install the private worker on the Windows PC with Kontakt. Already installed it in a different folder?',
  updated: 'Your worker is up to date. Choose Start to connect to Unravel.',
  stopped: 'Start the worker to receive queued renders from Unravel Studio.',
  outside: 'Leave the other worker open until its render finishes. Stop it in its original window or Station instance, then check again here.',
  connecting: 'Waiting for the first successful check-in. The worker retries automatically.',
  waiting: 'Check the internet connection on this PC. The same worker will keep trying automatically.',
  connected: 'Ready for renders. Choose a preset and MIDI track in Unravel Studio.',
  rendering: 'You can keep working in Studio. Stop or restart after this render finishes.',
  draining: 'Station will stop the worker after the current job finishes.',
  restarting: 'Station will wait for the current job and worker to finish before starting again.',
  update: 'Update this worker for safe shutdown and recovery. Finish any render and close the standalone worker first.',
  unavailable: 'The update is unavailable. Check the connection to Unravel and try again. Your installation is unchanged.',
  package: 'Station could not verify the update. Ask your installer for a compatible Station release.',
  legacy: 'A legacy lock is blocking startup. Stop all workers before checking whether recovery is safe.',
  unconfirmed: 'Station could not secure the old lock directory. Check folder permissions, close any open worker files and try again.',
  interpreter: 'Another Python process is running. Let its work finish and close it normally before trying the update again.',
  renderGuard: 'A render may still be active. Wait for it to finish. If this persists, ask your installer to check the render lock.',
  confirm: 'Recovery needs your confirmation. Run the update again when every worker has stopped.',
  occupied: 'The old lock directory contains unexpected files. Leave it intact and contact your installer.',
  changed: 'Another Station window selected a different installation. Check again before starting it.',
  conflict: 'The worker could not acquire its lock. Check for another running copy before trying again.',
  uncertain: 'Station could not verify exclusive access. Check other worker windows and local permissions.',
  unsafe: 'Station cannot verify this folder or its permissions. Choose a private, local installation without links.',
  unsupported: 'This installation differs from the supported release. Ask the installer to review the worker code and backup.',
  authorization: 'Unravel rejected this worker or its endpoint. Ask your administrator to verify this PC’s enrollment.',
  configuration: 'Check the private host configuration and enrollment with your installer.',
  journal: 'The replay journal needs operator review. Keep it intact to prevent duplicate renders.',
  failed: 'The worker exited unexpectedly. Check the local installation before trying again.',
};
const upgrade = ['update','unavailable','legacy','confirm','unconfirmed','interpreter','renderGuard'];
const help = ['package','configuration','journal','authorization','unsupported','occupied','unsafe'];
const busy = ['checking','draining','stopping','restarting'];

function useKontakt(visible) {
  const [status, setStatus] = useState(undefined);
  const [pending, setPending] = useState('');
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  useEffect(() => {
    if (!visible) return;
    let active = true, timer;
    async function refresh() {
      if (!running.current) {
        try {
          const next = await call('kontakt.status');
          if (active) setOffline(false);
          if (!next) { if (active) setStatus(null); return; }
          if (active && !running.current) setStatus(last => JSON.stringify(last) === JSON.stringify(next) ? last : next);
        } catch {
          if (active) setOffline(true);
        }
      }
      if (active) timer = setTimeout(refresh, 1000);
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [visible]);
  async function act(method) {
    if (running.current) return;
    running.current = true;
    setPending(method); setError('');
    try { setStatus(await call('kontakt.' + method)); }
    catch { setError('Station could not complete this action. Check local permissions and try again.'); }
    finally { setPending(''); running.current = false; }
  }
  return { status, pending: Boolean(pending) || offline, updating: pending === 'update', act,
    error: offline ? 'Station could not refresh the worker status. It will check again automatically.' : error };
}

export function Kontakt({ active, openUnravel }) {
  const [copied, setCopied] = useState('');
  const { status, pending, updating, error, act } = useKontakt(active);
  if (!status) return <section className="kontakt-service"><h2>Kontakt on this PC</h2>
    <p role="status">{error || (status === null ? 'Worker controls are unavailable in this window.' : 'Checking the Unravel worker…')}</p>
  </section>;
  const { state, name, automatic, seconds, events, owned } = status;
  const needsUpdate = upgrade.includes(state);
  const blocked = busy.includes(state);
  const caption = labels[state] || 'Needs attention';
  const idle = state === 'stopped' || state === 'updated';
  const action = owned ? ['stop','Stop'] : idle ? ['start','Start']
    : state === 'missing' ? ['setup','Set up Kontakt'] : needsUpdate ? ['update','Update worker']
    : state === 'authorization' ? ['setup','Review enrollment'] : help.includes(state) ? ['setup','Review setup']
    : state === 'failed' ? ['start','Retry'] : ['check','Check again'];
  const button = ([method, label], quiet = false) =>
    <button className={'station-button' + (quiet ? ' quiet' : '')} disabled={pending} onClick={() => act(method)}>{method === 'update' && updating ? 'Updating…' : label}</button>;
  const copy = async () => {
    try {
      await call('clipboard.copy', { text: ['Station · Kontakt',caption,...events].join('\n') });
      setCopied('Copied');
    } catch { setCopied('Copy failed'); }
  };
  return <section aria-label="Unravel Kontakt" className="kontakt-service">
    <div className="kontakt-main">
      <img src="/assets/unravel-mark.svg" alt="" />
      <div className="kontakt-summary">
        <span className="eyebrow">{name ? "UNRAVEL · KONTAKT" : "UNRAVEL"}</span>
        <div className="kontakt-title"><h2>{name || 'Kontakt on this PC'}</h2>
          <span role="status" className={'kontakt-state ' + (labels[state] ? state : 'attention')}><i />{caption}</span>
        </div>
        <p>{advice[state]} {['connecting','waiting'].includes(state) && <span>{seconds}s elapsed</span>}</p>
      </div>
      <div className="kontakt-actions">
        {!blocked && button(action)}
        {!blocked && owned && button(['restart','Restart'], true)}
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {needsUpdate && <div className="kontakt-upgrade">
      <h3>Keep your enrollment and presets</h3>
      <p>Choose Update worker. Station gets the update automatically, verifies it and backs up the current code before installing. You decide when to start the updated worker.</p>
      <button onClick={() => act('setup')} disabled={pending}>Upgrade and rollback instructions <ArrowTopRightOnSquareIcon /></button>
    </div>}
    <div className="kontakt-options">
      {(automatic || owned || idle) && <label><input type="checkbox" checked={automatic} disabled={pending || state === 'outside'}
        onChange={event => act(event.target.checked ? 'enable' : 'disable')} />Start with Station</label>}
      {!owned && state !== 'outside' && button(['locate','Locate installation'],true)}
      {!owned && (help.includes(state) || state === 'missing' || needsUpdate) && button(['check','Check again'],true)}
      <button className="station-button quiet" onClick={openUnravel}><ArrowTopRightOnSquareIcon />Open Unravel</button>
    </div>
    <details className="kontakt-details">
      <summary>Details and recent events</summary>
      <div><h3>Activity on this PC · UTC</h3>{events.map((event,i) => <code key={i}>{event}</code>)}</div>
      <button className="station-button quiet" onClick={copy}><ClipboardDocumentIcon />Copy diagnostics</button>
      <span role="status">{copied}</span>
    </details>
  </section>;
}
