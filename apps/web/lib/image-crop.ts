/**
 * Framing a picture for an avatar or a banner: where it sits under the
 * frame, and the file that comes out. The editor's preview and the export
 * use the same numbers, so what is inside the frame is what gets saved.
 *
 * Lengths are in frame widths: the frame is 1 wide and 1 / aspect high.
 */
export interface CropView {
  /** 1 covers the frame exactly. */
  zoom: number;
  /** Quarter turns, clockwise. */
  turns: number;
  /** The picture's centre from the frame's centre. */
  x: number;
  y: number;
}

export interface CropSource {
  width: number;
  height: number;
}

export const CENTERED: CropView = { zoom: 1, turns: 0, x: 0, y: 0 };
export const MAX_ZOOM = 4;

/** The picture's drawn size, before turning. */
export function drawnSize(source: CropSource, aspect: number, view: CropView): { width: number; height: number } {
  const sideways = Math.abs(view.turns % 2) === 1;
  const across = sideways ? source.height : source.width;
  const down = sideways ? source.width : source.height;
  const scale = Math.max(1 / across, 1 / aspect / down) * view.zoom;
  return { width: source.width * scale, height: source.height * scale };
}

/** The same view, moved back as far as it must be for the picture to fill the frame. */
export function clampView(source: CropSource, aspect: number, view: CropView): CropView {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom));
  const size = drawnSize(source, aspect, { ...view, zoom });
  const sideways = Math.abs(view.turns % 2) === 1;
  const spareX = Math.max(0, ((sideways ? size.height : size.width) - 1) / 2);
  const spareY = Math.max(0, ((sideways ? size.width : size.height) - 1 / aspect) / 2);
  return {
    zoom,
    turns: view.turns,
    x: Math.min(spareX, Math.max(-spareX, view.x)),
    y: Math.min(spareY, Math.max(-spareY, view.y)),
  };
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('unreadable image'));
    image.src = url;
  });
}

/** What is inside the frame, `width` pixels wide, as a WebP data URL (PNG where the browser cannot write WebP). */
export function renderCrop(image: HTMLImageElement, aspect: number, view: CropView, width: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round(width / aspect);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no canvas');
  const size = drawnSize({ width: image.naturalWidth, height: image.naturalHeight }, aspect, view);
  context.imageSmoothingQuality = 'high';
  context.translate(canvas.width / 2 + view.x * width, canvas.height / 2 + view.y * width);
  context.rotate((view.turns * Math.PI) / 2);
  context.drawImage(image, (-size.width * width) / 2, (-size.height * width) / 2, size.width * width, size.height * width);
  return canvas.toDataURL('image/webp', 0.92);
}
