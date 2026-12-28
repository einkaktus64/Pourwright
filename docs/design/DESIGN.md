# Pourwright visual design

Look: close to the reference screenshots in this folder (calm light page, indigo accent,
large two-tone headline, thin-bordered cards). This replaces the colour and layout notes
in PROMPT.md. Keep Pourwright's name, wording and its own logo mark.

## Tokens
| Token | Light | Dark |
|---|---|---|
| bg | #f5f7fb | #151a26 |
| bg glow (radial, at 86% 13%, fades by 34%) | #eceeff | #292b50 |
| panel | #ffffff | #1d2332 |
| line | #e7ebf2 | #30374a |
| ink | #172033 | #eef1fa |
| body text | #667287 | #a3adc0 |
| small muted text | #5f6b80 | #a3adc0 |
| accent fill (white text on it) | #5357e8, hover #4549d2 | same |
| accent text | #5357e8 | #8f93ff |
| notice background / border | #f0f0ff / #e4e6f4 | #242640 / #383b61 |
| status dots: good, warn, bad | #28a476, #e5a944, #de6872 | same |

## Type
- `"Avenir Next", Avenir, "Segoe UI", sans-serif`. No web fonts.
- Headline: 800, `clamp(38px, 5vw, 56px)`, line height 1.12, letter spacing -0.048em.
  Second line in accent.
- Eyebrow label: monospace, uppercase, letter spacing 1.25px, with a 21 px accent rule.
- Body 15px/1.75. Panel titles 700, 16px.
- Nothing below 12px. The reference uses 8 to 10px pale grey text; don't copy that.

## Shape and spacing
- Page width 1120px; side padding 42px, 22px below 760px, 16px below 480px.
- Top bar 82px high (68px on phones) with a 1px line under it.
- Radius: large cards 16px, panels 12px, notice 10px, buttons 9px, chips 6px, pills 30px.
- Panel padding 21px 22px, gap between panels 16px.
- Shadows are faint: panels `0 4px 16px #19264b06`, large cards `0 20px 60px #25315b0b`,
  primary button `0 8px 18px #5357e82d`.
- Buttons at least 46px high, 13px bold, lift 2px on hover (not with reduced motion).

## Page layout
1. **Top bar.** Logo (28px rounded indigo square with a white Pourwright glyph), name,
   and a pill with a green dot: "Runs in your browser".
2. **Hero, only before a model is loaded.** Two columns (1.15fr / 0.85fr). Left: eyebrow,
   "Split it. Pour it." with "Keep it." in accent, one sentence, "Choose STL" (primary)
   and "Try an example" (secondary). Right: a card showing model, arrow, two halves,
   drawn in CSS.
3. **Notice.** Tinted box with a circled "i": the file stays in the browser; check
   undercut warnings and print a test piece.
4. **Workspace.** 3D view in a large card (about 1.6fr), controls (1fr) as panels titled
   Orient, Mold and Download. Each panel has an eyebrow, a title and hairline rows.
5. **Two panels side by side.** "Model check" (size, mesh, undercuts, material) with
   status dots, and "Messages" (existing progress and warnings as a simple list).
6. **Footer.** Small, muted.

Below 760px everything is one column.

## 3D view
Background matches the panel. Model #b9bccf, half A #5357e8, half B #9a9df5,
undercuts #de6872. Soft, even lighting.

## Rules
- Restyle only: no new features, and every current control keeps working.
- Visible 2px accent focus outline. Status is never shown by colour alone.
