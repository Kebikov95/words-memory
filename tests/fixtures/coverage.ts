// Корневая фикстура всех тестов WordsMemory. Две задачи:
// 1) сбор покрытия: в coverage-прогоне (COVERAGE=1) через page.coverage (CDP
//    Profiler под капотом) и addCoverageReport из monocart-reporter — ворота
//    покрытия проверяются в onEnd репортера в playwright.config.ts;
// 2) любые необработанные ошибки страницы и console.error валят тест:
//    раньше приложение могло быть сломано при зелёных тестах (pageerror не слушался).
import { test as base, expect } from '@playwright/test';

export type BaseFixtures = { collectErrors: void; coverage: void };

export const test = base.extend<BaseFixtures>({
  collectErrors: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', e => problems.push(`pageerror: ${String(e).slice(0, 300)}`));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const t = m.text();
      // запросы, оборванные моками (шрифты, внешние API) — ожидаемый шум фикстур, не приложения
      if (t.includes('net::ERR_FAILED') || t.includes('net::ERR_BLOCKED_BY_CLIENT')) return;
      problems.push(`console.error: ${t.slice(0, 300)}`);
    });
    await use();
    if (problems.length) {
      throw new Error(`Ошибки страницы за тест:\n  ${[...new Set(problems)].join('\n  ')}`);
    }
  }, { auto: true }],

  coverage: [async ({ page, browserName }, use, testInfo) => {
    if (process.env.COVERAGE !== '1' || browserName !== 'chromium') { await use(); return; }
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    try {
      await use();
    } finally {
      // собираем и после упавшего теста; ошибку сбора не подменяем ошибкой теста
      const js = await page.coverage.stopJSCoverage().catch(() => []);
      const { addCoverageReport } = await import('monocart-reporter');
      await addCoverageReport(js, testInfo);
    }
  }, { auto: true }],
});

export { expect };
