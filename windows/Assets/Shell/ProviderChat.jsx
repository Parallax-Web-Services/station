import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpIcon, KeyIcon, PaperClipIcon, XMarkIcon } from '@heroicons/react/20/solid';
import { call } from './bridge';
import { reviewExchanges, providerHistory } from './provider-context.mjs';
import { decide, enabledModels, modelsFor, productAdvice, providers, retentionNotice, routerInput, tasks, textTasks } from './slipstream-v1.mjs';
import { timing } from './route-observations.mjs';
import { useParallaxRouter } from './use-parallax-router.mjs';
import './provider-chat.css';

const names = { parallax:'Parallax · Gemma', auto:'Auto', openai:'OpenAI', anthropic:'Anthropic' };
const pending = new Map();
const composers = new Map();
const localChats = new Set();
export const confirmLeaveChat = id => !localChats.has(id) ||
  window.confirm('Closing or moving this tab clears its Auto and cloud chats. Continue?');
window.station.takeProviderRequest = ticket => {
  const request = pending.get(ticket);
  pending.delete(ticket);
  return request;
};
export const cloudComposer = id => composers.get(id);

export function ProviderKeys({ workspace, active, run }) {
  const [links,setLinks] = useState({});
  useEffect(() => {
    if (!active) return;
    let current = true;
    for (const provider of providers) {
      run(async () => {
        const link = await call('provider.status',{workspace,provider});
        if (current) setLinks(old => ({...old,[provider]:link}));
      });
    }
    return () => { current = false; };
  }, [active,workspace]);
  return <section className="surface settings-section provider-keys">
    <h2>Personal API keys</h2>
    <p>Link a key for this workspace on this Windows device. Choose a provider in Ask Parallax to use it. Your provider bills API usage directly.</p>
    {providers.map(provider => <div key={provider}>
      <span><strong>{names[provider]}</strong><small>{links[provider]?.model}</small></span>
      <button className="station-button quiet" disabled={!active} onClick={() => run(async () => {
        const link = await call('provider.manage',{workspace,provider});
        setLinks(old => ({...old,[provider]:link}));
      })}><KeyIcon/>{links[provider]?.linked ? 'Manage key' : 'Link API key'}</button>
    </div>)}
  </section>;
}

function ImagePreview({image}) {
  const dialog = useRef(null);
  return <>
    <button className="cloud-image" type="button" onClick={() => dialog.current.showModal()}><img src={image} alt="Preview screenshot"/></button>
    <dialog ref={dialog} className="cloud-zoom"><button type="button" onClick={() => dialog.current.close()}>Close preview</button><img src={image} alt="Attached screenshot"/></dialog>
  </>;
}

function AutoModels({links,enabled,excluded,change,disabled}) {
  const dialog = useRef(null);
  const linked = providers.filter(id=>links[id]?.linked);
  if (!linked.length) return null;
  const hidden = linked.flatMap(id=>modelsFor(id,links[id])).filter(model=>excluded.includes(model.id));
  return <>
    <button type="button" className="route-manage" disabled={disabled} aria-haspopup="dialog"
      onClick={()=>dialog.current.showModal()}>Models in Auto{hidden.length ? ' · '+hidden.length+' excluded' : ''}</button>
    <dialog ref={dialog} className="auto-models" aria-label="Models in Auto">
      <div><h2>Models in Auto</h2><button type="button" aria-label="Close model choices" onClick={()=>dialog.current.close()}><XMarkIcon/></button></div>
      <p>Choose which models Auto can use in this tab. Parallax stays available. Allow each provider separately in the chat header.</p>
      {linked.map(id=><fieldset key={id}>
        <legend>{names[id]}{enabled[id] ? '' : ' · Provider off'}</legend>
        {modelsFor(id,links[id]).map(m=><label key={m.id}>
          <input type="checkbox" disabled={disabled} checked={!excluded.includes(m.id)}
            aria-label={'Allow '+m.name+' in Auto'} onChange={e=>change(e.target.checked ?
              excluded.filter(model=>model!==m.id) : [...excluded,m.id])}/>
          <span>{m.name}</span>
          {retentionNotice(m.id) && <small>30-day retention*</small>}
        </label>)}
      </fieldset>)}
      {linked.includes('anthropic') && <p>* Anthropic generally requires 30-day retention for these models. Account exceptions may apply.</p>}
      <div><small>Changes apply immediately in this tab.</small>
        <button type="button" className="station-button" onClick={()=>dialog.current.close()}>Done</button></div>
    </dialog>
  </>;
}

