// Санитарная проверка корневой фикстуры (tests/fixtures/coverage.ts):
// collectErrors ОБЯЗАН валить тест, если на странице случилась необработанная
// ошибка. Уже было, что «зелёный» прогон скрывал сломанное приложение,
// потому что pageerror никто не слушал — этот тест не даст гварду сломаться молча.
import { test } from './fixtures/coverage';

test('collectErrors: pageerror валят тест (ожидаемое падение)', async ({ page }) => {
  test.fail(); // тест ДОЛЖЕН упасть на teardown фикстуры — это и есть проверка
  await page.goto('about:blank');
  // необработанная ошибка в таймере → событие pageerror;
  // resolve через 50мс — к этому моменту ошибка уже доставлена в фикстуру
  // (UI-автоожидания тут неприменимы: проверяем событие, а не DOM)
  await page.evaluate(() => new Promise<void>(resolve => {
    setTimeout(() => {
      setTimeout(() => resolve(), 50);
    }, 0);
    setTimeout(() => { throw new Error('санитарная ошибка: collectErrors должен поймать'); }, 0);
  }));
});
