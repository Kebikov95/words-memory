// Хранилище: профили, слова, статистика (localStorage, изоляция по пользователю)
window.WM = window.WM || {};

WM.storage = (() => {
  const K_USERS = 'wm_users';
  const K_CURRENT = 'wm_current';
  const kWords = uid => `wm_words_${uid}`;
  const kStats = uid => `wm_stats_${uid}`;

  const read = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw) ?? fallback;
    } catch (e) {
      // ключ повреждён (обрыв записи, ручная правка) — сохраняем остатки в резервную
      // копию, чтобы данные можно было спасти, и стартуем с чистого значения
      try {
        const raw = localStorage.getItem(key);
        if (raw) localStorage.setItem(`${key}.corrupt-${Date.now()}`, raw);
      } catch { /* даже резерв не записался — остаёмся без данных */ }
      console.error(`Данные «${key}» повреждены и сброшены (копия сохранена рядом)`);
      return fallback;
    }
  };

  const QUOTA_MSG = 'Хранилище браузера заполнено — экспортируйте словарь и удалите часть слов или картинок';
  const write = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      // QuotaExceededError или запрет хранилища: молчаливая потеря недопустима —
      // бросаем понятную ошибку, вызывающие показывают её пользователю
      const err = new Error(QUOTA_MSG);
      err.name = 'QuotaError';
      throw err;
    }
  };

  const genId = () =>
    (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));

  async function hashPin(pin) {
    // crypto.subtle есть только в secure context (https / localhost); по LAN-адресу
    // честно отказываемся, а не падаем английской ошибкой движка
    if (!crypto?.subtle) throw new Error('PIN работает только по https или localhost — создайте профиль без PIN или откройте приложение по localhost');
    const data = new TextEncoder().encode('wm:' + pin);
    const buf = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // ---- пользователи ----

  const getUsers = () => read(K_USERS, []);

  async function createUser(name, pin) {
    const users = getUsers();
    if (users.some(u => u.name.toLowerCase() === name.trim().toLowerCase())) {
      throw new Error('Профиль с таким именем уже есть');
    }
    const user = { id: genId(), name: name.trim(), pin: pin ? await hashPin(pin) : null, createdAt: Date.now() };
    users.push(user);
    write(K_USERS, users);
    return user;
  }

  async function verifyPin(user, pin) {
    if (!user.pin) return true;
    return (await hashPin(pin)) === user.pin;
  }

  const currentUserId = () => read(K_CURRENT, null);
  const setCurrentUser = id => write(K_CURRENT, id);
  const clearCurrentUser = () => localStorage.removeItem(K_CURRENT);

  // ---- слова ----

  const getWords = uid => read(kWords(uid), []);
  const setWords = (uid, words) => write(kWords(uid), words);

  function addWord(uid, word) {
    const words = getWords(uid);
    const full = {
      id: genId(),
      lang: 'it',
      word: '',
      transcription: '',
      translation: '',
      examples: [],
      tags: [],
      image: null,          // {type:'url'|'base64'|'emoji', value}
      createdAt: new Date().toISOString().slice(0, 10),
      ...word,
    };
    if (!full.id) full.id = genId();
    words.push(full);
    setWords(uid, words);
    return full;
  }

  function updateWord(uid, id, patch) {
    const words = getWords(uid);
    const i = words.findIndex(w => w.id === id);
    if (i === -1) return null;
    words[i] = { ...words[i], ...patch, id };
    setWords(uid, words);
    return words[i];
  }

  function patchWordField(uid, id, patch) { return updateWord(uid, id, patch); }

  function deleteWord(uid, id) {
    setWords(uid, getWords(uid).filter(w => w.id !== id));
  }

  // импорт с защитой от дублей и конфликтов id; поля файла — недоверенные:
  // валидируем типы, длины и источник картинок (XSS через value картинки)
  // word: 120 — каталог содержит «формовые» записи («vedere — vedo, vedi…», до 66 симв.);
  // лимит 60 обрезал их и ломал совпадение ключей «уже в словаре»
  const LIMITS = { word: 120, transcription: 60, translation: 80, tag: 30, tags: 20, ex: 20, exText: 300, url: 2000, base64: 200_000 };
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const cleanImage = img => {
    if (!img || !['url', 'base64', 'emoji'].includes(img.type)) return null;
    if (typeof img.value !== 'string' || !img.value.trim()) return null;
    const v = img.value.trim();
    if (img.type === 'url') return /^https:\/\/([\w-]+\.)*wikimedia\.org\//.test(v) && v.length <= LIMITS.url ? { type: 'url', value: v } : null;
    if (img.type === 'base64') return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= LIMITS.base64 ? { type: 'base64', value: v } : null;
    return v.length <= 8 && !/[<>"'`]/.test(v) ? { type: 'emoji', value: v } : null; // эмодзи-карточка
  };

  function importWords(uid, incoming) {
    const words = getWords(uid);
    const norm = w => `${(w.lang || '').toLowerCase()}|${(w.word || '').trim().toLowerCase()}|${(w.translation || '').trim().toLowerCase()}`;
    const existingIds = new Set(words.map(w => w.id));
    const existingNorms = new Set(words.map(norm));
    let added = 0, skipped = 0;

    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object') { skipped++; continue; }
      if (typeof raw.word !== 'string' || !raw.word.trim()) { skipped++; continue; }
      const lang = raw.lang === 'en' ? 'en' : 'it';
      const item = {
        id: genId(),
        lang,
        word: str(raw.word, LIMITS.word),
        transcription: str(raw.transcription, LIMITS.transcription),
        translation: str(raw.translation, LIMITS.translation),
        examples: Array.isArray(raw.examples)
          ? raw.examples.slice(0, LIMITS.ex)
              .map(e => ({
                text: str(e?.text, LIMITS.exText),
                translation: str(e?.translation, LIMITS.exText),
                // lang примера: у двуязычных примеров может отличаться от языка слова
                lang: e?.lang === 'en' || e?.lang === 'it' ? e.lang : lang,
              }))
              .filter(e => e.text)
          : [],
        tags: Array.isArray(raw.tags) ? raw.tags.map(t => str(t, LIMITS.tag)).filter(Boolean).slice(0, LIMITS.tags) : [],
        image: cleanImage(raw.image),
        createdAt: typeof raw.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.createdAt)
          ? raw.createdAt
          : new Date().toISOString().slice(0, 10),
      };
      // без перевода слово бесполезно для тренажёра — не импортируем
      if (!item.translation) { skipped++; continue; }
      const key = norm(item);
      if (existingNorms.has(key)) { skipped++; continue; }
      existingNorms.add(key);
      existingIds.add(item.id);
      words.push(item);
      added++;
    }
    setWords(uid, words);
    return { added, skipped };
  }

  // массовое добавление из сетки «+»: как importWords, но одной записью
  // (addWord по слову писал бы весь словарь N раз) и перевод разрешён пустым —
  // сетка рассчитана на дозаполнение потом
  function addWordsBatch(uid, incoming) {
    const words = getWords(uid);
    const norms = new Set(words.map(w => `${w.lang}|${w.word.trim().toLowerCase()}|${(w.translation || '').trim().toLowerCase()}`));
    let added = 0, skipped = 0;
    for (const raw of incoming) {
      const lang = raw.lang === 'en' ? 'en' : 'it';
      const item = {
        id: genId(),
        lang,
        word: String(raw.word ?? '').trim(),
        transcription: String(raw.transcription || '').trim(),
        translation: String(raw.translation || '').trim(),
        examples: Array.isArray(raw.examples) ? raw.examples : [],
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        image: null,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      if (!item.word) { skipped++; continue; }
      const key = `${item.lang}|${item.word.toLowerCase()}|${item.translation.toLowerCase()}`;
      if (norms.has(key)) { skipped++; continue; }
      norms.add(key);
      words.push(item);
      added++;
    }
    setWords(uid, words);
    return { added, skipped };
  }

  // ---- статистика ----

  const getStats = uid => read(kStats(uid), []);

  function addStats(uid, session) {
    const stats = getStats(uid);
    stats.push({ date: new Date().toISOString(), ...session });
    write(kStats(uid), stats.slice(-100));
  }

  // ---- правки слов в готовых наборах (персональные переопределения) ----
  // { [groupId]: { [исходное слово в нижнем регистре]: {word, transcription, translation, examples} } }

  const kOverrides = uid => `wm_group_overrides_${uid}`;
  const getGroupOverrides = uid => read(kOverrides(uid), {});

  function setWordOverride(uid, groupId, origWord, patch) {
    const all = getGroupOverrides(uid);
    const g = all[groupId] || (all[groupId] = {});
    g[String(origWord).trim().toLowerCase()] = patch;
    write(kOverrides(uid), all);
  }

  // ---- пользовательские наборы слов (страница «Группы») ----

  const kGroups = uid => `wm_groups_${uid}`;
  const getUserGroups = uid => read(kGroups(uid), []);

  function addUserGroup(uid, group) {
    const groups = getUserGroups(uid);
    const full = {
      id: genId(),
      lang: 'it',
      icon: '📗',
      name: '',
      desc: '',
      tag: '',
      words: [],
      createdAt: Date.now(),
      ...group,
    };
    // словам набора нужны id: на них строится сопоставление в играх
    full.words = (full.words || []).map(w => ({ ...w, id: w.id || genId() }));
    groups.push(full);
    write(kGroups(uid), groups);
    return full;
  }

  function updateUserGroup(uid, id, patch) {
    const groups = getUserGroups(uid);
    const g = groups.find(x => x.id === id);
    if (!g) return null;
    Object.assign(g, patch, { id });
    write(kGroups(uid), groups);
    return g;
  }

  return {
    uid: genId, getUsers, createUser, verifyPin,
    currentUserId, setCurrentUser, clearCurrentUser,
    getWords, setWords, addWord, addWordsBatch, updateWord, patchWordField, deleteWord, importWords,
    getStats, addStats,
    getUserGroups, addUserGroup, updateUserGroup,
    getGroupOverrides, setWordOverride,
  };
})();
