// Словарь: добавление/редактирование/удаление, поиск, теги, вкладки, озвучка, картинки, экспорт/импорт, тема.
import fs from 'node:fs';
import { test, expect } from './fixtures/app';
import { addWordViaModal, resolveConfirm, switchLang, openProfileMenu } from './helpers/actions';

test.describe('Словарь — добавление и карточка', () => {
  test('ручное добавление: слово, транскрипция, пример с флажком языка', async ({ appPage: page }) => {
    await addWordViaModal(page, {
      word: 'mela',
      transcription: 'ˈmɛːla',
      translation: 'яблоко',
      example: { text: 'La mela è dolce.', translation: 'Яблоко сладкое.' },
    });
    const card = page.locator('.word-card', { hasText: 'mela' });
    await expect(card).toBeVisible();
    await expect(card.locator('.w')).toHaveText('mela');
    await expect(card.locator('.t')).toHaveText('яблоко');
    await expect(card.locator('.ipa')).toHaveText('/ˈmɛːla/');
    await expect(card.locator('.word-example')).toContainText('La mela è dolce.');
    await expect(card.locator('.word-example')).toContainText('Яблоко сладкое.');
    // флажок языка на карточке убран, динамик — после текста примера
    await expect(card.locator('.ex-flag')).toHaveCount(0);
    await expect(card.locator('.word-example .icon-btn')).toBeVisible();
  });

  test('авто-картинка: мок Википедии возвращает миниатюру → <img> в карточке', async ({ appPage: page }) => {
    await addWordViaModal(page, { word: 'torre', translation: 'башня' });
    const img = page.locator('.word-card .word-img img');
    await expect(img).toBeVisible();
    // миниатюра — SVG data-URL со словом внутри (мок отдаёт без сетевого запроса)
    await expect(img).toHaveAttribute('src', /data:image\/svg\+xml.*torre/);
  });

  test('картинка: статьи нет (404) → фолбэк-эмодзи', async ({ appPage: page }) => {
    await addWordViaModal(page, { word: '__нет статьи__', translation: 'ничего' });
    await expect(page.locator('.word-card .word-img img')).toHaveCount(0);
    await expect(page.locator('.word-card .word-img')).toContainText('📘');
  });

  test('🔊 у слова озвучивает только слово (один вызов, текст = слово)', async ({ appPage: page }) => {
    await addWordViaModal(page, {
      word: 'mela',
      translation: 'яблоко',
      example: { text: 'La mela è dolce.', translation: 'Яблоко сладкое.' },
    });
    await page.locator('.word-card [aria-label="Озвучить слово"]').click();
    await expect.poll(async () => page.evaluate(() => (window as any).__ttsCalls?.length ?? 0))
      .toBeGreaterThanOrEqual(1);
    const calls = await page.evaluate(() => (window as any).__ttsCalls);
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toBe('mela');
    expect(calls[0].lang).toBe('it-it');
  });
});

