// Ядро: вход/профили, тема, экраны, тосты, статистика
window.WM = window.WM || {};

WM.esc = s => String(s)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

WM.app = (() => {
  const $ = sel => document.querySelector(sel);
  const esc = WM.esc;

  const state = { uid: null, user: null, lang: 'it' };
  let toastTimer = null;
  let confirmResolve = null;
  let modulesBound = false;

  // ---------- служебное ----------

  function showView(name) {
    ['auth', 'app', 'game', 'results'].forEach(v =>
      $('#view-' + v).classList.toggle('hidden', v !== name));
  }

  function toast(msg, isErr = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  function confirm(text, okLabel = 'Удалить') {
    return new Promise(resolve => {
      confirmResolve = resolve;
      $('#confirm-text').textContent = text;
      $('#confirm-yes').textContent = okLabel;
      $('#modal-confirm').showModal();
    });
  }  // ---------- тема ----------

  function applyTheme() {
    const stored = localStorage.getItem('wm_theme') || '';
    document.documentElement.dataset.theme = stored;
    // пункт меню показывает тему, в которую переключит клик
    const dark = effectiveDark();
    $('#menu-theme').innerHTML =
      `${dark ? ICONS.sun : ICONS.moon}<span>${dark ? 'Светлая тема' : 'Тёмная тема'}</span>`;
  }
  const effectiveDark = () =>
    (localStorage.getItem('wm_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';

  function toggleTheme() {
    localStorage.setItem('wm_theme', effectiveDark() ? 'light' : 'dark');
    applyTheme();
  }

  // ---------- вход ----------

  function renderAuth() {
    showView('auth');
    const users = WM.storage.getUsers();
    const box = $('#auth-users');
    if (!users.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="hint" style="margin-bottom:4px">Продолжить как…</div>` + users.map(u => `
      <button class="auth-user-btn" data-uid="${u.id}">
        <span class="auth-user-ava">${esc(u.name[0].toUpperCase())}</span>
        <span class="auth-user-name">${esc(u.name)}</span>
        ${u.pin ? `<span class="auth-user-lock">${ICONS.lock}</span>` : ''}
      </button>`).join('');

    box.querySelectorAll('[data-uid]').forEach(btn => {
      btn.addEventListener('click', () => {
        const user = users.find(u => u.id === btn.dataset.uid);
        if (user.pin) askPin(user);
        else enterApp(user);
      });
    });
  }

  function askPin(user) {
    const box = $('#auth-users');
    box.innerHTML = `
      <form class="auth-form" id="pin-form">
        <div class="hint">Профиль «${esc(user.name)}» защищён PIN-кодом</div>
        <input type="password" id="pin-input" placeholder="PIN" maxlength="12" inputmode="numeric" autocomplete="off">
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-ghost" id="pin-back">Назад</button>
          <button type="submit" class="btn btn-primary" style="flex:1">Войти</button>
        </div>
      </form>`;
    $('#pin-back').addEventListener('click', renderAuth);
    $('#pin-input').focus();
    $('#pin-form').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        if (await WM.storage.verifyPin(user, $('#pin-input').value)) enterApp(user);
        else toast('Неверный PIN', true);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  async function createProfile(e) {
    e.preventDefault();
    const name = $('#auth-name').value.trim();
    if (!name) return;
    try {
      const user = await WM.storage.createUser(name, $('#auth-pin').value.trim());
      enterApp(user);
    } catch (err) {
      toast(err.message, true);
    }
  }

  function enterApp(user) {
    state.uid = user.id;
    state.user = user;
    WM.storage.setCurrentUser(user.id);

    $('#btn-profile').innerHTML =
      `<span class="auth-user-ava" style="width:26px;height:26px;font-size:12px">${esc(user.name[0].toUpperCase())}</span><span class="user-chip-name">${esc(user.name)}</span>`;
    $('#btn-profile').title = `Настройки профиля (${user.name})`;

    if (!modulesBound) {
      bindApp();
      modulesBound = true;
    }
    showView('app');
    showPage('words');
  }

  function logout() {
    WM.storage.clearCurrentUser();
    state.uid = state.user = null;
    location.reload();
  }

  // ---------- приложение ----------

  function bindApp() {
    WM.words.init();
    WM.games.init();
    WM.groups.init();

    // страницы: Словарь / Группы / Повторение
    $('#nav-words').addEventListener('click', () => showPage('words'));
    $('#nav-groups').addEventListener('click', () => showPage('groups'));
    $('#nav-srs').addEventListener('click', () => showPage('srs'));
    $('#nav-text').addEventListener('click', () => showPage('text'));

    // вкладки
    document.querySelectorAll('.tab').forEach(tab =>
      tab.addEventListener('click', () => setLang(tab.dataset.lang)));

    // импорт/экспорт
    $('#btn-export').innerHTML = ICONS.download;
    $('#btn-import').innerHTML = ICONS.upload;
    $('#btn-export').addEventListener('click', () => {
      const words = WM.storage.getWords(state.uid);
      if (!words.length) return toast('Словарь пуст — нечего экспортировать', true);
      WM.io.exportJSON(state.user, words);
      toast(`Экспортировано слов: ${words.length}`);
    });
    $('#btn-import').addEventListener('click', () => $('#file-import').click());
    $('#file-import').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const { added, skipped } = await WM.io.importJSON(file, state.uid);
        WM.words.render();
        toast(`Импорт: добавлено ${added}, пропущено ${skipped}`);
      } catch (err) {
        toast(err.message, true);
      }
      e.target.value = '';
    });

    // меню профиля: статистика, редактор картинок, тема, выход.
    // Открывается кликом и при наведении на аватар (на телефоне — первым касанием),
    // поэтому клик по аватару только открывает, а закрывают клик мимо / Esc / увод мыши
    const menu = $('#profile-menu');
    const closeMenu = () => { menu.classList.add('hidden'); $('#btn-profile').setAttribute('aria-expanded', 'false'); };
    let menuHideTimer = null;
    const openMenu = () => {
      clearTimeout(menuHideTimer);
      menu.classList.remove('hidden');
      $('#btn-profile').setAttribute('aria-expanded', 'true');
    };
    const scheduleMenuHide = () => {
      clearTimeout(menuHideTimer);
      menuHideTimer = setTimeout(closeMenu, 400);
    };
    $('#btn-profile').addEventListener('click', e => { e.stopPropagation(); openMenu(); });
    $('#btn-profile').addEventListener('mouseenter', openMenu);
    $('#btn-profile').addEventListener('mouseleave', scheduleMenuHide);
    menu.addEventListener('mouseenter', openMenu);
    menu.addEventListener('mouseleave', scheduleMenuHide);
    document.addEventListener('click', e => {
      if (!menu.classList.contains('hidden') &&
          !menu.contains(e.target) && !$('#btn-profile').contains(e.target)) closeMenu();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

    $('#menu-stats .pm-ic').innerHTML = ICONS.chart;
    $('#menu-stats').addEventListener('click', () => { closeMenu(); openStats(); });
    $('#menu-images .pm-ic').innerHTML = ICONS.image;
    $('#menu-images').addEventListener('click', () => { closeMenu(); WM.editor.open(); });
    $('#menu-settings .pm-ic').innerHTML = ICONS.settings;
    $('#menu-settings').addEventListener('click', () => { closeMenu(); openSettings(); });
    $('#menu-logout .pm-ic').innerHTML = ICONS.logout;
    $('#menu-logout').addEventListener('click', async () => {
      closeMenu();
      if (await confirm(`Выйти из профиля «${state.user.name}»? Данные останутся сохранены.`, 'Выйти')) logout();
    });
    $('#menu-theme').addEventListener('click', toggleTheme);

    // подтверждение
    $('#confirm-yes').addEventListener('click', () => {
      $('#modal-confirm').close();
      const r = confirmResolve; confirmResolve = null;
      r?.(true);
    });
    $('#confirm-no').addEventListener('click', () => $('#modal-confirm').close());
    // Esc/клик мимо тоже закрывают диалог — промис обязан разрешиться «отменой»
    $('#modal-confirm').addEventListener('close', () => {
      const r = confirmResolve; confirmResolve = null;
      r?.(false);
    });

    // закрытие модалок
    document.querySelectorAll('.modal [data-close]').forEach(btn => {
      btn.innerHTML = ICONS.x;
      btn.addEventListener('click', () => btn.closest('dialog').close());
    });
    document.querySelectorAll('dialog.modal').forEach(d =>
      d.addEventListener('click', e => { if (e.target === d) d.close(); }));

    // иконки
    $('#ic-add').innerHTML = ICONS.plus;
    $('#ic-play').innerHTML = ICONS.play;
    $('#ic-play2').innerHTML = ICONS.play;
    $('#btn-game-exit').innerHTML = ICONS.x;
  }

  function setLang(lang) {
    state.lang = lang;
    document.querySelectorAll('.tab').forEach(t => {
      const on = t.dataset.lang === lang;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on);
    });
    // язык виден и на «Словаре», и на «Тексте» — перерисовываем открытую
    // страницу целиком, а не только словарь (иначе «Текст» остаётся старым)
    showPage(state.page || 'words');
  }

  function showPage(page) {
    if (state.page === 'srs' && page !== 'srs') WM.srsPage?.leave?.(); // сессия не озвучивает со скрытой страницы
    state.page = page;
    $('#page-words').classList.toggle('hidden', page !== 'words');
    $('#page-groups').classList.toggle('hidden', page !== 'groups');
    $('#page-srs').classList.toggle('hidden', page !== 'srs');
    const pageImages = $('#page-images');
    if (pageImages) pageImages.classList.toggle('hidden', page !== 'images');
    const pageText = $('#page-text');
    if (pageText) pageText.classList.toggle('hidden', page !== 'text');
    document.querySelectorAll('.page-tab').forEach(t => {
      const on = t.dataset.page === page;
      t.classList.toggle('active', on);
      if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    // язык нужен и в «Тексте» — вкладки it/en оставляем видимыми
    document.querySelector('.tabs').style.display = (page === 'words' || page === 'text') ? '' : 'none';
    if (page === 'groups') WM.groups.render();
    else if (page === 'srs') WM.srsPage.render();
    else if (page === 'images') WM.editor.render();
    else if (page === 'text') WM.text.render($('#page-text'));
    else WM.words.render();
  }

  // настройки: направление свайпа в повторении (wm_srs_swipe: 'right'|'left', вправо — помню)
  function openSettings() {
    const saved = localStorage.getItem('wm_srs_swipe') === 'left' ? 'left' : 'right';
    const modal = $('#modal-settings');
    modal.querySelectorAll('input[name="swipe-dir"]').forEach(r => { r.checked = r.value === saved; });
    if (!modal.dataset.bound) {
      modal.dataset.bound = '1';
      modal.querySelectorAll('input[name="swipe-dir"]').forEach(r =>
        r.addEventListener('change', () => {
          if (r.checked) localStorage.setItem('wm_srs_swipe', r.value);
        }));
    }
    modal.showModal();
  }

  function openStats() {    const stats = WM.storage.getStats(state.uid);
    const words = WM.storage.getWords(state.uid);
    const it = words.filter(w => w.lang === 'it').length;
    const en = words.filter(w => w.lang === 'en').length;
    const avg = stats.length
      ? Math.round(stats.reduce((s, x) => s + x.percent, 0) / stats.length)
      : 0;

    const fmtDate = iso => new Date(iso).toLocaleString('ru-RU',
      { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const modeName = id => ({
      assemble: 'Сборка', dictation: 'Диктант', speak: 'Скажи слово',
      'match-word': 'Слово↔перевод', 'match-image': 'Картинка↔перевод', mix: 'Микс',
    }[id] || id);

    $('#stats-content').innerHTML = `
      <div class="stat-line"><span>Всего слов</span><b>${words.length} (🇮🇹 ${it} · 🇬🇧 ${en})</b></div>
      <div class="stat-line"><span>Голос озвучки</span><b>🇮🇹 ${WM.tts.currentVoice('it') || 'системный'} · 🇬🇧 ${WM.tts.currentVoice('en') || 'системный'}</b></div>
      <div class="stat-line"><span>Тренировок пройдено</span><b>${stats.length}</b></div>
      <div class="stat-line"><span>Средний результат</span><b>${avg}%</b></div>
      ${stats.slice(-5).reverse().map(s =>
        `<div class="stat-line"><span>${fmtDate(s.date)} · ${modeName(s.mode)}</span><b>${s.percent}% (${s.correct}/${s.total})</b></div>`).join('')}
    `;
    $('#modal-stats').showModal();
  }

  // ---------- запуск ----------

  function init() {
    try {
      WM.tts.init();
      applyTheme();
      $('#auth-create').addEventListener('submit', createProfile);

      const cur = WM.storage.currentUserId();
      const user = cur && WM.storage.getUsers().find(u => u.id === cur);
      if (user) enterApp(user);
      else renderAuth();
    } catch (e) {
      // чаще всего — запрет «сохранение данных сайта»: без localStorage приложение
      // неработоспособно, но пустой экран не объясняет причину
      console.error(e);
      document.body.innerHTML =
        '<div style="max-width:480px;margin:15vh auto;padding:24px;text-align:center;font:15px/1.6 -apple-system,\'Segoe UI\',Roboto,sans-serif">' +
        '📚 Для работы WordsMemory нужен доступ к хранилищу браузера (localStorage).<br>' +
        'Разрешите сохранение данных для этого сайта в настройках браузера и обновите страницу.</div>';
    }
  }

  return { state, init, showView, showPage, toast, confirm };
})();

WM.app.init();
