import { createContext, useCallback, useContext, useMemo, useState } from 'react';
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

  const prompt = useCallback((message, defaultValue = '') => {
    return new Promise((resolve) => {
      setState({ type: 'prompt', message, defaultValue, resolve });
    });
  }, []);

  const confirm = useCallback((message) => {
    return new Promise((resolve) => {
      setState({ type: 'confirm', message, resolve });
    });
  }, []);

  const alert = useCallback((title, message) => {
    setNotices((current) => [...current, { title, message }]);
  }, []);

  const close = useCallback((result) => {
    setState((current) => {
      current?.resolve(result);
      return null;
    });
  }, []);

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
        <ConfirmDialog message={state.message} onConfirm={() => close(true)} onCancel={() => close(false)} />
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
