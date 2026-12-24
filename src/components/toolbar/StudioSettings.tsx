import { useEditorStore } from "../../store/editorStore";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field } from "../../ui/Field";
import { Panel } from "../../ui/Panel";
import { useWorkspace } from "../workspace/useWorkspace";

export function SoundLevels() {
  const volume = useEditorStore((state) => state.hitSoundVolume);
  const metronome = useEditorStore((state) => state.metronomeVolume);
  const setVolume = useEditorStore((state) => state.setHitSoundVolume);
  const setMetronome = useEditorStore((state) => state.setMetronomeVolume);
  return (
    <div className="popover-stack">
      <Field label="按键音" className="range-field">
        <input type="range" min={0} max={1} step={0.01} aria-label="按键音量" value={volume}
          onChange={(event) => setVolume(Number(event.target.value))} />
        <output>{Math.round(volume * 100)}%</output>
      </Field>
      <Field label="节拍器" className="range-field">
        <input type="range" min={0} max={1} step={0.01} aria-label="节拍器音量" value={metronome}
          onChange={(event) => setMetronome(Number(event.target.value))} />
        <output>{Math.round(metronome * 100)}%</output>
      </Field>
    </div>
  );
}

const shortcuts = [
  ["选择 / 时间范围", "V / R"], ["放置音符与事件", "1 – 8"],
  ["播放或暂停", "Space"], ["沉浸编辑", "F10"],
  ["试玩准备", "F9"], ["暂停试玩", "Esc"],
  ["保存工程", "Ctrl S"], ["撤销 / 重做", "Ctrl Z / Y"],
  ["剪切、复制、粘贴", "Ctrl X / C / V"], ["镜像 / 删除", "M / Del"],
  ["移动选区", "← ↑ ↓ →"], ["取消手势或草稿", "Esc"],
];

export function StudioSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { resetLayout } = useWorkspace();
  return (
    <Dialog open={open} title="编辑器设置" onClose={onClose} className="studio-settings">
      <Panel title="工作区" className="layout-settings">
        <p>拖动分隔线调整检查器宽度与时间轴高度，双击可单独复位。尺寸和折叠状态保存在本机。</p>
        <Button icon="reset" onClick={() => { resetLayout(); onClose(); }}>恢复默认布局</Button>
      </Panel>
      <Panel title="声音"><SoundLevels /></Panel>
      <Panel title="快捷键">
        <dl className="shortcut-list">
          {shortcuts.map(([label, key]) => <div key={label}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}
        </dl>
      </Panel>
    </Dialog>
  );
}
