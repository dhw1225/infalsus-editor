import { memo, useImperativeHandle, useRef, type Ref } from "react";
import { skyPoint, type PerspectiveLayout } from "../../core";

export interface SkyCursorHandle {
  move: (ratio: number) => void;
  status: (color: number, remaining?: number) => void;
}

/** A compositor-sized indicator above the track. Live samples can reposition it
 * between Pixi submissions. Only the simulation updates the colour and gauge. */
export const SkyCursor = memo(function SkyCursor({ layout, ref }: {
  layout: PerspectiveLayout; ref: Ref<SkyCursorHandle>;
}) {
  const marker = useRef<HTMLDivElement>(null);
  const ray = useRef<SVGSVGElement>(null);
  const gauge = useRef<SVGGElement>(null);
  const bar = useRef<SVGRectElement>(null);
  const s = Math.max(.49, layout.gameplayScale);
  const left = skyPoint(layout, 0, 0);
  const far = skyPoint(layout, 0, 1);
  const height = Math.max(1, left.y - 14 * s - far.y);

  useImperativeHandle(ref, () => {
    const nearWidth = skyPoint(layout, 1, 0).x - left.x;
    const farWidth = skyPoint(layout, 1, 1).x - far.x;
    let lastX: number | undefined, tint: number | undefined, level: number | undefined;
    return {
      move(ratio) {
        if (ratio === lastX) return;
        lastX = ratio;
        const x = left.x + ratio * nearWidth;
        const tip = far.x + ratio * farWidth;
        marker.current!.style.transform = "translate3d(" + x + "px," + left.y + "px,0)";
        // Shear about the near end to keep the ray on the same SKY ratio
        // at both depths. No layout reads or interpolation in the input path.
        ray.current!.style.transform = "matrix(1,0," + (x - tip) / height + ",1,0,0)";
      },
      status(color, remaining = 1) {
        if (tint !== color) {
          tint = color;
          marker.current!.style.color = "#" + color.toString(16).padStart(6, "0");
        }
        if (level === remaining) return;
        level = remaining;
        gauge.current!.style.display = remaining < 1 ? "" : "none";
        bar.current!.setAttribute("width", String(122 * Math.max(0, remaining)));
      },
    };
  }, [layout]);

  return <div className="pt-sky-overlay" aria-hidden="true">
    <div className="pt-sky-marker" ref={marker}>
      <svg ref={ray} style={{ left: -5 * s, bottom: 14 * s, transformOrigin: "50% 100%" }}
        width={10 * s} height={height} viewBox="-5 0 10 100" preserveAspectRatio="none">
        <path d="M-5 100 0 0 5 100Z" fill="#ffdfa1" opacity=".24" />
        <path d="M-2.3 100 0 0 2.3 100Z" fill="#ffffbb" opacity=".99" />
      </svg>
      <svg style={{ left: -64 * s, top: -55 * s }} width={128 * s} height={84 * s}
        viewBox="-64 -55 128 84" fill="currentColor">
        <path d="M0 -52 61 -19V-14H-61V-19Z" stroke="#401e57" strokeOpacity=".56" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M0 -52 61 -19 0 -23.88 -61 -19Z" fill="#fffaff" opacity=".29" />
        <path d="M0 -52V-23.88L-61 -19Z" fill="#f0ffff" opacity=".4" />
        <path d="M0 -23.88 61 -14H-61Z" fill="#511887" opacity=".18" />
        <g fill="none" stroke="#ffeeff">
          <path d="M-61 -14 0 -23.88 61 -14" strokeOpacity=".86" strokeWidth="1.45" />
          <path d="M-61 -19 0 -52 61 -19" strokeWidth="1.95" />
          <path d="M0 -52V4" stroke="#f0ffff" strokeWidth="1.35" strokeOpacity=".84" />
        </g>
        <path d="M0 -14 9 0 0 7 -9 0Z" fill="#f0ffff" />
        <g ref={gauge}>
          <rect x="-63" y="17" width="126" height="9" rx="4" fill="#100e23" />
          <rect ref={bar} x="-61" y="19" height="5" />
        </g>
      </svg>
    </div>
  </div>;
});
