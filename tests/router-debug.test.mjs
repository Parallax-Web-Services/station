import test from 'node:test';
import assert from 'node:assert/strict';
import { availableModels, createProbe, inspectRoute, parseCases, replayRoute, summarizeRuns } from '../windows/Assets/Shell/router-probe.mjs';
import { decide } from '../windows/Assets/Shell/slipstream-v1.mjs';

const sample = {text:'The invoice screen crashes whenever I choose a different currency.', expected:'code'};
const advice = {status:'ok', model:'slipstream-v1', task:'code', abstained:false, reason:'matched',
  effort:'standard', alternatives:['code','quick'], similarity:0.3, margin:0.6};
const mock = (result = advice) => ({predict:async () => result});

test('single preserves multiline input and batches parse optional labels with bounds', () => {
  assert.deepEqual(parseCases('  [code] a\nb  ',false),[{text:'[code] a\nb',expected:null}]);
  assert.deepEqual(parseCases('\n[Code] first\r\nsecond\n\n[abstain] third\n[one] fourth',true),[
    {text:'first',expected:'code'}, {text:'second',expected:null},
    {text:'third',expected:'abstain'}, {text:'[one] fourth',expected:null}
  ]);
  assert.throws(() => parseCases('   \n',true),/Enter a prompt/);
  assert.throws(() => parseCases('[general]  ',true),/Add a prompt/);
  assert.equal(parseCases('a\n'.repeat(100),true).length,100);
  assert.throws(() => parseCases('a\n'.repeat(101),true),/100/);
});

test('debug decisions use the shared policy and keep prompt text out of the report', async () => {
  const rank = () => ({id:'claude-opus-5-6',reason:'quality'});
  const result = await inspectRoute(sample,{},mock(),rank);
  const input = {text:sample.text, models:availableModels()};
  assert.deepEqual(result.rules,decide(input));
  assert.deepEqual(result.auto,decide({...input, advice, rank}));
  assert.equal(result.auto.specialist,'claude-opus-5-6');
  assert.equal(result.rules.specialist,'parallax');
  assert.ok(result.ranking.used && result.ranking.candidates.includes('claude-opus-5-6'));
  assert.ok(result.used && result.passed);
  assert.ok(!JSON.stringify(result).includes('invoice'));
});

test('probing bypassed text never makes Auto use it, and turning off the probe avoids all worker calls', async () => {
  const previous = {task:'writing',model:'claude-sonnet-5-6'};
  for (const [text,options,task] of [
    ['Hello',{},'general'], ['Debug this',{},'code'], [sample.text,{taskChoice:'writing'},'writing'],
    [sample.text,{privateOnly:true,override:'gpt-6.3-astra'},'private'], ['Confidential notes',{},'private'],
    ['Can you read this?',{image:true},'vision'], ['OCR this',{image:true},'tools'],
    ['Keep going',{previous},'writing'], ['Keep going',{previous:{task:'private',model:'parallax'}},'private']
  ]) {
    const direct = await inspectRoute({text},options,mock());
    assert.equal(direct.actual,'code');
    assert.equal(direct.auto.task,task);
    assert.equal(direct.used,false);
    const skipped = await inspectRoute({text},{...options,testAll:false},{predict:assert.fail});
    assert.equal(skipped.classifier.status,'skipped');
    assert.deepEqual(skipped.auto,direct.auto);
  }
});

test('a matching generalist task differs from a deferral, even with the same destination', async () => {
  const match = await inspectRoute({...sample, expected:'general'},{},mock({...advice,task:'general'}));
  const mixed = await inspectRoute({...sample, expected:'abstain'},{},mock({...advice,task:'general',reason:'mixed',abstained:true}));
  assert.equal(match.auto.specialist,mixed.auto.specialist);
  assert.equal(match.actual,'general');
  assert.equal(mixed.actual,'abstain');
  assert.ok(match.passed && mixed.passed);
  assert.match(mixed.auto.reason,/Multiple tasks/);
  const wrong = await inspectRoute({...sample,expected:'general'},{},mock({...advice,task:'general',abstained:true}));
  assert.equal(wrong.passed,false);
});

