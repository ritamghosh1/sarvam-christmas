/**
 * Pure web motion class helpers (zero React Native dependency so `web/`
 * stays cleanly decoupled from `mobile/node_modules`).
 */
export function getWebMotionClass(options?: {
  hoverLift?: boolean;
  fadeIn?: boolean;
  breathe?: boolean;
  button?: boolean;
}): string {
  const classes: string[] = [];
  if (options?.hoverLift) classes.push('web-card-hover');
  if (options?.fadeIn) classes.push('web-fade-in');
  if (options?.breathe) classes.push('web-breathe');
  if (options?.button) classes.push('web-btn');
  return classes.join(' ');
}
