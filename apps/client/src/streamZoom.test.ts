import assert from 'node:assert/strict';
import { it } from 'node:test';
import { boundStream, FIT_STREAM, zoomStream } from './streamZoom';

const viewport = { w: 800, h: 450 };
const frame = { viewport, video: { w: 1920, h: 1080 } };
const cursor = { x: 600, y: 125 };

it('приближение оставляет фрагмент под курсором, обратное колесо вписывает кадр', () => {
  const view = zoomStream(FIT_STREAM, frame, cursor, -100);
  assert.deepEqual(view, { zoom: 1.25, pan: { x: -50, y: 25 } });
  assert.deepEqual(zoomStream(view, frame, cursor, 100), FIT_STREAM);
});

it('после сдвига следующее приближение учитывает новую точку под мышью', () => {
  const view = { zoom: 2, pan: { x: -120, y: 60 } };
  assert.deepEqual(zoomStream(view, frame, cursor, -1), { zoom: 2.25, pan: { x: -160, y: 80 } });
});

it('пределы колеса не сдвигают изображение, в том числе при смене точки', () => {
  let view = FIT_STREAM;
  assert.deepEqual(zoomStream(view, frame, cursor, 1), view);
  for (let i = 0; i < 12; i++) view = zoomStream(view, frame, cursor, -1);
  assert.equal(view.zoom, 4);
  assert.deepEqual(zoomStream(view, frame, { x: 0, y: 0 }, -1), view);
  assert.deepEqual(zoomStream(view, frame, cursor, 0), view);
  assert.equal(zoomStream(view, frame, cursor, 1).zoom, 3.75);
});

it('у вертикального видео нельзя утащить изображение в боковые поля', () => {
  const portrait = { viewport, video: { w: 600, h: 900 } };
  assert.deepEqual(boundStream({ zoom: 2, pan: { x: -400, y: 300 } }, portrait).pan, { x: 0, y: 225 });
  assert.deepEqual(boundStream({ zoom: 3, pan: { x: 400, y: -500 } }, portrait).pan, { x: 50, y: -450 });
});

it('после смены пропорций окна сдвиг ограничен краями самого видео', () => {
  const view = boundStream({ zoom: 2, pan: { x: 700, y: -700 } }, frame);
  assert.deepEqual(view.pan, { x: 400, y: -225 });
  const square = { ...frame, viewport: { w: 800, h: 800 } };
  assert.deepEqual(boundStream(view, square).pan, { x: 400, y: -50 });
});

it('до первого кадра приближение не накапливается, при скрытии плитки масштаб сохраняется', () => {
  const zero = { w: 0, h: 0 };
  assert.deepEqual(zoomStream(FIT_STREAM, { viewport, video: zero }, cursor, -1), FIT_STREAM);
  const view = zoomStream(FIT_STREAM, frame, cursor, -1);
  assert.deepEqual(boundStream(view, { ...frame, viewport: zero }), view);
});