test('simulated providers, exclusions, unavailable models and ranker failures follow Ask', async () => {
  const result = await inspectRoute(sample,{openai:false,excluded:['claude-opus-5-6']},mock(),() => ({id:'gpt-6.3-astra'}));
  assert.deepEqual(result.ranking.candidates,['claude-sonnet-5-6']);
  assert.equal(result.ranking.used,false);
  assert.equal(result.auto.specialist,'claude-sonnet-5-6');
  const fallback = await inspectRoute(sample,{anthropic:false,openai:false},mock());
  assert.equal(fallback.auto.specialist,'parallax');
  const gap = await inspectRoute(sample,{openai:false,override:'gpt-6.3-astra'},mock());
  assert.equal(gap.auto.action,'report_gap');
  const ranked = await inspectRoute(sample,{priority:'economy'},mock(),() => { throw Error('test'); });
  assert.equal(ranked.ranking.used,false);
  assert.equal(ranked.auto.reason,'Lower cost');
});

test('a public build or unavailable worker never claims a successful classification', async () => {
  for (const [probe,status] of [[null,'absent'],[mock({status:'unavailable'}),'unavailable']]) {
    const result = await inspectRoute(sample,{},probe);
    assert.equal(result.classifier.status,status);
    assert.equal(result.actual,null);
    assert.equal(result.passed,null);
    assert.equal(result.used,false);
    assert.deepEqual(result.auto,result.rules);
  }
});

test('worker requests contain only an id and text, reuse a warm worker, and ignore stale replies', async () => {
  const workers = [];
  const probe = createProbe(() => {
    const instance = {
      postMessage(message) {
        assert.deepEqual(Object.keys(message),['id','text']);
        assert.equal(message.text,sample.text);
        instance.onmessage({data:{id:message.id-1,status:'unavailable'}});
        instance.onmessage({data:{id:message.id,...advice,text:message.text}});
      },
      terminate() { this.terminated = true; }
    };
    workers.push(instance);
    return instance;
  });
  const first = await inspectRoute(sample,{privateOnly:true,image:true},probe);
  assert.equal(first.classifier.cold,true);
  assert.ok(!JSON.stringify(first).includes(sample.text));
  assert.equal((await probe.predict(sample.text)).cold,false);
  assert.equal(workers.length,1);
  probe.reset();
  assert.equal(workers[0].terminated,true);
  assert.equal((await probe.predict(sample.text)).cold,true);
  assert.equal(workers.length,2);
  probe.reset();
});

test('reset, timeout, invalid, failed and late replies leave the next probe usable', async () => {
  const workers = [];
  const probe = createProbe(() => {
    const worker = {postMessage(){},terminate(){this.terminated = true;}};
    workers.push(worker);
    return worker;
  },20);
  const pending = probe.predict('first');
  await assert.rejects(probe.predict('concurrent'),/Wait/);
  probe.reset();
  assert.equal((await pending).status,'cancelled');
  const second = probe.predict('second');
  workers[0].onerror();
  assert.equal((await second).reason,'timeout');
  const invalid = probe.predict('third');
  workers[2].onmessage({data:{id:3,status:'ok',task:'invalid'}});
  assert.equal((await invalid).reason,'invalid-result');
  const broken = probe.predict('fourth');
  workers[3].onmessage({data:{status:'unavailable'}});
  assert.equal((await broken).status,'unavailable');
  assert.ok(workers.every(w => w.terminated));
  const good = probe.predict('last');
  workers[4].onmessage({data:{id:5,...advice}});
  assert.equal((await good).task,'code');
  probe.reset();
});

test('the warm distribution excludes cold loads, missing results and failures', () => {
  const cases = [
    {classifier:{status:'ok',ms:900,cold:true},passed:true},
    {classifier:{status:'unavailable',ms:6000},passed:null},
    {classifier:{status:'skipped'},passed:null},
    ...[7,5,10,4].map(ms => ({classifier:{status:'ok',ms,cold:false,abstained:ms===4},passed:ms!==7}))
  ];
  assert.deepEqual(summarizeRuns(cases),{count:7,checked:5,passed:4,deferred:1,warm:4,median:6,p95:10});
  assert.equal(summarizeRuns([]).median,null);
});

test('changing simulation controls reuses the same measurement only on the same execution path', async () => {
  const {classifier} = await inspectRoute(sample,{},mock());
  const preview = replayRoute(sample,{openai:false},classifier);
  assert.equal(preview.classifier,classifier);
  assert.equal(preview.auto.model.provider,'anthropic');
  const locked = replayRoute(sample,{privateOnly:true},classifier);
  assert.equal(locked.used,false);
  assert.equal(locked.auto.specialist,'parallax');
  assert.equal(replayRoute(sample,{privateOnly:true,testAll:false},classifier),null);
  assert.equal(replayRoute(sample,{}, {status:'skipped'}),null);
  assert.equal(replayRoute(sample,{}, {status:'unavailable'}),null);
});
