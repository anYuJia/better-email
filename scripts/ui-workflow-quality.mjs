import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Real application interactions in the isolated mock browser. No provider sends.
export async function runWorkflowQuality(cdp, api) {
  const { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, closeComposer, url, captureDir } = api;
  const cases = [[1440, 900], [1280, 800], [1024, 768], [390, 844], [393, 852], [430, 932]]
    .flatMap(([w, h]) => ['light', 'dark'].map(theme => ({ w, h, theme, scale: 1 })));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const scale of [1.25, 1.5]) cases.push({ w, h, theme: 'light', scale });
  }
  cases.push({ w: 1024, h: 320, theme: 'light', scale: 1.5 });
  const results = [];
  const key = async (name, code) => {
    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
  };
  const scaleText = async scale => {
    if (scale === 1) return;
    await evalInPage(cdp, `(() => {
      const sizes = [...document.querySelectorAll('body *')].map(el => [el, el.dataset.qaFontBase || getComputedStyle(el).fontSize]);
      for (const [el, size] of sizes) { el.dataset.qaFontBase = size; el.style.fontSize = parseFloat(size) * ${scale} + 'px'; }
    })()`);
  };
  for (const item of cases) {
    const { w, h, theme, scale } = item;
    const mobile = w <= 720;
    const label = `${w}x${h}-${theme}-${scale * 100}`;
    await setUiViewport(cdp, w, h);
    // Flush pending drafts (the app writes them on pagehide) before wiping
    // storage, so an unsent quick reply from the previous case cannot be
    // restored into this one by the unload flush that runs after clear().
    await evalInPage(cdp, "window.dispatchEvent(new Event('pagehide'))");
    await evalInPage(cdp, `localStorage.clear(); localStorage.setItem('better-email.theme-mode', '${theme}'); history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.message-card-main')");
    if (mobile) await clickButton(cdp, '搜索邮件', "document.querySelector('.mobile-inbox-header')");
    const input = mobile ? '.mobile-search-form input' : '.global-search-box input';
    await evalInPage(cdp, `document.querySelector('${input}').focus()`);
    await cdp.send('Input.insertText', { text: '项目资料 ProjectReport' });
    await scaleText(scale);
    if (!mobile) {
      await waitForExpression(cdp, "document.querySelector('.search-suggestion-panel')");
      await key('Home', 36);
      const nativeHome = await evalInPage(cdp, `(() => { const input = document.querySelector('${input}'); return input.selectionStart === 0 && !input.hasAttribute('aria-activedescendant'); })()`);
      if (!nativeHome) throw new Error(`Search Home intercepted: ${label}`);
      await key('ArrowDown', 40);
      await key('End', 35);
      const geometry = await evalInPage(cdp, `(() => {
        const panel = document.querySelector('.search-suggestion-panel');
        const selected = panel.querySelector('[aria-selected="true"]');
        const p = panel.getBoundingClientRect(), s = selected.getBoundingClientRect();
        return { selected: selected.textContent.trim(), selectedCount: panel.querySelectorAll('.active').length,
          fits: p.top >= 0 && p.bottom <= innerHeight && p.left >= 0 && p.right <= innerWidth,
          selectedVisible: s.top >= p.top && s.bottom <= p.bottom + 1,
          scrollTop: panel.scrollTop, partialCountsHidden: !panel.textContent.includes('0 封') };
      })()`);
      if (!geometry.fits || !geometry.selectedVisible || geometry.selectedCount !== 1 || !geometry.partialCountsHidden || geometry.selected !== '星标') {
        throw new Error(`Search suggestion geometry: ${label}: ${JSON.stringify(geometry)}`);
      }
      await captureScreenshot(cdp, `workflow-${label}-search`);
      results.push({ ...item, surface: 'search', nativeHome, ...geometry });
      await key('Enter', 13);
      await waitForExpression(cdp, `document.querySelector('${input}').value === 'is:starred 项目资料 ProjectReport' && !document.querySelector('.search-suggestion-panel') && !document.querySelector('${input}').hasAttribute('aria-activedescendant')`);
    } else {
      await captureScreenshot(cdp, `workflow-${label}-search`);
    }
    const clear = mobile ? '.mobile-search-clear' : '.search-clear-button';
    await evalInPage(cdp, `document.querySelector('${clear}').focus(); document.querySelector('${clear}').click()`);
    await waitForExpression(cdp, `document.activeElement === document.querySelector('${input}') && document.querySelector('${input}').value === ''`);
    if (mobile) {
      await key('Escape', 27);
      await waitForExpression(cdp, "!document.querySelector('.mobile-search-form') && document.activeElement === document.querySelector('.mobile-inbox-header [aria-label=\"搜索邮件\"]')");
      results.push({ ...item, surface: 'mobile-search', clearFocus: true, closeFocus: true });
    }
    if (h < 600) continue;
    await clickButton(cdp, '写邮件', mobile ? "document.querySelector('.mobile-bottom-nav')" : "document.querySelector('.sidebar')");
    await waitForExpression(cdp, "document.querySelector('.composer')");
    await clickButton(cdp, '更多写信工具', "document.querySelector('.composer')");
    await waitForExpression(cdp, "document.querySelector('.composer-more-menu')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-more-menu')");
    await waitForExpression(cdp, "document.querySelector('.composer-more-menu .composer-save-feedback')");
    if (!await evalInPage(cdp, "!!document.querySelector('.composer') && !window.__betterEmailMockInvocations.some(call => call.command === 'save_draft')")) {
      throw new Error(`Empty save unexpectedly persisted or closed: ${label}`);
    }
    await clickButton(cdp, '插入模板…', "document.querySelector('.composer-more-menu')");
    await clickButton(cdp, '保存为模板…', "document.querySelector('.composer-advanced-popover')");
    await fillInput(cdp, '.composer-template-save-dialog input', '项目汇报与 Project Report 模板');
    await clickButton(cdp, '保存', "document.querySelector('.composer-template-save-dialog')");
    await waitForExpression(cdp, "document.querySelector('.composer-template-save-dialog [role=alert]') && document.activeElement === document.querySelector('.composer-template-save-dialog input')");
    await scaleText(scale);
    await captureScreenshot(cdp, `workflow-${label}-template-validation`);
    const templateBounds = await evalInPage(cdp, `(() => {
      const panel = document.querySelector('.composer-advanced-popover'); const p = panel.getBoundingClientRect();
      return { fits: p.left >= 0 && p.right <= innerWidth && p.top >= 0 && p.bottom <= innerHeight,
        textFits: panel.scrollWidth <= panel.clientWidth + 1,
        smallTouchTargets: [...panel.querySelectorAll('button, input')].flatMap(el => {
          const r = el.getBoundingClientRect();
          // Browser layout can report 44 CSS pixels as 43.99997 after scaling.
          return r.width >= 43.5 && r.height >= 43.5 ? [] : [{ label: el.getAttribute('aria-label') || el.textContent.trim(), width: r.width, height: r.height, scale: getComputedStyle(el).scale }];
        }),
        duplicateToasts: document.querySelectorAll('.message-toast').length,
        namePreserved: panel.querySelector('input').value === '项目汇报与 Project Report 模板' };
    })()`);
    if (!templateBounds.fits || !templateBounds.textFits || !templateBounds.namePreserved || templateBounds.duplicateToasts || (mobile && templateBounds.smallTouchTargets.length)) throw new Error(`Template validation layout: ${label}: ${JSON.stringify(templateBounds)}`);
    results.push({ ...item, surface: 'template-validation', ...templateBounds });
    await key('Escape', 27);
    await key('Escape', 27);
    await waitForExpression(cdp, "!document.querySelector('.composer-advanced-popover')");
    await fillInput(cdp, '.composer input[aria-label="主题"]', '保存失败后仍然可以继续编辑');
    await evalInPage(cdp, `window.__betterEmailMockCommandOverride = async command => {
      if (command === 'save_draft') throw new Error('暂时无法写入草稿，请重试');
      return null;
    }`);
    await clickButton(cdp, '更多写信工具', "document.querySelector('.composer')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-more-menu')");
    await waitForExpression(cdp, "document.querySelector('.composer-more-menu [role=alert]') && document.querySelector('.composer input[aria-label=\"主题\"]').value === '保存失败后仍然可以继续编辑'");
    await scaleText(scale);
    await captureScreenshot(cdp, `workflow-${label}-save-failure`);
    const saveBounds = await evalInPage(cdp, `(() => {
      const panel = document.querySelector('.composer-advanced-popover'); const p = panel.getBoundingClientRect();
      const button = [...panel.querySelectorAll('button')].find(b => b.textContent === '保存到草稿箱并关闭');
      return { fits: p.left >= 0 && p.right <= innerWidth && p.top >= 0 && p.bottom <= innerHeight,
        textFits: panel.scrollWidth <= panel.clientWidth + 1, retryEnabled: !button.disabled,
        duplicateToasts: document.querySelectorAll('.message-toast').length };
    })()`);
    if (!saveBounds.fits || !saveBounds.textFits || !saveBounds.retryEnabled || saveBounds.duplicateToasts) throw new Error(`Save failure layout: ${label}: ${JSON.stringify(saveBounds)}`);
    results.push({ ...item, surface: 'save-failure', ...saveBounds });
    await evalInPage(cdp, 'window.__betterEmailMockCommandOverride = null');
    await key('Escape', 27);
    await closeComposer(cdp);
    if (mobile || (theme === 'light' && scale === 1 && w === 1440)) {
      await clickButton(cdp, '写邮件', mobile ? "document.querySelector('.mobile-bottom-nav')" : "document.querySelector('.sidebar')");
      await waitForExpression(cdp, "document.querySelector('.composer-body-field')");
      await evalInPage(cdp, `(() => {
        window.__betterEmailMockCommandOverride = async command => command === 'save_temp_attachment'
          ? new Promise((resolve, reject) => { window.__failPendingAttachment = () => reject(new Error('附件准备失败测试')); }) : null;
        const data = new DataTransfer(); data.items.add(new File(['test'], '待导入附件.pdf', { type: 'application/pdf' }));
        document.querySelector('.composer-body-field').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
      })()`);
      await waitForExpression(cdp, "typeof window.__failPendingAttachment === 'function' && document.querySelector('[data-import-state=preparing]')");
      await evalInPage(cdp, "document.querySelector('.composer-contact-toggle').click()");
      await scaleText(scale);
      await waitForExpression(cdp, "document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity)");
      const contactsGeometry = await evalInPage(cdp, `(() => {
        const panel = document.querySelector('.composer-contacts-panel'), p = panel.getBoundingClientRect();
        const targets = [...panel.querySelectorAll('button, input')].map(el => { const r = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label') || el.textContent.trim(), w: r.width, h: r.height }; });
        return { fullWidth: Math.abs(p.left) < 1 && Math.abs(p.right - innerWidth) < 1,
          fits: panel.scrollWidth <= panel.clientWidth + 1 && p.top >= -1 && p.bottom <= innerHeight + 1,
          bounds: { x: p.left, y: p.top, bottom: p.bottom, width: p.width, scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth },
          targets, touchTargets: targets.every(r => r.w >= 44 && r.h >= 44) };
      })()`);
      if (!contactsGeometry.fits || (mobile && (!contactsGeometry.fullWidth || !contactsGeometry.touchTargets))) throw new Error(`Contacts layout: ${label}: ${JSON.stringify(contactsGeometry)}`);
      await clickButton(cdp, '管理联系人', "document.querySelector('.composer-contacts-panel')");
      await waitForExpression(cdp, "document.querySelector('[data-import-state=preparing]') && document.querySelector('.composer-contacts-panel') && !document.querySelector('.settings-page')");
      await evalInPage(cdp, 'window.__failPendingAttachment()');
      await waitForExpression(cdp, "document.querySelector('[data-import-state=failed]')");
      await clickButton(cdp, '管理联系人', "document.querySelector('.composer-contacts-panel')");
      await waitForExpression(cdp, "document.querySelector('[data-import-state=failed]') && document.querySelector('.composer-contacts-panel') && !document.querySelector('.settings-page')");
      await captureScreenshot(cdp, `workflow-${label}-contacts-preserve-attachment`);
      results.push({ ...item, surface: 'contacts-preserve-attachment', pendingPreserved: true, failurePreserved: true, ...contactsGeometry });
      if (mobile) await clickButton(cdp, '返回写信', "document.querySelector('.composer-contacts-panel')");
      else await evalInPage(cdp, "document.querySelector('.composer-contact-toggle').click()");
      await evalInPage(cdp, 'window.__betterEmailMockCommandOverride = null');
      await closeComposer(cdp);
    }
  }
  for (const [w, h] of [[390, 844], [393, 852], [430, 932]]) {
    await setUiViewport(cdp, w, h);
    // Flush pending drafts (the app writes them on pagehide) before wiping
    // storage, so an unsent quick reply from the previous step cannot be
    // restored by the unload flush that runs after clear().
    await evalInPage(cdp, "window.dispatchEvent(new Event('pagehide'))");
    await evalInPage(cdp, `localStorage.clear(); history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.mobile-bottom-compose')");
    await clickButton(cdp, '写邮件', "document.querySelector('.mobile-bottom-nav')");
    await waitForExpression(cdp, "document.querySelector('.composer-editor-content')");
    try {
      await evalInPage(cdp, `(() => {
        // The OS keyboard shrinks/pans VisualViewport while leaving innerHeight alone.
        Object.defineProperties(visualViewport, {
          height: { configurable: true, get: () => 320 },
          offsetTop: { configurable: true, get: () => 52 },
        });
        visualViewport.dispatchEvent(new Event('resize'));
        visualViewport.dispatchEvent(new Event('scroll'));
        document.querySelector('.composer-recipient-details-toggle').click();
      })()`);
      await scaleText(1.5);
      const editor = '.composer-body-field :is([contenteditable="true"], textarea)';
      await evalInPage(cdp, `document.querySelector(${JSON.stringify(editor)}).focus()`);
      await cdp.send('Input.insertText', { text: '软键盘下继续写信' });
      await waitForExpression(cdp, `document.querySelector(${JSON.stringify(editor)})?.getBoundingClientRect().top < 315`);
      const geometry = await evalInPage(cdp, `(() => {
        const editor = document.querySelector(${JSON.stringify(editor)});
        const composer = document.querySelector('.composer').getBoundingClientRect();
        const fields = document.querySelector('.composer-editor-content');
        const action = document.querySelector('.composer-send-primary').getBoundingClientRect();
        return { fits: composer.top === 52 && composer.bottom === 372,
          sendingVisible: action.top >= 52 && action.bottom <= 372 && action.height >= 44,
          fieldsCanScroll: fields.scrollHeight > fields.clientHeight,
          editorFocused: document.activeElement === editor,
          inputPreserved: (editor.value ?? editor.innerText).includes('软键盘下继续写信') };
      })()`);
      if (Object.values(geometry).some(value => value !== true)) throw new Error(`Composer under keyboard at ${w}: ${JSON.stringify(geometry)}`);
      await captureScreenshot(cdp, `workflow-${w}x${h}-keyboard-composer`);
      await evalInPage(cdp, "document.querySelector('.composer-tool-more').click()");
      await waitForExpression(cdp, `(() => { const box = document.querySelector('.composer-more-popover')?.getBoundingClientRect(); return box?.top >= 52 && box.bottom <= 373; })()`);
      await key('Escape', 27);
      await waitForExpression(cdp, "!document.querySelector('.composer-more-popover')");
      await evalInPage(cdp, "document.querySelector('.composer-send-menu-trigger').click()");
      await clickButton(cdp, '定时发送…', "document.querySelector('.composer-send-menu')");
      await waitForExpression(cdp, `(() => { const box = document.querySelector('.composer-schedule-picker-popover')?.getBoundingClientRect(); return box?.top >= 52 && box.bottom <= 373; })()`);
      await key('Escape', 27);
      results.push({ w, h, scale: 1.5, surface: 'composer-keyboard', ...geometry, menusFit: true });
    } finally {
      await evalInPage(cdp, "delete visualViewport.height; delete visualViewport.offsetTop; visualViewport.dispatchEvent(new Event('resize'));");
    }
    await waitForExpression(cdp, "document.querySelector('.composer').getBoundingClientRect().height === innerHeight");
    await closeComposer(cdp);
  }

  for (const { w, h, theme, scale } of cases.filter(item => item.h >= 600)) {
    const mobile = w <= 720;
    const label = `${w}x${h}-${theme}-${scale * 100}`;
    await setUiViewport(cdp, w, h);
    // Flush pending drafts (the app writes them on pagehide) before wiping
    // storage, so an unsent quick reply from the previous step cannot be
    // restored by the unload flush that runs after clear().
    await evalInPage(cdp, "window.dispatchEvent(new Event('pagehide'))");
    await evalInPage(cdp, `localStorage.clear(); localStorage.setItem('better-email.theme-mode', '${theme}'); localStorage.setItem('better-email.sendUndoDelaySeconds', '0'); history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.message-card-main')");
    if (mobile) {
      await clickButton(cdp, '打开邮箱导航', "document.querySelector('.mobile-inbox-header')");
      await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-sheet')");
      await clickButton(cdp, '设置', "document.querySelector('.mobile-mailbox-sheet')");
    } else {
      await clickButton(cdp, '设置', "document.querySelector('.sidebar-footer, .narrow-navigation')");
    }
    const input = mobile ? '.mobile-settings-search input' : '.settings-header-search input';
    await waitForExpression(cdp, `document.querySelector('${input}')`);
    await fillInput(cdp, input, '邮件');
    await waitForExpression(cdp, "document.querySelectorAll('[data-settings-search-result]:not(:disabled)').length >= 2");
    await evalInPage(cdp, `document.querySelector('${input}').focus()`);
    await key('ArrowDown', 40);
    await key('ArrowDown', 40);
    await waitForExpression(cdp, "document.activeElement === document.querySelectorAll('[data-settings-search-result]:not(:disabled)')[1]");
    await key('ArrowUp', 38);
    await key('ArrowUp', 38);
    await waitForExpression(cdp, `document.activeElement === document.querySelector('${input}')`);
    if (mobile) {
      await scaleText(scale);
      const clear = await evalInPage(cdp, `(() => {
        const button = document.querySelector('.mobile-settings-search button');
        const box = button.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44
          && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })()`);
      if (!clear) throw new Error(`Mobile settings clear button is too small or obstructed: ${label}`);
      await clickButton(cdp, '清空设置搜索', "document.querySelector('.mobile-settings-search')");
      await waitForExpression(cdp, `document.activeElement === document.querySelector('${input}') && !document.activeElement.value && !document.querySelector('.mobile-settings-search-results')`);
    }
    await fillInput(cdp, input, '数据与存储');
    await evalInPage(cdp, `document.querySelector('${input}').focus()`);
    await key('Enter', 13);
    await waitForExpression(cdp, "document.querySelector('.settings-page[data-settings-page=backup] .settings-storage-actions')");
    await evalInPage(cdp, `(() => {
      window.__cacheAttempts = 0;
      window.__betterEmailMockCommandOverride = command => command === 'clear_attachment_cache'
        ? new Promise((_, reject) => { window.__cacheAttempts++; window.__cacheReject = () => reject(new Error('目标位置暂不可写')); }) : null;
      const trigger = [...document.querySelectorAll('.settings-storage-actions button')].find(button => button.textContent.includes('清理缓存'));
      trigger.focus(); trigger.click();
    })()`);
    await waitForExpression(cdp, "document.activeElement === document.querySelector('.dialog-card .dialog-button-secondary')");
    await evalInPage(cdp, "document.querySelector('.dialog-card .dialog-button-danger').focus()");
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await waitForExpression(cdp, "window.__cacheAttempts === 1 && document.activeElement === document.querySelector('.dialog-card')");
    await evalInPage(cdp, 'window.__cacheReject()');
    await waitForExpression(cdp, "document.querySelector('.confirm-dialog-error')?.textContent.includes('暂不可写') && document.activeElement === document.querySelector('.dialog-button-danger')");
    if (!await evalInPage(cdp, "!document.querySelector('.message-toast.toast-error')")) throw new Error(`Duplicate cache failure feedback: ${label}`);
    if (theme === 'light' && w === 1440 && scale === 1) await captureScreenshot(cdp, `workflow-${label}-cache-retry`);
    await key('Escape', 27);
    await waitForExpression(cdp, "!document.querySelector('.dialog-card') && document.activeElement?.textContent.includes('清理缓存')");
    results.push({ w, h, theme, scale, surface: 'settings-search-and-dialog', keyboardNavigation: true, retryFocus: true, restoredOpener: true });
    if (theme === 'light' && w === 1440 && scale === 1) {
      await evalInPage(cdp, `window.__betterEmailMockCommandOverride = command => {
        if (command === 'list_attachments') throw new Error('模拟附件列表暂时不可用');
        return null;
      }`);
      await clickButton(cdp, '清理缓存', "document.querySelector('.settings-storage-actions')");
      await clickButton(cdp, '确认清理', "document.querySelector('.dialog-card')");
      await waitForExpression(cdp, "!document.querySelector('.dialog-card') && document.querySelector('.status-line').textContent.includes('已释放') && document.querySelector('.status-line').textContent.includes('附件列表刷新失败')");
      results.push({ w, h, theme, surface: 'cache-cleared-with-refresh-failure', clearCompleted: true });
    }

    await evalInPage(cdp, `history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.message-card[data-message-id=\"2\"] .message-card-main')");
    await evalInPage(cdp, "document.querySelector('.message-card[data-message-id=\"2\"] .message-card-main').click()");
    await waitForExpression(cdp, "document.querySelector('.reader h1')?.textContent.includes('Quarterly') && document.querySelector('.quick-reply-entry')");
    await evalInPage(cdp, "document.querySelector('.quick-reply-entry').click()");
    await fillInput(cdp, '.quick-reply textarea', '测试回复正文应保留 Draft text stays available');
    await evalInPage(cdp, `window.__betterEmailMockCommandOverride = command => {
      if (command === 'send_message') throw new Error('[SEND_OUTCOME_UNKNOWN] 模拟服务中断');
      return null;
    }; document.querySelector('.quick-reply-send').click()`);
    await waitForExpression(cdp, "document.querySelector('[data-quick-reply-outcome=uncertain]')");
    await scaleText(scale);
    const pending = await evalInPage(cdp, `(() => {
      const editor = document.querySelector('.quick-reply textarea');
      const send = document.querySelector('.quick-reply-send');
      const reply = editor.closest('.quick-reply');
      return { editorPreserved: editor.value.includes('Draft text stays available') && !editor.readOnly && document.activeElement === editor,
        sendGuardShown: send.disabled && send.textContent.includes('等待确认'),
        noDuplicateNotice: !document.querySelector('.message-toast.toast-error'),
        fits: reply.scrollWidth <= reply.clientWidth + 1,
        minButtonHeight: Math.min(...[...reply.querySelectorAll('footer button')].map(button => button.getBoundingClientRect().height)),
        attempts: window.__betterEmailMockInvocations.filter(call => call.command === 'send_message').length };
    })()`);
    if (!pending.editorPreserved || !pending.sendGuardShown || !pending.noDuplicateNotice || !pending.fits
      || (mobile && pending.minButtonHeight < 44) || pending.attempts !== 1) {
      throw new Error(`Quick reply confirmation state at ${label}: ${JSON.stringify(pending)}`);
    }
    await evalInPage(cdp, "document.querySelector('.quick-reply').scrollIntoView({ block: 'nearest', behavior: 'instant' })");
    if (theme === 'light' && (w === 1440 && scale === 1 || w === 390 && scale === 1.5)) {
      await waitForExpression(cdp, `(() => {
        const reply = document.querySelector('.quick-reply');
        const button = reply.querySelector('footer button');
        const box = button.getBoundingClientRect();
        return !reply.hasAttribute('data-reply-revealing')
          && reply.getAnimations({ subtree: true }).every(animation => animation.playState !== 'running')
          && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })()`);
      await captureScreenshot(cdp, `workflow-${label}-quick-reply-confirmation`);
    }
    results.push({ w, h, theme, scale, surface: 'quick-reply-confirmation', ...pending });
  }
  writeFileSync(join(captureDir, 'workflow-report.json'), JSON.stringify({ status: 'ok', scenarios: results.length, results }, null, 2));
  console.log(JSON.stringify({ status: 'ok', workflowScenarios: results.length, captureDir }, null, 2));
}
