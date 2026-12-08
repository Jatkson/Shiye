# Multi-Shelf and Direct Reading Implementation Plan

> **For agentic workers:** Execute inline. Delegation is disabled for this task.

**Goal:** Add independent folder-backed shelves, direct source reading, per-shelf content deduplication, and reader HUD/bookmark enhancements.

**Architecture:** Extend `Library` with shelf metadata and shelf IDs on books. Keep one flat persisted book list for existing command lookup, filter it by active shelf in the frontend. Add a source abstraction in Rust for local paths and Android SAF URIs, using per-book temporary cache files only when ZIP/PDF parsers require paths.

**Tech Stack:** TypeScript, Rust, Tauri 2, Android SAF Kotlin plugin, SHA-256 content fingerprints.

## Global Constraints

- A fresh installation starts with no shelves and no copied books.
- Each shelf owns one source folder.
- Equal content in different shelves remains independent.
- Equal content in the same shelf is skipped.
- PDF, EPUB and CBZ are cached only while active.
- Image books are read page-by-page.
- Page numbers are per visible page, not combined ranges.

---

### Task 1: Shelf data and source access

**Files:**
- Modify: `src-tauri/src/library.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/plugins/folder-access/src/lib.rs`
- Modify: `src-tauri/plugins/folder-access/android/src/main/java/FolderAccessPlugin.kt`
- Modify: `src/api.ts`, `src/types.ts`, `src/store.ts`

**Interfaces:**
- Produces: `Shelf { id, name, root, rootName, addedAt }`.
- Produces: commands `create_shelf`, `select_shelf`, `rename_shelf`, `scan_active_shelf`.
- Produces: Android plugin `sha256(uri)`, `cacheFile(uri, dest)`.

- [ ] Add shelf metadata and `shelfId`, `fingerprint`, `parts` fields with serde defaults.
- [ ] Add active-shelf selection and validation.
- [ ] Add Android streaming SHA-256 and cache-file commands.
- [ ] Route PDF/EPUB/CBZ reads through active-book temporary cache.
- [ ] Route Android image pages through page URI materialization.
- [ ] Compute per-shelf content fingerprints and skip duplicates at import.

### Task 2: Shelf picker and importer

**Files:**
- Modify: `src/views/shelf.ts`
- Modify: `src/views/importer.ts`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: shelf commands and store shelf state.

- [ ] Add current-shelf button beside Import.
- [ ] Add shelf picker with cover collages and Add Shelf card.
- [ ] Create shelf by name then folder selection.
- [ ] Scan only the active shelf folder on import.
- [ ] Filter shelf rendering and cover generation by active shelf.

### Task 3: Reader enhancements

**Files:**
- Modify: `src/types.ts`, `src/library.rs`
- Modify: `src/views/reader.ts`, `src/views/settings.ts`, `src/styles.css`

**Interfaces:**
- Adds reading setting `showPageNumber`.

- [ ] Add per-page bottom-center labels for single and double layouts.
- [ ] Add page-number setting toggle.
- [ ] Add battery icon and bottom-left progress.
- [ ] Add downward-swipe bookmark creation on the touched page.
- [ ] Add upward-swipe deletion on the touched page.
- [ ] Run frontend tests/build, Rust tests, Android build, and signature verification.
