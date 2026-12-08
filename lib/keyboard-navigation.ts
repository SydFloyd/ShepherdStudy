/** Shared by global reading shortcuts; typing and IME composition keep their keys. */
export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
  ));
}
