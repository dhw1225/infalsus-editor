import type { SVGProps } from "react";
import {
  Image as ImageIcon,
  Info,
  Music2,
  PanelsTopLeft,
  Pause,
  Play,
  Plus,
  Redo2,
  Save,
  Undo2,
  Upload,
  Volume2,
  X,
  type LucideIcon,
} from "lucide-react";

export type IconName =
  | "new" | "save" | "import" | "undo" | "redo" | "play" | "pause"
  | "music" | "image" | "view" | "sound" | "info" | "close"
  | "select" | "time-range" | "tap" | "hold" | "flick-left" | "flick-right"
  | "sky-area" | "tempo" | "scroll" | "lane";

const paths: Record<IconName, React.ReactNode> = {
  new: <><path d="M12 3v18M3 12h18" /></>,
  save: <><path d="M5 3h12l4 4v14H3V3h2Z" /><path d="M7 3v6h9V3M7 21v-7h10v7" /></>,
  import: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 19v2h16v-2" /></>,
  undo: <><path d="M9 7 4 12l5 5" /><path d="M5 12h8a7 7 0 0 1 7 7" /></>,
  redo: <><path d="m15 7 5 5-5 5" /><path d="M19 12h-8a7 7 0 0 0-7 7" /></>,
  play: <path d="m8 5 11 7-11 7Z" />,
  pause: <><path d="M8 5v14M16 5v14" /></>,
  music: <><path d="M9 18V5l10-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="16" cy="16" r="3" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m4 17 5-4 4 3 3-2 5 4" /></>,
  view: <><path d="M3 7h18M7 3v18" /><rect x="3" y="3" width="18" height="18" rx="2" /></>,
  sound: <><path d="M4 10v4h4l5 4V6L8 10H4Z" /><path d="M17 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  select: <><path d="m5 3 13 9-6 1-3 6Z" /><path d="m13 14 4 6" /></>,
  "time-range": <><path d="M5 5v14M19 5v14M8 8h8M8 16h8" /><path d="m10 6-2 2 2 2M14 14l2 2-2 2" /></>,
  tap: <><path d="m12 4 7 8-7 8-7-8Z" /><path d="m12 8 3 4-3 4-3-4Z" /></>,
  hold: <><rect x="7" y="3" width="10" height="18" rx="3" /><path d="M10 7h4M10 17h4" /></>,
  "flick-left": <><path d="M20 12H5M11 6l-6 6 6 6" /><path d="M16 6v12" /></>,
  "flick-right": <><path d="M4 12h15M13 6l6 6-6 6" /><path d="M8 6v12" /></>,
  "sky-area": <><path d="M3 15c4-8 6 4 10-4s5 4 8-2" /><path d="M4 19h16M4 5h16" /></>,
  tempo: <><path d="M6 20 10 4h4l4 16" /><path d="M8 13h8M15 4l4 4" /></>,
  scroll: <><path d="M8 4v16M16 4v16M5 7l3-3 3 3M13 17l3 3 3-3" /></>,
  lane: <><path d="M7 21 10 3M17 21 14 3M4 15h16M5 9h14" /></>,
};

const commonIcons: Partial<Record<IconName, LucideIcon>> = {
  new: Plus,
  save: Save,
  import: Upload,
  undo: Undo2,
  redo: Redo2,
  play: Play,
  pause: Pause,
  music: Music2,
  image: ImageIcon,
  view: PanelsTopLeft,
  sound: Volume2,
  info: Info,
  close: X,
};

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  const CommonIcon = commonIcons[name];
  if (CommonIcon) {
    return <CommonIcon aria-hidden="true" strokeWidth={1.8} {...props} className={`ui-icon ${props.className ?? ""}`} />;
  }
  return (
    <svg
      aria-hidden="true"
      className={`ui-icon ${props.className ?? ""}`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
