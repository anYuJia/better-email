import {
  sendUndoDelayOptions,
  type SendUndoDelaySeconds,
} from '../../../app/appConfig';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';
import {
  SettingsRow,
  SettingsSection,
} from '../shared';

type SendingSettingsPageProps = {
  sendUndoDelaySeconds: SendUndoDelaySeconds;
  onSendUndoDelayChange: (seconds: SendUndoDelaySeconds) => void;
};

export default function SendingSettingsPage({
  sendUndoDelaySeconds,
  onSendUndoDelayChange,
}: SendingSettingsPageProps) {
  const undoOptions = sendUndoDelayOptions.map((option) => ({
    value: String(option.value),
    label: option.value === 0 ? '关闭' : option.label,
  }));

  return (
    <SettingsSection dataSection="sending">
      <SettingsRow
        title="撤销发送"
        description="点击发送后先等待，期间可取消发送并回到草稿；时间到后才发出。"
        control={
          <Select
            items={undoOptions}
            value={String(sendUndoDelaySeconds)}
            onValueChange={(value) => onSendUndoDelayChange(Number(value) as SendUndoDelaySeconds)}
          >
            <SelectTrigger
              size="sm"
              className="settings-select-trigger settings-select-trigger--compact"
              aria-label="撤销发送延迟"
              data-settings-search-control="undo-send-delay"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              className="settings-select-content"
              alignItemWithTrigger={false}
            >
              {undoOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </SettingsSection>
  );
}
