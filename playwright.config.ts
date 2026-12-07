import { readdirSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

// Покрытие собирается только в coverage-прогоне (npm run coverage):
// фикстура tests/fixtures/coverage.ts снимает V8-покрытие через page.coverage
// и передаёт его в monocart-reporter (addCoverageReport); ворота — в onEnd ниже.
const coverage = process.env.COVERAGE === '1';
const THRESHOLDS = { lines: 80, branches: 80, functions: 80, statements: 80 };

// Заполняется coverage.onEnd в главном процессе, проверяется в onEnd репортера.
let coverageResults: any;

function coverageGate(reportData: any): void {
  const fail = (msg: string): void => {
    // Playwright не печатает текст исключения из onEnd репортера — дублируем в stderr
    console.error(`\n[coverage-gate] ${msg}`);
    throw new Error(msg);
  };
  const generated = reportData?.artifacts?.some((a: any) => a.global && a.type === 'coverage');
  if (!coverageResults || !generated) {
    return fail('Покрытие не собрано: фикстура не вызвала addCoverageReport или фильтр отбросил всё');
  }
  const onDisk = readdirSync('js').filter(f => f.endsWith('.js')).map(f => `js/${f}`).sort();
  const inReport = coverageResults.files.map((f: any) => f.sourcePath).sort();
  if (JSON.stringify(onDisk) !== JSON.stringify(inReport)) {
    return fail(`Знаменатель не сходится.\n  на диске: ${onDisk.join(', ')}\n  в отчёте: ${inReport.join(', ')}`);
  }
  const bad = Object.entries(THRESHOLDS).map(([metric, min]) => {
    const s = coverageResults.summary[metric];
    return !s || !(s.total > 0) || typeof s.pct !== 'number' || s.pct < min
      ? `${metric}: ${s?.pct}%, нужно ≥ ${min}%` : '';
  }).filter(Boolean);
  if (bad.length) fail(`Порог покрытия не выдержан.\n  ${bad.join('\n  ')}`);
}

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  // 2 воркера: на 4+ флейтят таймауты под нагрузкой (слабый параллелизм CPU)
  workers: 2,
  timeout: 40_000,
  retries: process.env.CI ? 1 : 0,
  // флейк в CI (прошедший после ретрая) должен валить прогон, а не «зеленеть»
  failOnFlakyTests: true,
  reporter: coverage
    ? [[
        'monocart-reporter',
        {
          name: 'WordsMemory — покрытие',
          coverage: {
            reports: ['v8', 'console-summary', 'v8-json'],
            // только скрипты приложения; URL нормализуем к пути на диске —
            // иначе файл попадает в отчёт дважды (разные URL), и процент падает вдвое
            entryFilter: (entry: { url: string }) => entry.url.includes('/js/'),
            sourcePath: (sourcePath: string, entry: { url: string }) =>
              /^https?:/.test(entry.url) ? new URL(entry.url).pathname.replace(/^\//, '') : sourcePath,
            all: { dir: ['js'], filter: (p: string) => p.endsWith('.js') },
            onEnd: (results: any) => { coverageResults = results; },
          },
          onEnd: async (reportData: any) => { coverageGate(reportData); },
        },
      ]]
    : [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  expect: { timeout: 10_000 }, // машине бывает тесно при 2 воркерах — 5s флакует
  use: {
    baseURL: 'http://127.0.0.1:8080',
    // полный Chromium в режиме new-headless: не требует chrome-headless-shell
    channel: 'chromium',
    trace: 'on-first-retry',
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    // node-сервер: python http.server под 4 воркерами обрывал часть запросов
    command: 'node tests/static-server.mjs 8080',
    url: 'http://127.0.0.1:8080/index.html',
    reuseExistingServer: !process.env.CI,
    timeout: 15_000,
  },
});
