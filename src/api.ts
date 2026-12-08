import { invoke } from "@tauri-apps/api/core";
import type {
  Book,
  Bookmark,
  Candidate,
  EpubInfo,
  ImportReport,
  Position,
  ReadingSettings,
  Settings,
  Shelf,
} from "./types";

/** 把 Tauri 返回的错误统一成可读的中文消息。 */
export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return "未知错误";
  }
}

export const api = {
  getLibrary: () =>
    invoke<{
      books: Book[];
      shelves: Shelf[];
      activeShelfId: string;
      settings: Settings;
      warning: string | null;
    }>("get_library"),
  createShelf: (name: string, root: string, rootName: string) =>
    invoke<Shelf>("create_shelf", { name, root, rootName }),
  selectShelf: (id: string) => invoke<void>("select_shelf", { id }),
  renameShelf: (id: string, name: string) => invoke<Shelf>("rename_shelf", { id, name }),
  scanActiveShelf: () => invoke<Candidate[]>("scan_active_shelf"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  setImmersive: (enabled: boolean) => invoke<void>("set_immersive", { enabled }),
  battery: () => invoke<{ percent: number; charging: boolean }>("battery_info"),
  pickFolder: () => invoke<{ uri: string; name: string } | null>("pick_folder"),
  scanFolder: (uri: string, name: string) => invoke<Candidate[]>("scan_folder", { uri, name }),
  pickFiles: () => invoke<Candidate[]>("pick_files"),
  importBooks: (candidates: Candidate[]) => invoke<ImportReport>("import_books", { candidates }),
  deleteBook: (id: string) => invoke<void>("delete_book", { id }),
  renameBook: (id: string, title: string) => invoke<Book>("rename_book", { id, title }),
  savePosition: (id: string, position: Position) => invoke<void>("save_position", { id, position }),
  saveBookSettings: (id: string, settings: ReadingSettings | null) =>
    invoke<void>("save_book_settings", { id, settings }),
  setBookPages: (id: string, pages: number) => invoke<void>("set_book_pages", { id, pages }),
  addBookmark: (id: string, position: Position, label: string) =>
    invoke<Bookmark>("add_bookmark", { id, position, label }),
  removeBookmark: (id: string, bookmarkId: string) =>
    invoke<void>("remove_bookmark", { id, bookmarkId }),
  saveCover: (id: string, bytes: Uint8Array) =>
    invoke<string>("save_cover", { id, bytes: Array.from(bytes) }),
  readCover: (name: string) => invoke<ArrayBuffer>("read_cover", { name }),
  chooseBackground: (target: "shelf" | "reading") =>
    invoke<string | null>("choose_background", { target }),
  readBackground: (name: string) => invoke<ArrayBuffer>("read_background", { name }),
  readBookFile: (id: string) => invoke<ArrayBuffer>("read_book_file", { id }),
  epubInfo: (id: string) => invoke<EpubInfo>("epub_info", { id }),
  epubResource: (id: string, path: string) => invoke<ArrayBuffer>("epub_resource", { id, path }),
  imagePageCount: (id: string) => invoke<number>("image_page_count", { id }),
  imagePage: (id: string, index: number) => invoke<ArrayBuffer>("image_page", { id, index }),
  coverSource: (id: string) => invoke<ArrayBuffer>("cover_source", { id }),
};
