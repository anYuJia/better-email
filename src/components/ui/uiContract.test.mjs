import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');
const pkg = JSON.parse(read('package.json'));
const UI_FILES = ['badge.tsx', 'button.tsx', 'input.tsx', 'select.tsx', 'switch.tsx', 'textarea.tsx'];

it('pins Base UI, Tailwind and shadcn runtime utilities within React 18 compatibility', () => {
  expect(pkg.dependencies).toMatchObject({
    '@base-ui/react': '1.10.0',
    'class-variance-authority': '0.7.1',
    clsx: '2.1.1',
    'tailwind-merge': '3.7.3',
  });
  expect(pkg.devDependencies).toMatchObject({
    '@tailwindcss/vite': '4.3.5',
    tailwindcss: '4.3.5',
    'tw-animate-css': '1.5.0',
  });
  expect(pkg.dependencies['@base-ui/react']).not.toMatch(/^9\./);
  expect(pkg.dependencies.react).toMatch(/^\^18\./);
});

it('keeps Tailwind preflight-free and bridges shadcn roles to Better Email tokens', () => {
  const bridge = read('src/styles/shadcn.css');
  expect(read('src/ui-2026.css')).toMatch(/@import '\.\/styles\/shadcn\.css';/);
  expect(bridge).not.toMatch(/tailwindcss\/preflight\.css|@import ['"]tailwindcss['"]/);
  expect(bridge).toMatch(/@import ['"]tailwindcss\/theme\.css['"] layer\(theme\)/);
  expect(bridge).toMatch(/@import ['"]tailwindcss\/utilities\.css['"] layer\(utilities\)/);
  expect(bridge).toMatch(/--color-primary:\s*var\(--ui-accent\)/);
  expect(bridge).toMatch(/--color-destructive:\s*var\(--ui-danger\)/);
  expect(bridge).toMatch(/@custom-variant dark \(&:where\(\[data-theme='dark'\]/);
  expect(bridge).not.toMatch(/--color-accent:/);
  expect(bridge).not.toMatch(/Geist|@fontsource/);
});

it('keeps the migrated source-owned kit small, Tabler-only and Base UI-backed', () => {
  const files = readdirSync('src/components/ui')
    .filter((name) => name.endsWith('.tsx') && !name.endsWith('.test.tsx'))
    .sort();
  expect(files).toEqual(['badge.tsx', 'button.tsx', 'input.tsx', 'select.tsx', 'switch.tsx', 'textarea.tsx']);
  for (const file of files) {
    const source = read(`src/components/ui/${file}`);
    expect(source, file).not.toMatch(/lucide-react|from ['"]cn['"]|@tabler\/icons-react/);
    expect(source, file).not.toMatch(/\.\.\/\.\.\/icons/);
  }
  for (const file of ['button.tsx', 'input.tsx', 'switch.tsx', 'select.tsx']) {
    expect(read(`src/components/ui/${file}`), file).toContain('@base-ui/react/');
  }
  expect(read('src/components/ui/badge.tsx')).toContain('@base-ui/react/use-render');
  expect(read('src/components/ui/button.tsx')).toContain('React.forwardRef');
  expect(read('src/components/ui/input.tsx')).toContain('React.forwardRef');
  expect(read('src/components/ui/textarea.tsx')).toContain('React.forwardRef');
  expect(read('src/components/ui/switch.tsx')).toMatch(/data-\[indeterminate=true\]/);
  expect(read('src/components/ui/select.tsx')).toContain('z-[var(--ui-z-select)]');
  expect(read('src/design-tokens.css')).toMatch(/--ui-z-select:\s*10050/);
  for (const file of ['checkbox.tsx', 'dialog.tsx', 'dropdown-menu.tsx', 'context-menu.tsx', 'tooltip.tsx']) {
    expect(files, `${file} is unused and should be added only when adopted`).not.toContain(file);
  }
});

it('routes settings shared controls and provider selects through the shadcn kit', () => {
  for (const [file, primitive] of [
    ['SettingsButton.tsx', '../../ui/button'],
    ['SettingsBadge.tsx', '../../ui/badge'],
    ['SettingsSwitch.tsx', '../../ui/switch'],
  ]) {
    expect(read(`src/components/settings/shared/${file}`)).toContain(`from '${primitive}'`);
  }
  expect(read('src/components/settings/shared/SettingsSwitch.tsx')).not.toContain('<input');
  const provider = read('src/components/settings/pages/ProviderSettingsPage.tsx');
  expect(provider).toContain("from '../../ui/select'");
  expect(provider).not.toContain('CustomSelect');
  expect(provider).toMatch(/items=\{providerItems\}/);
  expect(provider).toMatch(/items=\{\[\.\.\.incomingProtocolItems\]\}/);
  expect(read('src/components/settings/pages/ProviderSettingsPage.test.tsx')).toContain("findByRole('option', { name: 'Outlook' })");
  expect(read('src/components/settings/AccountRemovalPanel.tsx')).toContain("from '../ui/input'");
});

it('shares Button across global confirmation and undo surfaces without replacing their behavior', () => {
  for (const file of ['ConfirmDialog.tsx', 'UndoSnackbarStack.tsx', 'MessageToastStack.tsx']) {
    const source = read(`src/components/${file}`);
    expect(source, file).toContain("from './ui/button'");
    expect(source, file).toContain('<Button');
  }
  expect(read('src/components/ConfirmDialog.tsx')).toContain('useModalAccessibility');
  expect(read('src/components/MessageToastStack.tsx')).toContain('renderedUndo.leaving');
});

it('updates UI smoke selectors for Base UI switch and select semantics', () => {
  const smoke = read('scripts/ui-smoke.mjs');
  expect(smoke).not.toContain('input[aria-label="启用 MCP"]');
  expect(smoke).toContain(String.raw`[role=\"switch\"][aria-label=\"启用 MCP\"]`);
  expect(smoke).toContain(String.raw`settings-page[data-settings-page=\"ai\"] [data-slot=\"switch\"]`);
  expect(smoke).toContain('settings-providers-select-open');
  expect(smoke).toContain("!document.querySelector('.provider-select-content[data-open]')");
});

it('routes every product button through the shared Base UI Button', () => {
  const button = read('src/components/ui/button.tsx');
  expect(button).toContain('inherit: ""');
  expect(button).toContain('auto: ""');
  // Product-specific icons keep their explicit 16/18/20px size instead of
  // being overridden by a generic size utility on the bridge variant.
  expect(button).not.toContain("[&_svg:not([class*='size-'])]:size-4");
  const productFiles = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
    .filter((path) => !path.startsWith('components/ui/'));
  const rawButtons = [];
  let buttonImports = 0;
  for (const file of productFiles) {
    const source = read(`src/${file}`);
    if (/<button\b|<\/button>/.test(source)) rawButtons.push(file);
    if (/import\s*\{[^}]*\bButton\b[^}]*\}\s*from\s*['"][^'"]*ui\/button['"]/.test(source)) buttonImports += 1;
  }
  expect(rawButtons).toEqual([]);
  expect(buttonImports).toBeGreaterThanOrEqual(84);
  for (const surface of [
    'components/Sidebar.tsx',
    'components/MessageListToolbar.tsx',
    'components/reader/ReaderToolbar.tsx',
    'components/reader/QuickReplySection.tsx',
    'components/composer/ComposerPrimaryFields.tsx',
    'components/ComposerWindow.tsx',
    'components/mobile/MobileInboxHeader.tsx',
    'components/mobile/MobileSettingsRoot.tsx',
  ]) {
    expect(read(`src/${surface}`), surface).toMatch(/ui\/button['"]/);
  }
});

it('routes product text fields through shadcn Input/Textarea and leaves only domain checkboxes native', () => {
  const productFiles = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
    .filter((path) => !path.startsWith('components/ui/'));
  const rawInputs = [];
  const rawTextareas = [];
  for (const file of productFiles) {
    const source = read(`src/${file}`);
    if (/<input\b/.test(source)) rawInputs.push(file);
    if (/<textarea\b|<\/textarea>/.test(source)) rawTextareas.push(file);
  }
  // Mail multi-select (indeterminate/group selection) and the first-run
  // checkbox-styled switch intentionally keep native checkbox semantics.
  expect(rawInputs.sort()).toEqual([
    'components/FirstRunOnboarding.tsx',
    'components/MessageListCard.tsx',
    'components/MessageListView.tsx',
    'components/MessageSelectionControls.tsx',
  ]);
  for (const file of rawInputs) expect(read(`src/${file}`), file).toContain('type="checkbox"');
  expect(rawTextareas).toEqual([]);
  for (const surface of [
    'components/GlobalSearch.tsx',
    'components/composer/ComposerPrimaryFields.tsx',
    'components/composer/RecipientField.tsx',
    'components/mobile/MobileInboxHeader.tsx',
    'components/mobile/MobileSettingsRoot.tsx',
    'components/reader/QuickReplySection.tsx',
    'components/reader/ReaderLabelMenu.tsx',
  ]) {
    expect(read(`src/${surface}`), surface).toMatch(/ui\/(input|textarea)['"]/);
  }
});

it('shares one token-based size and state contract across every primitive', () => {
  const contract = read('src/components/ui/contract.ts');
  for (const token of [
    '--ui-control-height-dense',
    '--ui-control-height',
    '--ui-control-height-comfortable',
    '--ui-control-padding-inline',
    '--ui-radius-control',
    '--ui-radius-panel',
    '--ui-radius-pill',
    '--ui-control-hover',
    '--ui-control-pressed',
  ]) {
    expect(contract, token).toContain(token);
  }
  // One focus treatment for all controls: focus border + 3px soft halo.
  expect(contract).toContain('focus-visible:ring-[3px] focus-visible:ring-ring/50');
  expect(contract).toContain('focus-visible:border-ring');
  // Icon tiers stay within the 16 / 18 / 20px contract.
  expect(contract).toContain('size-[16px]');
  expect(contract).toContain('size-[18px]');
  expect(contract).toContain('size-[20px]');
  expect(contract).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(contract).not.toMatch(/\bdark:/);
  for (const file of UI_FILES) {
    const source = read(`src/components/ui/${file}`);
    expect(source, file).toMatch(/from ['"]\.\/contract['"]/);
    // Theme switching stays token-driven; no component-local dark: overrides.
    expect(source, file).not.toMatch(/\bdark:/);
    // Icons never drop below the 16 / 18 / 20px contract.
    expect(source, file).not.toMatch(/\]:(?:size-3(?:\.5)?|size-2|size-4|size-5)\b/);
    // No raw hex colours or raw neutral palette values baked into primitives.
    expect(source, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  }
  const button = read('src/components/ui/button.tsx');
  expect(button).toContain('loading?: boolean');
  expect(button).toContain('aria-busy');
  expect(button).toContain('data-slot="button-spinner"');
  expect(button).not.toContain('translate-y-px');
  const select = read('src/components/ui/select.tsx');
  expect(select).toContain('data-[highlighted]:bg-[var(--ui-control-hover)]');
  expect(select).toContain('data-[selected]:font-medium');
  const switchSource = read('src/components/ui/switch.tsx');
  expect(switchSource).toContain('data-checked:hover:bg-[var(--ui-accent-hover)]');
  expect(switchSource).toContain('group-data-[size=lg]/switch');
  expect(read('src/components/ui/input.tsx')).toContain('aria-invalid:border-destructive');
  expect(read('src/components/ui/textarea.tsx')).toContain('aria-invalid:border-destructive');
});

it('keeps settings selections on one dropdown implementation per surface', () => {
  const customSelectFiles = readdirSync('src/components/settings', { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.tsx') && !path.endsWith('.test.tsx'))
    .filter((path) => path !== 'accounts/CustomSelect.tsx')
    .filter((path) => read(`src/components/settings/${path}`).includes('CustomSelect'))
    // CustomSelect stays only in ContactImportDialog: its document-level Tab
    // loop must treat the body-portalled listbox as part of the dialog's own
    // focus scope via portalOwnerId, which Base UI's modal popup does not.
    // Account dialogs, onboarding, login and mailbox mapping use the shared
    // ui/select; the empty "不进行同步" choice maps to a sentinel item value.
    .sort();
  expect(customSelectFiles).toEqual([
    'ContactImportDialog.tsx',
  ]);

  for (const file of [
    'accounts/AccountManageDialog.tsx',
    'accounts/AddAccountDialog.tsx',
    'SyncOperationsSettings.tsx',
    '../AccountLoginDialog.tsx',
    '../FirstRunOnboarding.tsx',
  ]) {
    const source = read(`src/components/settings/${file}`);
    expect(source, file).not.toContain('CustomSelect');
    expect(source, file).toMatch(/from '[^']*ui\/select'/);
  }
  for (const file of ['ComposerQuickTools.tsx', 'ComposerAdvancedTools.tsx']) {
    // Composer selects stay on CustomSelect: the rich toolbar and sender
    // picker run inside the composer window's selection-preserving virtual
    // focus listbox (active-gated body portal, options never take DOM focus
    // away from the editor) and own composer-specific two-line styling.
    expect(read(`src/components/composer/${file}`), file).toMatch(/from '\.\.\/settings\/accounts\/CustomSelect'/);
  }
  expect(read('src/components/settings/ContactImportDialog.tsx')).toContain('portalOwnerId={portalOwnerId}');

  for (const page of [
    'pages/SendingSettingsPage.tsx',
    'pages/AuthenticationSettingsPage.tsx',
    'pages/ProviderSettingsPage.tsx',
    'TemplateSettings.tsx',
    'RuleAutomationSettings.tsx',
    'SyncOperationsSettings.tsx',
  ]) {
    const source = read(`src/components/settings/${page}`);
    expect(source, page).toMatch(/from '\.\.\/(?:\.\.\/)?ui\/select'/);
    expect(source, page).toMatch(/settings-select-trigger|provider-select-trigger/);
  }
});
