// Режим «Текст»: таблица выбора слов словаря → генерация учебного текста
// (Chrome AI Nano → OpenRouter), жирным выделены изучаемые слова; перевод
// слова/выделения/всего текста через MyMemory (без ключа); озвучка через TTS.
window.WM = window.WM || {};

WM.text = (() => {
  const $ = sel => document.querySelector(sel);
  const esc = s => WM.esc(String(s ?? ''));

  const K_LEVEL = 'wm_text_level';
  const K_TEXT = 'wm_text_text';
  const K_SEL = 'wm_text_sel';
  const K_KEY = 'wm_openrouter_key';
  const K_MODEL = 'wm_text_model';
  const LEVELS = ['A1–A2', 'B1–B2', 'C1–C2'];

  let selected = new Set();   // слова, отмеченные для изучения (word-строки)
  let selInit = false;        // selected уже восстановлен из хранилища
  let text = '';              // сгенерированный текст
  let busy = false;           // идёт генерация/перевод
  let generating = false;     // окно текста показывает спиннер
  let boxEl = null;           // #page-text

  const norm = s => String(s).toLowerCase().trim()
    .replace(/[.,!?;:'"()«»…*]/g, '').replace(/\s+/g, ' ');
  const words = () => WM.storage.getWords(WM.app.state.uid).filter(w => w.lang === WM.app.state.lang);
  const level = () => {
    const v = localStorage.getItem(K_LEVEL);
    return LEVELS.includes(v) ? v : LEVELS[0];
  };
  const langName = () => WM.app.state.lang === 'en' ? 'английском' : 'итальянском';
  const langPair = () => `${WM.app.state.lang}|ru`;

  // ---------- перевод: MyMemory (без ключа), длинный текст — по предложениям ----------

  function splitChunks(t) {
    const parts = t.match(/[^.!?…]+[.!?…]*\s*/g) || [t];
    const chunks = [];
    let cur = '';
    for (const p of parts) {
      if ((cur + p).length > 450 && cur) { chunks.push(cur.trim()); cur = p; }
      else cur += p;
    }
    if (cur.trim()) chunks.push(cur.trim());
    return chunks;
  }

  async function mmTranslate(chunk) {
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${langPair()}`);
    const j = await r.json();
    const t = j?.responseData?.translatedText;
    if (!t) throw new Error('сервис перевода не ответил');
    return t;
  }

  async function translate(textIn) {
    const out = [];
    for (const c of splitChunks(textIn.replace(/\*/g, ''))) out.push(await mmTranslate(c));
    // и в ответе сервиса звёздочкам не место
    return out.join(' ').replace(/\*/g, '');
  }

  // перевод слова: сначала словарь пользователя, затем сервис
  async function translateWord(word) {
    const hit = words().find(x => norm(x.word) === norm(word) && x.translation);
    return hit ? hit.translation : translate(word);
  }

  // ---------- генерация: Chrome AI (Nano) → OpenRouter ----------

  // Chromium без скачанной модели может «эхом» вернуть сам промпт —
  // такой ответ считаем «AI недоступен» и уходим на OpenRouter
  const looksLikeEcho = (res, prompt) =>
    res.trim() === prompt.trim() ||
    res.includes('оберни в двойные звёздочки') ||
    res.includes('Не добавляй перевод');

  async function aiGenerate(prompt) {
    const L = window.LanguageModel;
    if (L?.availability) {
      try {
        const av = await L.availability();
        if (av && av !== 'unavailable') {
          const session = await L.create();
          const res = await session.prompt(prompt);
          if (res && !looksLikeEcho(res, prompt)) return res;
        }
      } catch { /* Chrome AI не сработал — пробуем OpenRouter */ }
    }
    const key = localStorage.getItem(K_KEY);
    if (!key) return null; // нет доступного сервиса — показываем подсказку
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: localStorage.getItem(K_MODEL) || 'google/gemini-2.0-flash-exp:free',
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const j = await r.json();
    const c = j?.choices?.[0]?.message?.content;
    return c || null;
  }

  function buildPrompt(list, lvl) {
    const langRu = WM.app.state.lang === 'en' ? 'английском' : 'итальянском';
    const words = list.map(w => `**${w}**`).join(', ');

    // жёсткие ограничения на каждый уровень: маленькие модели игнорируют
    // просто упоминание «уровня A1–A2», но следуют конкретным правилам
    const rules = lvl === 'A1–A2'
      ? `Правила (строго):
- Только настоящее время (presente / Present Simple). Никаких прошедших и будущих времён, никаких условных наклонений.
- Каждое предложение — не длиннее 8 слов и содержит только одну простую мысль.
- Только самые частотные слова (топ-1000): никаких идиом, разговорных выражений и редких слов.
- Пример нужного стиля: «Marco beve acqua. La casa è piccola. Io studio italiano ogni giorno.»`
      : lvl === 'B1–B2'
      ? `Правила (строго):
- Допустимы настоящее и прошедшее время (Present Simple/Past Simple, passato prossimo).
- Предложения не длиннее 12 слов, простые союзы: perché, ma, dopo, quando.
- Распространённая лексика среднего уровня, без идиом и узкоспециальных слов.
- Пример нужного стиля: «Ieri ho visitato il museo con i miei amici, perché era gratis.»`
      : `Правила:
- Свободный стиль: любые времена, богатая лексика, сложные предложения допустимы.
- Пример нужного стиля: «Se avessi più tempo, dedicerei le sere alla lettura di romanzi classici.»`;

    return `Составь короткий связный текст (5–8 предложений) на ${langRu} языке для изучающих язык.
Слова, которые обязательно нужно естественно вставить в текст: ${words}.
Каждое из этих слов оберни в двойные звёздочки, например: **${list[0]}**.
Не добавляй перевод, пояснения и заголовок — только сам текст.
${rules}
Помни: уровень текста — ${lvl}. Это самое важное требование.`;
  }

  // ---------- отрисовка ----------

  function render(box) {
    boxEl = box;
    const list = words();
    if (!selInit) {
      try {
        const saved = JSON.parse(localStorage.getItem(K_SEL) || '[]');
        selected = new Set(saved.filter(w => list.some(x => x.word === w)));
      } catch { /* повреждённый JSON — стартуем со всеми */ }
      if (!selected.size) selected = new Set(list.map(x => x.word));
      selInit = true;
    }
    // восстанавливаем последний сгенерированный текст
    try { text = localStorage.getItem(K_TEXT) || text; } catch { /* приватный режим */ }

    const rows = list.map(w => {
      const on = selected.has(w.word);
      return `<tr>
        <td><input type="checkbox" class="tx-check" data-word="${esc(w.word)}" ${on ? 'checked' : ''}></td>
        <td><b>${esc(w.word)}</b></td>
        <td>${w.transcription ? `<span class="g-ipa">/${esc(w.transcription)}/</span>` : ''}</td>
        <td class="tx-tr">${esc(w.translation)}</td>
      </tr>`;
    }).join('');

    box.innerHTML = `
      <div class="text-head">
        <h2>📄 Текст</h2>
        <p class="hint">Отметьте слова словаря — и получите учебный текст выбранного уровня,
        где изучаемые слова выделены жирным. Перевод — по клику на слово, по выделению или весь сразу.</p>
      </div>
      <div class="text-toolbar">
        <button class="btn btn-ghost btn-sm" id="tx-sel-all">Выбрать все</button>
        <button class="btn btn-ghost btn-sm" id="tx-sel-none">Снять все</button>
        <span class="hint" id="tx-count">Выбрано: ${selected.size} из ${list.length}</span>
        <label class="hint">Уровень
          <select id="tx-level" class="select">
            ${LEVELS.map(l => `<option ${l === level() ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <button class="btn btn-primary btn-sm" id="tx-gen" ${busy || !selected.size ? 'disabled' : ''}>Сгенерировать текст</button>
      </div>
      ${list.length ? `
      <div class="text-table"><table>
        <thead><tr><th></th><th>Слово</th><th></th><th>Перевод</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>` : '<p class="hint">В словаре на этом языке пока нет слов — добавьте их во вкладке «Словарь».</p>'}
      <div id="tx-hint"></div>
      <div id="tx-out">${generating ? '<div class="tx-loading"><span class="tx-spinner"></span><span>Генерирую текст…</span></div>' : (text ? renderText(text) : '')}</div>
      <div class="text-actions">
        <button class="btn btn-ghost btn-sm" id="tx-sel-tr">Перевести выделенное</button>
        <button class="btn btn-primary btn-sm" id="tx-tr">Перевод</button>
      </div>
      <div id="tx-translation" class="text-translation"></div>`;

    $('#tx-sel-all').addEventListener('click', () => { selected = new Set(list.map(x => x.word)); render(box); });
    $('#tx-sel-none').addEventListener('click', () => { selected = new Set(); render(box); });
    $('#tx-level').addEventListener('change', e => { localStorage.setItem(K_LEVEL, e.target.value); });
    $('#tx-gen').addEventListener('click', generate);
    $('#tx-sel-tr').addEventListener('click', translateSelection);
    $('#tx-tr').addEventListener('click', translateAll);
    box.querySelectorAll('.tx-check').forEach(cb => {
      cb.addEventListener('change', () => {
        cb.checked ? selected.add(cb.dataset.word) : selected.delete(cb.dataset.word);
        localStorage.setItem(K_SEL, JSON.stringify([...selected]));
        $('#tx-count').textContent = `Выбрано: ${selected.size} из ${list.length}`;
        $('#tx-gen').disabled = busy || !selected.size;
      });
    });
    box.querySelectorAll('#tx-out .tw').forEach(sp => {
      sp.addEventListener('click', () => showWordTranslation(sp.dataset.word));
    });
  }

  function renderText(t) {
    const boldPhrases = new Set();
    const phrases = new Set([...selected].map(norm));
    // всё, что модель обернула в **…**, становится жирным — даже вне списка изучаемых
    const prepared = t.replace(/\*\*([^*]+?)\*\*/g, (_, inner) => {
      boldPhrases.add(norm(inner));
      return inner;
    }).replace(/\*/g, ''); // одиночные звёздочки не показываем
    // токен относится к жирной фразе или изучаемому слову по границе слов
    // (покрывает и фразы с артиклями: «la», «metà» ∈ «la metà»)
    const isBoldToken = bare => !!bare && [...phrases, ...boldPhrases]
      .some(p => p === bare || (' ' + p + ' ').includes(' ' + bare + ' '));
    return prepared.split(/(\s+)/).map(tok => {
      if (!tok.trim()) return esc(tok);
      const bare = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      const isBold = isBoldToken(bare);
      return `<span class="tw${isBold ? ' study' : ''}" data-word="${esc(bare)}">` +
        (isBold ? `<strong>${esc(tok)}</strong>` : esc(tok)) + `</span>`;
    }).join('');
  }

  // ---------- действия ----------

  async function generate() {
    const list = words().filter(w => selected.has(w.word)).map(w => w.word);
    const lvl = level();
    localStorage.setItem(K_LEVEL, lvl);
    localStorage.setItem(K_SEL, JSON.stringify([...selected]));
    generating = true;
    let hint = '';
    render(boxEl);
    try {
      const res = await aiGenerate(buildPrompt(list, lvl));
      if (!res) {
        hint = `<p class="hint">Генерация недоступна: нужен Chrome 138+ со встроенным AI
          или ключ <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">OpenRouter</a>:
          <input id="tx-key" type="password" placeholder="API-ключ" autocomplete="off">
          <button id="tx-key-save" class="btn btn-ghost btn-sm">Сохранить ключ</button>.
          Перевод по клику на слово и «Перевод» работают и без этого.</p>`;
      } else {
        text = res.replace(/^\s*(Текст|Text)[:.]\s*/i, '').trim();
        localStorage.setItem(K_TEXT, text);
      }
    } catch (e) {
      hint = `<p class="hint">Ошибка генерации: ${esc(e.message)}</p>`;
    }
    generating = false;
    render(boxEl);
    if (hint) {
      $('#tx-hint').innerHTML = hint;
      $('#tx-key-save')?.addEventListener('click', () => {
        const k = $('#tx-key').value.trim();
        if (k) { localStorage.setItem(K_KEY, k); WM.app.toast('Ключ сохранён'); }
        render(boxEl);
      });
    }
  }

  async function showWordTranslation(word) {
    const panel = $('#tx-translation');
    panel.innerHTML = `<div class="tr-line"><b>${esc(word)}</b> — перевод…</div>`;
    try {
      const tr = await translateWord(word);
      panel.innerHTML = `<div class="tr-line"><b>${esc(word)}</b> — ${esc(tr)}
        <button class="icon-btn" id="tx-say" aria-label="Озвучить слово" title="Озвучить">${ICONS.speaker}</button></div>`;
      $('#tx-say').addEventListener('click', () => WM.tts.speak(word, WM.app.state.lang));
    } catch (e) {
      panel.innerHTML = `<div class="tr-line">Перевод не удался: ${esc(e.message)}</div>`;
    }
  }

  async function translateSelection() {
    const s = String(window.getSelection() ?? '').trim();
    if (!s) { WM.app.toast('Выделите текст в тексте', true); return; }
    const panel = $('#tx-translation');
    panel.innerHTML = `<div class="tr-line">Перевод выделенного…</div>`;
    try {
      panel.innerHTML = `<div class="tr-line">«${esc(s)}» — ${esc(await translate(s))}</div>`;
    } catch (e) {
      panel.innerHTML = `<div class="tr-line">Перевод не удался: ${esc(e.message)}</div>`;
    }
  }

  async function translateAll() {
    if (!text) { WM.app.toast('Сначала создайте текст', true); return; }
    const panel = $('#tx-translation');
    panel.innerHTML = `<div class="tr-line">Перевожу текст…</div>`;
    try {
      panel.innerHTML = `<div class="tr-line">${esc(await translate(text))}</div>`;
    } catch (e) {
      panel.innerHTML = `<div class="tr-line">Перевод не удался: ${esc(e.message)}</div>`;
    }
  }

  function init() { /* DOM-байндинги внутри render(box) */ }

  return { init, render };
})();
