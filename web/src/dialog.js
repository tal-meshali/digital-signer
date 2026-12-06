import { h } from './dom.js';

let seq = 0;

/**
 * Show a modal dialog built on the native <dialog> element.
 *   title         heading text
 *   content       node(s) placed between heading and buttons
 *   primary       label of the confirming button
 *   cancel        label of the dismissing button (omit for none)
 *   extra         additional buttons, placed before cancel
 *   danger        style the primary button as destructive
 * Resolves to true when confirmed, false when dismissed.
 */
export function openDialog({ title, content, primary, cancel, extra = [], danger = false, className = '', onOpen }) {
  return new Promise((resolve) => {
    const titleId = `dialog-title-${++seq}`;
    const primaryButton = h(`button.btn.${danger ? 'danger' : 'primary'}`, { value: 'ok' }, primary);
    const dialog = h(
      `dialog.dialog${className ? `.${className}` : ''}`,
      { 'aria-labelledby': titleId },
      h(
        'form',
        { method: 'dialog' },
        h('h1', { id: titleId }, title),
        h('div.dialog-body', content),
        h(
          'div.dialog-actions',
          extra,
          cancel ? h('button.btn', { value: 'cancel', formNoValidate: true }, cancel) : null,
          primaryButton,
        ),
      ),
    );
    dialog.addEventListener('close', () => {
      const ok = dialog.returnValue === 'ok';
      dialog.remove();
      resolve(ok);
    });
    document.body.append(dialog);
    dialog.showModal();
    onOpen?.({ dialog, primaryButton, close: (value) => dialog.close(value) });
  });
}

export function confirmDialog({ title, message, primary, cancel = 'Cancel', danger = false }) {
  return openDialog({ title, content: h('p', message), primary, cancel, danger });
}
