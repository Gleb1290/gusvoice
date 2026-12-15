import type { Frame } from './presentation';
export type Draw = (frame: Frame, time: number, clock: number, calm: boolean) => void;
export function createWheel(canvas: HTMLCanvasElement, cast: Record<string, string>): Promise<Draw>;
