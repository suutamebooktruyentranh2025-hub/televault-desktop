import { FloatingMenu } from './FloatingMenu';
import { createPortal } from 'react-dom';

export function ContextMenu({ x, y, anchor, align = 'right', items, onClose }) {
  return createPortal(
    <>
      <button
        type="button"
        className="gd-context-backdrop fixed inset-0 cursor-default"
        onClick={onClose}
        aria-label="close menu"
      />
      <FloatingMenu anchor={anchor} x={x} y={y} align={align} gap={4} minWidth={220} className="gd-menu gd-context-menu py-1">
        {items.map((item, index) => {
          if (item.separator) {
            return <div key={`sep-${index}`} className="my-1 border-t border-[var(--gd-border)]" role="separator" />;
          }

          return (
            <button
              key={item.label}
              type="button"
              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-[var(--gd-hover)] ${
                item.danger ? 'text-[var(--gd-danger)]' : 'text-[var(--gd-text)]'
              }`}
              onClick={() => {
                onClose();
                item.action();
              }}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center ${
                  item.danger ? '' : 'text-[var(--gd-text-secondary)]'
                }`}
              >
                {item.icon}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </FloatingMenu>
    </>,
    document.body,
  );
}
