import { modelsFor, providers, tasks, textTasks } from './slipstream-v1.mjs';
import { availableModels, createProbe, expectations, inspectRoute, parseCases, replayRoute, summarizeRuns } from './router-probe.mjs';

const $ = id => document.getElementById(id);
const examples = [
  '[code] The invoice screen crashes whenever I choose a different currency.',
  '[writing] I need a welcoming email for new volunteers at the museum.',
  '[quick] Translate this sentence into French: The bridge closes at noon.',
  '[analysis] Compare leasing a delivery van with buying one for a small bakery.',
  '[reasoning] Prove that the sum of two odd integers is always even.',
  '[general] Why do leaves change color in the fall?',
  '[abstain] Handle the other thing.',
  '[abstain] Write a thank-you letter and then debug the upload function.'
];
const reasons = {
  matched:'The classifier found a distinct match.',
  insufficient:'Too little information to identify a task.',
  weak:'No category had strong enough evidence.',
  close:'The top two matches were too close to choose.',
  mixed:'The request contains competing tasks.',
  'too-long':'The prompt exceeds the classifier’s input limit.'
};
const label = task => tasks[task] || task;
const ms = value => value == null ? '—' : value.toFixed(2) + ' ms';
const local = new URLSearchParams(location.search).get('local') === '1';
const probe = local ? createProbe() : null;
const editor = $('prompt');
const defaults = availableModels();
const names = new Map(defaults.map(m => [m.id,m.name]));
let batch = false, drafts = ['', ''], previous, results = [], selected = 0, rank, active = null;

function engine(state) {
  $('engine').textContent = !local ? 'Rules only' : state === 'warn' ? 'Classifier unavailable' :
    'Slipstream v1.0' + (state === 'warm' ? ' · Warm' : '');
  $('engine').dataset.state = state;
  $('restart').hidden = state !== 'warm';
}

// Load the same optional classic script as Ask, without importing its shell.
function loadRanker() {
  if (!local) return;
  return new Promise(resolve => {
    const script = document.createElement('script');
    script.src = '/parallax-router/rank.js';
    script.onload = () => resolve(globalThis.parallaxRanker?.rank);
    script.onerror = () => resolve(undefined);
    document.head.append(script);
  });
}
const ranker = loadRanker();
let path = [];
const directory = () => globalThis.parallaxRanker?.specialists?.catalog;
const pathLabel = ids => ids.map(id => directory()?.find(x => x.id===id)?.name).join(' → ');
const specialistReasons = {
  private:'Private request. No product referral.',
  attachment:'The text specialist router skips attachments.',
  followup:'Continue the existing chat. No new referral.',
  mixed:'Separate the requests to choose a lead specialist for each.',
  unclear:'Describe the outcome you want before choosing a specialist.',
  'too-long':'Shorten the request to identify the intended outcome.',
  cycle:'The requested specialist is already in this chain.',
  depth:'The chain has reached its handoff limit.',
  'invalid-path':'Start a fresh chain with a known specialist.',
  unavailable:'A required specialist or local routing component is unavailable.',
  'no-match':'No product capability matched. Use the chat preview below.'
};
async function loadSpecialists() {
  await ranker;
  if (!directory()?.length) return;
  for (const {id,name,label} of directory()) {
    const row = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.defaultChecked = true;
    input.value = id;
    row.title = label;
    row.append(input,name);
    $('directory').append(row);
  }
  $('specialist-options').hidden = false;
  $('specialist-examples').hidden = batch;
  $('intro').textContent = 'Try Campaign to see which product can lead. Then request help with music or video. Each step stays on this device.';
}
loadSpecialists();

for (const {id,name} of defaults) {
  $('generalist').add(new Option(name, id));
  $('override').add(new Option(name, id));
}
for (const task of textTasks) $('task').add(new Option(label(task), task));
for (const provider of providers) {
  for (const {id,name} of modelsFor(provider)) {
    const row = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.provider = provider;
    input.value = id;
    input.defaultChecked = true;
    row.append(input, name);
    $('models').append(row);
  }
}
const models = [...$('models').querySelectorAll('input')];
function settings() {
  return {
    openai:$('openai').checked, anthropic:$('anthropic').checked,
    excluded:models.filter(m => !m.checked).map(m => m.value),
    priority:$('priority').value, generalist:$('generalist').value, override:$('override').value,
    image:$('image').checked, privateOnly:$('private').checked, taskChoice:$('task').value,
    previous, testAll:local && $('all').checked,
    specialists:$('specialist-options').hidden ? undefined : {
      path,available:Array.from($('directory').querySelectorAll('input:checked'), input => input.value)
    }
  };
}

