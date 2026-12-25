import { useCallback, useEffect, useRef, useState } from "react";
import { isTauriRuntime } from "../persistence/projectPersistence";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

interface Question {
  title: string;
  message: string;
  action: string;
  recovery?: boolean;
}

// The desktop dialog plugin replaces window.confirm with an async IPC
// function. Keep its permissions limited to file picking. Use the same
// modal and keyboard barrier as the rest of the editor for decisions.
export function useProjectConfirmation() {
  const [question, setQuestion] = useState<Question>();
  const pending = useRef<((accepted: boolean) => void) | undefined>(undefined);
  useEffect(() => () => {
    pending.current?.(false);
    pending.current = undefined;
  }, []);
  const ask = useCallback(async (next: Question) => {
    if (!isTauriRuntime()) return window.confirm(next.message);
    if (pending.current) return false;
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
      setQuestion(next);
    });
  }, []);
  const answer = (accepted: boolean) => {
    const resolve = pending.current;
    pending.current = undefined;
    setQuestion(undefined);
    resolve?.(accepted);
  };
  const dialog = question && (
    <Dialog open alert title={question.title} eyebrow={question.recovery ? "自动保存" : "确认操作"}
      className={question.recovery ? "" : "alert-dialog"} onClose={() => answer(false)}>
      <p className="dialog-message">{question.message}</p>
      <div className="dialog-actions">
        <Button variant="quiet" onClick={() => answer(false)} data-initial-focus>
          {question.recovery ? "暂不载入" : "取消"}
        </Button>
        <Button variant={question.recovery ? "primary" : "danger"} onClick={() => answer(true)}>
          {question.action}
        </Button>
      </div>
    </Dialog>
  );
  return { ask, dialog };
}