export default function ProviderChat({tab, active, provider, setProvider, launch, openSpecialist}) {
  const [links,setLinks] = useState({}), [error,setError] = useState('');
  const [text,setText] = useState(''), [image,setImage] = useState('');
  const [history,setHistory] = useState({openai:[],anthropic:[],auto:[]});
  const [earlier,setEarlier] = useState([]), [include,setInclude] = useState([]);
  const [busy,setBusy] = useState(false), [preparing,setPreparing] = useState(false);
  const [privateOnly,setPrivateOnly] = useState(false);
  const [sending,setSending] = useState(false);
  const [connecting,setConnecting] = useState(false);
  useEffect(() => {
    if (active && launch) return launch.cancel;
  },[active,launch]);
  const input = useRef(null), picker = useRef(null), log = useRef(null), review = useRef(null);
  const lastDraft = useRef(null);
  const [manual,setManual] = useState({}), [enabled,setEnabled] = useState({});
  const [excluded,setExcluded] = useState([]);
  const [override,setOverride] = useState(''), [priority,setPriority] = useState('balanced');
  const [generalist,setGeneralist] = useState('');
  const [taskChoice,setTaskChoice] = useState(''), [optionsOpen,setOptionsOpen] = useState(false);
  const [adapt,setAdapt] = useState(true), [autoPrivate,setAutoPrivate] = useState(false);
  const restrict = privateOnly || autoPrivate;
  const preferenceKey = 'station.slipstream.v1.' + tab.workspace;
  const [preference,setPreference] = useState(() => {
    try { return JSON.parse(localStorage.getItem(preferenceKey)) || {}; } catch { return {}; }
  });
  const local = provider !== 'parallax', auto = provider === 'auto';
  const turns = history[provider] || [];
  const models = auto ? enabledModels(links,enabled,excluded) : modelsFor(provider,links[provider]);
  const draft = {text,image,privateOnly:restrict,previous:turns.at(-1),taskChoice};
  const advice = useParallaxRouter(active && auto ? routerInput(draft) : '');
  const routing = advice.status === 'pending' && !override;
  const rank = globalThis.parallaxRanker?.rank;
  const fallback = generalist || preference.general || 'parallax';
  const decision = auto && decide({...draft,models,preference,override,priority,advice,
    generalist:fallback,rank,observations:adapt ? turns : []});
  const assignment = active && auto && productAdvice(draft,decision,advice);
  const openProduct = assignment?.status === 'suggest' && openSpecialist?.(assignment.id);
  const selected = manual[provider] || links[provider]?.model;
  const model = auto ? decision.model : selected ? models.find(m => m.id === selected) : models[0];
  const recipient = model?.provider;
  const privateRoute = recipient === 'parallax';
  const same = turns.filter(turn => turn.provider === recipient);
  const candidates = !recipient || privateRoute ? [] : [
    ...earlier,
    ...providers.filter(id => id !== recipient).flatMap(id => reviewExchanges(history[id],names[id])),
    ...reviewExchanges(history.auto.filter(turn => turn.provider !== recipient && turn.provider !== 'parallax'),'Auto')
  ];
  const locked = busy || preparing || sending;
  const linked = !!links[auto ? recipient : provider]?.linked;
  const ready = !auto || providers.every(id => links[id]);
  const sendTo = privateRoute ? 'Parallax' : names[recipient];
  const savePreference = (value) => {
    const next = {...preference};
    if (value) next[decision.task] = value;
    else delete next[decision.task];
    try { localStorage.setItem(preferenceKey,JSON.stringify(next)); }
    catch { setError('Could not save this workspace preference.'); return; }
    if (decision.task === 'general') setGeneralist('');
    setPreference(next); setOverride(value && turns.at(-1)?.task === decision.task ? value : '');
  };
  const rate = (index,value) => setHistory(old => ({...old,auto:old.auto.map((turn,i) =>
    i === index ? {...turn,rating:turn.rating === value ? 0 : value} : turn)}));
  function clearSignals() {
    setHistory(old => ({...old,auto:old.auto.map(({rating,timing,...turn})=>turn)}));
  }
  function chooseTask(value) {
    setTaskChoice(value); setInclude([]); setError('');
  }
  useEffect(() => {
    setInclude([]);
    if (review.current) review.current.open = false;
  },[provider,model?.id]);

  useEffect(() => {
    if (text || image || sending || Object.values(history).some(list => list.length)) localChats.add(tab.browserId);
    return () => { localChats.delete(tab.browserId); };
  },[tab.browserId,text,image,sending,history]);

  useEffect(() => {
    if (!active || !local) return;
    let current = true;
    setLinks({});
    for (const id of auto ? providers : [provider]) {
      call('provider.status',{provider:id,workspace:tab.workspace}).then(link => {
        if (!current) return;
        setLinks(old => ({...old,[id]:link}));
        if (!link.linked) setEnabled(old => ({...old,[id]:false}));
      }).catch(err => {
        if (!current) return;
        setLinks(old => ({...old,[id]:{linked:false}}));
        setEnabled(old => ({...old,[id]:false})); setError(err.message);
      });
    }
    input.current?.focus();
    return () => { current = false; };
  }, [provider,active,tab.workspace]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [provider,turns.length,sending,active]);

  async function choose(next) {
    if (locked || next === provider) return;
    if (launch?.busy) { setError('Wait for the conversation or cancel the pending action.'); return; }
    setBusy(true); setInclude([]); setOverride(''); setTaskChoice(''); setOptionsOpen(false); setError('');
    try {
      if (!local) {
        const snapshot = launch ? launch.composer.snapshot() : await call('browser.askContext',{id:tab.browserId});
        setEarlier(reviewExchanges(snapshot?.earlier,'Parallax'));
        setPrivateOnly(!!snapshot?.privateOnly);
        // Carry an unsent draft only into a blank composer. A private draft stays in Parallax.
        const draft = snapshot?.draft;
        if (!snapshot?.privateOnly && typeof draft?.text === 'string' && typeof draft?.image === 'string' &&
            draft.text.length <= 6000 && (!draft.image || /^data:image\/(png|jpeg|webp);base64,/.test(draft.image))) {
          if (!text && !image && (draft.text !== lastDraft.current?.text || draft.image !== lastDraft.current?.image)) {
            setText(draft.text); setImage(draft.image);
            lastDraft.current = draft;
          }
        } else lastDraft.current = null;
      } else if (next === 'parallax') {
        // Parallax owns the original. A later private send must not leave a
        // stale copy waiting in the cloud composer. Keep local edits only.
        if (lastDraft.current && (text || image)) {
          if (text === lastDraft.current.text) setText('');
          if (image === lastDraft.current.image) setImage('');
          lastDraft.current = null;
        }
        setEarlier([]);
        setPrivateOnly(false);
      }
      setProvider(next);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function manage(id = provider) {
    setBusy(true); setError('');
    try {
      const link = await call('provider.manage',{workspace:tab.workspace,provider:id,model:manual[id]});
      setLinks(old => ({...old,[id]:link}));
      if (link.model !== links[id]?.model) setManual(old => ({...old,[id]:link.model}));
      if (!link.linked) setEnabled(old => ({...old,[id]:false}));
    }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function attach(files) {
    if (locked || image || files.length !== 1) { setError('Attach one image at a time. Remove the current attachment first.'); return; }
    setPreparing(true); setError('');
    try { setImage((await window.prepareChatImage(files[0])).url); setTaskChoice(''); }
    catch (err) { setError(err.message); }
    finally { setPreparing(false); input.current?.focus(); }
  }

  useEffect(() => {
    if (!local) return;
    composers.set(tab.browserId, async (question,src) => {
      if (locked) throw Error('Wait for the current message.');
      if ((text && question && text !== question) || (src && image)) throw Error('Send or clear your current provider draft first.');
      if (question) setText(question);
      if (src instanceof File) await attach([src]);
      else if (src) {
        const [header,data] = src.split(',');
        await attach([new File([Uint8Array.from(atob(data),ch => ch.charCodeAt(0))],'Screenshot',{type:header.slice(5,-7)})]);
      }
      requestAnimationFrame(() => input.current?.focus());
    });
    return () => { composers.delete(tab.browserId); };
  },[local,tab.browserId,locked,text,image]);

  async function submit(event) {
    event.preventDefault();
    if (locked || routing || !ready || !active || !model || (!privateRoute && !linked) || (!text.trim() && !image)) return;
    const question = text.trim() || 'Explain this screenshot.';
    const context = providerHistory(same,candidates,include);
    const ticket = crypto.randomUUID();
    const request = {question, image, history:context.history};
    if (privateRoute) request.parentId = same.at(-1)?.parentId;
    pending.set(ticket,request);
    setSending(true); setError('');
    const start = performance.now();
    try {
      if (privateRoute && launch) {
        setConnecting(true);
        await launch.waitForConnection();
        setConnecting(false);
      }
      const response = await call('provider.send',{provider:recipient,workspace:tab.workspace,id:tab.browserId,
        ticket,model:model.id,defaultModel:links[recipient]?.model});
      if (!response?.text) throw Error('The provider did not return a reply.');
      const turn = {question, answer:response.text, image, provider:recipient, model:model.id,
        title:privateRoute ? response.model : model.name, shared:context.shared, task:decision?.task,
        parentId:response.parentId, private_only:privateRoute};
      if (auto && adapt && !privateRoute && !['general','tools'].includes(turn.task)) {
        const inputSize = context.history.reduce((n,pair) => n + pair.question.length + pair.answer.length,question.length);
        turn.timing = timing(performance.now()-start,inputSize,response.text.length,!!image);
      }
      setHistory(old => ({...old,[provider]:[...old[provider],turn]}));
      setInclude([]); setOverride(''); setTaskChoice(''); setText(''); setImage('');
      if (review.current) review.current.open = false;
    } catch (err) { setError(err.message.endsWith('Your draft is still here.') ? err.message : err.message + ' Your draft is still here.'); }
    finally { pending.delete(ticket); setConnecting(false); setSending(false); requestAnimationFrame(() => input.current?.focus()); }
  }

  return <>
    <div className="provider-switch" role="group" aria-label="Send to">
      <span>Send to</span>
      {Object.keys(names).map(id => <button key={id} data-provider={id} disabled={locked} aria-pressed={provider === id}
        onClick={() => choose(id)}>{names[id]}</button>)}
      {local && !auto && <button className="provider-key" onClick={() => manage()} disabled={locked}><KeyIcon/>{linked ? 'Manage key' : 'Link API key'}</button>}
      {!local && error && <small role="alert">{error}</small>}
    </div>
    {local && <div className={'provider-chat'+(!turns.length ? ' empty' : '')}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={event => { event.preventDefault(); attach([...event.dataTransfer.files]); }}
      onPaste={event => {
        const clipboard = event.clipboardData;
        const files = clipboard.files.length ? [...clipboard.files] :
          [...clipboard.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
        if (!files.length) return;
        event.preventDefault(); attach(files);
      }}>
      <div className={'provider-heading'+(auto ? ' auto-heading' : '')}>
        {auto ? <>
          <strong>Slipstream v1.0</strong>
          <span className="allow-auto">Allow</span>
          {providers.map(id => links[id]?.linked ?
            <label key={id}><input type="checkbox" aria-label={'Allow '+names[id]+' in Auto'} disabled={locked || restrict} checked={!!enabled[id] && !restrict}
              onChange={e => {setEnabled({...enabled,[id]:e.target.checked});setInclude([]);}}/>{names[id]}</label>
            : <button type="button" key={id} disabled={locked || !ready} className="station-button quiet" onClick={() => manage(id)}>Link {names[id]}</button>)}
          <select aria-label="Routing priority" disabled={locked} value={priority} onChange={e => {setPriority(e.target.value);}}>
            <option value="balanced">Task fit</option><option value="economy">Lower cost</option><option value="quality">Higher capability</option>
          </select>
          <label>Generalist
            <select aria-label="Generalist for this tab" title="Used for general chat and uncertain tasks" disabled={locked || !ready || restrict}
              value={restrict ? 'parallax' : fallback} onChange={e => {setGeneralist(e.target.value);setInclude([]);}}>
              {!models.some(m=>m.id === fallback) && <option disabled value={fallback}>Unavailable · {fallback}</option>}
              {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </> : <>
          <strong>{names[provider]}</strong>
          <select aria-label="Model" value={model?.id || selected || ''} disabled={locked || !links[provider]}
            onChange={e => {setManual({...manual,[provider]:e.target.value}); setInclude([]);setError('');}}>
            {!model && selected && <option disabled value={selected}>Unavailable · {selected}</option>}
            {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {model ? <span className="model-id">{model.id}</span> : <span role="status">Choose an available model.</span>}
        </>}
        <button type="button" className="station-button quiet" disabled={locked} onClick={() => {
          if ((text || image || turns.length) && !window.confirm('Clear this provider chat and its draft from this tab?')) return;
          setHistory(old => ({...old,[provider]:[]})); setOverride(''); setTaskChoice(''); setText(''); setImage(''); setError(''); setInclude([]); input.current?.focus();
        }}>New chat</button>
      </div>
      {!turns.length && <section className="provider-intro">
        <img src="/assets/parallax-mark.svg" alt=""/>
        {auto ? <>
          <h1>What do you need help with?</h1>
          <p>Slipstream chooses a model as you type. Review the choice before sending.</p>
          <p>{privateOnly ? 'Private resources only is on in Parallax. Auto stays private.' :
            autoPrivate ? 'Private only is on for Auto in this tab.' : 'Enable linked providers above for this tab. Their API charges apply.'}</p>
        </> : <>
          <h1>{linked ? 'Ask '+names[provider] : 'Use your own '+names[provider]+' key'}</h1>
          <p>Messages and attached images go directly to {names[provider]}. API charges apply.</p>
          {privateOnly && <p>Your private Parallax draft stays in Parallax.</p>}
          {!linked && <button className="station-button" disabled={locked} onClick={() => manage()}><KeyIcon/>Link {names[provider]} API key</button>}
        </>}
      </section>}
      {turns.length > 0 && <div className="provider-log" ref={log} role="log">
        {turns.map((turn,index) => <article key={index}>
          <div className="cloud-question">{turn.image && <ImagePreview image={turn.image}/>}<p>{turn.question}</p></div>
          <h3>{turn.title}{turn.shared ? ' · '+turn.shared+' shared '+(turn.shared === 1 ? 'exchange' : 'exchanges') : ''}</h3>
          <p>{turn.answer}</p>
          <button className="station-button quiet" onClick={() => call('clipboard.copy',{text:turn.answer}).catch(err => setError(err.message))}>Copy reply</button>
          {auto && adapt && rank && turn.provider !== 'parallax' && !['private','general','tools'].includes(turn.task) &&
            <span className="route-rating" role="group" aria-label="Rate this model for similar tasks in this chat">
              {[1,-1].map(value => <button key={value} type="button" disabled={locked}
                aria-pressed={turn.rating === value} onClick={()=>rate(index,value)}>
                {value === 1 ? 'Good fit' : 'Poor fit'}</button>)}
              {turn.rating ? 'Rated in this chat' : ''}
            </span>}
        </article>)}
      </div>}
      <form className="provider-form" onSubmit={submit}>
        {assignment?.status === 'suggest' && <div className="route-preview product-suggestion">
          <div aria-live="polite"><strong>Suggested specialist · {assignment.name}</strong>
            <span>{assignment.label} · {openProduct ? 'Opening the app leaves your draft here.' : 'No launcher in this workspace.'}</span>
          </div>
          {openProduct && <button type="button" onClick={openProduct} disabled={locked}>Open {assignment.name}</button>}
        </div>}
        {auto && <div className="route-preview">
          <div aria-live="polite"><strong>{routing ? 'Checking task on this device…' : decision.evidence[0] + (decision.chosen ? ' · Your choice' : '')}</strong>
            <span>{!ready ? 'Checking linked providers…' : routing ? 'Slipstream v1.0' :
              (advice.status === 'unavailable' || advice.status === 'too-long' ? 'Using local rules · ' : '') + decision.reason}</span>
          </div>
          <select aria-label="Model for this message" value={decision.locked ? '' : override} disabled={locked || decision.locked || !ready}
            onChange={e => {setOverride(e.target.value);setInclude([]);setError('');}}>
            <option value="">Auto · {override ? 'Use recommendation' : model?.name || 'Choose a model'}</option>
            {override && !models.some(m=>m.id === override) && <option value={override} disabled>Unavailable · {override}</option>}
            {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <button type="button" aria-expanded={optionsOpen} disabled={locked}
            onClick={() => setOptionsOpen(!optionsOpen)}>Routing options</button>
          {!decision.locked && advice.status !== 'pending' && tasks[decision.task] && override && model && preference[decision.task] !== model.id &&
            <button disabled={locked} type="button" onClick={() => savePreference(model.id)}>Remember for {tasks[decision.task].toLowerCase()}</button>}
          {!decision.locked && advice.status !== 'pending' && preference[decision.task] &&
            <button disabled={locked} type="button" onClick={() => savePreference('')}>Reset this choice</button>}
        </div>}
        {auto && optionsOpen && <section className="route-options" aria-label="Auto routing options">
          <div>
            <label>Task for this message
              <select aria-label="Task for this message" value={decision.locked || image ? '' : taskChoice}
                disabled={locked || decision.locked || !!image} onChange={e => chooseTask(e.target.value)}>
                <option value="">Detect automatically</option>
                {textTasks.map(id => <option key={id} value={id}>{tasks[id]}</option>)}
              </select>
            </label>
            <label title={privateOnly ? 'Private resources only is on in Parallax.' : 'Use private Parallax in this tab.'}>
              <input type="checkbox" checked={restrict} disabled={locked || privateOnly} onChange={e => {
                setAutoPrivate(e.target.checked); setOverride(''); chooseTask('');
              }}/>Private only in Auto
            </label>
            <label>
              <input type="checkbox" checked={adapt} disabled={locked} onChange={e => {
                setAdapt(e.target.checked); if (!e.target.checked) clearSignals();
              }}/>{rank ? 'Use ratings and speed' : 'Use response times'}
            </label>
            <AutoModels links={links} enabled={enabled} excluded={excluded} disabled={locked || restrict}
              change={value=>{setExcluded(value);setInclude([]);setError('');}}/>
          </div>
          {!decision.locked && !image && advice.abstained && advice.alternatives?.length > 1 &&
            <div className="route-suggestions">Possible tasks
              {advice.alternatives.filter(id=>textTasks.includes(id)).map(id=>
                <button key={id} type="button" disabled={locked} onClick={()=>chooseTask(id)}>{tasks[id]}</button>)}
            </div>}
          <p>{decision.locked ? 'Only private Parallax can receive this request.' :
            image ? 'The attachment determines the task.' :
            'This task applies once. A model you select takes priority.'}</p>
          {adapt && <p>{rank ? 'Auto uses up to eight ratings and response times' : 'Auto uses response times'} per model and task. Turn this off to clear them.</p>}
        </section>}
        {retentionNotice(model?.id) && <p className="model-notice">{retentionNotice(model.id)}</p>}
        {candidates.length > 0 && <details ref={review} className="provider-context">
          <summary>{include.length ? 'Sharing '+include.length+' earlier '+(include.length === 1 ? 'exchange' : 'exchanges')+' with '+sendTo : 'Include earlier messages from other chats'}</summary>
          <p>Select up to six exchanges to share with {sendTo} for this send. Only the text shown here will be shared.</p>
          {candidates.map((turn,i) => <label key={i}>
            <input type="checkbox" disabled={locked || (include.length >= 6 && !include.includes(i))} checked={include.includes(i)}
              onChange={e => setInclude(e.target.checked ? [...include,i] : include.filter(item => item !== i))}/>
            <span><strong>{turn.source}</strong><b>You</b>{turn.question}<b>Reply</b>{turn.answer}</span>
          </label>)}
        </details>}
        {image && <div className="cloud-attachment"><ImagePreview image={image}/><button type="button" disabled={locked} aria-label="Remove attachment" onClick={() => setImage('')}><XMarkIcon/></button></div>}
        <textarea ref={input} value={text} onChange={event => {setText(event.target.value);if (!event.target.value) setTaskChoice('');}} maxLength={6000} rows={2} disabled={sending}
          aria-label={auto ? 'Message Auto' : 'Message '+names[provider]} placeholder={auto ? 'Ask a question or paste a screenshot…' : 'Message '+names[provider]+' or paste a screenshot…'}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault(); if (!event.repeat) event.target.form.requestSubmit();
            }
          }}/>
        <div className="provider-actions">
          <input type="file" hidden accept="image/jpeg,image/png,image/webp" ref={picker} onChange={event => {
            if (event.target.files.length) attach([...event.target.files]); event.target.value='';
          }}/>
          <button type="button" className="station-button quiet" disabled={locked || !!image} onClick={() => picker.current.click()}><PaperClipIcon/>Attach image</button>
          {connecting && <button type="button" className="station-button quiet" onClick={launch.cancel}>Cancel</button>}
          <button className="station-button" type="submit" disabled={locked || routing || !ready || !model || (!privateRoute && !linked) || (!text.trim() && !image)}>
            {connecting ? 'Connecting…' : sending ? 'Waiting for '+sendTo+'…' : routing ? 'Checking…' : sendTo ? 'Send to '+sendTo : 'Choose a model'}<ArrowUpIcon/>
          </button>
        </div>
        {(preparing || error) && <p className="provider-error" role="status">{preparing ? 'Preparing image…' : error}</p>}
      </form>
      <p className="provider-hint">{privateRoute ? 'Private requests appear in Parallax → Recent' : same.length ?
        Math.min(6,same.length)+' prior '+sendTo+' '+(same.length === 1 ? 'exchange' : 'exchanges')+' included' :
        'Station clears cloud chats when this tab closes'} · Shift+Enter for a new line</p>
    </div>}
  </>;
}