function syncOptions() {
  const options = settings();
  const enabled = new Set(availableModels(options).map(m => m.id));
  for (const input of models) input.disabled = !options[input.dataset.provider];
  for (const select of [$('generalist'),$('override')]) {
    for (const option of select.options) {
      if (option.value) option.text = names.get(option.value) + (enabled.has(option.value) ? '' : ' · Disabled');
    }
  }
  $('task').disabled = options.image || options.privateOnly;
  $('override').disabled = options.privateOnly;
  $('context').hidden = !previous;
  $('requester').hidden = !path.length;
  $('requester').firstElementChild.textContent = path.length ? 'Request from ' + pathLabel(path) : '';
  if (previous) $('context').firstElementChild.textContent = 'Previous turn · ' + names.get(previous.model) + ' / ' + previous.task;
}

function busy(running) {
  $('options').disabled = $('editor').disabled = running;
  $('run').hidden = running;
  $('stop').hidden = !running;
  $('restart').disabled = running;
  $('run').disabled = !editor.value.trim();
}

function review(visible) {
  $('batch-title').hidden = $('cases').hidden = $('edit').hidden = !visible;
  $('hint').hidden = $('input-label').hidden = editor.hidden = visible;
  $('format').hidden = visible || !batch;
  $('run').lastElementChild.textContent = visible ? 'Run again' : batch ? 'Run batch' : 'Run test';
}

function clear() {
  review(false);
  results = [];
  $('empty').hidden = false;
  $('result').hidden = $('error').hidden = $('status').hidden = true;
  $('announcement').textContent = $('selected').textContent = '';
  $('position').textContent = $('json').textContent = '';
  $('rows').replaceChildren();
  $('load').textContent = editor.value.trim() ? 'Append examples' : 'Load examples';
  $('run').disabled = !editor.value.trim();
}

function switchMode(next) {
  drafts[Number(batch)] = editor.value;
  batch = next;
  editor.value = drafts[Number(batch)];
  editor.classList.toggle('batch',batch);
  $('single').setAttribute('aria-pressed', String(!batch));
  $('batch').setAttribute('aria-pressed', String(batch));
  $('input-label').textContent = batch ? 'Test set' : 'Test prompt';
  $('examples').hidden = batch;
  $('specialist-examples').hidden = batch || $('specialist-options').hidden;
  $('suite').textContent = drafts[1].trim() && drafts[1] !== examples.join('\n') ? 'Run my batch' : 'Run all 8';
  $('simulation').open = !batch;
  $('hint').textContent = batch ? 'Ctrl + Enter to run the batch' : 'Enter to run · Shift + Enter for a new line';
  editor.placeholder = batch ? 'Paste one prompt per line…' : 'Type or paste a prompt to see where it would go…';
  clear();
  editor.focus();
}

function showClassifier(c) {
  const ok = c.status === 'ok';
  $('classifier-title').textContent = local ? 'Slipstream v1.0' : 'Text classifier';
  $('timing').textContent = c.ms == null ? '' : (c.cold ? 'First run incl. load · ' : 'Warm · ') + ms(c.ms);
  $('classification').classList.toggle('warn', c.abstained || c.status === 'unavailable');
  $('metrics').hidden = !ok;
  if (ok) {
    $('classification').textContent = c.abstained ? 'Abstained' : label(c.task);
    $('reason').textContent = reasons[c.reason] || c.reason;
    $('similarity').textContent = c.similarity?.toFixed(5) ?? '—';
    $('margin').textContent = c.margin?.toFixed(5) ?? '—';
    $('effort').textContent = c.effort || '—';
    $('alternatives').textContent = c.alternatives?.length ? 'Candidates · ' + c.alternatives.map(label).join(' / ') : '';
  } else {
    const [title,reason] = {
      absent:['Rules only','This build does not include a local classifier.'],
      skipped:['Skipped','Auto resolved this prompt before classification.'],
      unavailable:['Classifier unavailable',c.reason === 'timeout' ? 'Timed out after 6 seconds. Run again to retry.' :
        'The local worker could not produce a result. Check the package and retry.']
    }[c.status];
    $('classification').textContent = title;
    $('reason').textContent = reason;
  }
}

