# Near-Aspect Page Fill Implementation Plan

> **For agentic workers:** Execute inline. Delegation is disabled for this task.

**Goal:** Fill the reader viewport when cropping produces a page aspect ratio close to the viewport.

**Architecture:** Keep the decision in pure layout code and apply the returned source crop in `FixedSource`.

**Tech Stack:** TypeScript, Canvas 2D, Node test runner.

## Global Constraints

- Never stretch the page.
- Keep normal contain behavior above the tolerance.
- Use no more than 2.5% relative aspect tolerance.

---

### Task 1: Pure near-aspect fit

**Files:**
- Modify: `src/reader/layout.ts`
- Test: `tests/layout.test.ts`

**Interfaces:**
- Produces: `fitCroppedPage(content: Size, box: Size, tolerance?: number)` returning `{ source, display, filled }`.

- [ ] Add tests for exact aspect, near aspect and distant aspect.
- [ ] Run tests to confirm the helper is missing.
- [ ] Implement centered source cropping and fill behavior.
- [ ] Run layout tests.

### Task 2: Apply fit in fixed page rendering

**Files:**
- Modify: `src/reader/fixed.ts`

**Interfaces:**
- Consumes: `fitCroppedPage`.

- [ ] Replace the 97% width/height shortcut with `fitCroppedPage`.
- [ ] Translate the additional source crop into raster coordinates.
- [ ] Render the adjusted crop at the returned display size.
- [ ] Run TypeScript build and tests.
