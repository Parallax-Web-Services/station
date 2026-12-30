import React, { useEffect, useState } from 'react';
import { call } from './bridge';

function WindowsBrowser({ active, run }) {
  const [defaults, setDefaults] = useState({});
  const [opening, setOpening] = useState(false);
  const [registered, setRegistered] = useState(false);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const refresh = () => run(async () => {
      const value = await call('browser.defaults');
      if (current) setDefaults(value);
    });
    refresh();
    window.addEventListener('focus', refresh);
    return () => { current = false; window.removeEventListener('focus', refresh); };
  }, [active]);

  const isDefault = defaults.http && defaults.https;
  const partial = defaults.http ? 'HTTP' : defaults.https ? 'HTTPS' : '';
  const configure = () => run(async () => {
    setOpening(true);
    try {
      await call('browser.registerDefault');
      setRegistered(true);
    } finally { setOpening(false); }
  });
  return <div className="windows-default">
    <div>
      <h3>Default browser for Windows</h3>
      <p role="status">{isDefault ? 'Station opens HTTP and HTTPS links from other apps in separate browsing tabs.'
        : partial ? 'Station currently opens ' + partial + ' links. Select both HTTP and HTTPS in Windows to finish setup.'
        : registered ? 'In Windows Default apps, select Parallax Station for HTTP and HTTPS.'
        : 'Open links from other apps in Station tabs. Windows will ask you to choose Parallax Station for HTTP and HTTPS.'}</p>
    </div>
    {isDefault
      ? <button className="station-button quiet" onClick={() => run(() => call('browser.defaultSettings'))}>Manage in Windows</button>
      : <button className="station-button" disabled={opening} onClick={configure}>{registered || partial ? 'Finish setup in Windows' : 'Use Station as default browser'}</button>}
  </div>;
}

export default function BrowserControls({ active, run, openBrowser }) {
  const [mode,setMode]=useState('station'),[address,setAddress]=useState(''),[message,setMessage]=useState('');
  useEffect(()=>{run(async()=>setMode((await call('browser.preferences')).linkMode));},[]);
  return <section className="surface browser-settings"><h2>Browser behavior</h2>
    <WindowsBrowser active={active} run={run} />
    <label className="field">Open web links from Station in<select aria-label="Open web links in" value={mode} onChange={event=>{const next=event.target.value;run(async()=>{await call('browser.preferences.save',{linkMode:next});setMode(next);});}}><option value="station">Station tabs</option><option value="external">Another browser</option></select></label>
    <p>Sign-in opens outside Station. If Station is your default, choose another browser when Windows prompts you. App sessions stay separate.</p>
    <details className="browser-bookmark">
      <summary>Send pages from another browser</summary>
      <p>Enable Station links and add the bookmark to your browser. It sends only the current HTTPS address.</p>
      <div className="browser-setting-actions">
        <button className="station-button quiet" onClick={()=>run(async()=>{await call('browser.registerLinks');setMessage('Browser-to-Station links are enabled for your Windows account.');})}>Enable browser-to-Station links</button>
        <button className="station-button quiet" onClick={()=>run(async()=>{await call('clipboard.copy',{text:"javascript:location.href='parallax-station://open?url='+encodeURIComponent(location.href)"});setMessage('Bookmark address copied. Create a browser bookmark named Send to Station and paste this as its address.');})}>Copy Send to Station bookmark</button>
      </div>
      {message&&<p role="status">{message}</p>}
    </details>
    <form className="browser-open-form" onSubmit={event=>{event.preventDefault();openBrowser(address,'Browser',{forceInside:true});}}><label className="field">Open a page in this workspace<input aria-label="Open address in Station" type="url" required value={address} onChange={event=>setAddress(event.target.value)} placeholder="https://…" /></label><button className="station-button" type="submit">Open in Station</button></form>
  </section>;
}
