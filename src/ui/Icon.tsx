import type { SVGProps } from "react";
import {
  Activity, ArrowLeftRight, AudioLines, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  CircleAlert, CircleCheck, Copy, FileInput, FileMusic, FolderOpen, Gamepad2, Grid3X3, Headphones, Image as ImageIcon,
  Info, Keyboard, LayoutGrid, ListFilter, Maximize, Minimize, Minus, Music2, PanelBottom, PanelRight,
  PanelRightClose, Pause, Play, Plus, Redo2, Repeat2, RotateCcw, Save, ScanLine, Scissors,
  Settings2, SkipBack, SkipForward, SlidersHorizontal, Split, Trash2, TriangleAlert, Undo2, Upload, X,
  ZoomIn, ZoomOut, type LucideIcon,
} from "lucide-react";
import type { Tool } from "../core";

const commonIcons = {
  new: Plus, save: Save, import: Upload, open: FolderOpen, chart: FileMusic, portable: FileInput,
  undo: Undo2, redo: Redo2, play: Play, pause: Pause, preview: Headphones, playtest: Gamepad2,
  music: Music2, image: ImageIcon, view: Maximize, exit: Minimize, sound: AudioLines,
  info: Info, close: X, settings: Settings2, controls: SlidersHorizontal, keys: Keyboard,
  guide: BookOpen, reset: RotateCcw, inspector: PanelRight, collapse: PanelRightClose,
  timeline: PanelBottom, down: ChevronDown, up: ChevronUp, left: ChevronLeft, right: ChevronRight,
  tools: LayoutGrid, grid: Grid3X3, timing: Activity, filter: ListFilter,
  previous: SkipBack, next: SkipForward, center: ScanLine, fit: Maximize,
  zoomIn: ZoomIn, zoomOut: ZoomOut, loop: Repeat2, minus: Minus,
  remove: Trash2, copy: Copy, cut: Scissors, mirror: ArrowLeftRight, split: Split,
  warning: TriangleAlert, error: CircleAlert, valid: CircleCheck,
} satisfies Record<string, LucideIcon>;

// Drawn on the same 24-unit grid as the general actions. GROUND heads are
// trapezoids, SKY tools use a higher horizon and the two Flicks mirror exactly.
const paths: Record<Tool, React.ReactNode> = {
  select: <path d="M5 3.5 20 13l-7 1.2L9 21Z" fill="currentColor" fillOpacity=".13" />,
  "time-range": <>
    <path d="M7 4H4v16h3M17 4h3v16h-3M8 12h8m-6-2-2 2 2 2m4-4 2 2-2 2" />
    <path d="M8 6h8v12H8z" stroke="none" fill="currentColor" opacity=".14" />
  </>,
  tap: <>
    <path d="m5.5 8-3 8h19l-3-8Z" fill="currentColor" fillOpacity=".18" />
    <path d="M7.5 12h9M6 19h12" />
  </>,
  hold: <>
    <path d="M7 4h10l3.5 16h-17Z" fill="currentColor" fillOpacity=".16" />
    <path d="M5 15h14M7 8h10M12 9v5" />
  </>,
  "flick-left": <>
    <path d="M3 5v14M20 8 7 12l13 4-4-4Z" fill="currentColor" fillOpacity=".27" />
  </>,
  "flick-right": <>
    <path d="M21 5v14M4 8l13 4-13 4 4-4Z" fill="currentColor" fillOpacity=".27" />
  </>,
  "sky-area": <>
    <path d="M3 20C3 9 15 15 15 4h6C21 16 10 10 10 20Z" fill="currentColor" fillOpacity=".22" />
    <path d="M3 16h1m16-8h1M3 9l3-4 3 4" />
  </>,
  tempo: <><path d="M4 20 10 4h3l6 16H4ZM11 16l8-12M8 16h8" /><circle cx="17" cy="7" r="1.7" fill="currentColor" /></>,
  scroll: <><path d="m5 19 7-5 7 5M5 13l7-5 7 5M8 5l4-3 4 3" /></>,
  lane: <><path d="m3 20 5-16M21 20 16 4M12 4v4m0 4v2m0 4v2M5 14h14" /></>,
};

export type IconName = keyof typeof commonIcons | Tool;

export function Icon({ name, className = "", ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  const shared = { "aria-hidden": true, className: `ui-icon ${className}`, strokeWidth: 1.75, ...props };
  if (name in commonIcons) {
    const Common = commonIcons[name as keyof typeof commonIcons];
    return <Common {...shared} />;
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" {...shared}>
      {paths[name as Tool]}
    </svg>
  );
}
