import React, { useEffect, useState } from 'react';
import { ArrowPathIcon, KeyIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import './agent-fabrics.css';

const labels = {
  ready:'Available', busy:'Busy', blocked:'Blocked', offline:'Offline', unknown:'Unknown', unassigned:'Unassigned',
  waiting:'Waiting', candidate:'Candidate', unavailable:'Unavailable', invalid:'Invalid assignment', disabled:'Disabled',
  model_missing:'Model missing', incompatible:'Incompatible', team_only:'Team catalog only',
};
function State({ state }) {
  return <span className="af-state" data-state={state}>{Object.hasOwn(labels, state) ? labels[state] : 'Unknown'}</span>;
}

function Workstream({ workspace, workstreams }) {
  const [id, select] = useState('');
  const [placement, report] = useState(null);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    if (!id) return;
    let current = true, timer;
    report(null);
    call('agents.placement', { workspace: workspace.key, id: Number(id) }).then(data => {
      if (!current) return;
      const remaining = Date.parse(data.checked_at) + 30000 - Date.now();
      const expired = {detail:'This observation expired. Check placement again.'};
      if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 35000) return report(expired);
      report(data);
      timer = setTimeout(() => report(expired), Math.min(remaining, 30000));
    }).catch(() => {
      if (current) report({detail:'Slipstream could not provide placement for this workstream.'});
    });
    return () => { current = false; clearTimeout(timer); };
  }, [id, workspace.key, refresh]);
  useEffect(() => {
    if (id && !workstreams?.some(lane => String(lane.id) === id)) { select(''); report(null); }
  }, [id, workstreams]);
  if (!workstreams?.length) return null;
  return <div className="af-workstream">
    <label>Slipstream agent
      <select value={id} onChange={event => { report(null); select(event.target.value); }}>
        <option value="">Select a workstream</option>
        {workstreams.map(lane => <option key={lane.id} value={lane.id}>{lane.name}</option>)}
      </select>
    </label>
    {id && <button className="station-button quiet" onClick={() => reload(n => n+1)}>Check placement</button>}
    {id && <div className="af-lookup" role="status">{placement ? <>
      <State state={placement.state} />
      <strong>{[placement.home, placement.model || placement.current_model].filter(Boolean).join(' · ')}</strong>
      {placement.fabric && <span>Fabric {placement.fabric}</span>}
      {placement.state === 'candidate' && Array.isArray(placement.workers) &&
        <span>{placement.workers.length} eligible {placement.workers.length === 1 ? 'worker' : 'workers'}</span>}
      <span>{placement.detail}</span>
    </> : 'Reading placement…'}</div>}
  </div>;
}

export default function AgentFabrics({ workspace, workstreams }) {
  const [refresh, reload] = useState(0);
  const [feed, display] = useState(null);
  const [editing, edit] = useState(false);
  const [error, alert] = useState('');
  const key = workspace?.key;
  useEffect(() => {
    if (!key) return;
    let active = true, expiry;
    display(null);
    alert('');
    call('agents.infrastructure', {workspace:key}).then(result => {
      if (!active) return;
      display(result);
      if (result.connected) {
        const remaining = Math.max(0, Date.parse(result.observed_at) + 30000 - Date.now());
        expiry = setTimeout(() => display({expired:true}), Math.min(30000, remaining));
      }
    }).catch(() => {
      if (active) alert('The report is unavailable. Check membership and Pulsar read access.');
    });
    return () => { active = false; clearTimeout(expiry); };
  }, [key, refresh]);
  async function manage() {
    edit(true);
    try {
      const result = await call('agents.manage', {workspace:key});
      if (result.changed) reload(n => n+1);
    } catch { alert('Station could not change the connection. Check the active workspace.'); }
    finally { edit(false); }
  }
  return <section className="agent-fabrics" aria-label="Agents">
    <div className="section-heading">
      <div><span className="eyebrow">WORKSPACE CAPACITY</span><h2>Agents</h2></div>
      {key && <div className="af-actions">
        <button className="station-button quiet" disabled={editing} onClick={manage}><KeyIcon/>Access</button>
        <button className="station-button quiet" disabled={editing || (!feed && !error)} onClick={() => reload(n => n+1)}><ArrowPathIcon/>Refresh</button>
      </div>}
    </div>
    <div className="surface af-panel">
      <div className="af-context" role="status">
        {!key ? 'Connect a workspace to see agent capabilities.' : error || (!feed ? 'Reading agent capacity…' :
          feed.expired ? 'Snapshot expired. Refresh to see current capacity.' :
          feed.refresh_membership ? 'Open this workspace in Pulsar to refresh Nexus membership, then select Refresh.' :
          !feed.connected ? 'Use Access to connect this workspace’s Pulsar read token.' :
          [workspace.name, 'Observed ' + new Date(feed.observed_at).toLocaleTimeString(), 'No slots reserved'].join(' · '))}
      </div>
      {!error && feed?.connected && <ul className="af-list">
        {feed.capabilities.map(row => <li key={row.agent + '/' + row.capability}>
          <div className="af-identity"><strong>{row.agent}</strong><span>{row.capability}</span></div>
          <div className="af-capacity"><State state={row.state}/>{Number.isInteger(row.slots) && <span>{row.slots} free {row.slots === 1 ? 'slot' : 'slots'}</span>}</div>
          <div className="af-detail"><b>{row.dependency}</b><span>{row.detail}</span>{row.receipt && <small>{row.receipt}</small>}</div>
        </li>)}
      </ul>}
      {key && <Workstream workspace={workspace} workstreams={workstreams}/>}
    </div>
  </section>;
}
