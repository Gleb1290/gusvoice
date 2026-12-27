export function mountTable(
  root: ShadowRoot,
  initialWindow: Window,
): {
  moveTo(host: Window): void;
  dispose(): void;
};
