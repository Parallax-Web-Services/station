import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, enabledModels, modelsFor, retentionNotice, routerInput } from '../windows/Assets/Shell/slipstream-v1.mjs';

import { timing, summarize } from '../windows/Assets/Shell/route-observations.mjs';

const links = {openai:{linked:true},anthropic:{linked:true}};
const enabled = {openai:true,anthropic:true};
const models = enabledModels(links,enabled);
const route = (text,options={}) => decide({text,models,...options});
test('Parallax Router only refines unresolved text, subject to every provider restriction', () => {
  const text = 'This thing crashes every time I click the blue button.';
  const advice = {status:'ok',task:'code',model:'slipstream-v1'};
  assert.equal(routerInput({text}),text);
  assert.equal(route(text,{advice}).specialist,'gpt-6.3-astra');
  assert.equal(route(text,{advice,models:enabledModels(links,{})}).specialist,'parallax');
  assert.equal(route(text,{advice,privateOnly:true}).specialist,'parallax');
  assert.equal(route(text,{advice,override:'claude-opus-5-6'}).specialist,'claude-opus-5-6');
  assert.equal(route(text,{advice,preference:{code:'parallax'}}).specialist,'parallax');
  assert.equal(route(text,{advice:{status:'unavailable'}}).specialist,'parallax');
  assert.equal(route(text,{advice:{status:'ok',task:'unknown'}}).task,'general');
  assert.equal(route('Write a story',{advice}).task,'writing');
  assert.equal(route(text,{advice,image:true}).task,'vision');
  assert.equal(route('Why?',{advice,previous:{task:'general',model:'parallax'}}).specialist,'parallax');
  for (const draft of [{text,privateOnly:true},{text,image:true},{text:'Confidential draft'},
    {text:'Good morning!'}, {text:'Debug this'}, {text:'Why?',previous:{task:'writing'}}])
    assert.equal(routerInput(draft),'');
});
test('Slipstream routes on the device and explains decisions for all task classes', () => {
  for (const [text,task,model,image] of [
    ['Hello','general','parallax'],['Write a reply','writing','claude-sonnet-5-6'],
    ['Debug a stack trace','code','gpt-6.3-astra'],['What is in this photo?','vision','gpt-6.1-terra',true],
    ['Prove a theorem','reasoning','claude-fable-5-2'],['Compare three options','analysis','claude-opus-5-6'],
    ['Translate this','quick','claude-haiku-5-5'],['OCR this image','tools','parallax',true]
  ]) {
    const result=route(text,{image});
    assert.equal(result.action,'delegate');
    assert.equal(result.capability,'chat.'+task);
    assert.equal(result.specialist,model);
    assert(result.reason && result.evidence.length);
    assert(!JSON.stringify(result).includes(text));
  }
});
test('a key alone does not enable Auto and a missing provider cannot receive a message', () => {
  assert.equal(route('Debug this',{models:enabledModels(links,{})}).specialist,'parallax');
  assert.equal(route('Prove this',{models:enabledModels({openai:links.openai},enabled)}).specialist,'gpt-6.3-astra');
  assert.equal(route('Write a script',{models:enabledModels(links,{anthropic:true})}).specialist,'claude-opus-5-6');
  assert.equal(route('Debug this',{models:enabledModels(links,{openai:true}),override:'claude-opus-5-6'}).action,'report_gap');
  assert.equal(route('Debug this',{models:enabledModels(links,{}),preference:{code:'gpt-6.3-astra'}}).action,'report_gap');
});
test('privacy takes priority over manual overrides, remembered choices and follow-ups', () => {
  const options = {override:'claude-fable-5-2',preference:{code:'gpt-6.3-astra'},image:true};
  for (const text of ['Keep this private and debug','no cloud','Local only, please','api_key=example','Confidential draft'])
    assert.equal(route(text,options).specialist,'parallax');
  assert.equal(route('Explain this',{...options,privateOnly:true}).specialist,'parallax');
  assert.equal(route('Why?',{...options,image:false,previous:{task:'private',model:'parallax'}}).specialist,'parallax');
});
test('follow-ups keep context on one provider and changes of task can switch', () => {
  const previous = {task:'code',model:'claude-opus-5-6'};
  assert.equal(route('Why?',{previous}).specialist,previous.model);
  for (const text of ['Why did you use Python?', 'Translate your last answer into Spanish.',
    'Can you rewrite it more concisely?', 'Summarize your response', 'Make it an email.']) {
    assert.equal(routerInput({text,previous}),'',text);
    assert.equal(route(text,{previous}).specialist,previous.model,text);
    assert.equal(route(text,{previous:{task:'private',model:'parallax'},override:'claude-opus-5-6'}).locked,true,text);
  }
  assert.equal(route('Write a reply',{previous}).specialist,'claude-sonnet-5-6');
  assert.equal(route('Why?',{previous,models:enabledModels(links,{openai:true})}).action,'report_gap');
});
test('model exclusions apply to ranking, explicit choices, saved choices and follow-ups in Auto',()=>{
  const custom = {...links,openai:{linked:true,model:'gpt-custom'}};
  const blocked = ['gpt-6.3-astra','claude-fable-5-2','gpt-custom','parallax'];
  const models = enabledModels(custom,enabled,blocked);
  assert.equal(models[0].id,'parallax');
  assert.ok(!models.slice(1).some(model=>blocked.includes(model.id)));
  assert.equal(route('Debug this',{models}).specialist,'claude-opus-5-6');
  assert.equal(route('Prove this',{models}).specialist,'claude-opus-5-6');
  let ranked;
  const rank = ({candidates}) => { ranked = candidates; return {id:blocked[0]}; };
  assert.equal(route('Debug this',{models,rank}).specialist,'claude-opus-5-6');
  assert.ok(!ranked.some(c=>blocked.includes(c.id)));
  for (const settings of [{override:blocked[0]},{preference:{code:blocked[0]}}]) {
    assert.equal(route('Debug this',{models,...settings}).action,'report_gap');
  }
  assert.equal(route('Hello',{models,generalist:blocked[1]}).action,'report_gap');
  assert.equal(route('Why?',{models,previous:{task:'code',model:blocked[0]}}).action,'report_gap');
  assert.equal(route('Hello',{models,privateOnly:true,generalist:blocked[1]}).specialist,'parallax');
  const onlyLuna = enabledModels(links,{openai:true},['gpt-6.3-astra','gpt-6.2-sol','gpt-6.1-terra']);
  assert.equal(route('Write a poem',{models:onlyLuna,generalist:'gpt-6-luna'}).specialist,'gpt-6-luna');
  assert.equal(route('Write a poem',{models:onlyLuna}).specialist,'parallax');
  assert.ok(modelsFor('openai',custom.openai).some(model=>model.id===blocked[2]));
});
test('priorities, observed response time and explicit corrections change routing in order', () => {
  assert.equal(route('Debug this',{priority:'economy'}).specialist,'gpt-6.2-sol');
  assert.equal(route('Write a letter',{priority:'quality'}).specialist,'gpt-6.3-astra');
  const observations = ['claude-sonnet-5-6','gpt-6.2-sol'].flatMap((model,i) =>
    Array.from({length:3},()=>({task:'writing', model, timing:timing(i ? 200 : 750,50,120,false)})));
  assert.equal(route('Write a letter',{observations}).specialist,'gpt-6.2-sol');
  const preference={writing:'claude-opus-5-6'};
  assert.equal(route('Write a letter',{observations,preference}).specialist,'claude-opus-5-6');
  assert.equal(route('Write a letter',{observations,preference,override:'parallax'}).specialist,'parallax');
  assert.equal(route('Debug this',{preference}).specialist,'gpt-6.3-astra');
});
test('custom saved models stay selectable, and high-retention models are identified', () => {
  assert.equal(modelsFor('openai',{model:'gpt-custom'}).at(-1).id,'gpt-custom');
  assert.equal(modelsFor('anthropic',{model:'claude-opus-5-6'}).length,4);
  for (const model of ['claude-opus-5-6','claude-fable-5-2']) assert.match(retentionNotice(model),/30-day/);
});

