import { createContext, useContext, useEffect, type RefObject } from "react";
import { useBlocker } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { useConfirm } from "./Confirm";

/** True when the app runs in a data router, which is what lets navigation be paused. */
export const CanBlock = createContext(false);

function Guard({ dirty }: { dirty: RefObject<boolean> }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty.current && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    confirm({ text: t("builder.discardConfirm"), action: t("builder.revert") }).then((ok) => (ok ? blocker.proceed() : blocker.reset()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker.state, blocker.location?.key]);
  return null;
}

/** Asks before unsaved work is lost: following a link, going back, or closing the tab.
 *  `dirty` is a ref so that saving can clear it before it navigates. */
export function UnsavedGuard({ dirty }: { dirty: RefObject<boolean> }) {
  const canBlock = useContext(CanBlock);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return canBlock ? <Guard dirty={dirty} /> : null;
}
