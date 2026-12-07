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
  let selLang = null;         // язык, под который построен выбор (смена → пересборка)
  let text = '';              // сгенерированный текст
  let busy = false;           // идёт генерация/перевод
  let generating = false;     // окно текста показывает спиннер
  let boxEl = null;           // #page-text

  const norm = s => String(s).toLowerCase().trim()
    .replace(/[.,!?;:'"()«»…*]/g, '').replace(/\s+/g, ' ');
  const words = () => WM.storage.getWords(WM.app.state.uid).filter(w => w.lang === WM.app.state.lang);
  const level = () => {
    try {
      const v = localStorage.getItem(K_LEVEL);
      return LEVELS.includes(v) ? v : LEVELS[0];
    } catch { return LEVELS[0]; } // localStorage может быть запрещён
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
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000); // зависший запрос не должен вечно крутить «Перевожу…»
    let j;
    try {
      const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${langPair()}`, { signal: ctrl.signal });
      if (!r.ok) throw new Error(`сервис перевода вернул HTTP ${r.status}`);
      j = await r.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('нет ответа от сервиса перевода — проверьте сеть');
      throw e;
    } finally {
      clearTimeout(timer);
    }
    // лимит бесплатных запросов: сервис отвечает 200, но текстом-предупреждением на английском
    if (j?.responseStatus != null && String(j.responseStatus) !== '200') {
      throw new Error('лимит бесплатного перевода исчерпан — попробуйте позже или сократите текст');
    }
    const t = j?.responseData?.translatedText;
    if (!t) throw new Error('сервис перевода не ответил');
    // MyMemory иногда возвращает HTML-сущности — показываем их как символы
    return String(t)
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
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
    let key = null;
    try { key = localStorage.getItem(K_KEY); } catch { /* хранилище запрещено */ }
    if (!key) return null; // нет доступного сервиса — показываем подсказку
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    let r;
    try {
      r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: (localStorage.getItem(K_MODEL) || 'google/gemini-2.0-flash-exp:free'),
          messages: [{ role: 'user', content: prompt }],
        }),
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new Error(e.name === 'AbortError'
        ? 'OpenRouter не отвечает — проверьте сеть'
        : 'нет сети — проверьте соединение');
    } finally {
      clearTimeout(timer);
    }
    // причина отказа важнее общего «нужен Chrome»: неверный ключ и лимит чинятся пользователем
    if (!r.ok) {
      if (r.status === 401) throw new Error('ключ OpenRouter отклонён — проверьте его на openrouter.ai/keys');
      if (r.status === 429) throw new Error('лимит запросов OpenRouter исчерпан — попробуйте позже');
      throw new Error(`OpenRouter вернул HTTP ${r.status}`);
    }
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
    const lang = WM.app.state.lang;
    if (!selInit || selLang !== lang) {
      // (пере)инициализация выбора: null («не задано») — все слова отмечены;
      // '[]' — осознанный пустой выбор; сохранённый выбор другого языка
      // не пересекается со списком — стартуем со всеми
      try {
        const raw = localStorage.getItem(K_SEL);
        if (raw === null) selected = new Set(list.map(x => x.word));
        else {
          const saved = JSON.parse(raw);
          selected = new Set((Array.isArray(saved) ? saved : []).filter(w => list.some(x => x.word === w)));
          if (saved.length && !selected.size) selected = new Set(list.map(x => x.word));
        }
      } catch { selected = new Set(list.map(x => x.word)); }
      selInit = true;
      selLang = lang;
    } else {
      // словарь мог измениться, пока страница не открыта: выделение не должно
      // опережать список («Выбрано: 7 из 6»)
      const dict = new Set(list.map(x => x.word));
      selected = new Set([...selected].filter(w => dict.has(w)));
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
        <button class="btn btn-ghost btn-sm" id="tx-sel-tr" ${busy ? 'disabled' : ''}>Перевести выделенное</button>
        <button class="btn btn-primary btn-sm" id="tx-tr" ${busy ? 'disabled' : ''}>Перевод</button>
      </div>
      <div id="tx-translation" class="text-translation" role="status" aria-live="polite"></div>`;

    const saveSel = () => { try { localStorage.setItem(K_SEL, JSON.stringify([...selected])); } catch {} };
    $('#tx-sel-all').addEventListener('click', () => { selected = new Set(list.map(x => x.word)); saveSel(); render(box); });
    $('#tx-sel-none').addEventListener('click', () => { selected = new Set(); saveSel(); render(box); });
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
    // Слова и фразы выделяются только ЦЕЛИКОМ и без учёта регистра: «Pane» = «pane»,
    // фраза «in ritardo» — двумя подряд идущими словами, а не каждым предлогом «in»
    const tokens = prepared.split(/(\s+)/);
    const bareOf = tok => tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const wordIdx = [];
    const bareBy = new Map();
    tokens.forEach((tok, i) => {
      if (!tok.trim()) return;
      const bare = bareOf(tok);
      bareBy.set(i, bare);
      wordIdx.push(i);
    });
    const isBold = new Set(); // индексы в tokens
    for (const p of [...phrases, ...boldPhrases]) {
      const pw = p.split(' ').filter(Boolean);
      if (!pw.length) continue;
      for (let s = 0; s + pw.length <= wordIdx.length; s++) {
        let ok = true;
        for (let k = 0; k < pw.length; k++) {
          if (norm(bareBy.get(wordIdx[s + k]) ?? '') !== pw[k]) { ok = false; break; }
        }
        if (ok) for (let k = 0; k < pw.length; k++) isBold.add(wordIdx[s + k]);
      }
    }
    return tokens.map((tok, i) => {
      if (!tok.trim()) return esc(tok);
      const bare = bareBy.get(i) ?? '';
      if (!bare) return esc(tok); // тире и многоточия не кликабельны и не жирные
      const bold = isBold.has(i);
      // кнопка, а не span: слово доступно Tab-ом и активируется Enter/Space
      return `<button type="button" class="tw${bold ? ' study' : ''}" data-word="${esc(bare)}">` +
        (bold ? `<strong>${esc(tok)}</strong>` : esc(tok)) + `</button>`;
    }).join('');
  }

  // ---------- действия ----------

  async function generate() {
    if (busy) return; // без флага второй клик запускал параллельный запрос
    busy = generating = true;
    const list = words().filter(w => selected.has(w.word)).map(w => w.word);
    const lvl = level();
    localStorage.setItem(K_LEVEL, lvl);
    localStorage.setItem(K_SEL, JSON.stringify([...selected]));
    let hint = '';
    render(boxEl);
    try {
      const res = await aiGenerate(buildPrompt(list, lvl));
      if (!res) {
        hint = `<div class="hint tx-key-hint">Генерация недоступна: нужен Chrome 138+ со встроенным AI
          или ключ <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">OpenRouter</a>.
          <div class="tx-key-row"><input id="tx-key" type="password" placeholder="API-ключ" autocomplete="off">
          <button id="tx-key-save" class="btn btn-ghost btn-sm">Сохранить ключ</button></div>
          Перевод по клику на слово и «Перевод» работают и без этого.</div>`;
      } else {
        text = res.replace(/^\s*(Текст|Text)[:.]\s*/i, '').trim();
        localStorage.setItem(K_TEXT, text);
      }
    } catch (e) {
      hint = `<p class="hint">Ошибка генерации: ${esc(e.message)}</p>`;
    }
    busy = generating = false;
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

  // блокировка кнопок на время перевода: повторные клики не роняют панель
  // (полный render не годится — он бы стёр «Перевожу текст…»)
  const setBusy = on => {
    busy = on;
    for (const id of ['#tx-tr', '#tx-sel-tr']) {
      const b = $(id);
      if (b) b.disabled = on;
    }
    const g = $('#tx-gen');
    if (g) g.disabled = on || !selected.size;
  };

  async function translateSelection() {
    if (busy) return;
    const s = String(window.getSelection() ?? '').trim();
    if (!s) { WM.app.toast('Выделите текст в тексте', true); return; }
    setBusy(true);
    const panel = $('#tx-translation');
    panel.innerHTML = `<div class="tr-line">Перевод выделенного…</div>`;
    try {
      panel.innerHTML = `<div class="tr-line">«${esc(s)}» — ${esc(await translate(s))}</div>`;
    } catch (e) {
      panel.innerHTML = `<div class="tr-line">Перевод не удался: ${esc(e.message)}</div>`;
    } finally {
      setBusy(false);
    }
  }

  async function translateAll() {
    if (busy) return;
    if (!text) { WM.app.toast('Сначала создайте текст', true); return; }
    setBusy(true);
    const panel = $('#tx-translation');
    panel.innerHTML = `<div class="tr-line">Перевожу текст…</div>`;
    try {
      panel.innerHTML = `<div class="tr-line">${esc(await translate(text))}</div>`;
    } catch (e) {
      panel.innerHTML = `<div class="tr-line">Перевод не удался: ${esc(e.message)}</div>`;
    } finally {
      setBusy(false);
    }
  }

  function init() { /* DOM-байндинги внутри render(box) */ }

  return { init, render };
})();
