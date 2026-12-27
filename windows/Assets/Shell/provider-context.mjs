// Keep the review and the actual request identical. Never forward an earlier
// attachment, provider metadata or the complete chat record.
function asText(turn) {
  return {question:turn.question.slice(0,6000),answer:turn.answer.slice(0,16000)};
}

export function reviewExchanges(items,source) {
  if (!Array.isArray(items)) return [];
  return items.filter(turn => !turn?.private_only && typeof turn?.question === 'string' && turn.question &&
    typeof turn.answer === 'string' && turn.answer).slice(-6).map(turn => ({...asText(turn),source}));
}

export function providerHistory(turns,candidates,include) {
  const shared = candidates.filter((_,index) => include.includes(index)).slice(0,6).map(asText);
  return { history:[...shared,...turns.slice(-6).map(asText)], shared:shared.length };
}
