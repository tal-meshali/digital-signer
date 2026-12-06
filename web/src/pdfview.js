import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Render a PDF into `container`, one block per page:
 *
 *   <div class="page" data-page="0">
 *     <canvas>
 *     <div class="page-layer">   <- callers put field boxes here
 *
 * Pages are drawn when they scroll near the viewport. Returns
 * { pages: [{ el, layer, widthPt, heightPt }], destroy }.
 */
export async function renderPdf(container, data) {
  const loading = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await loading.promise;
  container.replaceChildren();
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = String(i - 1);
    el.style.aspectRatio = `${base.width} / ${base.height}`;
    el.style.setProperty('--page-width-pt', base.width);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const layer = document.createElement('div');
    layer.className = 'page-layer';
    el.append(canvas, layer);
    container.append(el);
    pages.push({ el, layer, canvas, page, widthPt: base.width, heightPt: base.height, renderedWidth: 0, task: null });
  }

  async function draw(p) {
    const cssWidth = p.el.clientWidth;
    if (!cssWidth) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const target = Math.round(cssWidth * dpr);
    if (Math.abs(target - p.renderedWidth) < 2) return;
    p.renderedWidth = target;
    p.task?.cancel();
    const viewport = p.page.getViewport({ scale: target / p.widthPt });
    // Draw off-screen, then swap, so a resize never shows a blank page.
    const buffer = document.createElement('canvas');
    buffer.width = Math.round(viewport.width);
    buffer.height = Math.round(viewport.height);
    const task = p.page.render({ canvas: buffer, canvasContext: buffer.getContext('2d'), viewport });
    p.task = task;
    try {
      await task.promise;
    } catch {
      return; // cancelled by a newer draw
    }
    p.canvas.width = buffer.width;
    p.canvas.height = buffer.height;
    p.canvas.getContext('2d').drawImage(buffer, 0, 0);
    p.el.classList.add('is-rendered');
  }

  const visible = new Set();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const p = pages[Number(e.target.dataset.page)];
        if (e.isIntersecting) {
          visible.add(p);
          draw(p);
        } else {
          visible.delete(p);
        }
      }
    },
    { rootMargin: '600px 0px' },
  );
  pages.forEach((p) => io.observe(p.el));

  let timer;
  const ro = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => visible.forEach(draw), 150);
  });
  ro.observe(container);

  return {
    pages,
    destroy() {
      io.disconnect();
      ro.disconnect();
      clearTimeout(timer);
      pages.forEach((p) => p.task?.cancel());
      loading.destroy();
    },
  };
}