test('uncertainty defers to a selectable generalist without changing provider permissions', () => {
  const advice = {status:'ok', abstained:true, task:'general', reason:'close'};
  const generalist = 'claude-opus-5-6';
  const options = {advice,generalist};
  assert.equal(route('Try something different',options).specialist,generalist);
  assert.match(route('Try something different',options).reason,/close matches/);
  assert.equal(route('Try something different',{...options,override:'gpt-6.3-astra'}).specialist,'gpt-6.3-astra');
  assert.equal(route('Try something different',{...options,privateOnly:true}).specialist,'parallax');
  assert.equal(route('Try something different',{...options,models:enabledModels(links,{})}).action,'report_gap');
  assert.equal(route('Try something different',{advice}).specialist,'parallax');
  const text = 'It lets me register twice with the same email address. Can we prevent that?';
  assert.equal(routerInput({text}),text);
  assert.equal(route(text,{advice:{status:'ok',task:'code'}}).task,'code');
  assert.equal(route('Write a poem then debug a function',{...options,advice:{...advice,reason:'mixed'}}).specialist,generalist);
});

test('conflicting direct commands also defer when the optional model is unavailable',()=>{
  const generalist='claude-opus-5-6';
  const text='Draft a letter. Then debug the function.';
  for(const advice of [undefined,{status:'skipped'},{status:'unavailable'}]) {
    assert.match(route(text,{advice,generalist}).reason,/Multiple tasks/);
    assert.equal(route(text,{advice,generalist}).specialist,generalist);
    assert.equal(route(text,{advice,generalist,taskChoice:'code'}).task,'code');
    assert.equal(route(text,{advice,generalist,privateOnly:true}).specialist,'parallax');
    assert.equal(route('Compare Python and Rust',{advice,generalist}).task,'analysis');
    assert.equal(route('Write a function and debug the app',{advice,generalist}).task,'code');
  }
});

