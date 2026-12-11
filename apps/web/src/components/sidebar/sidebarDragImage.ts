export function setSidebarDragImage(transfer: DataTransfer, row: HTMLElement, label: string) {
  const preview = row.ownerDocument.createElement("div");
  const bounds = row.getBoundingClientRect();
  preview.className = "core-sidebar-drag-label";
  preview.setAttribute("aria-hidden", "true");
  preview.textContent = label;
  preview.style.top = `${bounds.top}px`;
  preview.style.left = `${bounds.left}px`;
  row.ownerDocument.body.append(preview);
  transfer.setDragImage(preview, 12, Math.round(preview.offsetHeight / 2));
  requestAnimationFrame(() => preview.remove());
}
