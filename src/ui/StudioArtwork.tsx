import { useId } from "react";

// A score receding into an orbital dial. All paths are native vectors, so
// WebView2 can rasterize the same artwork for the welcome page and About.
export function StudioArtwork() {
  const id = useId();
  const ink = (name: string) => `url(#${id}-${name})`;
  return (
    <svg className="studio-art" viewBox="0 0 880 800" aria-hidden="true" fill="none">
      <defs>
        <radialGradient id={`${id}-aura`}>
          <stop stopColor="#66e3ff" stopOpacity=".23" />
          <stop offset=".46" stopColor="#3f71ce" stopOpacity=".1" />
          <stop offset="1" stopColor="#5639bd" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-edge`} x2="0" y2="1">
          <stop stopColor="#c6faff" />
          <stop offset=".44" stopColor="#58d3ff" />
          <stop offset="1" stopColor="#5650da" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-floor`} x2=".35" y2="1">
          <stop stopColor="#61efff" stopOpacity=".32" />
          <stop offset=".44" stopColor="#217ca5" stopOpacity=".1" />
          <stop offset="1" stopColor="#384599" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-ribbon`} x1=".3" y1="0" x2=".75" y2="1">
          <stop stopColor="#8ad4ff" stopOpacity=".6" />
          <stop offset=".38" stopColor="#8883fa" stopOpacity=".27" />
          <stop offset=".68" stopColor="#a987ff" stopOpacity=".45" />
          <stop offset="1" stopColor="#8058f5" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-horizon`}>
          <stop stopColor="#7beaff" stopOpacity="0" />
          <stop offset=".43" stopColor="#9becff" stopOpacity=".6" />
          <stop offset=".5" stopColor="#f5ffff" />
          <stop offset=".57" stopColor="#9becff" stopOpacity=".6" />
          <stop offset="1" stopColor="#7beaff" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-bloom`} x="-50%" y="-100%" width="200%" height="300%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <path id={`${id}-arc`} d="M-110 0a110 110 0 1 1 220 0" />
        <path id={`${id}-tail`} d="M430 324C248 421 760 395 543 526S482 732 942 802" />
        <path id={`${id}-head`} d="M446 324C306 416 861 389 643 539S690 715 999 731" />
        <path id={`${id}-star`} d="M-5 0H5M0-5V5" />
        <path id={`${id}-gate`} d="M-17 0 0-25 17 0 0 25Z" />
      </defs>
      <circle cx="440" cy="320" r="404" fill={ink("aura")} />
      <g stroke="#8abfe3" strokeWidth="1">
        <path d="M440 24V760M135 0l610 800M745 0 135 800" opacity=".085" />
        <g transform="translate(440 320)">
          <circle r="273" opacity=".15" />
          <circle r="238" strokeDasharray="1 7.31" opacity=".38" />
          <circle r="216" strokeDasharray="195 59 135 66 102 125" opacity=".26" />
          <circle r="170" opacity=".16" />
          <circle r="166" strokeDasharray="1 3.346" strokeWidth="6" opacity=".36" />
          <ellipse rx="405" ry="98" transform="rotate(-22)" opacity=".38" />
          <ellipse rx="448" ry="133" transform="rotate(-22)" strokeDasharray="3 10" opacity=".36" />
          <path d="M-150-66a164 164 0 0 1 226-79" stroke="#a4edff" opacity=".8" strokeWidth="2" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
            <path key={angle} transform={`rotate(${angle})`} d="M0-266v-15M0-211v-11M0-155v-18" opacity=".55" />
          ))}
          <use href={`#${id}-arc`} stroke="#79e1ff" opacity=".67" />
          <use href={`#${id}-arc`} stroke="#69e8ff" strokeWidth="7" filter={ink("bloom")} opacity=".4" />
          <use href={`#${id}-gate`} y="-60" stroke="#a4eeff" />
          <use href={`#${id}-gate`} transform="translate(0 -60) scale(.45)" fill="#c1faff" />
        </g>
        {[[99, 231], [145, 411], [730, 110], [821, 484], [685, 231], [166, 627], [319, 116], [719, 579]].map(([x, y]) =>
          <use key={x} href={`#${id}-star`} x={x} y={y} opacity=".6" />)}
      </g>
      <g fill="#aff5ff">
        {[[179, 492], [815, 168], [120, 380], [634, 128], [312, 165], [585, 265]].map(([x, y]) => (
          <g key={x}>
            <circle cx={x} cy={y} r="2.6" />
            <circle cx={x} cy={y} r="7" filter={ink("bloom")} opacity=".7" />
          </g>
        ))}
      </g>
      <path d="M418 322 27 802H853L462 322Z" fill={ink("floor")} />
      <g stroke={ink("edge")}>
        {[-3,-2,-1,0,1,2,3].map((i) =>
          <path key={i} d={`M${440 + i * 7} 322L${440 + i * 138} 802`} opacity={Math.abs(i) === 3 ? .85 : .31} />)}
        <path d="M416 322-74 790M464 322l505 478" opacity=".5" />
        <path d="M414 322-206 687M466 322l620 365" opacity=".26" />
        <path d="M418 322 27 802M462 322 853 802" strokeWidth="5" filter={ink("bloom")} opacity=".36" />
      </g>
      {Array.from({ length: 17 }, (_, i) => {
        const y = 6 * i + 1.46 * i ** 2;
        const half = 21 + y * .818;
        return <path key={i} d={`M${440 - half} ${322 + y}h${half * 2}`} stroke="#7edbf9" opacity={.32 - i * .018} />;
      })}
      <path
        d="M430 324C248 421 760 395 543 526S482 732 942 802L999 731C690 715 425 689 643 539S306 416 446 324Z"
        fill={ink("ribbon")}
      />
      <g stroke={ink("ribbon")} strokeWidth="2.5">
        <use href={`#${id}-tail`} />
        <use href={`#${id}-head`} />
      </g>
      <path d="M437 324C278 418 812 392 593 533S586 722 979 764" stroke="#dfbeff" strokeDasharray="2 9" opacity=".6" />
      <g stroke="#9ff3ff" fill="#80f4ff" fillOpacity=".18">
        <path d="m295 474-7 10h99l4-10ZM463 391l2 6h47l-6-6Z" />
        <path d="m373 561-3 11H243l9-11Z" />
        <path d="M284 484H389M466 397h47M239 572H371" strokeWidth="2.5" />
        <path d="M284 484H389M466 397h47M239 572H371" strokeWidth="7" filter={ink("bloom")} opacity=".6" />
      </g>
      <path d="M46 321h788" stroke={ink("horizon")} />
      <path d="M235 321h410" stroke={ink("horizon")} strokeWidth="7" opacity=".66" filter={ink("bloom")} />
    </svg>
  );
}
