import type { CoreTaskNodeDetail } from "@t3tools/contracts";
/** One cache belongs to one mounted project root. */
export class TaskDetailCache {
  private readonly entries = new Map<string, CoreTaskNodeDetail>();
  get(key: string) {
    const item = this.entries.get(key);
    if (item) {
      this.entries.delete(key);
      this.entries.set(key, item);
    }
    return item;
  }
  set(key: string, detail: CoreTaskNodeDetail) {
    this.entries.delete(key);
    this.entries.set(key, detail);
    if (this.entries.size > 20) this.entries.delete(this.entries.keys().next().value!);
  }
}
