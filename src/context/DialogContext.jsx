import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useI18n } from './I18nContext';
import { createDialogController } from './dialogController';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PromptDialog } from '../components/PromptDialog';

const DialogContext = createContext({
  prompt: async () => null,
  confirm: async () => false,
  alert: () => {},
});

export function DialogProvider({ children }) {
  const { t } = useI18n();
  const [state, setState] = useState(null);
  const [notices, setNotices] = useState([]);
  const [{ prompt, confirm }] = useState(() => createDialogController(setState, () => {
    setNotices(current => [...current, { actionFailed: true }]);
  }));

  const alert = useCallback((title, message) => {
    setNotices((current) => [...current, { title, message }]);
  }, []);

  const value = useMemo(() => ({ prompt, confirm, alert }), [prompt, confirm, alert]);

  return (
    <DialogContext.Provider value={value}>
      {children}
      {state?.type === 'prompt' && (
        <PromptDialog
          key={state.id}
          message={state.message}
          defaultValue={state.defaultValue}
          onSubmit={state.submit}
          onCancel={state.cancel}
        />
      )}
      {state?.type === 'confirm' && (
        <ConfirmDialog
          key={state.id}
          title={state.title}
          message={state.message}
          confirmLabel={state.confirmLabel}
          variant={state.variant}
          icon={state.icon}
          busy={state.busy}
          busyLabel={state.busyLabel}
          onConfirm={state.submit}
          onCancel={state.cancel}
        />
      )}
      {!state && notices.length > 0 && (
        <ConfirmDialog
          title={notices[0].actionFailed ? t('errorGeneric') : notices[0].title}
          message={notices[0].actionFailed ? t('dialogActionFailed') : notices[0].message}
          onConfirm={() => setNotices((current) => current.slice(1))}
        />
      )}
    </DialogContext.Provider>
  );
}

export function useDialog() {
  return useContext(DialogContext);
}