test.describe('Словарь — редактирование и удаление', () => {
  test('редактирование: правки сохраняются, флажки примеров остаются на местах', async ({ appPage: page }) => {
    await addWordViaModal(page, {
      word: 'mela',
      translation: 'яблоко',
      example: { text: 'La mela è dolce.', translation: 'Яблоко сладкое.' },
    });
    await page.locator('.word-card [aria-label="Редактировать"]').click();

    const rows = page.locator('#w-examples .example-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0).locator('.ex-flag')).toHaveText('🇮🇹');

    await page.getByRole('button', { name: '+ Добавить пример' }).click();
    await rows.nth(1).locator('.ex-text').fill('Mangio una mela.');
    await rows.nth(1).locator('.ex-tr').fill('Я ем яблоко.');
    await page.locator('#modal-word').getByLabel('Перевод (русский)').fill('яблоко (фрукт)');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.locator('#modal-word')).not.toBeVisible();

    await page.locator('.word-card [aria-label="Редактировать"]').click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.ex-text')).toHaveValue('La mela è dolce.');
    await expect(rows.nth(1).locator('.ex-text')).toHaveValue('Mangio una mela.');
    await expect(rows.nth(0).locator('.ex-flag')).toHaveText('🇮🇹');
    await expect(rows.nth(1).locator('.ex-flag')).toHaveText('🇮🇹');
    await page.locator('#modal-word .modal-head [data-close]').click();
    await expect(page.locator('.word-card .t')).toHaveText('яблоко (фрукт)');
  });

  test('язык примера сохраняется: у слова на EN-вкладке флажок 🇬🇧', async ({ appPage: page }) => {
    await switchLang(page, 'en');
    await addWordViaModal(page, {
      word: 'apple',
      translation: 'яблоко',
      example: { text: 'The apple is red.', translation: 'Яблоко красное.' },
    });
    await page.locator('.word-card [aria-label="Редактировать"]').click();
    await expect(page.locator('#w-examples .example-row .ex-flag')).toHaveText('🇬🇧');
    await page.locator('#modal-word .modal-head [data-close]').click();
  });

  test('удаление: отмена сохраняет слово, подтверждение удаляет', async ({ appPage: page }) => {
    await addWordViaModal(page, { word: 'mela', translation: 'яблоко' });

    await page.locator('.word-card [aria-label="Удалить"]').click();
    await expect(page.locator('#confirm-text')).toContainText('Удалить слово «mela»?');
    await resolveConfirm(page, false);
    await expect(page.locator('.word-card')).toHaveCount(1);

    await page.locator('.word-card [aria-label="Удалить"]').click();
    await resolveConfirm(page, true);
    await expect(page.locator('.word-card')).toHaveCount(0);
    await expect(page.locator('#empty-state')).toBeVisible();
  });
});

test.describe('Словарь — массовое добавление (таблица «+»)', () => {
  const cell = (pg: any, r: number, c: number) =>
    pg.locator(`#bulk-grid-body tr:nth-child(${r}) input[data-col="${c}"]`);

  test('заполнение ячеек вручную: слово, перевод, пример', async ({ appPage: page }) => {
    await page.locator('#btn-add-word').click(); // большая «+» открывает таблицу 4×20
    await expect(page.locator('#bulk-grid-body tr')).toHaveCount(20);
    await cell(page, 1, 0).fill('gatto');
    await cell(page, 1, 1).fill('кошка');
    await cell(page, 1, 2).fill('Il gatto dorme.');
    await cell(page, 1, 3).fill('Кошка спит.');
    await cell(page, 2, 0).fill('cane');
    await cell(page, 2, 1).fill('пёс');
    await page.locator('#modal-bulk').getByRole('button', { name: 'Добавить', exact: true }).click();

    await expect(page.locator('#toast')).toContainText('Добавлено слов: 2');
    await expect(page.locator('.word-card', { hasText: 'gatto' })).toContainText('Il gatto dorme.');
    await expect(page.locator('.word-card', { hasText: 'cane' })).toContainText('пёс');
  });

  test('вставка таблицы из Заметок (Ctrl+V): табы по колонкам, заголовок пропускается', async ({ appPage: page }) => {
    await page.locator('#btn-add-word').click();
    // имитируем Ctrl+V в первую ячейку: многострочный TSV в буфере
    await page.locator('#bulk-grid').evaluate((grid: HTMLElement, tsv: string) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', tsv);
      grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, [
      'Слово / Фраза\tПеревод\tПример\tПеревод примера',
      'Avere la tosse\tиметь кашель\tHo la tosse da tre giorni.\tУ меня кашель три дня.',
      'Chiamare\tзвонить\tTi chiamo domani.\tЯ позвоню тебе завтра.',
      'La tisana\tтравяной чай',
    ].join('\n'));

    // сетка получила значения по колонкам
    await expect(cell(page, 1, 0)).toHaveValue('Avere la tosse');
    await expect(cell(page, 1, 1)).toHaveValue('иметь кашель');
    await expect(cell(page, 2, 2)).toHaveValue('Ti chiamo domani.');
    // заголовок не попал в первую строку (saveBulk пропустит его и так)
    await page.locator('#modal-bulk').getByRole('button', { name: 'Добавить', exact: true }).click();

    await expect(page.locator('#toast')).toContainText('Добавлено слов: 3');
    await expect(page.locator('.word-card', { hasText: 'avere la tosse' })).toContainText('Ho la tosse da tre giorni.');
    await expect(page.locator('.word-card', { hasText: 'la tisana' })).toContainText('травяной чай');
    await expect(page.locator('.word-card', { hasText: 'Перевод' })).toHaveCount(0);
  });

  test('вставка длинной таблицы дорастает сетку за 20 строк', async ({ appPage: page }) => {
    await page.locator('#btn-add-word').click();
    const rows = Array.from({ length: 25 }, (_, i) => `parola${i + 1}\tслово${i + 1}`);
    await page.locator('#bulk-grid').evaluate((grid: HTMLElement, tsv: string) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', tsv);
      grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    }, rows.join('\n'));
    await expect(page.locator('#bulk-grid-body tr')).toHaveCount(25);
    await expect(page.locator('#bulk-grid-body tr').nth(24).locator('input[data-col="0"]'))
      .toHaveValue('parola25');
    await page.locator('#modal-bulk').getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(page.locator('#toast')).toContainText('Добавлено слов: 25');
  });

  test('Enter переходит на строку вниз в той же колонке', async ({ appPage: page }) => {
    await page.locator('#btn-add-word').click();
    await cell(page, 1, 0).fill('sole');
    await cell(page, 1, 0).press('Enter');
    await expect(cell(page, 2, 0)).toBeFocused();
  });
});

