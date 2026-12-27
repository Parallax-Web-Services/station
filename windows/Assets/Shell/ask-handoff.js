// Executed only in the isolated first-party page. No native bridge is exposed.
(ticket, action, [text, image, privateOnly]) => {
  if (location.href !== 'https://my.parallax.link/station/ask') return null;
  const chat = document.getElementById('parallax-chat');
  const root = chat?.shadowRoot;
  const input = root?.querySelector('textarea');
  const privacy = root?.querySelector('#private');
  const picture = root?.querySelector('#zoom img');
  const button = root?.querySelector('#'+action);
  if (!input || !privacy || !picture || (action !== 'compose' && !button) ||
      input.value || picture.hasAttribute('src') || privacy.disabled || root.querySelector('article')) return null;
  const error = chat.compose(text,image);
  if (error !== '') return null;
  privacy.checked = privateOnly;
  privacy.dispatchEvent(new Event('change',{bubbles:true}));
  chat.finishStationDraft = token => {
    if (token !== ticket) return null;
    if (image && root.querySelector('#remove')?.disabled) return 'preparing';
    delete chat.finishStationDraft;
    if (location.href !== 'https://my.parallax.link/station/ask' ||
        input.value !== text || privacy.checked !== privateOnly ||
        (picture.getAttribute('src') || '') !== image || button?.disabled) return null;
    if (action !== 'compose') button.click();
    return '';
  };
  return chat.finishStationDraft(ticket);
}
