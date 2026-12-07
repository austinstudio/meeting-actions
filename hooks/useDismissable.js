import { useEffect, useRef } from 'react';

/**
 * Escape closes an open dialog or popover, and focus goes back to whatever opened it.
 * Call it unconditionally with the open flag; it does nothing while closed.
 */
export default function useDismissable(isOpen, onClose) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;
    const opener = typeof document !== 'undefined' ? document.activeElement : null;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    };
  }, [isOpen]);
}
