/**
 * Функциональный тест таймера Pomodoro (src/index.html) на jsdom.
 *
 * Запуск:
 *   npm install        # один раз (ставит jsdom)
 *   npm test
 *
 * Покрытие: начальный рендер, отсчёт по метке времени, завершение
 * интервала и переходы режимов, засчитывание статистики, пропуск,
 * настройки, авто-старт, круг до длинного перерыва, сохранение
 * статистики в localStorage.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Управляемые «фиктивные» часы + заглушки браузерного API. */
function createWindow(hook) {
  let fakeNow = new Date('2026-12-17T10:00:00').getTime();
  const notifications = [];

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'https://localhost/',
    pretendToBeVisual: true,
    beforeParse(window) {
      const RealDate = window.Date;
      function FakeDate(...args) {
        if (!(this instanceof FakeDate)) return new RealDate(...args).toString();
        return args.length ? new RealDate(...args) : new RealDate(fakeNow);
      }
      FakeDate.now = () => fakeNow;
      FakeDate.parse = RealDate.parse;
      FakeDate.UTC = RealDate.UTC;
      FakeDate.prototype = RealDate.prototype;
      window.Date = FakeDate;

      window.confirm = () => true;

      function NotificationStub(title, options) {
        notifications.push({ title, body: options && options.body });
      }
      NotificationStub.permission = 'granted';
      NotificationStub.requestPermission = () => Promise.resolve('granted');
      Object.defineProperty(window, 'Notification', {
        value: NotificationStub,
        configurable: true,
        writable: true,
      });

      if (hook) hook(window, { advance: (ms) => { fakeNow += ms; } });
    },
  });

  return {
    dom,
    window: dom.window,
    notifications,
    advance: (ms) => { fakeNow += ms; },
  };
}

