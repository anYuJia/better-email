import { findBrowserExecutable } from './browserExecutable.mjs';
import { testCredentialRecovery } from './ui-credential-recovery.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket as UndiciWebSocket } from 'undici';
import { runNavigationQuality } from './ui-navigation-quality.mjs';
import { runQualityMatrix } from './ui-quality-matrix.mjs';
import { runMotionQuality } from './ui-motion-quality.mjs';
import { runAttachmentQuality } from './ui-attachment-quality.mjs';
import { runWorkflowQuality } from './ui-workflow-quality.mjs';
import { runMobileComposerBackQuality } from './ui-mobile-composer-back.mjs';
import { testInitialHeaderLayout } from './ui-header-layout.mjs';
import { testMcpGuideLayouts } from './ui-mcp-settings.mjs';
import { runEvidenceCapture } from './ui-evidence-capture.mjs';

function resolveCdpWebSocket() {
  if (typeof globalThis.WebSocket === 'function') {
    return globalThis.WebSocket;
  }
  if (typeof UndiciWebSocket === 'function') {
    return UndiciWebSocket;
  }
  throw new Error(
    '当前运行环境不支持 WebSocket。'
    + '请确认已安装 undici，或在支持 WebSocket 的 Node 版本上运行 npm run test:ui。',
  );
}

const CDPWebSocket = resolveCdpWebSocket();
const CDP_OPEN = typeof CDPWebSocket.OPEN === 'number' ? CDPWebSocket.OPEN : 1;

const root = new URL('..', import.meta.url).pathname;
const port = Number(
  process.env.BETTER_EMAIL_UI_SMOKE_PORT
  ?? process.env.SWIFTMAIL_UI_SMOKE_PORT
  ?? 1430,
);
const url = `http://127.0.0.1:${port}`;
const captureDir = process.env.BETTER_EMAIL_UI_CAPTURE_DIR;
const globalSmokeTimeoutMs = Number(process.env.BETTER_EMAIL_UI_SMOKE_TIMEOUT_MS ?? 30 * 60_000);
const heartbeatMs = Number(process.env.BETTER_EMAIL_UI_SMOKE_HEARTBEAT_MS ?? 30_000);
const chromeCandidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  'google-chrome',
  'chromium',
  'chrome',
].filter(Boolean);
const startedAt = Date.now();
let stepCounter = 0;
let currentStep = 'startup';
let heartbeatTimer = null;
let hardTimeoutTimer = null;

function formatDuration(ms) {
  const roundedMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(roundedMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m${seconds.toString().padStart(2, '0')}s`;
}

function shortText(value, limit = 120) {
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function setStep(label) {
  stepCounter += 1;
  currentStep = `#${stepCounter} ${label}`;
  return currentStep;
}

function assertGlobalTimeout(context = 'progressing') {
  const elapsed = Date.now() - startedAt;
  if (elapsed > globalSmokeTimeoutMs) {
    throw new Error(
      `UI smoke timed out globally after ${formatDuration(elapsed)} (limit ${formatDuration(globalSmokeTimeoutMs)}): ${context}`,
    );
  }
}

async function withStep(label, action) {
  const stepLabel = setStep(label);
  const start = Date.now();
  console.log(`[ui-smoke] START ${stepLabel}`);
  assertGlobalTimeout(stepLabel);
  try {
    const result = await action();
    console.log(`[ui-smoke] DONE ${stepLabel} in ${formatDuration(Date.now() - start)}`);
    return result;
  } catch (error) {
    const message = error?.message ?? String(error);
    throw new Error(`Step failed (${stepLabel}): ${message}`);
  }
}

function startWatchdog() {
  heartbeatTimer = setInterval(() => {
    console.log(`[ui-smoke] heartbeat elapsed=${formatDuration(Date.now() - startedAt)} current=${currentStep}`);
  }, heartbeatMs);
  heartbeatTimer.unref();

  hardTimeoutTimer = setTimeout(() => {
    const elapsed = Date.now() - startedAt;
    console.error(
      `[ui-smoke] HARD TIMEOUT elapsed=${formatDuration(elapsed)} limit=${formatDuration(globalSmokeTimeoutMs)} current=${currentStep}`,
    );
    process.exit(1);
  }, globalSmokeTimeoutMs);
}

function stopWatchdog() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  if (hardTimeoutTimer) clearTimeout(hardTimeoutTimer);
  hardTimeoutTimer = null;
}

function spawnLogged(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: root,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  return child;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stopChild(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill(signal);
  await Promise.race([exited, sleep(2000)]);
}

async function removeDirWithRetry(path) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return;
    } catch (error) {
      if (attempt === 4) throw error;
      await sleep(250);
    }
  }
}

async function waitForHttp(target, timeoutMs = 15_000, expectedChild = null) {
  return withStep(`waitForHttp ${target}`, async () => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      assertGlobalTimeout(`waiting for ${target}`);
      if (expectedChild && expectedChild.exitCode !== null) {
        throw new Error(`Expected server process exited before ${target} became ready (code=${expectedChild.exitCode}, signal=${expectedChild.signalCode ?? 'none'})`);
      }
      let response;
      try {
        response = await fetch(target);
      } catch {
        // Server is still starting.
      }
      if (response?.ok) {
        if (expectedChild && expectedChild.exitCode !== null) {
          throw new Error(`Expected server process exited before ${target} became ready (code=${expectedChild.exitCode}, signal=${expectedChild.signalCode ?? 'none'})`);
        }
        return;
      }
      await sleep(200);
    }
    throw new Error(`Timed out waiting for ${target}`);
  });
}

async function findChrome() {
  return withStep('findChrome', () => findBrowserExecutable(chromeCandidates));
}

async function chromeJson(debugPort, path) {
  return withStep(`chromeJson ${path}`, async () => {
    const response = await fetch(`http://127.0.0.1:${debugPort}${path}`);
    if (!response.ok) throw new Error(`Chrome CDP request failed: ${path}`);
    return response.json();
  });
}

