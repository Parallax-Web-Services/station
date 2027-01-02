import React, { useEffect, useState } from 'react';
import { ArrowPathIcon, ArrowUpRightIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './nebula.css';

function Identity({ identity }) {
  if (!identity) return <p role="status">Nucleus could not read this profile. Check its configuration and refresh.</p>;
  if (!identity.node_id) return null;
  const role = identity.node_id === identity.owner_id ? 'Owner' : 'Member';
  return <details className="nebula-identity">
    <summary>{identity.fabric_id ? role + ' · ' : ''}Node <code>{identity.node_id.slice(0, 12)}</code></summary>
    <dl>
      {identity.fabric_id && <><dt>Fabric ID</dt><dd><code>{identity.fabric_id}</code></dd></>}
      <dt>Device fingerprint</dt><dd><code>{identity.node_id}</code></dd>
    </dl>
  </details>;
}

function MeldService({ service }) {
  const { identity, state, kind } = service;
  const label = kind === 'gateway' ? 'Gateway' : 'Worker';
  const tone = state === 'active' ? 'completed' : state === 'failed' ? 'failed' : '';
  return <div className="nebula-row" data-meld-service={kind}>
    <img src="/assets/nebula-mark.png" alt="" />
    <div className="nebula-profile">
      <h3>Meld{identity?.name && <> · <bdi>{identity.name}</bdi></>}</h3>
      <Identity identity={identity} />
    </div>
    <span className={'status status-' + tone}><i />{label} {state}</span>
  </div>;
}

export default function NebulaMembership({ active, openBrowser }) {
  const [inventory, setInventory] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!active) return;
    let current = true;
    setLoading(true);
    setError('');
    call('nebula.inventory').then(result => {
      if (current) setInventory(result);
    }).catch(error => {
      if (current) { setInventory(null); setError(error.message); }
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [active, refresh]);

  async function action(method, success, consoleAction) {
    setBusy(true);
    setMessage('');
    try {
      const result = await call('nebula.' + method, consoleAction ? { action: consoleAction } : {});
      if (result.canceled) return;
      if (!consoleAction) setInventory(previous => ({ ...previous, identity: result }));
      setMessage(success);
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const identity = inventory?.identity;
  const services = [...(inventory?.services || [])].sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active'));
  const managed = identity?.node_id && services.some(service => service.identity?.node_id === identity.node_id);
  const disabled = busy || loading;
  return <section className="nebula-membership" aria-label="Local Nebula membership">
    <div className="section-heading">
      <h2>Local Nebula fabrics</h2>
      <button className="station-button quiet" disabled={disabled} onClick={() => setRefresh(n => n + 1)}>
        <ArrowPathIcon />{loading ? 'Checking…' : 'Refresh'}
      </button>
    </div>
    <div className="surface" aria-busy={loading}>
      {error && <p role="alert">{error}</p>}
      {loading && !inventory && <p role="status">Looking for Nucleus profiles in WSL…</p>}
      {services.map((service, index) => <MeldService key={service.identity?.node_id || index} service={service} />)}
      {inventory && !managed && <>
        <div className="nebula-row">
          <div className="nebula-profile">
            <h3>Default WSL profile{identity?.name && <> · <bdi>{identity.name}</bdi></>}</h3>
            <Identity identity={identity} />
            {identity && !identity.fabric_id && <p>{services.length ? 'Joining here leaves the Meld profiles unchanged.' : 'This profile has not joined a fabric.'}</p>}
          </div>
          {identity && <button className="station-button quiet" disabled={disabled} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Close' : identity.fabric_id ? 'Connection options' : 'Join Nebula'}
          </button>}
        </div>
        {identity && open && <div className="nebula-actions">
          {identity.fabric_id ? <>
            <p>For a cross-network connection, register this machine and enable relay access in Positronic. Keep the Nucleus terminal open while connected. Press Ctrl+C to stop.</p>
            <div className="button-row">
              <button className="station-button" disabled={disabled} onClick={() => action('console', 'Compare the fingerprint and follow the approval instructions in the terminal.', 'enroll')}>Register for relay access</button>
              <button className="station-button" disabled={disabled} onClick={() => action('console', 'The terminal shows the relay session and resource map.', 'relay')}>Connect via Nebula relay</button>
              <button className="station-button" disabled={disabled} onClick={() => action('console', 'The terminal shows the private network session and resource map.', 'direct')}>Connect on private network</button>
            </div>
          </> : <>
            <p>Open the fabric owner's invitation, save the signed request and send it to the owner privately. Compare the device fingerprint, then import the grant they return.</p>
            <div className="button-row">
              <button className="station-button" disabled={disabled} onClick={() => action('request', 'Request saved. Send it to the owner and compare the fingerprint.')}>Open invitation</button>
              <button className="station-button" disabled={disabled} onClick={() => action('accept', 'The signed membership grant was accepted.')}>Import signed grant</button>
            </div>
          </>}
          <p role="status">{busy ? 'Waiting for Nucleus…' : message}</p>
        </div>}
      </>}
    </div>
    <div className="nebula-operations">
      <span>Station shows local service status. Check Meld for connected workers and live jobs.</span>
      <button className="station-button quiet" onClick={() => openBrowser('https://meld.parallax.link/admin/operations', 'Meld Operations')}>Meld Operations<ArrowUpRightIcon /></button>
    </div>
  </section>;
}