function show(index) {
  selected = index;
  const result = results[index];
  const {classifier,auto,rules,used,eligible,ranking} = result;
  $('empty').hidden = $('status').hidden = true;
  $('result').hidden = false;
  $('position').textContent = batch ? `Case ${index+1} of ${results.length}` : '';
  Array.from($('rows').children).forEach((row,i) => row.setAttribute('aria-pressed', String(i === index)));
  $('selected').hidden = !batch;
  if (batch) {
    const row = $('rows').children[index];
    $('selected').textContent = row.title;
    if (row.offsetTop < $('rows').scrollTop || row.offsetTop + row.offsetHeight > $('rows').scrollTop + $('rows').clientHeight)
      $('rows').scrollTop = row.offsetTop;
  }
  showClassifier(classifier);
  const pick = result.assignment;
  $('specialist').hidden = !pick;
  if (pick) {
    const suggested = pick.status === 'suggest';
    $('specialist-name').textContent = suggested ? pick.name : 'No referral';
    $('specialist-capability').textContent = pick.capability || '';
    $('specialist-reason').textContent = suggested ?
      (pick.reason === 'task' ? 'Code task · ' : 'Matches the request · ') + pick.label :
      specialistReasons[pick.reason] || 'No specialist recommendation.';
    $('specialist-path').textContent = suggested ? pathLabel(pick.path) + ' · Preview only' : '';
    $('handoff').hidden = !suggested;
    if (suggested) $('handoff').textContent = 'Request help as ' + pick.name;
  }
  $('capability').textContent = auto.capability;
  $('destination').textContent = auto.model?.name ?? 'No eligible destination';
  $('destination').classList.toggle('warn', !auto.model);
  $('decision-reason').textContent = auto.reason;
  const source = used ? 'Classifier used' : !eligible ? 'Auto bypassed the classifier' : 'Built-in rules used';
  const count = ranking.candidates?.length;
  $('path').textContent = source + (ranking.used ? ' · ' + count + (count === 1 ? ' eligible model' : ' eligible models') : '');
  $('rank-warning').hidden = !local || (ranking.available && (!ranking.candidates || ranking.used));
  $('baseline').textContent = 'Rules alone · ' + rules.capability + ' → ' + (rules.model?.name ?? 'No destination');
  $('announcement').textContent = [$('position').textContent, $('classification').textContent,
    pick?.name, $('destination').textContent].filter(Boolean).join(' ');
  $('previous').hidden = !auto.model;
  $('previous').onclick = () => {
    path = [];
    previous = {task:auto.task, model:auto.model.id};
    $('task').value = $('override').value = '';
    $('image').checked = false;
    syncOptions();
    switchMode(false);
    editor.value = '';
    editor.placeholder = 'Try “Keep going” or ask about a new subject…';
    clear();
  };
  showTrace();
}

function showTrace() {
  $('whole').hidden = !batch;
  $('copy').textContent = 'Copy JSON';
  const trace = batch && $('entire').checked ? {summary:summarizeRuns(results), results} : results[selected];
  $('json').textContent = JSON.stringify(trace, null, 2);
  $('json').scrollTop = 0;
}

function showBatch(cases) {
  const {count, checked, passed, deferred, warm, median, p95} = summarizeRuns(results);
  review(true);
  $('rows').replaceChildren();
  const checks = checked ? ' · ' + passed + '/' + checked + ' passed' : '';
  const deferrals = local ? ' · ' + deferred + ' abstained' : '';
  const timings = warm ? '\n' + warm + ' warm · Median ' + ms(median) + ' · p95 ' + ms(p95) : '';
  $('stats').textContent = count + (count === 1 ? ' case' : ' cases') + checks + deferrals + timings;
  results.forEach(({actual,auto,expected,passed,classifier,assignment}, i) => {
    const row = document.createElement('button');
    const status = passed === true ? 'Pass' : passed === false ? 'Expected ' + expected : expected ? 'Unchecked' : '';
    for (const value of [String(i+1).padStart(2,'0'), cases[i].text,
      (assignment?.name ? assignment.name + ' · ' : '') +
        (actual ?? (classifier.status === 'absent' ? auto.task : classifier.status)) + ' → ' + (auto.model?.name ?? 'No destination'),
      [status, classifier.ms == null ? '' : ms(classifier.ms)].filter(Boolean).join(' · ')]) {
      const cell = document.createElement('span');
      cell.textContent = value;
      row.append(cell);
    }
    row.title = cases[i].text;
    if (passed != null) row.lastElementChild.className = passed ? 'pass' : 'warn';
    row.onclick = () => show(i);
    $('rows').append(row);
  });
}