test('ranker receives only aggregate ratings for eligible models and the current task', () => {
  const options={models:enabledModels(links,{openai:true}), observations:[
    {task:'code',model:'gpt-6.3-astra',rating:-1,question:'sensitive'},
    {task:'writing',model:'gpt-6.3-astra',rating:1},
    {task:'code',model:'claude-opus-5-6',rating:1}
  ]};
  let input;
  const rank = summary => { input=summary; return {id:'claude-opus-5-6',reason:'feedback'}; };
  assert.equal(route('Debug my app',{...options,rank}).specialist,'gpt-6.3-astra');
  assert.equal(input.candidates[0].poor,1);
  assert.equal(input.candidates[0].good,0);
  assert.ok(!JSON.stringify(input).match(/sensitive|claude|Debug/));
  let calls=0;
  const forbidden = () => { calls++; };
  assert.equal(route('Debug my app',{rank:forbidden,override:'parallax'}).specialist,'parallax');
  assert.equal(route('Debug my app',{rank:forbidden,privateOnly:true}).specialist,'parallax');
  assert.equal(route('Debug my app',{rank:forbidden,preference:{code:'claude-sonnet-5-6'}}).specialist,'claude-sonnet-5-6');
  assert.equal(calls,0);
});

test('topic words and longer requests get advice while short clear commands stay immediate',()=>{
  const previous={task:'writing',model:'claude-sonnet-5-6'};
  for (const [text,task] of [
    ['Why does my app crash when I use the search field?', 'code'],
    ['Why do the leaves turn red in fall?', 'general'],
    ['Which of the statements is true? Justify your answer.', 'reasoning'],
    ['Could you write a story about a snake called Python?', 'writing'],
    ['Translate Python to JavaScript', 'code'],
    ['Write a script for television.', 'writing'],
    ['Translate the stack trace below into Spanish.', 'quick'],
    ['How can we compare the costs of a SQL server and a managed database?', 'analysis']
  ]) {
    assert.equal(routerInput({text,previous}),text);
    assert.equal(route(text,{previous,advice:{status:'ok',task}}).task,task);
  }
  for(const text of ['Why?', 'How so?', 'Please continue', 'Explain your answer', 'Keep going.']) {
    assert.equal(routerInput({text,previous}),'');
    assert.equal(route(text,{previous}).specialist,previous.model);
  }
  assert.equal(route('Translate this Python error').task,'quick');
  assert.equal(route('Compare Python and Rust').task,'analysis');
  assert.equal(route('Write a story about Rust').task,'writing');
  assert.equal(routerInput({text:'Debug this'}),'');
  for (const text of ['Debug this. Write a poem.', 'Summarize '+'.'.repeat(300)]) {
    assert.equal(routerInput({text}),text);
  }
  assert.equal(routerInput({text:'debug and write a poem'}),'debug and write a poem');
});

test('task correction bypasses classification while permissions and model choices still apply',()=>{
  const text='Take another look.';
  const correction={taskChoice:'code',advice:{status:'ok',task:'writing'}};
  assert.equal(routerInput({text,...correction}),'');
  assert.equal(route(text,correction).task,'code');
  assert.equal(route(text,correction).chosen,true);
  assert.equal(route(text,{...correction,override:'claude-sonnet-5-6'}).specialist,'claude-sonnet-5-6');
  assert.equal(route(text,{...correction,preference:{code:'parallax'}}).specialist,'parallax');
  assert.equal(route(text,{...correction,privateOnly:true,override:'gpt-6.3-astra'}).specialist,'parallax');
  assert.equal(route(text,{...correction,models:enabledModels(links,{})}).specialist,'parallax');
  assert.equal(route(text,{...correction,image:true}).task,'vision');
  assert.equal(route('OCR this',{...correction,image:true}).task,'tools');
  assert.equal(route('Why?',{...correction,previous:{task:'private',model:'parallax'}}).locked,true);
  assert.equal(route('Do not send externally',{...correction,override:'gpt-6.3-astra'}).locked,true);
  assert.equal(route(text,{taskChoice:'general',generalist:'claude-fable-5-2'}).specialist,'claude-fable-5-2');
  assert.equal(route(text,{taskChoice:'not-a-task'}).task,'general');
});

