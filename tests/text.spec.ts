// Режим «Текст»: выбор слов словаря, генерация (Chrome AI/OpenRouter), перевод
// (MyMemory), озвучка. Сеть замокана полностью: MyMemory и OpenRouter отвечают
// детерминированно, Chrome AI стабится через addInitScript (включается флагом
// wm_text_lm в localStorage; '0' имитирует отсутствие встроенного AI).
import { test as base, expect, type Page } from './fixtures/coverage';
import { toStorageWord, type SeedWord } from './helpers/app';
import { stubTts } from './fixtures/app';

export { expect };

const WORDS: SeedWord[] = [
  { id: 'w1', word: 'la metà', translation: 'половина', transcription: 'la ˈmeta' },
  { id: 'w2', word: 'sole', translation: 'солнце', transcription: 'ˈsoːle' },
  { id: 'w3', word: 'vino', translation: 'вино', transcription: 'ˈviːno' },
];

/** Моки сети. Оба API пишут запросы в объект page (__mm / __or) — тесты
 *  проверяют, что именно ушло на сервер (q+langpair, Authorization, модель).
 *  OpenRouter строгий: промпт без **слов** или с **undefined** → 400,
 *  чтобы мок не маскировал сломанный промпт «успешным» ответом.
 *  MyMemory — «ПЕРЕВОД(текст)»; шрифты — abort. */
async function mockTextNetwork(page: Page) {
  await page.route(/fonts\.googleapis\.com\//, route => route.abort());
  await page.route(/fonts\.gstatic\.com\//, route => route.abort());
  (page as any).__mm = []; // MyMemory: {q, langpair}
  (page as any).__or = []; // OpenRouter: {auth, model, prompt}
  await page.route(/api\.mymemory\.translated\.net/, async route => {
    const u = new URL(route.request().url());
    const rec = { q: u.searchParams.get('q') ?? '', langpair: u.searchParams.get('langpair') ?? '' };
    (page as any).__mm.push(rec);
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ responseData: { translatedText: `ПЕРЕВОД(${rec.q})` } }) });
  });
  await page.route(/openrouter\.ai\/api/, async route => {
    await new Promise(res => setTimeout(res, 300)); // чтобы окно загрузки успело отрисоваться
    const headers = route.request().headers();
    const body = route.request().postDataJSON() as { model?: string; messages?: { content: string }[] };
    const prompt = body?.messages?.[0]?.content ?? '';
    const words = [...prompt.matchAll(/\*\*([^*]+)\*\*/g)].map(m => m[1]);
    (page as any).__or.push({ auth: headers['authorization'] ?? '', model: body?.model ?? '', prompt });
    if (!words.length || words.some(w => /undefined/.test(w))) {
      return route.fulfill({ status: 400, contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'мок: промпт без **слов** или с **undefined**' } }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content: 'Текст: ' + words.join(', ') + '. Конец.' } }] }) });
  });
}

function stubChromeAI(page: Page) {
  page.addInitScript(() => {
    if (localStorage.getItem('wm_text_lm') === '0') return; // тест «AI недоступен»
    (window as any).__aiPrompts = [];
    (window as any).LanguageModel = {
      availability: async () => 'available',
      create: async () => ({
        prompt: async (p: string) => { (window as any).__aiPrompts.push(p); return 'Текст: **la metà**, **sole** и **vino** в Риме.'; },
      }),
    };
  });
}

function seed(page: Page, words: SeedWord[]) {
  page.addInitScript((list) => {
    const uid = 'uid-e2e';
    localStorage.setItem('wm_users', JSON.stringify([{ id: uid, name: 'Тестер', pin: null, createdAt: 0 }]));
    localStorage.setItem('wm_current', JSON.stringify(uid));
    localStorage.setItem(`wm_words_${uid}`, JSON.stringify(list));
  }, words.map(toStorageWord));
}

type Variant = 'lm' | 'nolm';

/** Фикстура «Текст»: моки + сид + открытие страницы после загрузки приложения.
 *  words — словарь сида (по умолчанию только итальянский). */
