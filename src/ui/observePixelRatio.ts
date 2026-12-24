// Moving a window between displays can change the backing scale even when
// its CSS size is unchanged. A resolution query only fires when it stops
// matching, so arm a new one for the current display after each transition.
export function observePixelRatio(onChange: () => void) {
  const watch = () => window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  let query = watch();
  const update = () => {
    query = watch();
    query.addEventListener("change", update, { once: true });
    onChange();
  };
  query.addEventListener("change", update, { once: true });
  return () => query.removeEventListener("change", update);
}
