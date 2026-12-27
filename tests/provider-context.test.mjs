import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewExchanges, providerHistory } from '../windows/Assets/Shell/provider-context.mjs';

const turns = Array.from({length:9},(_,i) => ({question:'q'+i,answer:'a'+i,image:'attachment',model:'model'}));

test('switching providers with no selections sends no external history', () => {
  const candidates = reviewExchanges(turns,'Parallax');
  assert.deepEqual(providerHistory([],candidates,[]), {history:[],shared:0});
  assert.deepEqual(providerHistory(turns,candidates,[]).history,
    turns.slice(-6).map(({question,answer}) => ({question,answer})));
});

test('only selected, reviewed text crosses providers, in conversation order', () => {
  const candidates = [...reviewExchanges(turns,'Parallax'),...reviewExchanges(turns,'Anthropic')];
  const local = [{question:'my follow-up',answer:'reply',image:'local image'}];
  assert.deepEqual(providerHistory(local,candidates,[8,0]),{shared:2,history:[
    {question:'q3',answer:'a3'},{question:'q5',answer:'a5'},{question:'my follow-up',answer:'reply'}
  ]});
  assert.equal(providerHistory(turns,candidates,candidates.map((_,i) => i)).history.length,12);
});

test('exclude private, incomplete or malformed exchanges and show exactly the text sent', () => {
  const question='Q'.repeat(6500), answer='A'.repeat(17000);
  const preview = reviewExchanges([null, {question}, {answer}, {...turns[0],private_only:true},
    {question,answer,image:'private',metadata:{}}],'Parallax');
  const shown={question:question.slice(0,6000),answer:answer.slice(0,16000)};
  assert.deepEqual(preview,[{source:'Parallax',...shown}]);
  assert.deepEqual(providerHistory([],preview,[0]).history,[shown]);
});
