import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIALOG_LABELS = ['继续编辑', '舍弃并关闭', '保存到草稿箱并关闭'];

// Mobile 390×844: the system/Browser Back button on the compose surface.
//
// The mobile composer registers one temporary history layer
// (src/app/mobileOverlayHistory.ts) whose dismiss runs the same
// requestClose → closeComposer decision as the on-screen close button:
//   blank draft      → closes immediately and returns to the origin;
//   typed draft      → three-way confirmation (继续编辑 / 舍弃并关闭 /
//                      保存到草稿箱并关闭); another Back dismisses only the dialog;
//   saving / failure → Back cannot drop the dialog while save_draft is in
//                      flight, and a failed save stays editable and retryable.
// It also checks that closing lands on the originating surface: the list keeps
// its folder and scroll position, and the reader keeps the original message.
export async function runMobileComposerBackQuality(cdp, api) {
  const { evalInPage, setUiViewport, waitForExpression, captureScreenshot, clickButton, fillInput, url, captureDir } = api;
  const width = 390;
  const height = 844;
  const results = [];
  const record = (surface, details) => results.push({ viewport: `${width}x${height}`, surface, ...details });
  const back = async () => { await evalInPage(cdp, 'history.back()'); };
  const subjectIs = (value) => `document.querySelector('.composer input[aria-label="主题"]')?.value === ${JSON.stringify(value)}`;

  const resetToInbox = async () => {
    await setUiViewport(cdp, width, height);
    await evalInPage(cdp, "window.dispatchEvent(new Event('pagehide'))");
    await evalInPage(cdp, `localStorage.clear(); localStorage.setItem('better-email.theme-mode', 'light'); history.replaceState({}, '', ${JSON.stringify(url)}); location.reload()`);
    await waitForExpression(cdp, "document.querySelector('.app-shell.is-mobile-app .mobile-message-list-panel .message-card-main') && document.querySelector('.mobile-bottom-compose')");
    await waitForExpression(cdp, "window.history.state?.betterEmailScreen === 'mail' && !window.history.state?.betterEmailOverlay && !document.querySelector('.composer') && !document.querySelector('.mobile-mailbox-sheet')");
  };

  const openComposerFromBottom = async () => {
    await evalInPage(cdp, "document.querySelector('.mobile-bottom-compose').click()");
    await waitForExpression(cdp, "document.querySelector('.composer input[aria-label=\"主题\"]')");
    await waitForExpression(cdp, "window.history.state?.betterEmailOverlay === true");
  };

  const typeSubject = async (value) => {
    await fillInput(cdp, '.composer input[aria-label="主题"]', value);
    await waitForExpression(cdp, subjectIs(value));
  };

  const typeBody = async (value) => {
    await evalInPage(cdp, "document.querySelector('.composer-body-field :is([contenteditable=\"true\"], textarea)').focus()");
    await cdp.send('Input.insertText', { text: value });
    await waitForExpression(cdp, `(() => {
      const editor = document.querySelector('.composer-body-field :is([contenteditable="true"], textarea)');
      return Boolean(editor) && (editor.value ?? editor.innerText ?? '').includes(${JSON.stringify(value)});
    })()`);
  };

  const composerState = () => evalInPage(cdp, `(() => {
    const composer = document.querySelector('.composer');
    const dialog = document.querySelector('.composer-close-dialog');
    const subjectInput = composer?.querySelector('input[aria-label="主题"]');
    const editor = composer?.querySelector('.composer-body-field :is([contenteditable="true"], textarea)');
    const buttons = dialog ? [...dialog.querySelectorAll('.composer-close-dialog-actions button')] : [];
    const active = document.activeElement;
    return {
      composerOpen: Boolean(composer),
      subject: subjectInput?.value ?? null,
      body: editor ? (editor.value ?? editor.innerText ?? '') : null,
      dialogOpen: Boolean(dialog),
      dialogTitle: dialog?.querySelector('.dialog-card-heading strong')?.textContent.trim() ?? null,
      dialogLabels: buttons.map((button) => button.textContent.trim()),
      dialogDisabled: buttons.map((button) => button.disabled),
      dialogBusy: dialog?.getAttribute('aria-busy') ?? null,
      dialogError: dialog?.querySelector('[role="alert"]')?.textContent.trim() ?? null,
      dialogFocus: active && dialog?.contains(active) ? active.textContent.trim() : null,
      composerFocus: Boolean(active && composer?.contains(active)),
      overlayEntry: Boolean(history.state?.betterEmailOverlay),
      historyScreen: history.state?.betterEmailScreen ?? null,
    };
  })()`);

  const startDialogWatch = () => evalInPage(cdp, `(() => {
    window.__composerBackDialogSeen = Boolean(document.querySelector('.composer-close-dialog'));
    window.__composerBackDialogObserver?.disconnect();
    window.__composerBackDialogObserver = new MutationObserver(() => {
      if (document.querySelector('.composer-close-dialog')) window.__composerBackDialogSeen = true;
    });
    window.__composerBackDialogObserver.observe(document.body, { childList: true, subtree: true });
    return true;
  })()`);

  const stopDialogWatch = () => evalInPage(cdp, `(() => {
    window.__composerBackDialogObserver?.disconnect();
    window.__composerBackDialogObserver = null;
    return window.__composerBackDialogSeen;
  })()`);

  const draftsWithSubject = (subject) => evalInPage(cdp, `(async () => {
    const state = await import('/src/mockTauri/state.ts');
    return state.messages.filter((message) => message.folder_role === 'drafts' && message.subject === ${JSON.stringify(subject)}).length;
  })()`);

  // Counts save_draft calls by a subject token so a failure retry that edited
  // the subject is still attributed to the same scenario.
  const saveDraftCalls = (token) => evalInPage(cdp, `(window.__betterEmailMockInvocations ?? []).filter((call) =>
    call.command === 'save_draft' && (!${JSON.stringify(token ?? '')} || String(call.args?.input?.subject ?? '').includes(${JSON.stringify(token ?? '')}))).length`);

  const dialogAssert = (state, label, expectedLabels = DIALOG_LABELS) => {
    if (!state.dialogOpen || state.dialogLabels.join('|') !== expectedLabels.join('|')) {
      throw new Error(`${label}: close confirmation options: ${JSON.stringify(state)}`);
    }
  };

  const assertBackAtInbox = async (label) => {
    const state = await evalInPage(cdp, `(() => {
      const list = document.querySelector('.mobile-message-list-panel .message-list');
      return {
        inboxActive: Boolean(document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')),
        folderTitle: document.querySelector('.mobile-inbox-title strong')?.textContent.trim() ?? null,
        composer: Boolean(document.querySelector('.composer')),
        dialog: Boolean(document.querySelector('.composer-close-dialog')),
        overlayEntry: Boolean(history.state?.betterEmailOverlay),
        historyScreen: history.state?.betterEmailScreen ?? null,
        scrollTop: list ? Math.round(list.scrollTop * 100) / 100 : null,
        firstVisible: (() => {
          if (!list) return null;
          const top = list.getBoundingClientRect().top;
          return [...list.querySelectorAll('.message-card')].find((card) => card.getBoundingClientRect().bottom > top + 1)?.getAttribute('data-message-id') ?? null;
        })(),
        folderCardIds: list ? [...list.querySelectorAll('.message-card')].map((card) => card.getAttribute('data-message-id')) : [],
      };
    })()`);
    if (!state.inboxActive || state.composer || state.dialog || state.overlayEntry || state.historyScreen !== 'mail') {
      throw new Error(`${label}: not back at the inbox list: ${JSON.stringify(state)}`);
    }
    return state;
  };

  try {
    // 1) Blank composer: system Back closes immediately, never showing the confirmation.
    await resetToInbox();
    await openComposerFromBottom();
    const blankOpened = await composerState();
    await startDialogWatch();
    await back();
    await waitForExpression(cdp, "!document.querySelector('.composer') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const blankDialogSeen = await stopDialogWatch();
    if (!blankOpened.overlayEntry) throw new Error(`Blank composer did not register an overlay history entry: ${JSON.stringify(blankOpened)}`);
    if (blankDialogSeen) throw new Error('Blank composer system Back opened the close confirmation');
    const blankOrigin = await assertBackAtInbox('blank');
    if (await saveDraftCalls() !== 0) throw new Error('Blank composer system Back persisted a draft');
    await captureScreenshot(cdp, 'mobile-back-1-blank-closed');
    record('blank-back-closes-directly', { overlayRegistered: blankOpened.overlayEntry, dialogSeen: blankDialogSeen, ...blankOrigin });

    // 2) Typed draft: system Back opens the three-way confirmation.
    const typedSubject = '系统返回三选一核对';
    const typedBody = '系统返回应保留这段正文';
    await resetToInbox();
    await openComposerFromBottom();
    await typeSubject(typedSubject);
    await typeBody(typedBody);
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog') && window.history.state?.betterEmailOverlay === true");
    const confirm = await composerState();
    dialogAssert(confirm, 'typed-back');
    if (confirm.dialogTitle !== '保存这封邮件？') throw new Error(`typed-back: confirmation heading: ${JSON.stringify(confirm)}`);
    if (confirm.dialogDisabled.some(Boolean) || confirm.dialogBusy || confirm.dialogError) {
      throw new Error(`typed-back: confirmation should start ready without errors: ${JSON.stringify(confirm)}`);
    }
    if (confirm.dialogFocus !== '继续编辑') throw new Error(`typed-back: safe default focus is not 继续编辑: ${JSON.stringify(confirm)}`);
    if (!confirm.composerOpen || confirm.subject !== typedSubject || !confirm.body.includes(typedBody) || !confirm.overlayEntry) {
      throw new Error(`typed-back: composer/draft not preserved under confirmation: ${JSON.stringify(confirm)}`);
    }
    await captureScreenshot(cdp, 'mobile-back-2-confirm');
    record('typed-back-opens-confirm', { ...confirm });

    // 2a) 继续编辑 → stays in the composer, draft intact and editable.
    await clickButton(cdp, '继续编辑', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, `!document.querySelector('.composer-close-dialog') && ${subjectIs(typedSubject)}`);
    const afterContinue = await composerState();
    if (!afterContinue.composerOpen || afterContinue.dialogOpen || afterContinue.subject !== typedSubject
      || !afterContinue.body.includes(typedBody) || !afterContinue.overlayEntry) {
      throw new Error(`continue-editing: composer state lost: ${JSON.stringify(afterContinue)}`);
    }
    const continuedSubject = '系统返回三选一核对（继续编辑）';
    await typeSubject(continuedSubject);
    // Another Back opens the confirmation again, now for the edited draft.
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    const reopened = await composerState();
    dialogAssert(reopened, 'continue-editing-back-again');
    if (reopened.subject !== continuedSubject || !reopened.body.includes(typedBody)) {
      throw new Error(`continue-editing: edited draft lost after another Back: ${JSON.stringify(reopened)}`);
    }
    record('continue-editing-stays-in-composer', {
      composerStillOpen: afterContinue.composerOpen,
      dialogClosed: !afterContinue.dialogOpen,
      composerFocus: afterContinue.composerFocus,
      draftPreserved: afterContinue.subject === typedSubject && afterContinue.body.includes(typedBody),
      editableAfterContinue: reopened.subject === continuedSubject,
      overlayAfterContinue: afterContinue.overlayEntry,
    });
    // Leave this draft through 舍弃并关闭 so the next case starts clean.
    await clickButton(cdp, '舍弃并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "!document.querySelector('.composer') && !document.querySelector('.composer-close-dialog') && !window.history.state?.betterEmailOverlay");

    // 2b) 舍弃并关闭 → draft dropped, local recovery cleared, back at the list.
    const discardSubject = '系统返回舍弃核对';
    await resetToInbox();
    await openComposerFromBottom();
    await typeSubject(discardSubject);
    await typeBody('舍弃后不应保留');
    const clearsBefore = await evalInPage(cdp, "(window.__betterEmailMockInvocations ?? []).filter((call) => call.command === 'clear_composer_recovery').length");
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    await clickButton(cdp, '舍弃并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "!document.querySelector('.composer') && !document.querySelector('.composer-close-dialog') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const discardOrigin = await assertBackAtInbox('discard');
    await waitForExpression(cdp, `(window.__betterEmailMockInvocations ?? []).filter((call) => call.command === 'clear_composer_recovery').length > ${clearsBefore}`);
    const discardState = await composerState();
    if (discardState.composerOpen || discardState.dialogOpen || discardState.subject !== null) {
      throw new Error(`discard: composer content survived discard: ${JSON.stringify(discardState)}`);
    }
    if (await draftsWithSubject(discardSubject) !== 0) throw new Error('Discard persisted a draft');
    if (await saveDraftCalls(discardSubject) !== 0) throw new Error('Discard called save_draft');
    record('discard-drops-and-leaves', {
      ...discardOrigin,
      localRecoveryCleared: true,
      draftPersisted: false,
      saveDraftCalls: 0,
    });

    // 2c) 保存到草稿箱并关闭 → returns to the origin and the draft is in 草稿箱.
    const savedSubject = '系统返回保存并关闭核对';
    await resetToInbox();
    await openComposerFromBottom();
    await typeSubject(savedSubject);
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "!document.querySelector('.composer') && !document.querySelector('.composer-close-dialog') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const savedOrigin = await assertBackAtInbox('save-and-close');
    const savedDraftCount = await draftsWithSubject(savedSubject);
    if (savedDraftCount !== 1) throw new Error(`Save-and-close: expected 1 draft in 草稿箱, got ${savedDraftCount}`);
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-header [aria-label=\"打开邮箱导航\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-sheet')");
    await clickButton(cdp, '草稿箱', "document.querySelector('.mobile-mailbox-sheet')");
    await waitForExpression(cdp, `!document.querySelector('.mobile-mailbox-sheet') && document.querySelector('.mobile-inbox-title strong')?.textContent.trim() === '草稿箱' && [...document.querySelectorAll('.mobile-message-list-panel .message-card')].some((card) => card.textContent.includes(${JSON.stringify(savedSubject)}))`);
    const draftsFolder = await evalInPage(cdp, `(() => ({
      folder: document.querySelector('.mobile-inbox-title strong')?.textContent.trim() ?? null,
      matchingCards: [...document.querySelectorAll('.mobile-message-list-panel .message-card')].filter((card) => card.textContent.includes(${JSON.stringify(savedSubject)})).length,
    }))()`);
    if (draftsFolder.matchingCards !== 1) throw new Error(` drafts folder card: ${JSON.stringify(draftsFolder)}`);
    await captureScreenshot(cdp, 'mobile-back-2-saved-in-drafts');
    record('save-and-close-in-drafts', { ...savedOrigin, savedDraftCount, ...draftsFolder });

    // 3) Saving in flight: Back cannot drop the dialog; a settled save closes to the list.
    const savingSubject = '系统返回保存中核对';
    await resetToInbox();
    await openComposerFromBottom();
    await typeSubject(savingSubject);
    await evalInPage(cdp, `(() => {
      window.__pendingSaveDraft = null;
      window.__betterEmailMockCommandOverride = (command, args) => {
        if (command !== 'save_draft') return null;
        return new Promise((resolve, reject) => {
          window.__pendingSaveDraft = {
            resolve: async () => {
              const state = await import('/src/mockTauri/state.ts');
              resolve({ value: state.saveMockDraft(args) });
            },
            reject: (message) => reject(new Error(message)),
          };
        });
      };
      return true;
    })()`);
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')?.getAttribute('aria-busy') === 'true' && Boolean(window.__pendingSaveDraft)");
    const pending = await composerState();
    dialogAssert(pending, 'saving-pending', ['继续编辑', '舍弃并关闭', '正在保存到草稿箱…']);
    if (pending.dialogDisabled.some((disabled) => !disabled)) throw new Error(`saving-pending: actions must be locked while saving: ${JSON.stringify(pending)}`);
    if (pending.dialogBusy !== 'true' || !pending.composerOpen || pending.subject !== savingSubject) {
      throw new Error(`saving-pending: unexpected composer state: ${JSON.stringify(pending)}`);
    }
    if (await saveDraftCalls(savingSubject) !== 1) throw new Error('saving-pending: save_draft was not issued exactly once');
    if (await draftsWithSubject(savingSubject) !== 0) throw new Error('saving-pending: draft persisted before the save settled');
    await captureScreenshot(cdp, 'mobile-back-3-saving');
    // System Back during the in-flight save: the dialog stays, still locked, no extra attempt.
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')?.getAttribute('aria-busy') === 'true' && window.history.state?.betterEmailOverlay === true");
    const pendingAfterBack = await composerState();
    if (!pendingAfterBack.composerOpen || !pendingAfterBack.dialogOpen || pendingAfterBack.dialogBusy !== 'true'
      || pendingAfterBack.subject !== savingSubject || pendingAfterBack.dialogDisabled.some((disabled) => !disabled)) {
      throw new Error(`saving-pending: system Back bypassed the in-flight save: ${JSON.stringify(pendingAfterBack)}`);
    }
    if (await saveDraftCalls(savingSubject) !== 1) throw new Error('saving-pending: system Back triggered another save_draft');
    // Let the pending save finish successfully → dialog and composer close to the list.
    await evalInPage(cdp, 'window.__pendingSaveDraft.resolve()');
    await waitForExpression(cdp, "!document.querySelector('.composer') && !document.querySelector('.composer-close-dialog') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const settledOrigin = await assertBackAtInbox('saving-settled');
    const settledDrafts = await draftsWithSubject(savingSubject);
    await evalInPage(cdp, 'window.__betterEmailMockCommandOverride = null; window.__pendingSaveDraft = null; true');
    if (settledDrafts !== 1) throw new Error(`saving-settled: expected the draft after the save resolved, got ${settledDrafts}`);
    record('saving-in-flight-back-blocked-then-settles', {
      backBlockedWhileSaving: true,
      saveAttempts: 1,
      draftPersistedAfterSettle: settledDrafts,
      ...settledOrigin,
    });

    // 4) Save failure: editable and retryable, never wedged.
    const failureToken = '系统返回保存失败核对';
    const failureSubject = `${failureToken}-1`;
    await resetToInbox();
    await openComposerFromBottom();
    await typeSubject(failureSubject);
    await evalInPage(cdp, `(() => {
      window.__failSaveDraft = true;
      window.__betterEmailMockCommandOverride = (command) => {
        if (command === 'save_draft' && window.__failSaveDraft) return Promise.reject(new Error('草稿箱暂时不可写'));
        return null;
      };
      return true;
    })()`);
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog [role=\"alert\"]')?.textContent.includes('草稿箱暂时不可写')");
    const failure = await composerState();
    dialogAssert(failure, 'save-failure');
    if (!failure.dialogError?.includes('保存到草稿箱失败') || !failure.dialogError.includes('草稿箱暂时不可写')) {
      throw new Error(`save-failure: error text missing: ${JSON.stringify(failure)}`);
    }
    if (failure.dialogBusy || failure.dialogDisabled.some(Boolean) || !failure.composerOpen || failure.subject !== failureSubject) {
      throw new Error(`save-failure: dialog/composer wedged after failure: ${JSON.stringify(failure)}`);
    }
    if (await draftsWithSubject(failureSubject) !== 0) throw new Error('save-failure: failed save still persisted a draft');
    await captureScreenshot(cdp, 'mobile-back-4-save-failed');
    // 继续编辑 keeps the content and the editor still accepts input.
    await clickButton(cdp, '继续编辑', "document.querySelector('.composer-close-dialog')");
    const editedSubject = `${failureToken}-2`;
    await waitForExpression(cdp, `!document.querySelector('.composer-close-dialog')`);
    await typeSubject(editedSubject);
    const afterFailureContinue = await composerState();
    if (!afterFailureContinue.composerOpen || afterFailureContinue.dialogOpen || afterFailureContinue.subject !== editedSubject) {
      throw new Error(`save-failure: 继续编辑 did not leave an editable composer: ${JSON.stringify(afterFailureContinue)}`);
    }
    // Retry while still failing → error again, still enabled.
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog') && !document.querySelector('.composer-close-dialog [role=\"alert\"]')");
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog [role=\"alert\"]')?.textContent.includes('草稿箱暂时不可写')");
    const failedAgain = await composerState();
    if (failedAgain.dialogBusy || failedAgain.dialogDisabled.some(Boolean) || failedAgain.subject !== editedSubject) {
      throw new Error(`save-failure: retry left the dialog wedged: ${JSON.stringify(failedAgain)}`);
    }
    // System Back while the failure is shown closes only the dialog.
    await back();
    await waitForExpression(cdp, `!document.querySelector('.composer-close-dialog') && ${subjectIs(editedSubject)}`);
    // Back again → fresh confirmation; retry once the backend recovers.
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    await evalInPage(cdp, 'window.__failSaveDraft = false; true');
    await clickButton(cdp, '保存到草稿箱并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "!document.querySelector('.composer') && !document.querySelector('.composer-close-dialog') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const recoveredOrigin = await assertBackAtInbox('save-recovered');
    const recoveredDrafts = await draftsWithSubject(editedSubject);
    const failureAttempts = await saveDraftCalls(failureToken);
    await evalInPage(cdp, 'window.__betterEmailMockCommandOverride = null; window.__failSaveDraft = false; true');
    if (recoveredDrafts !== 1) throw new Error(`save-failure: retry after recovery did not persist the draft (${recoveredDrafts})`);
    if (failureAttempts !== 3) throw new Error(`save-failure: expected 3 save_draft attempts (2 failures + success), got ${failureAttempts}`);
    record('save-failure-editable-and-retryable', {
      errorShown: failure.dialogError,
      actionsEnabledAfterFailure: true,
      editableAfterFailure: true,
      backDismissesErrorDialogOnly: true,
      saveAttempts: failureAttempts,
      draftPersistedAfterRetry: recoveredDrafts,
      ...recoveredOrigin,
    });

    // 5) Origin = reader: back returns to the same open message.
    await resetToInbox();
    await evalInPage(cdp, 'document.querySelector(\'.message-card[data-message-id="2"] .message-card-main\').click()');
    await waitForExpression(cdp, "document.querySelector('.mobile-screen-layer--reader.is-active .reader h1') && window.history.state?.betterEmailScreen === 'reader'");
    const readerBefore = await evalInPage(cdp, `(() => ({
      heading: document.querySelector('.mobile-screen-layer--reader.is-active .reader h1')?.textContent.trim() ?? null,
      sender: document.querySelector('.mobile-screen-layer--reader.is-active .reader-sender-name')?.textContent.trim() ?? null,
      screen: history.state?.betterEmailScreen ?? null,
    }))()`);
    await evalInPage(cdp, "document.querySelector('.reader-more-menu > summary').click()");
    await waitForExpression(cdp, "document.querySelector('.reader-more-menu[open] [data-context-item=\"forward\"]')");
    await evalInPage(cdp, "document.querySelector('.reader-more-menu[open] [data-context-item=\"forward\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.composer input[aria-label=\"主题\"]')?.value.startsWith('Fwd') && window.history.state?.betterEmailOverlay === true && !document.querySelector('.reader-more-menu[open]')");
    const forwardSubject = await evalInPage(cdp, "document.querySelector('.composer input[aria-label=\"主题\"]').value");
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    const readerConfirm = await composerState();
    dialogAssert(readerConfirm, 'reader-origin');
    if (!readerConfirm.composerOpen || !readerConfirm.subject?.startsWith('Fwd') || readerConfirm.historyScreen !== 'reader') {
      throw new Error(`reader-origin: confirmation should sit above the reader: ${JSON.stringify(readerConfirm)}`);
    }
    // Back dismisses only the confirmation; the composer stays above the reader.
    await back();
    await waitForExpression(cdp, "!document.querySelector('.composer-close-dialog') && document.querySelector('.composer input[aria-label=\"主题\"]')");
    const readerUnderComposer = await evalInPage(cdp, `(() => ({
      composer: Boolean(document.querySelector('.composer')),
      overlayEntry: Boolean(history.state?.betterEmailOverlay),
      screen: history.state?.betterEmailScreen ?? null,
    }))()`);
    if (!readerUnderComposer.composer || !readerUnderComposer.overlayEntry || readerUnderComposer.screen !== 'reader') {
      throw new Error(`reader-origin: dialog dismissal should keep the composer over the reader: ${JSON.stringify(readerUnderComposer)}`);
    }
    // Back again → confirmation → 舍弃并关闭 → still on the original message.
    await back();
    await waitForExpression(cdp, "document.querySelector('.composer-close-dialog')");
    await clickButton(cdp, '舍弃并关闭', "document.querySelector('.composer-close-dialog')");
    await waitForExpression(cdp, "!document.querySelector('.composer') && !document.querySelector('.composer-close-dialog') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--reader.is-active .reader h1')");
    const readerAfter = await evalInPage(cdp, `(() => ({
      heading: document.querySelector('.mobile-screen-layer--reader.is-active .reader h1')?.textContent.trim() ?? null,
      sender: document.querySelector('.mobile-screen-layer--reader.is-active .reader-sender-name')?.textContent.trim() ?? null,
      screen: history.state?.betterEmailScreen ?? null,
      readerActive: Boolean(document.querySelector('.mobile-screen-layer--reader.is-active .reader h1')),
      composer: Boolean(document.querySelector('.composer')),
    }))()`);
    if (!readerAfter.readerActive || readerAfter.composer || readerAfter.screen !== 'reader'
      || readerAfter.heading !== readerBefore.heading || readerAfter.sender !== readerBefore.sender) {
      throw new Error(`reader-origin: back did not return to the same message: ${JSON.stringify({ readerBefore, readerAfter })}`);
    }
    if (await draftsWithSubject(forwardSubject) !== 0) throw new Error('reader-origin: discard persisted the forward draft');
    await captureScreenshot(cdp, 'mobile-back-5-reader-restored');
    record('reader-origin-returns-to-same-message', {
      forwardSubject,
      returnedHeading: readerAfter.heading,
      returnedSender: readerAfter.sender,
      composerClosed: !readerAfter.composer,
      forwardDraftPersisted: false,
      ...readerAfter,
    });
    // Return to the list for the next case.
    await evalInPage(cdp, "document.querySelector('[data-narrow-reader-back]')?.click()");

    // 6) Origin = list: folder and scroll position survive opening and closing.
    await resetToInbox();
    const scrollSetup = await evalInPage(cdp, `(() => {
      const list = document.querySelector('.mobile-message-list-panel .message-list');
      list.scrollTop = Math.min(320, list.scrollHeight - list.clientHeight);
      list.dispatchEvent(new Event('scroll', { bubbles: true }));
      const panelTop = list.getBoundingClientRect().top;
      const firstVisible = [...list.querySelectorAll('.message-card')].find((card) => card.getBoundingClientRect().bottom > panelTop + 1)?.getAttribute('data-message-id') ?? null;
      return { scrollTop: Math.round(list.scrollTop * 100) / 100, maxScroll: Math.round((list.scrollHeight - list.clientHeight) * 100) / 100,
        folder: document.querySelector('.mobile-inbox-title strong')?.textContent.trim() ?? null, firstVisible };
    })()`);
    if (scrollSetup.folder !== '收件箱' || scrollSetup.scrollTop <= 0) {
      throw new Error(`list-origin: inbox did not scroll before composing: ${JSON.stringify(scrollSetup)}`);
    }
    await openComposerFromBottom();
    await back();
    await waitForExpression(cdp, "!document.querySelector('.composer') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const inboxAfter = await assertBackAtInbox('list-scroll');
    if (inboxAfter.folderTitle !== scrollSetup.folder) throw new Error(`list-origin: folder changed: ${JSON.stringify({ scrollSetup, inboxAfter })}`);
    if (Math.abs(inboxAfter.scrollTop - scrollSetup.scrollTop) > 1) throw new Error(`list-origin: scroll position lost: ${JSON.stringify({ scrollSetup, inboxAfter })}`);
    if (inboxAfter.firstVisible !== scrollSetup.firstVisible) throw new Error(`list-origin: first visible message changed: ${JSON.stringify({ scrollSetup, inboxAfter })}`);
    record('list-origin-keeps-scroll-position', {
      folder: inboxAfter.folderTitle,
      scrollBefore: scrollSetup.scrollTop,
      scrollAfter: inboxAfter.scrollTop,
      maxScroll: scrollSetup.maxScroll,
      firstVisibleBefore: scrollSetup.firstVisible,
      firstVisibleAfter: inboxAfter.firstVisible,
    });

    // 6b) A non-default folder (归档) also stays selected across compose/back.
    await evalInPage(cdp, "document.querySelector('.mobile-inbox-header [aria-label=\"打开邮箱导航\"]').click()");
    await waitForExpression(cdp, "document.querySelector('.mobile-mailbox-sheet')");
    await clickButton(cdp, '归档', "document.querySelector('.mobile-mailbox-sheet')");
    await waitForExpression(cdp, "!document.querySelector('.mobile-mailbox-sheet') && document.querySelector('.mobile-inbox-title strong')?.textContent.trim() === '归档' && document.querySelectorAll('.mobile-message-list-panel .message-card').length >= 1");
    const archiveBefore = await evalInPage(cdp, `(() => ({
      folder: document.querySelector('.mobile-inbox-title strong')?.textContent.trim() ?? null,
      ids: [...document.querySelectorAll('.mobile-message-list-panel .message-card')].map((card) => card.getAttribute('data-message-id')),
    }))()`);
    await openComposerFromBottom();
    await back();
    await waitForExpression(cdp, "!document.querySelector('.composer') && !window.history.state?.betterEmailOverlay && document.querySelector('.mobile-screen-layer--mail.is-active .mobile-message-list-panel')");
    const archiveAfter = await assertBackAtInbox('list-folder');
    if (archiveAfter.folderTitle !== '归档' || archiveAfter.folderCardIds.join(',') !== archiveBefore.ids.join(',')) {
      throw new Error(`list-origin: folder selection changed: ${JSON.stringify({ archiveBefore, archiveAfter })}`);
    }
    record('list-origin-keeps-folder', {
      folderBefore: archiveBefore.folder,
      folderAfter: archiveAfter.folderTitle,
      cardIds: archiveAfter.folderCardIds,
    });
    await captureScreenshot(cdp, 'mobile-back-6-folder-preserved');
  } catch (error) {
    if (captureDir) {
      mkdirSync(captureDir, { recursive: true });
      writeFileSync(join(captureDir, 'mobile-composer-back-failure.json'), JSON.stringify({ status: 'failed', completed: results, error: error?.message ?? String(error) }, null, 2));
    }
    throw error;
  }

  const report = {
    status: 'ok',
    kind: 'mock-browser-mobile-composer-back',
    viewport: `${width}x${height}`,
    scenarios: results.length,
    results,
    limitations: [
      'Mock IPC; save_draft delay/failure is injected in-page through __betterEmailMockCommandOverride',
      'Browser history.back() stands in for the native Android/iOS system back gesture',
      'Chromium headless; not native WebKit',
    ],
  };
  if (captureDir) {
    mkdirSync(captureDir, { recursive: true });
    writeFileSync(join(captureDir, 'mobile-composer-back-report.json'), JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify({ status: 'ok', mobileComposerBackScenarios: results.length, captureDir }, null, 2));
}
