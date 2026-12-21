import type { KeyboardEvent } from "react";

/** Use native button focus for readable names, Enter/Space and scrolling.
 * Choose only from visible results, never from adjacent save/filter controls. */
export function resultNavigation(
  event: KeyboardEvent<HTMLElement>,
  inputSelector: string,
  resultSelector: string,
) {
  if (event.defaultPrevented || event.nativeEvent.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
  const root = event.currentTarget;
  const target = event.target;
  const input = root.querySelector<HTMLInputElement>(inputSelector);
  if (!input || !(target instanceof HTMLElement)) return;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>(resultSelector))
    .filter(button => !button.disabled && button.getClientRects().length);
  if (!buttons.length) return;
  if (event.key === "Enter") {
    if (target !== input) return;
    event.preventDefault();
    buttons[0].click();
    return;
  }
  const index = buttons.findIndex(button => target === button);
  if (target !== input && index === -1) return;
  event.preventDefault();
  const next = event.key === "ArrowDown" ? index + 1 : index === -1 ? buttons.length - 1 : index - 1;
  const element = buttons[next] ?? input;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}