test.describe('Словарь — поиск и фильтры', () => {
  test.use({
    appOptions: {
      words: [
        { id: 'w1', word: 'mela', translation: 'яблоко',
          examples: [{ text: 'La mela è dolce.', translation: 'Яблоко сладкое.' }] },
        { id: 'w2', word: 'casa', translation: 'дом' },
        { id: 'w3', word: 'sole', translation: 'солнце', tags: ['природа'] },
      ],
    },
  });

  test('поиск по слову', async ({ appPage: page }) => {
    await page.getByPlaceholder('Поиск по слову или переводу…').fill('mela');
    await expect(page.locator('.word-card')).toHaveCount(1);
    await expect(page.locator('.word-card .w')).toHaveText('mela');
  });

  test('поиск по переводу', async ({ appPage: page }) => {
    await page.getByPlaceholder('Поиск по слову или переводу…').fill('дом');
    await expect(page.locator('.word-card')).toHaveCount(1);
    await expect(page.locator('.word-card .w')).toHaveText('casa');
  });

  test('поиск по тексту примера', async ({ appPage: page }) => {
    await page.getByPlaceholder('Поиск по слову или переводу…').fill('dolce');
    await expect(page.locator('.word-card')).toHaveCount(1);
    await expect(page.locator('.word-card .w')).toHaveText('mela');
  });

  test('фильтр по тегу через селект', async ({ appPage: page }) => {
    await page.locator('#sel-tag').selectOption('природа');
    await expect(page.locator('.word-card')).toHaveCount(1);
    await expect(page.locator('.word-card .w')).toHaveText('sole');
  });

  test('клик по тегу-чипу на карточке включает фильтр', async ({ appPage: page }) => {
    await page.locator('.word-card [data-tagchip="природа"]').click();
    await expect(page.locator('#sel-tag')).toHaveValue('природа');
    await expect(page.locator('.word-card')).toHaveCount(1);
    await expect(page.locator('.word-card .w')).toHaveText('sole');
  });
});

