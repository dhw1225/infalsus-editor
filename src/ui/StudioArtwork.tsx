import { memo, useId } from "react";
import { heads, hold, skyArea, track } from "./studioScore";

export const StudioArtwork = memo(function StudioArtwork() {
  const id = useId();
  const ink = (name: string) => `url(#${id}-${name})`;
  return (
    <svg className="studio-art" viewBox="-160 -60 1280 680" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id={`${id}-floor`} x2="0" y2="1">
          <stop stopColor="#79b9ee" />
          <stop offset=".21" stopColor="#214575" />
          <stop offset=".62" stopColor="#102747" />
          <stop offset="1" stopColor="#0a152b" />
        </linearGradient>
        <linearGradient id={`${id}-edge`} x2="0" y2="1">
          <stop stopColor="#ecfcff" />
          <stop offset=".28" stopColor="#6acffe" />
          <stop offset="1" stopColor="#2469b9" stopOpacity=".2" />
        </linearGradient>
        <linearGradient id={`${id}-tap`} x2="0" y2="1">
          <stop stopColor="#c5fcff" />
          <stop offset=".5" stopColor="#4198b1" />
          <stop offset="1" stopColor="#89fbff" />
        </linearGradient>
        <linearGradient id={`${id}-inset`} x2=".14" y2="1">
          <stop stopColor="#133858" />
          <stop offset=".55" stopColor="#20608a" />
          <stop offset="1" stopColor="#469eb5" />
        </linearGradient>
        <linearGradient id={`${id}-area`} x2="0" y2="1">
          <stop stopColor="#aba8ff" stopOpacity=".2" />
          <stop offset=".4" stopColor="#956bff" stopOpacity=".78" />
          <stop offset=".85" stopColor="#6749e5" stopOpacity=".66" />
          <stop offset="1" stopColor="#bc8aff" stopOpacity=".92" />
        </linearGradient>
        <linearGradient id={`${id}-hold`} x2="0" y2="1">
          <stop stopColor="#93ffff" stopOpacity=".72" />
          <stop offset=".3" stopColor="#2bceff" stopOpacity=".35" />
          <stop offset=".75" stopColor="#35dcff" stopOpacity=".6" />
          <stop offset="1" stopColor="#bfffff" />
        </linearGradient>
        <linearGradient id={`${id}-bar`} gradientUnits="userSpaceOnUse" x1="-90" x2="1050">
          <stop stopColor="#a492ff" stopOpacity="0" />
          <stop offset=".22" stopColor="#b394ff" />
          <stop offset=".5" stopColor="#f6daff" />
          <stop offset=".78" stopColor="#b394ff" />
          <stop offset="1" stopColor="#a492ff" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-glow`} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>

      <path d={track.floor} fill={ink("floor")} />
      <path d={track.halves} stroke="#63b4ed" opacity=".18" />
      <path d={track.beats} stroke="#90e8ff" opacity=".44" />
      <path d={track.dividers} stroke={ink("edge")} strokeWidth="1.6" opacity=".66" />
      <path d={track.frame} stroke={ink("edge")} strokeWidth="2.6" />
      {[track.left, track.right].map((side, i) => (
        <g key={side.edge} color={i === 0 ? "#927cff" : "#f67ec5"}>
          <path d={side.surface} fill="currentColor" opacity=".14" />
          <path d={side.edge} stroke="currentColor" strokeWidth="9" opacity=".5" filter={ink("glow")} />
          <path d={side.edge} stroke="currentColor" strokeWidth="2" />
          <path d={side.accent} stroke="currentColor" opacity=".65" />
          <path d={side.judge} stroke="currentColor" strokeWidth="8" />
        </g>
      ))}
      <g fill="#9cfaff">
        <path d={hold.body} fill={ink("hold")} />
        <path d={hold.inset} fill="#103558" opacity=".48" />
        <path d={hold.rails} opacity=".78" />
        <path d={hold.light} opacity=".18" />
        <path d={hold.core} fill="#d9ffff" />
        <path d={hold.tail} />
      </g>
      <g stroke="#75ffff" filter={ink("glow")} opacity=".55">
        <path d={hold.core} strokeWidth="9" />
        <path d={track.judge} strokeWidth="12" />
        <path d={heads.map((head) => head.rim).join("")} strokeWidth="7" />
      </g>
      <path d={track.judge} stroke="#a8fbff" strokeWidth="8" />
      {heads.map((head) => (
        <g key={head.face}>
          <path d={head.face} fill={ink("tap")} />
          <path d={head.inset} fill={ink("inset")} />
          <path d={head.facet} fill="#cafeff" opacity=".13" />
          <path d={head.rim} fill="#c3ffff" />
        </g>
      ))}
      <g stroke="#a676ff" filter={ink("glow")} strokeWidth="9" opacity=".66">
        <path d={skyArea.edges} />
        <path d={track.skyJudge} stroke={ink("bar")} />
      </g>
      <path d={skyArea.surface} fill={ink("area")} />
      <path d={skyArea.edges} stroke="#e2d2ff" strokeWidth="2.2" />
      <path d={skyArea.center} stroke="#d6bfff" opacity=".52" />
      <path d={track.skyJudge} stroke={ink("bar")} strokeWidth="2.5" />
      <path d={skyArea.start} stroke="#f5e6ff" strokeWidth="6" />
      <path transform={`translate(${skyArea.anchor.x} ${skyArea.anchor.y})`}
        d="M0-10 9 0 0 10-9 0Z" fill="#fff" stroke="#ca95ff" strokeWidth="3" />
    </svg>
  );
});
