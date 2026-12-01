(() => {
  if (globalThis.parallelPhotoReceiver) return;
  globalThis.parallelPhotoReceiver = true;
  const origins = { max: 'https://web.max.ru', telegram: 'https://web.telegram.org' };
  const normal = text => String(text || '').replace(/\s+/g, ' ').trim().normalize('NFC');
  const editors = [
    '#editable-message-text', '.input-message-input[contenteditable="true"]',
    '[contenteditable="true"][role="textbox"]', '[contenteditable="true"][data-placeholder]',
    'textarea[placeholder]', '[contenteditable="true"]'
  ].join(',');
  const headers = [
    'header', '[role="banner"]', '[data-testid*="header"]', '[class*="chat-info"]', '[class*="chatInfo"]',
    '[class*="header"]', '[class*="Header"]', '[class*="topbar"]', '[class*="Topbar"]'
  ].join(',');
  const dialogs = '[role="dialog"],dialog[open],[aria-modal="true"],.Modal.open,.popup.active,.popup-new-media';
  function visible(element) {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility === 'visible';
  }
  function matchesTitle(editor, title) {
    const entry = editor.getBoundingClientRect();
    const center = entry.left + entry.width / 2;
    return [...document.querySelectorAll(headers)].some(header => {
      const box = header.getBoundingClientRect();
      if (!visible(header) || header.closest(dialogs) ||
          center < box.left || center > box.right || box.bottom > entry.top + 2 ||
          box.height > Math.max(125, innerHeight / 4)) return false;
      if ([header.innerText,header.title,header.getAttribute('aria-label')].some(text => normal(text) === title)) return true;
      if ([...header.querySelectorAll('.title,.user-title,.peer-title,[class*="chatTitle"],[role="heading"],h1,h2')].some(
        item => visible(item) && [item.innerText,item.title,item.getAttribute('aria-label')].some(text => normal(text) === title)
      )) return true;
      const nodes = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        if (normal(node.nodeValue) === title && visible(node.parentElement)) return true;
      }
      return false;
    });
  }
  function chatEditor(service, title) {
    if (location.origin !== origins[service]) return null;
    const candidates = [...document.querySelectorAll(editors)].filter(editor => {
      if (!visible(editor) || editor.closest(dialogs) || editor.readOnly || editor.disabled ||
          !editor.isContentEditable && editor.tagName !== 'TEXTAREA') return false;
      const box = editor.getBoundingClientRect();
      return box.top > innerHeight * .45 && matchesTitle(editor, normal(title));
    });
    const outer = candidates.filter(editor => !candidates.some(other => other !== editor && other.contains(editor)));
    return outer.length === 1 ? outer[0] : null;
  }
  function locate(service, title) {
    const editor = chatEditor(service, title);
    if (!editor) return { state: 'wrong-chat' };
    if ([...document.querySelectorAll(dialogs)].some(visible) ||
        normal(editor.value ?? editor.innerText) || editor.querySelector('img')) return { state: 'busy' };
    return { state: 'ready', editor };
  }
  function listedChats(title) {
    if (location.origin !== origins.max || [...document.querySelectorAll(dialogs)].some(visible)) return [];
    const chatLists = '[role="listbox"],[class*="chat-list"],[class*="chatList"],[class*="ChatList"]';
    const sidebars = 'aside,nav,[role="navigation"],[class*="sidebar"],[class*="Sidebar"]';
    const chatItems = '[role="option"],[data-chat-id],[data-peer-id],[class*="chat-item"],[class*="chatItem"],[class*="ChatItem"]';
    const itemSelectors = 'a,button,[role="button"],[role="link"],'+chatItems;
    const expected = normal(title);
    const candidates = [...document.querySelectorAll(itemSelectors)].filter(item => {
      const list = item.closest(chatLists) || (item.matches(chatItems) && item.closest(sidebars));
      if (!list || !visible(item) || item.matches('[type="submit"],[aria-haspopup]')) return false;
      const area = list.getBoundingClientRect();
      if (area.left > innerWidth * .15 || area.right > innerWidth * .56) return false;
      if (item.tagName === 'A' && new URL(item.href, location.href).origin !== origins.max) return false;
      const text = item.innerText || '';
      return [item.title, item.getAttribute('aria-label'), ...text.split('\n'), text].some(value => normal(value) === expected);
    });
    return candidates.filter(item => !candidates.some(other => other !== item && other.contains(item)));
  }
  function photoInput(editor) {
    let container = editor.parentElement;
    for (let distance = 0; container && distance < 5; distance++, container = container.parentElement) {
      const inputs = [...container.querySelectorAll('input[type="file"][accept]')].filter(input => {
        if (input.disabled || input.closest(dialogs)) return false;
        const mime = input.accept.toLowerCase();
        return /(^|,)\s*(image\/|\.jpe?g(?:,|$))/.test(mime) && !/\*\/\*|application\//.test(mime);
      });
      if (inputs.length === 1) return inputs[0];
      if (inputs.length > 1) break;
    }
    return null;
  }
  const previewSelectors = [
    dialogs, '[class*="attach"]', '[class*="Attach"]', '[class*="preview"]', '[class*="Preview"]',
    '[class*="upload"]', '[class*="Upload"]'
  ].join(',');
  function previews() {
    return [...document.images].filter(img => {
      const src = img.currentSrc || img.src;
      const box = img.getBoundingClientRect();
      return visible(img) && img.complete && img.naturalWidth > 0 && box.width >= 40 && box.height >= 40 &&
        (src.startsWith('blob:') || src.startsWith('data:image/')) && img.closest(previewSelectors);
    });
  }
  const imageSource = image => image.currentSrc || image.src;
  async function samePhoto(src, bytes) {
    try {
      const response = await fetch(src, { signal: AbortSignal.timeout(1500) });
      const blob = await response.blob();
      if (!response.ok || blob.size !== bytes.length) return false;
      const actual = new Uint8Array(await blob.arrayBuffer());
      return actual.every((value, index) => value === bytes[index]);
    } catch {
      return false;
    }
  }
  function sendPreview(preview, bytes, stillCurrent) {
    const src = imageSource(preview);
    return samePhoto(src, bytes).then(matches => {
      if (!matches || !stillCurrent() || imageSource(preview) !== src || !visible(preview)) return 'draft-only';
      const dialog = preview.closest(dialogs);
      if (!dialog || !visible(dialog) || [...document.querySelectorAll(dialogs)].some(other =>
        other !== dialog && !other.contains(dialog) && !dialog.contains(other) && visible(other)
      )) return 'draft-only';
      const media = previews().filter(image => dialog.contains(image));
      if (media.length !== 1 || media[0] !== preview || [...dialog.querySelectorAll('textarea,input[type="text"],[contenteditable="true"]')].some(
        caption => visible(caption) && normal(caption.value ?? caption.innerText)
      )) return 'draft-only';
      const buttons = [...dialog.querySelectorAll('button,[role="button"],input[type="submit"]')].filter(button =>
        visible(button) && !button.matches(':disabled,[aria-disabled="true"]') &&
        [button.getAttribute('aria-label'),button.title,button.innerText,button.value].some(text =>
          /^(отправить|send)$/i.test(normal(text)))
      );
      if (buttons.length !== 1) return 'draft-only';
      buttons[0].click();
      return 'send-clicked';
    });
  }
  let inProgress = false;
  async function attach(message) {
    if (inProgress) return 'busy';
    inProgress = true;
    let userInteracted = false;
    const recordInput = event => { if (event.isTrusted) userInteracted = true; };
    if (message.send) {
      document.addEventListener('pointerdown', recordInput, true);
      document.addEventListener('keydown', recordInput, true);
    }
    try {
      for (let attempt = 0; attempt < 8 && !document.hasFocus(); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      if (!document.hasFocus() || message.url && location.href !== message.url) return 'wrong-chat';
      const { state, editor } = locate(message.service, message.title);
      if (state !== 'ready') return state;
      const binary = atob(message.data);
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const photo = new File([bytes], message.name, { type: 'image/jpeg' });
      const transfer = new DataTransfer();
      transfer.items.add(photo);
      const before = new Set(previews().map(imageSource));
      const currentURL = location.href;
      if (message.send && (userInteracted || before.size || Date.now() >= message.expires)) return 'busy';
      const input = message.service === 'max' ? photoInput(editor) : null;
      editor.focus({ preventScroll: true });
      if (input) {
        if (input.files.length) return 'busy';
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      } else {
        editor.dispatchEvent(new ClipboardEvent('paste', {
          clipboardData: transfer, bubbles: true, cancelable: true, composed: true
        }));
      }
      for (let attempt = 0; attempt < 30; attempt++) {
        const added = previews().filter(image => !before.has(imageSource(image)));
        if (added.length) {
          if (!message.send) return 'attached';
          if (added.length !== 1) return 'draft-only';
          return await sendPreview(added[0], bytes, () => !userInteracted && Date.now() < message.expires &&
            document.hasFocus() && location.href === currentURL && chatEditor(message.service, message.title) === editor);
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return 'unconfirmed';
    } finally {
      document.removeEventListener('pointerdown', recordInput, true);
      document.removeEventListener('keydown', recordInput, true);
      inProgress = false;
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.action === 'inspect') {
      respond(locate(message.service, message.title).state);
      return false;
    }
    if (message?.action === 'listed-chat' || message?.action === 'open-listed-chat') {
      const items = listedChats(message.title);
      if (items.length === 1 && message.action === 'open-listed-chat' && document.hasFocus()) items[0].click();
      respond(items.length);
      return false;
    }
    if (message?.action !== 'attach' || typeof message.data !== 'string') return false;
    attach(message).then(respond, () => respond('failed'));
    return true;
  });
})();
