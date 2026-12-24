import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  DIFFICULTIES, DIFFICULTY_LABELS, SKY_HORIZONTAL_DENOMINATORS, snapSubdivisionLabel, type Difficulty,
} from "../../core";
import { useEditorStore } from "../../store/editorStore";
import { Button } from "../../ui/Button";
import { useWorkspace } from "../workspace/useWorkspace";

const SNAP_SUBDIVISIONS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64] as const;

export interface DifficultyActions {
  onAddDifficulty: () => void;
  onRemoveDifficulty: () => void;
}

export function DifficultyTabs({ onAddDifficulty, onRemoveDifficulty }: DifficultyActions) {
  const difficultyTabsRef = useRef<HTMLElement>(null);
  const activeDifficulty = useEditorStore((state) => state.activeDifficulty);
  const setActiveDifficulty = useEditorStore((state) => state.setActiveDifficulty);
  const bundle = useEditorStore((state) => state.bundle);
  if (!bundle || !activeDifficulty) return null;
  const difficulties = DIFFICULTIES.filter((difficulty) => bundle.charts[difficulty]);
  const activateDifficultyTab = (difficulty: Difficulty, moveFocus = false) => {
    setActiveDifficulty(difficulty);
    if (!moveFocus) return;
    window.requestAnimationFrame(() => {
      difficultyTabsRef.current
        ?.querySelector<HTMLButtonElement>(`#difficulty-tab-${difficulty}`)
        ?.focus({ preventScroll: true });
    });
  };
  const onDifficultyTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | undefined;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + difficulties.length) % difficulties.length;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % difficulties.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = difficulties.length - 1;
    if (nextIndex === undefined) return;
    event.preventDefault();
    activateDifficultyTab(difficulties[nextIndex], true);
  };
  return (
    <div className="difficulty-controls">
      <nav ref={difficultyTabsRef} className="difficulty-tabs" data-count={difficulties.length} aria-label="难度" role="tablist">
        {difficulties.map((difficulty, index) => (
          <button
            type="button"
            role="tab"
            id={`difficulty-tab-${difficulty}`}
            data-difficulty={difficulty}
            aria-label={DIFFICULTY_LABELS[difficulty]}
            data-tip={DIFFICULTY_LABELS[difficulty]}
            data-detail={bundle.charts[difficulty]?.level || undefined}
            aria-controls="chart-editor-panel"
            key={difficulty}
            className={difficulty === activeDifficulty ? "active" : ""}
            aria-selected={difficulty === activeDifficulty}
            tabIndex={difficulty === activeDifficulty ? 0 : -1}
            onKeyDown={(event) => onDifficultyTabKeyDown(event, index)}
            onClick={() => activateDifficultyTab(difficulty)}
          >
            <span className="difficulty-full">{DIFFICULTY_LABELS[difficulty]}</span>
            <span className="difficulty-short">{DIFFICULTY_LABELS[difficulty].slice(0, 3)}</span>
          </button>
        ))}
      </nav>
      {difficulties.length < DIFFICULTIES.length && (
        <Button icon="new" variant="quiet" compact aria-label="＋ 添加难度" tip="添加难度" onClick={onAddDifficulty} />
      )}
      {difficulties.length > 1 && (
        <Button icon="minus" variant="quiet" compact aria-label="移除当前" tip="移除当前难度" onClick={onRemoveDifficulty} />
      )}
    </div>
  );
}

export function EditingControls() {
  const { inspectorOpen, layout, toggleInspector, toggleMode } = useWorkspace();
  const state = useEditorStore(useShallow((editor) => ({
    setShowGroundGrid: editor.setShowGroundGrid,
    setShowSkyGrid: editor.setShowSkyGrid,
    setSnapEnabled: editor.setSnapEnabled,
    setSnapSubdivision: editor.setSnapSubdivision,
    setSkySnapDenominator: editor.setSkySnapDenominator,
    setSkySnapEnabled: editor.setSkySnapEnabled,
    setTrackSpeed: editor.setTrackSpeed,
    showGroundGrid: editor.showGroundGrid,
    showSkyGrid: editor.showSkyGrid,
    skySnapDenominator: editor.skySnapDenominator,
    skySnapEnabled: editor.skySnapEnabled,
    snapEnabled: editor.snapEnabled,
    snapSubdivision: editor.snapSubdivision,
    trackSpeed: editor.trackSpeed,
  })));

  return (
    <div className="secondary-controls">
      <div className="snap-group" data-tip="时间吸附" data-detail="按当前分音对齐放置和移动。关闭后可自由定位。">
        <label>
          <input type="checkbox" aria-label="吸附" checked={state.snapEnabled}
            onChange={(event) => state.setSnapEnabled(event.target.checked)} />
          时间吸附
        </label>
        <label>
          <span className="sr-only">分音</span>
          <select aria-label="分音" value={state.snapSubdivision}
            onChange={(event) => state.setSnapSubdivision(Number(event.target.value))}>
            {SNAP_SUBDIVISIONS.map((value) => <option key={value} value={value}>{snapSubdivisionLabel(value)}</option>)}
          </select>
        </label>
      </div>
      <div className="snap-group sky" data-tip="SKY 水平对齐" data-detail="按分母对齐中心和宽度。独立于时间吸附和网格显示。">
        <label>
          <input type="checkbox" aria-label="水平对齐" checked={state.skySnapEnabled}
            onChange={(event) => state.setSkySnapEnabled(event.target.checked)} />
          水平对齐
        </label>
        <select aria-label="水平分母" value={state.skySnapDenominator}
          onChange={(event) => state.setSkySnapDenominator(Number(event.target.value))}>
          {SKY_HORIZONTAL_DENOMINATORS.map((value) => <option key={value} value={value}>1/{value}</option>)}
        </select>
      </div>
      <span className="tool-divider" />
      <label className="track-speed-control" data-tip="谱面流速" data-detail="仅改变透视区的滚动速度，播放倍率与已写入的 Track 事件保持不变。">
        谱面流速
        <input className="range" aria-label="谱面流速" type="range" min={0.5} max={10} step={0.1} value={state.trackSpeed}
          onChange={(event) => state.setTrackSpeed(Number(event.target.value))} />
        <span>{state.trackSpeed.toFixed(1)}</span>
      </label>
      <div className="grid-toggle-group" role="group" aria-label="平面网格">
        <Button compact variant="quiet" className="grid-toggle ground" aria-label="GROUND 网格"
          icon="grid" aria-pressed={state.showGroundGrid} tip="GROUND 分音网格"
          onClick={() => state.setShowGroundGrid(!state.showGroundGrid)}>GROUND</Button>
        <Button compact variant="quiet" className="grid-toggle sky" aria-label="SKY 网格"
          icon="grid" aria-pressed={state.showSkyGrid} tip="SKY 分音网格"
          onClick={() => state.setShowSkyGrid(!state.showSkyGrid)}>SKY</Button>
      </div>
      <span className="tool-divider" />
      <Button icon="view" compact variant="quiet" className="workspace-mode-toggle" aria-label="进入沉浸模式"
        tip="沉浸编辑" shortcut="F10" onClick={toggleMode}>沉浸编辑</Button>
      <Button compact variant="quiet" icon="inspector" className="inspector-trigger"
        aria-label="检查器" aria-expanded={inspectorOpen} aria-controls="workspace-inspector-panel"
        aria-haspopup={layout.inspectorDrawer ? "dialog" : undefined}
        tip={inspectorOpen ? "收起检查器" : "展开检查器"} onClick={toggleInspector} />
    </div>
  );
}
