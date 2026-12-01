const endpoints = { max: 'https://web.max.ru', telegram: 'https://web.telegram.org' };

function parseDraft(draft) {
  if (!draft || !Object.hasOwn(endpoints, draft.service) ||
      typeof draft.title !== 'string' || !draft.title.trim() || draft.title.length > 320 ||
      typeof draft.url !== 'string' || draft.url.length > 2048 || typeof draft.data !== 'string' ||
      draft.data.length > 16 * 1024 * 1024 || !/^\/9j\//.test(draft.data) ||
      !/^Расписание (Классы|Учителя) \d{4}-\d{2}-\d{2}\.jpg$/.test(draft.name)) return null;
  try {
    const url = new URL(draft.url);
    if (url.origin !== endpoints[draft.service] || url.username || url.password ||
        (draft.service === 'telegram' && (!['/a/', '/k/'].includes(url.pathname) || !url.hash))) return null;
    return url;
  } catch {
    return null;
  }
}

async function signedByParallel(draft, ticketURL) {
  const fromHex = value => Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
  try {
    if (!/^[a-f0-9]{64}$/.test(draft.signature)) return false;
    const response = await fetch(chrome.runtime.getURL('pairing.json'), { cache: 'no-store' });
    const secret = await response.json();
    if (!/^[a-f0-9]{64}$/.test(secret)) return false;
    const key = await crypto.subtle.importKey('raw', fromHex(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const fields = [ticketURL, draft.service, draft.url, draft.title, draft.name, draft.expires, draft.data];
    return await crypto.subtle.verify('HMAC', key, fromHex(draft.signature), new TextEncoder().encode(fields.join('\n')));
  } catch {
    return false;
  }
}

async function contact(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}

async function focus(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

function waitForTab(tabId, url) {
  return new Promise(resolve => {
    const finish = () => {
      chrome.tabs.onUpdated.removeListener(onUpdate);
      clearTimeout(timer);
      resolve();
    };
    const onUpdate = (id, event, tab) => {
      if (id === tabId && event.status === 'complete' && tab.url === url) finish();
    };
    const timer = setTimeout(finish, 7500);
    chrome.tabs.onUpdated.addListener(onUpdate);
    chrome.tabs.get(tabId).then(tab => {
      if (tab.status === 'complete' && tab.url === url) finish();
    }).catch(finish);
  });
}

async function inspect(tab, service, title) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['composer.js'] });
    return await contact(tab.id, { action: 'inspect', service, title });
  } catch {
    return 'wrong-chat';
  }
}

async function prepare(draft, send, ticketURL) {
  const url = parseDraft(draft);
  if (!url || send !== (draft.send === true) ||
      send && (draft.service !== 'max' || !Number.isSafeInteger(draft.expires) || Date.now() >= draft.expires)) return 'failed';
  if (send && !await signedByParallel(draft, ticketURL)) return 'not-paired';
  const sharedAddress = draft.service === 'max' && url.pathname === '/' && !url.search && !url.hash;
  const all = await chrome.tabs.query({ url: endpoints[draft.service] + '/*' });
  const candidates = sharedAddress ? all : all.filter(t => t.url === url.href);
  if (!candidates.length) {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: true });
    await chrome.tabs.update(tab.id, { url: url.href });
    await waitForTab(tab.id, url.href);
    candidates.push(await chrome.tabs.get(tab.id));
  }
  const matches = [];
  for (const tab of candidates) {
    const state = await inspect(tab, draft.service, draft.title);
    if (send && sharedAddress && await contact(tab.id, { action: 'listed-chat', title: draft.title }).catch(() => 0) > 1) return 'ambiguous';
    if (state === 'ready' || state === 'busy') matches.push({ tab, state });
    if (matches.length > 1) return 'ambiguous';
  }
  if (!matches.length && sharedAddress) {
    const found = [];
    for (const tab of candidates) {
      const listed = await contact(tab.id, { action: 'listed-chat', title: draft.title }).catch(() => 0);
      if (listed > 1) return 'ambiguous';
      if (listed === 1) found.push(tab);
      if (found.length > 1) return 'ambiguous';
    }
    if (found.length === 1) {
      const [tab] = found;
      await focus(tab);
      await contact(tab.id, { action: 'open-listed-chat', title: draft.title });
      for (let attempt = 0; attempt < 12 && !matches.length; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 300));
        const state = await inspect(tab, draft.service, draft.title);
        if (state === 'ready' || state === 'busy') matches.push({ tab, state });
      }
    }
  }
  if (!matches.length && !sharedAddress && candidates.length === 1) {
    const [tab] = candidates;
    await focus(tab);
    for (let attempt = 0; attempt < 12 && !matches.length; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 300));
      const state = await inspect(tab, draft.service, draft.title);
      if (state === 'ready' || state === 'busy') matches.push({ tab, state });
    }
  }
  if (!matches.length) {
    if (sharedAddress && all.length === 1) await focus(all[0]);
    return 'wrong-chat';
  }
  const [{ tab, state }] = matches;
  await focus(tab);
  if (state === 'busy') return state;
  return contact(tab.id, {
    action: 'attach', service: draft.service, title: draft.title,
    url: sharedAddress ? '' : url.href, name: draft.name, data: draft.data, send, expires: draft.expires
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const ticket = /^http:\/\/127\.0\.0\.1:[0-9]+\/parallel-photo\/(v[12])\/[a-f0-9]{48}$/.exec(sender.url || '');
  if (message?.action !== 'prepare-photo' || sender.frameId !== 0 || !sender.tab || !ticket) return false;
  prepare(message.draft, ticket[1] === 'v2', sender.url).then(respond, () => respond('failed'));
  return true;
});