async function run() {
  if (active) return;
  clear();
  if (batch) $('simulation').open = false;
  const token = {};
  active = token;
  busy(true);
  try {
    const cases = parseCases(editor.value, batch);
    $('status').hidden = false;
    $('empty').hidden = true;
    $('status').textContent = 'Checking locally…';
    rank = await ranker;
    if (active !== token) return;
    const options = settings();
    for (const item of cases) {
      if (batch) $('status').textContent = `Testing ${results.length+1} of ${cases.length}…`;
      const result = await inspectRoute(item, options, probe, rank);
      if (active !== token) return;
      results.push(result);
      if (result.classifier.status === 'ok') engine('warm');
      if (result.classifier.status === 'unavailable') {
        engine('warn');
        if (results.length < cases.length) {
          $('error').textContent = 'Batch stopped because the classifier is unavailable.';
          $('error').hidden = false;
        }
        break;
      }
    }
    if (batch) showBatch(cases);
    const problem = results.findIndex(r => r.passed === false || r.classifier.status === 'unavailable');
    show(Math.max(0,problem));
    if (matchMedia('(max-width:835px)').matches) $('inspector').scrollIntoView({block:'nearest'});
  } catch (error) {
    if (active !== token) return;
    clear();
    $('error').textContent = error.message;
    $('error').hidden = false;
  } finally {
    if (active === token) {
      active = null;
      busy(false);
      if (!batch && !matchMedia('(max-width:835px)').matches) editor.focus({preventScroll:true});
    }
  }
}

function unload() {
  probe?.reset();
  engine('idle');
}
function stop() {
  active = null;
  unload();
  busy(false);
  clear();
  editor.focus();
}
$('stop').onclick = stop;
$('restart').onclick = unload;
$('reset').onclick = () => {
  stop();
  previous = undefined;
  path = [];
  for (const input of $('options').querySelectorAll('input')) input.checked = input.defaultChecked;
  for (const select of $('options').querySelectorAll('select')) select.selectedIndex = 0;
  $('advanced').open = $('specialist-options').open = $('trace').open = $('entire').checked = false;
  drafts = ['', ''];
  editor.value = '';
  editor.removeAttribute('style');
  syncOptions();
  switchMode(false);
};
function refreshPreview() {
  syncOptions();
  if (!results.length || active) return;
  const cases = parseCases(editor.value, batch);
  const options = settings();
  const updated = results.map((row,i) => replayRoute(cases[i], options, row.classifier, rank));
  if (updated.includes(null)) return clear();
  results = updated;
  if (batch) showBatch(cases);
  show(selected);
}
$('options').onchange = refreshPreview;
$('root').onclick = () => {
  path = [];
  editor.placeholder = batch ? 'Paste one prompt per line…' : 'Type or paste a prompt to see where it would go…';
  refreshPreview();
};
$('handoff').onclick = () => {
  const pick = results[selected]?.assignment;
  if (active || pick?.status !== 'suggest') return;
  path = pick.path;
  previous = undefined;
  $('task').value = $('override').value = '';
  syncOptions();
  switchMode(false);
  editor.value = '';
  editor.placeholder = 'What does ' + pick.name + ' need help with?';
  clear();
  editor.focus();
};
$('entire').onchange = showTrace;
$('forget').onclick = () => { previous = undefined; refreshPreview(); };
$('single').onclick = () => switchMode(false);
$('batch').onclick = () => switchMode(true);
$('edit').onclick = () => { clear(); editor.focus(); };
$('run').onclick = run;
editor.oninput = clear;
editor.onkeydown = e => {
  if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.altKey || (batch && !e.ctrlKey && !e.metaKey)) return;
  e.preventDefault();
  if (!e.repeat && editor.value.trim()) run();
};
$('load').onclick = () => {
  editor.value = [editor.value.trimEnd(), ...examples].filter(Boolean).join('\n');
  clear();
  editor.focus();
};
$('suite').onclick = () => {
  switchMode(true);
  if (!editor.value.trim()) $('load').click();
  run();
};
for (const button of document.querySelectorAll('[data-example],[data-request]')) {
  button.onclick = () => {
    editor.value = button.dataset.request || examples[button.dataset.example].replace(/^\[\w+\] /,'');
    run();
  };
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('json').textContent);
    $('copy').textContent = 'Copied';
  } catch {
    window.getSelection().selectAllChildren($('json'));
    $('copy').textContent = 'Press Ctrl + C';
  }
};

$('intro').textContent = local ? 'Run a prompt to compare Slipstream’s classification with the model Auto would choose.' :
  'This build includes the Auto rules only. Run a prompt to preview the destination.';
$('labels').textContent = expectations.map(value => '[' + value + ']').join('  ');
$('all-option').hidden = !local;
$('reset').click();
window.addEventListener('pagehide', unload);
