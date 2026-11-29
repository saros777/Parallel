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

async function prepare(draft) {
  const url = parseDraft(draft);
  if (!url) return 'failed';
  const sharedAddress = draft.service === 'max' && url.pathname === '/' && !url.search && !url.hash;
  const all = await chrome.tabs.query({ url: endpoints[draft.service] + '/*' });
  const candidates = sharedAddress ? all : all.filter(t => t.url === url.href);
  if (!candidates.length) {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: true });
    await chrome.tabs.update(tab.id, { url: url.href });
    if (sharedAddress) return 'wrong-chat';
    await waitForTab(tab.id, url.href);
    candidates.push(await chrome.tabs.get(tab.id));
  }
  const matches = [];
  for (const tab of candidates) {
    const state = await inspect(tab, draft.service, draft.title);
    if (state === 'ready' || state === 'busy') matches.push({ tab, state });
    if (matches.length > 1) return 'ambiguous';
  }
  if (!matches.length && sharedAddress) {
    const found = [];
    for (const tab of candidates) {
      const listed = await contact(tab.id, { action: 'listed-chat', title: draft.title }).catch(() => false);
      if (listed) found.push(tab);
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
    url: sharedAddress ? '' : url.href, name: draft.name, data: draft.data
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.action !== 'prepare-photo' || sender.frameId !== 0 || !sender.tab ||
      !/^http:\/\/127\.0\.0\.1:[0-9]+\/parallel-photo\/v1\/[a-f0-9]{48}$/.test(sender.url || '')) return false;
  prepare(message.draft).then(respond, () => respond('failed'));
  return true;
});
