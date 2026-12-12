import { useEffect, useRef, useState } from "react";
import { CLOSE_OVERLAYS_EVENT } from "../../shared/navigation-events";

export function useResearchPane() {
  const [open, setOpen] = useState(false);
  const transferringFocus = useRef(false);

  useEffect(() => {
    if (!open) return;
    transferringFocus.current = false;
    function dismiss() {
      transferringFocus.current = true;
      setOpen(false);
    }
    window.addEventListener(CLOSE_OVERLAYS_EVENT, dismiss);
    return () => window.removeEventListener(CLOSE_OVERLAYS_EVENT, dismiss);
  }, [open]);

  function onCloseAutoFocus(event: Event) {
    // Let the next overlay take focus. Escape still returns to the trigger.
    if (transferringFocus.current) event.preventDefault();
  }

  return { open, setOpen, onCloseAutoFocus };
}
