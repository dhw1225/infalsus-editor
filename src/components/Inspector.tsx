import { useLayoutEffect, useMemo, useRef } from "react";
import type { ChartV1, ValidationIssue } from "../core";
import { useEditorStore } from "../store/editorStore";
import { Metadata } from "./inspector/Metadata";
import { EventProperties, NoteProperties } from "./inspector/ObjectProperties";
import { MultiSelectionInspector, TimeRangeSelectionPanel } from "./inspector/Selection";
import { SelectionActions } from "./inspector/SelectionActions";
import { Validation } from "./inspector/Validation";

export function Inspector({ chart, issues }: { chart: ChartV1; issues: ValidationIssue[] }) {
  const metadata = useEditorStore((state) => state.bundle?.manifest.metadata);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const showRange = useEditorStore((state) => state.tool === "time-range");
  const panel = useRef<HTMLElement>(null);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const notes = useMemo(() => selected.size ? chart.notes.filter((item) => selected.has(item.id)) : [], [chart.notes, selected]);
  const events = useMemo(() => selected.size ? chart.events.filter((item) => selected.has(item.id)) : [], [chart.events, selected]);
  const resetScroll = () => {
    if (panel.current) panel.current.scrollTop = 0;
  };
  const selectionKey = selectedIds.join("|");
  useLayoutEffect(resetScroll, [chart.chartId, selectionKey, showRange]);
  if (!metadata) return null;

  return (
    <aside className="inspector-panel" ref={panel} aria-label="对象属性">
      {showRange && <TimeRangeSelectionPanel />}
      {selected.size > 0 && <SelectionActions chart={chart} notes={notes} events={events} count={selected.size} />}
      {selected.size > 1 ? (
        <MultiSelectionInspector key={selectionKey} selectedIds={selectedIds} selectedNotes={notes} selectedEvents={events} />
      ) : notes[0] ? (
        <NoteProperties key={notes[0].id} note={notes[0]} chart={chart} />
      ) : events[0] ? (
        <EventProperties key={events[0].id} event={events[0]} />
      ) : (
        <Metadata key={`metadata:${chart.chartId}`} chart={chart} metadata={metadata} />
      )}
      <Validation key={`validation:${chart.chartId}`} chart={chart} issues={issues} onSelect={resetScroll} />
      {!showRange && chart.notes.length === 0 && chart.events.length === 0 && (
        <p className="empty-chart-hint">
          按 <kbd>1</kbd> 选择 Tap，单击轨道放置音符。<br />
          按 <kbd>V</kbd> 返回选择工具。
        </p>
      )}
    </aside>
  );
}
