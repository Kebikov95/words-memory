# AGENTS.md — css/

Все стили приложения в одном файле `style.css` (~1850 строк). Дизайн-система:
минимализм, система отступов 8px, один акцентный цвет, мягкие тени,
микроанимации 160ms. Файл подключается в `index.html` одним `<link>`.

## style.css

### Переменные и темы (начало файла)

- `:root` — палитра и токены: цвета (`--bg`, `--surface`, `--text`,
  `--accent`, `--ok`, `--err` и их `*-soft` варианты), контрастные токены
  текста на акценте/ошибках (`--on-accent`, `--on-err`) и текста статусов
  (`--ok-text`, `--err-text`, `--err-deep`), `--border`,
  тени (`--shadow`, `--shadow-lg`), радиусы (`--radius`, `--radius-sm`),
  анимации (`--dur: 160ms`, `--ease`).
- `[data-theme="dark"]` и авто-тёмная (`@media (prefers-color-scheme: dark)`,
  класс `:root:not([data-theme="light"])`) — обе объявляют
  `color-scheme: dark` и перекрашивают контрастные токены (`--on-accent`,
  `--on-err` — тёмный текст на светлых кнопках акцента/ошибок).
- Не хардкодить `#fff`/`#047857`/`#B91C1C` для текста — только токены
  (аудит 12.2026 заменил 10 заливок `#fff` и статусы ok/err на токены).

### Секции (в порядке следования, искать по комментариям `/* ---------- ... ---------- */`)

| Секция | Что описывает |
|---|---|
| база | reset, `body`, скроллбары, общая типографика |
| кнопки | `.btn` (+ `-primary`, `-accent`, `-ghost`, `-danger`, `-sm`), `.icon-btn`, `.user-chip` |
| поля ввода | `input`, `select`, `textarea`, `.search-wrap`, `.field`, `.field-row`, `.hint` |
| экраны | `.view`, `.hidden`, переключение экранов приложения |
| вход | экран профиля: `.auth-view`, `.auth-card`, `.auth-users`, `.auth-form`, `.auth-user-btn` |
| шапка | `.header`, `.header-inner`, `.brand`, вкладки языков `.tabs`/`.tab`, навигация страниц `.pages-nav`/`.page-tab`, `.header-actions` |
| основная область | `.main`, `.toolbar` тулбара словаря |
| карточки слов | `.words-grid`, `.word-card`, `.word-img`, `.word-body`, `.word-title`, `.word-speakers`, `.word-examples`, `.tag`, `.word-actions`, анимация появления |
| пустое состояние | `.empty-state` («Здесь пока пусто») |
| модалки | `dialog.modal`, `.modal-body`, `.modal-head`, `.modal-actions`, `.confirm-text` |
| тренировка | игровой экран: `.game-view`, `.game-top`, `.progress-bar`, `.game-area`, `.game-card`, `.game-word`, `.game-input`, тайлы букв `.letters-*`, фидбек `.game-feedback` |
| результаты | `.results-view`, `.results-card`, `.res-mistakes`, `.mistake-row` |
| режимы тренировки | `.mode-list`, `.mode-item` (радио-выбор режима тренировки) |
| статистика | `.stat-line` в модалке статистики |
| toast | `.toast` (+ `.err`) — всплывающие уведомления (`role="status"`) |
| страницы | переключение «Словарь»/«Группы»/«Повторение»/«Текст» (`#page-words` / `#page-groups` / `#page-srs` / `#page-text`) |
| каталог групп | `.groups-head`, `.lang-chips`, `.chip-btn`, `.groups-grid`, `.group-card` |
| просмотр набора | шапка и тулбар набора, список строк `.g-row`/`.g-check`/`.g-texts`, пометка «в словаре» |
| прочее | утилиты и мелочи, не вошедшие выше |
| редактор картинок | страница `#page-images`: блоки файлов, строки слов, превью картинок |
| доступность и цели нажатия | стили аудита 12.2026: `:focus-visible`, 20px-чекбоксы, `.icon-btn::after` (увеличенная цель нажатия), `.tw`-кнопки текста, `.mi-word`, `@media (prefers-reduced-motion: reduce)` |

## Соглашения

- Цвета и отступы брать только из CSS-переменных `:root`, не хардкодить.
- Новые стили добавлять в существующую секцию по смыслу или заводить новую
  секцию с комментарием-разделителем в том же формате.
- При изменении файла повысить `?v=N` у `<link>` в `index.html`
  (кеш-бастинг).
