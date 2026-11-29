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
    'header', '[role="banner"]', '[class*="chat-info"]', '[class*="chatInfo"]',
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
      if ([header.innerText,header.title].some(text => normal(text) === title)) return true;
      if ([...header.querySelectorAll('.title,.user-title,.peer-title,[class*="chatTitle"],h1,h2')].some(
        item => visible(item) && normal(item.innerText) === title
      )) return true;
      const nodes = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        if (normal(node.nodeValue) === title && visible(node.parentElement)) return true;
      }
      return false;
    });
  }
  function locate(service, title) {
    if (location.origin !== origins[service]) return { state: 'wrong-chat' };
    const candidates = [...document.querySelectorAll(editors)].filter(editor => {
      if (!visible(editor) || editor.closest(dialogs) || editor.readOnly || editor.disabled ||
          !editor.isContentEditable && editor.tagName !== 'TEXTAREA') return false;
      const box = editor.getBoundingClientRect();
      return box.top > innerHeight * .45 && matchesTitle(editor, normal(title));
    });
    const outer = candidates.filter(editor => !candidates.some(other => other !== editor && other.contains(editor)));
    if (outer.length !== 1) return { state: 'wrong-chat' };
    const [editor] = outer;
    if ([...document.querySelectorAll(dialogs)].some(visible) ||
        normal(editor.value ?? editor.innerText) || editor.querySelector('img')) return { state: 'busy' };
    return { state: 'ready', editor };
  }
  function listedChat(title) {
    if (location.origin !== origins.max || [...document.querySelectorAll(dialogs)].some(visible)) return null;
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
    const outer = candidates.filter(item => !candidates.some(other => other !== item && other.contains(item)));
    return outer.length === 1 ? outer[0] : null;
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
    }).map(img => img.currentSrc || img.src);
  }
  let inProgress = false;
  async function attach(message) {
    if (inProgress) return 'busy';
    inProgress = true;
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
      const before = new Set(previews());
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
        if (previews().some(src => !before.has(src))) return 'attached';
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return 'unconfirmed';
    } finally {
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
      const item = listedChat(message.title);
      if (item && message.action === 'open-listed-chat' && document.hasFocus()) item.click();
      respond(!!item);
      return false;
    }
    if (message?.action !== 'attach' || typeof message.data !== 'string') return false;
    attach(message).then(respond, () => respond('failed'));
    return true;
  });
})();
