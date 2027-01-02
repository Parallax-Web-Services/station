import React, {useEffect, useRef, useState} from 'react';
import {ArrowLeftIcon, ArrowPathIcon, ChevronRightIcon, ComputerDesktopIcon} from '@heroicons/react/20/solid';
import {call} from './bridge';
import './agents.css';

const names = {codex:'Codex', claude:'Claude', cursor:'Cursor', antigravity:'Antigravity', gemini:'Gemini', copilot:'Copilot'};
const when = value => new Date(value).toLocaleString([], {dateStyle:'medium', timeStyle:'short'});

// Do not retain an inactive window's transcripts or let a slow response
// replace a newer account's view. Poll only after the prior call completes.
function useReport(method, userId, enabled, revision, interval, offset=0, provider='', source='') {
  const [state, set] = useState({});
  useEffect(() => {
    if (!enabled) { set({}); return; }
    let canceled = false, timer;
    async function get() {
      try {
        const data = await call('activity.' + method,{userId,offset,provider,source});
        if (!canceled) set({data});
      } catch {
        if (!canceled) set({error:true});
      } finally {
        if (!canceled) timer=setTimeout(get, interval);
      }
    }
    get();
    return () => { canceled=true; clearTimeout(timer); };
  },[method,userId,enabled,revision,interval,offset,provider,source]);
  return state;
}

function Station({row, local, browse}) {
  const sessions = row.sessions || [];
  const live = sessions.filter(item=>item.active);
  const recent = sessions.filter(item=>!item.active && item.updatedAt);
  const claudeOpen = row.agents?.some(agent=>agent.provider==='claude' && agent.active);
  return <section className="agent-pc">
    <header><ComputerDesktopIcon /><h2><bdi>{row.name}</bdi></h2>
      <small>{local ? 'This PC' : 'Seen ' + when(row.seenAt)}</small>
    </header>
    <div className="agent-grid">{Object.entries(names).map(([provider,label]) => {
      const active = row.agents?.some(item=>item.provider===provider && item.active);
      const tile=<><i aria-hidden="true"/><strong>{label}</strong><span>{active ? 'Active' : 'Inactive'}</span></>;
      const state=active?'running':'';
      return provider==='codex' || provider==='claude'
        ? <button key={provider} className={state} onClick={()=>browse(provider)} title={'View '+label+' conversations'}>{tile}<ChevronRightIcon/></button>
        : <div key={provider} className={state}>{tile}</div>;
    })}</div>
    {!!live.length && <ul aria-label="Live sessions">{live.map(item=>
      <li key={item.provider+item.id}><span>{names[item.provider]}</span><bdi>{item.title}</bdi></li>)}</ul>}
    {(claudeOpen || !!recent.length) && <div className="agent-recent">
      <div><h3>Recent Claude Code sessions</h3><button onClick={()=>browse('claude')}>All Claude conversations <ChevronRightIcon/></button></div>
      {!live.some(item=>item.provider==='claude') && claudeOpen &&
        <p>Claude is open. No live Claude Code background job was found.</p>}
      {recent.map(item=><button key={item.id} onClick={()=>browse(item.provider,item.id)}>
        <span>{item.source==='windows'?'Windows':'WSL'}</span><bdi>{item.title}</bdi><small>{when(item.updatedAt)}</small><ChevronRightIcon/>
      </button>)}
      {!recent.length && <p>Open Claude’s history for synced messages. Regular Claude Desktop chats don’t appear in this list.</p>}
    </div>}
    {local && !row.wsl && <p role="status">Showing Windows apps. Start WSL with Node.js 22 or newer to discover agent sessions.</p>}
  </section>;
}

