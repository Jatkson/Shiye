export type BookKind = "pdf" | "epub" | "comic" | "images";

export interface Background {
  kind: "preset" | "color" | "image";
  value: string;
}

export interface Crop {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type DisplayMode = "auto" | "single" | "double";
export type FlipStyle = "curl" | "slide" | "none";
export type Direction = "ltr" | "rtl";

export interface ReadingSettings {
  display: DisplayMode;
  crop: Crop;
  background: Background;
  direction: Direction;
  coverAlone: boolean;
  flip: FlipStyle;
  fontSize: number;
  lineHeight: number;
  showPageNumber: boolean;
  centerPages: boolean;
}

export interface Position {
  page: number;
  chapter: number;
  fraction: number;
  percent: number;
}

export interface Bookmark {
  id: string;
  position: Position;
  label: string;
  createdAt: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  kind: BookKind;
  path: string;
  source: string;
  shelfId: string;
  fingerprint: string;
  parts: string[];
  owned: boolean;
  size: number;
  pages: number;
  cover: string | null;
  position: Position;
  settings: ReadingSettings | null;
  bookmarks: Bookmark[];
  addedAt: number;
  lastReadAt: number;
}

export interface Shelf {
  id: string;
  name: string;
  root: string;
  rootName: string;
  addedAt: number;
}

export type SortMode = "recent" | "title" | "added" | "progress";

export interface Settings {
  shelfBackground: Background;
  reading: ReadingSettings;
  sort: SortMode;
}

export interface SourceFile {
  uri: string;
  name: string;
  dir: string;
  size: number;
}

export interface Candidate {
  key: string;
  title: string;
  kind: BookKind;
  files: SourceFile[];
  size: number;
  dir: string;
  imported: boolean;
  folderPath: string | null;
}

export interface ImportReport {
  added: Book[];
  failed: { title: string; reason: string }[];
  skipped: number;
}

export interface TocItem {
  label: string;
  path: string;
  level: number;
}

export interface EpubInfo {
  title: string;
  author: string;
  spine: string[];
  toc: TocItem[];
  cover: string | null;
}

export const KIND_LABEL: Record<BookKind, string> = {
  pdf: "PDF",
  epub: "EPUB",
  comic: "漫画",
  images: "图片书",
};
