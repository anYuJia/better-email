import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runNarrowWorkspaceCheck } from './ui-narrow-workspace.mjs';

// Slow and failed IPC fixtures run only in the explicitly seeded mock profile.
export async function runNavigationQuality(cdp, api) {
  const { evalInPage, setUiViewport, waitForExpression, captureScreenshot, url, captureDir } = api;
  const checks = [];
  const assert = async (expression, name) => {
    if (!await evalInPage(cdp, expression)) throw new Error(name);
    checks.push(name);
  };
  const selectFolder = async (role) => {
    await evalInPage(cdp, `document.querySelector('.folder[data-folder-role="${role}"] .folder-main').click()`);
  };
  await setUiViewport(cdp, 1180, 760);
  await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
  await waitForExpression(cdp, "document.querySelector('.message-card-main') && document.querySelector('.reader h1')");
  await runNarrowWorkspaceCheck(cdp, api, checks);
  for (const [width, height, scale] of [[960, 640, 2], [1180, 760, 1.5]]) {
    await setUiViewport(cdp, width, height);
    const restoreFixture = `window.__restoreNarrowReader?.()`;
    try {
      await evalInPage(cdp, `(() => {
        const header = document.querySelector('.reader-header');
        const address = header.querySelector('.reader-sender-email, .reader-sender-email-text');
        const selector = '.reader-sender-email, .reader-sender-email-text, .reader-sender-name, .reader-recipient-summary, .reader-actions button.primary-action, .reader-ai-trigger';
        const nodes = [...header.querySelectorAll(selector)];
        const sizes = nodes.map(el => parseFloat(getComputedStyle(el).fontSize));
        const oldSizes = nodes.map(el => el.style.fontSize);
        const originalAddress = address.textContent;
        window.__restoreNarrowReader = () => {
          address.textContent = originalAddress;
          nodes.forEach((el, i) => { el.style.fontSize = oldSizes[i]; });
          delete window.__restoreNarrowReader;
        };
        address.textContent = 'notifications-from-the-finance-and-operations-team@very-long-organizational-domain.example.com';
        nodes.forEach((el, i) => { el.style.fontSize = sizes[i] * ${scale} + 'px'; });
      })()`);
      await assert(`(() => {
        const header = document.querySelector('.reader-header');
        const actions = header.querySelector('.reader-actions');
        const address = header.querySelector('.reader-sender-email, .reader-sender-email-text');
        const range = document.createRange();
        range.selectNodeContents(address);
        const hr = header.getBoundingClientRect(), ar = actions.getBoundingClientRect();
        const visible = [...actions.querySelectorAll('.reader-more-menu > summary, .reader-reply-action, .reader-archive-action, .reader-snooze-action, .reader-ai-trigger')];
        return range.getClientRects().length > 1 && address.scrollWidth <= address.clientWidth + 1
          && Math.abs(ar.left - hr.left) <= 1 && visible.length >= 4 && visible.every(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return r.left >= hr.left - 1 && r.right <= hr.right + 1 && el.contains(hit);
          });
      })()`, `Narrow reader keeps the sender address and all actions visible at ${width}px / ${scale * 100}%`);
      await captureScreenshot(cdp, `reader-narrow-${width}-${scale * 100}pct`);
    } finally {
      await evalInPage(cdp, restoreFixture);
    }
  }
  await setUiViewport(cdp, 1180, 760);
  // Exercise help before opening the lazy composer. Its backdrop must not rely
  // on the composer's separately loaded CSS or become a sidebar grid item.
  await evalInPage(cdp, "document.querySelector('.shortcut-help-button').focus(); document.querySelector('.shortcut-help-button').click()");
  await waitForExpression(cdp, "document.querySelector('.shortcut-modal') && document.activeElement === document.querySelector('.shortcut-close-button')");
  await assert(`(() => {
    const backdrop = document.querySelector('.shortcut-backdrop');
    const modal = document.querySelector('.shortcut-modal').getBoundingClientRect();
    const screen = backdrop.getBoundingClientRect();
    const rowsFit = [...document.querySelectorAll('.shortcut-row')].every(row => {
      const label = row.querySelector('span').getBoundingClientRect();
      const keys = row.querySelector('div').getBoundingClientRect();
      return label.right <= keys.left + 1 || label.bottom <= keys.top + 1;
    });
    return backdrop.parentElement === document.body && getComputedStyle(backdrop).position === 'fixed'
      && Math.abs(screen.width - innerWidth) < 1 && Math.abs(screen.height - innerHeight) < 1
      && modal.width >= 700 && Math.abs(modal.left + modal.width / 2 - innerWidth / 2) < 2 && rowsFit;
  })()`, 'Shortcut help opens centered across the viewport before the composer loads');
  await captureScreenshot(cdp, 'shortcut-help-cold-start');
  for (const scale of [1.25, 1.5]) {
    await evalInPage(cdp, `(() => {
      for (const el of document.querySelectorAll('.shortcut-modal *')) {
        el.dataset.shortcutFontBase ||= getComputedStyle(el).fontSize;
        el.style.fontSize = parseFloat(el.dataset.shortcutFontBase) * ${scale} + 'px';
      }
    })()`);
    await assert(`(() => {
      const modal = document.querySelector('.shortcut-modal');
      return modal.scrollWidth <= modal.clientWidth + 1
        && [...modal.querySelectorAll('.shortcut-row')].every(row => {
          const label = row.querySelector('span').getBoundingClientRect();
          const keys = row.querySelector('div').getBoundingClientRect();
          return (label.right <= keys.left + 1 || label.bottom <= keys.top + 1)
            && row.scrollWidth <= row.clientWidth + 1;
        });
    })()`, `Shortcut help remains readable at ${scale * 100}% text size`);
    await captureScreenshot(cdp, `shortcut-help-${scale * 100}pct`);
  }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitForExpression(cdp, "!document.querySelector('.shortcut-modal') && document.activeElement === document.querySelector('.shortcut-help-button')");
  checks.push('Escape closes shortcut help and restores its opener');
  await evalInPage(cdp, `(() => {
    window.__pendingMailboxReads = [];
    window.__betterEmailMockCommandOverride = (command, args) => command === 'list_messages'
      ? new Promise((resolve, reject) => window.__pendingMailboxReads.push({ args, resolve, reject })) : null;
  })()`);
  await selectFolder('trash');
  await waitForExpression(cdp, 'window.__pendingMailboxReads.length === 1');
  await assert("document.querySelector('.folder[data-folder-role=trash] .folder-main').getAttribute('aria-current') === 'page' && !!document.querySelector('.mailbox-list-content[hidden]') && !!document.querySelector('.mailbox-load-state[aria-busy=true]')", 'Navigation feedback precedes the requested content');
  await assert("!document.querySelector('.reader h1') && !document.querySelector('.reader-actions')", 'Old message and actions are unavailable while navigating');
  await evalInPage(cdp, 'window.__navigationMutationStart = window.__betterEmailMockInvocations.length');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
  await assert("!window.__betterEmailMockInvocations.slice(window.__navigationMutationStart).some(call => /delete|move_message|set_message/.test(call.command))", 'Keyboard actions cannot mutate hidden stale mail');
  await captureScreenshot(cdp, 'navigation-1180-pending');
  await selectFolder('archive');
  await waitForExpression(cdp, 'window.__pendingMailboxReads.length === 2');
  await evalInPage(cdp, 'window.__pendingMailboxReads[0].resolve(null)');
  await assert("!!document.querySelector('.mailbox-list-content[hidden]') && document.querySelector('.folder[data-folder-role=archive] .folder-main').getAttribute('aria-current') === 'page'", 'Late response cannot expose the previous folder');
  await evalInPage(cdp, "window.__pendingMailboxReads[1].reject(new Error('模拟离线'))");
  await waitForExpression(cdp, "document.querySelector('.mailbox-load-state [role=alert] button')");
  await assert("!document.querySelector('.mailbox-load-state[aria-busy=true]')", 'Loading failure becomes an explicit retryable error');
  await captureScreenshot(cdp, 'navigation-1180-retry');
  await evalInPage(cdp, 'const retry = document.querySelector(".mailbox-load-state button"); retry.focus(); retry.click()');
  await waitForExpression(cdp, 'window.__pendingMailboxReads.length === 3 && document.querySelector(".mailbox-load-state[aria-busy=true]")');
  await assert("document.activeElement === document.querySelector('.message-list-panel')", 'Retry retains keyboard focus in the mail list while loading');
  await evalInPage(cdp, 'window.__betterEmailMockCommandOverride = null; window.__pendingMailboxReads[2].resolve(null)');
  await waitForExpression(cdp, "!document.querySelector('.mailbox-load-state') && !document.querySelector('.mailbox-list-content[hidden]')");
  await assert("document.activeElement === document.querySelector('.message-list-panel')", 'Retry releases loading and keeps keyboard focus after recovery');
  await selectFolder('inbox');
  await waitForExpression(cdp, "!document.querySelector('.mailbox-load-state') && document.querySelectorAll('.message-card-main').length > 3 && document.querySelector('.reader h1')");
  await evalInPage(cdp, `(() => {
    window.__pendingDetail = [];
    window.__betterEmailMockCommandOverride = (command, args) => command === 'get_message_detail'
      ? new Promise(resolve => window.__pendingDetail.push({ args, resolve })) : null;
    const row = document.querySelectorAll('.message-card')[3];
    window.__navigationExpectedSubject = row.querySelector('.subject')?.textContent;
    row.querySelector('.message-card-main').click();
  })()`);
  await waitForExpression(cdp, 'window.__pendingDetail.length > 0');
  await assert("document.querySelector('.reader h1')?.textContent === window.__navigationExpectedSubject", 'New summary header is visible while only its detail loads');
  await captureScreenshot(cdp, 'navigation-1180-detail-loading');
  await evalInPage(cdp, 'window.__betterEmailMockCommandOverride = null; window.__pendingDetail.forEach(item => item.resolve(null))');
  await waitForExpression(cdp, "!document.querySelector('.email-reader-skeleton-body') && document.querySelector('.reader h1')");
  await captureScreenshot(cdp, 'navigation-1180-settled');

  await evalInPage(cdp, "document.querySelector('.list-control-tabs > button:last-of-type').click()");
  await waitForExpression(cdp, `(() => {
    const active = document.querySelector('.list-control-tabs[data-active-mode="threads"] button[aria-pressed="true"]');
    const indicator = document.querySelector('.list-control-tab-indicator');
    return active && Math.abs(active.getBoundingClientRect().left - indicator.getBoundingClientRect().left) < 1;
  })()`);
  checks.push('Mode indicator settles under the active conversation tab');
  await evalInPage(cdp, "document.querySelector('.filter-menu > summary').click()");
  await waitForExpression(cdp, "document.querySelector('.filter-menu[open][data-menu-positioned=true]')");
  await assert(`(() => {
    const panel = document.querySelector('.filter-menu [role=menu]').getBoundingClientRect();
    const list = document.querySelector('.message-list-panel').getBoundingClientRect();
    return panel.left >= list.left && panel.right <= list.right;
  })()`, 'Filter menu opens inward within the message list pane');
  await evalInPage(cdp, "document.querySelector('.filter-menu [aria-checked=true]').click()");

  await setUiViewport(cdp, 1280, 800);
  for (const theme of ['light', 'dark']) {
    await evalInPage(cdp, `localStorage.setItem('better-email.theme-mode', '${theme}'); location.reload()`);
    await waitForExpression(cdp, `document.documentElement.dataset.theme === '${theme}' && document.querySelector('.reader-html') && document.querySelector('.message-card-main')`);
    await assert(`(() => {
      const read = document.querySelector('.message-card:not(.is-unread) .subject');
      const unread = document.querySelector('.message-card.is-unread .subject');
      const sender = unread?.closest('.message-card').querySelector('.sender');
      const readSender = read?.closest('.message-card').querySelector('.sender');
      const preview = read?.closest('.message-card').querySelector('p');
      const weight = element => Number(getComputedStyle(element).fontWeight);
      return read && unread && sender && readSender && preview
        && weight(unread) > weight(read) && weight(sender) >= weight(unread)
        && weight(sender) > weight(readSender) && weight(sender) <= 600
        && parseFloat(getComputedStyle(read).fontSize) > parseFloat(getComputedStyle(preview).fontSize)
        && read.closest('.message-card').getBoundingClientRect().height === 68;
    })()`, `Desktop list keeps a 68px row with subject and unread hierarchy in ${theme}`);
    await assert(`(() => {
      const actions = document.querySelector('.reader-actions');
      return actions?.querySelector('.reader-reply-action') && actions.querySelector('.reader-more-menu > summary')
        && !actions.querySelector('.reader-ai-trigger');
    })()`, `Desktop reader keeps reply visible without a competing AI button in ${theme}`);
    await captureScreenshot(cdp, `workspace-1280-${theme}`);
  }

  // Exercise native keyboard input after the earlier selection changed and
  // the reader was re-mounted, not just the submenu markup.
  const pressReaderMenuKey = async (key, code, windowsVirtualKeyCode) => {
    const event = { key, code, windowsVirtualKeyCode };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  await evalInPage(cdp, "document.querySelector('.reader-more-menu > summary').focus()");
  await pressReaderMenuKey('ArrowDown', 'ArrowDown', 40);
  await waitForExpression(cdp, "document.querySelector('.reader-more-menu[open][data-menu-positioned]')");
  await evalInPage(cdp, "document.querySelector('[data-context-item=reader-ai-tools]').focus({ preventScroll: true })");
  await pressReaderMenuKey('ArrowRight', 'ArrowRight', 39);
  await waitForExpression(cdp, "document.activeElement?.dataset.contextItem === 'ai-summary'");
  await captureScreenshot(cdp, 'reader-ai-desktop-overflow');
  await pressReaderMenuKey('Escape', 'Escape', 27);
  await waitForExpression(cdp, "!document.querySelector('.reader-more-menu[open]') && document.activeElement?.matches('.reader-more-menu > summary')");
  checks.push('Desktop AI submenu opens with the keyboard and closes back to More');

  await setUiViewport(cdp, 1024, 768);
  await waitForExpression(cdp, "document.querySelector('[data-narrow-sidebar-open]')?.getBoundingClientRect().width > 0");
  await evalInPage(cdp, "document.querySelector('[data-narrow-sidebar-open]').click()");
  await waitForExpression(cdp, "document.querySelector('.narrow-view-sidebar [data-narrow-sidebar-close]')?.getBoundingClientRect().width > 0");
  await assert(`(() => {
    const close = document.querySelector('[data-narrow-sidebar-close]');
    const r = close.getBoundingClientRect();
    const titlebar = document.querySelector('.app-titlebar').getBoundingClientRect();
    return r.top >= titlebar.bottom && close.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })()`, 'Narrow sidebar close remains visible and clickable below the titlebar');
  await captureScreenshot(cdp, 'workspace-1024-drawer');
  await evalInPage(cdp, "document.querySelector('.shortcut-help-button').focus(); document.querySelector('.shortcut-help-button').click()");
  await waitForExpression(cdp, "document.querySelector('.shortcut-modal') && document.activeElement === document.querySelector('.shortcut-close-button')");
  await assert(`(() => {
    const backdrop = document.querySelector('.shortcut-backdrop').getBoundingClientRect();
    const modal = document.querySelector('.shortcut-modal').getBoundingClientRect();
    return Math.abs(backdrop.width - innerWidth) < 1 && modal.width >= 700
      && Math.abs(modal.left + modal.width / 2 - innerWidth / 2) < 2;
  })()`, 'Shortcut help covers the window when opened from the narrow sidebar');
  await captureScreenshot(cdp, 'shortcut-help-1024');
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitForExpression(cdp, "!document.querySelector('.shortcut-modal') && document.activeElement === document.querySelector('.shortcut-help-button')");
  await evalInPage(cdp, "document.querySelector('[data-narrow-sidebar-close]').click()");
  await waitForExpression(cdp, "!document.querySelector('.narrow-view-sidebar') && document.activeElement?.hasAttribute('data-narrow-sidebar-open')");
  checks.push('Closing the narrow sidebar returns focus to its opener');
  // Bulk selection keeps the compact message text alignment and an accessible
  // checkbox at desktop and touch breakpoints, including enlarged text.
  for (const [width, height, theme, scale] of [
    [1440, 900, 'light', 1], [1280, 800, 'dark', 1], [1024, 768, 'light', 1],
    [390, 844, 'dark', 1], [393, 852, 'light', 1], [430, 932, 'dark', 1],
    [390, 844, 'light', 1.25], [430, 932, 'dark', 1.5],
  ]) {
    await setUiViewport(cdp, width, height);
    await evalInPage(cdp, `localStorage.setItem('better-email.theme-mode', '${theme}'); location.reload()`);
    await waitForExpression(cdp, "document.querySelectorAll('.message-card').length > 1");
    await evalInPage(cdp, `(() => {
      const row = document.querySelector('.message-card');
      window.__selectionBaseline = {
        padding: getComputedStyle(row).paddingLeft,
        senderLeft: row.querySelector('.sender').getBoundingClientRect().left,
      };
      row.querySelector('.message-select input').click();
    })()`);
    await waitForExpression(cdp, "document.querySelector('.message-card.is-selection-mode .message-select input:checked')");
    await waitForExpression(cdp, "getComputedStyle(document.querySelector('.message-card.is-selection-mode .message-leading')).opacity === '0'");
    if (scale !== 1) await evalInPage(cdp, `(() => {
      for (const el of document.querySelectorAll('.message-card *')) {
        el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * ${scale} + 'px';
      }
    })()`);
    await assert(`(() => {
      const rows = [...document.querySelectorAll('.message-card')].slice(0, 2);
      return rows.length === 2 && document.documentElement.scrollWidth <= innerWidth + 1 && rows.every(row => {
        const target = row.querySelector('.message-select').getBoundingClientRect();
        const input = row.querySelector('.message-select input');
        const sender = row.querySelector('.sender').getBoundingClientRect();
        const avatarOpacity = getComputedStyle(row.querySelector('.message-leading')).opacity;
        return getComputedStyle(row).paddingLeft === window.__selectionBaseline.padding
          && Math.abs(sender.left - window.__selectionBaseline.senderLeft) <= 1
          && getComputedStyle(input).borderRadius === '4px'
          && (innerWidth > 720 ? (row.querySelector('input').checked ? avatarOpacity === '0' : avatarOpacity === '1') : avatarOpacity === '0')
          && (innerWidth > 720 || (target.width >= 44 && target.height >= 44));
      }) && rows[0].querySelector('input').checked && !rows[1].querySelector('input').checked
        && getComputedStyle(rows[0].querySelector('input'), '::before').transform !== getComputedStyle(rows[1].querySelector('input'), '::before').transform;
    })()`, `Compact selection stays aligned at ${width}x${height}, ${theme}, ${scale * 100}%`);
    await captureScreenshot(cdp, `selection-${width}-${height}-${theme}-${scale * 100}`);
  }
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const mobile = width <= 720;
    await setUiViewport(cdp, width, height);
    await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.message-card-main')");
    await evalInPage(cdp, `(async () => {
      const state = await import('/src/mockTauri/state.ts');
      const sample = state.messages[0];
      for (const [i, account] of state.mockAccounts.slice(0, 2).entries()) {
        const inbox = state.folders.find(folder => folder.account_id === account.id && folder.role === 'inbox');
        state.messages.unshift({ ...sample, id: 99101 + i, account_id: account.id, account_email: account.email,
          folder_id: inbox.id, subject: 'ScopeFixture ' + (i === 1 ? 'foreign' : 'current'), received_at: '2030-02-01T00:00:00Z' });
      }
    })()`);
    if (mobile) {
      await evalInPage(cdp, "document.querySelector('[aria-label=\"打开邮箱导航\"]').click()");
      await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-account-address')");
      await evalInPage(cdp, "document.querySelector('.mobile-mailbox-account-address').closest('button').click()");
      await waitForExpression(cdp, "!document.querySelector('.mobile-mailbox-sheet')");
      await evalInPage(cdp, "document.querySelector('.mobile-inbox-actions [aria-label=\"搜索邮件\"]').click()");
    } else {
      await evalInPage(cdp, "document.querySelector('.sidebar .account-switcher-trigger').click()");
      await waitForExpression(cdp, "document.querySelector('[data-context-item=\"account-scope-1\"]')");
      await evalInPage(cdp, "document.querySelector('[data-context-item=\"account-scope-1\"]').click()");
      await waitForExpression(cdp, "document.querySelector('.sidebar .account-switcher[data-account-scope=\"1\"]')");
    }
    const searchForm = mobile ? '.mobile-search-form' : '.global-search-box';
    await waitForExpression(cdp, `document.querySelector('${searchForm} .search-scope-menu summary')`);
    await evalInPage(cdp, `document.querySelector('${searchForm} .search-scope-menu summary').click()`);
    await waitForExpression(cdp, `document.querySelector('${searchForm} .search-scope-menu[open] [role="menuitemradio"]')`);
    await evalInPage(cdp, `[...document.querySelectorAll('${searchForm} .search-scope-menu [role="menuitemradio"]')].find(item => item.textContent.trim().startsWith('全部账号')).click()`);
    await evalInPage(cdp, `(() => {
      const input = document.querySelector('${searchForm} input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'ScopeFixture foreign');
      input.dispatchEvent(new Event('input', { bubbles:true }));
    })()`);
    await evalInPage(cdp, `document.querySelector('${searchForm} input').form.requestSubmit()`);
    await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"99102\"]') && document.querySelectorAll('.message-card').length === 1");
    await assert(`(() => {
      const row = document.querySelector('.message-card[data-message-id="99102"]');
      return row.querySelector('.message-account-source')?.title.includes('design@better-email.local')
        && row.querySelector('.message-card-main').getAttribute('aria-label').includes('来源邮箱：design@better-email.local');
    })()`, `One cross-account search result keeps its mailbox visible and announced at ${width}px`);
    if (mobile) {
      await evalInPage(cdp, "document.querySelector('.mobile-inbox-header [aria-label=\"关闭搜索\"]').click()");
      await waitForExpression(cdp, "document.querySelector('.mobile-inbox-title-copy small')?.textContent.startsWith('全部已同步邮箱') && document.querySelector('.message-card[data-message-id=\"99102\"]')");
    }
    if (!mobile) {
      const chooseScope = async (label) => {
        await evalInPage(cdp, "document.querySelector('.global-search-box .search-scope-menu summary').click()");
        await waitForExpression(cdp, "document.querySelector('.global-search-box .search-scope-menu[open] [role=menuitemradio]')");
        await evalInPage(cdp, `[...document.querySelectorAll('.global-search-box .search-scope-menu [role=menuitemradio]')].find(item => item.textContent.trim().startsWith(${JSON.stringify(label)})).click()`);
      };
      await evalInPage(cdp, `window.__betterEmailMockCommandOverride = (command, args) =>
        command === 'list_messages' && args?.accountId === 1 && args?.query === 'ScopeFixture foreign'
          ? new Promise(resolve => { window.__finishOldAccountSearch = resolve; })
          : null`);
      try {
        await chooseScope('当前账号');
        await waitForExpression(cdp, "typeof window.__finishOldAccountSearch === 'function'");
        await chooseScope('全部账号');
        await waitForExpression(cdp, "document.querySelector('.status-line')?.textContent.includes('搜索范围已切换为：全部已同步邮箱') && document.querySelector('.message-card[data-message-id=\"99102\"]')");
        await evalInPage(cdp, "(async () => { window.__finishOldAccountSearch([]); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); })()");
        await assert("document.querySelector('.status-line')?.textContent.includes('搜索范围已切换为：全部已同步邮箱') && !!document.querySelector('.message-card[data-message-id=\"99102\"]')", 'Late account search cannot overwrite all-account rows or the announced scope');
      } finally {
        await evalInPage(cdp, "window.__betterEmailMockCommandOverride = null; delete window.__finishOldAccountSearch");
      }
    }
    await captureScreenshot(cdp, `cross-account-search-${width}`);
    await evalInPage(cdp, "document.querySelector('.message-card[data-message-id=\"99102\"] .message-card-main').click()");
    await waitForExpression(cdp, "document.querySelector('.reader h1')?.textContent.includes('ScopeFixture foreign')");
    await assert("document.querySelector('.reader-account-source')?.textContent === 'design@better-email.local'", `The reader identifies the other account at ${width}px`);
    if (!mobile) {
      await evalInPage(cdp, `(() => {
        const input = document.querySelector('.global-search-box input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'ScopeFixture');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await evalInPage(cdp, "document.querySelector('.global-search-box input').form.requestSubmit()");
      await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"99101\"]')");
      await evalInPage(cdp, "document.querySelector('.list-control-tabs > button:last-of-type').click()");
      await waitForExpression(cdp, "document.querySelector('.thread-card .thread-subject')?.textContent.includes('ScopeFixture')");
      await evalInPage(cdp, "document.querySelector('.thread-card').click()");
      await waitForExpression(cdp, "document.querySelector('.thread-stack .thread-message')");
      await assert(`(() => {
        const rows = [...document.querySelectorAll('.thread-message')];
        return rows.some(row => row.getAttribute('aria-label')?.includes('ScopeFixture current')
            && row.querySelector('.reader-account-source')?.textContent === 'demo@better-email.local')
          && rows.some(row => row.getAttribute('aria-label')?.includes('ScopeFixture foreign')
            && row.querySelector('.reader-account-source')?.textContent === 'design@better-email.local');
      })()`, 'A cross-account conversation loads and identifies its messages from both accounts');
      await captureScreenshot(cdp, 'cross-account-thread-1440');
      await evalInPage(cdp, "document.querySelector('.global-search-box .search-scope-menu summary').click()");
      await waitForExpression(cdp, "document.querySelector('.global-search-box .search-scope-menu[open] [role=menuitemradio]')");
      await evalInPage(cdp, "[...document.querySelectorAll('.global-search-box .search-scope-menu [role=menuitemradio]')].find(item => item.textContent.trim().startsWith('当前账号')).click()");
      await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"99101\"]') && !document.querySelector('.message-card[data-message-id=\"99102\"]') && !document.querySelector('.mailbox-list-content[hidden]')");
      await evalInPage(cdp, "document.querySelector('.list-control-tabs > button:last-of-type').click()");
      await waitForExpression(cdp, "document.querySelector('.thread-card .thread-subject')?.textContent === 'ScopeFixture current' && !document.querySelector('.thread-stack')");
      await evalInPage(cdp, "document.querySelector('.thread-card').click()");
      await waitForExpression(cdp, "document.querySelector('.thread-stack .thread-message')");
      await assert(`(() => {
        const rows = [...document.querySelectorAll('.thread-message')];
        return rows.some(row => row.getAttribute('aria-label')?.includes('ScopeFixture current'))
          && rows.every(row => !row.getAttribute('aria-label')?.includes('ScopeFixture foreign'));
      })()`, 'Changing the search back to the current account narrows conversation membership');
    }
  }
  await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
  await waitForExpression(cdp, "document.querySelector('.message-card-main')");
  await evalInPage(cdp, "document.querySelector('.message-card-main').click()");
  await waitForExpression(cdp, "document.querySelector('.reader-archive-action')");
  await evalInPage(cdp, "document.querySelector('.reader-archive-action').click()");
  await waitForExpression(cdp, "document.querySelector('.undo-snackbar') && document.querySelector('.mobile-screen-reader .reader-actions')");
  await assert(`(() => {
    const undo = document.querySelector('.undo-snackbar').getBoundingClientRect();
    const toolbar = document.querySelector('.reader-actions').getBoundingClientRect();
    return undo.bottom <= toolbar.top && undo.bottom <= innerHeight;
  })()`, 'Mobile archive undo leaves the reader toolbar reachable');
  await captureScreenshot(cdp, 'mobile-reader-undo');
  await setUiViewport(cdp, 1440, 900);
  await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
  await waitForExpression(cdp, "document.querySelectorAll('.message-card-main').length > 2");
  await evalInPage(cdp, `(() => {
    const [first, next] = document.querySelectorAll('.message-card');
    window.__keyboardArchive = [first.dataset.messageId, next.dataset.messageId];
    first.querySelector('.message-card-main').focus();
  })()`);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 });
  await waitForExpression(cdp, "document.querySelector('.context-menu [data-context-item=archive]')");
  for (let step = 0; step < 20; step += 1) {
    if (await evalInPage(cdp, "document.activeElement?.matches('.context-menu [data-context-item=archive]')")) break;
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  }
  if (!await evalInPage(cdp, "document.activeElement?.matches('.context-menu [data-context-item=archive]')")) {
    throw new Error('Keyboard navigation did not focus the Archive command');
  }
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r',
  });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitForExpression(cdp, "![...document.querySelectorAll('.message-card')].some(row => row.dataset.messageId === window.__keyboardArchive[0])");
  await assert("document.activeElement?.closest('.message-card')?.dataset.messageId === window.__keyboardArchive[1]", 'Desktop keyboard archive hands focus to the next message');
  await captureScreenshot(cdp, 'desktop-keyboard-archive');
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await setUiViewport(cdp, width, height);
    await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"2\"] .message-select input')");
    await evalInPage(cdp, `(() => {
      window.__betterEmailMockCommandOverride = (command, args) => {
        if (command === 'move_message_to_role' && args?.messageId === 2 && args.role === 'archive') {
          throw new Error('第二封邮件同步失败');
        }
        return null;
      };
      for (const id of [1, 2]) document.querySelector('.message-card[data-message-id="' + id + '"] .message-select input').click();
    })()`);
    await waitForExpression(cdp, "document.querySelector('.bulk-toolbar [aria-label=\"对选中的邮件执行：归档\"]')");
    if (width > 720) {
      await evalInPage(cdp, `(() => {
        const row = document.querySelector('.message-card:not(.is-selected)');
        window.__beforeSingleMenu = document.querySelector('.reader h1')?.textContent;
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 440, clientY: 330 }));
      })()`);
      await waitForExpression(cdp, "document.querySelector('.context-menu [data-context-item=archive]')");
      await assert(`document.querySelectorAll('.message-card.is-selected').length === 2
        && document.querySelector('.reader h1')?.textContent === window.__beforeSingleMenu`, 'Context click on another message preserves both selection and reader');
      await evalInPage(cdp, "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }))");
      await waitForExpression(cdp, "!document.querySelector('.context-menu:not([aria-hidden=true])')");
    }
    await evalInPage(cdp, `(() => {
      const failSecond = window.__betterEmailMockCommandOverride;
      window.__betterEmailMockCommandOverride = async (command, args) => {
        if (command === 'move_message_to_role' && args?.messageId === 1 && args.role === 'archive') {
          await new Promise(resolve => { window.__releaseArchive = resolve; });
        }
        return failSecond(command, args);
      };
    })()`);

    await evalInPage(cdp, "document.querySelector('.bulk-toolbar [aria-label=\"对选中的邮件执行：归档\"]').click()");
    await waitForExpression(cdp, "window.__releaseArchive && document.querySelector('.bulk-action-progress')?.textContent.includes('正在归档 2 封')");
    await assert("document.querySelector('.bulk-primary-action')?.disabled && document.querySelector('.bulk-more-menu > summary')?.getAttribute('aria-disabled') === 'true'", `Batch controls indicate pending work at ${width}px`);
    await evalInPage(cdp, "window.__releaseArchive()");

    await waitForExpression(cdp, `(() => {
      const selected = [...document.querySelectorAll('.message-card.is-selected')];
      return document.querySelector('.status-line')?.textContent.includes('已完成 1 封，1 封失败')
        && !document.querySelector('.message-card[data-message-id="1"]')
        && selected.length === 1 && selected[0].dataset.messageId === '2'
        && document.querySelector('.undo-snackbar')?.textContent.includes('1 封邮件');
    })()`);
    checks.push(`Partial archive reports its outcome, refreshes the inbox and retains failed selection at ${width}px`);
    if (width <= 720) {
      await assert(`(() => {
        const issue = document.querySelector('.bulk-action-issue');
        const buttons = [...document.querySelectorAll('.mobile-selection-toolbar :is(.bulk-primary-action, .bulk-more-menu > summary)')];
        return issue?.textContent.includes('已完成 1 封，1 封失败')
          && !document.querySelector('.message-toast.toast-error')
          && buttons.length > 0 && buttons.every(button => {
            const box = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          });
      })()`, 'Mobile bulk feedback leaves the retry controls reachable');
    }
    await captureScreenshot(cdp, `partial-bulk-archive-${width}`);
    await evalInPage(cdp, "document.querySelector('.undo-snackbar-action').click()");
    await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"1\"]') && document.querySelector('.message-card[data-message-id=\"2\"]') && document.querySelector('.status-line')?.textContent.includes('已撤销：批量归档')");
    checks.push(`Undo after a partial archive restores the successful message at ${width}px`);
    await evalInPage(cdp, `(() => {
      window.__retryArchiveIds = [];
      window.__betterEmailMockCommandOverride = (command, args) => {
        if (command === 'move_message_to_role' && args?.role === 'archive') window.__retryArchiveIds.push(args.messageId);
        return null;
      };
      [...document.querySelectorAll('.bulk-action-issue button')].find(button => button.textContent === '只重试失败项').click();
    })()`);
    await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"1\"]') && !document.querySelector('.message-card[data-message-id=\"2\"]') && !document.querySelector('.bulk-action-issue')");
    await assert("JSON.stringify(window.__retryArchiveIds) === '[2]'", `Only the failed message is retried at ${width}px`);

  }

  await setUiViewport(cdp, 1440, 900);
  await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
  await waitForExpression(cdp, `document.querySelector('.message-card[data-message-id="2"] .message-select input') && document.querySelector('.btn-load-more')`);
  await evalInPage(cdp, `(() => {
    for (const id of [1, 2]) document.querySelector('.message-card[data-message-id="' + id + '"] .message-select input').click();
    window.__betterEmailMockCommandOverride = async (command, args) => {
      if (command === 'list_messages' && args?.limit > 41) {
        if (!args.offset) await new Promise(resolve => { window.__releaseSlowSelectAll = resolve; });
        else window.__lateSelectionFetched = true;
      }
      return null;
    };
    document.querySelector('.list-control-row .message-selection-all input').click();
  })()`);
  await waitForExpression(cdp, "typeof window.__releaseSlowSelectAll === 'function'");
  await evalInPage(cdp, `document.querySelector('.message-card[data-message-id="1"] .message-select input').click(); window.__releaseSlowSelectAll()`);
  await waitForExpression(cdp, "window.__lateSelectionFetched && !document.querySelector('.message-list-footer')?.textContent.includes('正在读取全部邮件')");
  await assert(`JSON.stringify([...document.querySelectorAll('.message-card.is-selected')].map(row => row.dataset.messageId)) === '["2"]'`, 'A late select-all result cannot undo a manual deselection');
  await captureScreenshot(cdp, 'late-select-all-preserves-manual-selection');
  await setUiViewport(cdp, 1280, 800);
  await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
  await waitForExpression(cdp, "document.querySelector('.sidebar-footer')");
  await api.clickButton(cdp, '设置', "document.querySelector('.sidebar-footer, .narrow-navigation')");
  await waitForExpression(cdp, "document.querySelector('.settings-header-search input')");
  for (const [query, focus] of [['免打扰时段', 'quiet-hours'], ['自动下载附件', 'auto-download']]) {
    await api.fillInput(cdp, '.settings-header-search input', query);
    await waitForExpression(cdp, `[...document.querySelectorAll('[data-settings-search-result]:not(:disabled)')].some(result => result.textContent.includes(${JSON.stringify(query)}))`);
    await evalInPage(cdp, `[...document.querySelectorAll('[data-settings-search-result]:not(:disabled)')].find(result => result.textContent.includes(${JSON.stringify(query)})).focus()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await waitForExpression(cdp, `document.activeElement?.dataset.settingsSearchControl === ${JSON.stringify(focus)}`);
    checks.push(`Settings search focuses the exact ${focus} control by keyboard`);
  }
  if (captureDir) {
    mkdirSync(captureDir, { recursive: true });
    writeFileSync(join(captureDir, 'navigation-quality.json'), JSON.stringify({ checks }, null, 2));
  }
  console.log(JSON.stringify({ status: 'ok', navigationChecks: checks.length, captureDir }, null, 2));
}
