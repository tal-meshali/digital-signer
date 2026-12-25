// Field editor: draw, move and resize rectangles on top of the PDF pages.
// Positions are fractions (0..1) of the displayed page, top-left origin.

import { h, setChildren } from './dom.js';
import { FIELD_TYPE_NAMES, fieldTypes } from './fieldTypes.js';
import { renderPdf } from './pdfview.js';

const MIN_PT = 8; // smallest field edge, in PDF points
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const newId = () => `f${Math.random().toString(36).slice(2, 10)}`;

export async function openEditor(root, { pdf, fields: initial, save, onStatus, t }) {
  const typeName = (type) => t.types[type] || fieldTypes[type].name;
  let fields = initial.map((f) => ({ ...f }));
  let selectedId = null;
  let tool = null; // field type being placed, or null for "select"
  let dirty = false;
  let saving = false;
  let saveTimer = null;
  let destroyed = false;

  const toolbar = h('div.toolbar', { role: 'toolbar', 'aria-label': t.toolsLabel });
  const pagesEl = h('div.doc');
  const panel = h('aside.panel', { 'aria-label': t.panelLabel });
  root.replaceChildren(toolbar, h('div.editor-scroll', pagesEl), panel);

  const view = await renderPdf(pagesEl, pdf);
  if (destroyed) {
    view.destroy();
    return { destroy() {} };
  }
  const boxes = new Map();

  // ------------------------------------------------------------- saving

  function changed() {
    dirty = true;
    onStatus(t.unsaved);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 800);
  }

  async function flush() {
    clearTimeout(saveTimer);
    if (!dirty || saving) return;
    saving = true;
    dirty = false;
    onStatus(t.saving);
    try {
      await save(fields);
      if (!dirty) onStatus(t.allSaved);
    } catch (err) {
      dirty = true;
      onStatus(t.notSaved(err.message));
      if (!destroyed) saveTimer = setTimeout(flush, 5000);
    }
    saving = false;
    if (dirty && !destroyed) changed();
  }

  const beforeUnload = (e) => {
    if (dirty || saving) e.preventDefault();
  };
  window.addEventListener('beforeunload', beforeUnload);

  // ------------------------------------------------------------ toolbar

  function renderToolbar() {
    const button = (type, label, icon) => {
      const b = h(`button.tool${tool === type ? '.is-active' : ''}`, {
        type: 'button',
        'aria-pressed': String(tool === type),
        onclick: () => setTool(tool === type ? null : type),
      });
      b.insertAdjacentHTML('afterbegin', icon);
      b.append(h('span', label));
      return b;
    };
    const pointer =
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m5 3 14 8-6 2-2 6z"/></svg>';
    setChildren(
      toolbar,
      button(null, t.select, pointer),
      h('span.toolbar-sep'),
      FIELD_TYPE_NAMES.map((type) => button(type, typeName(type), fieldTypes[type].icon)),
      h('span.toolbar-hint', tool ? t.hintDraw : t.hintPick),
    );
  }

  function setTool(next) {
    tool = next;
    pagesEl.classList.toggle('is-placing', Boolean(tool));
    renderToolbar();
  }

  // ------------------------------------------------------------- fields

  const selected = () => fields.find((f) => f.id === selectedId) || null;
  const isRequired = (field) => field.required && !fieldTypes[field.type].validWhenEmpty;

  const trash =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';

  // Delete button attached to the selected field. Shown on phones and touch
  // screens (see .efield-actions in styles.css), where the side panel is far
  // below the page and there is no Delete key.
  function actionBar(field) {
    const side = field.y < 0.08 ? 'below' : 'above';
    const align = field.x + field.w / 2 > 0.5 ? 'right' : 'left';
    const del = h('button.efield-action', { type: 'button', onclick: () => removeField(field.id) });
    del.insertAdjacentHTML('afterbegin', trash);
    del.append(h('span', t.deleteField));
    return h(`div.efield-actions.is-${side}.is-${align}`, del);
  }

  function paintBox(field) {
    let box = boxes.get(field.id);
    if (!box) {
      box = h('div.efield', { tabIndex: 0, role: 'button', dataset: { id: field.id } });
      boxes.set(field.id, box);
    }
    const layer = view.pages[field.page].layer;
    if (box.parentElement !== layer) layer.append(box);
    Object.assign(box.style, {
      left: `${field.x * 100}%`,
      top: `${field.y * 100}%`,
      width: `${field.w * 100}%`,
      height: `${field.h * 100}%`,
    });
    box.className = `efield efield-${field.type}${field.id === selectedId ? ' is-selected' : ''}${isRequired(field) ? '' : ' is-optional'}`;
    box.setAttribute('aria-label', t.fieldAria(typeName(field.type), field.label));
    box.replaceChildren();
    box.insertAdjacentHTML('afterbegin', fieldTypes[field.type].icon);
    if (field.type !== 'checkbox') box.append(h('span.efield-label', { dir: 'auto' }, field.label));
    if (field.id === selectedId) {
      for (const corner of ['nw', 'ne', 'sw', 'se']) box.append(h(`span.handle.handle-${corner}`, { dataset: { corner } }));
      box.append(actionBar(field));
    }
  }

  function select(id, { focus = false } = {}) {
    const previous = selected();
    selectedId = id;
    if (previous) paintBox(previous);
    const current = selected();
    if (current) {
      paintBox(current);
      if (focus) boxes.get(id).focus({ preventScroll: true });
    }
    renderPanel();
  }

  function addField(type, page, rect) {
    const count = fields.filter((f) => f.type === type).length;
    const name = typeName(type);
    const field = { id: newId(), type, page, ...rect, label: count ? `${name} ${count + 1}` : name, required: true };
    fields.push(field);
    paintBox(field);
    select(field.id, { focus: true });
    changed();
    return field;
  }

  function removeField(id) {
    fields = fields.filter((f) => f.id !== id);
    boxes.get(id)?.remove();
    boxes.delete(id);
    if (selectedId === id) select(null);
    else renderPanel();
    changed();
  }

  function duplicate(field) {
    const copy = { ...field, id: newId(), y: clamp(field.y + field.h + 0.01, 0, 1 - field.h) };
    fields.push(copy);
    paintBox(copy);
    select(copy.id, { focus: true });
    changed();
  }

  // ------------------------------------------------------ pointer input

  function minSize(page) {
    return { w: MIN_PT / page.widthPt, h: MIN_PT / page.heightPt };
  }

  view.pages.forEach((page, pageIndex) => {
    const layer = page.layer;
    layer.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      // Leave taps on the field's own buttons alone: starting a drag here
      // would repaint the field and swallow the click.
      if (e.target.closest('.efield-actions')) return;
      const rect = layer.getBoundingClientRect();
      const pos = (ev) => ({
        x: clamp((ev.clientX - rect.left) / rect.width, 0, 1),
        y: clamp((ev.clientY - rect.top) / rect.height, 0, 1),
      });
      const start = pos(e);
      const boxEl = e.target.closest('.efield');
      const min = minSize(page);
      let action;

      if (boxEl) {
        const field = fields.find((f) => f.id === boxEl.dataset.id);
        select(field.id, { focus: true });
        const origin = { ...field };
        const corner = e.target.dataset?.corner;
        action = {
          move(p) {
            const dx = p.x - start.x;
            const dy = p.y - start.y;
            if (!corner) {
              field.x = clamp(origin.x + dx, 0, 1 - origin.w);
              field.y = clamp(origin.y + dy, 0, 1 - origin.h);
            } else {
              let left = origin.x;
              let top = origin.y;
              let right = origin.x + origin.w;
              let bottom = origin.y + origin.h;
              if (corner.includes('w')) left = clamp(origin.x + dx, 0, right - min.w);
              if (corner.includes('e')) right = clamp(right + dx, left + min.w, 1);
              if (corner.includes('n')) top = clamp(origin.y + dy, 0, bottom - min.h);
              if (corner.includes('s')) bottom = clamp(bottom + dy, top + min.h, 1);
              Object.assign(field, { x: left, y: top, w: right - left, h: bottom - top });
            }
            paintBox(field);
          },
          end(moved) {
            if (moved) changed();
          },
        };
      } else if (tool) {
        const ghost = h('div.efield.is-ghost');
        layer.append(ghost);
        let rectNow = null;
        action = {
          move(p) {
            rectNow = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
            Object.assign(ghost.style, {
              left: `${rectNow.x * 100}%`,
              top: `${rectNow.y * 100}%`,
              width: `${rectNow.w * 100}%`,
              height: `${rectNow.h * 100}%`,
            });
          },
          end(moved) {
            ghost.remove();
            if (moved && rectNow && rectNow.w >= min.w && rectNow.h >= min.h) {
              addField(tool, pageIndex, rectNow);
              return;
            }
            // A plain click drops a field of the default size, centred.
            const size = fieldTypes[tool].sizePt;
            const w = Math.min(1, size.w / page.widthPt);
            const hgt = Math.min(1, size.h / page.heightPt);
            addField(tool, pageIndex, { x: clamp(start.x - w / 2, 0, 1 - w), y: clamp(start.y - hgt / 2, 0, 1 - hgt), w, h: hgt });
          },
        };
      } else {
        select(null);
        return;
      }

      e.preventDefault();
      layer.setPointerCapture(e.pointerId);
      let moved = false;
      const onMove = (ev) => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        moved = true;
        action.move(pos(ev));
      };
      const onEnd = () => {
        layer.removeEventListener('pointermove', onMove);
        layer.removeEventListener('pointerup', onEnd);
        layer.removeEventListener('pointercancel', onEnd);
        action.end(moved);
      };
      layer.addEventListener('pointermove', onMove);
      layer.addEventListener('pointerup', onEnd);
      layer.addEventListener('pointercancel', onEnd);
    });
  });

  // ----------------------------------------------------------- keyboard

  const onKey = (e) => {
    if (e.target.closest('dialog')) return;
    if (e.key === 'Escape' && tool) return setTool(null);
    if (e.target.closest('input, textarea, select')) return;
    const field = selected();
    if (!field) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return removeField(field.id);
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      return duplicate(field);
    }
    const step = e.shiftKey ? 0.01 : 0.002;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!delta) return;
    e.preventDefault();
    field.x = clamp(field.x + delta[0], 0, 1 - field.w);
    field.y = clamp(field.y + delta[1], 0, 1 - field.h);
    paintBox(field);
    changed();
  };
  document.addEventListener('keydown', onKey);

  // -------------------------------------------------------------- panel

  function renderPanel() {
    const field = selected();
    const list = h(
      'ul.field-list',
      [...fields]
        .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
        .map((f) => {
          const item = h(`button.field-item${f.id === selectedId ? '.is-active' : ''}`, {
            type: 'button',
            onclick: () => {
              select(f.id);
              boxes.get(f.id).scrollIntoView({ block: 'center', behavior: 'smooth' });
            },
          });
          item.insertAdjacentHTML('afterbegin', fieldTypes[f.type].icon);
          item.append(h('span', { dir: 'auto' }, f.label || typeName(f.type)), h('span.field-page', t.pageShort(f.page + 1)));
          return h('li', item);
        }),
    );

    if (!field) {
      setChildren(
        panel,
        h('h2', t.fieldsHeading(fields.length)),
        fields.length ? list : h('p.muted', t.noFields),
      );
      return;
    }

    const label = h('input.input', {
      type: 'text',
      id: 'field-label',
      value: field.label,
      maxLength: 120,
      dir: 'auto',
      oninput: () => {
        field.label = label.value;
        paintBox(field);
        changed();
      },
      onchange: renderPanel,
    });
    const type = h(
      'select.input',
      {
        id: 'field-type',
        onchange: () => {
          field.type = type.value;
          paintBox(field);
          renderPanel();
          changed();
        },
      },
      FIELD_TYPE_NAMES.map((name) => h('option', { value: name, selected: name === field.type }, typeName(name))),
    );
    const required = h('input', {
      type: 'checkbox',
      checked: field.required,
      onchange: () => {
        field.required = required.checked;
        paintBox(field);
        changed();
      },
    });
    setChildren(
      panel,
      h('h2', t.selectedField),
      h('label.label', { htmlFor: 'field-label' }, t.fieldLabel),
      label,
      h('label.label', { htmlFor: 'field-type' }, t.fieldType),
      type,
      // "Required" means nothing for a type whose empty state is an answer.
      fieldTypes[field.type].validWhenEmpty ? null : h('label.check', required, ` ${t.required}`),
      h(
        'div.inline',
        h('button.btn.small', { type: 'button', onclick: () => duplicate(field) }, t.duplicate),
        h('button.btn.small.danger-outline', { type: 'button', onclick: () => removeField(field.id) }, t.deleteField),
      ),
      h('h2', t.allFieldsHeading(fields.length)),
      list,
    );
  }

  fields = fields.filter((f) => fieldTypes[f.type] && view.pages[f.page]);
  fields.forEach(paintBox);
  renderToolbar();
  renderPanel();
  onStatus(fields.length ? t.allSaved : '');

  return {
    destroy() {
      destroyed = true;
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('keydown', onKey);
      if (dirty) flush();
      clearTimeout(saveTimer);
      view.destroy();
    },
  };
}