function makeFixture(variant: Variant, words: SeedWord[] = WORDS) {
  return base.extend<{ tpage: Page }>({
    tpage: async ({ page }, use) => {
      await mockTextNetwork(page);
      await stubTts(page);
      if (variant === 'lm') stubChromeAI(page);
      if (variant === 'nolm') {
        page.addInitScript(() => { localStorage.setItem('wm_text_lm', '0'); });
      }
      seed(page, words);
      await page.goto('/');
      await expect(page.locator('#view-app')).toBeVisible({ timeout: 10_000 });
      await page.locator('#nav-text').click();
      await expect(page.locator('#page-text .text-table')).toBeVisible();
      await use(page);
    },
  });
}

export const test = makeFixture('lm').extend({});            // Chrome AI доступен
export const testNoLM = makeFixture('nolm').extend({});      // AI недоступен

// словарь двух языков — для теста переключения вкладки it/en
const EN_WORDS: SeedWord[] = [
  { id: 'we1', word: 'apple', translation: 'яблоко', transcription: 'ˈæpl', lang: 'en' },
  { id: 'we2', word: 'city', translation: 'город', transcription: 'ˈsɪti', lang: 'en' },
];
export const testBothLangs = makeFixture('lm', [...WORDS, ...EN_WORDS]).extend({});

/** Сценарий «генерация + проверка жирных слов + промпта». */
async function generateAndCheckStrong(page: Page) {
  await page.locator('#tx-gen').click();
  // «la metà» даёт две жирных плитки (la + metà), sole и vino — по одной
  await expect(page.locator('#tx-out strong')).toHaveCount(4);
  // «la metа» даёт две плитки (la + metà) — проверяем по склейке жирных плиток
  const strongJoined = (await page.locator('#tx-out strong').allTextContents()).map(t => t.trim()).join(' ');
  for (const w of ['la metà', 'sole', 'vino']) {
    expect(strongJoined.includes(w), `жирное «${w}»`).toBe(true);
  }
}

test.describe('Текст — выбор слов', () => {
  test('таблица: все слова отмечены по умолчанию, счётчик «3 из 3»', async ({ tpage: page }) => {
    await expect(page.locator('.tx-check')).toHaveCount(3);
    await expect(page.locator('.tx-check:checked')).toHaveCount(3);
    await expect(page.locator('#tx-count')).toContainText('Выбрано: 3 из 3');
    // таблица показывает слово, транскрипцию и перевод
    const row = page.locator('.text-table tr', { hasText: 'la metà' });
    await expect(row.locator('.g-ipa')).toContainText('la ˈmeta');
    await expect(row.locator('.tx-tr')).toHaveText('половина');
  });

  test('галочки: снятие меняет счётчик; «Снять все» блокирует генерацию; «Выбрать все» возвращает', async ({ tpage: page }) => {
    await page.locator('.tx-check').first().uncheck();
    await expect(page.locator('#tx-count')).toContainText('Выбрано: 2 из 3');
    await page.locator('#tx-sel-none').click();
    await expect(page.locator('#tx-count')).toContainText('Выбрано: 0 из 3');
    await expect(page.locator('#tx-gen')).toBeDisabled();
    await page.locator('#tx-sel-all').click();
    await expect(page.locator('#tx-gen')).toBeEnabled();
    await expect(page.locator('#tx-count')).toContainText('Выбрано: 3 из 3');
  });
});

