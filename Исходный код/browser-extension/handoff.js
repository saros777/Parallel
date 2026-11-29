(() => {
  if (!/^\/parallel-photo\/v1\/[a-f0-9]{48}$/.test(location.pathname) || location.search || location.hash) return;
  const status = document.querySelector('#status');
  if (!status) return;
  const options = { headers: { 'X-Parallel-Photo': '1' }, cache: 'no-store', credentials: 'omit', redirect: 'error' };
  async function prepare() {
    status.textContent = 'Проверяю открытый чат и готовлю фото…';
    const response = await fetch(location.pathname + '/job', options);
    if (!response.ok) throw Error('Откройте вложение заново из «Параллели».');
    const draft = await response.json();
    const result = await chrome.runtime.sendMessage({ action: 'prepare-photo', draft });
    const states = {
      attached: 'В чате появилось превью. Проверьте его и нажмите «Отправить».',
      unconfirmed: 'Проверьте, появилось ли фото в черновике. Для ручной вставки есть кнопка «Скопировать фото» в «Параллели».',
      'wrong-chat': 'Чат не подтверждён. Откройте нужный чат и проверьте его заголовок в настройках «Параллели».',
      ambiguous: 'Подходит несколько вкладок. Оставьте одну и повторите.',
      busy: 'В чате уже есть черновик или открыто окно. Завершите работу с ним и повторите.',
      failed: 'Не удалось прикрепить фото. Используйте «Скопировать фото» или «Сохранить JPEG».'
    };
    status.textContent = states[result] || states.failed;
    await fetch(location.pathname + '/result', {
      ...options, method: 'POST',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: Object.hasOwn(states, result) ? result : 'failed' })
    });
  }
  prepare().catch(() => {
    status.textContent = 'Не удалось связаться с «Параллелью». Откройте вложение заново из приложения.';
  });
})();
