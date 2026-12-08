# 1.2 Features Backport Implementation Plan

> **For agentic workers:** Execute inline because this project is not a Git worktree and delegation is not enabled.

**Goal:** Backport Android immersive reading and removal of default cropping from 1.2.0 into 1.1.0.

**Architecture:** Keep the existing vanilla TypeScript and Tauri plugin structure. Extend the existing Android folder-access plugin with window and battery commands, expose them through Rust commands, then consume them from the reader. Remove only global crop controls and global crop application; preserve per-book settings.

**Tech Stack:** TypeScript, Vite, Tauri 2, Rust, Kotlin/AndroidX.

## Global Constraints

- Preserve the 1.1.0 product name “拾页”.
- Preserve the existing library JSON schema and book data.
- Android minimum SDK remains 24.
- Android compile SDK remains 36.
- Per-book crop controls remain available.

---

### Task 1: Android immersive and battery bridge

**Files:**
- Modify: `src-tauri/plugins/folder-access/android/src/main/java/FolderAccessPlugin.kt`
- Modify: `src-tauri/plugins/folder-access/src/lib.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src/api.ts`

**Interfaces:**
- Produces: `set_immersive(enabled: boolean) -> Result<(), String>`.
- Produces: `battery_info() -> { percent: number; charging: boolean }`.
- Produces: frontend `api.setImmersive(enabled)` and `api.battery()`.

- [ ] Add Android `setImmersive` and `battery` plugin commands with imports for `BatteryManager`, `IntentFilter`, `Build`, `WindowManager`, and AndroidX window inset APIs.
- [ ] Add Rust plugin methods `set_immersive(&self, enabled: bool)` and `battery(&self) -> Result<(i32, bool), String>`.
- [ ] Add and register Tauri commands `set_immersive` and `battery_info`.
- [ ] Add typed frontend API wrappers.

### Task 2: Reader HUD and lifecycle

**Files:**
- Modify: `src/views/reader.ts`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: `api.setImmersive(enabled)` and `api.battery()`.
- Produces: reader HUD with `.reader-hud`, `.hud-time`, and `.hud-batt`.

- [ ] Enter immersive mode when the reader view is created.
- [ ] Update clock every 30 seconds and battery on each tick.
- [ ] Hide the HUD whenever reader bars are visible.
- [ ] Clear the timer, restore system bars, and preserve existing source cleanup on reader disposal.

### Task 3: Remove global default crop

**Files:**
- Modify: `src/views/settings.ts`
- Modify: `src/store.ts`
- Test: `tests/layout.test.ts`

**Interfaces:**
- `store.readingFor(book)` returns `book.settings` unchanged when present.
- `store.readingFor(book)` returns global reading settings with `crop = { top: 0, bottom: 0, left: 0, right: 0 }` when the book has no settings.

- [ ] Remove `CropBox` import, `cropRow`, and the settings-page crop section.
- [ ] Apply zero crop only when falling back from global settings.
- [ ] Keep per-book crop and auto-detect controls intact.
- [ ] Run layout tests and TypeScript type checking.

### Task 4: Build verification and APK

**Files:**
- Read: `src-tauri/icons/android/**`
- Generated: `src-tauri/gen/android/**`
- Output: Android APK

**Interfaces:**
- Consumes: verified source and Android toolchain.
- Produces: installable APK using the book launcher icon.

- [ ] Install frontend dependencies.
- [ ] Run frontend tests and build.
- [ ] Run Rust tests.
- [ ] Regenerate the Android project if its launcher resources are stale.
- [ ] Build the APK and verify `mipmap/ic_launcher` resources are book icons.