test('timing comparisons ignore mismatched workloads, sparse observations and outliers',()=>{
  const first='claude-sonnet-5-6', second='gpt-6.2-sol';
  const examples=(model,times,size=100,image=false)=>times.map(ms=>({
    model, task:'writing',question:'not for the ranker',answer:'omitted',timing:timing(ms,98,size,image)
  }));
  const baseline=examples(first,[2000,1900,2100]);
  const pick=other=>route('Write a letter',{observations:[...baseline,...other]}).specialist;
  assert.equal(pick(examples(second,[100,150])),first);
  assert.equal(pick(examples(second,[100,100,100],4000)),first);
  assert.equal(pick(examples(second,[100,100,100],100,true)),first);
  assert.equal(pick(examples(second,[5,2050,1950])),first);
  assert.equal(pick(examples(second,[180,185,30000])),second);
  assert.equal(timing(Infinity,100,120,false),null);
  assert.equal(timing(100,100,0,false),null);
  const report = summarize(examples(first,[50,80,110]),'writing',first);
  assert.equal(report.times[0].median,80);
  assert.equal(report.times[0].spread,30);
  assert.doesNotMatch(JSON.stringify(report),/question|omitted|not for/);
});

test('feedback is per task and model, bounded and cannot change the priority pool',()=>{
  const model='gpt-6.3-astra';
  const observations=Array.from({length:60},(_,i)=>({
    model,task:'code',rating:i<52?1:-1,timing:timing(200+i,40,300,false)
  }));
  const summary=summarize(observations,'code',model);
  assert.equal(summary.good,0);
  assert.equal(summary.poor,8);
  assert.equal(summary.times[0].count,24);
  assert.equal(summarize(observations,'writing',model).poor,0);
  assert.equal(route('Debug this',{observations,priority:'economy',rank:()=>({id:model})}).specialist,'gpt-6.2-sol');
  assert.equal(route('Debug this',{priority:'quality',rank:()=>({id:'gpt-6.2-sol'})}).specialist,model);
  assert.equal(route('Debug this',{rank:()=>{throw new Error('offline')}}).specialist,model);
});
test('short continuations use the last exchange without transferring context to the generalist',()=>{
  const previous={task:'code',model:'gpt-6.3-astra'};
  const settings={previous,generalist:'claude-opus-5-6',
    advice:{status:'ok',task:'general',abstained:true,reason:'insufficient'}};
  for (const text of ['keep iterating','Please carry on.', 'Do that.', 'Same again!',
    'Try another approach', 'Continue with that.', 'Can you go deeper?', 'Yes, please proceed.',
    'Keep working on it, please.', 'Go ahead', 'Please do it', 'Please do.', 'Yes, please!', 'Sure, keep going!']) {
    assert.equal(routerInput({text,previous}),'',text);
    assert.equal(route(text,settings).specialist,previous.model,text);
    assert.equal(routerInput({text}),'',text);
    assert.match(route(text).reason,/No earlier reply/,text);
    assert.equal(route(text,{...settings,previous:null,advice:{status:'ok',task:'code'}}).specialist,
      settings.generalist,text);
    assert.equal(route(text,{...settings,models:enabledModels(links,{anthropic:true})}).action,'report_gap',text);
    assert.equal(route(text,{...settings,previous:{task:'private',model:'parallax'},
      taskChoice:'writing',override:'claude-opus-5-6'}).locked,true,text);
  }
  assert.equal(route('keep iterating',{...settings,taskChoice:'writing'}).specialist,'claude-sonnet-5-6');
  assert.equal(route('keep iterating',{...settings,override:'claude-fable-5-2'}).specialist,'claude-fable-5-2');
  assert.equal(route('keep iterating',{...settings,privateOnly:true}).specialist,'parallax');
  assert.equal(route('Keep iterating, no cloud',settings).locked,true);
  assert.equal(route('Keep iterating',{...settings,image:true}).task,'vision');
  const afterPrivate={...settings,image:true,override:'claude-opus-5-6',
    previous:{task:'private',model:'parallax'}};
  for (const text of ['Keep iterating', 'Why?', 'Explain your answer', 'Make it shorter.'])
    assert.equal(route(text,afterPrivate).locked,true,text);
  assert.equal(route('Describe the new screenshot',afterPrivate).specialist,afterPrivate.override);
  for (const text of ['Keep iterating on this poem until it rhymes.', 'Do it for the next product launch.',
    'Is it safe to proceed?', 'Go deeper into the history of ancient Rome.', 'Continue with that. Write an email.',
    'Can you explain how to do it?', 'What does "keep iterating" mean?']) {
    assert.equal(routerInput({text,previous}),text,text);
    assert.equal(route(text,{...settings,advice:{status:'ok',task:'writing'}}).task,'writing',text);
  }
});
