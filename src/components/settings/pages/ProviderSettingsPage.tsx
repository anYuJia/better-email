import {
  incomingHostForProtocol,
  providerCompatibilityMatrix,
  type AccountProviderPreset,
} from '../../../providerCatalog';
import {
  isCustomProvider,
  ordinaryProviderOptions,
  resolveOrdinaryProviderOption,
  type OrdinaryProviderOptionId,
} from '../../../app/accountConnectionSettings';
import type {
  Account,
  IncomingProtocol,
} from '../../../app/types';
import { Input } from '../../ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';
import {
  AnimatedDisclosure,
  SettingsBadge,
  SettingsField,
  SettingsSection,
} from '../shared';

type ProviderSettingsPageProps = {
  accountForm: Account;
  onAccountFormChange: (account: Account) => void;
  onApplyProviderPreset: (preset: AccountProviderPreset) => void;
};

const incomingProtocolItems = [
  { value: 'imap', label: 'IMAP' },
  { value: 'pop3', label: 'POP3' },
] as const;

function protocolLabel(protocol: string) {
  return protocol === 'pop3' ? 'POP3' : 'IMAP';
}

export default function ProviderSettingsPage({
  accountForm,
  onAccountFormChange,
  onApplyProviderPreset,
}: ProviderSettingsPageProps) {
  const providerOption = resolveOrdinaryProviderOption(accountForm.provider);
  const customProvider = isCustomProvider(accountForm.provider);
  const providerItems = ordinaryProviderOptions.map(({ id, label }) => ({ value: id, label }));

  const serverFields = (
    <div className="settings-account-form-grid st-field-grid">
      {customProvider && (
        <div className="st-field">
          <label className="st-field-label">服务商标识</label>
          <Input
            value={accountForm.provider}
            onChange={(event) => onAccountFormChange({ ...accountForm, provider: event.target.value })}
            placeholder="例如 company-mail"
          />
        </div>
      )}
      <div className="st-field">
        <label className="st-field-label">收信协议</label>
        <Select
          items={[...incomingProtocolItems]}
          value={accountForm.incoming_protocol}
          onValueChange={(nextProtocol) => {
            const nextProtocolValue = nextProtocol as IncomingProtocol;
            const preset = providerCompatibilityMatrix.find(
              (provider) => provider.provider === accountForm.provider,
            );
            onAccountFormChange({
              ...accountForm,
              incoming_protocol: nextProtocolValue,
              imap_host: preset ? incomingHostForProtocol(preset, nextProtocolValue) : accountForm.imap_host,
              auth_type: nextProtocolValue === 'pop3' && accountForm.auth_type === 'oauth2'
                ? 'password'
                : accountForm.auth_type,
            });
          }}
        >
          <SelectTrigger
            aria-label="收信协议"
            className="provider-select-trigger provider-select-trigger--wide"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="provider-select-content rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1 text-[var(--ui-text)] shadow-[var(--ui-shadow-popover)]">
            <SelectItem value="imap" className="min-h-8 rounded-[var(--ui-radius-control)] px-2 text-[13.5px] focus:bg-[var(--ui-control-hover)] data-[highlighted]:bg-[var(--ui-control-hover)]">IMAP</SelectItem>
            <SelectItem value="pop3" className="min-h-8 rounded-[var(--ui-radius-control)] px-2 text-[13.5px] focus:bg-[var(--ui-control-hover)] data-[highlighted]:bg-[var(--ui-control-hover)]">POP3</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="st-field">
        <label className="st-field-label">收信服务器（{protocolLabel(accountForm.incoming_protocol)}）</label>
        <Input
          value={accountForm.imap_host}
          onChange={(event) => onAccountFormChange({ ...accountForm, imap_host: event.target.value })}
        />
      </div>
      <div className={`st-field${customProvider ? '' : ' st-field-wide'}`}>
        <label className="st-field-label">SMTP 服务器</label>
        <Input
          value={accountForm.smtp_host}
          onChange={(event) => onAccountFormChange({ ...accountForm, smtp_host: event.target.value })}
        />
      </div>
    </div>
  );

  return (
    <div className="settings-provider-stack">
      <SettingsSection
        title="连接参数"
        description={accountForm.email}
        badge={<SettingsBadge tone="info">{accountForm.provider}</SettingsBadge>}
        dataSection="providers"
      >
        <SettingsField label="服务商" labelMode="static">
          <Select
            items={providerItems}
            value={providerOption}
            onValueChange={(nextOptionValue) => {
              const nextOption = nextOptionValue as OrdinaryProviderOptionId;
              if (nextOption === 'custom') {
                onAccountFormChange({ ...accountForm, provider: 'custom' });
                return;
              }
              const preset = providerCompatibilityMatrix.find((provider) => provider.id === nextOption);
              if (preset) onApplyProviderPreset(preset);
            }}
          >
            <SelectTrigger
              aria-label="服务商"
              className="provider-select-trigger provider-select-trigger--compact"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="provider-select-content rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1 text-[var(--ui-text)] shadow-[var(--ui-shadow-popover)]">
              {ordinaryProviderOptions.map((option) => (
                <SelectItem
                  key={option.id}
                  value={option.id}
                  className="min-h-8 rounded-[var(--ui-radius-control)] px-2 text-[13.5px] focus:bg-[var(--ui-control-hover)] data-[highlighted]:bg-[var(--ui-control-hover)]"
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsField>
        {customProvider ? serverFields : (
          <AnimatedDisclosure
            className="settings-provider-advanced settings-provider-server-advanced"
            summary={(
              <>
                <span>
                  <strong>高级服务器设置</strong>
                  <em>{protocolLabel(accountForm.incoming_protocol)} 与 SMTP 地址</em>
                </span>
                <b>默认隐藏</b>
              </>
            )}
          >
            {serverFields}
          </AnimatedDisclosure>
        )}
      </SettingsSection>

    </div>
  );
}
