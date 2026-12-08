# Cover, TOC Scroll and Canvas Edge Fixes Implementation Plan

> **For agentic workers:** Execute inline. Delegation is disabled for this task.

**Goal:** Fix Android cover persistence, TOC scrolling, and black canvas edges.

**Architecture:** Preserve the existing cover generator and binary read path, replacing only the fragile mobile request upload. Fix the two UI issues with focused CSS changes.

**Tech Stack:** TypeScript, Rust, Tauri IPC, CSS.

## Global Constraints

- Keep cover JPEG/PNG validation and the 8 MiB limit.
- Keep bookmark scrolling unchanged.
- Do not introduce a new dependency.

---

### Task 1: Portable cover upload

**Files:**
- Modify: `src/api.ts`
- Modify: `src/covers.ts`
- Modify: `src-tauri/src/commands.rs`

**Interfaces:**
- Produces: `save_cover(id: String, bytes: Vec<u8>) -> Result<String, String>`.

- [ ] Change frontend `saveCover` to send `{ id, bytes: Array.from(bytes) }`.
- [ ] Change Rust command to receive `Vec<u8>` and remove `Request`/`InvokeBody` usage.
- [ ] Show one error toast if cover generation still fails.
- [ ] Run TypeScript and Rust tests.

### Task 2: Scroll and edge rendering

**Files:**
- Modify: `src/styles.css`

**Interfaces:**
- Produces: scrollable `.sheet-body` within max-height sheets.
- Produces: borderless `.page-canvas`.

- [ ] Add `flex: 1`, `min-height: 0`, touch scrolling and overscroll containment to `.sheet-body`.
- [ ] Remove `.page-canvas` box shadow and dark-mode shadow override.
- [ ] Run frontend build and layout tests.

### Task 3: Android package

**Files:**
- Output: `src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release-unsigned.apk`
- Output: `shiye-reader-1.1.0-arm64-debug-signed.apk`

- [ ] Build with the cached offline toolchain.
- [ ] Sign with `debug.keystore`.
- [ ] Verify v2/v3 signature and package metadata.
