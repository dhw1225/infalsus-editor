import { useEffect, useMemo, useState, type ComponentProps } from "react";
import {
  compareRational,
  formatBeatDuration,
  formatRationalDisplay,
  microsecondsToMilliseconds,
  millisecondsToMicroseconds,
  parseBeatCount,
  parseRationalInput,
  rationalEquals,
  rationalFromFloat,
  TimingMap,
  type ChartV1,
  type Rational,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Button } from "../../ui/Button";

type InputOptions = Pick<ComponentProps<"input">,
  "disabled" | "inputMode" | "max" | "min" | "placeholder" | "spellCheck" | "step" | "type"
>;

interface DraftProps extends InputOptions {
  label: string;
  value: string;
  exact?: string;
  batch?: boolean;
  onSubmit: (raw: string) => void;
}

// An absent draft follows the document (including canvas edits and undo).
// Batch fields keep their own pending value when focus moves to another row.
function DraftField({ label, value, exact, batch, onSubmit, ...input }: DraftProps) {
  const [draft, setDraft] = useState<string>();
  useEffect(() => setDraft(undefined), [value, exact]);

  const commit = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    onSubmit(draft);
  };
  const field = (
    <label className="field-row">
      <span>{label}</span>
      <input
        placeholder={batch ? "多个值" : undefined}
        {...input}
        value={draft ?? value}
        title={exact ? `显示近似值；精确值为 ${exact}` : undefined}
        aria-description={exact ? `精确值为 ${exact}` : undefined}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={batch ? undefined : commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            if (batch) commit();
            else event.currentTarget.blur();
          }
          if (event.key === "Escape" && draft !== undefined) {
            event.preventDefault();
            setDraft(undefined);
          }
        }}
      />
    </label>
  );
  return batch ? (
    <div className="batch-field">
      {field}
      <Button compact onClick={commit} disabled={draft === undefined}>应用</Button>
    </div>
  ) : field;
}

interface FieldProps<T> {
  label: string;
  value: T;
  onCommit: (value: T) => void;
}
interface NumericOptions {
  min?: number;
  max?: number;
  invalidTitle?: string;
  invalidMessage?: string;
}
type EditableNumber<T> = Omit<FieldProps<T>, "value"> & NumericOptions & (
  | { batch?: false; value: T }
  | { batch: true; value?: T }
);

export function NumberField({
  label, value, min, max, batch, integer, positive, disabled, step = 1, invalidTitle, invalidMessage, onCommit,
}: EditableNumber<number> & {
  integer?: boolean;
  positive?: boolean;
  disabled?: boolean;
  step?: number;
}) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const submit = (draft: string) => {
    const parsed = Number(draft);
    const next = integer ? Math.round(parsed) : parsed;
    if (!draft.trim() || !Number.isFinite(next) || (positive && next <= 0)
      || (min !== undefined && next < min) || (max !== undefined && next > max)) {
      showAlert(
        invalidTitle ?? (batch ? "无法应用批量修改" : "无法修改数值"),
        invalidMessage ?? "请输入有效的数值。",
      );
      return;
    }
    onCommit(next);
  };
  return (
    <DraftField
      type="number" label={label} value={Number.isFinite(value) ? String(value) : ""}
      batch={batch} disabled={disabled} step={step} min={positive ? 0.000001 : min} max={max} onSubmit={submit}
    />
  );
}

export function RationalField({ label, value, min, max, batch, onCommit }: EditableNumber<Rational>) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const display = value && formatRationalDisplay(value);
  const submit = (draft: string) => {
    const raw = draft.trim();
    const invalid = () => showAlert(
      batch ? "无法应用批量修改" : "无法修改坐标",
      "请输入有效范围内的整数、小数或分数，例如 0、0.5、3/8。",
    );
    let parsed: Rational;
    try {
      parsed = parseRationalInput(raw);
    } catch {
      return invalid();
    }
    if ((min !== undefined && compareRational(parsed, rationalFromFloat(min)) < 0)
      || (max !== undefined && compareRational(parsed, rationalFromFloat(max)) > 0)) return invalid();
    // The display may be a small-denominator approximation of a precise value.
    if (!value || (raw !== display?.text && !rationalEquals(parsed, value))) onCommit(parsed);
  };
  return (
    <DraftField
      type="text" inputMode="decimal" spellCheck={false} label={label} batch={batch}
      value={display?.text ?? ""} exact={display?.approximated ? display.exactText : undefined} onSubmit={submit}
    />
  );
}

export function TextField({ onCommit, ...props }: FieldProps<string> & { placeholder?: string }) {
  return <DraftField type="text" {...props} onSubmit={(raw) => { if (raw !== props.value) onCommit(raw); }} />;
}

export function BeatCountField({
  value, label = "持续拍数", onCommit,
}: { value: string; label?: string; onCommit: (value: Rational) => void }) {
  const showAlert = useEditorStore((state) => state.showAlert);
  const submit = (draft: string) => {
    try {
      onCommit(parseBeatCount(draft));
    } catch {
      showAlert("无法设置持续拍数", "请输入大于 0 的整数、小数或分数，例如 1、0.25、11/4。");
    }
  };
  return <DraftField type="text" inputMode="decimal" spellCheck={false} label={label} value={value} onSubmit={submit} />;
}

export function DurationFields({
  chart,
  startUs,
  endUs,
  onDurationUsChange,
}: {
  chart: ChartV1;
  startUs: number;
  endUs: number;
  onDurationUsChange: (durationUs: number) => void;
}) {
  const timing = useMemo(() => new TimingMap(chart), [chart]);
  return (
    <>
      <BeatCountField
        value={formatBeatDuration(timing, startUs, endUs)}
        onCommit={(beats) => onDurationUsChange(timing.durationUsForBeats(startUs, beats))}
      />
      <NumberField
        positive
        label="持续时间 (ms)"
        value={microsecondsToMilliseconds(endUs - startUs)}
        step={1}
        invalidTitle="无法设置持续时间"
        invalidMessage="持续时间必须是大于 0 的数字。本次修改已被拒绝。"
        onCommit={(milliseconds) => onDurationUsChange(
          Math.max(1, millisecondsToMicroseconds(milliseconds)),
        )}
      />
    </>
  );
}