async function main() {
  const { window, notifications, advance } = createWindow();
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);

  /* --- 1. Начальный рендер --- */
  assert.strictEqual($('timeDisplay').textContent, '25:00');
  assert.strictEqual($('phaseLabel').textContent, 'Работа');
  assert.strictEqual(doc.body.dataset.mode, 'work');
  assert.strictEqual($('startPauseBtn').textContent, 'Старт');
  assert.strictEqual($('cycleLabel').textContent, 'Круг 1 из 4');
  assert.strictEqual($('statToday').textContent, '0');
  assert.strictEqual($('statTotal').textContent, '0');
  console.log('✓ начальный рендер (25:00, режим «Работа»)');

  /* --- 2. Старт и отсчёт по метке времени --- */
  $('startPauseBtn').click();
  assert.strictEqual($('startPauseBtn').textContent, 'Пауза');
  await sleep(400);
  assert.strictEqual($('timeDisplay').textContent, '25:00', 'до перехода времени отсчёт не меняется');

  advance(60 * 1000); // прошла 1 минута
  await sleep(400);
  assert.strictEqual($('timeDisplay').textContent, '24:00');
  assert.ok(doc.title.indexOf('24:00') === 0, 'заголовок вкладки показывает остаток');
  console.log('✓ отсчёт: 24:00 в заголовке и на табло');

  /* --- 3. Завершение рабочего интервала --- */
  advance(24 * 60 * 1000); // всего прошло 25 минут
  await sleep(400);
  assert.strictEqual(doc.body.dataset.mode, 'short', 'после работы — короткий перерыв');
  assert.strictEqual($('timeDisplay').textContent, '05:00');
  assert.strictEqual($('startPauseBtn').textContent, 'Старт', 'без авто-старта интервал стоит');
  assert.strictEqual($('statToday').textContent, '1', 'сессия засчитана');
  assert.strictEqual($('statTotal').textContent, '1');
  assert.strictEqual(notifications.length, 1, 'ушло уведомление');
  assert.ok(notifications[0].body.indexOf('короткий перерыв') !== -1);
  assert.strictEqual($('cycleLabel').textContent, 'Далее: круг 2 из 4');
  console.log('✓ завершение работы: перерыв, +1 сессия, уведомление');

  /* --- 4. График за 7 дней --- */
  const cols = $('weekChart').querySelectorAll('.bar-col');
  assert.strictEqual(cols.length, 7);
  assert.ok(cols[6].classList.contains('today'), 'последний столбец — сегодня');
  assert.strictEqual(cols[6].querySelector('.bar-value').textContent, '1');
  console.log('✓ статистика: график за 7 дней, сегодня = 1');

  /* --- 5. Пропуск интервала не засчитывает сессию --- */
  $('startPauseBtn').click();
  await sleep(100);
  $('skipBtn').click();
  assert.strictEqual(doc.body.dataset.mode, 'work');
  assert.strictEqual($('timeDisplay').textContent, '25:00');
  assert.strictEqual($('statToday').textContent, '1', 'пропуск не увеличивает счётчик');
  console.log('✓ пропуск: переход без засчитывания статистики');

  /* --- 6. Настройки --- */
  $('setWork').value = '10';
  $('setWork').dispatchEvent(new window.Event('change'));
  assert.strictEqual($('timeDisplay').textContent, '10:00', 'новая длительность применена');
  const saved = JSON.parse(window.localStorage.getItem('pomodoro.settings.v1'));
  assert.strictEqual(saved.work, 10, 'настройка сохранена в localStorage');
  console.log('✓ настройки: длительность работы изменена и сохранена');

  /* --- 7. Ручное переключение режима --- */
  doc.querySelector('[data-mode-btn="long"]').click();
  assert.strictEqual(doc.body.dataset.mode, 'long');
  assert.strictEqual($('timeDisplay').textContent, '15:00');
  console.log('✓ вкладки режимов переключают интервал');

  /* --- 8. Разрешение на фоновые уведомления --- */
  $('setNotify').checked = true;
  $('setNotify').dispatchEvent(new window.Event('change'));
  await sleep(50);
  assert.ok($('notifyStatus').textContent.indexOf('разрешены') !== -1);
  console.log('✓ уведомления: запрошен и принят permission');

  /* --- 9. Авто-старт следующего интервала --- */
  doc.querySelector('[data-mode-btn="work"]').click(); // работа теперь 10 мин
  $('setAutoStart').checked = true;
  $('setAutoStart').dispatchEvent(new window.Event('change'));
  $('startPauseBtn').click();
  advance(10 * 60 * 1000);
  await sleep(400);
  assert.strictEqual(doc.body.dataset.mode, 'short');
  assert.strictEqual($('startPauseBtn').textContent, 'Пауза', 'перерыв запустился сам');
  assert.strictEqual($('statToday').textContent, '2');
  assert.strictEqual(notifications.length, 2);
  console.log('✓ авто-старт: перерыв начался автоматически, сессия №2');

  /* --- 10. Круг: 4-я сессия → длинный перерыв, счётчик круга сбрасывается --- */
  $('skipBtn').click();                    // пропускаем перерыв → работа
  $('startPauseBtn').click();
  advance(10 * 60 * 1000);                 // 3-я сессия
  await sleep(400);
  assert.strictEqual(doc.body.dataset.mode, 'short');
  assert.strictEqual($('statToday').textContent, '3');

  $('skipBtn').click();                    // → работа
  $('startPauseBtn').click();
  advance(10 * 60 * 1000);                 // 4-я сессия
  await sleep(400);
  assert.strictEqual(doc.body.dataset.mode, 'long', 'после 4 сессий — длинный перерыв');
  assert.strictEqual($('timeDisplay').textContent, '15:00');
  assert.strictEqual($('cycleLabel').textContent, 'Далее: круг 1 из 4', 'круг сброшен');
  assert.strictEqual($('statToday').textContent, '4');
  assert.strictEqual(notifications.length, 4);
  console.log('✓ цикл: 4 pomodoro → длинный перерыв, круг сброшен');

  /* --- 11. Сохранение статистики между сессиями браузера --- */
  const statsRaw = window.localStorage.getItem('pomodoro.stats.v1');
  assert.strictEqual(JSON.parse(statsRaw).days['2026-12-17'], 4, 'статистика записана в localStorage');

  const second = createWindow((w) => {
    w.localStorage.setItem('pomodoro.stats.v1', statsRaw);
    w.localStorage.setItem('pomodoro.settings.v1', window.localStorage.getItem('pomodoro.settings.v1'));
  });
  assert.strictEqual(second.window.document.getElementById('statToday').textContent, '4',
    'после перезагрузки статистика восстановлена');
  assert.strictEqual(second.window.document.getElementById('timeDisplay').textContent, '10:00',
    'после перезагрузки настройки восстановлены (работа = 10 мин, не 25)');
  console.log('✓ персистентность: настройки и статистика переживают перезагрузку');

  console.log('\nВсе тесты пройдены ✔');
  window.close();               // останавливаем таймеры jsdom
  second.window.close();
}

main().catch((err) => {
  console.error('\n✗ ТЕСТ ПРОВАЛЕН:', err.message);
  process.exit(1);
});
