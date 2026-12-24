import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

// A formatted readout is never itself a pending edit. In particular, the clock
// displays milliseconds even when the underlying edit cursor is between them.
export function usePlaybackDraft(readout: string, commit: (value: string) => void) {
  const [draft, setDraft] = useState<string>();
  const cancelling = useRef(false);
  return {
    value: draft ?? readout,
    onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft(event.currentTarget.value),
    onBlur: () => {
      setDraft(undefined);
      if (draft !== undefined && !cancelling.current) commit(draft);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
      event.preventDefault();
      cancelling.current = event.key === "Escape";
      event.currentTarget.blur();
      cancelling.current = false;
    },
  };
}
