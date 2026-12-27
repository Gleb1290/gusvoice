import { wheelZoomStep, zoomAt } from './lightboxGestures';
import { clampPan, type ZoomPoint } from './lightboxZoom';

type Size = { w: number; h: number };
export type StreamFrame = { viewport: Size; video: Size };
export type StreamView = { zoom: number; pan: ZoomPoint };
export const FIT_STREAM: StreamView = { zoom: 1, pan: { x: 0, y: 0 } };
const MAX_ZOOM = 4;

/** У object-fit: contain чёрные поля не входят в размеры кадра. */
export function boundStream(view: StreamView, { viewport, video }: StreamFrame): StreamView {
  if (view.zoom === 1 || !video.w || !video.h) return FIT_STREAM;
  if (!viewport.w || !viewport.h) return view;
  const fit = Math.min(viewport.w / video.w, viewport.h / video.h);
  const size = { w: video.w * fit, h: video.h * fit };
  return { zoom: view.zoom, pan: clampPan(view.pan, view.zoom, size, viewport) };
}

/** Курсор и сдвиг — в локальных CSS-пикселях плитки, независимо от масштаба интерфейса. */
export function zoomStream(view: StreamView, frame: StreamFrame, point: ZoomPoint, deltaY: number): StreamView {
  const zoom = wheelZoomStep(view.zoom, deltaY, 1, MAX_ZOOM);
  if (zoom === view.zoom || !frame.viewport.w || !frame.viewport.h) return view;
  const center = { x: frame.viewport.w / 2, y: frame.viewport.h / 2 };
  return boundStream(zoomAt({ zoom0: view.zoom, pan0: view.pan, center, point, zoom, min: 1, max: MAX_ZOOM }), frame);
}