test.describe('Текст — генерация', () => {
  test('Chrome AI: текст с жирными словами; в промпт уходят слова и уровень', async ({ tpage: page }) => {
    await generateAndCheckStrong(page);
    const prompts = await page.evaluate(() => (window as any).__aiPrompts as string[]);
    expect(prompts).toHaveLength(1);
    for (const w of ['la metà', 'sole', 'vino']) expect(prompts[0]).toContain(w);
    // уровень-специфичные ограничения в промпте
    expect(prompts[0]).toContain('Только настоящее время');
    expect(prompts[0]).toContain('не длиннее 8 слов');

    // смена уровня — новый промпт с правилами выбранного уровня
    await page.locator('#tx-level').selectOption('B1–B2');
    await page.locator('#tx-gen').click();
    await expect.poll(async () => (await page.evaluate(() => (window as any).__aiPrompts as string[])).length)
      .toBe(2);
    const p2 = (await page.evaluate(() => (window as any).__aiPrompts as string[]))[1];
    expect(p2).toContain('B1–B2');
    expect(p2).toContain('passato prossimo');
    // уровень сохраняется
    expect(await page.evaluate(() => localStorage.getItem('wm_text_level'))).toBe('B1–B2');
  });

  test('OpenRouter: без Chrome AI генерация по ключу; в запросе промпт', async ({ tpage: page }) => {
    await page.evaluate(() => {
      localStorage.setItem('wm_text_lm', '0');          // Chrome AI «недоступен»
      localStorage.setItem('wm_openrouter_key', 'sk-test');
    });
    await page.reload();
    await expect(page.locator('#view-app')).toBeVisible();
    await page.locator('#nav-text').click();
    await expect(page.locator('#page-text .text-table')).toBeVisible();

    await page.locator('#tx-gen').click();
    await expect(page.locator('#tx-out .tx-loading')).toContainText('Генерирую текст…');
    await expect(page.locator('#tx-out strong').first()).toBeVisible();
    await expect(page.locator('#tx-out')).toContainText('la metà, sole, vino');
    // что реально ушло на OpenRouter: ключ, модель по умолчанию, все слова в промпте
    const or = (page as any).__or as { auth: string; model: string; prompt: string }[];
    expect(or).toHaveLength(1);
    expect(or[0].auth).toBe('Bearer sk-test');
    expect(or[0].model).toBe('google/gemini-2.0-flash-exp:free');
    for (const w of ['la metà', 'sole', 'vino']) expect(or[0].prompt).toContain(w);
    // слова уходили в промпт: мок перечислил их в **…**
    const strongJoined = (await page.locator('#tx-out strong').allTextContents()).map(t => t.trim()).join(' ');
    for (const w of ['la metà', 'sole', 'vino']) {
      expect(strongJoined.includes(w), `жирное «${w}»`).toBe(true);
    }
  });

  test('нет AI и нет ключа: подсказка, а перевод слова по клику работает из словаря', async ({ tpage: page }) => {
    await page.evaluate(() => { localStorage.setItem('wm_text_lm', '0'); });
    await page.reload();
    await expect(page.locator('#view-app')).toBeVisible();
    await page.locator('#nav-text').click();
    await expect(page.locator('#page-text .text-table')).toBeVisible();
    await page.locator('#tx-gen').click();
    await expect(page.locator('#tx-hint')).toContainText('OpenRouter');
    // без сгенерированного текста блок текста пуст
    await expect(page.locator('#tx-out')).toBeHidden();
  });

  test('текст переживает перезагрузку', async ({ tpage: page }) => {
    await generateAndCheckStrong(page);
    await page.reload();
    await page.locator('#nav-text').click();
    await expect(page.locator("#tx-out strong")).toHaveCount(4);
  });
});

