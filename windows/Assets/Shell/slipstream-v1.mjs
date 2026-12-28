// Station's local implementation of Slipstream 1.0's CapabilityDecision shape.
// The optional local classifier receives unresolved text only. Policy owns the destination.
import { summarize } from './route-observations.mjs';
import catalog from './chat-models.json' with { type:'json' };

export const providers = ['openai','anthropic'];
export const privateModel = 'parallax';
export const tasks = {
  general:'General chat', quick:'Short text tasks', writing:'Writing', code:'Coding',
  vision:'Image analysis', analysis:'Analysis and planning', reasoning:'Complex reasoning'
};
export const textTasks = Object.keys(tasks).filter(task => task !== 'vision');
const astra='gpt-6.3-astra', sol='gpt-6.2-sol', terra='gpt-6.1-terra', luna='gpt-6-luna';
const opus='claude-opus-5-6', fable='claude-fable-5-2', sonnet='claude-sonnet-5-6', haiku='claude-haiku-5-5';
// The first match is the recommended balance for that task. Cost and capability
// preferences change the ranking within the enabled providers.
const fit = {
  general:[privateModel],
  quick:[haiku,luna,sonnet,sol],
  writing:[sonnet,sol,opus,astra],
  code:[astra,opus,sol,sonnet],
  vision:[terra,sonnet,astra,opus],
  analysis:[opus,sol,sonnet,astra],
  reasoning:[fable,astra,opus,sol]
};
const strongest = {
  quick:[sol,sonnet], writing:[astra,opus], code:[astra,opus],
  vision:[astra,opus], analysis:[opus,astra], reasoning:[fable,astra]
};
const rationale = {
  general:'General chat', quick:'Fast text processing', writing:'Drafting and editing',
  code:'Code generation and debugging', vision:'Screenshot or image attached',
  analysis:'Planning and comparison', reasoning:'Multi-step reasoning'
};
const tiers = [[haiku,luna],[terra],[sonnet,sol],[opus],[astra,fable]];
const level = id => tiers.findIndex(row => row.includes(id));

export function modelsFor(provider,link) {
  const entries = Object.entries(catalog[provider] || {});
  if (link?.model && !entries.some(([id]) => id === link.model)) entries.push([link.model,link.model]);
  return entries.map(([id,name]) => ({id,name,provider}));
}
export const gemma = {id:privateModel,name:'Parallax · Gemma',provider:'parallax'};
export function enabledModels(links,enabled,excluded = []) {
  const eligible = providers.flatMap(id => links[id]?.linked && enabled[id] ? modelsFor(id,links[id]) : []);
  return [gemma,...eligible.filter(model=>!excluded.includes(model.id))];
}
export function retentionNotice(model) {
  return [opus,fable].includes(model) ? 'Anthropic generally requires 30-day retention for this model. Account exceptions may apply.' : '';
}

// Only short, unambiguous commands can skip a configured classifier.
// All other text still has a usable rule decision in a standalone build.
const commands = {
  code:/^(?:debug|implement|refactor|compile|fix (?:the |a |this |my )?(?:bug|crash|code|tests?)|write (?:a |the )?(?:function|script|code|unit tests?))\b/,
  reasoning:/^(?:prove|derive|solve (?:the |this )?(?:equation|puzzle))\b/,
  quick:/^(?:summari[sz]e|translate|classify|tag|proofread|extract|shorten|reformat)\b/,
  analysis:/^(?:analy[sz]e|compare|evaluate|investigate|prioriti[sz]e|plan)\b/,
  writing:/^(?:(?:write|draft|compose) (?:a |an |the )?(?:reply|letter|email|story|poem|speech|blog post|announcement)|rewrite|rephrase|brainstorm)\b/
};
const commandText = text => text.trim().toLowerCase().replace(/^(?:(?:can|could|would) you )?(?:please )?/,'');

