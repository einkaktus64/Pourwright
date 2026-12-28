# Pourwright: build brief for the orchestrator

## The product
Pourwright is a free web tool that turns an STL model into a two-part printable mold
for wax and soap. Tagline: "Split it. Pour it. Keep it."

The user is a hobby maker with a 3D printer and no CAD experience. The flow is
Load, Orient, Make mold, Download.

Everything here is original: name, design, code, text and example shapes. Do not copy
any existing product's assets, wording or layout.

## Your role
You coordinate. You never write code yourself.
- architect: plans, geometry problems, milestone reviews. Use sparingly (rate limits).
- coder: features, tests and screenshot checks.
- helper: file search, boilerplate, README, CI and the status file.

Give one small task at a time, in this form:
- Goal: one sentence.
- Files: which to read and which to change.
- Constraints: the rules from this brief that apply.
- Pass condition: something that can be checked.
- Report back: changes made, test result, open problems.

Subagents may not have read this brief, so include what they need in each task.

## Skills (use those that are installed)
- mold-geometry: before any geometry code or review.
- test-driven-development: for geometry code.
- systematic-debugging: when a test or build fails.
- verification-before-completion: before reporting a task as done.
- frontend-design: for interface work.
- webapp-testing: for screenshot and interaction checks.

## Stack and constraints
- Vite, React, TypeScript (strict), three.js, manifold-3d, Vitest.
- Fully client-side. No backend, accounts, analytics, API keys or remote assets.
- No other runtime dependencies without asking me. Pin exact versions.
- Deploy to GitHub Pages with Vite `base: "/pourwright/"`.
- Scripts: `test` is `vitest run` (never watch mode). `build` type-checks, then builds.
- Geometry runs in an ES module Web Worker. Load the manifold WASM file through a
  Vite `?url` import and `locateFile`, after checking the package's own docs.

## Suggested layout
- `src/geometry/`: pure functions, no DOM or React
- `src/worker/`: worker and typed messages
- `src/viewer/`: three.js scene
- `src/ui/`: React components
- `tests/`: geometry tests
- `docs/STATUS.md`: done, next, known problems

## Geometry specification
Units are millimetres. Z is up and is the pouring direction.

**Import.** Accept binary and ASCII STL. Merge duplicate vertices. Centre on X and Y,
with the base at Z = 0. STL has no units, so show the dimensions for the user to check.
Allow 90 degree rotations and uniform scaling. Warn above 500,000 triangles.

**Broken meshes.** If manifold rejects the mesh, show: "This model has holes or
overlapping surfaces. Repair it in your slicer or a mesh tool, then load it again."
Never continue with a broken mesh.

**Box.** The model's bounding box grown by the wall thickness on every side.
The mold is this box minus the model.

**Parting plane.** Vertical, with normal N along X or Y. Its position is adjustable
within the model and defaults to the middle. Half A is on the -N side, half B on +N.

**Pour channel.** A vertical cylinder centred on the parting plane, from the top of the
box to 1 mm below the highest point of the model's cross-section on that plane, so it
connects to the cavity. If another part of the model is higher, warn about trapped air.

**Alignment keys.** Four truncated cones near the corners of the parting face, centred
half a wall thickness from each edge. Pegs on A, sockets on B. Sockets are larger than
pegs by the clearance, in radius and depth. Require
wall >= key diameter + 2 x clearance + 1 mm, and explain if this fails.

**Undercut check.** Split the model itself at the parting plane. Ignore the new faces on
the plane. Half A pulls toward -N and half B toward +N. Flag every face where
dot(outward normal, pull direction) < -0.01. Show flagged areas in red and report their
area. Warn, but still allow export.

**Material estimate.** Cavity plus pour channel volume in ml (1 ml = 1000 mm³).

**Export.** Two binary STL files, `pourwright-<model>-half-a.stl` and `-half-b.stl`.
Rotate each so its parting face points up and it rests at Z = 0.

**Defaults.** Wall 8, key diameter 6, key height 3, clearance 0.25, pour diameter 10.

## Interface
- Desktop: 3D view left, control panel right. Phone: view on top, controls below.
- "Try an example" creates a simple egg shape in code.
- Preview: slider that pulls the halves apart, and a toggle to show the model.
- Accent colour #0f766e on cool greys, system fonts, light and dark themes.
- Labelled inputs, keyboard access, visible progress and plain error messages.
- Footer: "Your model never leaves your browser."

## Tests
Run in Node with shapes generated in code.
1. A cube and a sphere each produce two non-empty halves.
2. Neither half overlaps the model (intersection volume below 1 mm³).
3. The assembled halves do not overlap each other.
4. Moving half A by 0.15 mm within the parting plane causes no overlap.
5. With keys off, the half volumes add up to box minus model minus channel (0.1%).
6. No undercut for a cube, or a sphere split through its centre. An off-centre sphere
   split reports one.
7. An open mesh produces the broken-mesh message.

Never delete or loosen a test to make it pass. Ask me if a test seems wrong.

## Milestones
1. **Shell.** Scaffold, example shape, STL load, 3D view, dimensions, STL export, one
   real test, Pages workflow and README. Done when an exported file loads again.
2. **Worker.** Manifold round trip with progress and the broken-mesh error.
3. **Mold core.** Box, parting plane and pour channel, with tests 1, 2, 3, 5 and 7.
4. **Fit and safety.** Keys, undercut check and material estimate, with tests 4 and 6.
5. **Interface.** All controls, preview, export orientation, themes and phone layout.
   Check screenshots at 390 px and 1280 px wide.

The Pages workflow runs `npm ci`, tests and build, then deploys `dist` with the
official Pages actions.

## Working rules
- After each code change, run `npm test` and `npm run build` yourself.
- Never report success unless both pass. Quote the failure if they don't.
- Same task fails twice: ask architect. Three times: stop and ask me.
- Don't commit or push. I do that after checking.
- After each milestone, have helper update `docs/STATUS.md`. Then summarise what
  changed, tell me how to check it by hand, and wait for my OK.

## Not in scope yet
Silicone molds, tray molds, mesh repair, photo-to-3D, accounts and payments.

## Start here
Read `docs/STATUS.md` if it exists and continue from there. Otherwise, ask architect for
a short plan for milestone 1 with the file list. Show it to me and wait for my OK.
