# AGENTS.md — tests/

E2E-тесты WordsMemory на Playwright. Тестируем только через UI, сеть всегда замокана.

## Запуск

```bash
npm install
npx playwright install chromium
npm test          # headless-прогон
npm run test:ui   # UI-режим
npm run test:headed
npm run coverage  # прогон + code coverage (порог 80%, отчёт coverage/index.html)
npm run report    # открыть HTML-отчёт последнего прогона
```

Сервер поднимается автоматически (`webServer` в playwright.config.ts) — это
`node tests/static-server.mjs 8080` (node вместо python: не теряет запросы
при параллельных воркерах). Тесты ходят на `http://127.0.0.1` — это
secure-context, нужен для `crypto.subtle` (хеширование PIN).

## Структура

- `fixtures/coverage.ts` — **корневая фикстура всех спеков** (её импортирует
  даже `fixtures/app.ts`): авто-фикстуры `collectErrors` (необработанные
  `pageerror` и `console.error` валят тест на teardown; оборванные моками
  запросы `net::ERR_FAILED` — ожидаемый шум) и `coverage` (в coverage-прогоне
  `COVERAGE=1` снимает V8-покрытие и передаёт в `monocart-reporter` через
  `addCoverageReport`). Санитарный тест самой фикстуры — `fixture.spec.ts`
  (pageerror обязан валить тест; там же живёт `test.fail()`-паттерн);
- `fixtures/app.ts` — базовая фикстура `appPage` (моки сети + стаб TTS + сид
  профиля/словаря + открытая страница), `testWithWords` (то же + 5 итальянских
  слов: mela, casa, sole, vino, pane с id w1…w5) и `testNoUser`/`cleanPage`
  (моки и стабы без сида — чистый старт: создание профилей, изоляция);
- `helpers/app.ts` — типы сид-слов, `uniqueName()`, `SEED_WORDS_IT`;
- `helpers/actions.ts` — действия: `addWordViaModal`, `openGroup`,
  `resolveConfirm`, `switchLang`;
- `helpers/games.ts` — решатели тренировок и синхронизация: `waitForAssembleWord`
  (анаграмма пула), `waitForSpokenWord` (рост числа озвучек), `solveMatchPairs`
  (чанки по 4–5 пар), `solveAllTasks` (драйвер «Микса»; image-режим узнаёт
  по `img`/`.mi-emoji`/`.mi-word`);
- стаб `SpeechRecognition` (в `fixtures/app.ts`, вместе с TTS): тест кладёт
  «сказанную» фразу в `window.__speakScript`, каждый `start()` распознавания
  берёт следующую; `'__error__'` имитирует ошибку доступа к микрофону;
- `*.spec.ts` — спеки по экранам: `auth`, `data`, `dictionary`, `fixture`,
  `groups`, `games`, `srs` (страница «Повторение»: выбор групп, карточка,
  свайпы, озвучка, статусы, настройки свайпа), `speak` (режим «Скажи слово»:
  распознавание, терпимое сравнение, пропуск, браузер без API).

## Соглашения (обязательны)

1. **Сеть всегда замокана.** Википедия отвечает детерминированной миниатюрой —
   SVG data-URL со словом внутри (рендерится без сетевого запроса); шрифты
   abort. Маршруты — только **regex**: Playwright-глобы вида `**/x/**` не
   матчатся на `http://127.0.0.1` (на это уже наступали). Моки внешних API
   (MyMemory, OpenRouter) записывают запросы — тесты проверяют, что реально
   ушло (`q`+`langpair`, `Authorization`, модель); OpenRouter-мок отвечает
   400 на промпт без `**слов**` — «успешный» ответ не должен маскировать
   сломанный промпт.
2. **TTS — стаб** через `addInitScript`: фиксированные голоса it-IT/en-US,
   каждый `speak()` пишет вызов в `window.__ttsCalls` и вызывает `onend`
   асинхронно. Ждать озвучку — `waitForSpokenWord(page, minCalls)`.
3. **Синхронизация с тренировкой.** Счётчик обновляется сразу после ответа,
   а следующее задание рендерится с задержкой 900–1600 мс: не читать
   `.game-word` сразу после роста счётчика — используйте `waitForAssembleWord`
   (пул-анаграмма) / `waitForSpokenWord`. Сопоставления рендерятся чанками
   по 4–5 пар (`solveMatchPairs`).
