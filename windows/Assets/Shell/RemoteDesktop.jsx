import ShareComputer from './ShareComputer';
import React, { useEffect, useState } from 'react';
import { ArrowUpRightIcon, ComputerDesktopIcon, DevicePhoneMobileIcon, LifebuoyIcon, WindowIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './remote-desktop.css';

export { WindowIcon as RemoteDesktopIcon };

export default function RemoteDesktop({ visible, workspace, viewComputers, openShuttles }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const [picker, setPicker] = useState(false);
  const [client, setClient] = useState(null);
  const [external, setExternal] = useState(false);
  const useExternal = client === 'external' || external;
  useEffect(() => {
    if (!visible) return;
    setClient(null);
    let active = true;
    call('desktop.client', { workspace }).then(
      result => { if (active) { setClient(result.client); setPicker(result.picker); } },
      () => { if (active) setError('Could not find a browser for remote desktop.'); },
    );
    return () => { active = false; };
  }, [workspace,visible]);

  async function open(action) {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      await call('desktop.' + action, { workspace, client, external, picker });
    } catch (failure) {
      setError(failure.message || 'Could not open this connection.');
    } finally {
      setBusy('');
    }
  }

  return <div className="station-page remote-desktop">
    <header className="page-heading"><div><div className="eyebrow">STATION</div><h1>Remote desktop</h1></div></header>
    <div className="surface remote-connections">
      <section>
        <ComputerDesktopIcon aria-hidden="true" />
        <div><h2>Your computers</h2>
          <p>See computers linked to your Parallax account and request a screen share here in Station.</p>
        </div>
        <button className="station-button" disabled={!!busy} onClick={viewComputers}>View computers</button>
      </section>
      <ShareComputer workspace={workspace} visible={visible} />
    </div>
    <h2 className="remote-options">Other connections</h2>
    {client && client !== 'external' && <div className="remote-browser">
      <div><h2>{client === 'parallax' ? 'Parallax browser' : 'Chromium preview'}</h2>
        <p>{external ? 'Use an external browser for Google Remote Desktop.' : 'Google connections open in a separate window and require a Google account.'}</p>
      </div>
      <label><input type="checkbox" disabled={!!busy} checked={external} onChange={event => setExternal(event.target.checked)} />Use another browser</label>
    </div>}
    <div className="surface remote-connections">
      <section>
        <ComputerDesktopIcon aria-hidden="true" />
        <div><h2>Chrome Remote Desktop</h2>
          <p>Open computers you already set up with Google.</p>
        </div>
        <button className="station-button" disabled={!!busy || client === null} onClick={() => open('access')}>
          {useExternal ? <>{picker ? "Choose another browser" : "Open in default browser"} <ArrowUpRightIcon /></> : 'Open Google Remote Desktop'}
        </button>
      </section>
      <section>
        <LifebuoyIcon aria-hidden="true" />
        <div><h2>One-time support with Google</h2>
          <p>Help someone with their computer or share yours. Whoever shares grants full control and can stop at any time.</p>
        </div>
        <button className="station-button quiet" disabled={!!busy || client === null} onClick={() => open('support')}>
          {useExternal ? <>{picker ? "Choose browser for support" : "Support in default browser"} <ArrowUpRightIcon /></> : 'Share or enter a code'}
        </button>
      </section>
      <section>
        <DevicePhoneMobileIcon aria-hidden="true" />
        <div><h2>Shuttles</h2>
          <p>Review your mobile sign-ins or control an authorized Android phone over USB or Wi-Fi.</p>
        </div>
        <button className="station-button quiet" disabled={!!busy} onClick={openShuttles}>Open Shuttles</button>
      </section>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
