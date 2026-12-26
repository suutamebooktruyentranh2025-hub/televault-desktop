// Keep ownership synchronous even when React batches multiple dialog requests.
export function createDialogController(render, onActionError) {
  let active = null;
  let nextId = 0;

  function open(options, cancelled) {
    if (active?.busy) return Promise.resolve(cancelled);
    active?.cancel();

    return new Promise((resolve) => {
      const dialog = { ...options, id: ++nextId, busy: false };
      function finish(result) {
        if (active !== dialog) return;
        active = null;
        render(null);
        resolve(result);
      }
      dialog.cancel = () => {
        if (!dialog.busy) finish(cancelled);
      };
      dialog.submit = async (value) => {
        if (active !== dialog || dialog.busy) return;
        if (dialog.type === 'prompt') return finish(value);
        if (typeof dialog.onConfirm === 'function') {
          dialog.busy = true;
          render({ ...dialog });
          try {
            await dialog.onConfirm();
          } catch {
            finish(false);
            onActionError?.();
            return;
          }
        }
        finish(true);
      };
      active = dialog;
      render({ ...dialog });
    });
  }

  return {
    prompt: (message, defaultValue = '') => open({ type: 'prompt', message, defaultValue }, null),
    confirm: (message, options) => open({
      ...options, type: 'confirm', message, variant: options?.variant || 'danger',
    }, false),
  };
}