4. **Никаких `waitForTimeout`/sleep** — только автожидкости (`expect.poll`,
   локаторы). Проверка `#res-percent` — через `.isVisible()` (элемент всегда
   есть в статичном HTML скрытого экрана результатов).
5. **Селекторы**: `getByRole`/`getByLabel`/`getByPlaceholder` + скоуп к модалке
   (`#modal-word`, `#modal-confirm`…): у разных модалок есть одинаковые лейблы
   («Перевод (русский)» есть и в слове, и в «Слове в наборе»), а `data-close`
   в модалке два. Кнопки-двойники («+ Создать набор» и сабмит «Создать набор»)
   — `exact: true`.
6. **Изоляция**: свежий контекст на тест (дефолт Playwright), уникальные имена
   профилей (`uniqueName`). Сид через `addInitScript` — он выполняется на
   каждой навигации, поэтому после logout перезаливать `wm_current` нельзя
   (приложение авто-войдёт обратно).
7. **Код приложения не менять** ради теста; исключение — aria-label/data-атрибут,
   зафиксированный здесь.

## Code coverage

`npm run coverage` (= `COVERAGE=1 playwright test`) — репортер
**monocart-reporter** (пин `"monocart-reporter": "2.15.1"` — API покрытия
мигрирует между minor-версиями) снимает V8-покрытие прямо из Chromium
(без инструментирования — в проекте нет сборки). Механика:

1. фикстура `tests/fixtures/coverage.ts` в coverage-прогоне включает
   `page.coverage.startJSCoverage` и по окончании теста передаёт слепки
   в репортер через `addCoverageReport` (в monocart 2.x без этого
   покрытие молча не собирается — раньше «ворота» были мёртвые);
2. `playwright.config.ts`: `entryFilter` — только `/js/`, `sourcePath`
   нормализует URL к дисковым путям (иначе файл попадает в отчёт дважды),
   `all: {dir: ['js']}` догружает непокрытые файлы;
3. ворота в `onEnd` репортера: знаменатель = **все `js/*.js` на диске**
   (расхождение списка = падение), порог 80% по lines/branches/functions/
   statements — при недоборе прогон падает.

`failOnFlakyTests: true` — прошедший после ретрая тест всё равно валит
прогон. Отчёт: `monocart-report/coverage/index.html`. Исключений из
покрытия нет.

**Текущее состояние (05.12.2026, 96/96 тестов зелёные):** statements
80.91%, functions 83.98%, lines 76.68%, branches 66.76% — **гейт честно
красный** (не дотягивают lines/branches). Худшие файлы: `tts.js`
(52% lines — не тестируется подбор голоса), `images.js` (55%),
`groups.js` (68%), `io.js`/`editor.js` (71–72%). Порог не снижать —
добирать тестами (см. отчёт аудита).

## Матрица «сценарий → спек»

| Сценарий | Спек |
|---|---|
| Профили: создание, PIN, дубликаты, «Продолжить как…», выход | `auth.spec.ts` |
| Структура каталога (35 групп, зеркала, полнота слов), изоляция, XSS | `data.spec.ts` |
| Словарь: карточка, транскрипция, картинки, TTS, редактирование, массовое добавление, поиск, вкладки, экспорт/импорт, враждебный импорт (XSS через картинку) | `dictionary.spec.ts` |
| Группы: каталог, фильтры, строки набора, добавление, тренировка из набора, свои наборы | `groups.spec.ts` |
| Тренировки: 6 режимов, сборка, диктант (+ двойной ответ), сопоставления, микс, результаты, статистика | `games.spec.ts` |
| «Скажи слово»: произношение, артикли не обязательны, без SpeechRecognition | `speak.spec.ts` |
| «Повторение»: выбор групп, карточка, свайпы, озвучка, статусы, настройки свайпа | `srs.spec.ts` |
| «Текст»: выбор слов, генерация (Chrome AI/OpenRouter со строгими моками: проверяются Authorization, модель, `q`+`langpair`), жирные слова, перевод, смена языка, озвучка | `text.spec.ts` |
| Фикстуры: pageerror-гвард collectErrors обязан валить тест | `fixture.spec.ts` |