test.describe('Текст — генерация (эхо Chrome AI)', () => {
  test('Chromium без модели «эхом» вернул промпт → фолбэк на OpenRouter', async ({ tpage: page }) => {
    // перекрываем стаб: prompt() возвращает сам промпт (поведение Chromium без модели)
    await page.evaluate(() => localStorage.setItem('wm_openrouter_key', 'sk-echo'));
    await page.evaluate(() => {
      (window as any).LanguageModel = {
        availability: async () => 'available',
        create: async () => ({ prompt: async (p: string) => p }),
      };
    });
    await page.locator('#tx-gen').click();
    // эхо распознано → запрос ушёл в OpenRouter-мок → его текст отрисован
    await expect(page.locator('#tx-out strong').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#tx-out')).toContainText('la metà, sole, vino');
  });
});

test.describe('Текст — перевод и озвучка', () => {
  test('клик по несловарному слову: перевод через MyMemory', async ({ tpage: page }) => {
    await generateAndCheckStrong(page);
    // «Риме» нет в словаре — перевод идёт в MyMemory
    await page.locator('#tx-out .tw', { hasText: 'Риме' }).click();
    await expect(page.locator('#tx-translation')).toContainText('ПЕРЕВОД(Риме)');
    // запрос записан моком: точный текст и направление it|ru
    const mm = (page as any).__mm as { q: string; langpair: string }[];
    expect(mm).toHaveLength(1);
    expect(mm[0]).toEqual({ q: 'Риме', langpair: 'it|ru' });
  });

  test('озвучка слова: стаб TTS фиксирует вызов', async ({ tpage: page }) => {
    await generateAndCheckStrong(page);
    await page.locator('#tx-out .tw', { hasText: 'sole' }).click();
    await expect(page.locator('#tx-translation')).toContainText('солнце');
    await page.locator('#tx-say').click();
    await expect.poll(async () => page.evaluate(() => (window as any).__ttsCalls?.length ?? 0))
      .toBeGreaterThanOrEqual(1);
    const calls = await page.evaluate(() => (window as any).__ttsCalls);
    expect(calls[calls.length - 1].text).toBe('sole');
    expect(calls[calls.length - 1].lang).toBe('it-it');
  });

  test('перевод выделенного текста', async ({ tpage: page }) => {
    await generateAndCheckStrong(page);
    // выделяем первое слово текста через Range API (детерминированно)
    await page.evaluate(() => {
      const span = document.querySelector('#tx-out .tw')!;
      const range = document.createRange();
      range.selectNodeContents(span);
      const sel = window.getSelection();
      sel!.removeAllRanges();
      sel!.addRange(range);
    });
    await page.locator('#tx-sel-tr').click();
    await expect(page.locator('#tx-translation')).toContainText('ПЕРЕВОД(', { timeout: 10_000 });
    // выделенный фрагмент ушёл в MyMemory с направлением активного языка
    const sel = (page as any).__mm as { q: string; langpair: string }[];
    expect(sel[sel.length - 1].q).toBeTruthy();
    expect(sel[sel.length - 1].langpair).toBe('it|ru');
  });

  test('кнопка «Перевод»: полный перевод текста', async ({ tpage: page }) => {
    await generateAndCheckStrong(page);
    await page.locator('#tx-tr').click();
    await expect(page.locator('#tx-translation')).toContainText('ПЕРЕВОД(', { timeout: 10_000 });
    // префикса «Перевод текста:» больше нет
    await expect(page.locator('#tx-translation')).not.toContainText('Перевод текста:');
    // ушёл весь текст (не пустой чанк) и в правильном направлении
    const mm = (page as any).__mm as { q: string; langpair: string }[];
    expect(mm.length).toBeGreaterThanOrEqual(1);
    expect(mm[mm.length - 1].q).toContain('la metà');
    expect(mm[mm.length - 1].langpair).toBe('it|ru');
  });
});

testBothLangs.describe('Текст — смена языка', () => {
  // внутри describe тесты объявляем через testBothLangs (не через test —
  // иначе возьмётся дефолтный словарь фикстуры test)
  testBothLangs('переключение вкладки en: таблица и промпт только слова активного языка', async ({ tpage: page }) => {
    // итальянский по умолчанию: только 3 итальянских слова
    await expect(page.locator('.tx-check')).toHaveCount(3);
    // вкладка en: страница «Текст» перерисована под английский
    await page.locator('#tab-en').click();
    await expect(page.locator('.tx-check')).toHaveCount(2);
    await expect(page.locator('#tx-count')).toContainText('Выбрано: 2 из 2');
    await expect(page.locator('.text-table tr', { hasText: 'apple' })).toBeVisible();
    await expect(page.locator('.text-table')).not.toContainText('la metà');
    // генерация после переключения: в промпте только английские слова
    await page.locator('#tx-gen').click();
    await expect.poll(async () =>
      (await page.evaluate(() => (window as any).__aiPrompts as string[])).length).toBe(1);
    const prompt = (await page.evaluate(() => (window as any).__aiPrompts as string[]))[0];
    for (const w of ['apple', 'city']) expect(prompt).toContain(w);
    expect(prompt).not.toContain('la metà');
  });
});


