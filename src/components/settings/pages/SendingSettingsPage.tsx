import {
  sendUndoDelayOptions,
  type SendUndoDelaySeconds,
} from '../../../app/appConfig';
import { CustomSelect } from '../accounts/CustomSelect';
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
  return (
    <SettingsSection dataSection="sending">
      <SettingsRow
        title="撤销发送"
        description="点击发送后先等待，期间可取消发送并回到草稿；时间到后才发出。"
        control={
          <div className="settings-inline-select" aria-label="撤销发送延迟">
            <CustomSelect
              dense
              ariaLabel="撤销发送延迟"
              searchControl="undo-send-delay"
              value={String(sendUndoDelaySeconds)}
              options={sendUndoDelayOptions.map((option) => ({
                value: String(option.value),
                label: option.value === 0 ? '关闭' : option.label,
              }))}
              onChange={(value) => onSendUndoDelayChange(Number(value) as SendUndoDelaySeconds)}
            />
          </div>
        }
      />
    </SettingsSection>
  );
}
