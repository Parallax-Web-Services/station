// Measurements live only on successful Auto turns in this chat. Group by the
// approximate amount of input and output so a short reply cannot win a race
// against a lengthy one. No message text, tokens or file data enter a summary.
export function timing(ms, inputSize, outputSize, image) {
  if (!Number.isFinite(ms) || ms <= 0 || !(inputSize > 0) || !(outputSize > 0)) return null;
  const bucket = size => Math.floor(Math.log2(Math.max(128,size)));
  return {ms:Math.round(Math.max(1,ms)), band:[image ? 1 : 0,bucket(inputSize),bucket(outputSize)].join('-')};
}

function median(values) {
  const sorted = values.toSorted((a,b) => a-b);
  const mid = Math.floor(sorted.length/2);
  return (sorted[mid] + sorted[sorted.length-1-mid])/2;
}

export function summarize(turns, task, model) {
  const rows = turns.filter(r => r.task === task && r.model === model);
  const votes = rows.filter(r => r.rating === 1 || r.rating === -1).slice(-8);
  const groups = new Map();
  for (const {timing} of rows.filter(r => r.timing).slice(-24)) {
    if (!groups.has(timing.band)) groups.set(timing.band,[]);
    groups.get(timing.band).push(timing.ms);
  }
  const times = [];
  for (const [band,values] of groups) {
    if (values.length < 3) continue;
    const middle = median(values);
    times.push({band,count:values.length,median:middle,spread:median(values.map(value=>Math.abs(value-middle)))});
  }
  const good = votes.filter(turn => turn.rating === 1).length;
  return {times,good,poor:votes.length-good};
}
