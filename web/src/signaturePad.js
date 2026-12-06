// Freehand signature capture on a canvas, using pointer events so the same
// code handles mouse, finger and stylus.

const INK = '#0d0d4d';

export function createSignaturePad(canvas) {
  const ctx = canvas.getContext('2d');
  let strokes = []; // each stroke: [{x, y}] in CSS pixels
  let current = null;
  let onChange = () => {};

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw(ctx, strokes, lineWidth());
  }

  const lineWidth = () => Math.max(1.8, canvas.getBoundingClientRect().width / 220);

  function redraw(target, list, width) {
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.clearRect(0, 0, target.canvas.width, target.canvas.height);
    target.restore();
    target.lineCap = 'round';
    target.lineJoin = 'round';
    target.strokeStyle = INK;
    target.fillStyle = INK;
    target.lineWidth = width;
    for (const s of list) {
      if (s.length === 1) {
        target.beginPath();
        target.arc(s[0].x, s[0].y, width / 2, 0, Math.PI * 2);
        target.fill();
        continue;
      }
      target.beginPath();
      target.moveTo(s[0].x, s[0].y);
      // Quadratic curves through midpoints give a smooth line.
      for (let i = 1; i < s.length - 1; i++) {
        const mx = (s[i].x + s[i + 1].x) / 2;
        const my = (s[i].y + s[i + 1].y) / 2;
        target.quadraticCurveTo(s[i].x, s[i].y, mx, my);
      }
      const last = s[s.length - 1];
      target.lineTo(last.x, last.y);
      target.stroke();
    }
  }

  const point = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    current = [point(e)];
    strokes.push(current);
    redraw(ctx, strokes, lineWidth());
    onChange();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    e.preventDefault();
    const events = e.getCoalescedEvents?.() ?? [e];
    for (const ev of events.length ? events : [e]) {
      const p = point(ev);
      const last = current[current.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 1) current.push(p);
    }
    redraw(ctx, strokes, lineWidth());
  });
  const end = () => {
    current = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  return {
    set onChange(fn) {
      onChange = fn;
    },
    isEmpty: () => strokes.length === 0,
    clear() {
      strokes = [];
      current = null;
      redraw(ctx, strokes, lineWidth());
      onChange();
    },
    undo() {
      strokes.pop();
      redraw(ctx, strokes, lineWidth());
      onChange();
    },
    /** PNG data URL cropped to the ink, transparent background. */
    toDataUrl(maxWidth = 800) {
      if (!strokes.length) return null;
      const width = lineWidth();
      const xs = strokes.flat().map((p) => p.x);
      const ys = strokes.flat().map((p) => p.y);
      const pad = width * 2;
      const minX = Math.min(...xs) - pad;
      const minY = Math.min(...ys) - pad;
      const w = Math.max(...xs) - minX + pad;
      const h = Math.max(...ys) - minY + pad;
      const scale = Math.min(3, maxWidth / w);
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(w * scale));
      out.height = Math.max(1, Math.round(h * scale));
      const octx = out.getContext('2d');
      const moved = strokes.map((s) => s.map((p) => ({ x: (p.x - minX) * scale, y: (p.y - minY) * scale })));
      redraw(octx, moved, width * scale);
      return out.toDataURL('image/png');
    },
    destroy: () => observer.disconnect(),
  };
}
