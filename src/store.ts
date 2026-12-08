import { api } from "./api";
import type { Book, ReadingSettings, Settings, Shelf } from "./types";

type Listener = () => void;

/** 内存中的书架副本；所有修改都先写入 Rust 端再更新这里。 */
class Store {
  books: Book[] = [];
  shelves: Shelf[] = [];
  activeShelfId = "";
  settings!: Settings;
  private listeners = new Set<Listener>();

  async load(): Promise<string | null> {
    const lib = await api.getLibrary();
    this.books = lib.books;
    this.shelves = lib.shelves;
    this.activeShelfId = lib.activeShelfId;
    this.settings = lib.settings;
    this.emit();
    return lib.warning;
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const l of this.listeners) l();
  }

  book(id: string): Book | undefined {
    return this.books.find((b) => b.id === id);
  }

  get activeShelf(): Shelf | undefined {
    return this.shelves.find((shelf) => shelf.id === this.activeShelfId);
  }

  activeBooks(): Book[] {
    return this.books.filter((book) => book.shelfId === this.activeShelfId);
  }

  async selectShelf(id: string) {
    await api.selectShelf(id);
    this.activeShelfId = id;
    this.emit();
  }

  async createShelf(name: string, root: string, rootName: string) {
    const shelf = await api.createShelf(name, root, rootName);
    this.shelves = [...this.shelves, shelf];
    this.activeShelfId = shelf.id;
    this.emit();
    return shelf;
  }

  async renameShelf(id: string, name: string) {
    const shelf = await api.renameShelf(id, name);
    this.shelves = this.shelves.map((item) => (item.id === id ? shelf : item));
    this.emit();
    return shelf;
  }

  patchBook(id: string, patch: Partial<Book>) {
    const b = this.book(id);
    if (b) Object.assign(b, patch);
    this.emit();
  }

  /** 本书生效的阅读设置（本书设置优先，其次全局默认）。 */
  readingFor(book: Book): ReadingSettings {
    if (book.settings) return structuredClone(book.settings);
    // 已取消全局默认裁剪：没有单独调整过的书一律不裁剪。
    const rs = structuredClone(this.settings.reading);
    rs.crop = { top: 0, bottom: 0, left: 0, right: 0 };
    return rs;
  }

  async saveSettings(next: Settings) {
    this.settings = await api.saveSettings(next);
    this.emit();
  }
}

export const store = new Store();