async function openCdp(debugPort, pageUrl) {
  return withStep(`openCdp ${pageUrl}`, async () => {
    const deadline = Date.now() + 10_000;
    let target = null;
    while (Date.now() < deadline) {
      assertGlobalTimeout(`waiting for CDP target ${pageUrl}`);
      const targets = await chromeJson(debugPort, '/json/list');
      target =
        targets.find((entry) => entry.type === 'page' && entry.url?.startsWith(pageUrl)) ??
        targets.find((entry) => entry.type === 'page');
      if (target?.webSocketDebuggerUrl) break;
      await sleep(150);
    }
    if (!target?.webSocketDebuggerUrl) {
      throw new Error(`Chrome page target not found for ${pageUrl}`);
    }
    const ws = new CDPWebSocket(target.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    const events = [];

    function failPending(error) {
      for (const { reject, timer } of pending.values()) {
        clearTimeout(timer);
        reject(error);
      }
      pending.clear();
    }

    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { resolve, reject, timer } = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (message.method) {
        events.push(message);
      }
    });

    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    function sendOnce(method, params = {}) {
      if (ws.readyState !== CDP_OPEN) {
        return Promise.reject(new Error(`Chrome CDP socket is not open for ${method}`));
      }
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out waiting for Chrome CDP response: ${method}`));
        }, 10_000);
        pending.set(id, { resolve, reject, timer });
      });
    }

    ws.addEventListener('error', () => failPending(new Error('Chrome CDP socket error')));
    ws.addEventListener('close', () => failPending(new Error('Chrome CDP socket closed')));

    function send(method, params = {}) {
      return sendWithRetry(sendOnce, method, params);
    }

    return { send, events, close: () => ws.close() };
  });
}

function isTransientCdpError(error) {
  const message = String(error?.message ?? error ?? '');
  return message.includes('Timed out waiting for Chrome CDP response')
    || message.includes('CDP socket')
    || message.includes('Inspected target navigated or closed')
    || message.includes('Execution context was destroyed')
    || message.includes('Cannot find context with specified id');
}

function isTransientPageError(error) {
  const message = String(error?.message ?? error ?? '');
  return message.includes('Cannot read properties of null')
    || message.includes('Cannot read properties of undefined')
    || message.includes('not found');
}

async function sendWithRetry(sendOnce, method, params, retries = 1) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await sendOnce(method, params);
    } catch (error) {
      if (attempt >= retries || !isTransientCdpError(error)) throw error;
      await sleep(250);
    }
  }
}

async function waitForExpression(cdp, expression, timeoutMs = 10_000) {
  return withStep(`waitForExpression ${shortText(expression)}`, async () => {
    const deadline = Date.now() + timeoutMs;
    let lastValue = null;
    let lastTransientError = null;
    while (Date.now() < deadline) {
      assertGlobalTimeout(`waiting for expression ${shortText(expression)}`);
      try {
        const result = await cdp.send('Runtime.evaluate', {
          expression: `Boolean(${expression})`,
          awaitPromise: true,
          returnByValue: true,
        });
        lastValue = result.result?.value;
        if (lastValue) return lastValue;
      } catch (error) {
        if (!isTransientCdpError(error)) throw error;
        lastTransientError = error;
      }
      await sleep(150);
    }
    const transientDetail = lastTransientError ? `; lastError=${lastTransientError.message}` : '';
    throw new Error(`Timed out waiting for expression: ${expression}; last=${JSON.stringify(lastValue)}${transientDetail}`);
  });
}

async function evalInPage(cdp, expression) {
  return withStep(`evalInPage ${shortText(expression)}`, async () => {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assertGlobalTimeout(`eval in page ${shortText(expression)}`);
      if (attempt > 0) await sleep(200);
      try {
        const result = await cdp.send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (result.exceptionDetails) {
          const exception = result.exceptionDetails.exception;
          const description = exception?.description || exception?.value || result.exceptionDetails.text;
          lastError = new Error(description ?? 'Page evaluation failed');
          if (attempt === 0 && isTransientPageError(lastError)) continue;
          throw lastError;
        }
        return result.result?.value;
      } catch (error) {
        if (attempt === 0 && isTransientCdpError(error)) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    throw lastError ?? new Error('Page evaluation failed');
  });
}

/**
 * 打开账号切换菜单并等待目标菜单项出现。
 * 切换菜单可能因上次交互遗留而处于已展开/已收起状态：先探测目标项，
 * 不在时点击触发器，短超时等待；仍不出现则重试，消除单次点击被吞的偶发。
 */
async function openAccountSwitcherMenu(cdp, expectSelector) {
  return withStep(`openAccountSwitcherMenu ${expectSelector}`, async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      assertGlobalTimeout(`switching account menu ${expectSelector}`);
      const present = await evalInPage(
        cdp,
        `(() => { const item = document.querySelector(${JSON.stringify(expectSelector)}); return !!item && !item.closest('[inert], [aria-hidden=true]'); })()`,
      );
      if (present) return;
      await evalInPage(cdp, "(() => { const trigger = document.querySelector('.account-switcher-trigger'); if (!trigger) throw new Error('Account switcher trigger not found'); trigger.click(); })()");
      const appeared = await waitForExpression(
        cdp,
        `(() => { const item = document.querySelector(${JSON.stringify(expectSelector)}); return !!item && !item.closest('[inert], [aria-hidden=true]'); })()`,
        2500,
      ).catch(() => false);
      if (appeared) return;
    }
    throw new Error(`Account switcher menu did not open for ${expectSelector}`);
  });
}

async function openSettingsAccountSwitcherMenu(cdp, expectSelector) {
  return withStep(`openSettingsAccountSwitcherMenu ${expectSelector}`, async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      assertGlobalTimeout(`switching settings account menu ${expectSelector}`);
      const present = await evalInPage(
        cdp,
        `(() => { const item = document.querySelector(${JSON.stringify(expectSelector)}); return !!item && !item.closest('[inert], [aria-hidden=true]'); })()`,
      );
      if (present) return;
      await evalInPage(cdp, `(() => {
        const trigger = document.querySelector('.settings-header-account-switcher .account-switcher-trigger');
        if (!trigger) throw new Error('Settings account switcher trigger not found');
        trigger.click();
      })()`);
      const appeared = await waitForExpression(
        cdp,
        `(() => { const item = document.querySelector(${JSON.stringify(expectSelector)}); return !!item && !item.closest('[inert], [aria-hidden=true]'); })()`,
        2500,
      ).catch(() => false);
      if (appeared) return;
    }
    throw new Error(`Settings account switcher menu did not open for ${expectSelector}`);
  });
}

async function captureScreenshot(cdp, name) {
  return withStep(`captureScreenshot ${name}`, async () => {
    if (!captureDir) return;
    mkdirSync(captureDir, { recursive: true });
    const result = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    });
    writeFileSync(join(captureDir, `${name}.png`), result.data, 'base64');
  });
}

async function waitForSettingsPageStable(cdp) {
  return withStep('waitForSettingsPageStable', async () => {
    await waitForExpression(
      cdp,
      `(() => {
        const shell = document.querySelector('.settings-modal');
        if (!shell) return false;
        return shell.getAnimations({ subtree: true }).every((animation) => {
          const timing = animation.effect?.getTiming();
          return timing?.iterations === Infinity || animation.playState === 'finished';
        });
      })()`,
    );
  });
}

async function clickButton(cdp, text, scope = 'document') {
  return withStep(`clickButton ${text}`, async () => {
    await evalInPage(
      cdp,
      `(() => {
        const root = ${scope};
        const button = [...root.querySelectorAll('button')].find((item) => {
          const navLabel = item.querySelector('.settings-nav-label')?.textContent.trim();
          const ariaLabel = item.getAttribute('aria-label');
          const title = item.getAttribute('title');
          return navLabel
            ? navLabel === ${JSON.stringify(text)}
            : item.textContent.includes(${JSON.stringify(text)})
              || ariaLabel === ${JSON.stringify(text)}
              || title === ${JSON.stringify(text)};
        });
        if (!button) throw new Error('Button not found: ${text}');
        button.click();
      })()`,
    );
  });
}

async function closeComposer(cdp) {
  return withStep('closeComposer', async () => {
    await evalInPage(
      cdp,
      "(() => { const composer = document.querySelector('.composer'); if (!composer) return; const button = composer.querySelector('button[aria-label=\"关闭写信窗口\"]') ?? [...composer.querySelectorAll('button')].find((item) => item.textContent.includes('关闭')); if (!button) throw new Error('Composer close button not found'); button.click(); })()",
    );
    await waitForExpression(cdp, "!document.querySelector('.composer') || document.querySelector('.dialog-card')");
    await evalInPage(
      cdp,
      "(() => { const dialog = document.querySelector('.dialog-card'); if (!dialog) return; const button = [...dialog.querySelectorAll('button')].find((item) => item.textContent.includes('舍弃并关闭')); if (!button) throw new Error('Discard draft button not found'); button.click(); })()",
    );
    await waitForExpression(cdp, "!document.querySelector('.composer')");
  });
}

async function openCardContextMenu(cdp, subject, expectedFolderRole = null) {
  const subjectLiteral = JSON.stringify(subject);
  const rolePredicate = expectedFolderRole === null
    ? ''
    : ` && item.getAttribute('data-folder-role') === ${JSON.stringify(expectedFolderRole)}`;
  const cardPredicate = `(item) => item.textContent.includes(${subjectLiteral})${rolePredicate}`;
  const roleDescription = expectedFolderRole === null ? '' : ` in ${expectedFolderRole}`;

  return withStep(`openCardContextMenu ${subject}${roleDescription}`, async () => {
    await waitForExpression(cdp, `[...document.querySelectorAll('.message-card')].some(${cardPredicate})`);
    await evalInPage(
      cdp,
      `(() => {
        const card = [...document.querySelectorAll('.message-card')].find(${cardPredicate});
        if (!card) throw new Error('Context menu target card not found: ${subject}');
        card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320, button: 2 }));
      })()`,
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true])')");
  });
}

async function clickContextMenuItem(cdp, text) {
  return withStep(`clickContextMenuItem ${text}`, async () => {
    await evalInPage(
      cdp,
      `(() => {
        const button = [...document.querySelectorAll('.context-menu:not([aria-hidden=true]) button')].find((item) => item.textContent.includes(${JSON.stringify(text)}));
        if (!button) throw new Error('Context menu item not found: ${text}');
        button.click();
      })()`,
    );
  });
}

async function clickFolderContextMenuItem(cdp, role, text) {
  return withStep(`clickFolderContextMenuItem ${role} -> ${text}`, async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const clicked = await evalInPage(
        cdp,
        `(() => {
          const button = [...document.querySelectorAll('.context-menu:not([aria-hidden=true]) button')]
            .find((item) => item.textContent.includes(${JSON.stringify(text)}));
          if (!button) return false;
          button.click();
          return true;
        })()`,
      );
      if (clicked) return;
      await openFolderContextMenu(cdp, role, text);
    }
    throw new Error(`Context menu item did not remain available: ${text}`);
  });
}

async function openFolderContextMenu(cdp, role, text) {
  return withStep(`openFolderContextMenu ${role} -> ${text}`, async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const alreadyOpen = await evalInPage(
        cdp,
        `document.querySelector('.context-menu:not([aria-hidden=true])')?.innerText.includes(${JSON.stringify(text)})`,
      );
      if (alreadyOpen) return;

      const point = await evalInPage(
        cdp,
        `(() => {
          const folder = document.querySelector('.primary-folder-list .folder[data-folder-role=${JSON.stringify(role)}]');
          if (!folder) throw new Error('Folder context menu target not found: ${role}');
          const rect = folder.getBoundingClientRect();
          return { x: rect.left + Math.min(220, Math.max(12, rect.width / 2)), y: rect.top + rect.height / 2 };
        })()`,
      );
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: point.x,
        y: point.y,
        button: 'right',
        buttons: 2,
        clickCount: 1,
      });
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: point.x,
        y: point.y,
        button: 'right',
        buttons: 0,
        clickCount: 1,
      });
      try {
        await waitForExpression(
          cdp,
          `document.querySelector('.context-menu:not([aria-hidden=true])')?.innerText.includes(${JSON.stringify(text)})`,
          2500,
        );
        return;
      } catch {
        // The folder may still be settling after a document reload; retry the
        // same real pointer gesture rather than loosening the menu assertion.
      }
    }
    throw new Error(`Folder context menu did not open: ${role} -> ${text}`);
  });
}

async function clickContextSubmenuItem(cdp, branchText, itemText) {
  return withStep(`clickContextSubmenuItem ${branchText} > ${itemText}`, async () => {
    await evalInPage(
      cdp,
      `(() => {
        const branch = [...document.querySelectorAll('.context-menu:not([aria-hidden=true]) button')].find((item) => item.textContent.includes(${JSON.stringify(branchText)}));
        if (!branch) throw new Error('Context submenu branch not found: ${branchText}');
        branch.focus();
        branch.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      })()`,
    );
    await waitForExpression(
      cdp,
      `[...document.querySelectorAll('.context-menu:not([aria-hidden=true]) .context-submenu button')].some((item) => item.textContent.includes(${JSON.stringify(itemText)}))`,
    );
    await evalInPage(
      cdp,
      `(() => {
        const button = [...document.querySelectorAll('.context-menu:not([aria-hidden=true]) .context-submenu button')].find((item) => item.textContent.includes(${JSON.stringify(itemText)}));
        if (!button) throw new Error('Context submenu item not found: ${itemText}');
        button.click();
      })()`,
    );
  });
}

async function openSettingsSection(cdp, label, section, expectedSelector) {
  return withStep(`openSettingsSection ${label}`, async () => {
    const nestedParents = {
      accounts: { id: 'accounts', label: '邮箱账号', details: ['账号信息', '服务器与协议', '登录与安全', '发件身份', '同步', '隐私与安全'] },
      providers: { id: 'accounts', label: '邮箱账号', details: ['账号信息', '服务器与协议', '登录与安全', '发件身份', '同步', '隐私与安全'] },
      auth: { id: 'accounts', label: '邮箱账号', details: ['账号信息', '服务器与协议', '登录与安全', '发件身份', '同步', '隐私与安全'] },
      identities: { id: 'accounts', label: '邮箱账号', details: ['账号信息', '服务器与协议', '登录与安全', '发件身份', '同步', '隐私与安全'] },
      sync: { id: 'accounts', label: '邮箱账号', details: ['账号信息', '服务器与协议', '登录与安全', '发件身份', '同步', '隐私与安全'] },
      privacy: { id: 'accounts', label: '邮箱账号', details: ['账号信息', '服务器与协议', '登录与安全', '发件身份', '同步', '隐私与安全'] },
      contacts: { id: 'tools', label: '效率工具', details: ['联系人', '模板', '自动化'] },
      templates: { id: 'tools', label: '效率工具', details: ['联系人', '模板', '自动化'] },
      rules: { id: 'tools', label: '效率工具', details: ['联系人', '模板', '自动化'] },
    };
    const parent = nestedParents[section];
    if (parent) {
      const parentExpanded = await evalInPage(
        cdp,
        `document.querySelector('.settings-nav-parent[aria-controls="settings-nav-${parent.id}-details"]')?.getAttribute('aria-expanded') === 'true'`,
      );
      if (!parentExpanded) {
        await evalInPage(
          cdp,
          `(() => {
            const toggle = document.querySelector('.settings-nav-parent[aria-controls="settings-nav-${parent.id}-details"]');
            if (!toggle) throw new Error('Settings detail toggle not found: ${parent.label}');
            toggle.click();
          })()`,
        );
      }
      await waitForExpression(
        cdp,
        `(() => {
          const group = document.querySelector('.settings-nav-subsection[aria-label="${parent.label}详细设置"]');
          const labels = group ? [...group.querySelectorAll('.settings-nav-subitem')].map((item) => item.textContent.trim()) : [];
          return group?.classList.contains('is-open')
            && group.getAttribute('aria-hidden') === 'false'
            && JSON.stringify(labels) === ${JSON.stringify(JSON.stringify(parent.details))};
        })()`,
      );
      await clickButton(
        cdp,
        label,
        `document.querySelector('.settings-nav-subsection[aria-label="${parent.label}详细设置"]')`,
      );
    } else {
      await clickButton(cdp, label, "document.querySelector('.settings-nav')");
    }
    await waitForExpression(
      cdp,
      `((document.querySelector('.settings-page-header h2')?.textContent.trim() === ${JSON.stringify(label)})
        || (document.querySelector('.settings-page')?.getAttribute('aria-label') === ${JSON.stringify(label)}))
        && document.querySelector('.settings-nav button[aria-current="page"]')?.textContent.includes(${JSON.stringify(label)})
        && document.querySelector('.settings-page')?.dataset.settingsPage === ${JSON.stringify(section)}
        && document.querySelector(${JSON.stringify(expectedSelector)})`,
    );
    if (parent) {
      await waitForExpression(
        cdp,
        `(() => {
          const group = document.querySelector('.settings-nav-subsection[aria-label="${parent.label}详细设置"]');
          const labels = group ? [...group.querySelectorAll('.settings-nav-subitem')].map((item) => item.textContent.trim()) : [];
          return group?.classList.contains('is-open')
            && group.getAttribute('aria-hidden') === 'false'
            && JSON.stringify(labels) === ${JSON.stringify(JSON.stringify(parent.details))}
            && document.querySelector('.settings-nav button[aria-label="${parent.label}设置"]')?.getAttribute('aria-current') === null;
        })()`,
      );
    }
  });
}

async function openContactCreateDialog(cdp) {
  return withStep('openContactCreateDialog', async () => {
    await clickButton(
      cdp,
      '添加联系人',
      "document.querySelector('.settings-page[data-settings-page=\"contacts\"] .contact-primary-actions')",
    );
    await waitForExpression(cdp, "document.querySelector('.contact-create-form[role=\"dialog\"]')");
  });
}

async function openDetails(cdp, selector) {
  return withStep(`openDetails ${selector}`, async () => {
    await evalInPage(
      cdp,
      `(() => {
        const details = document.querySelector(${JSON.stringify(selector)});
        if (!details) throw new Error('Details menu not found: ${selector}');
        if (details instanceof HTMLDetailsElement) {
          details.open = true;
          details.dispatchEvent(new Event('toggle', { bubbles: true }));
          return;
        }
        const trigger = details.querySelector(':scope > .settings-animated-disclosure-trigger');
        if (!trigger) throw new Error('Disclosure trigger not found: ${selector}');
        if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
      })()`,
    );
  });
}

async function assertFloatingMenuTopLayer(cdp, selector) {
  return withStep(`assertFloatingMenuTopLayer ${selector}`, async () => {
    await waitForExpression(
      cdp,
      `(() => {
        const details = document.querySelector(${JSON.stringify(selector)});
        const panel = details?.querySelector(':scope > [data-floating-menu-panel="true"]');
        if (!details || !panel || !panel.matches(':popover-open')) return false;
        const rect = panel.getBoundingClientRect();
        const probe = document.elementFromPoint(
          Math.min(rect.right - 12, rect.left + 24),
          Math.min(rect.bottom - 12, rect.top + 24),
        );
        return rect.left >= 8
          && rect.top >= 8
          && rect.right <= window.innerWidth - 8
          && rect.bottom <= window.innerHeight - 8
          && panel.contains(probe);
      })()`,
    );
  });
}

async function assertAnimatedDisclosureMotion(cdp, selector, label) {
  const initialExpanded = await evalInPage(
    cdp,
    `(() => {
      const disclosure = document.querySelector(${JSON.stringify(selector)});
      const trigger = disclosure?.querySelector(':scope > .settings-animated-disclosure-trigger');
      const region = disclosure?.querySelector(':scope > .settings-animated-disclosure-region');
      if (!disclosure || !trigger || !region) throw new Error('Animated disclosure not found');
      if (trigger.getAttribute('aria-expanded') === 'true') trigger.click();
      return trigger.getAttribute('aria-expanded');
    })()`,
  );
  if (initialExpanded === 'true') {
    await waitForExpression(cdp, `document.querySelector(${JSON.stringify(selector)})?.querySelector(':scope > .settings-animated-disclosure-trigger')?.getAttribute('aria-expanded') === 'false'`);
  }
  const startRect = await rectDetails(cdp, `${selector} > .settings-animated-disclosure-region`);
  const duration = await evalInPage(
    cdp,
    `getComputedStyle(document.querySelector(${JSON.stringify(selector)})?.querySelector(':scope > .settings-animated-disclosure-region')).transitionDuration`,
  );
  await evalInPage(
    cdp,
    `document.querySelector(${JSON.stringify(selector)})?.querySelector(':scope > .settings-animated-disclosure-trigger')?.click()`,
  );
  await waitForExpression(
    cdp,
    `document.querySelector(${JSON.stringify(selector)})?.querySelector(':scope > .settings-animated-disclosure-region')?.getBoundingClientRect().height > 1`,
    2000,
  );
  const middleRect = await rectDetails(cdp, `${selector} > .settings-animated-disclosure-region`);
  await sleep(240);
  const endRect = await rectDetails(cdp, `${selector} > .settings-animated-disclosure-region`);
  const expanded = await evalInPage(
    cdp,
    `document.querySelector(${JSON.stringify(selector)})?.querySelector(':scope > .settings-animated-disclosure-trigger')?.getAttribute('aria-expanded')`,
  );
  const sample = {
    start: startRect.height,
    middle: middleRect.height,
    end: endRect.height,
    duration,
    expanded,
  };
  console.log(`${label} 折叠动效: ${JSON.stringify(sample)}`);
  if (
    sample.expanded !== 'true'
    || sample.start > 1
    || sample.middle <= sample.start + 1
    || sample.end < sample.middle - 1
    || sample.end <= sample.start + 1
    || sample.duration.startsWith('0s')
  ) {
    throw new Error(`${label} 折叠内容没有连续展开: ${JSON.stringify(sample)}`);
  }
}

async function rectDetails(cdp, selector) {
  return evalInPage(
    cdp,
    `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Rect target not found: ${selector}');
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        marginLeft: style.marginLeft,
        marginRight: style.marginRight,
        paddingLeft: style.paddingLeft,
        paddingRight: style.paddingRight,
      };
    })()`,
  );
}

async function assertSettingsEdgesAligned(cdp, label, pairName, selectorA, selectorB, tolerance = 1) {
  const rectA = await rectDetails(cdp, selectorA);
  const rectB = await rectDetails(cdp, selectorB);
  const diffLeft = Math.abs(rectA.left - rectB.left);
  const diffRight = Math.abs(rectA.right - rectB.right);
  console.log(`${label}: ${pairName} leftDiff=${diffLeft.toFixed(3)}px rightDiff=${diffRight.toFixed(3)}px`);
  if (diffLeft > tolerance || diffRight > tolerance) {
    throw new Error(
      `${label}: ${pairName} edges misaligned (leftDiff=${diffLeft.toFixed(3)}px rightDiff=${diffRight.toFixed(3)}px); rectA=${JSON.stringify(rectA)} rectB=${JSON.stringify(rectB)}`,
    );
  }
  return { rectA, rectB, diffLeft, diffRight };
}

async function assertSettingsProvidersGeometry(cdp, label) {
  const result = await evalInPage(cdp, `(() => {
    const page = document.querySelector('.settings-page[data-settings-page="providers"]');
    const section = page?.querySelector('.st-section');
    const advanced = page?.querySelector('.settings-provider-server-advanced');
    if (!page || !section || !advanced) return null;
    const pageBox = page.getBoundingClientRect();
    const sectionBox = section.getBoundingClientRect();
    const advancedBox = advanced.getBoundingClientRect();
    return {
      noPageOverflow: page.scrollWidth <= page.clientWidth,
      sectionInsidePage: sectionBox.left >= pageBox.left && sectionBox.right <= pageBox.right + 1,
      advancedInsideSection: advancedBox.left >= sectionBox.left && advancedBox.right <= sectionBox.right + 1,
      compatibilityRemoved: !page.innerText.includes('兼容性验证') && !page.querySelector('.settings-provider-matrix'),
    };
  })()`);
  console.log(`${label}: 服务商页收敛布局 ${JSON.stringify(result)}`);
  if (!result || Object.values(result).some((value) => value !== true)) {
    throw new Error(`${label}: 服务商页布局或功能收敛不符合预期 ${JSON.stringify(result)}`);
  }
}

async function assertSettingsAuthAlignment(cdp, label) {
  await assertSettingsEdgesAligned(
    cdp,
    label,
    '登录方式卡片 vs 授权码引导卡片',
    '.settings-page[data-settings-page="auth"] .st-section',
    '.settings-page[data-settings-page="auth"] .settings-auth-guide',
  );
}

async function assertSettingsAuthOAuth2Alignment(cdp, label) {
  await assertSettingsAuthAlignment(cdp, label);
  await assertSettingsEdgesAligned(
    cdp,
    label,
    '登录方式卡片 vs OAuth2 授权卡片',
    '.settings-page[data-settings-page="auth"] .st-section',
    '.settings-page[data-settings-page="auth"] .settings-oauth-primary',
  );
  await openDetails(cdp, '.settings-oauth-advanced');
  await assertSettingsEdgesAligned(
    cdp,
    label,
    '登录方式卡片 vs OAuth 高级详情卡片',
    '.settings-page[data-settings-page="auth"] .st-section',
    '.settings-page[data-settings-page="auth"] .settings-oauth-advanced',
  );
}

async function probeOAuthResultCards(cdp) {
  return evalInPage(
    cdp,
    `(() => {
      const cardEls = [...document.querySelectorAll('.settings-oauth-result')];
      const readCard = (el) => {
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return {
          rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height },
          display: cs.display,
          gap: cs.gap,
          paddingTop: cs.paddingTop,
          paddingRight: cs.paddingRight,
          paddingBottom: cs.paddingBottom,
          paddingLeft: cs.paddingLeft,
          borderWidth: cs.borderWidth,
          borderColor: cs.borderColor,
          borderRadius: cs.borderRadius,
          backgroundColor: cs.backgroundColor,
          color: cs.color,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          fontStyle: cs.fontStyle,
          whiteSpace: cs.whiteSpace,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
      };
      const cards = cardEls.map(readCard);
      const first = cardEls[0];
      const children = {};
      for (const sel of ['strong', 'span', 'small', 'em']) {
        const el = first?.querySelector(':scope > ' + sel);
        if (!el) { children[sel] = null; continue; }
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        children[sel] = {
          rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height },
          display: cs.display,
          color: cs.color,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          fontStyle: cs.fontStyle,
          whiteSpace: cs.whiteSpace,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
      }
      const page = document.querySelector('.settings-page');
      const pageContent = document.querySelector('.settings-page-content');
      const content = document.querySelector('.settings-content');
      return {
        cardCount: cardEls.length,
        hasLegacyClass: !!document.querySelector('.oauth-result'),
        cards,
        children,
        page: page
          ? { scrollWidth: page.scrollWidth, clientWidth: page.clientWidth }
          : null,
        pageContent: pageContent
          ? (() => { const r = pageContent.getBoundingClientRect(); return { left: r.left, right: r.right }; })()
          : null,
        content: content
          ? { scrollWidth: content.scrollWidth, clientWidth: content.clientWidth }
          : null,
      };
    })()`,
  );
}

async function assertOAuthResultCardGeometry(cdp, label) {
  const data = await probeOAuthResultCards(cdp);
  console.log(`${label}: ${JSON.stringify(data)}`);
  const failures = [];
  if (data.cardCount !== 4) failures.push(`cardCount=${data.cardCount}`);
  if (data.hasLegacyClass) failures.push('legacy .oauth-result present');
  if (!data.cards.every((card) => card.scrollWidth <= card.clientWidth)) failures.push('card horizontal overflow');
  if (data.page && data.page.scrollWidth > data.page.clientWidth) failures.push('page horizontal overflow');
  if (data.content && data.content.scrollWidth > data.content.clientWidth) failures.push('content horizontal overflow');
  if (data.pageContent) {
    if (!data.cards.every((card) => card.rect.left >= data.pageContent.left - 1 && card.rect.right <= data.pageContent.right + 1)) {
      failures.push('card outside page content area');
    }
  }
  const first = data.cards[0];
  if (first) {
    if (first.display !== 'grid') failures.push(`container display=${first.display}`);
    if (first.gap !== '3px') failures.push(`container gap=${first.gap}`);
    if (!(first.paddingTop === '10px' && first.paddingRight === '12px' && first.paddingBottom === '10px' && first.paddingLeft === '12px')) {
      failures.push(`container padding=${first.paddingTop}/${first.paddingRight}/${first.paddingBottom}/${first.paddingLeft}`);
    }
  }
  // Secondary metadata reads --st-font-size-secondary, which aliases the shared
  // type ladder (--ui-font-size-secondary → --ui-font-size-sm, 13px since R1
  // collapsed 13.5 into 13). Settings keeps the same step as every other
  // surface instead of reintroducing a Settings-only 13.5px value.
  const expectedChildren = {
    strong: { fontSize: '14px', fontWeight: '600', fontStyle: 'normal' },
    span: { fontSize: '13px', fontWeight: '400', fontStyle: 'normal' },
    small: { fontSize: '13px', fontWeight: '400', fontStyle: 'normal' },
    em: { fontSize: '13px', fontWeight: '400', fontStyle: 'normal' },
  };
  for (const [sel, exp] of Object.entries(expectedChildren)) {
    const child = data.children[sel];
    if (!child) { failures.push(`child ${sel} missing`); continue; }
    if (child.fontSize !== exp.fontSize) failures.push(`${sel} fontSize=${child.fontSize}`);
    if (child.fontWeight !== exp.fontWeight) failures.push(`${sel} fontWeight=${child.fontWeight}`);
    if (child.fontStyle !== exp.fontStyle) failures.push(`${sel} fontStyle=${child.fontStyle}`);
    if (child.scrollWidth > child.clientWidth) failures.push(`${sel} horizontal overflow`);
  }
  if (failures.length > 0) {
    throw new Error(`${label}: oauth result card contract violated (${failures.join('; ')}); data=${JSON.stringify(data)}`);
  }
}

async function assertSettingsNoHorizontalOverflow(cdp, label) {
  const metrics = await evalInPage(
    cdp,
    `(() => {
      const content = document.querySelector('.settings-content');
      if (!content) throw new Error('Settings content not found');
      const contentRect = content.getBoundingClientRect();
      const overflowing = [...content.querySelectorAll('*')]
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            element: element.tagName.toLowerCase()
              + (element.className && typeof element.className === 'string'
                ? '.' + element.className.trim().replace(/\\s+/g, '.')
                : ''),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          };
        })
        .filter((entry) => entry.right > Math.ceil(contentRect.right) || entry.scrollWidth > entry.clientWidth + 1)
        .slice(0, 12);
      return { scrollWidth: content.scrollWidth, clientWidth: content.clientWidth, overflowing };
    })()`,
  );
  console.log(`${label}: settings-content scrollWidth=${metrics.scrollWidth} clientWidth=${metrics.clientWidth}`);
  if (metrics.scrollWidth > metrics.clientWidth) {
    throw new Error(`${label}: settings content overflows horizontally: ${JSON.stringify(metrics)}`);
  }
}

async function assertSettingsLayoutContract(cdp, label, viewport) {
  const data = await evalInPage(
    cdp,
    `(() => {
      const out = { viewport: { width: window.innerWidth, height: window.innerHeight } };
      const pick = (name, selector, props) => {
        const el = document.querySelector(selector);
        if (!el) { out[name] = null; return; }
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const style = {};
        for (const p of props) style[p] = cs[p];
        out[name] = { rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }, style };
      };
      pick('workspace', '.settings-workspace', ['display', 'position', 'width', 'height', 'overflow']);
      pick('shell', '.settings-shell', ['display', 'flexDirection', 'width', 'height', 'borderRadius', 'boxShadow', 'overflow']);
      pick('mainHeader', '.settings-main-header', ['display', 'position', 'minHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'backgroundColor']);
      pick('nav', '.settings-nav', ['display', 'flexDirection', 'width', 'borderRightWidth']);
      pick('content', '.settings-content', ['display', 'paddingTop', 'paddingBottom', 'overflow']);
      pick('page', '.settings-page', ['display', 'width', 'overflowY']);
      pick('pageHeader', '.settings-page-header', ['display', 'position', 'minHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'backgroundColor']);
      pick('mobileBack', '.settings-mobile-back', ['display', 'minHeight', 'minWidth']);
      pick('pageContent', '.settings-page-content', ['display', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']);
      const content = document.querySelector('.settings-content');
      if (content) {
        out.contentOverflow = { scrollWidth: content.scrollWidth, clientWidth: content.clientWidth };
      }
      out.pageData = document.querySelector('.settings-page')?.dataset.settingsPage ?? null;
      out.hasLegacyNavigation = !!document.querySelector('.settings-page-picker, .settings-mobile-menu, .settings-context-tabs');
      return out;
    })()`,
  );
  const failures = [];
  const rect = (name) => data[name]?.rect ?? null;
  const style = (name, prop) => data[name]?.style?.[prop] ?? null;
  if (!data.workspace) failures.push('settings workspace missing');
  if (!data.shell) failures.push('settings shell missing');
  if (viewport === 'desktop') {
    if (data.nav && style('nav', 'display') !== 'flex') failures.push(`nav display=${style('nav', 'display')}`);
    if (data.mainHeader && style('mainHeader', 'minHeight') !== '54px') failures.push(`mainHeader minHeight=${style('mainHeader', 'minHeight')}`);
    if (data.shell && style('shell', 'borderRadius') !== '0px') failures.push(`shell borderRadius=${style('shell', 'borderRadius')}`);
    if (data.shell && style('shell', 'boxShadow') !== 'none') failures.push(`shell boxShadow=${style('shell', 'boxShadow')}`);
    if (data.pageHeader && style('pageHeader', 'minHeight') !== '76px') failures.push(`pageHeader minHeight=${style('pageHeader', 'minHeight')}`);
    if (data.content && style('content', 'paddingTop') !== '0px') failures.push(`content paddingTop=${style('content', 'paddingTop')}`);
    if (data.content && style('content', 'paddingBottom') !== '0px') failures.push(`content paddingBottom=${style('content', 'paddingBottom')}`);
    const workspace = rect('workspace');
    const shell = rect('shell');
    if (workspace && Math.abs(workspace.width - data.viewport.width) > 1) failures.push(`workspace width=${workspace.width} vs viewport=${data.viewport.width}`);
    if (workspace && Math.abs(workspace.height - data.viewport.height) > 1) failures.push(`workspace height=${workspace.height} vs viewport=${data.viewport.height}`);
    if (shell && Math.abs(shell.width - data.viewport.width) > 1) failures.push(`shell does not fill viewport width: ${shell.width}`);
    if (shell && Math.abs(shell.height - data.viewport.height) > 1) failures.push(`shell does not fill viewport height: ${shell.height}`);
    if (shell && (Math.abs(shell.left) > 1 || Math.abs(shell.top) > 1)) failures.push(`shell is not application-level: ${JSON.stringify(shell)}`);
    if (rect('page')?.width > 761) failures.push(`settings content exceeds reading measure: ${rect('page').width}`);
  } else if (viewport === 'narrow') {
    if (data.nav && style('nav', 'display') === 'flex') failures.push('nav visible on narrow');
    if (data.shell && style('shell', 'borderRadius') !== '0px') failures.push(`shell borderRadius=${style('shell', 'borderRadius')}`);
    if (data.shell && style('shell', 'boxShadow') !== 'none') failures.push(`shell boxShadow=${style('shell', 'boxShadow')}`);
    const workspace = rect('workspace');
    if (workspace && Math.abs(workspace.width - data.viewport.width) > 1) failures.push(`workspace width=${workspace.width} vs viewport=${data.viewport.width}`);
    if (style('mobileBack', 'display') === 'none') failures.push('mobile back missing on narrow');
    if (data.hasLegacyNavigation) failures.push('legacy mobile settings navigation present');
  }
  if (data.contentOverflow && data.contentOverflow.scrollWidth > data.contentOverflow.clientWidth) {
    failures.push(`content horizontal overflow ${JSON.stringify(data.contentOverflow)}`);
  }
  console.log(`${label}: ${JSON.stringify(data)}`);
  if (failures.length > 0) {
    throw new Error(`${label}: layout contract violated (${failures.join('; ')}); data=${JSON.stringify(data)}`);
  }
}

async function assertSettingsPagesEnterable(cdp, label, pages) {
  const failures = [];
  for (const page of pages) {
    try {
      await openSettingsSection(
        cdp,
        page.label,
        page.id,
        `.settings-page[data-settings-page="${page.id}"]`,
      );
    } catch (error) {
      const probe = await evalInPage(
        cdp,
        `(() => ({
          modalOpen: !!document.querySelector('.settings-modal'),
          page: document.querySelector('.settings-page')?.dataset.settingsPage ?? null,
          header: document.querySelector('.settings-page-header h2')?.textContent.trim() ?? document.querySelector('.settings-page')?.getAttribute('aria-label') ?? null,
          navButtons: [...document.querySelectorAll('.settings-nav-list button')].map((b) => b.textContent.trim()),
          legacyTabs: document.querySelectorAll('.settings-context-tabs button').length,
        }))()`,
      );
      throw new Error(`${label}: ${page.id} navigation timed out; state=${JSON.stringify(probe)}; original=${error.message}`);
    }
    await waitForSettingsPageStable(cdp);
    const pageState = await evalInPage(
      cdp,
      `(() => {
        const page = document.querySelector('.settings-page');
        const rect = page?.getBoundingClientRect();
        const style = page ? getComputedStyle(page) : null;
        return {
          id: page?.dataset.settingsPage ?? null,
          title: document.querySelector('.settings-page-header h2')?.textContent.trim() ?? document.querySelector('.settings-page')?.getAttribute('aria-label') ?? null,
          rect: rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height } : null,
          overflowY: style?.overflowY ?? null,
          scrollWidth: page?.scrollWidth ?? null,
          clientWidth: page?.clientWidth ?? null,
        };
      })()`,
    );
    console.log(`${label}: ${page.id} page=${JSON.stringify(pageState)}`);
    if (pageState.id !== page.id || pageState.title !== (page.headerLabel ?? page.label)) {
      failures.push(`${page.id}: entered but state mismatch ${JSON.stringify(pageState)}`);
    }
    if (pageState.rect && pageState.rect.width < 100) {
      failures.push(`${page.id}: page too narrow ${JSON.stringify(pageState.rect)}`);
    }
    if (pageState.scrollWidth != null && pageState.scrollWidth > pageState.clientWidth + 1) {
      failures.push(`${page.id}: page horizontal overflow ${JSON.stringify(pageState)}`);
    }
  }
  if (failures.length > 0) throw new Error(`${label}: page enterability failed (${failures.join('; ')})`);
}

async function fillInput(cdp, selector, value, index = 0) {
  return withStep(`fillInput ${selector} ${shortText(value)}`, async () => {
    await evalInPage(
      cdp,
      `(() => {
        const element = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
        if (!element) throw new Error('Input not found: ${selector}[${index}]');
        const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        setter.call(element, ${JSON.stringify(value)});
        element.dispatchEvent(new Event('input', { bubbles: true }));
      })()`,
    );
  });
}

async function fillComposerBody(cdp, value) {
  return withStep(`fillComposerBody ${shortText(value)}`, async () => {
    const richPoint = await evalInPage(
    cdp,
    `(() => {
      const rich = document.querySelector('.composer-richtext-body');
      if (!rich) return null;
      const rect = rich.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: rect.left + Math.max(1, Math.min(16, rect.width / 2)),
        y: rect.top + Math.max(1, Math.min(16, rect.height / 2)),
      };
    })()`,
  );
  if (richPoint) {
    // Keep rich-editor focus and mutation on Chrome's real input path.
    // Calling focus()/innerHTML from Runtime.evaluate can wedge a long
    // CDP session while React/contenteditable handlers are settling.
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: richPoint.x,
      y: richPoint.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: richPoint.x,
      y: richPoint.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      modifiers: 2,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      modifiers: 2,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Backspace',
      code: 'Backspace',
      windowsVirtualKeyCode: 8,
    });
    await cdp.send('Input.insertText', { text: value });
    await sleep(100);
    return;
  }
    await evalInPage(
      cdp,
      `(() => {
        const plain = document.querySelector('.composer textarea[placeholder="正文"]');
        if (!plain) throw new Error('Composer body field not found');
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        setter.call(plain, ${JSON.stringify(value)});
        plain.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
    await sleep(100);
  });
}

async function pickCustomSelect(cdp, summarySelector, optionText) {
  return withStep(`pickCustomSelect ${shortText(summarySelector)} -> ${shortText(optionText)}`, async () => {
    await evalInPage(
      cdp,
      `(() => { const summary = document.querySelector(${JSON.stringify(summarySelector)}); if (!summary) throw new Error('Select summary not found: ${summarySelector}'); summary.click(); })()`,
    );
    await waitForExpression(
      cdp,
      `[...document.querySelectorAll('.custom-select-dropdown button[role="option"]')].some((item) => item.textContent.includes(${JSON.stringify(optionText)}))`,
    );
    await evalInPage(
      cdp,
      `[...document.querySelectorAll('.custom-select-dropdown button[role="option"]')].find((item) => item.textContent.includes(${JSON.stringify(optionText)})).click()`,
    );
  });
}

// shadcn/Base UI Select (settings pages): the trigger is a combobox button and
// options render inside the portaled [data-slot="select-content"] popup.
async function pickUiSelect(cdp, triggerSelector, optionText) {
  return withStep(`pickUiSelect ${shortText(triggerSelector)} -> ${shortText(optionText)}`, async () => {
    await evalInPage(
      cdp,
      `(() => { const trigger = document.querySelector(${JSON.stringify(triggerSelector)}); if (!trigger) throw new Error('Select trigger not found: ${triggerSelector}'); trigger.click(); })()`,
    );
    await waitForExpression(
      cdp,
      `[...document.querySelectorAll('[data-slot="select-content"] [role="option"]')].some((item) => item.textContent.includes(${JSON.stringify(optionText)}))`,
    );
    await evalInPage(
      cdp,
      `(() => { const option = [...document.querySelectorAll('[data-slot="select-content"] [role="option"]')].find((item) => item.textContent.includes(${JSON.stringify(optionText)})); if (!option) throw new Error('Select option not found: ${optionText}'); option.click(); return true; })()`,
    );
  });
}

async function dragElement(cdp, selector, deltaX) {
  return withStep(`dragElement ${selector} ${deltaX}`, async () => {
    const rect = await evalInPage(
      cdp,
      `(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('Drag target not found: ${selector}');
        const box = element.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      })()`,
    );
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: rect.x,
      y: rect.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: rect.x + deltaX,
      y: rect.y,
      button: 'left',
      buttons: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: rect.x + deltaX,
      y: rect.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
  });
}

const composeReferenceContacts = [
  { name: '李俊（东华）', email: 'lij140@chinatelecom.cn' },
  { name: '吕东原', email: 'lvdy@chinatelecom.cn' },
  { name: '', email: '006973@chinatelecom.cn' },
  { name: '', email: '1364381330@qq.com' },
  { name: '', email: '419763500@qq.com' },
  { name: '', email: '424299903@qq.com' },
  { name: '', email: '42499903@qq.com' },
];
const COMPOSE_CONTACTS_WIDTH = 304;

async function setUiViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await waitForExpression(cdp, `window.innerWidth === ${width} && window.innerHeight === ${height}`);
}

async function installFixedComposeClock(cdp) {
  const source = `(() => {
    const NativeDate = window.Date;
    const fixedTime = NativeDate.parse('2026-08-26T11:05:00+08:00');
    class BetterEmailFixedDate extends NativeDate {
      constructor(...args) {
        if (args.length === 0) super(fixedTime);
        else if (args.length === 1) super(args[0]);
        else super(...args);
      }
      static now() { return fixedTime; }
    }
    window.Date = BetterEmailFixedDate;
    return new window.Date().toISOString();
  })()`;
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
  await evalInPage(cdp, source);
}

async function seedComposeReferenceContacts(cdp) {
  return withStep('seedComposeReferenceContacts', async () => {
    await clickButton(cdp, '设置', "document.querySelector('.sidebar-footer')");
    await waitForExpression(cdp, "document.querySelector('.settings-modal')");
    await openSettingsSection(cdp, '联系人', 'contacts', '.settings-page[data-settings-page="contacts"]');
    await openSettingsAccountSwitcherMenu(cdp, '[data-context-item="account-scope-1"]');
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-1\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-header-account-switcher[data-account-scope=\"1\"]') && document.querySelector('.settings-page[data-settings-page=\"contacts\"] .contact-primary-actions')");
    await waitForExpression(cdp, "document.querySelectorAll('.settings-page[data-settings-page=\"contacts\"] .contact-tool-row').length === 0");

    for (const contact of composeReferenceContacts) {
      await openContactCreateDialog(cdp);
      await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', contact.name);
      await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', contact.email);
      await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
      await waitForExpression(
        cdp,
        `[...document.querySelectorAll('.settings-page[data-settings-page="contacts"] .contact-tool-row')].some((row) => row.innerText.includes(${JSON.stringify(contact.email)}))`,
      );
    }

    await waitForExpression(
      cdp,
      `document.querySelectorAll('.settings-page[data-settings-page="contacts"] .contact-tool-row').length === ${composeReferenceContacts.length}`,
    );
    await evalInPage(cdp, "document.querySelector('.settings-modal header button[aria-label=\"关闭设置\"]')?.click()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal')");
  });
}

async function commitComposeRecipient(cdp, value, displayName) {
  await evalInPage(cdp, "document.querySelector('.composer input[role=\"combobox\"]')?.focus()");
  await fillInput(cdp, '.composer input[role="combobox"]', value);
  await evalInPage(cdp, "document.querySelector('.composer input[role=\"combobox\"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))");
  await waitForExpression(
    cdp,
    `[...document.querySelectorAll('.composer-recipient-chip-copy')].some((item) => item.textContent.trim() === ${JSON.stringify(displayName)})`,
  );
}

async function composeLayoutSnapshot(cdp) {
  return evalInPage(cdp, `(() => {
    const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
    const composer = document.querySelector('.composer');
    const workspace = rect('.composer-workspace');
    const editor = rect('.composer-editor-pane');
    const contacts = rect('.composer-contacts-panel');
    const footer = rect('.composer footer');
    const quick = rect('.composer-footer-main .composer-quick-tools');
    const schedule = rect('.composer-schedule-status');
    const send = rect('.composer-send-split');
    const isVisible = (selector) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).display !== 'none' : false;
    };
    const field = (selector) => rect(selector)?.height ?? null;
    const noHorizontalScroll = document.documentElement.scrollWidth <= window.innerWidth + 1
      && document.body.scrollWidth <= window.innerWidth + 1;
    const noFooterOverlap = Boolean(quick && send)
      && (schedule ? quick.right <= schedule.left + 1 && schedule.right <= send.left + 1 : quick.right <= send.left + 1)
      && footer && quick.top >= footer.top - 1 && quick.bottom <= footer.bottom + 1
      && (!schedule || schedule.top >= footer.top - 1 && schedule.bottom <= footer.bottom + 1)
      && send.top >= footer.top - 1 && send.bottom <= footer.bottom + 1;
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      containerWidth: composer?.clientWidth ?? null,
      workspaceWidth: workspace?.width ?? null,
      editorWidth: editor?.width ?? null,
      contactsWidth: contacts?.width ?? null,
      contactsOverlay: document.querySelector('.composer-contacts-panel')?.getAttribute('aria-modal') === 'true',
      editorInert: Boolean(document.querySelector('.composer-editor-pane')?.closest('[inert]')),
      editorUncompressed: Boolean(editor && workspace && Math.abs(editor.width - workspace.width) <= 1),
      contactsWithinWorkspace: Boolean(contacts && workspace
        && contacts.left >= workspace.left - 1 && Math.abs(contacts.right - workspace.right) <= 1
        && Math.abs(contacts.top - workspace.top) <= 1 && Math.abs(contacts.bottom - workspace.bottom) <= 1),
      gap: workspace && editor && contacts ? contacts.left - editor.right : null,
      senderHeight: field('.composer-sender-context'),
      recipientHeight: field('.composer-recipient-field .composer-field-row'),
      subjectHeight: field('.composer-subject-field'),
      toolbarHeight: field('.composer-rich-toolbar'),
      bodyHeight: field('.composer-body-field'),
      footerHeight: footer?.height ?? null,
      contactsRowHeight: field('.composer-contact-row'),
      contactsFooterHeight: field('.composer-contacts-footer') ?? 0,
      scheduleWidth: schedule?.width ?? null,
      sendWidth: send?.width ?? null,
      noHorizontalScroll,
      noFooterOverlap,
      noContactSelectionUI: !document.querySelector('.composer-contacts-footer, .composer-contact-select, .composer-contact-batch, .composer-contact-target-menu'),
      compactSchedule: isVisible('.composer-schedule-label-compact'),
      compactSend: isVisible('.composer-send-label-compact'),
      fullSchedule: isVisible('.composer-schedule-label-full'),
      fullSend: isVisible('.composer-send-label-full'),
      connectedPanes: Boolean(editor && contacts && Math.abs(contacts.left - editor.right) <= 1),
    };
  })()`);
}

function assertComposeContactsLayout(snapshot, label) {
  const compact = snapshot.containerWidth < 900;
  const correctMode = compact
    ? snapshot.contactsOverlay && snapshot.editorInert && snapshot.editorUncompressed
      && Math.abs(snapshot.contactsWidth - Math.min(360, snapshot.workspaceWidth)) <= 2
    : !snapshot.contactsOverlay && !snapshot.editorInert && snapshot.connectedPanes
      && Math.abs(snapshot.contactsWidth - COMPOSE_CONTACTS_WIDTH) <= 2
      && snapshot.editorWidth >= 590;
  if (!correctMode || !snapshot.contactsWithinWorkspace || !snapshot.noHorizontalScroll
    || !snapshot.noFooterOverlap || !snapshot.noContactSelectionUI || snapshot.footerHeight > 68) {
    throw new Error(`${label} compose contacts contract failed: ${JSON.stringify(snapshot)}`);
  }
}

async function openComposeContacts(cdp) {
  await evalInPage(cdp, `(() => {
    const toggle = document.querySelector('.composer .composer-contact-toggle');
    if (!toggle) throw new Error('Composer contacts toggle not found');
    if (toggle.getAttribute('aria-pressed') === 'false') { toggle.focus(); toggle.click(); }
  })()`);
  await waitForExpression(cdp, "document.querySelector('.composer-contacts-panel') && document.querySelector('.composer-contact-toggle[aria-pressed=\"true\"]')");
}

async function closeComposeContacts(cdp) {
  await evalInPage(cdp, "document.querySelector('.composer-contacts-close')?.click()");
  await waitForExpression(cdp, "!document.querySelector('.composer-contacts-panel') && !document.querySelector('.composer-editor-pane')?.closest('[inert]') && document.querySelector('.composer-contact-toggle[aria-pressed=\"false\"]')");
  await waitForExpression(cdp, "document.querySelector('.composer')?.contains(document.activeElement)");
}

async function captureComposeReferenceFixture(cdp) {
  return withStep('captureComposeReferenceFixture', async () => {
    await setUiViewport(cdp, 1188, 769);
    await evalInPage(cdp, "localStorage.removeItem('better-email.composerAutosave'); localStorage.removeItem('swiftmail.composerAutosave'); location.reload()");
    await waitForExpression(cdp, "document.readyState === 'complete' && document.querySelector('.app-shell') && document.body.innerText.includes('Better Email') && [...document.querySelectorAll('button')].some((item) => item.textContent.includes('写邮件'))", 20_000);
    await waitForExpression(cdp, "!document.querySelector('.composer')");

    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.querySelector('.composer input[role=\"combobox\"]') && !document.querySelector('.composer-contacts-panel')");
    await openComposeContacts(cdp);
    await waitForExpression(cdp, "!document.body.innerText.includes('未输入内容')");
    const emptySnapshot = await composeLayoutSnapshot(cdp);
    assertComposeContactsLayout(emptySnapshot, 'Empty');
    await captureScreenshot(cdp, 'compose-final-empty-contacts-1188');
    await closeComposeContacts(cdp);
    await evalInPage(cdp, "document.querySelector('.composer input[role=\"combobox\"]')?.focus()");
    const focusSnapshot = await evalInPage(cdp, `(() => {
      const input = document.querySelector('.composer input[role="combobox"]');
      const row = input?.closest('.composer-field-row');
      return {
        inputOutline: input ? getComputedStyle(input).outlineStyle : null,
        rowShadow: row ? getComputedStyle(row).boxShadow : null,
      };
    })()`);
    if (focusSnapshot.inputOutline !== 'none' || focusSnapshot.rowShadow === 'none') {
      throw new Error(`Recipient focus contract failed: ${JSON.stringify(focusSnapshot)}`);
    }
    await captureScreenshot(cdp, 'compose-final-empty-1188');
    await closeComposer(cdp);

    await seedComposeReferenceContacts(cdp);
    await installFixedComposeClock(cdp);
    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.querySelector('.composer input[role=\"combobox\"]')");
    await openComposeContacts(cdp);
    await waitForExpression(cdp, "document.querySelector('.composer-contacts-panel .composer-contact-row') && document.querySelectorAll('.composer-contacts-panel .composer-contact-row').length === 7");
    await closeComposeContacts(cdp);
    await commitComposeRecipient(cdp, '崔栗嘉 <lij140@chinatelecom.cn>', '崔栗嘉');
    await commitComposeRecipient(cdp, '代琴 <daiqin@chinatelecom.cn>', '代琴');
    await openComposeContacts(cdp);
    await waitForExpression(cdp, "[...document.querySelectorAll('.composer-contact-row')].some((row) => row.innerText.includes('李俊（东华）') && row.innerText.includes('已添加'))");
    await closeComposeContacts(cdp);
    await waitForExpression(cdp, "!document.querySelector('.composer-richtext-body')?.textContent?.trim() && !document.querySelector('.composer textarea[placeholder=\"正文\"]')?.value?.trim()");
    await waitForExpression(cdp, "document.querySelector('.composer-autosave-status')?.textContent.includes('已在本机暂存') && document.querySelector('.composer-autosave-status')?.title.includes('11:05')", 12_000);

    await evalInPage(cdp, "document.querySelector('.composer-send-menu-trigger')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-send-menu')");
    await clickButton(cdp, '定时发送…', "document.querySelector('.composer-send-menu')");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-picker-popover')");
    await captureScreenshot(cdp, 'compose-reference-schedule-menu');
    await evalInPage(cdp, "document.querySelector('.composer-schedule-picker-popover [role=\"gridcell\"][aria-label=\"2026年8月28日\"]')?.click()");
    await evalInPage(cdp, "document.querySelector('.composer-schedule-picker-popover [role=\"combobox\"][aria-label=\"小时\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-time-options')");
    await clickButton(cdp, '09', "document.querySelector('.composer-schedule-time-options')");
    await evalInPage(cdp, "document.querySelector('.composer-schedule-picker-popover [role=\"combobox\"][aria-label=\"分钟\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-time-options')");
    await clickButton(cdp, '00', "document.querySelector('.composer-schedule-time-options')");
    await clickButton(cdp, '确定', "document.querySelector('.composer-schedule-picker-popover')");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-status') && document.querySelector('.composer-schedule-picker-trigger')?.innerText.includes('8月28日 09:00')");
    await waitForExpression(cdp, "document.querySelector('.composer-autosave-status')?.textContent.includes('已在本机暂存') && document.querySelector('.composer-autosave-status')?.title.includes('11:05')", 12_000);

    await openComposeContacts(cdp);
    const compactSnapshot = await composeLayoutSnapshot(cdp);
    console.log(`[ui-smoke] compose-reference-1188 geometry ${JSON.stringify(compactSnapshot)}`);
    assertComposeContactsLayout(compactSnapshot, '1188 floating');
    if (!compactSnapshot.compactSchedule || !compactSnapshot.compactSend || compactSnapshot.fullSchedule || compactSnapshot.fullSend) {
      throw new Error(`1188 compose geometry contract failed: ${JSON.stringify(compactSnapshot)}`);
    }
    await captureScreenshot(cdp, 'compose-reference-state-1188');

    await evalInPage(cdp, "(() => { const row = [...document.querySelectorAll('.composer-contact-row')].find((item) => !item.classList.contains('is-added')); const action = row?.querySelector('.composer-contact-add:not(.is-added)'); if (!action) throw new Error('Contact row add action not found'); action.click(); })()");
    await waitForExpression(cdp, "document.querySelectorAll('.composer-contact-row.is-added').length >= 2");
    await waitForExpression(cdp, "!document.querySelector('.composer-contact-select, .composer-contact-batch, .composer-contact-target-menu, .composer-contacts-footer')");
    await captureScreenshot(cdp, 'compose-reference-contact-added');

    await closeComposeContacts(cdp);
    await evalInPage(cdp, "document.querySelector('.composer input[role=\"combobox\"]')?.focus()");
    await waitForExpression(cdp, "getComputedStyle(document.querySelector('.composer input[role=\"combobox\"]')).outlineStyle === 'none'");
    await captureScreenshot(cdp, 'compose-reference-recipient-focus');
    await evalInPage(cdp, "document.activeElement?.blur()");

    await setUiViewport(cdp, 1583, 994);
    await openComposeContacts(cdp);
    await sleep(120);
    const wideSnapshot = await composeLayoutSnapshot(cdp);
    console.log(`[ui-smoke] compose-reference-1583 geometry ${JSON.stringify(wideSnapshot)}`);
    assertComposeContactsLayout(wideSnapshot, '1583 floating');
    if (!wideSnapshot.fullSchedule || !wideSnapshot.fullSend || wideSnapshot.compactSchedule || wideSnapshot.compactSend) {
      throw new Error(`1583 compose geometry contract failed: ${JSON.stringify(wideSnapshot)}`);
    }

    for (const [width, height] of [[1024, 768], [1280, 800], [1440, 900]]) {
      await setUiViewport(cdp, width, height);
      await sleep(120);
      const intermediateSnapshot = await composeLayoutSnapshot(cdp);
      console.log(`[ui-smoke] compose-reference-${width} geometry ${JSON.stringify(intermediateSnapshot)}`);
      assertComposeContactsLayout(intermediateSnapshot, `${width} floating`);
    }

    await setUiViewport(cdp, 1583, 994);
    await sleep(120);
    await captureScreenshot(cdp, 'compose-reference-state-1583');
    await closeComposeContacts(cdp);
  });
}

async function main() {
  const vite = spawnLogged('npx', ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    env: { ...process.env, VITE_BETTER_EMAIL_UI_MOCK: '1', VITE_BETTER_EMAIL_SEED_MOCK_DATA: '1' },
  });
  const profileDir = mkdtempSync(join(tmpdir(), 'better-email-ui-smoke-'));
  let chrome;
  let cdp;
  try {
    startWatchdog();
    setStep('main: start smoke flow');
    await waitForHttp(url, 15_000, vite);
    const chromePath = await findChrome();
    const debugPort = port + 1000;
    chrome = spawnLogged(chromePath, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      url,
    ]);
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    cdp = await openCdp(debugPort, url);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "document.querySelector('.app-shell') && document.body.innerText.includes('Better Email')");

    if (process.env.BETTER_EMAIL_UI_NAVIGATION === '1') {
      await runNavigationQuality(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    if (process.env.BETTER_EMAIL_UI_WORKFLOW === '1') {
      await runWorkflowQuality(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, closeComposer, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    if (process.env.BETTER_EMAIL_UI_MOBILE_BACK === '1') {
      await runMobileComposerBackQuality(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    if (process.env.BETTER_EMAIL_UI_ATTACHMENTS === '1') {
      await runAttachmentQuality(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, closeComposer, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    if (process.env.BETTER_EMAIL_UI_MOTION === '1') {
      await runMotionQuality(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    if (process.env.BETTER_EMAIL_UI_QUALITY_MATRIX === '1') {
      await runQualityMatrix(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, closeComposer, openSettingsSection, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    if (process.env.BETTER_EMAIL_UI_EVIDENCE === '1') {
      await runEvidenceCapture(cdp, { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, url, captureDir });
      console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
      return;
    }
    await withStep('credential recovery lifecycle', () => testCredentialRecovery({
      cdp, evaluate: evalInPage, wait: waitForExpression, screenshot: captureScreenshot,
      fill: fillInput, click: clickButton, openAccountSwitcher: openAccountSwitcherMenu,
    }));

    await evalInPage(
      cdp,
      "localStorage.removeItem('better-email.appLayout.v2'); localStorage.setItem('swiftmail.appLayout.v2', JSON.stringify({ sidebar: 278, list: 422 })); location.reload()",
    );
    await waitForExpression(cdp, "(() => { const shell = document.querySelector('.app-shell'); if (!shell) return false; const style = getComputedStyle(shell); return style.getPropertyValue('--app-sidebar-width').trim() === '278px' && style.getPropertyValue('--app-list-width').trim() === '422px'; })()");
    await waitForExpression(cdp, "JSON.parse(localStorage.getItem('better-email.appLayout.v2')).sidebar === 278 && localStorage.getItem('swiftmail.appLayout.v2') === null");
    await evalInPage(
      cdp,
      "localStorage.setItem('better-email.appLayout.v2', JSON.stringify({ sidebar: 244, list: 388 })); location.reload()",
    );
    await waitForExpression(cdp, "(() => { const shell = document.querySelector('.app-shell'); if (!shell) return false; const style = getComputedStyle(shell); return style.getPropertyValue('--app-sidebar-width').trim() === '244px' && style.getPropertyValue('--app-list-width').trim() === '388px'; })()");

    await withStep('Fresh-boot header geometry, narrow panes, long input and enlarged text', () => testInitialHeaderLayout({
      cdp, evaluate: evalInPage, wait: waitForExpression, viewport: setUiViewport, screenshot: captureScreenshot,
    }));

    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length <= 40 && document.querySelectorAll('.message-card').length > 5 && document.body.innerText.includes('已显示 40 封') && document.body.innerText.includes('加载更多')");
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 780,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 430 && document.querySelector('.app-shell.is-mobile-app .mobile-message-list-panel')");
    await waitForExpression(cdp, "(() => { const list = document.querySelector('.mobile-message-list-panel .message-list'); return list && list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY === 'auto' && getComputedStyle(list).touchAction === 'pan-y'; })()");
    await evalInPage(cdp, "(() => { const list = document.querySelector('.mobile-message-list-panel .message-list'); if (!list) throw new Error('Mobile message list not found'); list.scrollTop = Math.min(240, list.scrollHeight - list.clientHeight); list.dispatchEvent(new Event('scroll', { bubbles: true })); })()");
    await waitForExpression(cdp, "document.querySelector('.mobile-message-list-panel .message-list')?.scrollTop > 0");
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-actions .mobile-header-icon[aria-label=\"搜索邮件\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-inbox-header--search') && window.history.state?.betterEmailSearch");
    await fillInput(cdp, '.mobile-search-form input[aria-label="搜索邮件"]', 'invoice');
    await evalInPage(cdp, "document.querySelector('.mobile-search-form')?.requestSubmit()");
    await waitForExpression(cdp, "document.querySelector('.mobile-search-form input[aria-label=\"搜索邮件\"]')?.value === 'invoice'");
    await evalInPage(cdp, "document.querySelector('.mobile-search-clear')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-search-form input[aria-label=\"搜索邮件\"]')?.value === ''");
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-header--search .mobile-header-icon[aria-label=\"关闭搜索\"]')?.click()");
    await waitForExpression(cdp, "!document.querySelector('.mobile-inbox-header--search') && !window.history.state?.betterEmailSearch");
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-actions .mobile-header-icon[aria-label=\"搜索邮件\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-inbox-header--search input[aria-label=\"搜索邮件\"]')?.value === ''");
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-header--search .mobile-header-icon[aria-label=\"关闭搜索\"]')?.click()");
    await waitForExpression(cdp, "!document.querySelector('.mobile-inbox-header--search')");
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-header .mobile-header-icon[aria-label=\"打开邮箱导航\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-sheet')");
    await waitForExpression(cdp, "(() => { const scroll = document.querySelector('.mobile-mailbox-scroll'); return scroll && getComputedStyle(scroll).overflowY === 'auto'; })()");
    await evalInPage(cdp, "document.querySelector('.mobile-mailbox-footer button')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer') && !document.querySelector('.mobile-mailbox-sheet')");
    await waitForExpression(cdp, "document.querySelector('.composer .composer-contact-toggle[aria-label=\"切换联系人面板\"][aria-pressed=\"false\"]')");
    await evalInPage(cdp, "document.querySelector('.composer .composer-contact-toggle')?.click()");
    await waitForExpression(cdp, "(() => { const panel = document.querySelector('.composer-contacts-panel'); return panel && getComputedStyle(panel).display !== 'none'; })()");
    await evalInPage(cdp, "document.querySelector('.composer-contacts-panel .composer-contacts-close')?.click()");
    await waitForExpression(cdp, "!document.querySelector('.composer-contacts-panel')");
    await closeComposer(cdp);
    await evalInPage(cdp, "document.querySelector('.mobile-message-list-panel .message-card-main')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-reader-surface > .reader-panel')");
    await waitForExpression(cdp, "(() => { const panel = document.querySelector('.mobile-reader-surface > .reader-panel'); return panel && getComputedStyle(panel).overflowY === 'auto' && getComputedStyle(panel).touchAction === 'pan-y'; })()");
    await evalInPage(cdp, "document.querySelector('[data-narrow-reader-back]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-message-list-panel') && !document.querySelector('.mobile-reader-surface')");
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-header .mobile-header-icon[aria-label=\"打开邮箱导航\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-sheet')");
    await clickButton(cdp, '设置', "document.querySelector('.mobile-mailbox-footer')");
    await waitForExpression(cdp, "document.querySelector('.mobile-settings-root') && window.history.state?.betterEmailScreen === 'settings' && !document.querySelector('.settings-modal')");
    await waitForExpression(cdp, "(() => { const scroll = document.querySelector('.mobile-settings-scroll'); return scroll && getComputedStyle(scroll).overflowY === 'auto'; })()");
    await evalInPage(cdp, "[...document.querySelectorAll('.mobile-settings-row')].find((item) => item.querySelector('strong')?.textContent.trim() === '效率工具')?.click()");
    await waitForExpression(cdp, "document.querySelector('.settings-modal[data-ui=\"settings-app\"]') && document.querySelector('.settings-page[data-settings-page=\"tools\"]') && window.history.state?.betterEmailSettingsSection === 'tools'");
    await waitForExpression(cdp, "[...document.querySelectorAll('.settings-destination-list button')].some((item) => item.querySelector('strong')?.textContent.trim() === '联系人')");
    await evalInPage(cdp, "[...document.querySelectorAll('.settings-destination-list button')].find((item) => item.querySelector('strong')?.textContent.trim() === '联系人')?.click()");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"contacts\"]') && window.history.state?.betterEmailSettingsSection === 'contacts' && document.querySelector('.settings-mobile-back[aria-label=\"返回效率工具\"]')");
    await evalInPage(cdp, "document.querySelector('.settings-mobile-back')?.click()");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"tools\"]') && window.history.state?.betterEmailSettingsSection === 'tools'");
    await evalInPage(cdp, "document.querySelector('.settings-mobile-back')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-settings-root') && !document.querySelector('.settings-modal') && window.history.state?.betterEmailScreen === 'settings' && !window.history.state?.betterEmailSettingsSection");
    await evalInPage(cdp, "document.querySelector('.mobile-settings-header .mobile-header-icon[aria-label=\"返回邮箱\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-sheet') && window.history.state?.betterEmailScreen === 'mailbox'");
    await evalInPage(cdp, "document.querySelector('.mobile-mailbox-sheet .mobile-header-icon[aria-label=\"关闭邮箱导航\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-message-list-panel') && window.history.state?.betterEmailScreen === 'mail'");
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 1440 && !document.querySelector('.app-shell.is-mobile-app')");
    await clickButton(cdp, '加载更多', "document.querySelector('.message-list-footer')");
    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length < 50 && document.body.innerText.includes('已显示 50 封') && document.body.innerText.includes('已到底')");
    await waitForExpression(cdp, "document.body.innerText.includes('远程图片已拦截')");
    await clickButton(cdp, '远程图片已拦截', "document.querySelector('.reader-warning-panel')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.reader-warning-panel button')].some((item) => item.textContent.includes('显示图片')) && [...document.querySelectorAll('.reader-warning-panel button')].some((item) => item.textContent.includes('信任发件人')) && [...document.querySelectorAll('.reader-warning-panel button')].some((item) => item.textContent.includes('查看链接')) && document.body.innerText.includes('图片未自动加载，网页链接也保持隐藏，以减少追踪和误触。')");
    await clickButton(cdp, '查看链接', "document.querySelector('.reader-warning-panel')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.reader-warning-panel button')].some((item) => item.textContent.includes('隐藏链接'))");
    const checks = [true, true, true];
    const initialLayout = await evalInPage(
      cdp,
      `(() => {
        const shell = document.querySelector('.app-shell');
        if (!shell) throw new Error('Initial app layout was not rendered');
        const style = getComputedStyle(shell);
        const sidebar = Number.parseFloat(style.getPropertyValue('--app-sidebar-width'));
        const list = Number.parseFloat(style.getPropertyValue('--app-list-width'));
        if (!Number.isFinite(sidebar) || !Number.isFinite(list)) {
          throw new Error('Initial app layout widths were not resolved');
        }
        return { sidebar, list };
      })()`,
    );
    const expectedSidebar = Math.min(280, Math.max(220, initialLayout.sidebar + 34));
    const expectedList = Math.min(680, Math.max(360, initialLayout.list - 44));

    await dragElement(cdp, '.sidebar-resizer', 34);
    await waitForExpression(cdp, `getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--app-sidebar-width').trim() === '${expectedSidebar}px'`);
    await waitForExpression(cdp, `JSON.parse(localStorage.getItem('better-email.appLayout.v2')).sidebar === ${expectedSidebar}`);
    await dragElement(cdp, '.list-resizer', -44);
    await waitForExpression(cdp, `getComputedStyle(document.querySelector('.app-shell')).getPropertyValue('--app-list-width').trim() === '${expectedList}px'`);
    await waitForExpression(cdp, `JSON.parse(localStorage.getItem('better-email.appLayout.v2')).list === ${expectedList}`);
    // 布局拖拽结果在页面重载后仍被应用并持久化（不再依赖已删除的重置布局控件）。
    const layoutReloadOrigin = await evalInPage(cdp, 'performance.timeOrigin');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitForExpression(
      cdp,
      `performance.timeOrigin !== ${layoutReloadOrigin} && document.querySelector('.app-shell') && !document.querySelector('.mailbox-load-state') && document.querySelector('.message-card') && JSON.parse(localStorage.getItem('better-email.appLayout.v2')).sidebar === ${expectedSidebar} && JSON.parse(localStorage.getItem('better-email.appLayout.v2')).list === ${expectedList}`,
    );
    await waitForExpression(
      cdp,
      `(() => { const style = getComputedStyle(document.querySelector('.app-shell')); return style.getPropertyValue('--app-sidebar-width').trim() === '${expectedSidebar}px' && style.getPropertyValue('--app-list-width').trim() === '${expectedList}px'; })()`,
    );
    await waitForExpression(cdp, "(() => { const mark = document.querySelector('.brand-mark'); return mark && (mark.tagName === 'IMG' ? (mark.getAttribute('alt') !== null && mark.complete) : (mark.textContent ?? '').trim().length > 0); })()");
    await waitForExpression(cdp, "document.querySelector('.account-switcher-trigger') && !document.querySelector('.account-switcher select')");
    await waitForExpression(cdp, "(() => { const sidebar = document.querySelector('.sidebar')?.getBoundingClientRect(); const list = document.querySelector('.primary-folder-list')?.getBoundingClientRect(); return sidebar && list && list.left >= sidebar.left && list.right <= sidebar.right + 1; })()");
    await clickFolderContextMenuItem(cdp, 'spam', '固定到常用邮箱');
    await waitForExpression(cdp, "document.body.innerText.includes('已固定到常用邮箱：垃圾邮件') && document.querySelector('.primary-folder-list .folder[data-folder-role=\"spam\"][data-favorite=\"true\"]') && JSON.parse(localStorage.getItem('better-email.favoriteFolderKeys.v1')).includes('virtual:spam')");
    const favoriteReloadOrigin = await evalInPage(cdp, 'performance.timeOrigin');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitForExpression(cdp, `performance.timeOrigin !== ${favoriteReloadOrigin} && document.querySelector('.app-shell') && document.querySelector('.primary-folder-list .folder[data-folder-role="spam"][data-favorite="true"]')`);
    await waitForExpression(cdp, "document.querySelector('.primary-folder-list .folder[data-folder-role=\"spam\"]')");
    await openFolderContextMenu(cdp, 'spam', '从常用邮箱移除');
    await clickFolderContextMenuItem(cdp, 'spam', '从常用邮箱移除');
    await waitForExpression(cdp, "document.body.innerText.includes('已从常用邮箱移除：垃圾邮件') && document.querySelector('.primary-folder-list .folder[data-folder-role=\"spam\"]') && !JSON.parse(localStorage.getItem('better-email.favoriteFolderKeys.v1')).includes('virtual:spam')");

    await evalInPage(
      cdp,
      "(() => { const folder = [...document.querySelectorAll('.folder')].find((item) => item.getAttribute('data-folder-role') === 'inbox'); if (!folder) throw new Error('Inbox folder target not found'); const main = folder.querySelector('.folder-main') ?? folder; main.click(); })()",
    );
    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length > 0");
    await evalInPage(
      cdp,
      `(async () => {
        const deadline = Date.now() + 5000;
        let last = null;
        while (Date.now() < deadline) {
          const badge = Number(document.querySelector('.folder[data-folder-role="inbox"] .badge')?.textContent || 0);
          if (last !== null && badge === last) return;
          last = badge;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      })()`,
    );
    await evalInPage(
      cdp,
      `(async () => {
        const folder = document.querySelector('.primary-folder-list .folder[data-folder-role="inbox"]')
          ?? [...document.querySelectorAll('.folder')].find((item) => item.getAttribute('data-folder-role') === 'inbox');
        if (!folder) throw new Error('Inbox folder target not found');
        const badge = folder.querySelector('.badge');
        const unreadCard = document.querySelector('.message-card.is-unread');
        if (unreadCard && badge && Number(badge.textContent) > 0) return;
        const card = document.querySelector('.message-card:not(.is-unread)') ?? document.querySelector('.message-card');
        if (!card) throw new Error('Inbox unread setup target not found');
        card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320, button: 2 }));
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const menu = document.querySelector('.context-menu:not([aria-hidden=true])');
          const button = menu && [...menu.querySelectorAll('button')].find((item) => item.textContent.includes('标为未读'));
          if (button) { button.click(); return; }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Inbox unread setup target not found: mark-unread context action did not appear');
      })()`,
    );
    await waitForExpression(cdp, "Number(document.querySelector('.folder[data-folder-role=\"inbox\"] .badge')?.textContent || 0) > 0 && document.querySelector('.message-card.is-unread')", 15_000);
    await evalInPage(
      cdp,
      "(() => { const card = document.querySelector('.message-card.is-unread'); if (!card) throw new Error('Unread auto-read target not found'); window.__autoReadMessageId = card.dataset.messageId; window.__autoReadCardCountBefore = document.querySelectorAll('.message-card').length; const target = card.querySelector('.message-card-main') ?? card; target.click(); })()",
    );
    await waitForExpression(
      cdp,
      "(() => { const messageId = String(window.__autoReadMessageId || ''); const card = [...document.querySelectorAll('.message-card')].find((item) => item.dataset.messageId === messageId); return card && document.querySelectorAll('.message-card').length === window.__autoReadCardCountBefore && card.classList.contains('is-read') && !card.querySelector('.message-unread-dot'); })()",
      10_000,
    );
    await evalInPage(
      cdp,
      `(async () => {
        const messageId = String(window.__autoReadMessageId || '');
        const card = [...document.querySelectorAll('.message-card')].find((item) => item.dataset.messageId === messageId);
        if (!card) throw new Error('Auto-read card not found for mark-unread');
        card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320, button: 2 }));
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const menu = document.querySelector('.context-menu:not([aria-hidden=true])');
          const button = menu && [...menu.querySelectorAll('button')].find((item) => item.textContent.includes('标为未读'));
          if (button) { button.click(); return; }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Mark unread button not found');
      })()`,
    );
    await waitForExpression(cdp, "Number(document.querySelector('.primary-folder-list .folder[data-folder-role=\"inbox\"] .badge')?.textContent || 0) > 0");
    await evalInPage(cdp, "(() => { if (document.querySelectorAll('.global-search-box input').length !== 1 || document.querySelector('.message-list-panel .search-box')) throw new Error('Global search must render exactly once in the titlebar'); })()");
    await openDetails(cdp, '.filter-menu');
    await clickButton(cdp, '未读', "document.querySelector('.filter-menu')");
    await waitForExpression(cdp, "document.querySelector('.filter-menu summary')?.textContent.includes('未读') && document.querySelector('.message-card.is-unread')");
    await openDetails(cdp, '.sort-menu');
    await clickButton(cdp, '最早优先', "document.querySelector('.sort-menu')");
    await waitForExpression(cdp, "document.querySelector('.sort-menu summary')?.textContent.includes('排序') && document.querySelector('.sort-menu [aria-checked=\"true\"]')?.textContent.includes('最早优先')");
    await evalInPage(
      cdp,
      "(() => { const badge = document.querySelector('.primary-folder-list .folder[data-folder-role=\"inbox\"] .badge'); if (!badge || Number(badge.textContent) <= 0) throw new Error('Inbox unread folder target not found'); window.__folderUnreadBefore = Number(badge.textContent); })()",
    );
    await clickFolderContextMenuItem(cdp, 'inbox', '全部标为已读');
    await waitForExpression(cdp, "document.body.innerText.includes(`已将 ${window.__folderUnreadBefore} 封邮件标为已读`) && !document.querySelector('.primary-folder-list .folder[data-folder-role=\"inbox\"] .badge')");
    await openDetails(cdp, '.filter-menu');
    await clickButton(cdp, '全部', "document.querySelector('.filter-menu')");
    await waitForExpression(cdp, "document.querySelector('.filter-menu summary')?.textContent.includes('全部') && !document.querySelector('.view-menu') && document.body.innerText.includes('已显示')");
    await openDetails(cdp, '.sort-menu');
    await clickButton(cdp, '最新优先', "document.querySelector('.sort-menu')");
    await waitForExpression(cdp, "document.querySelector('.sort-menu summary')?.textContent.includes('排序') && document.querySelector('.sort-menu [aria-checked=\"true\"]')?.textContent.includes('最新优先')");
    // The checked sort option commits before its list refresh. Wait for that
    // view, then use the same real-pointer folder gesture as the other folder
    // commands; a transient menu can close between separate presence/click calls.
    await waitForExpression(cdp, "!document.querySelector('.mailbox-load-state') && document.querySelector('.message-card')");
    await clickFolderContextMenuItem(cdp, 'trash', '清空废纸篓');
    await waitForExpression(cdp, "document.querySelector('.dialog-card') && document.querySelector('.dialog-card')?.innerText.includes('永久删除')");
    await clickButton(cdp, '清空废纸篓', "document.querySelector('.dialog-card')");
    await waitForExpression(cdp, "document.body.innerText.includes('已清空废纸篓：本地永久删除 1 封') && document.body.innerText.includes('远端成功 1 封')");

    await clickButton(cdp, '快捷键');
    await waitForExpression(cdp, "document.querySelector('.shortcut-modal') && document.body.innerText.includes('高频邮件操作') && document.body.innerText.includes('快速搜索') && document.body.innerText.includes('选择当前列表全部邮件') && document.body.innerText.includes('撤销上一步邮件操作')");
    await clickButton(cdp, '关闭', "document.querySelector('.shortcut-modal')");
    await waitForExpression(cdp, "!document.querySelector('.shortcut-modal')");
    await evalInPage(cdp, "window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }))");
    await waitForExpression(cdp, "document.querySelector('.shortcut-modal') && document.body.innerText.includes('回复全部') && document.body.innerText.includes('移到废纸篓')");
    await evalInPage(cdp, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await waitForExpression(cdp, "!document.querySelector('.shortcut-modal')");
    await clickButton(cdp, '会话', "document.querySelector('.list-control-actions')");
    await waitForExpression(cdp, "document.querySelector('.thread-list') && document.querySelectorAll('.thread-card').length >= 1");
    await clickButton(cdp, '邮件', "document.querySelector('.list-control-actions')");
    await waitForExpression(cdp, "document.querySelector('.message-list') && document.querySelectorAll('.message-card').length >= 1");

    await fillInput(cdp, '.search-box input', 'Quarterly');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    await waitForExpression(cdp, "document.body.innerText.includes('Quarterly update')");

    await fillInput(cdp, '.search-box input', 'filename:security-checklist.pdf');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    await waitForExpression(cdp, "document.body.innerText.includes('安全检查清单')");
    await evalInPage(cdp, "document.querySelector('.search-clear-button').click()");
    await waitForExpression(cdp, "document.querySelector('.search-box input').value === '' && document.querySelectorAll('.message-card').length >= 2 && document.body.innerText.includes('已清空搜索')");
    await fillInput(cdp, '.search-box input', 'Current account archive search sample');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    // This archive message was already absent before submitting. Wait for the
    // new empty result, so a pending list/reader layout cannot dismiss the menu.
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('已搜索：Current account archive search sample') && !document.querySelector('.mailbox-load-state') && document.querySelector('.mailbox-empty-state')?.textContent.includes('没有匹配邮件') && document.querySelectorAll('.message-card').length === 0");
    const openSearchScopeMenu = async () => {
      const point = await evalInPage(cdp, `(() => {
        const summary = document.querySelector('.search-scope-menu > summary');
        if (!summary) throw new Error('Search scope trigger not found');
        const rect = summary.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()`);
      for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) {
        await cdp.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', buttons, clickCount: 1 });
      }
    };
    await openSearchScopeMenu();
    await waitForExpression(cdp, "document.querySelector('.search-scope-menu[open]') && document.querySelector('.search-scope-menu').innerText.includes('当前文件夹') && document.querySelector('.search-scope-menu').innerText.includes('当前账号') && document.querySelector('.search-scope-menu').innerText.includes('全部账号')");
    await clickButton(cdp, '当前账号', "document.querySelector('.search-scope-menu')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Current account archive search sample')) && document.querySelector('.search-scope-menu summary')?.getAttribute('aria-label') === '搜索范围：demo@better-email.local'");
    await openSearchScopeMenu();
    await waitForExpression(cdp, "document.querySelector('.search-scope-menu[open] [data-floating-menu-panel]')?.matches(':popover-open')");
    await clickButton(cdp, '全部账号', "document.querySelector('.search-scope-menu')");
    await fillInput(cdp, '.search-box input', 'Global account search sample');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Global account search sample')) && document.querySelector('.search-scope-menu summary')?.getAttribute('aria-label') === '搜索范围：全部已同步邮箱'");
    await evalInPage(cdp, "document.querySelector('.search-clear-button').click()");
    await waitForExpression(cdp, "document.querySelector('.search-box input').value === '' && document.querySelector('.search-scope-menu summary')?.textContent.includes('文件夹') && !document.querySelector('.mailbox-load-state')");
    await evalInPage(cdp, "document.querySelector('.message-list').scrollTop = 0");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单'))");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('安全检查清单')).click()");
    await evalInPage(cdp, "document.querySelector('.reader-more-menu > summary').click()");
    await clickButton(cdp, '取消星标', "document.querySelector('.reader-more-menu')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.innerText.includes('远端 \\\\Flagged 状态已同步')");
    await fillInput(cdp, '.search-box input', 'Quarterly');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    await waitForExpression(cdp, "document.body.innerText.includes('Quarterly update')");
    await openDetails(cdp, '.sidebar-tools');
    await fillInput(cdp, '.saved-search-form input', '季度更新');
    await clickButton(cdp, '保存', "document.querySelector('.saved-search-form')");
    await waitForExpression(cdp, "document.body.innerText.includes('已保存搜索：季度更新') && document.body.innerText.includes('季度更新')");
    await fillInput(cdp, '.search-box input', '安全');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    await waitForExpression(cdp, "document.body.innerText.includes('安全检查清单')");
    await clickButton(cdp, '季度更新', "document.querySelector('.saved-search-list')");
    await waitForExpression(cdp, "document.querySelector('.search-box input').value === 'Quarterly' && document.body.innerText.includes('Quarterly update') && document.body.innerText.includes('已运行保存搜索：季度更新')");
    await waitForExpression(cdp, "!document.querySelector('.contact-center') && !document.body.innerText.includes('搜索联系人')");
    // 联系人属于具体邮箱账号，进入联系人前先离开统一邮箱范围。
    await openAccountSwitcherMenu(cdp, '[data-context-item="account-scope-1"]');
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-1\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.account-switcher[data-account-scope=\"1\"]')");
    await clickButton(cdp, '设置', "document.querySelector('.sidebar-footer')");
    await waitForExpression(cdp, "document.querySelector('.settings-modal') && document.querySelector('.settings-nav')");
    await openSettingsSection(cdp, '联系人', 'contacts', '.settings-page[data-settings-page="contacts"]');
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"contacts\"]')?.innerText.includes('暂无联系人')");
    await openContactCreateDialog(cdp);
    await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Ada');
    await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'ada@example.com');
    await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已新增：Ada') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('ada@example.com'))");
    await openContactCreateDialog(cdp);
    await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Security Team');
    await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'security@example.com');
    await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已新增：Security Team') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('security@example.com'))");
    await clickButton(cdp, '编辑', "[...document.querySelectorAll('.contact-tool-row')].find((row) => row.innerText.includes('security@example.com'))");
    await waitForExpression(cdp, "document.querySelector('.settings-modal') && document.querySelector('.contact-edit-form')");
    await clickButton(cdp, '取消', "document.querySelector('.contact-edit-form')");
    await waitForExpression(cdp, "!document.querySelector('.contact-edit-form')");
    await evalInPage(cdp, "(() => { const button = document.querySelector('.settings-modal header button[aria-label=\"关闭设置\"]') ?? [...document.querySelectorAll('.settings-modal header button')].find((item) => item.textContent.includes('关闭')); if (!button) throw new Error('Settings close button not found'); button.click(); })()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal')");
    await fillInput(cdp, '.search-box input', '');
    await evalInPage(cdp, "document.querySelector('.search-box').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));");
    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length >= 2");

    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.querySelector('.composer input[role=\"combobox\"]')");
    await fillInput(cdp, '.composer input[role="combobox"]', 'ada@example.com');
    await waitForExpression(cdp, "document.querySelector('.composer input[role=\"combobox\"]').value.includes('ada@example.com')");
    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.querySelectorAll('.composer').length === 1 && document.querySelector('.composer input[role=\"combobox\"]').value.includes('ada@example.com') && document.activeElement?.closest('.composer')");
    await closeComposer(cdp);

    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.body.innerText.includes('新邮件') && (document.querySelector('.composer textarea') || document.querySelector('.composer-richtext-body'))");
    const recipientHoverBaseline = await evalInPage(cdp, `(() => {
      const rows = [...document.querySelectorAll('.composer .composer-recipient-field .composer-field-row')];
      return rows.map((row) => {
        const input = row.querySelector('input');
        const rect = row.getBoundingClientRect();
        const inputRect = input?.getBoundingClientRect();
        return {
          label: row.querySelector('span')?.textContent?.trim(),
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          height: rect.height,
          inputHeight: inputRect?.height,
        };
      });
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 });
    for (const row of recipientHoverBaseline ?? []) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row.x, y: row.y });
      await sleep(40);
      const hovered = await evalInPage(cdp, `(() => {
        const row = [...document.querySelectorAll('.composer .composer-recipient-field .composer-field-row')]
          .find((item) => item.querySelector('span')?.textContent?.trim() === ${JSON.stringify(row.label)});
        if (!row) return null;
        const input = row.querySelector('input');
        const rect = row.getBoundingClientRect();
        const inputRect = input?.getBoundingClientRect();
        return {
          height: rect.height,
          inputHeight: inputRect?.height,
          hovered: row.matches(':hover'),
        };
      })()`);
      if (!hovered?.hovered || hovered.height !== row.height || hovered.inputHeight !== row.inputHeight) {
        throw new Error(`Recipient row geometry changed on hover: ${JSON.stringify({ before: row, after: hovered })}`);
      }
    }
    await evalInPage(cdp, `(() => {
      const button = document.querySelector('.composer header button[aria-label="收起写信"]');
      if (!button) throw new Error('Composer minimize button not found');
      button.click();
    })()`);
    await waitForExpression(cdp, "document.querySelector('.composer-minimized') && document.body.innerText.includes('展开')");
    await evalInPage(cdp, `(() => {
      const button = document.querySelector('.composer-minimized button[aria-label="展开写信窗口"]');
      if (!button) throw new Error('Composer restore button not found');
      button.click();
    })()`);
    await waitForExpression(cdp, "document.querySelector('.composer textarea') || document.querySelector('.composer-richtext-body')");
    await waitForExpression(cdp, "!document.querySelector('.composer-advanced') && !document.querySelector('.composer-advanced-popover')");
    await evalInPage(cdp, "document.querySelector('.composer input[role=\"combobox\"]').focus()");
    await fillInput(cdp, '.composer input[role="combobox"]', 'ada');
    await waitForExpression(cdp, "!document.querySelector('datalist') && [...document.querySelectorAll('.recipient-suggestions button')].some((item) => item.textContent.includes('ada@example.com')) && document.body.innerText.includes('匹配联系人')");
    await clickButton(cdp, 'Ada', "document.querySelector('.recipient-suggestions')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.composer-recipient-chip-copy')].some((item) => item.getAttribute('title') === 'ada@example.com')");
    await fillInput(cdp, '.composer input[aria-label="主题"]', 'Smoke Draft Flow');
    await fillComposerBody(cdp, '保存草稿路径验证');
    await waitForExpression(cdp, "JSON.parse(localStorage.getItem('better-email.composerAutosave')).draft.subject === 'Smoke Draft Flow' && (JSON.parse(localStorage.getItem('better-email.composerAutosave')).draft.body ?? '').includes('保存草稿路径验证') && document.body.innerText.includes('已在本机暂存')");
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitForExpression(cdp, "document.querySelector('.app-shell') && document.body.innerText.includes('Better Email')");
    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length >= 2");
    await clickButton(cdp, '设置', "document.querySelector('.sidebar-footer')");
    await waitForExpression(cdp, "document.querySelector('.settings-modal')");
    await openSettingsSection(cdp, '联系人', 'contacts', '.settings-page[data-settings-page="contacts"]');
    const contactsNeedComposeSeed = await evalInPage(cdp, "![...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('ada@example.com'))");
    if (contactsNeedComposeSeed) {
      await openContactCreateDialog(cdp);
      await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Ada');
      await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'ada@example.com');
      await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
      await waitForExpression(cdp, "[...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('ada@example.com'))");
      await openContactCreateDialog(cdp);
      await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Security Team');
      await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'security@example.com');
      await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
      await waitForExpression(cdp, "[...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('security@example.com'))");
    }
    await evalInPage(cdp, "document.querySelector('.settings-modal header button[aria-label=\"关闭设置\"]')?.click()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal')");
    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.querySelector('.composer input[aria-label=\"主题\"]').value === 'Smoke Draft Flow' && document.body.innerText.includes('已从恢复点还原邮件')");
    await waitForExpression(cdp, "(() => { const rich = document.querySelector('.composer-richtext-body'); if (rich) return (rich.textContent ?? '').includes('保存草稿路径验证'); const plain = document.querySelector('.composer textarea[placeholder=\"正文\"]'); return Boolean(plain && (plain.value ?? '').includes('保存草稿路径验证')); })()");
    await openComposeContacts(cdp);
    await waitForExpression(cdp, "document.querySelector('.composer.has-contacts-panel .composer-contacts-panel') && document.querySelector('.composer-contacts-search input')");
    await waitForExpression(cdp, "document.querySelector('.composer .composer-contact-toggle[aria-pressed=\"true\"]') && document.querySelector('.composer-contacts-panel .composer-contacts-close') && document.querySelector('.composer-contacts-tabs [role=\"tab\"][aria-selected=\"true\"]')");
    const composeGeometry = await evalInPage(cdp, `(() => {
      const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null;
      const editor = rect('.composer-editor-pane');
      const contacts = rect('.composer-contacts-panel');
      const sender = rect('.composer-sender-context');
      const recipient = rect('.composer-recipient-field .composer-field-row');
      const subject = rect('.composer-subject-field');
      const toolbar = rect('.composer-rich-toolbar');
      const body = rect('.composer-body-field');
      const footer = rect('.composer footer');
      const send = rect('.composer-send-split');
      const contactsFooter = rect('.composer-contacts-footer');
      const rows = [...document.querySelectorAll('.composer-contact-row')];
      const list = rect('.composer-contacts-list');
      const lastRow = rows.at(-1)?.getBoundingClientRect() ?? null;
      const within = (value, min, max) => value != null && value >= min && value <= max;
      return {
        rightPanelWidth: contacts?.width,
        senderHeight: sender?.height,
        recipientHeight: recipient?.height,
        subjectHeight: subject?.height,
        toolbarHeight: toolbar?.height,
        bodyHeight: body?.height,
        footerHeight: footer?.height,
        contactsRowHeight: rows[0]?.getBoundingClientRect().height,
        contactsFooterHeight: contactsFooter?.height ?? 0,
        sendWidth: send?.width,
        noHorizontalScroll: document.documentElement.scrollWidth <= innerWidth,
        editorUncompressed: Boolean(editor && Math.abs(editor.width - document.querySelector('.composer-workspace').getBoundingClientRect().width) <= 1),
        accessibleOverlay: document.querySelector('.composer-contacts-panel')?.getAttribute('aria-modal') === 'true'
          && Boolean(document.querySelector('.composer-editor-pane')?.closest('[inert]')),
        noContactSelectionUI: !document.querySelector('.composer-contacts-footer, .composer-contact-select, .composer-contact-batch, .composer-contact-target-menu'),
        hasContactRows: Boolean(rows.length && list && lastRow),
        hasContactEmptyState: Boolean(document.querySelector('.composer-contacts-empty')),
        oneBottomOperationRow: document.querySelectorAll('.composer footer').length === 1
          && document.querySelectorAll('.composer footer .composer-quick-tools').length === 1
          && document.querySelectorAll('.composer > .composer-quick-tools').length === 0,
        noStandaloneScheduleStatus: !document.querySelector('.composer-schedule-status'),
        oneWindowControlSet: document.querySelectorAll('.composer header button[aria-label="收起写信"]').length === 1
          && document.querySelectorAll('.composer header button[aria-label="关闭写信窗口"]').length === 1
          && document.querySelectorAll('.composer-contacts-panel [aria-label="收起写信"]').length === 0
          && document.querySelectorAll('.composer-contacts-panel [aria-label="关闭写信窗口"]').length === 0
          && document.querySelectorAll('.composer-contacts-panel [aria-label="返回写信"]').length === 1
          && document.querySelectorAll('.composer .composer-contact-toggle[aria-pressed="true"]').length === 1,
        ranges: Boolean(
          within(contacts?.width, 358, 362)
          && within(sender?.height, 0, 60)
          && within(recipient?.height, 0, 68)
          && within(subject?.height, 0, 60)
          && (!toolbar || within(toolbar.height, 0, 50))
          && (body?.height ?? 0) >= 220
          && (!rows.length || (rows[0].getBoundingClientRect().height <= 70))
          && (contactsFooter?.height ?? 0) <= 68
          && (send?.width ?? 999) <= 220,
        ),
      };
    })()`);
    if (!composeGeometry?.ranges || !composeGeometry.noHorizontalScroll || !composeGeometry.editorUncompressed || !composeGeometry.accessibleOverlay || !composeGeometry.noContactSelectionUI || !composeGeometry.oneBottomOperationRow || !composeGeometry.noStandaloneScheduleStatus || !composeGeometry.oneWindowControlSet || (!composeGeometry.hasContactRows && !composeGeometry.hasContactEmptyState)) {
      throw new Error(`Compose geometry contract failed: ${JSON.stringify(composeGeometry)}`);
    }
    if (composeGeometry.hasContactRows) {
      await evalInPage(cdp, "(() => { const list = document.querySelector('.composer-contacts-list'); if (list) list.scrollTop = list.scrollHeight; return true; })()");
      await waitForExpression(cdp, "(() => { const list = document.querySelector('.composer-contacts-list')?.getBoundingClientRect(); const rows = [...document.querySelectorAll('.composer-contact-row')]; const last = rows.at(-1)?.getBoundingClientRect(); return Boolean(list && last && last.bottom <= list.bottom + 1); })()");
    }
    for (const [width, height, name] of [
      [1536, 1024, 'compose-final-polish-1536'],
      [1440, 900, 'compose-final-polish-1440'],
      [1280, 800, 'compose-final-polish-1280'],
      [1024, 768, 'compose-final-polish-1024'],
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await waitForExpression(cdp, `window.innerWidth === ${width} && document.querySelector('.composer-editor-pane')`);
      await sleep(120);
      assertComposeContactsLayout(await composeLayoutSnapshot(cdp), `${width} floating draft`);
      await captureScreenshot(cdp, name);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 1440 && document.querySelector(\'.composer-editor-pane\')');
    await waitForExpression(cdp, "document.querySelector('.composer-contacts-panel') && document.querySelector('.composer .composer-contact-toggle[aria-pressed=\"true\"]') && document.querySelector('.composer-contacts-panel .composer-contacts-close')");
    await fillInput(cdp, '.composer-contacts-search input', 'nobody@example.com');
    await waitForExpression(cdp, "document.querySelector('.composer-contacts-empty')?.innerText.includes('没有找到匹配联系人')");
    await evalInPage(cdp, "document.querySelector('.composer-contacts-search button[aria-label=\"清除联系人搜索\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-contacts-search input')?.value === ''");
    await closeComposeContacts(cdp);
    await clickButton(cdp, '抄送', "document.querySelector('.composer-recipient-field')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.composer-recipient-field .composer-field-row')].some((row) => row.querySelector('span')?.textContent?.trim() === '抄送')");
    await evalInPage(cdp, "(() => { const row = [...document.querySelectorAll('.composer-recipient-field .composer-field-row')].find((item) => item.querySelector('span')?.textContent?.trim() === '抄送'); row?.querySelector('input')?.focus(); })()");
    await openComposeContacts(cdp);
    await waitForExpression(cdp, "document.querySelector('.composer-contact-add:not(.is-added)')?.getAttribute('aria-label')?.includes('到抄送')");
    await captureScreenshot(cdp, 'compose-final-polish-cc-target');
    await closeComposeContacts(cdp);
    await evalInPage(cdp, "document.querySelector('.composer-send-menu-trigger')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-send-menu')");
    await clickButton(cdp, '定时发送…', "document.querySelector('.composer-send-menu')");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-picker-popover') && !document.querySelector('.composer input[type=\"datetime-local\"]')");
    await captureScreenshot(cdp, 'compose-final-polish-schedule-open');
    await clickButton(cdp, '今天', "document.querySelector('.composer-schedule-picker-popover')");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-picker-popover') && !document.querySelector('.composer-schedule-status')");
    await evalInPage(cdp, `(() => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const label = String(tomorrow.getFullYear()) + '年' + String(tomorrow.getMonth() + 1) + '月' + String(tomorrow.getDate()) + '日';
      const cell = [...document.querySelectorAll('.composer-schedule-picker-popover [role="gridcell"]')]
        .find((item) => item.getAttribute('aria-label') === label);
      if (!cell) throw new Error('Tomorrow schedule cell not found: ' + label);
      cell.click();
    })()`);
    await clickButton(cdp, '确定', "document.querySelector('.composer-schedule-picker-popover')");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-status') && document.querySelector('.composer-schedule-picker-trigger.is-set') && !document.querySelector('.composer-schedule-picker-popover')");
    await evalInPage(cdp, "document.querySelector('.composer-schedule-clear')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-schedule-clear-confirm')");
    await clickButton(cdp, '确认取消', "document.querySelector('.composer-schedule-clear-confirm')");
    await waitForExpression(cdp, "!document.querySelector('.composer-schedule-status') && !document.querySelector('.composer-schedule-picker-trigger.is-set')");
    await clickButton(cdp, '插入模板', "document.querySelector('.composer')");
    await waitForExpression(cdp, "document.querySelector('.composer-templates-popover')");
    await captureScreenshot(cdp, 'compose-final-polish-template-popover');
    await clickButton(cdp, '保存为模板…', "document.querySelector('.composer-templates-popover')");
    await waitForExpression(cdp, "document.querySelector('.composer-template-save-dialog')");
    await fillInput(cdp, '.composer-template-save-dialog input[aria-label="模板名称"]', 'Smoke 模板');
    await clickButton(cdp, '保存', "document.querySelector('.composer-template-save-dialog')");
    await waitForExpression(cdp, "document.body.innerText.includes('模板已保存：Smoke 模板')");
    await fillInput(cdp, '.composer input[aria-label="主题"]', 'Smoke Template Mutated');
    await fillComposerBody(cdp, '模板覆盖前正文');
    await evalInPage(cdp, "(() => { const subject = document.querySelector('.composer input[aria-label=\"主题\"]'); subject?.focus(); return true; })()");
    await clickButton(cdp, '插入模板', "document.querySelector('.composer')");
    await waitForExpression(cdp, "document.querySelector('.composer-template-list')");
    await clickButton(cdp, 'Smoke 模板', "document.querySelector('.composer-template-list')");
    await waitForExpression(cdp, "document.querySelector('.composer input[aria-label=\"主题\"]').value === 'Smoke Template Mutated' && document.body.innerText.includes('已插入模板：Smoke 模板') && document.body.innerText.includes('主题已保留')");
    await waitForExpression(cdp, "(() => { const rich = document.querySelector('.composer-richtext-body'); if (rich) return (rich.textContent ?? '').includes('模板覆盖前正文'); const plain = document.querySelector('.composer textarea[placeholder=\\\"正文\\\"]'); return Boolean(plain && (plain.value ?? '').includes('模板覆盖前正文')); })()");
    await waitForExpression(cdp, "(() => { const rich = document.querySelector('.composer-richtext-body'); if (rich) return (rich.textContent ?? '').includes('保存草稿路径验证'); const plain = document.querySelector('.composer textarea[placeholder=\\\"正文\\\"]'); return Boolean(plain && (plain.value ?? '').includes('保存草稿路径验证')); })()");
    await clickButton(cdp, '更多写信工具', "document.querySelector('.composer')");
    await waitForExpression(cdp, "document.querySelector('.composer-more-popover') && !document.querySelector('.composer-more-popover .composer-template-list')");
    await captureScreenshot(cdp, 'compose-final-polish-more-menu');
    await evalInPage(cdp, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await waitForExpression(cdp, "!document.querySelector('.composer-more-popover')");
    await evalInPage(cdp, `(() => {
      const editor = document.querySelector('.composer-richtext-body');
      if (!editor) return false;
      editor.innerHTML = '';
      editor.focus();
      return true;
    })()`);
    await cdp.send('Input.insertText', { text: '自动链接 https://example.com/path?x=1&y=2。' });
    await waitForExpression(cdp, "(() => { const link = document.querySelector('.composer-richtext-body a'); return link?.classList.contains('composer-auto-link') && link.getAttribute('href') === 'https://example.com/path?x=1&y=2' && link.textContent === 'https://example.com/path?x=1&y=2'; })()");
    await waitForExpression(cdp, "!document.querySelector('.composer-link-popover') && !document.querySelector('.composer-rich-toolbar button[aria-label=\"插入链接\"]')");
    await captureScreenshot(cdp, 'compose-final-polish-auto-link');
    await clickButton(cdp, '格式', "document.querySelector('.composer .composer-footer-tool-group')");
    await waitForExpression(cdp, "document.querySelector('.composer-rich-toolbar') && document.querySelector('.composer .composer-footer-tool-group button[aria-label=\"格式\"]')?.getAttribute('aria-pressed') === 'true'");
    await evalInPage(cdp, `(() => {
      const editor = document.querySelector('.composer-richtext-body');
      if (!editor) return false;
      const range = document.createRange();
      range.selectNodeContents(editor);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    })()`);
    await clickButton(cdp, '加粗', "document.querySelector('.composer-rich-toolbar')");
    await waitForExpression(cdp, "document.querySelector('.composer-rich-toolbar button[aria-label=\"加粗\"]')?.getAttribute('aria-pressed') === 'true'");
    await captureScreenshot(cdp, 'compose-final-polish-toolbar-active');
    await evalInPage(cdp, `(() => {
      const editor = document.querySelector('.composer-richtext-body');
      if (!editor) return false;
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    })()`);
    await clickButton(cdp, '清除格式', "document.querySelector('.composer-rich-toolbar')");
    await waitForExpression(cdp, "(() => { const editor = document.querySelector('.composer-richtext-body'); const clear = document.querySelector('.composer-rich-toolbar button[aria-label=\"清除格式\"]'); return editor && !editor.querySelector('b,strong,i,em,u,s,strike,del,mark,font,small,big,sub,sup,span,a') && clear; })()");
    await waitForExpression(cdp, "document.querySelector('.composer-rich-toolbar button[aria-label=\"加粗\"]')?.getAttribute('aria-pressed') === 'false'");
    await evalInPage(cdp, `(() => {
      const target = document.querySelector('.composer-attachments');
      if (!target) throw new Error('Composer attachment drop zone not found');
      const data = new DataTransfer();
      data.items.add(new File(['drop-check'], 'dragged-notes.md', { type: 'text/markdown' }));
      target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: data }));
    })()`);
    await waitForExpression(cdp, "document.querySelector('.composer-attachments.drop-active')");
    await evalInPage(cdp, `(() => {
      const target = document.querySelector('.composer-attachments');
      if (!target) throw new Error('Composer attachment drop zone not found');
      const data = new DataTransfer();
      data.items.add(new File(['drop-check'], 'dragged-notes.md', { type: 'text/markdown' }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    })()`);
    await waitForExpression(cdp, "document.querySelector('.composer-attachment-list')?.textContent.includes('dragged-notes.md') && !document.querySelector('.composer-send-primary').disabled && !document.querySelector('.composer-transfer-status')");
    await clickButton(cdp, '附件', "document.querySelector('.composer-attachments')");
    await waitForExpression(cdp, "document.querySelector('.composer-attachment-list')?.textContent.includes('smoke-brief.txt') && !document.querySelector('.composer-send-primary').disabled && document.querySelectorAll('.composer .composer-attachment-tile').length === 2");
    await pickCustomSelect(cdp, '.composer .custom-select-summary[aria-label="发件人"]', 'Demo Support');
    await waitForExpression(cdp, "[...document.querySelectorAll('.composer .composer-footer-tool-group button')].some((button) => button.textContent.includes('签名') && !button.disabled)");
    await evalInPage(cdp, "document.querySelector('.composer input[aria-label=\"主题\"]')?.focus()");
    await clickButton(cdp, '签名', "document.querySelector('.composer .composer-footer-tool-group')");
    await waitForExpression(cdp, "(() => { const rich = document.querySelector('.composer-richtext-body'); if (rich) return (rich.textContent ?? '').includes('Better Email Support'); const plain = document.querySelector('.composer textarea[placeholder=\\\"正文\\\"]'); return Boolean(plain && (plain.value ?? '').includes('Better Email Support')); })()");
    await clickButton(cdp, '更多写信工具', "document.querySelector('.composer')");
    await waitForExpression(cdp, "document.querySelector('.composer-more-popover')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-more-popover')");
    await waitForExpression(cdp, "document.body.innerText.includes('同步到远端草稿箱')");
    await closeComposer(cdp);

    await clickButton(cdp, '写邮件');
    await fillInput(cdp, '.composer input[role="combobox"]', 'ada@example.com');
    await fillInput(cdp, '.composer input[aria-label="主题"]', 'Smoke Outbox Flow');
    await fillComposerBody(cdp, '发件箱排队路径验证');
    await evalInPage(cdp, "document.querySelector('.composer-send-menu-trigger')?.click()");
    await waitForExpression(cdp, "document.querySelector('.composer-send-menu[role=\"menu\"]')");
    await clickButton(cdp, '发件箱', "document.querySelector('.composer-send-menu')");
    // The mock background worker may finish delivery before the next poll,
    // replacing the queued toast. Assert the durable queue result as well as
    // the real application command, rather than racing that transient text.
    await waitForExpression(cdp, `(async () => {
      const calls = (window.__betterEmailMockInvocations || []).filter(entry =>
        entry.command === 'queue_outbox_message' && entry.args?.input?.subject === 'Smoke Outbox Flow');
      const state = await import('/src/mockTauri/state.ts');
      const item = state.outbox.find(entry => entry.subject === 'Smoke Outbox Flow');
      return calls.length === 1 && item && ['queued', 'sent'].includes(item.status) && !item.last_error;
    })()`);
    await closeComposer(cdp);

    await evalInPage(
      cdp,
      "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { window.__copiedText = value; } } })",
    );
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Low memory digest')); if (!card) throw new Error('Context menu target message not found'); window.__contextTargetWasUnread = Boolean(card.querySelector('.sender.unread')); card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320, button: 2 })); })()",
    );
    await waitForExpression(cdp, "(() => { const menu = document.querySelector('.context-menu:not([aria-hidden=true])'); return menu && menu.innerText.includes('回复') && menu.innerText.includes('转发') && menu.innerText.includes('稍后处理') && menu.innerText.includes('移动到') && menu.innerText.includes('标签') && menu.innerText.includes('复制信息') && menu.textContent.includes('发件人邮箱') && menu.textContent.includes('邮件主题'); })()");
    await evalInPage(
      cdp,
      "(() => { const button = document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"copy-message-info\"]'); if (!button) throw new Error('Copy submenu not found'); button.focus(); button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); })()",
    );
    await waitForExpression(cdp, "(document.activeElement ?? window.__focusedElement)?.getAttribute('data-context-item') === 'copy-sender'");
    await evalInPage(cdp, "document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"copy-sender\"]').click()");
    await waitForExpression(cdp, "!document.querySelector('.context-menu:not([aria-hidden=true])') && document.querySelector('.status-line')?.innerText.includes('已复制发件人邮箱') && window.__copiedText?.includes('@')");
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Low memory digest')); if (!card) throw new Error('Context copy target message not found'); card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320, button: 2 })); })()",
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true])')?.textContent.includes('邮件主题')");
    await evalInPage(
      cdp,
      "(() => { const button = document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"copy-message-info\"]'); if (!button) throw new Error('Copy submenu not found'); button.focus(); button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); })()",
    );
    await waitForExpression(cdp, "(document.activeElement ?? window.__focusedElement)?.getAttribute('data-context-item') === 'copy-sender'");
    await evalInPage(cdp, "document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"copy-subject\"]').click()");
    await waitForExpression(cdp, "!document.querySelector('.context-menu:not([aria-hidden=true])') && document.querySelector('.status-line')?.innerText.includes('已复制邮件主题') && window.__copiedText?.includes('Low memory digest')");
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Low memory digest')); if (!card) throw new Error('Context read-state target message not found'); card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320, button: 2 })); })()",
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true])')");
    await evalInPage(
      cdp,
      "(() => { const button = [...document.querySelectorAll('.context-menu:not([aria-hidden=true]) button')].find((item) => item.textContent.includes('标为已读') || item.textContent.includes('标为未读')); if (!button) throw new Error('Read-state context action not found'); button.click(); })()",
    );
    await waitForExpression(cdp, "!document.querySelector('.context-menu:not([aria-hidden=true])')");
    await waitForExpression(cdp, "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Low memory digest')); return card && Boolean(card.querySelector('.sender.unread')) !== window.__contextTargetWasUnread; })()");

    await evalInPage(cdp, "(() => { const cards = [...document.querySelectorAll('.message-card')].filter((card) => card.textContent.includes('Low memory digest')); cards.slice(0, 2).forEach((card) => card.querySelector('input[type=\"checkbox\"]').click()); })()");
    await waitForExpression(cdp, "document.body.innerText.includes('已选 2')");
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.querySelector('input[type=\"checkbox\"]:checked')); if (!card) throw new Error('Bulk context target not found'); card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 540, clientY: 350, button: 2 })); })()",
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true]) > .context-menu-heading')?.innerText.includes('已选 2 封邮件') && document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"bulk-archive\"]')?.innerText.includes('归档') && document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"bulk-move\"]')?.innerText.includes('移动到')");
    await evalInPage(
      cdp,
      "(() => { const labels = document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"bulk-labels\"]'); if (!labels) throw new Error('Bulk labels submenu not found'); labels.focus(); labels.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); })()",
    );
    await waitForExpression(cdp, "((document.activeElement ?? window.__focusedElement)?.closest('.context-submenu')) && ((document.activeElement ?? window.__focusedElement)?.textContent?.trim().length > 0)");
    await evalInPage(cdp, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await waitForExpression(cdp, "!document.querySelector('.context-menu:not([aria-hidden=true])')");
    await openDetails(cdp, '.bulk-more-menu');
    await assertFloatingMenuTopLayer(cdp, '.bulk-more-menu');
    await clickButton(cdp, '添加星标', "document.querySelector('.bulk-more-menu')");
    await waitForExpression(cdp, "document.body.innerText.includes('已批量添加星标 2 封邮件')");

    await evalInPage(cdp, "(() => { const cards = [...document.querySelectorAll('.message-card')].filter((card) => card.textContent.includes('Low memory digest')).slice(2, 4); cards.forEach((card) => card.querySelector('input[type=\"checkbox\"]').click()); })()");
    await waitForExpression(cdp, "document.body.innerText.includes('已选 2')");
    await openDetails(cdp, '.bulk-more-menu');
    await clickButton(cdp, '工作', "document.querySelector('.bulk-more-menu')");
    await waitForExpression(cdp, "document.body.innerText.includes('已批量添加标签 工作：2 封邮件')");

    await evalInPage(
      cdp,
      "(() => { const footerText = document.querySelector('.message-list-footer')?.textContent || ''; const match = footerText.match(/已显示 (\\d+) 封/); window.__bulkShortcutVisibleCount = match ? Number(match[1]) : 0; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })); })()",
    );
    await waitForExpression(cdp, "(() => { const status = document.querySelector('.status-line')?.innerText || ''; const match = status.match(/已选择当前列表\\s*(\\d+)\\s*封邮件/); const selected = document.querySelector('.list-summary [aria-live=polite]')?.innerText || ''; const selectedMatch = selected.match(/已选\\s*(\\d+)/); return Boolean(match && selectedMatch) && selectedMatch[1] === match[1] && Number(match[1]) >= (window.__bulkShortcutVisibleCount || 0); })()");
    await evalInPage(cdp, "(() => { const match = (document.querySelector('.status-line')?.innerText || '').match(/已选择当前列表 (\\d+) 封邮件/); if (!match) throw new Error('Keyboard select-all count not found'); window.__bulkShortcutCount = Number(match[1]); })()");
    await waitForExpression(cdp, "(() => { const action = [...document.querySelectorAll('.bulk-more-menu button')].find((button) => button.textContent.includes('星标')); return Boolean(action?.title && action.title.includes(`/${window.__bulkShortcutCount} 封可处理`)); })()");
    // The menu title is a rendered snapshot and can briefly lag behind the latest
    // mailbox state on a slow runner (e.g. 49/50 reported, 47 actually eligible).
    // Verify the durable outcome instead: the completion status must agree with
    // the exact number of star writes acknowledged by the mock backend.
    const shortcutLaunch = await evalInPage(cdp, "(() => { const action = [...document.querySelectorAll('.bulk-more-menu button')].find((button) => button.textContent.includes('星标')); const title = action?.title || action?.getAttribute('title') || ''; const match = title.match(/(?:^|·\\s*)(\\d+)(?:\\/\\d+)?\\s*封/); window.__bulkShortcutActionTitle = title; window.__bulkShortcutTitleTarget = match ? Number(match[1]) : null; window.__bulkShortcutStarBaseline = (window.__betterEmailMockInvocations || []).length; window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true, cancelable: true })); return JSON.stringify({ title, reportedTargetCount: window.__bulkShortcutTitleTarget, selectedCount: window.__bulkShortcutCount }); })()");
    console.log(`[ui-smoke] bulk-star shortcut dispatched ${shortcutLaunch}`);
    await evalInPage(cdp, "(() => { window.__readBulkShortcutResult = () => { const status = document.querySelector('.status-line')?.innerText || ''; const finished = status.match(/已批量(添加|取消)星标\\s*(\\d+)\\s*封邮件/); const adding = finished?.[1] === '添加'; const appliedCount = finished ? Number(finished[2]) : 0; const writes = (window.__betterEmailMockInvocations || []).slice(window.__bulkShortcutStarBaseline || 0).filter((entry) => entry.command === 'set_message_starred'); const expectedWrites = finished ? writes.filter((entry) => Boolean(entry.args?.isStarred) === adding).length : 0; const oppositeWrites = finished ? writes.filter((entry) => Boolean(entry.args?.isStarred) !== adding).length : 0; const toolbar = document.querySelector('.bulk-toolbar'); return { title: window.__bulkShortcutActionTitle, reportedTargetCount: window.__bulkShortcutTitleTarget, selectedCount: window.__bulkShortcutCount, status, finished: Boolean(finished), adding, appliedCount, toolbarPresent: Boolean(toolbar), mockStarWrites: writes.length, expectedWrites, oppositeWrites, settled: !toolbar && Boolean(finished) && appliedCount > 0 && appliedCount <= (window.__bulkShortcutCount || 0) && expectedWrites === appliedCount && oppositeWrites === 0 }; }; return true; })()");
    try {
      await waitForExpression(cdp, "window.__readBulkShortcutResult?.().settled === true", 90_000);
      const outcome = await evalInPage(cdp, "JSON.stringify(window.__readBulkShortcutResult())");
      console.log(`[ui-smoke] bulk-star shortcut settled ${outcome}`);
    } catch (error) {
      const state = await evalInPage(cdp, "JSON.stringify(window.__readBulkShortcutResult?.() ?? null)");
      console.error(`[ui-smoke] bulk-star shortcut did not settle: ${state}`);
      throw error;
    }
    await evalInPage(cdp, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true }))");
    await waitForExpression(cdp, "(() => { const selected = document.querySelector('.list-summary [aria-live=polite]')?.innerText || ''; const match = selected.match(/已选\\s*(\\d+)/); return Boolean(match) && Number(match[1]) === window.__bulkShortcutCount; })()");
    await evalInPage(cdp, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await waitForExpression(cdp, "!document.querySelector('.bulk-toolbar') && document.body.innerText.includes('已取消邮件选择')");

    await clickButton(cdp, '会话', "document.querySelector('.list-control-actions')");
    await waitForExpression(cdp, "document.querySelectorAll('.thread-card').length >= 1 && document.querySelector('.thread-card .thread-count-badge')?.textContent.includes('封')");
    await evalInPage(cdp, "document.querySelector('.thread-card').click()");
    await waitForExpression(cdp, "document.querySelector('.thread-reader') && document.querySelectorAll('.thread-message').length >= 1 && document.querySelector('.thread-message:last-child')?.classList.contains('active')");
    await waitForExpression(cdp, "document.querySelector('.thread-reader .reader-actions [title=\"添加整个会话星标\"], .thread-reader .reader-actions [title=\"取消整个会话星标\"]')");
    await evalInPage(cdp, "document.querySelector('.thread-reader .reader-actions [title=\"添加整个会话星标\"], .thread-reader .reader-actions [title=\"取消整个会话星标\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.innerText.includes('已对会话') && document.querySelector('.status-line')?.innerText.includes('星标')");
    await evalInPage(
      cdp,
      "document.querySelector('.thread-card').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 360, button: 2 }))",
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true]) [role=\"menu\"][aria-label=\"会话操作\"]') && document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"thread-read-state\"]')");
    await evalInPage(cdp, "document.querySelector('.context-menu:not([aria-hidden=true]) [data-context-item=\"thread-read-state\"]').click()");
    await waitForExpression(cdp, "!document.querySelector('.context-menu:not([aria-hidden=true])') && document.querySelector('.status-line')?.innerText.includes('已对会话') && document.querySelector('.status-line')?.innerText.includes('标为')");
    await evalInPage(
      cdp,
      "document.querySelector('.thread-card').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 360, button: 2 }))",
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true])')?.innerText.includes('静音会话')");
    await clickButton(cdp, '静音会话', "document.querySelector('.context-menu:not([aria-hidden=true])')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.innerText.includes('已静音会话') && document.querySelector('.thread-card .thread-muted-indicator')?.innerText.includes('静音')");
    await openDetails(cdp, '.reader-more-menu');
    await assertFloatingMenuTopLayer(cdp, '.reader-more-menu');
    await clickButton(cdp, '取消静音会话', "document.querySelector('.reader-more-menu')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.innerText.includes('已取消静音会话') && !document.querySelector('.thread-card .thread-muted-indicator')");
    await fillInput(cdp, '.search-box input', '安全检查清单');
    await evalInPage(cdp, "document.querySelector('.search-box').requestSubmit()");
    await waitForExpression(cdp, "document.querySelectorAll('.thread-card').length === 1 && [...document.querySelectorAll('.thread-card')].some((item) => item.textContent.includes('安全检查清单'))");
    await evalInPage(cdp, "document.querySelector('.search-clear-button').click()");
    await waitForExpression(cdp, "document.querySelector('.thread-list') && document.querySelectorAll('.thread-card').length >= 1");
    await clickButton(cdp, '邮件', "document.querySelector('.list-control-actions')");
    await waitForExpression(cdp, "document.querySelector('.message-list') && document.querySelectorAll('.message-card').length >= 1");

    await openDetails(cdp, '.sidebar-tools');
    await fillInput(cdp, '.custom-folder-form input[placeholder="新建文件夹"]', '客户跟进');
    await clickButton(cdp, '添加', "document.querySelector('.custom-folder-form')");
    await waitForExpression(cdp, "document.body.innerText.includes('已创建文件夹：客户跟进')");
    await waitForExpression(cdp, "document.querySelector('.primary-folder-list').innerText.includes('客户跟进')");
    await evalInPage(
      cdp,
      "(() => { const folder = [...document.querySelectorAll('.folder')].find((item) => item.textContent.includes('客户跟进')); if (!folder) throw new Error('Folder context target not found'); folder.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 420, button: 2 })); })()",
    );
    await waitForExpression(cdp, "document.querySelector('.context-menu:not([aria-hidden=true])') && document.querySelector('.context-menu:not([aria-hidden=true])').innerText.includes('删除文件夹')");
    await clickButton(cdp, '重命名', "document.querySelector('.context-menu:not([aria-hidden=true])')");
    await fillInput(cdp, '.folder-rename input', '重点客户');
    await clickButton(cdp, '保存', "document.querySelector('.folder-rename')");
    await waitForExpression(cdp, "document.body.innerText.includes('已重命名文件夹：重点客户') && document.body.innerText.includes('重点客户')");
    await evalInPage(cdp, `(() => {
      const card = [...document.querySelectorAll('.message-card')]
        .find((item) => item.textContent.includes('Quarterly update'));
      const folder = [...document.querySelectorAll('.folder')]
        .find((item) => item.textContent.includes('重点客户'));
      if (!card || !folder) throw new Error('Message drag source or folder target not found');
      const data = new DataTransfer();
      window.__messageDragData = data;
      window.__messageDragCard = card;
      card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data }));
      folder.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
    })()`);
    await waitForExpression(cdp, "document.querySelector('.message-card.dragging') && document.querySelector('.folder.message-drop-target')?.textContent.includes('重点客户')");
    await evalInPage(cdp, `(() => {
      const folder = [...document.querySelectorAll('.folder')]
        .find((item) => item.textContent.includes('重点客户'));
      if (!folder || !window.__messageDragData) throw new Error('Message drop target not ready');
      folder.dispatchEvent(new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: window.__messageDragData,
      }));
      window.__messageDragCard?.dispatchEvent(new DragEvent('dragend', {
        bubbles: true,
        cancelable: true,
        dataTransfer: window.__messageDragData,
      }));
    })()`);
    await waitForExpression(cdp, "document.body.innerText.includes('已拖动到 重点客户：1 封邮件') && document.querySelector('.undo-snackbar')");
    await clickButton(cdp, '重点客户', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('Quarterly update')");
    await clickButton(cdp, '撤销', "document.querySelector('.undo-snackbar')");
    await waitForExpression(cdp, "!document.querySelector('.undo-snackbar') && document.querySelector('.primary-folder-list .folder[data-folder-role=\"inbox\"] .folder-main[aria-current=\"page\"]') && document.body.innerText.includes('Quarterly update')");
    await openCardContextMenu(cdp, '安全检查清单');
    await clickContextSubmenuItem(cdp, '移动到', '重点客户');
    await waitForExpression(cdp, "document.body.innerText.includes('已移动到 重点客户')");
    await clickButton(cdp, '重点客户', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.querySelector('.folder.active')?.innerText.includes('重点客户') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单') && item.getAttribute('data-folder-role')?.startsWith('custom:'))");
    await openCardContextMenu(cdp, '安全检查清单');
    await clickContextMenuItem(cdp, '移到废纸篓');
    await waitForExpression(cdp, "document.body.innerText.includes('已移到废纸篓：安全检查清单')");
    await clickButton(cdp, '废纸篓', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.querySelector('.folder.active[data-folder-role=\"trash\"]') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单') && item.getAttribute('data-folder-role') === 'trash')");
    await openCardContextMenu(cdp, '安全检查清单', 'trash');
    await clickContextMenuItem(cdp, '恢复到收件箱');
    await waitForExpression(cdp, "document.body.innerText.includes('本地已恢复到收件箱') && document.body.innerText.includes('远端邮件已移动到 INBOX')");
    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.querySelector('.folder.active[data-folder-role=\"inbox\"]') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单') && item.getAttribute('data-folder-role') === 'inbox')");
    await openCardContextMenu(cdp, 'Quarterly update', 'inbox');
    await clickContextMenuItem(cdp, '移到废纸篓');
    await waitForExpression(cdp, "document.body.innerText.includes('已移到废纸篓：Quarterly update')");
    await clickButton(cdp, '废纸篓', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.querySelector('.folder.active[data-folder-role=\"trash\"]') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Quarterly update') && item.getAttribute('data-folder-role') === 'trash')");
    await openCardContextMenu(cdp, 'Quarterly update', 'trash');
    await clickContextMenuItem(cdp, '永久删除');
    await waitForExpression(cdp, "document.querySelector('.dialog-card') && document.querySelector('.dialog-card')?.innerText.includes('永久删除')");
    await clickButton(cdp, '永久删除', "document.querySelector('.dialog-card')");
    await waitForExpression(cdp, "document.body.innerText.includes('本地已永久删除') && document.body.innerText.includes('远端邮件已标记删除并 expunge') && !document.querySelector('.dialog-card')");
    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('安全检查清单')");
    await openCardContextMenu(cdp, '安全检查清单');
    await clickContextMenuItem(cdp, '标为垃圾邮件');
    await waitForExpression(cdp, "document.body.innerText.includes('已标为垃圾邮件')");
    await clickButton(cdp, '垃圾邮件', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.querySelector('.folder.active[data-folder-role=\"spam\"]') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单') && item.getAttribute('data-folder-role') === 'spam')");
    await openCardContextMenu(cdp, '安全检查清单', 'spam');
    await clickContextMenuItem(cdp, '不是垃圾邮件');
    await waitForExpression(cdp, "document.body.innerText.includes('已标记为不是垃圾邮件：安全检查清单')");
    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('安全检查清单')");

    await openAccountSwitcherMenu(cdp, '[data-context-item="account-scope-3"]');
    await waitForExpression(cdp, "document.querySelector('[data-context-item=\"account-scope-3\"]')");
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-3\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.account-switcher[data-account-scope=\"3\"]')?.innerText.includes('archive@better-email.local')");
    await clickButton(cdp, '设置');
    await waitForExpression(cdp, "document.querySelector('.settings-title strong')?.textContent.trim() === '设置' && document.querySelector('.settings-page[data-settings-page=\"general\"]') && !document.body.innerText.includes('OAuth2 向导')");
    await waitForExpression(cdp, "(() => { const labels = [...document.querySelectorAll('.settings-nav-list .settings-nav-label')].map((item) => item.textContent.trim()); return document.querySelector('.settings-page')?.dataset.settingsPage === 'general' && document.querySelectorAll('.settings-page').length === 1 && labels.length === 7 && ['通用', '邮箱账号', 'AI 接入', 'MCP', '效率工具', '数据与存储', '关于'].every((label) => labels.includes(label)) && !labels.includes('安全预览') && document.querySelector('.settings-header-search input[aria-label=\"搜索设置\"]') && !document.querySelector('.settings-context-tabs'); })()");
    await evalInPage(
      cdp,
      `(() => {
        const element = document.querySelector('.settings-header-search input');
        if (!element) throw new Error('Settings search input not found');
        element.focus();
        const style = getComputedStyle(element);
        if (style.borderTopWidth !== '0px' || style.outlineStyle !== 'none' || style.boxShadow !== 'none') {
          throw new Error('Settings search input has a duplicate focus ring');
        }
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter.call(element, '隐私');
        element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '隐私' }));
      })()`,
    );
    await waitForExpression(cdp, "document.querySelectorAll('.settings-search-popover > .settings-search-result').length === 1 && document.querySelector('.settings-search-popover > .settings-search-result')?.innerText.includes('隐私')");
    await evalInPage(cdp, "document.querySelector('.settings-header-search button[aria-label=\"清空设置搜索\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]')?.getAttribute('aria-expanded') === 'false' && document.querySelector('.settings-nav-subsection[aria-label=\"邮箱账号详细设置\"]')?.getAttribute('aria-hidden') === 'true' && !document.querySelector('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"]')");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-page')?.dataset.settingsPage === 'general' && document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]')?.getAttribute('aria-current') === null && document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]')?.getAttribute('aria-expanded') === 'true' && document.querySelectorAll('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"] .settings-nav-subitem').length === 6 && document.querySelector('.settings-nav-subitem[aria-label=\"账号信息设置\"]')?.getAttribute('aria-current') === null");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-page')?.dataset.settingsPage === 'general' && document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]')?.getAttribute('aria-expanded') === 'false' && document.querySelector('.settings-nav-subsection[aria-label=\"邮箱账号详细设置\"]')?.getAttribute('aria-hidden') === 'true' && !document.querySelector('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"]')");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]')?.getAttribute('aria-expanded') === 'true' && document.querySelectorAll('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"] .settings-nav-subitem').length === 6");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"效率工具设置\"]').click()");
    await waitForExpression(cdp, "document.querySelectorAll('.settings-nav-subsection.is-open').length === 2 && document.querySelector('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"]') && document.querySelector('.settings-nav-subsection.is-open[aria-label=\"效率工具详细设置\"]')");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]').click()");
    await waitForExpression(cdp, "!document.querySelector('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"]') && document.querySelector('.settings-nav-subsection.is-open[aria-label=\"效率工具详细设置\"]')");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]').click()");
    await evalInPage(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"效率工具设置\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"]') && !document.querySelector('.settings-nav-subsection.is-open[aria-label=\"效率工具详细设置\"]')");
    await openSettingsSection(cdp, '通用', 'general', '.settings-page[data-settings-page="general"]');
    await waitForExpression(cdp, "['appearance', 'sending', 'notifications'].every((section) => document.querySelector(`[data-settings-section=\"${section}\"]`))");
    await openSettingsSection(cdp, '登录与安全', 'auth', '.settings-page[data-settings-page="auth"]');
    await waitForExpression(cdp, "document.querySelector('.settings-oauth-primary')");
    await openDetails(cdp, '.settings-provider-advanced');
    await assertSettingsAuthOAuth2Alignment(cdp, '认证 OAuth2 模式 1440x980');
    await fillInput(cdp, '.settings-provider-advanced-content input[placeholder*="Client ID"]', 'smoke-client-id');
    await clickButton(cdp, '开始授权', "document.querySelector('.settings-oauth-primary')");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"auth\"]')?.innerText.includes('outlook · Session #1') && [...document.querySelectorAll('.settings-oauth-result')].some((el) => el.textContent.includes('Session #1')) && !document.querySelector('.oauth-result') && document.querySelector('.settings-oauth-sessions')?.innerText.includes('authorization_pending')");
    await fillInput(cdp, '.settings-oauth-callback input[placeholder="回调 state"]', 'mock-state-1');
    await fillInput(cdp, '.settings-oauth-callback input[placeholder="授权码 code"]', 'smoke-authorization-code');
    await clickButton(cdp, '记录回调授权码', "document.querySelector('.settings-oauth-callback')");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"auth\"]')?.innerText.includes('code_received') && [...document.querySelectorAll('.settings-oauth-result')].some((el) => el.textContent.includes('code_received')) && !document.querySelector('.oauth-result') && document.querySelector('.settings-oauth-sessions')?.innerText.includes('交换并保存 Token')");
    await clickButton(cdp, '交换并保存 Token', "document.querySelector('.settings-oauth-sessions')");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"auth\"]')?.innerText.includes('token_stored') && [...document.querySelectorAll('.settings-oauth-result')].some((el) => el.textContent.includes('token_stored')) && !document.querySelector('.oauth-result')");
    await clickButton(cdp, '刷新已保存 Token', "document.querySelector('.settings-page[data-settings-page=\"auth\"]')");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"auth\"]')?.innerText.includes('refreshed') && [...document.querySelectorAll('.settings-oauth-result')].some((el) => el.textContent.includes('refreshed')) && !document.querySelector('.oauth-result') && document.querySelector('.status-line')?.textContent.includes('OAuth2 Token 已刷新')");
    await assertOAuthResultCardGeometry(cdp, 'OAuth 结果卡 1440x980');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1180,
      height: 760,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 1180');
    await waitForSettingsPageStable(cdp);
    await assertOAuthResultCardGeometry(cdp, 'OAuth 结果卡 1180x760');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 780,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 430');
    await waitForSettingsPageStable(cdp);
    await assertOAuthResultCardGeometry(cdp, 'OAuth 结果卡 430x780');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 1440');
    await waitForSettingsPageStable(cdp);
    await evalInPage(cdp, "(() => { const button = document.querySelector('.settings-modal header button[aria-label=\"关闭设置\"]') ?? [...document.querySelectorAll('.settings-modal header button')].find((item) => item.textContent.includes('关闭')); if (!button) throw new Error('Settings close button not found'); button.click(); })()");
    // Closing keeps the settings shell mounted for its exit animation. DOM
    // click() bypasses inert, so wait for both removal and background focus
    // ownership before opening an account menu or another settings surface.
    await waitForExpression(cdp, `(() => {
      const trigger = document.querySelector('.sidebar .account-switcher-trigger');
      return !document.querySelector('.settings-modal') && Boolean(trigger)
        && !trigger.closest('[inert], [aria-hidden="true"]');
    })()`);

    await openAccountSwitcherMenu(cdp, '[data-context-item="account-scope-2"]');
    await waitForExpression(cdp, "document.querySelector('[data-context-item=\"account-scope-2\"]')");
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-2\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.account-switcher[data-account-scope=\"2\"]')?.innerText.includes('design@better-email.local')");
    await evalInPage(
      cdp,
      "document.querySelector('.account-switcher-trigger').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 120, button: 2 }))",
    );
    await waitForExpression(cdp, "document.querySelector('[data-context-item=\"set-default-account\"]')?.innerText.includes('设为默认发件账号')");
    await clickButton(cdp, '设为默认发件账号', "document.querySelector('.account-switcher-menu')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('默认发件账号已设为：design@better-email.local') && document.querySelector('.account-switcher[data-account-scope=\"2\"]')");
    await openAccountSwitcherMenu(cdp, '[data-context-item="account-scope-2"]');
    await waitForExpression(cdp, "document.querySelector('[data-context-item=\"account-scope-2\"]')?.innerText.includes('默认发件') && document.querySelector('[data-context-item=\"set-default-account\"]').disabled");
    await evalInPage(cdp, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await clickButton(cdp, '设置');
    await openSettingsSection(cdp, '账号信息', 'accounts', '.settings-page[data-settings-page="accounts"]');
    await waitForExpression(cdp, "document.querySelector('.settings-title strong')?.textContent.trim() === '设置' && document.querySelector('.settings-page[data-settings-page=\"accounts\"]') && document.querySelector('.settings-page[data-settings-page=\"accounts\"] [data-settings-section=\"account-overview\"]') && document.querySelector('.settings-account-stack [data-current-account-id]') && !document.querySelector('.settings-account-workspace') && document.querySelector('.settings-page[data-settings-page=\"accounts\"]')?.innerText.includes('跨邮箱发送提醒') && document.querySelector('.settings-page[data-settings-page=\"accounts\"]')?.innerText.includes('自动下载新邮件附件')");
    await waitForExpression(cdp, "document.querySelector('.settings-nav-parent[aria-label=\"邮箱账号设置\"]')?.getAttribute('aria-expanded') === 'true' && document.querySelector('.settings-nav-subsection.is-open[aria-label=\"邮箱账号详细设置\"]') && getComputedStyle(document.querySelector('.settings-mobile-detail-navigation')).display === 'none' && document.querySelectorAll('.settings-account-tab').length === 0 && !document.querySelector('.settings-account-picker')");
    // 账号页头部只保留设置外壳操作，保存与验证在账号配置/认证页内。
    await waitForExpression(cdp, "document.querySelector('.settings-header-actions button[aria-label=\"关闭设置\"]') && !document.querySelector('.settings-action-bar')");
    await waitForExpression(cdp, "!document.querySelector('.add-account-disclosure')?.open");
    await evalInPage(cdp, `(() => {
      const transparent = (value) => value === 'rgba(0, 0, 0, 0)' || value === 'transparent';
      const scope = document.querySelector('.settings-header-account-switcher');
      const primaryAction = document.querySelector('.settings-page[data-settings-page="accounts"] .st-btn-primary');
      if (!scope || scope.dataset.accountScope !== '2') {
        throw new Error('Settings header account scope is missing or stale');
      }
      if (!primaryAction || transparent(getComputedStyle(primaryAction).backgroundColor)) {
        throw new Error('Settings primary actions lost their semantic visual hierarchy');
      }
      if (document.querySelector('.settings-account-tabs, .settings-account-picker, .settings-account-workspace')) {
        throw new Error('Settings still renders the removed account tab/workspace shell');
      }
    })()`);
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-account-desktop');
    await assertSettingsNoHorizontalOverflow(cdp, '账号页 1440x980');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 820,
      height: 760,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 820 && document.querySelector('.settings-header-account-switcher[data-account-scope=\"2\"]') && !document.querySelector('.settings-account-tabs')");
    await assertSettingsNoHorizontalOverflow(cdp, '账号页 820x760 账号范围');
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-account-scope-820');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 1440 && document.querySelector('.settings-header-account-switcher[data-account-scope=\"2\"]')");
    await openSettingsSection(cdp, '数据与存储', 'backup', '.settings-page[data-settings-page="backup"]');
    // 备份页核心内容：本地存储统计（连接端点/凭据验证在认证页单独断言）。
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"backup\"]') && document.querySelector('[data-storage-total]') && !document.querySelector('.settings-page[data-settings-page=\"backup\"] .st-switch') && !document.querySelector('.settings-account-tabs')");
    await openSettingsSection(cdp, '通用', 'general', '.settings-page[data-settings-page="general"]');
    await waitForExpression(cdp, "[...document.querySelectorAll('.settings-page[data-settings-page=\"general\"] .st-switch')].some((item) => item.textContent.includes('只提醒 VIP')) && [...document.querySelectorAll('.settings-page[data-settings-page=\"general\"] .st-switch')].some((item) => item.textContent.includes('免打扰')) && !document.querySelector('.settings-account-tabs')");
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 780,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 430 && getComputedStyle(document.querySelector('.settings-nav')).display === 'none' && getComputedStyle(document.querySelector('.settings-mobile-back')).display !== 'none' && !document.querySelector('.settings-page-picker, .settings-mobile-menu, .settings-context-tabs') && document.querySelector('.settings-content').scrollWidth === document.querySelector('.settings-content').clientWidth");
    await assertSettingsLayoutContract(cdp, '设置移动端推入布局 430x780', 'narrow');
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-general-narrow');
    await evalInPage(cdp, "document.querySelector('.settings-mobile-back').click()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal') && document.querySelector('.mobile-settings-root')");
    await evalInPage(cdp, "[...document.querySelectorAll('.mobile-settings-row')].find((item) => item.textContent.includes('邮箱账号'))?.click()");
    await waitForExpression(cdp, "document.querySelector('.settings-modal[data-ui=\"settings-app\"]') && document.querySelector('.settings-page[data-settings-page=\"accounts\"]') && !document.querySelector('.settings-page-picker, .settings-mobile-menu, .settings-context-tabs')");
    await waitForExpression(cdp, "getComputedStyle(document.querySelector('.settings-mobile-detail-navigation')).display !== 'none' && !document.querySelector('.settings-account-tabs, .settings-account-picker')");
    await captureScreenshot(cdp, 'settings-account-narrow');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 1440 && getComputedStyle(document.querySelector('.settings-nav')).display === 'flex' && getComputedStyle(document.querySelector('.settings-nav')).flexDirection === 'column' && !document.querySelector('.settings-page-picker, .settings-mobile-menu, .settings-context-tabs')");
    await openSettingsSection(cdp, '通用', 'general', '.settings-page[data-settings-page="general"]');
    await evalInPage(cdp, `(() => {
      const section = document.querySelector('.settings-page[data-settings-page="general"] [data-settings-section="sending"]');
      if (!section) throw new Error('Undo send setting section not found');
      const titles = [...section.querySelectorAll('strong')]
        .map((node) => node.textContent?.trim())
        .filter(Boolean);
      if (section.querySelector('.st-section-header') || titles.filter((title) => title === '撤销发送').length !== 1) {
        throw new Error('Undo send must render as one setting without a duplicate sending heading');
      }
      return true;
    })()`);
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"general\"] [data-settings-section=\"sending\"] [data-settings-search-control=\"undo-send-delay\"] [data-slot=\"select-value\"]')?.textContent.includes('10')");
    await pickUiSelect(cdp, '.settings-page[data-settings-page="general"] [data-settings-search-control="undo-send-delay"]', '5 秒');
    await waitForExpression(cdp, "localStorage.getItem('better-email.sendUndoDelaySeconds') === '5' && document.querySelector('[data-settings-section=\"sending\"]')?.innerText.includes('5 秒')");
    await openSettingsSection(cdp, '服务器与协议', 'providers', '.settings-page[data-settings-page="providers"]');
    await openSettingsAccountSwitcherMenu(cdp, '[data-context-item="account-scope-1"]');
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-1\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.settings-header-account-switcher[data-account-scope=\"1\"]') && document.querySelector('.settings-page[data-settings-page=\"providers\"]')?.innerText.includes('demo@better-email.local') && document.querySelector('.settings-provider-advanced')");
    await waitForExpression(cdp, "document.querySelector('.settings-provider-server-advanced > .settings-animated-disclosure-trigger')?.getAttribute('aria-expanded') === 'false' && !document.body.innerText.includes('兼容性验证') && [...document.querySelectorAll('.settings-nav button')].some((item) => item.textContent.trim() === '通用')");
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-providers-closed-desktop');
    await openDetails(cdp, '.settings-provider-server-advanced');
    await waitForExpression(cdp, "document.querySelector('.settings-provider-server-advanced > .settings-animated-disclosure-trigger')?.getAttribute('aria-expanded') === 'true' && document.querySelector('.settings-provider-server-advanced')?.textContent.includes('IMAP 与 SMTP 地址') && !document.body.innerText.includes('兼容性矩阵')");
    await waitForExpression(cdp, "(() => { const page = document.querySelector('.settings-page')?.getBoundingClientRect(); const header = document.querySelector('.settings-page-header')?.getBoundingClientRect(); const content = document.querySelector('.settings-page-content')?.getBoundingClientRect(); const scope = document.querySelector('.settings-header-account-switcher'); return page && header && content && scope?.dataset.accountScope === '1' && header.bottom <= content.top + 1 && !document.querySelector('.settings-account-tabs, .settings-account-workspace'); })()");
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-providers-desktop');
    await assertSettingsProvidersGeometry(cdp, '服务器页 1440x980');
    // shadcn/Base UI Select: verify the portaled option list is visible, labelled
    // with the same settings typography, and keyboard-dismissable.
    await evalInPage(cdp, "document.querySelector('.settings-page[data-settings-page=\"providers\"] .provider-select-trigger--compact')?.click()");
    await waitForExpression(cdp, "[...document.querySelectorAll('.provider-select-content [role=\"option\"]')].some((item) => item.textContent?.includes('Outlook')) && document.querySelector('.provider-select-trigger--compact')?.getAttribute('aria-expanded') === 'true'");
    await sleep(180);
    await captureScreenshot(cdp, 'settings-providers-select-open');
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
    });
    await waitForExpression(cdp, "document.querySelector('.provider-select-trigger--compact')?.getAttribute('aria-expanded') !== 'true' && !document.querySelector('.provider-select-content[data-open]')");
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1180,
      height: 760,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 1180');
    await waitForSettingsPageStable(cdp);
    await assertSettingsProvidersGeometry(cdp, '服务器页 1180x760');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 780,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 430');
    await assertSettingsNoHorizontalOverflow(cdp, '服务器页 430x780');
    await assertSettingsLayoutContract(cdp, '服务器页 窄屏布局契约 430x780', 'narrow');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 1440');
    await waitForSettingsPageStable(cdp);
    await openSettingsSection(cdp, '登录与安全', 'auth', '.settings-page[data-settings-page="auth"]');
    await waitForExpression(cdp, "document.querySelector('.settings-credential-panel')?.innerText.includes('本地凭据存储') && document.querySelector('.credential-safety-points')?.innerText.includes('保存后清空输入框') && document.querySelector('.settings-credential-panel')?.innerText.includes('验证登录')");
    await waitForExpression(cdp, "document.querySelector('.settings-credential-panel .credential-guide-card') && document.querySelector('.credential-provider-tag')");
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-auth-desktop');
    await waitForExpression(cdp, "document.querySelector('.settings-auth-guide')?.innerText.includes('邮箱登录') || document.querySelector('.settings-auth-guide')?.innerText.includes('授权码登录')");
    await assertSettingsAuthAlignment(cdp, '认证 授权码模式 1440x980');
    await assertSettingsLayoutContract(cdp, '认证页 桌面布局契约 1440x980', 'desktop');
    await fillInput(cdp, '.credential-input-shell input', 'local-smoke-app-password');
    await waitForExpression(cdp, "document.querySelector('.settings-credential-panel')?.innerText.includes('保存并验证') && document.querySelector('.credential-input-tools button[aria-label=\"显示凭据\"]')");
    await evalInPage(cdp, "document.querySelector('.credential-input-tools button[aria-label=\"显示凭据\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.credential-input-shell input')?.type === 'text' && document.querySelector('.credential-input-tools button[aria-label=\"隐藏凭据\"]')");
    await evalInPage(cdp, "document.querySelector('.credential-input-tools button[aria-label=\"清空凭据输入\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.credential-input-shell input')?.value === '' && document.querySelector('.credential-input-shell input')?.type === 'password' && document.querySelector('.settings-credential-panel')?.innerText.includes('验证登录')");
    await clickButton(cdp, '验证登录', "document.querySelector('.settings-credential-panel')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('登录验证通过') && !document.querySelector('[data-connection-diagnostics]') && !document.body.innerText.includes('只读验收')");
    await openSettingsSection(cdp, '同步', 'sync', '.settings-page[data-settings-page="sync"]');
    await openSettingsAccountSwitcherMenu(cdp, '[data-context-item="account-scope-2"]');
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-2\"]').click()");
    await waitForExpression(cdp, "(() => { const scope = document.querySelector('.settings-header-account-switcher'); const page = document.querySelector('.settings-page[data-settings-page=\"sync\"]'); return scope?.dataset.accountScope === '2' && scope?.innerText.includes('design@better-email.local') && page?.innerText.includes('Projects/Alpha'); })()");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"sync\"]')?.innerText.includes('查看文件夹状态并手动刷新邮件') && [...document.querySelectorAll('.settings-page[data-settings-page=\"sync\"] button')].some((item) => item.textContent.includes('同步邮件')) && !document.body.innerText.includes('同步调度与限流')");
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-sync-desktop');
    await waitForExpression(cdp, "document.querySelector('[data-imap-mailbox=\"Projects/Alpha\"]')?.innerText.includes('未同步') && !document.querySelector('.mailbox-grid, .mailbox-map-card')");
    await clickButton(cdp, '创建并同步', "document.querySelector('[data-imap-mailbox=\"Projects/Alpha\"]')");
    await waitForExpression(cdp, "document.querySelector('[data-imap-mailbox=\"Projects/Alpha\"]')?.innerText.includes('等待同步') && document.querySelector('[data-slot=\"select-trigger\"][aria-label=\"选择 Projects/Alpha 的本地文件夹\"]')");
    await clickButton(cdp, '同步邮件', "document.querySelector('.settings-page[data-settings-page=\"sync\"]')");
    await waitForExpression(cdp, "document.body.innerText.includes('4 个已映射文件夹')");
    await openSettingsSection(cdp, '通用', 'general', '.settings-page[data-settings-page="general"]');
    await waitForExpression(cdp, "document.body.innerText.includes('只提醒 VIP') && document.body.innerText.includes('免打扰') && !document.body.innerText.includes('账号通知优先级') && !document.querySelector('.notification-account-grid')");
    await openSettingsSection(cdp, '隐私与安全', 'privacy', '.settings-page[data-settings-page="privacy"]');
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"privacy\"]')?.innerText.includes('允许加载远程图片') && document.querySelector('.settings-page[data-settings-page=\"privacy\"]')?.innerText.includes('提示外部发件人') && !document.querySelector('.settings-page[data-settings-page=\"privacy\"] [data-slot=\"select-trigger\"][aria-label=\"配置账号\"]')");
    await openSettingsSection(cdp, '数据与存储', 'backup', '.settings-page[data-settings-page="backup"]');
    await waitForExpression(cdp, "document.querySelector('[data-storage-total]')?.textContent !== '—' && document.querySelector('[data-storage-reclaimable]')?.textContent.includes('MB') && ![...document.querySelectorAll('.settings-storage-actions button')].find((item) => item.textContent.includes('清理缓存'))?.disabled");
    await waitForSettingsPageStable(cdp);
    await captureScreenshot(cdp, 'settings-storage-desktop');
    await clickButton(cdp, '清理缓存', "document.querySelector('.settings-storage-actions')");
    await waitForExpression(cdp, "document.querySelector('.dialog-card[role=\"dialog\"]')?.innerText.includes('仅保存在本机、没有服务器副本的附件不会被清理') && document.querySelector('.dialog-card-summary')?.innerText.includes('MB')");
    await evalInPage(cdp, `(() => {
      const backdrop = document.querySelector('.dialog-backdrop');
      const dialog = backdrop?.querySelector('.dialog-card[role="dialog"]');
      const workspace = document.querySelector('.settings-workspace');
      if (!backdrop || !dialog || !workspace) {
        throw new Error('Storage confirmation portal is incomplete');
      }
      const backdropZIndex = Number.parseInt(getComputedStyle(backdrop).zIndex, 10);
      const workspaceZIndex = Number.parseInt(getComputedStyle(workspace).zIndex, 10);
      if (!Number.isFinite(backdropZIndex) || backdropZIndex <= workspaceZIndex) {
        throw new Error('Storage confirmation portal is hidden behind Settings');
      }
      const bounds = dialog.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0
        || bounds.right <= 0 || bounds.bottom <= 0
        || bounds.left >= window.innerWidth || bounds.top >= window.innerHeight) {
        throw new Error('Storage confirmation dialog is outside the visible viewport');
      }
      if (getComputedStyle(dialog).borderRadius !== '12px') {
        throw new Error('Storage confirmation dialog does not use the shared modal radius');
      }
    })()`);
    await captureScreenshot(cdp, 'settings-storage-confirm');
    await clickButton(cdp, '确认清理', "document.querySelector('.dialog-card')");
    await waitForExpression(cdp, "!document.querySelector('.dialog-card') && document.querySelector('[data-storage-reclaimable]')?.textContent === '0 B' && [...document.querySelectorAll('.settings-storage-actions button')].find((item) => item.textContent.includes('清理缓存'))?.disabled && document.querySelector('.status-line')?.textContent.includes('已释放')");
    await clickButton(cdp, '导出本地备份');
    await waitForExpression(cdp, "document.body.innerText.includes('/tmp/better-email-backup.json') && document.body.innerText.includes('凭据未包含')");

    await openSettingsSection(cdp, '联系人', 'contacts', '.settings-page[data-settings-page="contacts"]');
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"contacts\"] .contact-transfer-actions') && (document.querySelectorAll('.contact-tool-row').length > 0 || document.querySelector('.settings-page[data-settings-page=\"contacts\"]')?.innerText.includes('暂无联系人'))");
    await evalInPage(cdp, `(() => {
      const transparent = (value) => value === 'rgba(0, 0, 0, 0)' || value === 'transparent';
      const transferLabels = [...document.querySelectorAll('.contact-transfer-actions button')]
        .map((button) => button.textContent.trim());
      if (JSON.stringify(transferLabels) !== JSON.stringify(['导入联系人', '导出 vCard'])) {
        throw new Error('Contact transfer actions are incomplete or unlabeled');
      }
      const addButton = document.querySelector('.contact-primary-actions .st-btn-primary');
      if (!addButton || transparent(getComputedStyle(addButton).backgroundColor)) {
        throw new Error('Contact primary action is not visually distinct');
      }
    })()`);
    const contactsNeedSeed = await evalInPage(cdp, "![...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('ada@example.com'))");
    if (contactsNeedSeed) {
      await openContactCreateDialog(cdp);
      await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Ada');
      await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'ada@example.com');
      await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
      await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已新增：Ada') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('ada@example.com'))");
      await openContactCreateDialog(cdp);
      await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Security Team');
      await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'security@example.com');
      await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
      await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已新增：Security Team') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('security@example.com'))");
    }
    await clickButton(cdp, '编辑', "[...document.querySelectorAll('.contact-tool-row')].find((row) => row.innerText.includes('ada@example.com'))");
    await waitForExpression(cdp, "document.querySelector('.contact-edit-form')");
    await fillInput(cdp, '.contact-edit-form input[placeholder="显示名称"]', 'Ada Lovelace');
    await fillInput(cdp, '.contact-edit-form textarea[placeholder="alias@example.com"]', 'ada@work.example.com');
    await clickButton(cdp, '保存', "document.querySelector('.contact-edit-form')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已更新：Ada Lovelace') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('Ada Lovelace') && row.innerText.includes('ada@example.com'))");
    await evalInPage(cdp, "(() => { const row = [...document.querySelectorAll('.contact-tool-row')].find((item) => item.innerText.includes('ada@example.com')); const button = row?.querySelector('.settings-contact-main'); if (!button) throw new Error('Ada contact details trigger not found'); button.click(); })()");
    await waitForExpression(cdp, "document.querySelector('.settings-contact-dialog[role=\"dialog\"]')?.innerText.includes('ada@work.example.com')");
    await clickButton(cdp, '设为 VIP', "document.querySelector('.settings-contact-dialog')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('已设为 VIP：Ada Lovelace') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('★ Ada Lovelace') && row.innerText.includes('ada@example.com')) && JSON.parse(localStorage.getItem('better-email.notificationPolicy')).vipSenders.includes('ada@work.example.com')");
    await evalInPage(cdp, "(() => { const button = document.querySelector('.settings-contact-dialog .settings-contact-dialog-close'); if (!button) throw new Error('Contact details close button not found'); button.click(); })()");
    await waitForExpression(cdp, "!document.querySelector('.settings-contact-dialog')");
    await openContactCreateDialog(cdp);
    await fillInput(cdp, '.contact-create-form input[placeholder="联系人名称"]', 'Delete Me');
    await fillInput(cdp, '.contact-create-form input[placeholder="name@example.com"]', 'delete-me@example.com');
    await clickButton(cdp, '确认添加', "document.querySelector('.contact-create-form')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已新增：Delete Me') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('delete-me@example.com'))");
    await evalInPage(cdp, "(() => { const row = [...document.querySelectorAll('.contact-tool-row')].find((item) => item.innerText.includes('delete-me@example.com')); const button = row?.querySelector('.settings-contact-main'); if (!button) throw new Error('Delete Me contact details trigger not found'); button.click(); })()");
    await waitForExpression(cdp, "document.querySelector('.settings-contact-dialog[role=\"dialog\"]')?.innerText.includes('delete-me@example.com')");
    await clickButton(cdp, '删除', "document.querySelector('.settings-contact-dialog')");
    await waitForExpression(cdp, "document.querySelector('.dialog-card') && document.querySelector('.dialog-card')?.innerText.includes('删除联系人')");
    await clickButton(cdp, '确认', "document.querySelector('.dialog-card')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人已删除：Delete Me') && !document.querySelector('.settings-modal').innerText.includes('delete-me@example.com')");
    await clickButton(cdp, '导入联系人', "document.querySelector('.contact-transfer-actions')");
    await clickButton(cdp, '选择文件', "document.querySelector('.contact-import-dialog')");
    await waitForExpression(cdp, "document.querySelector('.contact-import-preview-list') && document.querySelector('.contact-import-dialog')?.innerText.includes('导入预览') && document.querySelector('.contact-import-dialog')?.innerText.includes('新增 1') && document.querySelector('.contact-import-dialog')?.innerText.includes('无效 1')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.contact-import-preview-row')].some((row) => row.innerText.includes('import.new@example.com'))");
    await clickButton(cdp, '确认导入', "document.querySelector('.contact-import-dialog')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('联系人导入完成：新增 1、合并 0、跳过 1') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('import.new@example.com')) && document.querySelector('.contact-import-result')");
    await clickButton(cdp, '完成', "document.querySelector('.contact-import-result')");
    await waitForExpression(cdp, "!document.querySelector('.contact-import-dialog') && [...document.querySelectorAll('.contact-tool-row')].some((row) => row.innerText.includes('import.new@example.com'))");
    await clickButton(cdp, '导出 vCard', "document.querySelector('.contact-transfer-actions')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('已导出') && document.querySelector('.status-line')?.textContent.includes('/tmp/better-email-contacts.vcf')");

    await openSettingsSection(cdp, '自动化', 'rules', '.settings-page[data-settings-page="rules"]');
    await waitForExpression(cdp, "document.querySelector('.settings-rule-editor') && document.querySelector('.settings-rule-builder') && document.querySelector('.settings-rule-action-chips') && document.querySelector('.settings-rule-advanced') && (document.querySelector('.settings-rule-item') || document.querySelector('.settings-page[data-settings-page=\"rules\"] .st-empty')) && document.querySelector('.settings-page[data-settings-page=\"rules\"] .settings-rule-editor input[placeholder=\"规则名称\"]')");
    const ruleOverflow1440 = await evalInPage(
      cdp,
      `(() => {
        const page = document.querySelector('.settings-page');
        const content = document.querySelector('.settings-content');
        return {
          page: { scrollWidth: page.scrollWidth, clientWidth: page.clientWidth },
          content: { scrollWidth: content.scrollWidth, clientWidth: content.clientWidth },
        };
      })()`,
    );
    console.log(`规则页 1440x980 溢出检查: ${JSON.stringify(ruleOverflow1440)}`);
    if (ruleOverflow1440.page.scrollWidth > ruleOverflow1440.page.clientWidth || ruleOverflow1440.content.scrollWidth > ruleOverflow1440.content.clientWidth) {
      throw new Error(`规则页 1440x980 横向溢出: ${JSON.stringify(ruleOverflow1440)}`);
    }
    await assertAnimatedDisclosureMotion(cdp, '.settings-rule-advanced', '规则语法');
    await evalInPage(cdp, `(async () => {
      const trigger = document.querySelector('.settings-rule-advanced > .settings-animated-disclosure-trigger');
      trigger.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      trigger.click();
    })()`);
    await waitForExpression(cdp, "document.querySelector('.settings-rule-advanced > .settings-animated-disclosure-trigger')?.getAttribute('aria-expanded') === 'true'");
    await fillInput(cdp, '.settings-rule-editor input[placeholder="规则名称"]', 'Smoke Rule');
    await pickUiSelect(cdp, '.settings-rule-builder [data-slot="select-trigger"][aria-label="规则条件字段"]', '主题');
    await fillInput(cdp, '.settings-rule-builder input[placeholder="关键词或邮箱"]', 'Smoke');
    await pickUiSelect(cdp, '.settings-rule-builder [data-slot="select-trigger"][aria-label="规则标签动作"]', '工作');
    await clickButton(cdp, '加星标', "document.querySelector('.settings-rule-action-chips')");
    await waitForExpression(cdp, "document.querySelector('input[aria-label=\"规则条件语法\"]').value === 'subject contains Smoke' && document.querySelector('input[aria-label=\"规则动作语法\"]').value.includes('apply label 工作') && document.querySelector('input[aria-label=\"规则动作语法\"]').value.includes('star')");
    await clickButton(cdp, '新增规则', "document.querySelector('.settings-rule-editor')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('规则已保存：Smoke Rule') && document.querySelector('.settings-page[data-settings-page=\"rules\"]')?.innerText.includes('Smoke Rule')");
    await clickButton(cdp, '编辑', "[...document.querySelectorAll('.settings-rule-item')].find((item) => item.textContent.includes('Smoke Rule'))");
    await waitForExpression(cdp, "document.querySelector('.settings-rule-editor input[placeholder=\"规则名称\"]')?.value === 'Smoke Rule'");
    await fillInput(cdp, '.settings-rule-editor input[placeholder="规则名称"]', 'Smoke Rule 改');
    await clickButton(cdp, '更新规则', "document.querySelector('.settings-rule-editor')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('规则已保存：Smoke Rule 改') && [...document.querySelectorAll('.settings-rule-item')].some((item) => item.textContent.includes('Smoke Rule 改'))");
    await clickButton(cdp, '删除', "[...document.querySelectorAll('.settings-rule-item')].find((item) => item.textContent.includes('Smoke Rule 改'))");
    await waitForExpression(cdp, "document.querySelector('.dialog-card') && document.querySelector('.dialog-card')?.innerText.includes('删除规则')");
    await clickButton(cdp, '确认', "document.querySelector('.dialog-card')");
    await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('规则已删除：Smoke Rule 改') && ![...document.querySelectorAll('.settings-rule-item')].some((item) => item.textContent.includes('Smoke Rule 改'))");
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 780,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, 'window.innerWidth === 430');
    await waitForSettingsPageStable(cdp);
    const ruleOverflow430 = await evalInPage(
      cdp,
      `(() => {
        const page = document.querySelector('.settings-page');
        const content = document.querySelector('.settings-content');
        return {
          page: { scrollWidth: page.scrollWidth, clientWidth: page.clientWidth },
          content: { scrollWidth: content.scrollWidth, clientWidth: content.clientWidth },
        };
      })()`,
    );
    console.log(`规则页 430x780 溢出检查: ${JSON.stringify(ruleOverflow430)}`);
    if (ruleOverflow430.page.scrollWidth > ruleOverflow430.page.clientWidth || ruleOverflow430.content.scrollWidth > ruleOverflow430.content.clientWidth) {
      throw new Error(`规则页 430x780 横向溢出: ${JSON.stringify(ruleOverflow430)}`);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 980,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitForExpression(cdp, "window.innerWidth === 1440 && !document.querySelector('.app-shell.is-mobile-app')");
    await waitForSettingsPageStable(cdp);

    await assertSettingsPagesEnterable(cdp, '收口后设置核心页可进入 1440x980', [
      { id: 'general', label: '通用' },
      { id: 'ai', label: 'AI 接入' },
      { id: 'mcp', label: 'MCP' },
      { id: 'accounts', label: '账号信息' },
      { id: 'providers', label: '服务器与协议' },
      { id: 'auth', label: '登录与安全' },
      { id: 'about', label: '关于' },
    ]);
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"about\"] .settings-about-brand') && !document.querySelector('.settings-about-hero .st-section-header')");
    await openSettingsSection(cdp, '账号信息', 'accounts', '.settings-page[data-settings-page="accounts"]');
    // 账号页头部为独立设置外壳契约：无旧版保存动作栏，保存与验证在账号配置/认证页内。
    await waitForExpression(cdp, "document.querySelector('.settings-header-actions button[aria-label=\"关闭设置\"]') && !document.querySelector('.settings-action-bar')");
    await evalInPage(cdp, "(() => { const button = document.querySelector('.settings-modal header button[aria-label=\"关闭设置\"]') ?? [...document.querySelectorAll('.settings-modal header button')].find((item) => item.textContent.includes('关闭')); if (!button) throw new Error('Settings close button not found'); button.click(); })()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal')");
    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('Design remote sync sample')");
    await evalInPage(
      cdp,
      "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Design remote sync sample')).click()",
    );
    await waitForExpression(cdp, "document.querySelector('.reader-more-menu') && document.querySelector('.reader-more-menu summary')");
    await openDetails(cdp, '.reader-more-menu');
    await waitForExpression(cdp, "[...document.querySelectorAll('.reader-more-menu button')].some((item) => item.textContent.trim() === 'Alpha')");
    await clickButton(cdp, 'Alpha', "document.querySelector('.reader-more-menu')");
    await waitForExpression(cdp, "document.querySelector('.undo-snackbar')?.innerText.includes('远端邮件已移动到 Projects/Alpha')");
    await clickButton(cdp, '设置');
    await waitForExpression(cdp, "document.querySelector('.settings-modal')");
    await openSettingsSection(cdp, '账号信息', 'accounts', '.settings-page[data-settings-page="accounts"]');
    await clickButton(cdp, '添加账号', "document.querySelector('.settings-page[data-settings-page=\"accounts\"]')");
    await waitForExpression(cdp, "document.querySelector('.settings-account-add-dialog')");
    await fillInput(cdp, '.settings-account-add-dialog input[placeholder="name@example.com"]', 'qa-new@better-email.local');
    await clickButton(cdp, '手动配置', "document.querySelector('.settings-account-add-dialog')");
    await waitForExpression(cdp, "document.querySelector('.settings-account-add-dialog input[placeholder=\"默认使用邮箱地址\"]')");
    await fillInput(cdp, '.settings-account-add-dialog input[placeholder="默认使用邮箱地址"]', 'QA New');
    await clickButton(cdp, 'QQ 邮箱', "document.querySelector('.settings-account-add-dialog')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.settings-account-add-dialog input')].some((input) => input.value === 'imap.qq.com:993') && [...document.querySelectorAll('.settings-account-add-dialog input')].some((input) => input.value === 'smtp.qq.com:587')");
    await fillInput(cdp, '.settings-account-add-dialog input[autocomplete="new-password"]', 'qa-password-mock');
    await clickButton(cdp, '添加', "document.querySelector('.settings-account-add-dialog')");
    // 新建账号后应用会展示首次引导向导：跳过它以回到设置页。
    // A newly provisioned mock account always requires onboarding. Its lazy
    // bundle can mount after the account switcher updates; wait for the actual
    // surface so the skip cannot silently run before there is a button.
    await waitForExpression(cdp, "document.querySelector('.first-run-onboarding-backdrop')");
    await clickButton(cdp, '跳过全部', "document.querySelector('.first-run-onboarding-backdrop')");
    await waitForExpression(cdp, "!document.querySelector('.first-run-onboarding-backdrop')");
    await waitForExpression(cdp, "document.querySelector('.settings-header-account-switcher[data-account-scope]:not([data-account-scope=\"all\"])')?.innerText.includes('qa-new@better-email.local') && document.querySelector('.settings-account-detail[data-current-account-id]')?.innerText.includes('qa-new@better-email.local')");
    await waitForExpression(cdp, "document.querySelector('.account-switcher')?.innerText.includes('qa-new@better-email.local') && document.querySelector('.folder-list')?.innerText.includes('收件箱') && document.querySelector('.folder-list')?.innerText.includes('已发送') && document.querySelector('.folder-list')?.innerText.includes('草稿箱') && document.querySelector('.folder-list')?.innerText.includes('归档')");
    await openSettingsSection(cdp, '发件身份', 'identities', '.settings-page[data-settings-page="identities"]');
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"identities\"]')?.innerText.includes('QA New') && document.querySelector('.settings-page[data-settings-page=\"identities\"]')?.innerText.includes('1 个')");
    await openSettingsSection(cdp, '账号信息', 'accounts', '.settings-page[data-settings-page="accounts"]');
    await clickButton(cdp, '会话', "document.querySelector('.list-control-actions')");
    await waitForExpression(cdp, "document.querySelector('.thread-list') && document.querySelectorAll('.thread-card').length === 0");
    await clickButton(cdp, '邮件', "document.querySelector('.list-control-actions')");
    await waitForExpression(cdp, "document.querySelector('.message-list')");
    await waitForExpression(cdp, "document.querySelector('.settings-header-account-switcher[data-account-scope]:not([data-account-scope=\"all\"])')?.innerText.includes('qa-new@better-email.local') && document.querySelector('.settings-account-detail[data-current-account-id]')?.innerText.includes('qa-new@better-email.local')");
    await clickButton(cdp, '移除账号', "document.querySelector('.settings-account-detail[data-current-account-id]')");
    await waitForExpression(cdp, "document.querySelector('[data-account-remove-dialog]') && document.querySelector('[data-account-remove-confirm]').disabled");
    const removalDialogGeometry = await evalInPage(cdp, `(() => {
      if (document.querySelector('.first-run-onboarding-backdrop')) throw new Error('Onboarding still covers the account confirmation');
      const manageDialog = document.querySelector('.settings-account-manage-dialog');
      const manageHeader = manageDialog?.querySelector(':scope > header');
      const dialog = document.querySelector('[data-account-remove-dialog]');
      const header = dialog?.querySelector(':scope > header');
      const footer = dialog?.querySelector(':scope footer');
      if (!manageDialog || !manageHeader || !dialog || !header || !footer) {
        throw new Error('Account removal dialog structure is incomplete');
      }
      const pageTransform = getComputedStyle(document.querySelector('.settings-page')).transform;
      if (pageTransform !== 'none') throw new Error('Settings page transform creates a clipping context: ' + pageTransform);
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const rects = Object.fromEntries([
        ['manageDialog', manageDialog],
        ['manageHeader', manageHeader],
        ['dialog', dialog],
        ['header', header],
        ['footer', footer],
      ].map(([name, element]) => {
        const rect = element.getBoundingClientRect();
        return [name, { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left, height: rect.height }];
      }));
      const visible = [rects.manageDialog, rects.manageHeader, rects.dialog, rects.header, rects.footer].every((rect) => (
        rect.top >= 0 && rect.bottom <= viewport.height && rect.left >= 0 && rect.right <= viewport.width
      ));
      if (!visible) throw new Error('Account removal dialog is clipped: ' + JSON.stringify({ viewport, rects }));
      return { viewport, pageTransform, rects };
    })()`);
    console.log(`Account removal dialog geometry: ${JSON.stringify(removalDialogGeometry)}`);
    await captureScreenshot(cdp, 'settings-account-removal-confirm');
    await fillInput(cdp, 'input[aria-label="输入邮箱地址确认移除"]', 'wrong@better-email.local');
    await waitForExpression(cdp, "document.querySelector('[data-account-remove-confirm]').disabled");
    await fillInput(cdp, 'input[aria-label="输入邮箱地址确认移除"]', 'qa-new@better-email.local');
    await waitForExpression(cdp, "!document.querySelector('[data-account-remove-confirm]').disabled");
    await evalInPage(cdp, "document.querySelector('[data-account-remove-confirm]').click()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal') && document.body.innerText.includes('已移除 qa-new@better-email.local') && document.querySelector('.account-switcher[data-account-scope=\"2\"]')?.innerText.includes('design@better-email.local')");
    await openAccountSwitcherMenu(cdp, '[data-context-item="account-scope-all"]');
    await waitForExpression(cdp, "document.querySelector('[data-context-item=\"account-scope-all\"]')");
    await waitForExpression(cdp, "![...document.querySelectorAll('[data-context-item^=\"account-scope-\"]')].some((item) => item.innerText.includes('qa-new@better-email.local'))");
    await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-all\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.account-switcher[data-account-scope=\"all\"]')?.innerText.includes('统一邮箱')");

    await clickButton(cdp, '写邮件');
    await waitForExpression(cdp, "document.querySelector('.composer .custom-select-summary[aria-label=\"发件人\"]')");
    await fillInput(cdp, '.composer input[role="combobox"]', 'ada@example.com');
    await fillInput(cdp, '.composer input[aria-label="主题"]', 'Smoke Undo Send');
    await fillComposerBody(cdp, '撤销发送路径验证');
    await evalInPage(cdp, "document.querySelector('.composer .composer-send-primary').click()");
    await waitForExpression(cdp, "document.querySelector('.message-toast-undo')?.innerText.includes('秒后发送') && document.querySelector('.message-toast-undo')?.innerText.includes('Smoke Undo Send')");
    await clickButton(cdp, '撤回发送', "document.querySelector('.message-toast-undo')");
    await waitForExpression(cdp, "!document.querySelector('.message-toast-undo') && document.body.innerText.includes('已撤回发送：Smoke Undo Send')");
    await closeComposer(cdp);
    await clickButton(cdp, '草稿', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('Smoke Undo Send')");

    await clickButton(cdp, '写邮件');
    await fillInput(cdp, '.composer input[role="combobox"]', 'ada@example.com');
    await fillInput(cdp, '.composer input[aria-label="主题"]', 'Smoke Auto Send');
    await fillComposerBody(cdp, '延迟发送到期路径验证');
    await evalInPage(cdp, "document.querySelector('.composer .composer-send-primary').click()");
    await waitForExpression(cdp, "document.querySelector('.message-toast-undo')?.innerText.includes('Smoke Auto Send')");
    await waitForExpression(cdp, "!document.querySelector('.message-toast-undo') && document.body.innerText.includes('发件箱已处理完成')", 12_000);
    await closeComposer(cdp);
    await clickButton(cdp, '已发送', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('Smoke Auto Send')");
    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('安全检查清单')");

    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((button) => button.textContent.includes('安全检查清单')).click()");
    await waitForExpression(cdp, "document.querySelector('.reader-actions button[aria-label=\"归档\"]')");
    await evalInPage(cdp, "document.querySelector('.reader-actions button[aria-label=\"归档\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.undo-snackbar') && document.body.innerText.includes('归档') && document.body.innerText.includes('撤销')");
    await evalInPage(
      cdp,
      "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }))",
    );
    await waitForExpression(cdp, "document.body.innerText.includes('已撤销：归档') && document.body.innerText.includes('安全检查清单')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Design review invitation'))");
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Design review invitation')); if (!card) throw new Error('Design review invitation card not found for reader refresh'); card.click(); })()",
    );
    await waitForExpression(cdp, "document.body.innerText.includes('Please review the attached design proposal')");
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('安全检查清单')); if (!card) throw new Error('安全检查清单 card not found for reader refresh'); card.click(); })()",
    );
    await waitForExpression(cdp, "document.querySelector('.quick-reply-entry')");
    await clickButton(cdp, '回复 Security Team', "document.querySelector('.quick-reply')");
    await waitForExpression(cdp, "document.activeElement === document.querySelector('.quick-reply textarea')");
    await fillInput(cdp, '.quick-reply textarea', '收到，我会继续跟进。');
    await clickButton(cdp, '发送回复', "document.querySelector('.quick-reply')");
    await waitForExpression(cdp, "document.body.innerText.includes('快速回复将在 5 秒后发送') && document.querySelector('.quick-reply textarea').value === ''");
    await waitForExpression(
      cdp,
      "(() => { const calls = window.__betterEmailMockInvocations || []; const call = [...calls].reverse().find((entry) => entry.command === 'queue_outbox_message' && entry.args?.input?.subject === 'Re: 安全检查清单'); return call?.args?.threading?.in_reply_to === '<mock-1-1@better-email.local>' && call.args.threading.references === '<mock-1-1@better-email.local>'; })()",
    );
    // 快速回复使用延迟发送；先等其完成，避免后台完成提示覆盖后续转发断言的状态栏。
    await waitForExpression(cdp, "document.body.innerText.includes('发件箱已处理完成')", 10_000);
    await evalInPage(cdp, "(() => { const button = document.querySelector('.reader-message-actions button[aria-label=\"稍后处理\"]'); if (!button) throw new Error('Reader snooze action not found'); button.click(); })()");
    await waitForExpression(cdp, "document.querySelector('.snooze-dialog') && document.querySelectorAll('[data-snooze-preset]').length === 4 && document.querySelector('input[aria-label=\"自定义稍后处理时间\"]')");
    await evalInPage(cdp, "document.querySelector('[data-snooze-preset=\"tomorrow\"]').click()");
    await waitForExpression(cdp, "!document.querySelector('.snooze-dialog') && document.body.innerText.includes('已设为稍后处理')");
    await clickButton(cdp, '稍后处理', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.body.innerText.includes('安全检查清单') && document.body.innerText.includes('稍后到')");
    await evalInPage(cdp, "(() => { const button = document.querySelector('.reader-message-actions button[aria-label=\"取消稍后处理\"]'); if (!button) throw new Error('Reader unsnooze action not found'); button.click(); })()");
    await waitForExpression(cdp, "document.body.innerText.includes('已取消稍后处理') && document.body.innerText.includes('安全检查清单')");
    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length >= 2 && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单'))");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Design review invitation'))");
    await evalInPage(
      cdp,
      "(() => { const card = [...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Design review invitation')); if (!card) throw new Error('Design review invitation card not found for reader refresh'); card.click(); })()",
    );
    await waitForExpression(cdp, "document.body.innerText.includes('Please review the attached design proposal')");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('安全检查清单')).click()");
    await waitForExpression(cdp, "document.querySelector('.reader-html') && document.querySelector('.reader-more-menu')");
    await openDetails(cdp, '.reader-more-menu');
    await clickButton(cdp, '导出 EML', "document.querySelector('.reader-more-menu')");
    await waitForExpression(cdp, "document.body.innerText.includes('邮件已导出为 /tmp/安全检查清单.eml')");
    await openDetails(cdp, 'article .label-menu');
    await clickButton(cdp, '重要', "document.querySelector('article .label-menu')");
    await waitForExpression(cdp, "!document.querySelector('article .label-menu button.label-select-btn.active')");
    await openDetails(cdp, 'article .label-menu');
    await clickButton(cdp, '重要', "document.querySelector('article .label-menu')");
    await waitForExpression(cdp, "document.querySelector('article .label-menu button.label-select-btn.active')");
    await waitForExpression(
      cdp,
      "document.querySelector('.reader-html')?.shadowRoot?.querySelector('img[src=\"/inline-image-preview.svg\"]')",
      10_000,
    );
    await evalInPage(
      cdp,
      "document.querySelector('.reader-html')?.shadowRoot?.querySelector('img[src=\"/inline-image-preview.svg\"]')?.scrollIntoView({ block: 'center', inline: 'nearest' })",
    );
    await waitForExpression(
      cdp,
      "(() => { const host = document.querySelector('.reader-html'); const image = host?.shadowRoot?.querySelector('img[src=\"/inline-image-preview.svg\"]'); const summary = document.querySelector('.attachment-summary-toggle'); const attachmentText = document.querySelector('.attachment-section')?.innerText || ''; return image?.complete && image.naturalWidth > 0 && summary?.getAttribute('aria-expanded') === 'false' && !document.querySelector('.attachments') && attachmentText.includes('security-checklist.pdf') && !attachmentText.includes('better-email-inline-logo'); })()",
      15_000,
    );
    await clickButton(cdp, '下载', "document.querySelector('.attachment-section')");
    await waitForExpression(cdp, "document.querySelector('.attachment-transfer-status')?.innerText.includes('64 KB 下载进度') && document.querySelector('.attachment-summary-toggle')?.getAttribute('aria-expanded') === 'true' && document.querySelectorAll('.attachments > div').length === 1 && [...document.querySelectorAll('.attachment-section button')].some((item) => item.textContent.includes('重试')) && document.body.innerText.includes('附件下载失败')");
    await evalInPage(cdp, "document.querySelectorAll('details[open]').forEach((item) => { item.open = false; }); document.querySelector('button[aria-label=\"关闭撤销提示\"]')?.click();");
    await captureScreenshot(cdp, 'attachment-download-retry');
    await clickButton(cdp, '重试', "document.querySelector('.attachment-section')");
    await waitForExpression(cdp, "document.body.innerText.includes('附件已从 64 KB 继续下载：security-checklist.pdf') && document.body.innerText.includes('打开')");
    // 转发是阅读器的一级操作，和回复并列；更多菜单只保留低频整理动作。
    await evalInPage(cdp, "document.querySelector('.reader-more-menu[open]')?.removeAttribute('open')");
    await clickButton(cdp, '转发', "document.querySelector('.reader-actions')");
    await waitForExpression(cdp, "document.querySelector('.composer') && document.querySelector('.composer input[aria-label=\"主题\"]')?.value === 'Fwd: 安全检查清单' && document.querySelector('.composer-attachment-list')?.innerText.includes('security-checklist.pdf') && document.querySelector('.status-line')?.textContent.includes('已带入 1 个附件')");
    await captureScreenshot(cdp, 'forward-with-source-attachment');
    await closeComposer(cdp);
    await openCardContextMenu(cdp, '安全检查清单');
    await clickContextMenuItem(cdp, '标为垃圾邮件');
    await waitForExpression(cdp, "document.body.innerText.includes('已标为垃圾邮件：安全检查清单')");
    await clickButton(cdp, '垃圾邮件', "document.querySelector('.primary-folder-list')");
    await waitForExpression(cdp, "document.querySelector('.folder.active[data-folder-role=\"spam\"]') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单') && item.getAttribute('data-folder-role') === 'spam')");
    await openCardContextMenu(cdp, '安全检查清单', 'spam');
    await waitForExpression(cdp, "[...document.querySelectorAll('.context-menu:not([aria-hidden=true]) button')].some((item) => item.textContent.includes('不是垃圾邮件'))");
    await clickContextMenuItem(cdp, '不是垃圾邮件');
    await waitForExpression(cdp, "document.body.innerText.includes('已标记为不是垃圾邮件：安全检查清单')");

    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单'))");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('安全检查清单')).click()");
    await waitForExpression(cdp, "document.querySelector('.reader-more-menu')");
    await openDetails(cdp, '.reader-more-menu');
    await clickButton(cdp, '信任发件人', "document.querySelector('.reader-more-menu')");
    await waitForExpression(cdp, "document.body.innerText.includes('已信任发件人远程图片：security@example.com')");
    await openDetails(cdp, '.reader-more-menu');
    await clickButton(cdp, '阻止该发件人', "document.querySelector('.reader-more-menu')");
    await waitForExpression(cdp, "document.querySelector('.folder.active[data-folder-role=\"spam\"]') && [...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('安全检查清单'))");

    await clickButton(cdp, '收件箱', "document.querySelector('.folder-list')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Design review invitation'))");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Design review invitation')).click()");
    await waitForExpression(cdp, "document.querySelector('.reader-translate-action')");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Low memory digest 01')).click()");
    await waitForExpression(cdp, "!document.querySelector('.reader-translate-action')");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Design review invitation')).click()");
    await waitForExpression(cdp, "document.querySelector('.reader-translate-action')");
    await evalInPage(cdp, "localStorage.setItem('better-email.aiService', JSON.stringify({ enabled: false, serviceType: 'http', endpoint: '', apiKey: '', defaultModel: 'gpt-4o-mini', timeoutSeconds: 30, privacyAcknowledged: false })); location.reload()");
    await waitForExpression(cdp, "document.querySelector('.app-shell') && document.body.innerText.includes('Better Email')");
    await waitForExpression(cdp, "[...document.querySelectorAll('.message-card')].some((item) => item.textContent.includes('Design review invitation'))");
    await evalInPage(cdp, "[...document.querySelectorAll('.message-card')].find((item) => item.textContent.includes('Design review invitation')).click()");
    await waitForExpression(cdp, "document.querySelector('.reader-translate-action')");
    await clickButton(cdp, '翻译为中文', "document.querySelector('.reader-context-row')");
    await waitForExpression(cdp, "[...document.querySelectorAll('[role=\"alert\"]')].some((item) => item.textContent.includes('AI 服务已关闭')) && !document.body.innerText.includes('mock 译文')");

    // Translation can finish before the deferred attachment/body completion.
    // This path verifies expanding the ready inline editor; the loading-body
    // fallback to a full composer is covered separately by ReaderPane tests.
    await waitForExpression(cdp, "document.querySelector('.quick-reply-entry') && !document.querySelector('.composer')");
    await evalInPage(cdp, "(() => { const button = document.querySelector('.reader-actions button[title=\"回复\"]') ?? document.querySelector('.reader-actions button[aria-label=\"回复\"]'); if (!button) throw new Error('Reply button not found'); button.click(); })()");
    await waitForExpression(cdp, "document.activeElement === document.querySelector('.quick-reply textarea') && !document.querySelector('.composer')");
    await fillInput(cdp, '.quick-reply textarea', '继续当前快速回复');
    await clickButton(cdp, '展开回复', "document.querySelector('.quick-reply')");
    await waitForExpression(cdp, "document.querySelector('.composer') && [...document.querySelectorAll('.composer-recipient-chip-copy')].some((item) => item.getAttribute('title') === 'alice@partner.example.com')");
    await waitForExpression(cdp, "document.querySelector('.composer-richtext-body')?.textContent.includes('继续当前快速回复')");
    await waitForExpression(cdp, "!document.querySelector('.composer-risk-banner')");
    await pickCustomSelect(cdp, '.composer .custom-select-summary[aria-label="发件人"]', 'design@better-email.local');
    await waitForExpression(cdp, "document.querySelector('.composer-risk-banner')?.innerText.includes('正在回复其他账号的邮件')");
    await evalInPage(cdp, "document.querySelector('.composer .composer-send-primary').click()");
    await waitForExpression(cdp, "document.querySelector('.dialog-card')?.innerText.includes('跨邮箱发送提醒')");
    await clickButton(cdp, '返回修改', "document.querySelector('.dialog-card')");
    await waitForExpression(cdp, "!document.querySelector('.dialog-card') && document.querySelector('.composer')");
    await pickCustomSelect(cdp, '.composer .custom-select-summary[aria-label="发件人"]', 'demo@better-email.local');
    await waitForExpression(cdp, "!document.querySelector('.composer-risk-banner')");
    await closeComposer(cdp);

    await clickButton(cdp, '设置');
    await waitForExpression(cdp, "document.querySelector('.settings-modal')");
    await openSettingsSection(cdp, 'AI 接入', 'ai', '.settings-page[data-settings-page="ai"]');
    await sleep(800);
    await evalInPage(cdp, "(() => { const checkbox = document.querySelector('.settings-page[data-settings-page=\"ai\"] [data-slot=\"switch\"]'); if (!checkbox) throw new Error('AI enable switch not found'); if (checkbox.getAttribute('aria-checked') !== 'true') checkbox.click(); })()");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"ai\"] [data-slot=\"switch\"]')?.getAttribute('aria-checked') === 'true'");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"ai\"]')?.innerText.includes('OpenAI 兼容 API') && !document.querySelector('.settings-page[data-settings-page=\"ai\"]')?.innerText.includes('本地演示') && !document.querySelector('.settings-page[data-settings-page=\"ai\"] .custom-select-summary')");
    await openSettingsSection(cdp, 'MCP', 'mcp', '.settings-page[data-settings-page="mcp"]');
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"mcp\"]')?.innerText.includes('MCP 服务') && document.querySelector('.settings-page[data-settings-page=\"mcp\"]')?.innerText.includes('MCP 服务端点')");
    await evalInPage(cdp, "document.querySelector('.settings-page[data-settings-page=\"mcp\"] [role=\"switch\"][aria-label=\"启用 MCP\"]')?.click()");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide[role=\"dialog\"]') && document.querySelector('.settings-mcp-guide #settings-mcp-endpoint')");
    await fillInput(cdp, '#settings-mcp-endpoint', 'https://mcp.smoke.example/mcp');
    await fillInput(cdp, '#settings-mcp-token', 'smoke-token');
    await withStep('MCP guide responsive, theme and text scaling matrix', () => testMcpGuideLayouts(cdp, {
      evaluate: evalInPage, viewport: setUiViewport, fill: fillInput, wait: waitForExpression, screenshot: captureScreenshot,
    }));
    await clickButton(cdp, '初始化与提示词', "document.querySelector('.settings-mcp-guide')");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide [role=\"tabpanel\"] textarea[aria-label=\"初始化连接提示词\"]')?.value.includes('notifications/initialized')");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide').getAnimations({subtree:true}).every(animation => animation.playState === 'finished')");
    await captureScreenshot(cdp, 'settings-mcp-guide-prompts');
    await clickButton(cdp, '连接信息', "document.querySelector('.settings-mcp-guide')");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide [role=\"tabpanel\"] #settings-mcp-endpoint')?.value === 'https://mcp.smoke.example/mcp'");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide-footer button[aria-label=\"保存并启用\"]') && !document.querySelector('.settings-mcp-guide-footer button[aria-label=\"保存并启用\"]')?.disabled");
    await clickButton(cdp, '保存并启用', "document.querySelector('.settings-mcp-guide')");
    await waitForExpression(cdp, "!document.querySelector('.settings-mcp-guide') && document.querySelector('.settings-page[data-settings-page=\"mcp\"] [role=\"switch\"][aria-label=\"启用 MCP\"]')?.getAttribute('aria-checked') === 'true'");
    await clickButton(cdp, '查看连接信息', "document.querySelector('.settings-page[data-settings-page=\"mcp\"]')");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide')");
    await evalInPage(cdp, "(() => { const input = document.querySelector('.settings-mcp-guide #settings-mcp-endpoint'); if (!input) throw new Error('MCP endpoint input not found'); input.click(); input.focus(); })()");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide') && document.activeElement?.id === 'settings-mcp-endpoint'");
    await evalInPage(cdp, "document.querySelector('.settings-mcp-guide-backdrop')?.click()");
    await waitForExpression(cdp, "!document.querySelector('.settings-mcp-guide') && document.querySelector('.settings-page[data-settings-page=\"mcp\"] [role=\"switch\"][aria-label=\"启用 MCP\"]')?.getAttribute('aria-checked') === 'true'");
    await clickButton(cdp, '查看连接信息', "document.querySelector('.settings-page[data-settings-page=\"mcp\"]')");
    await waitForExpression(cdp, "document.querySelector('.settings-mcp-guide')");
    await evalInPage(cdp, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
    await waitForExpression(cdp, "!document.querySelector('.settings-mcp-guide') && document.querySelector('.settings-page[data-settings-page=\"mcp\"] [role=\"switch\"][aria-label=\"启用 MCP\"]')?.getAttribute('aria-checked') === 'true'");
    await openSettingsSection(cdp, 'AI 接入', 'ai', '.settings-page[data-settings-page="ai"]');
    // 浏览器冒烟测试不伪造 AI 结果；真实 AI 请求只在 Tauri 桌面端执行。
    await evalInPage(cdp, "localStorage.setItem('better-email.aiService', JSON.stringify({ enabled: false, serviceType: 'http', endpoint: '', apiKey: '', defaultModel: 'gpt-4o-mini', timeoutSeconds: 30, privacyAcknowledged: false }));");
    await openSettingsSection(cdp, '模板', 'templates', '.settings-page[data-settings-page="templates"]');
    await waitForExpression(cdp, "[...document.querySelectorAll('.settings-page[data-settings-page=\"templates\"] button')].some((item) => item.textContent.includes('新建模板'))");
    await clickButton(cdp, '新建模板', "document.querySelector('.settings-page[data-settings-page=\"templates\"]')");
    await waitForExpression(cdp, "document.querySelector('.template-editor')");
    await fillInput(cdp, '.template-editor input[placeholder="模板名称"]', 'Smoke 设置模板');
    await fillInput(cdp, '.template-editor input[placeholder^="邮件主题"]', '你好 {{contact.name}}');
    await fillInput(cdp, '.template-editor textarea', '您好 {{contact.name}}，\n\n这是模板正文。\n\n{{signature}}');
    await clickButton(cdp, '保存模板', "document.querySelector('.template-editor')");
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=\"templates\"]')?.innerText.includes('Smoke 设置模板')");
    await clickButton(cdp, 'AI 生成', "document.querySelector('.settings-page[data-settings-page=\"templates\"]')");
    await waitForExpression(cdp, "document.querySelector('.template-ai-body')");
    await fillInput(cdp, '.template-ai-generator input[placeholder^="描述模板用途"]', '向新客户介绍产品');
    await clickButton(cdp, 'AI 生成', "document.querySelector('.template-ai-generator')");
    await sleep(1000);
    await waitForExpression(cdp, "!document.querySelector('.template-ai-preview') && /AI 接入尚未开启|请先配置 AI 服务|浏览器预览不执行真实 AI 请求|MCP 服务未开启/.test(document.body.innerText)");
    await evalInPage(cdp, "(() => { const button = document.querySelector('.settings-modal header button[aria-label=\"关闭设置\"]') ?? [...document.querySelectorAll('.settings-modal header button')].find((item) => item.textContent.includes('关闭')); if (!button) throw new Error('Settings close button not found'); button.click(); })()");
    await waitForExpression(cdp, "!document.querySelector('.settings-modal')");

    await captureComposeReferenceFixture(cdp);

    await setUiViewport(cdp, 1040, 720);
    await evalInPage(
      cdp,
      `location.href = ${JSON.stringify(`${url}/?window=settings&section=mcp`)}`,
    );
    await waitForExpression(cdp, "document.querySelector('.app-shell.standalone-settings-window .settings-workspace.is-standalone') && document.querySelector('.settings-page[data-settings-page=\"mcp\"]')", 45_000);
    await waitForExpression(cdp, "['web', 'macos', 'windows', 'linux'].includes(document.body.dataset.settingsWindowPlatform)");
    await evalInPage(cdp, "document.body.dataset.settingsWindowPlatform = 'macos'");
    await waitForExpression(cdp, "document.body.dataset.settingsWindowPlatform === 'macos'");
    const standaloneSettingsSnapshot = await evalInPage(cdp, `(() => {
      const workspace = document.querySelector('.settings-workspace.is-standalone');
      const shell = document.querySelector('.settings-shell[data-standalone="true"]');
      const header = document.querySelector('.settings-main-header');
      const title = document.querySelector('.settings-main-header .settings-title');
      const dragRegion = document.querySelector('.settings-titlebar-drag-region[data-tauri-drag-region]');
      const sidebar = document.querySelector('.settings-nav');
      const workspaceRect = workspace?.getBoundingClientRect();
      const shellRect = shell?.getBoundingClientRect();
      const headerRect = header?.getBoundingClientRect();
      const titleRect = title?.getBoundingClientRect();
      const dragRect = dragRegion?.getBoundingClientRect();
      const sidebarRect = sidebar?.getBoundingClientRect();
      const shellStyle = shell ? getComputedStyle(shell) : null;
      const titlebarSidebarStyle = header ? getComputedStyle(header, '::before') : null;
      return {
        hasMailChrome: Boolean(document.querySelector('.app-titlebar, .app-shell > .sidebar, .message-list-panel, .reader-panel')),
        hasDuplicateClose: Boolean(document.querySelector('.settings-main-header [aria-label="关闭设置"]')),
        workspaceFillsViewport: Boolean(workspaceRect)
          && Math.abs(workspaceRect.width - window.innerWidth) <= 1
          && Math.abs(workspaceRect.height - window.innerHeight) <= 1,
        shellFillsViewport: Boolean(shellRect)
          && Math.abs(shellRect.width - window.innerWidth) <= 1
          && Math.abs(shellRect.height - window.innerHeight) <= 1,
        borderWidth: shellStyle?.borderWidth ?? null,
        borderRadius: shellStyle?.borderRadius ?? null,
        boxShadow: shellStyle?.boxShadow ?? null,
        macTrafficLightsSafe: Boolean(titleRect) && titleRect.left >= 84,
        dragRegionFillsHeader: Boolean(dragRect && headerRect)
          && Math.abs(dragRect.left - headerRect.left) <= 1
          && Math.abs(dragRect.right - headerRect.right) <= 1
          && Math.abs(dragRect.height - headerRect.height) <= 1,
        sidebarPlaneContinuesThroughTitlebar: Boolean(sidebarRect && titlebarSidebarStyle)
          && Math.abs(parseFloat(titlebarSidebarStyle.width) - sidebarRect.width) <= 1
          && titlebarSidebarStyle.backgroundColor === getComputedStyle(sidebar).backgroundColor,
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth + 1
          && document.body.scrollWidth <= window.innerWidth + 1,
      };
    })()`);
    console.log(`[ui-smoke] standalone-settings geometry ${JSON.stringify(standaloneSettingsSnapshot)}`);
    if (
      standaloneSettingsSnapshot.hasMailChrome
      || standaloneSettingsSnapshot.hasDuplicateClose
      || !standaloneSettingsSnapshot.workspaceFillsViewport
      || !standaloneSettingsSnapshot.shellFillsViewport
      || standaloneSettingsSnapshot.borderWidth !== '0px'
      || standaloneSettingsSnapshot.borderRadius !== '0px'
      || standaloneSettingsSnapshot.boxShadow !== 'none'
      || !standaloneSettingsSnapshot.macTrafficLightsSafe
      || !standaloneSettingsSnapshot.dragRegionFillsHeader
      || !standaloneSettingsSnapshot.sidebarPlaneContinuesThroughTitlebar
      || !standaloneSettingsSnapshot.noHorizontalScroll
    ) {
      throw new Error(`Standalone settings geometry contract failed: ${JSON.stringify(standaloneSettingsSnapshot)}`);
    }
    await captureScreenshot(cdp, 'settings-standalone-window-1040');

    await setUiViewport(cdp, 960, 700);
    await evalInPage(
      cdp,
      `location.href = ${JSON.stringify(`${url}/?window=compose`)}`,
    );
    await waitForExpression(cdp, "document.querySelector('.standalone-composer-app .composer-backdrop.is-native-window')", 45_000);
    await waitForExpression(cdp, "['web', 'macos', 'windows', 'linux'].includes(document.body.dataset.composerWindowPlatform)");
    await evalInPage(cdp, "document.body.dataset.composerWindowPlatform = 'macos'");
    await waitForExpression(cdp, "document.body.dataset.composerWindowPlatform === 'macos'");
    const standaloneComposerMacSnapshot = await evalInPage(cdp, `(() => {
      const header = document.querySelector('.composer-editor-header');
      const title = document.querySelector('.composer-editor-header .composer-title-copy strong');
      const dragRegion = document.querySelector('.composer-titlebar-drag-region[data-tauri-drag-region]');
      const headerRect = header?.getBoundingClientRect();
      const titleRect = title?.getBoundingClientRect();
      const dragRect = dragRegion?.getBoundingClientRect();
      return {
        hasMailChrome: Boolean(document.querySelector('.app-titlebar, .app-shell > .sidebar, .message-list-panel, .reader-panel, .standalone-window-chrome')),
        hasDuplicateClose: Boolean(document.querySelector('.composer-editor-header [aria-label="关闭写信窗口"], .composer-editor-header [aria-label="收起写信"]')),
        macTrafficLightsSafe: Boolean(titleRect) && titleRect.left >= 84,
        dragRegionFillsHeader: Boolean(dragRect && headerRect)
          && Math.abs(dragRect.left - headerRect.left) <= 1
          && Math.abs(dragRect.right - headerRect.right) <= 1
          && Math.abs(dragRect.height - headerRect.height) <= 1,
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth + 1
          && document.body.scrollWidth <= window.innerWidth + 1,
      };
    })()`);
    console.log(`[ui-smoke] standalone-composer macOS geometry ${JSON.stringify(standaloneComposerMacSnapshot)}`);
    if (
      standaloneComposerMacSnapshot.hasMailChrome
      || standaloneComposerMacSnapshot.hasDuplicateClose
      || !standaloneComposerMacSnapshot.macTrafficLightsSafe
      || !standaloneComposerMacSnapshot.dragRegionFillsHeader
      || !standaloneComposerMacSnapshot.noHorizontalScroll
    ) {
      throw new Error(`Standalone composer macOS geometry contract failed: ${JSON.stringify(standaloneComposerMacSnapshot)}`);
    }

    await evalInPage(cdp, "document.body.dataset.composerWindowPlatform = 'windows'");
    await waitForExpression(cdp, "document.body.dataset.composerWindowPlatform === 'windows'");
    const standaloneComposerWinSnapshot = await evalInPage(cdp, `(() => {
      const title = document.querySelector('.composer-editor-header .composer-title-copy strong');
      const titleRect = title?.getBoundingClientRect();
      return {
        windowsNormalPadding: Boolean(titleRect) && titleRect.left < 50,
      };
    })()`);
    console.log(`[ui-smoke] standalone-composer Windows geometry ${JSON.stringify(standaloneComposerWinSnapshot)}`);
    if (!standaloneComposerWinSnapshot.windowsNormalPadding) {
      throw new Error(`Standalone composer Windows geometry contract failed: ${JSON.stringify(standaloneComposerWinSnapshot)}`);
    }
    await captureScreenshot(cdp, 'composer-standalone-window-960');

    await openComposeContacts(cdp);
    const nativeWideContacts = await composeLayoutSnapshot(cdp);
    assertComposeContactsLayout(nativeWideContacts, '960 native');
    if (nativeWideContacts.contactsOverlay) throw new Error('Wide native composer must use a parallel contacts rail');
    await captureScreenshot(cdp, 'composer-standalone-contacts-960');
    await setUiViewport(cdp, 800, 700);
    await waitForExpression(cdp, "document.querySelector('.composer-contacts-panel[aria-modal=\"true\"]') && document.querySelector('.composer-editor-pane[inert]')");
    assertComposeContactsLayout(await composeLayoutSnapshot(cdp), '800 native');
    await captureScreenshot(cdp, 'composer-standalone-contacts-drawer-800');
    await closeComposeContacts(cdp);
    const returnedNativeEditor = await composeLayoutSnapshot(cdp);
    if (!returnedNativeEditor.editorUncompressed || returnedNativeEditor.editorInert) {
      throw new Error(`Native composer did not restore editable full-width content: ${JSON.stringify(returnedNativeEditor)}`);
    }
    await setUiViewport(cdp, 960, 700);

    if (checks.some((ok) => !ok)) throw new Error(`UI smoke checks failed: ${JSON.stringify(checks)}`);

    const report = {
      status: 'ok',
      url,
      assertions: [
        'main shell rendered',
        'Better Email brand mark rendered',
        'legacy SwiftMail settings migrate to better-email keys',
        'resizable panes persist across reload',
        'modern account switcher menu works',
        'more mailbox list stays inside sidebar',
        'favorite mailbox pin persists and can be removed',
        'unread filter auto-read clears unread dot without removing current result',
        'folder context menu marks all messages read',
        'folder context menu empties trash',
        'shortcut help opens from button and keyboard',
        'command palette opens and runs commands',
        'message list loaded',
        'single-message star syncs remote flagged state',
        'message context menu copies sender and subject',
        'reader warning displayed',
        'search works',
        'search scope switches folder account and all accounts',
        'saved search shortcuts work',
        'sidebar contact search stays removed',
        'contact settings edit opens',
        'contact command palette compose works',
        'mobile message list has a touch-scrolling owner',
        'mobile search dismissal clears its browser history state',
        'mobile mailbox sheet closes before compose and exposes contact picker',
        'mobile reader owns a touch-scrolling surface',
        'mobile settings root and section navigation return through browser history',
        'recipient autocomplete works',
        'recipient rows keep hover geometry',
        'composer templates and more use anchored overlays without an advanced details panel',
        'composer contacts rail opens and searches empty state',
        'composer contact rail exposes active state and target semantics',
        'composer schedule picker replaces native datetime control',
        'composer autosave restores after reload',
        'composer templates save and insert',
        'composer attachment chips work',
        'composer drag drop attachments work',
        'composer minimize restore works',
        'composer rich text html works',
        'composer sender identity selector works',
        'composer signature insertion works',
        'composer draft save syncs remote drafts',
        'bulk star and label actions work',
        'keyboard select all bulk action and escape clear work',
        'thread view opens conversations',
        'thread actions and context menu work',
        'thread mute persists and remains available from reader actions',
        'thread scope follows search and active account',
        'message drag drop move and undo works',
        'custom folder create rename and move works',
        'trash restore syncs the remote inbox',
        'permanent delete syncs remote expunge',
        'manual spam and not-spam correction works',
        'reader sender trust and block actions work',
        'reader translation offered only for foreign mails and toggles original/translated',
        'cross-account send risk banner and confirm dialog work',
        'ai service settings save and test connection',
        'template settings manage and ai-generate templates',
        'outbox queue and cancel works',
        'settings application surface opens',
        'standalone settings renderer fills its native window without mail chrome',
        'standalone settings uses a unified transparent macOS titlebar with safe traffic-light spacing',
        'standalone composer renderer fills its native window without mail chrome',
        'standalone composer uses safe traffic-light clearance on macOS and native padding on Windows',
        'settings navigation renders one page at a time',
        'settings desktop sidebar switches standalone pages',
        'settings narrow layout uses native root and detail navigation',
        'settings page hierarchy stays isolated from legacy header and footer styles',
        'settings provider and auth cards stay edge-aligned at desktop sizes',
        'settings provider page keeps advanced server fields contained and removes internal validation UI',
        'settings content column has no horizontal overflow on narrow viewports',
        'settings desktop and narrow layout contracts hold',
        'settings five core pages stay enterable',
        'settings low-frequency account creation stays folded and background feedback stays hidden',
        'settings connection test only appears on relevant pages',
        'settings primary sections open without redundant disclosure',
        'MCP enable opens a connection guide with initialization prompts',
        'MCP guide saves connection details and closes safely on backdrop or Escape',
        'settings primary actions stay visible in header',
        'settings header save completes update flow',
        'storage management presents total usage and reclaimable attachment cache',
        'attachment cache clear uses confirmation and preserves recoverable data boundaries',
        'new account preset creation and scope switch work',
        'new account default folders and identity are available',
        'account removal requires exact email confirmation',
        'account removal clears scope and switches to a remaining account',
        'account switcher right click sets and labels default sender account',
        'unified compose uses the configured default sender account',
        'oauth pkce callback exchange and refresh flow works',
        'settings oauth result cards own namespaced classes',
        'settings oauth result cards preserve style and overflow contracts across viewports',
        'multi-account diagnostics target selected account',
        'provider-aware secure credential controls protect and clear local input',
        'provider-aware credential controls expose one clear save-and-verify path',
        'internal provider validation and technical diagnostics stay out of settings',
        'settings navigation is consolidated into seven top-level destinations',
        'settings account and tool details expose contextual secondary navigation',
        'settings omits developer-only security and sync diagnostics',
        'settings general keeps undo send as one setting without a duplicate heading',
        'remote custom mailbox creates and maps a local folder',
        'manual sync scans multiple mapped folders',
        'mapped custom mailbox resolves as a remote move target',
        'undo send delay settings persist',
        'undo send returns message to drafts',
        'scheduled send automatically flushes to sent',
        'local backup export works',
        'contact create edit detail delete and VIP sync works',
        'contact vCard import export works',
        'rules create flow works',
        'settings rule automation page owns namespaced rule classes',
        'rule editor create edit delete flows and advanced toggle work',
        'snooze and unsnooze flow works',
        'global keyboard undo restores archived message',
        'inline quick reply sends from reader',
        'inline quick reply preserves standard thread headers',
        'message EML export works',
        'label toggle works',
        'downloaded CID image renders inside the body without entering the attachment list',
        'sequential download all preserves failure resume and retry flow',
        'forward draft carries downloaded source attachments',
        'blocked sender rule moves message to spam',
        'remote image sender trust re-renders reader',
      ],
    };
    console.log(JSON.stringify(report, null, 2));
    console.log('[ui-smoke] ALL_ASSERTIONS_PASSED');
  } catch (error) {
    console.error(`UI smoke failed at ${currentStep}; elapsed=${formatDuration(Date.now() - startedAt)}; ${error?.message ?? error}`);
    if (cdp) {
      try {
        await captureScreenshot(cdp, 'failure-debug');
        console.error('Captured failure screenshot as ./tmp-ui-qa/failure-debug.png');
        const text = await evalInPage(cdp, "document.body.innerText");
        console.error('Page text content on failure:\n', text);
      } catch (e) {
        console.error('Failed to capture debug info:', e);
      }
    }
    throw error;
  } finally {
    stopWatchdog();
    if (cdp) cdp.close();
    await stopChild(chrome);
    await stopChild(vite);
    await removeDirWithRetry(profileDir);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
