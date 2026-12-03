/**
 * Sends the browser to another site (back to a tool that asked to connect). In its own
 * module so tests can replace it: jsdom cannot navigate.
 */
export function leaveTo(url: string): void {
  window.location.assign(url);
}
