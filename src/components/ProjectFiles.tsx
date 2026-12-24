import { useRef, type ReactNode } from "react";

export interface ProjectActions {
  desktopRuntime: boolean;
  onNew: () => void;
  onOpen: () => void;
  onPortableProject: (file: File) => void;
  onNativeChartFile: (file: File) => void;
  onDesktopNativeChart: () => void;
}

// Keep the inputs mounted while the project popover closes for a file picker.
export function ProjectFiles({ actions, children }: {
  actions: ProjectActions;
  children: (pick: { native: () => void; portable: () => void }) => ReactNode;
}) {
  const portable = useRef<HTMLInputElement>(null);
  const native = useRef<HTMLInputElement>(null);
  const acceptFile = (input: HTMLInputElement, onFile: (file: File) => void) => {
    const file = input.files?.[0];
    if (file) onFile(file);
    input.value = "";
  };
  return (
    <>
      {children({
        native: () => actions.desktopRuntime ? actions.onDesktopNativeChart() : native.current?.click(),
        portable: () => portable.current?.click(),
      })}
      <input hidden ref={native} type="file" accept=".spc,.txt,text/plain"
        onChange={(event) => acceptFile(event.currentTarget, actions.onNativeChartFile)} />
      <input hidden ref={portable} type="file" accept=".json,.ifproj.json"
        onChange={(event) => acceptFile(event.currentTarget, actions.onPortableProject)} />
    </>
  );
}