test.describe('Словарь — вкладки языков', () => {
  test.use({
    appOptions: {
      words: [{ id: 'w1', word: 'mela', translation: 'яблоко' }],
    },
  });

  test('слова и примеры фильтруются по языку вкладки', async ({ appPage: page }) => {
    // IT-вкладка: слово видно
    await expect(page.locator('.word-card .w')).toHaveText('mela');

    // EN-вкладка: пусто
    await switchLang(page, 'en');
    await expect(page.locator('#empty-state')).toBeVisible();
    await addWordViaModal(page, { word: 'apple', translation: 'яблоко' });
    await expect(page.locator('.word-card .w')).toHaveText('apple');

    // возврат на IT: по-прежнему только итальянское слово
    await switchLang(page, 'it');
    await expect(page.locator('.word-card .w')).toHaveText('mela');
  });
});

test.describe('Словарь — экспорт и импорт', () => {
  test.use({
    appOptions: {
      words: [
        { id: 'w1', word: 'mela', translation: 'яблоко' },
        { id: 'w2', word: 'casa', translation: 'дом' },
      ],
    },
  });

  test('экспорт JSON: структура { app, version, user, words }', async ({ appPage: page, profileName }) => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#btn-export').click(),
    ]);
    const path = await download.path();
    const payload = JSON.parse(fs.readFileSync(path!, 'utf8'));
    expect(payload.app).toBe('wordsMemory');
    expect(payload.version).toBe(1);
    expect(payload.user).toBe(profileName);
    expect(payload.words).toHaveLength(2);
    expect(payload.words[0].word).toBe('mela');
  });

  test('импорт: добавление и дедупликация повторных слов', async ({ appPage: page }) => {
    const payload = {
      app: 'wordsMemory',
      version: 1,
      words: [
        { lang: 'it', word: 'pane', translation: 'хлеб' },
        { lang: 'it', word: 'vino', translation: 'вино' },
      ],
    };
    const file = {
      name: 'import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
    };

    await page.locator('#file-import').setInputFiles(file);
    await expect(page.locator('#toast')).toContainText('добавлено 2');
    // 2 сида + 2 импортированных
    await expect(page.locator('.word-card')).toHaveCount(4);

    // повторный импорт — всё дедуплицируется
    await page.locator('#file-import').setInputFiles(file);
    await expect(page.locator('#toast')).toContainText('пропущено 2');
    await expect(page.locator('.word-card')).toHaveCount(4);
  });

  test('враждебный импорт: инъекции в image чистятся, чужой скрипт не выполняется', async ({ appPage: page }) => {
    const payload = {
      app: 'wordsMemory',
      version: 1,
      words: [
        // чужой домен в url (не wikimedia) → image отбрасывается целиком
        { lang: 'it', word: 'gatto', translation: 'кот',
          image: { type: 'url', value: 'https://evil.example/x" onerror="window.__pwned=1' } },
        // эмодзи длиннее лимита и с HTML внутри → image отбрасывается
        { lang: 'it', word: 'cane', translation: 'собака',
          image: { type: 'emoji', value: '🐶🐶🐶🐶🐶🐶🐶🐶<img src=x onerror=window.__pwned=2>' } },
        // без перевода → слово пропускается целиком
        { lang: 'it', word: '<script>window.__pwned=3</script>', translation: '' },
      ],
    };
    const file = {
      name: 'import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(payload), 'utf8'),
    };

    await page.locator('#file-import').setInputFiles(file);
    await expect(page.locator('#toast')).toContainText('Импорт: добавлено 2, пропущено 1');
    // 2 сида + 2 импортированных — слово без перевода не попало в словарь
    await expect(page.locator('.word-card')).toHaveCount(4);
    await expect(page.locator('.word-card', { hasText: 'gatto' })).toBeVisible();
    // ни одна инъекция не выполнилась и ни один <img> с чужим URL не попал в DOM
    expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
    await expect(page.locator('.word-card img')).toHaveCount(0);
  });
});

test.describe('Словарь — тема', () => {
  test('переключение светлой/тёмной и персист после перезагрузки', async ({ appPage: page }) => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? '');
    const before = await theme();

    await openProfileMenu(page);
    await page.locator('#menu-theme').click();
    const after = await theme();
    expect(after).not.toBe(before);
    expect(['light', 'dark']).toContain(after);

    await page.reload();
    expect(await theme()).toBe(after);
  });
});
