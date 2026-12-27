// Reuse one composer and image pipeline. The local first screen has no
// network access. The isolated hosted page owns submission and history.
(function install(launch) {
  'use strict';
  async function prepareAttachment(source) {
    const blob = await prepare(source);
    const url = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('Could not read this image.'));
      reader.readAsDataURL(blob);
    });
    return {blob,url};
  }
  if (location.origin === 'https://station-shell.invalid' && !launch) {
    window.prepareChatImage = prepareAttachment;
    window.createAskComposer = options => install(options);
    return;
  }
  const config = document.querySelector('meta[name="orbit-tasks"][data-nexus-tasks]');
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
  const shell = document.querySelector('.app-shell');
  if (!launch && (!config || !csrf || !shell || document.getElementById('parallax-chat'))) return;
  const threaded = config?.hasAttribute('data-chat-threads');
  const host = document.createElement('div');
  if (launch) host.className = 'ask-composer';
  else host.id = 'parallax-chat';
  const root = host.attachShadow({mode:'open'});
  const $ = selector => root.querySelector(selector);
  const node = (name, text, cls) => {
    const el = document.createElement(name);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const mark = (launch ? '/assets/' : '/orbit/assets/') + 'parallax-mark.svg';
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host{position:fixed;inset:0;display:block;z-index:1000;background:radial-gradient(ellipse at 48% 42%,#22182e 0%,#130d1b 65%);font:15px/1.6 Inter,system-ui,sans-serif;color:#f6f1fa;text-align:left;color-scheme:dark;--line:#45364f;--quiet:#b9aac6;--accent:#dac2ff}
    :host([hidden]),[hidden]{display:none!important}
    *{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#644f72 transparent}
    button,a,textarea,input{font:inherit;color:inherit}
    button,a{display:inline-flex;align-items:center;justify-content:center;gap:7px;background:transparent;padding:7px 12px;border:1px solid transparent;border-radius:10px;font-weight:550;font-size:13px;cursor:pointer;text-decoration:none;white-space:nowrap}
    button:hover:not(:disabled),a:hover{background:#392b45;color:white}
    button:disabled{opacity:.45;cursor:default}
    :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
    svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
    main{height:100%;display:flex;flex-direction:column;position:relative}
    header,.row,.identity,.file,.actions,summary,.starters{display:flex;align-items:center;gap:8px}
    header{padding:12px clamp(10px,3vw,34px);border-bottom:1px solid #ffffff10;background:#130e1bc9;flex-wrap:wrap}
    .identity{margin-right:auto;font-weight:650;font-size:15px;gap:10px}
    .identity img{width:30px}
    header button,#attach,.starters button,.file,.outline{border-color:var(--line)}
    #tools{border-color:transparent;color:var(--quiet)}
    #scroll{overflow:auto;min-height:0;flex:1;overscroll-behavior:contain}
    #stream,footer,.intro{width:min(790px,94%);margin:0 auto}
    #stream{padding:24px 10px 14px;overflow-wrap:anywhere}
    .intro{text-align:center;margin:auto auto 24px;padding-top:22px}
    .intro img{width:68px;filter:drop-shadow(0 0 26px #bd8cff36)}
    h1,h2,p,pre{margin:0}
    h1{font-size:clamp(24px,3.3vw,36px);font-weight:600;letter-spacing:-.035em;line-height:1.25;margin:12px 0}
    .intro p{color:var(--quiet);font-size:14px}
    .starters{justify-content:center;flex-wrap:wrap;margin:18px 0 4px}
    .starters button{border-radius:24px;color:#e0d2ef;background:#20172b}
    main.empty{overflow:auto}
    main.empty #scroll{display:none}
    main.empty footer{margin-bottom:auto;padding-bottom:48px}
    .user{display:flex;align-items:flex-end;flex-direction:column;margin:12px 0 24px 9%;gap:8px}
    .user p{padding:12px 18px;border-radius:20px 20px 4px 20px;background:#3b2b4c;max-width:100%}
    article{margin:0 0 32px}
    article h2{font-size:14px;color:var(--accent);margin-bottom:8px}
    article p,.user p,pre{white-space:pre-wrap;word-break:break-word}
    pre{padding:14px;background:#0e0914;border:1px solid var(--line);border-radius:10px;overflow:auto;font:13px/1.55 Consolas,monospace;margin:12px 0;white-space:pre}
    .shot{padding:0;overflow:hidden;border:1px solid var(--line);max-width:95%;display:block}
    .shot img{max-width:100%;max-height:240px;display:block;object-fit:contain}
    .actions{margin-top:9px;flex-wrap:wrap;color:var(--quiet);font-size:12px}
    summary{cursor:pointer;padding:5px 0;color:var(--quiet)}
    summary::before{content:'▸'}details[open] summary::before{content:'▾'}
    details[open]{flex-basis:100%}
    .step{margin:4px 0;padding-left:16px}
    .actions button,.actions a{font-size:12px;padding:4px 8px}
    .warn,#notice{color:#ffc99c}
    .pending{color:var(--quiet)}
    footer{padding:4px 0 16px;flex:none}
    form{padding:14px 15px 13px;background:#251c30;border:1px solid #584567;border-radius:22px;box-shadow:0 14px 42px #0002}
    form:focus-within{border-color:#a98ad0;box-shadow:0 0 0 3px #bb8cf510}
    form.drag{outline:3px dashed #c8aaf8}
    textarea{resize:none;display:block;width:100%;min-height:58px;max-height:min(200px,26vh);background:transparent;border:0;padding:3px 4px;line-height:1.5;outline:none!important}
    textarea::placeholder{color:#b8a8c7}
    .row{gap:12px;flex-wrap:wrap}
    .row label{display:flex;align-items:center;gap:6px;color:var(--quiet);font-size:13px;cursor:pointer}
    input{accent-color:var(--accent);margin:0;width:15px;height:15px}
    #send{margin-left:auto;border-radius:50%;width:38px;height:38px;background:var(--accent);color:#1b1126;padding:0}
    #send:hover:not(:disabled){background:white;color:#1b1126}
    .hint,#notice{text-align:center;color:var(--quiet);font-size:12px;margin:9px 0 0}
    #notice:not(:empty){color:#ffd2a6;margin:0 0 8px}
    .file{padding:6px;max-width:100%;width:fit-content;background:#1d1427;border-radius:12px;margin-bottom:10px;font-size:12px}
    .file span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#e5daef;max-width:44vw}
    #zoom{padding:0;overflow:hidden}#zoom img{width:72px;height:50px;object-fit:contain;background:#120b19}
    #remove{padding:7px;font-size:20px;line-height:1}
    dialog{padding:18px;border:1px solid #594769;border-radius:18px;color:inherit;background:#21182b;width:min(480px,94%);max-height:85dvh;overflow:auto}
    dialog::backdrop{background:#08030cb0}
    dialog h2{font-size:17px;margin-right:auto}
    #viewer{width:fit-content;max-width:96vw;padding:10px;max-height:96dvh}
    #viewer img{display:block;max-width:90vw;max-height:80dvh;object-fit:contain}
    #recent button{display:block;text-align:left;white-space:normal;overflow-wrap:anywhere;width:100%;padding:12px;border-bottom:1px solid var(--line)}
    #recent small{display:block;margin-top:4px;color:var(--quiet)}
    #recent p{color:var(--quiet);padding:12px}
    @media(max-width:680px){header{gap:4px;padding:8px}header button,.row button{padding:7px}.identity span{display:none}.intro img{width:48px}.row{gap:8px}#stream{padding-inline:4px}form{padding:10px}.intro p{font-size:13px}}
    @media(max-width:420px){header .identity{display:none}header{justify-content:space-between}header button{font-size:12px}header svg{display:none}.row label{font-size:12px}#attach span{display:none}.starters{display:none}}
    @media(max-height:520px){.intro img,.starters,.hint{display:none}.intro{padding-top:0;margin-bottom:10px}main.empty footer{padding-bottom:12px}footer{padding-bottom:6px}textarea{min-height:36px}}
  `);
  if (launch) sheet.insertRule(':host(.ask-composer){position:absolute;z-index:auto}');
  root.adoptedStyleSheets = [sheet];
  root.innerHTML = `
    <main class="empty">
      <header><div class="identity"><img src="${mark}" alt=""><span>Ask Parallax</span></div>
        <button id="tools">Tools &amp; account</button>
        <button id="history"><svg viewBox="0 0 24 24"><path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2"/></svg>Recent</button>
        <button id="new"><svg viewBox="0 0 24 24"><path d="M12 4v16M4 12h16"/></svg>New chat</button>
      </header>
      <div id="scroll"><div id="stream" role="log" aria-label="Conversation" aria-live="polite"></div></div>
      <section class="intro">
        <img src="${mark}" alt="">
        <h1>What can I help with?</h1>
        <p>Ask a question or paste a screenshot. Parallax will choose how to handle it.</p>
      </section>
      <footer>
        <div id="notice" role="status"></div>
        <form>
          <div class="file" hidden><button type="button" id="zoom" aria-label="Preview attachment"><img alt=""></button><span></span><button type="button" id="remove" aria-label="Remove attachment">×</button></div>
          <textarea rows="2" maxlength="6000" aria-label="Message Parallax" placeholder="Ask Parallax anything…"></textarea>
          <div class="row">
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
            <button type="button" id="attach" aria-label="Attach image" title="Choose a PNG, JPEG or WebP"><svg viewBox="0 0 24 24"><path d="m20 12-8 8a6 6 0 1 1-8.5-8.5l9-9a4 4 0 1 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8-8"/></svg><span>Attach image</span></button>
            <label title="Restrict this conversation to private resources"><input type="checkbox" id="private">Private resources only</label>
            <button type="submit" id="send" aria-label="Send message" title="Send (Enter)" disabled><svg viewBox="0 0 24 24"><path d="M12 20V4m-7 7 7-7 7 7"/></svg></button>
          </div>
        </form>
        <p class="hint"></p>
        <div class="starters"><button>Explain a screenshot</button><button>Make a plan</button><button>Draft a reply</button></div>
      </footer>
      <dialog id="historyPanel"><div class="row"><h2>Recent messages</h2><button>Close</button></div><div id="recent"></div><button class="outline" id="more" hidden>Older messages</button></dialog>
      <dialog id="viewer"><button>Close preview</button><img alt="Full size attachment"></dialog>
    </main>`;
  const form = $('form'), draft = $('textarea'), privacy = $('#private'), stream = $('#stream');
  const picker = $('input[type=file]'), send = $('#send'), notice = $('#notice');
  const panel = $('#historyPanel'), viewer = $('#viewer');
  const active = task => ['queued','running','waiting'].includes(task?.status);
  const states = {queued:'Queued', running:'Working', waiting:'Waiting for Continuum', completed:'Ready', blocked:'Needs attention', failed:'Failed'};
  const lastCompleted = () => turns.findLast(turn => turn.status === 'completed');
  let turns = [], file, preview, preparing = false, sending = false, loading = false;
  let key, timer, revision = 0, historyRead = 0, cursor;
  const guest = !config?.dataset.account;
  const tools = node('button','Back to chat','text-button');
  tools.type = 'button';
  if (!launch) {
    shell.querySelector('.masthead').prepend(tools);
    document.body.append(host);
  }

  function displayChat(visible) {
    if (launch) return;
    host.hidden = !visible;
    for (const el of [shell, document.querySelector('.site-footer'), document.querySelector('.skip-link')]) {
      if (el) el.toggleAttribute('inert', visible);
    }
    document.documentElement.style.overflow = visible ? 'hidden' : '';
    if (visible) draft.focus({preventScroll:true});
    else tools.focus();
  }
  $('#tools').onclick = () => launch ? openHosted('tools') : displayChat(false);
  tools.onclick = () => displayChat(true);
  if (!launch) window.addEventListener('orbit-account', () => { if (!host.hidden) shell.inert = true; });
  const status = text => { notice.textContent = text; };
  function sync() {
    const pending = active(turns.at(-1));
    const locked = sending || loading;
    const inherited = !!lastCompleted()?.private_only;
    if (inherited) privacy.checked = true;
    privacy.disabled = locked || inherited;
    draft.disabled = locked;
    $('#attach').disabled = locked || preparing || !!file;
    $('#remove').disabled = locked || preparing;
    $('#new').disabled = $('#history').disabled = locked || preparing;
    if (launch) $('#tools').disabled = locked || preparing;
    send.disabled = locked || preparing || pending || (!draft.value.trim() && !file);
    $('.intro').hidden = $('.starters').hidden = !!turns.length;
    root.querySelectorAll('.starters button').forEach(button => { button.disabled = locked; });
    $('main').classList.toggle('empty', !turns.length);
    draft.placeholder = file ? 'Ask about this image…' : turns.length ? 'Ask a follow-up…' : 'Ask Parallax anything…';
    draft.style.height = 'auto';
    draft.style.height = draft.scrollHeight + 'px';
    $('.hint').textContent = [
      file ? (launch ? 'Screenshot attached' : config.dataset.vision === '1' ? 'Image analysis enabled' : 'Screenshot questions use extracted text') : 'Ctrl+V to paste an image',
      'Shift+Enter for a new line', launch ? '' : guest ? 'Guest history lasts 24 hours' : 'Personal history'
    ].filter(Boolean).join('  ·  ');
  }
  function clearFile() {
    file = preview = key = null;
    $('.file').hidden = true;
    $('#zoom img').removeAttribute('src');
  }
  function view(src) {
    $('#viewer img').src = src;
    viewer.showModal();
  }
  $('#zoom').onclick = () => view(preview);
  $('#remove').onclick = () => { clearFile(); status(''); sync(); draft.focus(); };
  $('#viewer button').onclick = () => viewer.close();
  viewer.onclose = () => $('#viewer img').removeAttribute('src');

  async function prepare(source) {
    if (!['image/png','image/jpeg','image/webp'].includes(source.type)) throw Error('Choose a PNG, JPEG or WebP image.');
    if (!source.size || source.size > 32 * 1024 * 1024) throw Error('Choose an image up to 32 MB.');
    const bitmap = await createImageBitmap(source).catch(() => { throw Error('Unable to open that image. Try another screenshot.'); });
    try {
      const size = Math.max(bitmap.width, bitmap.height);
      const limit = 6 * 1024 * 1024;
      if (size <= 3200 && source.size <= limit) return source;
      const canvas = document.createElement('canvas');
      for (let scale = Math.min(1, 3200 / size); scale * size >= 1; scale *= .8) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, source.type, .93));
        if (blob && blob.size <= limit) return new File([blob],source.name,{type:blob.type});
      }
      throw Error('Unable to resize that image. Try a smaller screenshot.');
    } finally { bitmap.close(); }
  }
  async function attach(files) {
    if (preparing || sending || loading || panel.open || viewer.open) return status('Please wait for the current message.');
    if (files.length !== 1 || file) return status('Attach one image per message. Remove any existing attachment first.');
    preparing = true;
    status('Preparing image…'); sync();
    try {
      const attachment = await prepareAttachment(files[0]);
      file = attachment.blob; preview = attachment.url;
      $('#zoom img').src = preview;
      $('.file span').textContent = file.name || 'Screenshot';
      $('.file').hidden = false;
      key = null;
      status('');
    } catch (error) { status(error.message); }
    finally { preparing = false; sync(); draft.focus(); }
  }
  $('#attach').onclick = () => picker.click();
  picker.onchange = () => { if (picker.files.length) attach([...picker.files]); picker.value = ''; };
  (launch ? host : document).addEventListener('paste', event => {
    if (host.hidden || panel.open || viewer.open) return;
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = clipboard.files.length ? [...clipboard.files] :
      [...clipboard.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    attach(files);
  });
  for (const type of ['dragover','dragleave','drop']) {
    host.addEventListener(type, event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      form.classList.toggle('drag',type === 'dragover');
      if (type === 'drop') attach([...event.dataTransfer.files]);
    });
  }
  const starters = ['Explain this screenshot and suggest what to do next.', 'Help me make a step-by-step plan for ', 'Draft a reply to the following message:\n'];
  root.querySelectorAll('.starters button').forEach((button,index) => {
    button.onclick = () => {
      if (!draft.value.trim()) { draft.value = starters[index]; key = null; sync(); }
      draft.focus();
    };
  });

  async function request(path, body) {
    const response = await fetch(path, {
      method:body ? 'POST' : 'GET', body, credentials:'same-origin', cache:'no-store', mode:'same-origin', redirect:'error',
      headers:{Accept:'application/json','X-CSRF-TOKEN':csrf}, signal:AbortSignal.timeout(45000)
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const fallback = {
        401:'Reopen Ask Parallax to refresh your session.',403:'You no longer have access to this workspace.',
        404:'This message has expired or is no longer available.',409:'The previous message changed. Reopen it in Recent.',
        413:'This image is too large.',419:'Your session expired. Reopen Ask Parallax.',
        429:'Too many requests. Please wait before trying again.'
      };
      const error = Error(Object.values(data?.errors || {}).flat()[0] || fallback[response.status] || 'Parallax could not complete this request.');
      error.status = response.status;
      throw error;
    }
    return data;
  }
  function picture(parent, src, label) {
    if (!src || new URL(src,location.href).origin !== location.origin) return;
    const button = node('button',null,'shot'), image = node('img');
    image.src = src; image.alt = label; image.loading = 'lazy';
    button.onclick = () => view(src);
    button.append(image); parent.append(button);
  }
  function addCopy(parent, value) {
    const copy = node('button','Copy');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(value); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Select text to copy'; }
      setTimeout(() => { copy.textContent = 'Copy'; },1800);
    };
    parent.append(copy);
  }
  function render(turn, replace = false) {
    const scroll = $('#scroll');
    const stick = !replace || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 90;
    const section = node('section');
    const user = node('div',null,'user');
    picture(user,turn.original_image,'Attached image');
    user.append(node('p',turn.question || turn.objective));
    const reply = node('article');
    reply.append(node('h2','Parallax'));
    const steps = turn.steps || [], last = steps.find(step => step.status !== 'completed') || steps.at(-1);
    if (active(turn)) {
      reply.append(node('p',(turn.status === 'queued' ? 'Queued' : last?.label || states[turn.status]) + '…','pending'));
    } else {
      if (turn.result) {
        turn.result.split(/```/).forEach((part,i) => {
          if (!part) return;
          if (i % 2) {
            const code = part.replace(/^[\w+-]*\n/,'');
            const bar = node('div',null,'actions');
            addCopy(bar,code);
            reply.append(bar,node('pre',code));
          } else reply.append(node('p',part.trim()));
        });
      }
      if (turn.status !== 'completed') {
        reply.append(node('p',last?.detail || 'The request could not be completed.','warn'));
      }
      picture(reply,turn.edited_image,'Edited image');
    }
    const actions = node('div',null,'actions');
    if (steps.length) {
      const details = node('details');
      const route = steps.map(step => step.destination).filter(Boolean).join(' → ');
      details.append(node('summary',route || states[turn.status] || 'Routing details'));
      for (const step of steps) details.append(node('p',[step.label,states[step.status],step.detail].filter(Boolean).join(' · '),'step'));
      details.open = replace && !!stream.lastElementChild?.querySelector('details[open]');
      actions.append(details);
    }
    if (turn.download && new URL(turn.download,location.href).origin === location.origin) {
      const link = node('a','Save image'); link.href = turn.download; link.download = ''; actions.append(link);
    }
    if (turn.result) addCopy(actions,turn.result);
    if (!active(turn)) {
      const reuse = node('button',turn.status === 'completed' ? 'Reuse prompt' : 'Edit & retry');
      reuse.onclick = async () => {
        if (draft.value || file || sending || preparing || loading) return status('Send or clear your draft first.');
        draft.value = turn.question || turn.objective; key = null;
        if (turn.private_only) privacy.checked = true;
        sync(); draft.focus();
        if (!turn.original_image) return;
        loading = true; sync();
        try {
          const response = await fetch(turn.original_image,{mode:'same-origin',cache:'no-store',redirect:'error'});
          if (!response.ok) throw Error();
          const blob = await response.blob();
          loading = false;
          await attach([new File([blob],'Attachment',{type:blob.type})]);
        } catch { status('This image could not be restored. Attach it again.'); }
        finally { loading = false; sync(); }
      };
      actions.append(reuse);
    }
    reply.append(actions); section.append(user,reply);
    if (replace) stream.lastElementChild.replaceWith(section);
    else stream.append(section);
    if (stick) scroll.scrollTop = scroll.scrollHeight;
  }
  function schedule(delay = 1400) {
    clearTimeout(timer);
    if (active(turns.at(-1)) && !document.hidden) timer = setTimeout(refresh,delay);
  }
  async function refresh() {
    const turn = turns.at(-1), ticket = revision;
    if (!active(turn)) return;
    try {
      const {task} = await request('/tasks/' + encodeURIComponent(turn.id));
      if (ticket !== revision || turns.at(-1) !== turn) return;
      turns[turns.length-1] = {...task,question:turn.question,private_only:task.private_only ?? turn.private_only};
      render(turns.at(-1),true); sync();
      if (notice.textContent === reconnecting) status('');
      schedule();
    } catch (error) {
      if (ticket !== revision || turns.at(-1) !== turn) return;
      if ([401,403,404,419].includes(error.status)) {
        status(error.message); clearTimeout(timer);
        return;
      }
      status(reconnecting); schedule(5000);
    }
  }
  const reconnecting = 'Waiting for an update. Your message is in Recent.';
  if (!launch) {
    document.addEventListener('visibilitychange',() => schedule(0));
    window.addEventListener('online',() => schedule(0));
  }

  // Older routers accept a single objective. Never feed a nested transcript back
  // to them. The thread-aware endpoint instead receives only the parent ID.
  const imageNote = '\n\nRead the text in the screenshot and write an answer based only on the extracted text.';
  const contextNote = '\n\nWrite a reply using this earlier conversation as context:';
  function questionOf(turn) {
    if (threaded) return turn.objective;
    return turn.objective.split(contextNote)[0].replace(imageNote,'');
  }
  function legacyObjective(question, previous = turns, hasImage = !!file) {
    let text = question;
    if (hasImage && !/\b(?:crop|square|gr[ae]yscale|monochrome|black and white|ocr|read the text)\b/i.test(text)) {
      text += imageNote;
    }
    if (text.length > 6000) throw Error('Shorten the question to leave room for image instructions.');
    let context = '';
    for (const turn of previous.slice(-4).reverse()) {
      if (turn.status !== 'completed' || !turn.result) continue;
      // An old request to "read the text" would route a plain follow-up back to OCR.
      const prior = turn.original_image ? '[Attached image]' : (turn.question || questionOf(turn)).slice(0,700);
      const pair = '\nUser: ' + prior + '\nParallax: ' + turn.result.slice(0,1300);
      if (text.length + context.length + pair.length + 65 > 6000) break;
      context = pair + context;
    }
    return text + (context ? contextNote + context : '');
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    if (launch) return openHosted('send');
    const question = draft.value.trim() || 'Explain this screenshot.';
    const body = new FormData();
    try { body.set('objective',threaded ? question : legacyObjective(question)); }
    catch (error) { status(error.message); return; }
    body.set('submission_key',key ||= crypto.randomUUID());
    body.set('orbit_mode','personal');
    body.set('private_only',privacy.checked ? '1' : '0');
    if (threaded && lastCompleted()) body.set('reply_to',lastCompleted().id);
    if (file) body.set('image',file,file.name || 'screenshot.png');
    sending = true; sync(); status('Sending…');
    try {
      const {task} = await request('/tasks',body);
      if (!task?.id) throw Error('Parallax did not confirm delivery.');
      turns.push({...task,question,private_only:task.private_only ?? privacy.checked});
      draft.value = ''; clearFile(); status(''); sync();
      render(turns.at(-1)); schedule(400);
    } catch (error) {
      status((error instanceof TypeError ? 'Connection interrupted.' : error.message) + ' Your draft is still here.');
    } finally { sending = false; sync(); draft.focus(); }
  };
  draft.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      if (!event.repeat) form.requestSubmit();
    }
  };
  draft.oninput = privacy.onchange = () => { key = null; status(''); sync(); };

  function reset(next = []) {
    revision++; clearTimeout(timer); turns = next;
    clearFile(); draft.value = ''; stream.replaceChildren(); status('');
    if (turns.length) privacy.checked = turns.at(-1).private_only ?? true;
    sync(); turns.forEach(turn => render(turn)); schedule(); draft.focus();
  }
  function canReplace() {
    if (!draft.value && !file) return true;
    return window.confirm('Discard the unsent message and attachment?');
  }
  $('#new').onclick = () => { if (canReplace()) reset(); };
  async function resume(turn) {
    if (loading || !canReplace()) return;
    loading = true; sync();
    try {
      const data = await request('/tasks/' + encodeURIComponent(turn.id) + '?thread=1');
      panel.close();
      reset([...(data.previous || []),{...data.task,question:questionOf(data.task)}]);
    } catch (error) { panel.close(); status(error.message); }
    finally { loading = false; sync(); draft.focus(); }
  }
  async function history(more = false) {
    const list = $('#recent'), ticket = ++historyRead;
    if (!more) { list.replaceChildren(node('p','Loading…')); panel.showModal(); }
    $('#more').hidden = true;
    const params = new URLSearchParams({orbit_mode:'personal'});
    if (more) params.set('cursor',cursor);
    try {
      const data = await request('/tasks?' + params);
      if (ticket !== historyRead) return;
      if (!more) list.replaceChildren();
      for (const turn of data.tasks) {
        const button = node('button',questionOf(turn).slice(0,125));
        button.append(node('small', [states[turn.status],turn.original_image ? 'Image' : '',turn.private_only ? 'Private only' : ''].filter(Boolean).join(' · ')));
        button.onclick = () => resume(turn);
        list.append(button);
      }
      if (!list.childElementCount) list.append(node('p','Your messages will appear here.'));
      cursor = data.next_cursor; $('#more').hidden = !cursor;
    } catch (error) { if (ticket === historyRead) list.replaceChildren(node('p',error.message)); }
  }
  $('#history').onclick = () => launch ? openHosted('history') : history();
  $('#historyPanel .row button').onclick = () => panel.close();
  $('#more').onclick = () => history(true);

  // Read by Station on provider selection. The native host never grants the
  // page access to credentials, provider requests or cloud replies.
  host.snapshot = () => ({
    available:true,
    draft: !privacy.checked && !sending && !preparing ? {text:draft.value,image:preview || ''} : null,
    earlier: turns.filter(turn => turn.status === 'completed' && turn.result && turn.private_only === false)
      .slice(-6).map(turn => ({question:turn.question || questionOf(turn),answer:turn.result})),
    privateOnly:privacy.checked
  });
  // Auto has its own private thread. It never changes the visible Gemma draft
  // or the user's privacy checkbox. Only the private task API is used here.
  let autoJob;
  host.startPrivate = (ticket, prompt) => {
    const job = autoJob = {ticket, result:true};
    async function run() {
      const previous = prompt.history.map(turn => ({status:'completed',question:turn.question,result:turn.answer}));
      const body = new FormData();
      body.set('objective',threaded ? prompt.question : legacyObjective(prompt.question,previous,!!prompt.image));
      body.set('submission_key',ticket);
      body.set('orbit_mode','personal');
      body.set('private_only','1');
      if (threaded && prompt.parentId) body.set('reply_to',prompt.parentId);
      if (prompt.image) {
        const [header,data] = prompt.image.split(',');
        const type = header.slice(5,-7);
        body.set('image',new Blob([Uint8Array.from(atob(data),ch => ch.charCodeAt(0))],{type}),'image.' + type.split('/')[1]);
      }
      let {task} = await request('/tasks',body);
      const stop = Date.now() + 95000;
      while (task?.id && active(task) && autoJob === job && Date.now() < stop) {
        await new Promise(resolve => setTimeout(resolve,1000));
        if (autoJob !== job) return;
        ({task} = await request('/tasks/' + encodeURIComponent(task.id)));
      }
      if (!task || active(task)) throw Error('Private reply pending. Check Recent in Parallax before retrying.');
      if (task.status !== 'completed') throw Error(task.error || 'Private resource unavailable. Check Recent in Parallax.');
      if (!task.result && !task.download) throw Error('Parallax returned no readable reply.');
      job.result = {text:task.result || 'Your image is ready in Parallax → Recent.',parentId:task.id,
        model:task.download ? 'Private image tools' : 'Parallax · Gemma'};
    }
    run().catch(error => { job.result = {error:error.message || 'Private routing failed.'}; });
    return true;
  };
  host.privateResult = ticket => {
    if (ticket !== autoJob?.ticket) return null;
    const result = autoJob.result;
    if (result !== true) autoJob = null;
    return result;
  };
  // Preparing a draft never sends it. The shell commits an explicit action separately.
  host.compose = (text = '', image = '') => {
    displayChat(true);
    if (panel.open) panel.close();
    if (viewer.open) viewer.close();
    if (loading || sending || preparing) return 'Wait for the current message and try again.';
    if (image && file) return 'Remove the current attachment first.';
    if (text && draft.value && draft.value !== text) return 'Send or clear the current Ask draft first.';
    if (text) { draft.value = text; key = null; sync(); }
    if (launch && image instanceof File) attach([image]);
    else if (image) {
      const [prefix, data] = image.split(',');
      const type = prefix.slice(5,-7);
      attach([new File([Uint8Array.from(atob(data),c => c.charCodeAt(0))],'Screenshot.' + type.split('/')[1],{type})]);
    }
    draft.focus();
    return '';
  };
  async function openHosted(action) {
    if (loading || preparing || sending) return;
    loading = true;
    sync();
    const cancel = node('button','Cancel','outline');
    cancel.onclick = launch.cancel;
    status('Connecting to Parallax… ');
    notice.append(cancel);
    try {
      await launch.transfer(action, [draft.value, preview || '', privacy.checked]);
    } catch (error) {
      status(error.message + (error.message.endsWith('Your draft is still here.') ? '' : ' Your draft is still here.'));
      loading = false;
      sync();
      if (host.isConnected && host.getClientRects().length) draft.focus();
    }
  }

  displayChat(true); sync();
  if (launch) return {
    host, compose:host.compose, snapshot:host.snapshot,
    focus:() => { sync(); if (!viewer.open) draft.focus({preventScroll:true}); },
    dirty:() => !!(draft.value || file || preparing || loading),
    sending:() => status('Opening the conversation…'),
    move:() => openHosted('compose')
  };
})();
