// Same public policy and worker protocol as Ask. No chat, storage, or provider client.
import { decide, enabledModels, privateModel, productAdvice, routerInput, textTasks } from './slipstream-v1.mjs';

export const maxCases = 100;
export const expectations = [...textTasks, 'abstain'];

export function parseCases(input, batch) {
  const lines = batch ? input.split(/\r?\n/) : [input];
  const cases = [];
  for (const line of lines) {
    const value = line.trim();
    if (!value) continue;
    const prefix = batch && /^\[([a-z]+)\](?:\s+|$)/i.exec(value);
    const label = prefix && prefix[1].toLowerCase();
    const expected = expectations.includes(label) ? label : null;
    const text = expected ? value.slice(prefix[0].length) : value;
    if (!text) throw Error(`Add a prompt after [${expected}].`);
    cases.push({text, expected});
    if (cases.length > maxCases) throw Error(`Run up to ${maxCases} prompts at once.`);
  }
  if (!cases.length) throw Error('Enter a prompt to test.');
  return cases;
}

// Reuse one worker across successive probes. Unlike a chat draft, a deliberate
// run has no typing debounce. Terminating also cancels in-flight initialization.
export function createProbe(makeWorker = () => new Worker('/parallax-router/worker.js',
  {type:'module', name:'parallax-router'}), timeoutMs = 6000) {
  let worker, pending, nextId = 0;

  function reset() {
    worker?.terminate();
    worker = undefined;
    pending?.({status:'cancelled'});
  }

  async function predict(text) {
    if (pending) throw Error('Wait for the current test to finish.');
    const id = ++nextId;
    const cold = !worker;
    const start = performance.now();
    const result = await new Promise(resolve => {
      const finish = value => {
        if (pending !== finish) return;
        clearTimeout(timer);
        pending = undefined;
        if (value.status === 'unavailable') reset();
        resolve(value);
      };
      pending = finish;
      const fail = reason => finish({status:'unavailable', reason});
      const timer = setTimeout(() => fail('timeout'), timeoutMs);
      try {
        worker ??= makeWorker();
        worker.onerror = worker.onmessageerror = () => fail('worker-error');
        worker.onmessage = ({data}) => {
          if (data?.id != null && data.id !== id) return;
          if (data?.status !== 'ok') return fail('worker-error');
          if (data.id !== id || !textTasks.includes(data.task) || typeof data.abstained !== 'boolean')
            return fail('invalid-result');
          const {model, task, reason, abstained, alternatives, similarity, margin, effort} = data;
          finish({status:'ok', model, task, reason, abstained, alternatives, similarity, margin, effort});
        };
        worker.postMessage({id, text});
      } catch { fail('worker-error'); }
    });
    return {...result, cold, ms:Math.round((performance.now()-start)*100)/100};
  }
  return {predict, reset};
}

// Both providers are simulated. These flags never read actual links or change them.
export function availableModels({openai = true, anthropic = true, excluded = []} = {}) {
  return enabledModels({openai:{linked:true}, anthropic:{linked:true}}, {openai, anthropic}, excluded);
}

function prepare({text, expected}, settings) {
  const {privateOnly = false, image = false, previous, taskChoice = '', priority = 'balanced',
    generalist = privateModel, override = '', testAll = true} = settings;
  const models = availableModels(settings);
  const draft = {text, privateOnly, image, previous, taskChoice};
  const eligible = routerInput(draft);
  const request = { ...draft, priority, generalist, override, models };
  const input = eligible || (testAll ? text.trim() : '');
  return {expected, testAll, eligible:Boolean(eligible), input, request, specialists:settings.specialists};
}

export async function inspectRoute(item, settings, probe, rank) {
  const plan = prepare(item, settings);
  const classifier = !probe ? {status:'absent'} : !plan.input ? {status:'skipped'} : await probe.predict(plan.input);
  return report(plan, classifier, rank);
}

// Only called when the prompt is unchanged. Re-evaluate policy immediately
// unless a different worker path is required, in which case wait for Run.
export function replayRoute(item, settings, classifier, rank) {
  const plan = prepare(item, settings);
  if (classifier.status === 'unavailable' ||
      (classifier.status !== 'absent' && Boolean(plan.input) !== (classifier.status === 'ok'))) return null;
  return report(plan, classifier, rank);
}

function report({expected, testAll, eligible, request, specialists}, classifier, rank) {
  const {privateOnly, image, previous, taskChoice, priority, generalist, override, models} = request;
  const rules = decide(request);
  const used = Boolean(eligible && classifier.status === 'ok');
  const ranking = {available:typeof rank === 'function', used:false};
  function traceRank(options) {
    ranking.candidates = options.candidates.map(model => model.id);
    ranking.effort = options.effort;
    const result = rank(options);
    ranking.used = ranking.candidates.includes(result?.id);
    if (ranking.used) ranking.reason = result.reason;
    return result;
  }
  const auto = decide({ ...request, advice:used ? classifier : undefined, rank:ranking.available ? traceRank : undefined });
  const actual = classifier.status === 'ok' ? (classifier.abstained ? 'abstain' : classifier.task) : null;
  return {
    expected, actual, passed:expected && actual ? expected === actual : null,
    classifier, eligible, used, ranking, auto, rules,
    assignment:productAdvice(request,auto,classifier,specialists),
    simulation:{privateOnly, image, previous, taskChoice, priority, generalist, override,
      models:models.map(model => model.id), testAll, specialists}
  };
}

export function summarizeRuns(results) {
  const times = results.map(r => r.classifier).filter(c => c.status === 'ok' && !c.cold)
    .map(c => c.ms).sort((a,b) => a-b);
  const mid = times.length >> 1;
  return {
    count:results.length,
    checked:results.filter(r => r.passed !== null).length,
    passed:results.filter(r => r.passed).length,
    deferred:results.filter(r => r.classifier.abstained).length,
    warm:times.length,
    median:times.length ? (times[mid] + times[times.length-1-mid])/2 : null,
    p95:times.length ? times[Math.ceil(times.length*.95)-1] : null
  };
}
