import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

type Ask = { text: string; action: string };
type Confirm = (ask: Ask) => Promise<boolean>;

// Without a provider (a component rendered alone) the browser's own dialog is used.
const ConfirmContext = createContext<Confirm>(async ({ text }) => window.confirm(text));
export const useConfirm = () => useContext(ConfirmContext);

/** In-app confirmation. Cancel has focus first, so Enter or a stray key never deletes anything. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [ask, setAsk] = useState<Ask | null>(null);
  const answer = useRef<(ok: boolean) => void>(() => {});
  const dialog = useRef<HTMLDialogElement>(null);

  const confirm = useCallback<Confirm>((next) => new Promise<boolean>((resolve) => {
    answer.current(false);
    answer.current = resolve;
    setAsk(next);
  }), []);

  useEffect(() => {
    if (ask && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [ask]);

  function close(ok: boolean) {
    answer.current(ok);
    answer.current = () => {};
    setAsk(null);
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {ask && (
        <dialog ref={dialog} className="confirm" aria-labelledby="confirm-text" onCancel={(e) => { e.preventDefault(); close(false); }}>
          <p id="confirm-text">{ask.text}</p>
          <div className="actions">
            <button className="btn btn-ghost" autoFocus onClick={() => close(false)}>{t("common.cancel")}</button>
            <button className="btn btn-primary" onClick={() => close(true)}>{ask.action}</button>
          </div>
        </dialog>
      )}
    </ConfirmContext.Provider>
  );
}