function conflictingCommands(text) {
  const parts = text.toLowerCase().split(/[;.!?\n]\s*|\s+(?:and|then|also)\s+/);
  const found = new Set();
  for (const part of parts) {
    const instruction = commandText(part.replace(/^(?:and )?(?:then|also|and),?\s+/,''));
    const task = Object.keys(commands).find(key => commands[key].test(instruction));
    if (task) found.add(task);
    if (found.size > 1) return true;
  }
  return false;
}

export function classify(text,image) {
  const q = text.trim().toLowerCase();
  if (/\b(?:private[- ]only|private resources|local[- ]only|offline|no cloud|no external|privacy sensitive|confidential|(?:do not|don['’]t) (?:share|upload|send|use (?:the )?cloud)|stay (?:local|private)|keep (?:it|this|everything) (?:local|private)|(?:on|using) (?:my|our) (?:own )?(?:devices|resources) only)\b/.test(q) ||
      /(?:\bsk-[\w-]{12,}|-----begin [^-]*private key|\b(?:password|api[_ -]?key|access[_ -]?token|secret)\s*[:=])/.test(q)) return 'private';
  if (image && /\b(?:ocr|gr[ae]yscale|monochrome|square crop|crop (?:it |this )?(?:to )?(?:a )?square)\b/.test(q)) return 'tools';
  const request = commandText(q);
  const command = Object.keys(commands).find(task => commands[task].test(request));
  if (!image && command) return command;
  if (/\b(?:prove|proof|theorem|deep reasoning|multi[- ]step|derive|mathematical|rigorous|solve (?:the |this )?(?:equation|puzzle)|complex reasoning)\b/.test(q)) return 'reasoning';
  if (/\b(?:debug(?:ging)?|stack ?trace|refactor(?:ing)?|implement|compile|compiler|typescript|javascript|python|rust|laravel|sql|codebase|unit tests?|pull request|code review|review (?:my |the |this )?code|traceback|exception|fix (?:the |a |this |my )?(?:bug|crash|code|tests?)|write (?:a |the )?(?:function|script|code)|coding)\b|```/.test(q)) return 'code';
  if (image) return 'vision';
  if (/\b(?:analy[sz]e|analysis|architecture|compare|evaluate|strategy|trade-?offs?|plan|roadmap|investigate|prioriti[sz]e|pros and cons)\b/.test(q)) return 'analysis';
  if (/\b(?:summari[sz]e|translate|classify|tag|proofread|extract|shorten|reformat)\b/.test(q)) return 'quick';
  if (/\b(?:write|rewrite|draft|compose|edit|rephrase|email|letter|story|outline|brainstorm|blog post|copywriting)\b/.test(q)) return 'writing';
  // "Why?" refers back. "Why does my app crash?" introduces a new subject.
  if (/^(?:why(?: not| is that| so)?|how so|go on|try again|continue|expand|repeat|tell me more|keep going|what about (?:it|that|this|the other one)|explain (?:it|that|this)(?: further| again)?)(?: please)?[.?! ]*$/.test(request) ||
      /^(?:and )?(?:make (?:it|that)\b|why did you\b|elaborate\b|(?:clarify|explain|expand on|repeat) your (?:reply|answer)\b)|\b(?:your last (?:reply|answer)|previous (?:message|answer)|last (?:message|answer))\b/.test(request)) return 'followup';
  return 'general';
}

// Only match a complete continuation. A longer request such as "go deeper
// into medieval history" introduces a subject and needs its own decision.
const continuations = new Set([
  'keep iterating', 'keep going', 'keep trying', 'keep working', 'keep working on it',
  'keep working on this', 'keep working on that', 'carry on', 'continue with that',
  'continue with it', 'continue with this', 'go ahead', 'go deeper', 'proceed',
  'do it', 'do that', 'do the rest', 'same again', 'try once more', 'try another approach'
]);

function contextualTask(text,image,previous) {
  const kind = classify(text,image);
  // New images normally need a fresh vision decision. A direct continuation
  // of an explicitly private turn stays private even with an attachment.
  if (kind === 'private' || (image && previous?.task !== 'private')) return kind;
  // A direct reference to the previous reply takes precedence over a new
  // task keyword. Another provider would lack that reply's context.
  const request = commandText(text);
  const phrase = request.replace(/\s+/g,' ').replace(/[.?! ]+$/,'')
    .replace(/^(?:yes|ok|okay|sure),? (?:please )?/,'').replace(/,? please$/,'');
  if (continuations.has(phrase) || /^(?:please do|(?:yes|okay|ok|sure),? please)[.?! ]*$/.test(text.trim().toLowerCase()))
    return 'followup';
  if (!previous) return kind;
  if (image && classify(text,false) === 'followup') return 'followup';
  if (/\b(?:your (?:last|previous) (?:reply|response|answer)|(?:your |the )?(?:last|previous) message)\b/.test(request) ||
      /^(?:why did you|make (?:it|that)|(?:shorten|translate|summari[sz]e|expand|rewrite|rephrase|explain|fix|debug) (?:it|that|your (?:reply|response|answer)))\b/.test(request))
    return 'followup';
  return kind;
}

export function routerInput({text,image,privateOnly,previous,taskChoice}) {
  if (privateOnly || image || textTasks.includes(taskChoice) || !text.trim()) return '';
  const kind = contextualTask(text,image,previous);
  if (kind === 'private' || kind === 'followup') return '';
  const request = commandText(text);
  if (/^(?:hi|hey|hello|thanks|thank you|good (?:morning|afternoon|evening|night))[\s!.]*$/.test(request)) return '';
  const short = request.length < 96 && request.split(/\s+/,6).length < 6 &&
    !/[;:\n]|[.!?]\s+\S|\b(?:and|then|also|separately|comprehensive|thorough|rigorous|end.to.end|production.ready)\b/.test(request);
  // A script might be dialogue. A conversion might involve programming languages.
  if (/\bscript for\b/.test(request)) return text.trim();
  if (short && commands[kind]?.test(request) && !/^(?:translate|rewrite) .+ (?:to|into|in) /i.test(request)) return '';
  return text.trim();
}

// This advice is independent of the selected answering model. Never turn a product
// suggestion into an address, an authorization decision, or a provider request.
export function productAdvice(draft, decision, advice, {path=[],available=null}={},
  router=globalThis.parallaxRanker?.specialists) {
  if (!router?.recommend) return null;
  const defer = reason => ({status:'defer',reason});
  const {text,image,privateOnly,previous,taskChoice} = draft;
  if (privateOnly || decision.locked || decision.task === 'private') return defer('private');
  if (image) return defer('attachment');
  if (!text.trim() || advice?.status === 'pending') return null;
  if (contextualTask(text,false,previous) === 'followup') return defer('followup');
  if (advice?.status === 'unavailable') return defer('unavailable');
  // Router Debug can probe text that Auto would skip. Don't use that measurement here.
  const measured = advice?.status === 'ok' && routerInput({text,image,privateOnly,previous,taskChoice});
  const signal = measured ? {task:advice.task, source:'model', abstained:advice.abstained, reason:advice.reason}
    : {task:decision.task, source:'rules', reason:conflictingCommands(text) ? 'mixed' : ''};
  try {
    const result = router.recommend(text, signal, {path,available});
    if (result?.status === 'defer') return defer(result.reason);
    const item = router.catalog.find(p => p.id === result?.id && p.capability === result.capability);
    if (!item || result.status !== 'suggest' || !Array.isArray(path) || path.includes(item.id))
      return defer('unavailable');
    const chain = [...path,item.id];
    if (available !== null && (!Array.isArray(available) || chain.some(id => !available.includes(id))))
      return defer('unavailable');
    return {status:'suggest',reason:result.reason === 'task' ? 'task' : 'capability',
      id:item.id,name:item.name,capability:item.capability,label:item.label,path:chain};
  } catch { return defer('unavailable'); }
}

export function decide({text,image,models,privateOnly=false,previous,preference={},override='',priority='balanced',advice,
  generalist,observations=[],rank,taskChoice}) {
  const kind = contextualTask(text,image,previous);
  const restricted = privateOnly || kind === 'private' || (kind === 'followup' && previous?.task === 'private');
  const chosen = !restricted && !image && textTasks.includes(taskChoice);
  const follow = !chosen && kind === 'followup' && previous;
  const inferred = !chosen && advice?.status === 'ok' && textTasks.includes(advice.task)
    && !!routerInput({text,image,privateOnly,previous});
  const conflict = !inferred && !restricted && !chosen && !follow && !image && conflictingCommands(text);
  const deferred = conflict || (inferred && advice.abstained);
  const task = restricted ? 'private' : chosen ? taskChoice : follow ? previous.task :
    deferred ? 'general' : inferred ? advice.task : kind === 'followup' ? 'general' : kind;
  const available = id => models.find(model => model.id === id);
  const capability = 'chat.' + task;
  const evidence = [tasks[task] || (task === 'tools' ? 'Private image tools' : 'Private request')];
  function select(id,reason,locked=false) {
    const model = available(id);
    if (!model) return {capability,task,action:'report_gap',reason:'Model unavailable. Check its provider and Routing options or choose another model.',evidence};
    return {capability,task,action:'delegate',reason,evidence,specialist:model.id,model,locked,chosen};
  }
  if (restricted) return select(privateModel,'Private resources only',true);
  if (override) return select(override,'Your choice for this message');
  if (kind === 'tools') return select(privateModel,'Use private image tools');
  if (follow) return select(previous.model,'Continue with the previous model');
  if (task === 'general') {
    const reason = !chosen && kind === 'followup' ? 'No earlier reply' : !deferred ? 'General chat' : (conflict || advice?.reason === 'mixed') ? 'Multiple tasks' :
      advice.reason === 'too-long' ? 'Long request' : advice.reason === 'close' ? 'Two close matches' : 'Task unclear';
    return select(generalist || preference.general || privateModel,reason+' · Using your generalist');
  }
  if (preference[task]) return select(preference[task],'Your saved choice for ' + tasks[task].toLowerCase());
  const options = fit[task].filter(available);
  if (!options.length) return select(generalist || preference.general || privateModel,
    'No specialist enabled for this task · Using your generalist');
  const best = strongest[task]?.filter(available) || [];
  const floor = Math.min(...options.map(level));
  const pool = priority === 'economy' ? options.filter(id => level(id) === floor)
    : priority === 'quality' && best.length ? best : options;
  const candidates = pool.map(id => ({
    id,tier:level(id),quality:strongest[task]?.indexOf(id) ?? -1,...summarize(observations,task,id)
  }));
  if (typeof rank === 'function') {
    let result;
    try { result = rank({candidates,priority,effort:inferred ? advice.effort : 'standard'}); }
    catch { /* An optional ranker must not block sending through local policy. */ }
    const reasons = {feedback:'Based on your ratings in this chat',speed:'Faster on similar requests',
      quality:'Higher capability',economy:'Lower cost',depth:'More demanding task',fit:rationale[task]};
    if (pool.includes(result?.id)) return select(result.id,reasons[result.reason] || rationale[task]);
  }
  const [first,...others] = candidates;
  // In a standalone build, a consistent speed advantage can break a tie.
  if (priority !== 'quality' && first.times.length) {
    for (const peer of others.filter(c => c.tier === first.tier)) {
      const shared = first.times.map(a => [a,peer.times.find(b => b.band === a.band)]).filter(([,b])=>b);
      if (shared.length && shared.every(([a,b]) => b.median+b.spread < (a.median-a.spread)*.75))
        return select(peer.id,'Faster on similar requests in this chat');
    }
  }
  return select(first.id, priority === 'economy' ? 'Lower cost' :
    priority === 'quality' ? 'Higher capability' : rationale[task]);
}
