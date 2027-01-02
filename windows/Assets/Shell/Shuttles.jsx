import React, { useEffect, useState } from 'react';
import { ArrowPathIcon, DevicePhoneMobileIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './shuttles.css';

const localTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function AccountSessions({ workspace, connected, onConnect }) {
  const [sessions, setSessions] = useState(null);
  const [failure, setFailure] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!connected) return;
    let current = true;
    setFailure('');
    setSessions(null);
    call('desktop.shuttles', { workspace }).then(
      result => { if (current) setSessions(result.shuttles); },
      error => {
        if (!current) return;
        setFailure(error.accessDenied ? 'account' : 'network');
      },
    );
    return () => { current = false; };
  }, [workspace, connected, revision]);

  const loading = connected && !sessions && !failure;
  return <section className="shuttle-signins" aria-labelledby="shuttle-account-title">
    <div className="section-heading">
      <h2 id="shuttle-account-title">Account sign-ins</h2>
      {connected && <button className="station-button quiet" disabled={loading} onClick={() => setRevision(n => n + 1)}>
        <ArrowPathIcon aria-hidden="true" />Refresh
      </button>}
    </div>
    <div className="surface" aria-busy={loading}>
      {!connected || failure === 'account' ? <div className="shuttle-row">
        <p>{failure ? 'Reconnect your Parallax account to see Shuttle sign-ins.' : 'Sign in to see Shuttle sessions for your Parallax account.'}</p>
        <button className="station-button" onClick={onConnect}>{failure ? 'Reconnect' : 'Sign in'}</button>
      </div> : failure ? <p role="alert">Could not load your Shuttle sign-ins. Check your connection and refresh.</p>
        : loading ? <p role="status">Checking sign-ins…</p>
        : !sessions.length ? <p>Sign in to Shuttle on Android or iOS with this Parallax account to see it here.</p>
        : <ul aria-label="Shuttle sign-ins">{sessions.map((session, index) => {
          const when = session.lastUsedAt ?? session.signedInAt;
          return <li className="shuttle-row" key={index}>
            <DevicePhoneMobileIcon aria-hidden="true" />
            <strong>Shuttle for {session.platform === 'ios' ? 'iOS' : 'Android'}</strong>
            <span>{session.lastUsedAt ? 'Last active' : 'Signed in'} <time dateTime={when}>{localTime.format(new Date(when))}</time></span>
          </li>;
        })}</ul>}
    </div>
    <p>Each row is a sign-in. One phone can have several. Phone control requires a local Android connection.</p>
  </section>;
}

function AndroidPhones({ workspace }) {
  const [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!devices.length) return;
    const timer = setTimeout(() => {
      setDevices([]);
      setMessage('Phone choices expired. Choose Find phone to check again.');
    }, 60000);
    return () => clearTimeout(timer);
  }, [devices]);

  async function discover() {
    if (busy) return;
    setBusy(true);
    setDevices([]);
    setMessage('Looking for authorized phones…');
    setError('');
    try {
      const result = await call('desktop.phones', { workspace });
      setDevices(result.devices);
      setMessage(result.devices.length ? '' : 'No authorized phone found. Unlock your phone and check its debugging connection.');
    } catch (failure) {
      setMessage('');
      setError(failure.message || 'Could not find a phone. Check the connection and try again.');
    } finally { setBusy(false); }
  }

  async function control(id) {
    if (busy) return;
    setBusy(true);
    setDevices([]);
    setError('');
    setMessage('Confirm on this PC to start phone control.');
    try {
      const result = await call('desktop.phone', { workspace, id });
      setMessage(result.opened ? 'Close the scrcpy window to disconnect.' : 'Connection cancelled.');
    } catch (failure) {
      setMessage('');
      setError(failure.message || 'Could not open this connection. Find the phone again.');
    } finally { setBusy(false); }
  }

  return <section className="shuttle-android" aria-labelledby="shuttle-control-title">
    <div className="section-heading"><h2 id="shuttle-control-title">Local Android control</h2></div>
    <div className="surface">
      <div className="shuttle-row">
        <p>Open Shuttle over USB or Wi-Fi. After confirmation, scrcpy gives this PC control of the entire phone, including other apps and notifications.</p>
        <button className="station-button" disabled={busy} onClick={discover}>Find phone</button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {!!devices.length && <ul aria-label="Authorized Android devices">
        {devices.map(device => <li key={device.id} className="shuttle-row">
          <DevicePhoneMobileIcon aria-hidden="true" />
          <strong>{device.name}</strong><span>{device.connection}</span>
          <button className="station-button" disabled={busy} aria-label={'Control ' + device.name + ' over ' + device.connection}
            onClick={() => control(device.id)}>Control phone</button>
        </li>)}
      </ul>}
      <details>
        <summary>Set up an Android phone</summary>
        <ol>
          <li>Install Shuttle on the phone and scrcpy 4.1 or later on this PC using WinGet.</li>
          <li>Unlock the phone. Authorize USB debugging or pair wireless debugging with this PC.</li>
          <li>Choose Find phone, check the name and connection, then choose Control phone. Confirm in Windows.</li>
        </ol>
        <p>Close the scrcpy window to stop control. Local phone control is unavailable on iOS.</p>
      </details>
    </div>
  </section>;
}

// Each visit starts fresh. A delayed completion can only update its original
// component, and hidden tabs retain neither account activity nor device choices.
export default function Shuttles({ workspace, connected, onConnect }) {
  return <div className="station-page shuttles-page">
    <header className="page-heading"><div><div className="eyebrow">STATION</div><h1>Shuttles</h1></div></header>
    <AccountSessions workspace={workspace} connected={connected} onConnect={onConnect} />
    <AndroidPhones workspace={workspace} />
  </div>;
}
