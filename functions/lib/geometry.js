// Field rectangles are stored as fractions (0..1) of the page *as displayed*
// (after the page's /Rotate is applied), with the origin at the top-left.
// These helpers convert that to PDF user space for any rotation and crop box.

export function normalizeRotation(angle) {
  const a = ((Math.round((angle || 0) / 90) * 90) % 360 + 360) % 360;
  return a;
}

/** Size of the page as displayed, in points. */
export function viewSize(box, rotation) {
  const rot = normalizeRotation(rotation);
  return rot === 90 || rot === 270
    ? { width: box.height, height: box.width }
    : { width: box.width, height: box.height };
}

/** Map a point in view space (points, top-left origin) to PDF user space. */
export function viewToPdf(box, rotation, u, v) {
  const rot = normalizeRotation(rotation);
  const { x, y, width: w, height: h } = box;
  switch (rot) {
    case 90:
      return { x: x + v, y: y + u };
    case 180:
      return { x: x + w - u, y: y + v };
    case 270:
      return { x: x + w - v, y: y + h - u };
    default:
      return { x: x + u, y: y + h - v };
  }
}

/**
 * Describe where a field lives on a page.
 * Returns the rectangle in view points plus a `place(u, v)` function that
 * converts a view-space point (relative to the page, top-left origin) into
 * PDF coordinates, and the rotation to apply to anything drawn so it appears
 * upright to the reader.
 */
export function fieldFrame(page, field) {
  const box = page.getCropBox();
  const rotation = normalizeRotation(page.getRotation().angle);
  const view = viewSize(box, rotation);
  const clamp = (n) => Math.min(1, Math.max(0, Number(n) || 0));
  const fx = clamp(field.x);
  const fy = clamp(field.y);
  const fw = Math.min(clamp(field.w), 1 - fx);
  const fh = Math.min(clamp(field.h), 1 - fy);
  return {
    rotation,
    left: fx * view.width,
    top: fy * view.height,
    width: fw * view.width,
    height: fh * view.height,
    place: (u, v) => viewToPdf(box, rotation, u, v),
  };
}
