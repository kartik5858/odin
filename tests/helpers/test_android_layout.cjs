// Run from the repository root with Playwright and Chromium installed:
// node tests/helpers/test_android_layout.cjs
const { chromium } = require(process.env.PWROOT || 'playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');

const sizes = [
  [320, 640], [360, 740], [393, 852], [412, 915], [480, 800],
  [640, 320], [740, 360], [915, 412],
];
const header = [
  '.hamburger-btn', '.mrpl-airgap-badge', '.mrpl-dept-badge',
  '.chat-meta-overlay', '#incognito-indicator',
];
const composer = ['#message', '#model-picker-btn', '.chat-input-bottom'];

// Use production HTML and CSS. Set UI states explicitly without a server or user data.
function serve(route) {
  const path = new URL(route.request().url()).pathname;
  if (path === '/' || path === '/login') {
    const file = path === '/' ? 'static/index.html' : 'static/login.html';
    const body = fs.readFileSync(file, 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    return route.fulfill({ contentType: 'text/html', body });
  }
  if (path === '/static/style.css' || path.startsWith('/static/fonts/')) {
    return route.fulfill({ path: '.' + path });
  }
  return route.abort();
}

async function check(page, state, ...groups) {
  const issues = await page.evaluate(groups => {
    const visible = el => el && el.offsetWidth && el.offsetHeight &&
      getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0';
    const issues = [];
    for (const group of groups) {
      const nodes = group.map(s => document.querySelector(s)).filter(visible);
      for (const [i, el] of nodes.entries()) {
        const a = el.getBoundingClientRect();
        const id = el.id || el.className;
        if (a.left < -1 || a.right > innerWidth + 1 || a.bottom > innerHeight + 1 || a.top < -1) {
          issues.push([id, 'outside viewport']);
        }
        for (const other of nodes.slice(i + 1)) {
          const b = other.getBoundingClientRect();
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
            issues.push([id, 'overlaps', other.id || other.className]);
          }
        }
      }
    }
    const containers = '.settings-panels,.workspace-launch,.settings-row,.vis-row,' +
      '.chat-input-bar,.card,.msg .body,.mrpl-topbar-left,.chat-meta-overlay';
    for (const el of document.querySelectorAll(containers)) {
      if (visible(el) && el.scrollWidth > el.clientWidth + 2) {
        issues.push([el.className, 'horizontal overflow', el.scrollWidth - el.clientWidth]);
      }
    }
    return issues;
  }, groups);
  assert.deepEqual(issues, [], page.viewportSize().width + ' ' + state + ' ' + JSON.stringify(issues));
}

async function exercise(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto('http://odin.test/');
  await page.addStyleTag({ content: '* { animation: none!important; transition: none!important }' });
  if (width === 320 || width === 412) {
    await page.addStyleTag({ content: `
      html { font-size: 135% !important }
      .mrpl-airgap-text, #mrpl-dept-label, .workspace-launch small, .settings-row label {
        font-size: 16px !important;
      }` });
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const el = s => document.querySelector(s);
    document.body.classList.add('welcome-ready', 'sidebar-collapsed');
    el('#app-loader').remove();
    el('.chat-input-bottom').style.visibility = 'visible';
    el('#message').blur();
    el('#welcome-tip').textContent = 'Use a company tag to narrow the search to documents from that company.';
    el('#model-picker-label').textContent = 'very-long-model-name-with-many-parameters';
    el('#mrpl-dept-label').textContent = 'RELIABILITY AND INSPECTION';
    el('#current-meta').textContent = 'Very long chat title '.repeat(4);
    el('#current-meta-count').textContent = '(148)';
    el('#chat-context-pill').hidden = false;
  });
  await check(page, 'sidebar', ['#sidebar-toggle-btn', '.sidebar-brand-title'],
    ['#sidebar-new-chat-btn', '#sidebar-search-btn']);
  await page.evaluate(() => document.querySelector('#sidebar').classList.add('hidden'));
  await check(page, 'welcome', header, composer, ['.chat-input-left', '.chat-input-right'],
    ['.welcome-name', '.welcome-sub', '.welcome-tip', '#incognito-btn'],
    ['.chat-top-bar', '#welcome-screen', '.chat-input-bar']);

  await page.evaluate(() => {
    document.querySelector('main').classList.remove('welcome-active');
    document.querySelector('#welcome-screen').style.display = 'none';
    document.querySelector('#chat-history').innerHTML =
      '<div class="msg"><div class="body"><p>' + 'LongText'.repeat(12) +
      '</p><pre><code>' + 'test'.repeat(30) + '</code></pre></div></div>';
    document.querySelector('#message').value = 'A long typed question about the current department';
    document.querySelector('#incognito-indicator').style.display = 'flex';
  });
  const chat = ['.chat-top-bar', '.chat-history', '.chat-input-bar'];
  await check(page, 'chat', header, chat, composer);
  await page.evaluate(() => {
    document.querySelector('#model-picker-wrap').classList.add('picker-auto-hidden');
    document.querySelector('#message').focus();
  });
  await check(page, 'typing', chat, composer);
  await page.evaluate(() => document.querySelector('#settings-modal').classList.remove('hidden'));
  const panels = page.locator('[data-settings-panel]');
  for (const tab of await panels.evaluateAll(nodes => nodes.map(n => n.dataset.settingsPanel))) {
    await panels.evaluateAll((nodes, tab) => {
      nodes.forEach(n => n.classList.toggle('hidden', n.dataset.settingsPanel !== tab));
    }, tab);
    assert.ok(await page.locator('[data-settings-panel="' + tab + '"]').isVisible(), tab);
    await check(page, tab, ['.settings-sidebar', '.settings-panels']);
  }

  await page.goto('http://odin.test/login');
  assert.ok(await page.evaluate(() => {
    const version = document.querySelector('#version-label');
    version.textContent = 'v1.2.3';
    return document.querySelector('.card').getBoundingClientRect().bottom <= version.getBoundingClientRect().top;
  }), 'Login footer overlaps form');
  await check(page, 'login');
}

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ isMobile: true, hasTouch: true });
    await page.route('**/*', serve);
    for (const size of sizes) await exercise(page, ...size);
    console.log('Mobile layout passed at ' + sizes.length + ' viewport sizes');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