function Conversation({session, userId, back}) {
  const [page,setPage]=useState(null), [offset,setOffset]=useState(0);
  const [error,setError]=useState(false), [exporting,wait]=useState(false), [status,notice]=useState('');
  const [previous,remember]=useState([]);
  async function exportKit() {
    wait(true); notice('');
    try {
      const result=await call('activity.export',{userId,id:session.id});
      if (!result.canceled) notice('Saved private Parachute kits.');
    } catch { notice('Export failed. Check the connection and Parachute message size limits.'); }
    finally { wait(false); }
  }
  useEffect(()=>{
    let closed=false,timer;
    setPage(null);
    async function read() {
      try {
        const data=await call('activity.read',{userId,id:session.id,offset});
        if (closed) return;
        setPage(data); setError(false);
        if (data.nextOffset==null) timer=setTimeout(read,30000);
      } catch { if (!closed) { setPage(null); setError(true); } }
    }
    read();
    return ()=>{ closed=true; clearTimeout(timer); };
  },[session.id,userId,offset]);
  return <div className="agent-transcript">
    <button onClick={back}><ArrowLeftIcon/>All conversations</button>
    <button className="agent-export" disabled={exporting} onClick={exportKit}>{exporting ? 'Exporting…' : 'Export Parachute kits'}</button>
    {status && <p role="status">{status}</p>}
    <h2><bdi>{session.title}</bdi></h2>
    {previous.length>0 && <button onClick={()=>{setOffset(previous.at(-1));remember(previous.slice(0,-1));}}>Previous messages</button>}
    {error ? <p role="alert">Couldn’t load this conversation. Reopen it to try again.</p> : !page ? <p>Reading messages…</p> :
      <>{page.messages.map((message,index)=><article key={index}>
        <strong>{message.role==='user' ? 'You' : names[session.provider]}</strong>
        <p dir="auto">{message.text}</p>
      </article>)}
      {page.nextOffset!=null && <button onClick={()=>{remember([...previous,offset]);setOffset(page.nextOffset);}}>Next messages <ChevronRightIcon/></button>}</>}
  </div>;
}

function Library({userId,revision,provider,source,browse}) {
  return <>
    <nav aria-label="Conversation filters">{['','claude','codex'].map(key=>
      <button key={key} aria-pressed={provider===key} onClick={()=>browse(key)}>{names[key] || 'All agents'}</button>)}</nav>
    <History key={provider+source} {...{userId,revision,provider,source,browse}} />
  </>;
}

function History({userId,revision,provider,source,browse}) {
  const [chosen,choose]=useState(null),[query,filter]=useState('');
  const [offset,setOffset]=useState(0);
  const list=useReport('library',userId,!chosen,revision,source?12000:30000,offset,provider,source);
  if (chosen) return <Conversation session={chosen} userId={userId} back={()=>choose(null)}/>;
  if (list.error) return <p role="alert">Couldn’t read your conversation history. Refresh to try again.</p>;
  if (!list.data) return <p>Loading conversations…</p>;
  if (source) {
    const exact=list.data.sessions.find(row=>row.source===source && row.provider===provider);
    return exact ? <Conversation session={exact} userId={userId} back={()=>browse(provider)}/> :
      <div><p>This session hasn’t reached your private history yet. Keep conversation sync on at the source Station. This page will check again.</p>
      <button onClick={()=>browse(provider)}>View all {names[provider]} conversations</button></div>;
  }
  if (!list.data.sessions.length && !offset) return <p>No {names[provider]} conversations have synced yet. Check conversation sync on the source Station. This page refreshes automatically.</p>;
  const rows=list.data.sessions.filter(row=>(names[row.provider]+' '+row.title).toLowerCase().includes(query.toLowerCase()));
  return <section className="agent-library">
    <input type="search" value={query} aria-label="Find conversations" placeholder="Filter titles on this page" onChange={e=>filter(e.target.value)}/>
    {rows.map(row=><button key={row.id} onClick={()=>choose(row)}>
      <span>{names[row.provider]}</span><bdi>{row.title}</bdi><small>{when(row.updatedAt)}</small><ChevronRightIcon/>
    </button>)}
    {!rows.length && <p>No conversations on this page match that search.</p>}
    {offset>0 && <button onClick={()=>setOffset(Math.max(0,offset-100))}>Newer conversations</button>}
    {list.data.nextOffset!=null && <button onClick={()=>setOffset(list.data.nextOffset)}>Older conversations</button>}
  </section>;
}

