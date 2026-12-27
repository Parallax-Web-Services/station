import React, { useState } from 'react';
import { ArrowUpRightIcon, ComputerDesktopIcon, DevicePhoneMobileIcon, LifebuoyIcon, WindowIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './remote-desktop.css';

export { WindowIcon as RemoteDesktopIcon };

export default function RemoteDesktop({ workspace }) {
  const [busy, setBusy] = useState('');
  const [devices, setDevices] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function open(action, id) {
    if (busy) return;
    setBusy(action);
    setError('');
    setMessage('');
    if (action === 'phones') setDevices(null);
    try {
      const result = await call('desktop.' + action, id ? { workspace, id } : { workspace });
      if (action === 'phones') {
        setDevices(result.devices);
        if (!result.devices.length) setMessage('No authorized phone found. Unlock your phone and check its USB or wireless debugging connection.');
      } else if (action === 'phone') {
        setDevices(null);
        setMessage(result.opened ? 'Close the scrcpy window to disconnect.' : 'Connection cancelled.');
      } else {
        setMessage('Continue in your browser. End the session there when you’re done.');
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
          <p>Control another computer or set up this one for access from Shuttle or another Station.</p>
        </div>
        <button className="station-button" disabled={!!busy} onClick={() => open('access')}>Open Chrome Remote Desktop <ArrowUpRightIcon /></button>
      </section>
      <section>
        <LifebuoyIcon aria-hidden="true" />
        <div><h2>One-time support</h2>
          <p>Help someone with their computer or share yours. Whoever shares grants full control and can stop at any time.</p>
        </div>
        <button className="station-button quiet" disabled={!!busy} onClick={() => open('support')}>Share or enter a code <ArrowUpRightIcon /></button>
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
