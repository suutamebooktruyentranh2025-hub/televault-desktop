import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PromptDialog } from '../components/PromptDialog';

const DialogContext = createContext({
  prompt: async () => null,
  confirm: async () => false,
  alert: () => {},
});

export function DialogProvider({ children }) {
  const [state, setState] = useState(null);
  const [notices, setNotices] = useState([]);
  const busyRef = useRef(false);

  const prompt = useCallback((message, defaultValue = '') => {
    return new Promise((resolve) => {
      busyRef.current = false;
      setState({ type: 'prompt', message, defaultValue, resolve });
    });
  }, []);

  const confirm = useCallback((message, options = null) => {
    return new Promise((resolve) => {
      busyRef.current = false;
      setState({
        type: 'confirm',
        message,
        title: options?.title || null,
        confirmLabel: options?.confirmLabel || null,
        busyLabel: options?.busyLabel || null,
        variant: options?.variant || 'danger',
        icon: options?.icon || null,
        onConfirm: typeof options?.onConfirm === 'function' ? options.onConfirm : null,
        busy: false,
        resolve,
      });
    });
  }, []);

  const alert = useCallback((title, message) => {
    setNotices((current) => [...current, { title, message }]);
  }, []);

  const close = useCallback((result) => {
    busyRef.current = false;
    setState((current) => {
      current?.resolve(result);
      return null;
    });
  }, []);

  const handleConfirm = useCallback(async () => {
    if (!state || state.type !== 'confirm') return;
    if (!state.onConfirm) {
      close(true);
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    const action = state.onConfirm;
    setState((current) => (current ? { ...current, busy: true } : current));
    try {
      await action();
    } finally {
      close(true);
    }
  }, [state, close]);

  const handleCancel = useCallback(() => {
    if (busyRef.current) return;
    close(false);
  }, [close]);

  const value = useMemo(() => ({ prompt, confirm, alert }), [prompt, confirm, alert]);

  return (
    <DialogContext.Provider value={value}>
      {children}
      {state?.type === 'prompt' && (
        <PromptDialog
          message={state.message}
          defaultValue={state.defaultValue}
          onSubmit={(value) => close(value)}
          onCancel={() => close(null)}
        />
      )}
      {state?.type === 'confirm' && (
        <ConfirmDialog
          title={state.title}
          message={state.message}
          confirmLabel={state.confirmLabel}
          variant={state.variant}
          icon={state.icon}
          busy={state.busy}
          busyLabel={state.busyLabel}
          onConfirm={() => void handleConfirm()}
          onCancel={handleCancel}
        />
      )}
      {!state && notices.length > 0 && (
        <ConfirmDialog
          title={notices[0].title}
          message={notices[0].message}
          onConfirm={() => setNotices((current) => current.slice(1))}
        />
      )}
    </DialogContext.Provider>
  );
}

export function useDialog() {
  return useContext(DialogContext);
}