export default function Agents({userId,connect,terminal}) {
  const [tab,select]=useState('Live'), [revision,refresh]=useState(0);
  const [filter,setFilter]=useState({provider:'',source:''});
  function browse(provider='',source='') {
    setFilter({provider,source});
    select('Conversations');
  }
  const [saving,save]=useState(false),[issue,report]=useState('');
  const [visible,show]=useState(!document.hidden);
  const alive=useRef(true);
  useEffect(()=>{
    const update=()=>show(!document.hidden);
    document.addEventListener('visibilitychange',update);
    return ()=>{alive.current=false;document.removeEventListener('visibilitychange',update);};
  },[]);
  const overview=useReport('overview',userId,visible && tab!=='Conversations',revision,12000);
  const remote=useReport('stations',userId,visible && !!userId && tab==='Live',revision,20000);
  const local=overview.data;
  async function configure(option) {
    save(true);report('');
    try {
      const settings={userId,presence:local.presence,history:local.history,[option]:!local[option]};
      await call('activity.configure',settings);
      if (alive.current) refresh(n=>n+1);
    } catch { if (alive.current) report('Couldn’t update sync. Check your Station connection.'); }
    finally { if (alive.current) save(false); }
  }
  const preference=(key,label,detail)=><div className="agent-setting">
    <div><h2>{label}</h2><p>{detail}</p></div>
    <button role="switch" aria-checked={local[key]} disabled={saving} aria-label={label} onClick={()=>configure(key)}>{local[key]?'On':'Off'}</button>
  </div>;
  return <div className="station-page agents-page">
    <div className="agents-heading"><h1>Agents</h1><button onClick={()=>refresh(n=>n+1)}><ArrowPathIcon/>Refresh</button></div>
    <nav aria-label="Agent views">{['Live','Conversations','Sync'].map(name=><button key={name} aria-pressed={tab===name}
      onClick={()=>name==='Conversations' ? browse() : select(name)}>{name}</button>)}</nav>
    {!visible ? null : tab!=='Live' && !userId ? <p><button onClick={connect}>Connect to Slipstream</button> to sync your agents across devices.</p> :
      tab==='Conversations' ? <Library userId={userId} revision={revision} {...filter} browse={browse}/> :
      <>
        {overview.error ? <p role="alert">Couldn’t read local activity. Check your connection and refresh.</p> : !local && <p role="status">Checking this PC…</p>}
        {tab==='Live' ? <>
          {local?.local && <Station row={local.local} local browse={browse}/>}
          {remote.error && <p role="alert">Other Stations are unavailable. Refresh to try again.</p>}
          {remote.data?.stations?.filter(row=>row.id!==local?.stationId).map(row=><Station key={row.id} row={row} browse={browse}/>)}
          <p>Green means an app is running or a session is reachable. To open a local session, choose <button onClick={terminal}>Terminal</button> then Agent sessions.</p>
          {local && !local.presence && <button onClick={()=>select('Sync')}>Set up sync across devices <ChevronRightIcon/></button>}
        </> : local && <section className="agent-pc">
          <header><ComputerDesktopIcon/><h2>{local.local.name}</h2><small>This PC</small></header>
          {preference('presence','Share activity','Show this computer, active agents and session titles on your Stations and Shuttle. Status expires automatically when this PC stops reporting.')}
          {preference('history','Sync conversations','Upload past and new Codex and Claude Code messages from Windows and WSL to your private account. Messages can contain secrets. Turning this off keeps previously synced copies.')}
          {local.history && <p role="status">{local.catchingUp ? 'Importing history…' : local.syncedAt ? 'Last checked '+when(local.syncedAt) : 'Checking history…'}</p>}
          {local.skippedLargeRecords>0 && <p role="alert">Skipped {local.skippedLargeRecords} source records over 32 MiB.</p>}
          <p>Sync runs while Station is open. It never grants remote control or executes a conversation.</p>
          {(issue || local.historyIssue || local.presenceIssue) && <p role="alert">{issue || local.historyIssue || local.presenceIssue}</p>}
        </section>}
      </>}
  </div>;
}
