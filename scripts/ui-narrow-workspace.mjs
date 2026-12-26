export async function runNarrowWorkspaceCheck(cdp, api, checks) {
  const { evalInPage, setUiViewport, waitForExpression, captureScreenshot } = api;
  const assert = async (expression, label) => {
    if (!await evalInPage(cdp, expression)) throw new Error(label);
    checks.push(label);
  };
  const key = async (key, code, windowsVirtualKeyCode) => {
    const event = { key, code, windowsVirtualKeyCode };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  await setUiViewport(cdp, 960, 640);
  await waitForExpression(cdp, "document.querySelector('.list-folder-title') && document.querySelector('.reader-reply-action')");
  await captureScreenshot(cdp, 'narrow-workspace-960-start');
  // At the 360px list minimum the header is icon-only by design (UI_UX_SPEC
  // §46): filter and sort stay named through their accessible name and icon,
  // while their menus keep the full option text.
  await assert(`(() => {
    const scope = document.querySelector('.list-mailbox-scope');
    const triggers = [...document.querySelectorAll('.list-control-menus summary')];
    const names = ['筛选邮件，当前：全部', '邮件排序，当前：最新优先'];
    return scope?.getBoundingClientRect().height > 0 && scope.textContent === '统一邮箱'
      && triggers.length === 2 && triggers.every((trigger, index) => {
        const r = trigger.getBoundingClientRect();
        return trigger.getAttribute('aria-label') === names[index]
          && r.width > 0 && r.height > 0
          && trigger.querySelector('.compact-dropdown-trigger-icon')?.getBoundingClientRect().width > 0;
      });
  })()`, 'Compact desktop names the mailbox and both list commands without opening a menu');

  const switchAccount = async (target) => {
    await evalInPage(cdp, "document.querySelector('[data-narrow-sidebar-open]').click()");
    await waitForExpression(cdp, "document.querySelector('.narrow-view-sidebar .account-switcher-trigger')?.getBoundingClientRect().width > 0");
    await evalInPage(cdp, "document.querySelector('.account-switcher-trigger').click()");
    await waitForExpression(cdp, `document.querySelector('[data-context-item="${target}"]')`);
    await evalInPage(cdp, `document.querySelector('[data-context-item="${target}"]').click()`);
    await waitForExpression(cdp, "!document.querySelector('.narrow-view-sidebar')");
  };
  await switchAccount('account-scope-1');
  await waitForExpression(cdp, "document.querySelector('.list-mailbox-scope')?.textContent === 'Demo User' && document.querySelector('.reader-reply-action')");
  checks.push('Changing the account from the drawer immediately updates the compact header');
  const changeFilter = async (label) => {
    await evalInPage(cdp, "document.querySelector('.filter-menu > summary').focus()");
    await key('ArrowDown', 'ArrowDown', 40);
    await waitForExpression(cdp, "document.querySelector('.filter-menu[open][data-menu-positioned]')");
    await evalInPage(cdp, `[...document.querySelectorAll('.filter-menu [role=menuitemradio]')].find(button => button.textContent.trim() === ${JSON.stringify(label)}).click()`);
  };
  await changeFilter('附件');
  await waitForExpression(cdp, "document.querySelector('.list-clear-filter')?.textContent.trim() === '附件'");
  await waitForExpression(cdp, "!document.querySelector('.filter-menu[open], .filter-menu[data-menu-exiting]')");
  await evalInPage(cdp, `(() => {
    const nodes = [...document.querySelectorAll('.list-folder-title, .list-mailbox-scope, .list-result-count, .list-clear-filter, .list-control-tabs button, .list-control-menus summary span, .list-control-menus summary strong, .reader-reply-action span')];
    const sizes = nodes.map(node => [node, node.style.fontSize, parseFloat(getComputedStyle(node).fontSize)]);
    window.__restoreNarrowFonts = () => sizes.forEach(([node, original]) => { node.style.fontSize = original; });
    sizes.forEach(([node, , size]) => { node.style.fontSize = (size * 2) + 'px'; });
  })()`);
  try {
    await captureScreenshot(cdp, 'narrow-workspace-960-200pct');
    await assert(`(() => {
      const pane = document.querySelector('.message-list-panel').getBoundingClientRect();
      const header = document.querySelector('.list-control-strip').getBoundingClientRect();
      const scope = document.querySelector('.list-mailbox-scope').getBoundingClientRect();
      const selectors = ['[data-narrow-sidebar-open]', '.list-narrow-compose', '.list-clear-filter', '.filter-menu > summary', '.sort-menu > summary', '.reader-reply-action'];
      const heading = document.querySelector('.list-folder-title');
      return scope.width > 0 && scope.left >= pane.left && scope.right <= pane.right
        && heading.scrollWidth <= heading.clientWidth + 1
        && selectors.every(selector => {
          const node = document.querySelector(selector);
          const r = node?.getBoundingClientRect();
          if (!r || !r.width || !r.height) return false;
          return (selector === '.reader-reply-action' || (r.left >= pane.left && r.right <= pane.right && r.bottom <= header.bottom + 1))
            && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
    })()`, 'At 960px and 200% toolbar text, the account and commands remain visible and clickable');
  } finally {
    await evalInPage(cdp, "window.__restoreNarrowFonts(); delete window.__restoreNarrowFonts");
  }
  await changeFilter('全部');
  await evalInPage(cdp, `(() => {
    const input = document.querySelector('.global-search-box input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Security');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evalInPage(cdp, "document.querySelector('.global-search-box').requestSubmit()");
  await waitForExpression(cdp, "document.querySelector('.list-mailbox-scope')?.textContent.includes('demo@better-email.local')");
  await assert(`(() => {
    const title = document.querySelector('.list-folder-title');
    const scope = document.querySelector('.list-mailbox-scope');
    return title.innerText.trim() === '搜索结果'
      && scope.innerText.includes('demo@better-email.local') && scope.getBoundingClientRect().height > 0;
  })()`, 'Compact search separates the result heading from its actual account and folder scope');
  await evalInPage(cdp, "document.querySelector('.global-search-box .search-clear-button').click()");
  await waitForExpression(cdp, "document.querySelector('.list-mailbox-scope')?.textContent === 'Demo User'");
  await switchAccount('account-scope-all');
  await waitForExpression(cdp, "document.querySelector('.list-mailbox-scope')?.textContent === '统一邮箱'");
  await evalInPage(cdp, "document.querySelector('.message-list-panel').focus({ preventScroll: true })");
  await waitForExpression(cdp, "!document.querySelector('.global-search-box .search-suggestion-panel')");
  await setUiViewport(cdp, 1180, 760);
  const center = await evalInPage(cdp, `(() => {
    const r = document.querySelector('.list-resizer').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + 160 };
  })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...center });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...center, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x - 110, y: center.y, button: 'left', buttons: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: center.x - 110, y: center.y, button: 'left', clickCount: 1 });
  await waitForExpression(cdp, "document.querySelector('.list-resizer')?.getAttribute('aria-valuenow') === '360'");
  await assert(`(() => {
    const list = document.querySelector('.message-list-panel').getBoundingClientRect();
    const controls = [...document.querySelectorAll('.list-control-menus summary')];
    const names = ['筛选邮件，当前：全部', '邮件排序，当前：最新优先'];
    return Math.abs(list.width - 360) < 1 && controls.length === 2 && controls.every((control, index) => {
      const r = control.getBoundingClientRect();
      return r.left >= list.left && r.right <= list.right
        && control.getAttribute('aria-label') === names[index]
        && control.querySelector('.compact-dropdown-trigger-icon')?.getBoundingClientRect().width > 0
        && control.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
  })()`, 'After dragging to the actual 360px minimum, filter and sort still read as distinct commands');
  await captureScreenshot(cdp, 'narrow-workspace-360-list');
  await evalInPage(cdp, "document.querySelector('.sort-menu > summary').focus({ preventScroll: true })");
  await key('ArrowDown', 'ArrowDown', 40);
  await waitForExpression(cdp, "document.activeElement?.textContent.trim() === '最早优先'");
  await key('Enter', 'Enter', 13);
  await waitForExpression(cdp, "document.activeElement?.matches('.sort-menu > summary') && document.activeElement.getAttribute('aria-label').includes('最早优先')");
  checks.push('At 360px the sort menu is keyboard-operable and returns focus to its trigger');
  await key('ArrowUp', 'ArrowUp', 38);
  await waitForExpression(cdp, "document.activeElement?.textContent.trim() === '最新优先'");
  await key('Enter', 'Enter', 13);
  await waitForExpression(cdp, "!document.querySelector('.sort-menu[open], .sort-menu[data-menu-exiting]')");
  await evalInPage(cdp, "document.querySelector('.list-resizer').focus()");
  await key('Home', 'Home', 36);
}
