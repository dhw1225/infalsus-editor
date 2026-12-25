import { useEffect, useState } from "react";
import { hitSoundsMuted, HIT_SOUND_MUTE_US, MAX_AUDIO_OFFSET_US } from "../../playtest/preferences";

const limit = MAX_AUDIO_OFFSET_US / 1000;

export function AudioOffset({ value, commit, compact }: {
  value: number; commit: (us: number) => void; compact?: boolean;
}) {
  const ms = value / 1000;
  const [text, setText] = useState(String(ms));
  useEffect(() => setText(String(ms)), [ms]);
  const update = (n: number) => {
    const next = Math.max(-limit, Math.min(limit, Math.round(n)));
    if (Number.isFinite(next)) {
      setText(String(next));
      commit(next * 1000);
    } else setText(String(ms));
  };

  return <div className="pt-audio-offset" role="group" aria-label="音频偏移">
    <span data-tip="音频偏移" data-detail="正值让音乐提前，负值让音乐延后。">音频偏移</span>
    <button type="button" aria-label="音频偏移减少 1 毫秒" disabled={ms <= -limit} onClick={() => update(ms - 1)}>−</button>
    <input type="range" min={-limit} max={limit} step="1" aria-label="音频偏移滑块"
      value={ms} onChange={(e) => update(e.target.valueAsNumber)} />
    <button type="button" aria-label="音频偏移增加 1 毫秒" disabled={ms >= limit} onClick={() => update(ms + 1)}>+</button>
    <input type="number" min={-limit} max={limit} step="1" aria-label="音频偏移毫秒" value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = e.target.valueAsNumber;
        if (Number.isFinite(n)) commit(Math.round(Math.max(-limit, Math.min(limit, n))) * 1000);
      }} onBlur={() => update(text.trim() ? Number(text) : ms)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
    <span>ms</span>
    {!compact && <small>正值让音乐提前，负值让音乐延后。经常 Late 就调大，Early 就调小。</small>}
    {hitSoundsMuted(value) && <small role="status" className="pt-warning">
      偏移达到 ±{HIT_SOUND_MUTE_US / 1000} ms，命中音和持续音已静音。
    </small>}
  </div>;
}
