import ShareComputer from './ShareComputer';
import React, { useEffect, useState } from 'react';
import { ArrowUpRightIcon, ComputerDesktopIcon, DevicePhoneMobileIcon, LifebuoyIcon, WindowIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './remote-desktop.css';

export { WindowIcon as RemoteDesktopIcon };

export default function RemoteDesktop({ visible, workspace, viewComputers }) {
  const [busy, setBusy] = useState('');
  const [devices, setDevices] = useState(null);
  const [message, setMessage] = useState('');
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

  async function open(action, id) {
    if (busy) return;
    setBusy(action);
    setError('');
    setMessage('');
    if (action === 'phones') setDevices(null);
    try {
      if (action === 'access' || action === 'support') {
        await call('desktop.' + action, { workspace, client, external, picker });
        return;
      }
      const result = await call('desktop.' + action, id ? { workspace, id } : { workspace });
      if (action === 'phones') {
        setDevices(result.devices);
        if (!result.devices.length) setMessage('No authorized phone found. Unlock your phone and check its USB or wireless debugging connection.');
      } else if (action === 'phone') {
        setDevices(null);
        setMessage(result.opened ? 'Close the scrcpy window to disconnect.' : 'Connection cancelled.');
      }
    } catch (failure) {
      if (action === 'phone') setDevices(null);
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
      <ShareComputer workspace={workspace} />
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
        <div><h2>Shuttle on Android</h2>
          <p>Authorize USB or wireless debugging on your phone. Station opens Shuttle in scrcpy, with control of the whole phone.</p>
        </div>
        <button className="station-button quiet" disabled={!!busy} onClick={() => open('phones')}>{busy === 'phones' ? 'Looking for phones…' : 'Find phone'}</button>
        {!!devices?.length && <ul aria-label="Authorized Android devices">
          {devices.map(device => <li key={device.id}>
            <span>{device.name} <small>{device.connection}</small></span>
            <button className="station-button" disabled={!!busy} aria-label={'Control ' + device.name + ' over ' + device.connection}
              onClick={() => open('phone', device.id)}>Control phone</button>
          </li>)}
        </ul>}
      </section>
    </div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
