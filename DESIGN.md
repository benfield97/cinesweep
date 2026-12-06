# CineSweep design

Listings across all eight Australian capitals pair a poster grid with a sticky date column and cobalt controls.

## 1. Tokens

```yaml
primitives:
  white: "#ffffff"
  paper: "#f5f5f2"
  ink: "#0a0a0a"
  ink-muted: "#575752"
  ink-quiet: "#8a8a84"
  rule-light: "#e5e5e0"
  cobalt: "#0033ff"
  cobalt-soft: "#eef2ff"

semantic:
  bg-canvas: white
  bg-poster-fallback: paper
  text-primary: ink
  text-secondary: ink-muted
  text-quiet: ink-quiet
  border-structure: ink
  border-subtle: rule-light
  accent-signal: cobalt
  accent-active-bg: cobalt
  accent-active-text: white

typography:
  display: "Space Grotesk, -apple-system, sans-serif"
  body: "Inter, -apple-system, sans-serif"
  mono: "IBM Plex Mono, ui-monospace, monospace"

spacing: [4, 8, 12, 16, 20, 24, 32, 48]
radii:
  control: 0px
  poster: 0px
  sheet: 0px
```

## 2. Visual Grammar

- **Structure is felt through rules, never shadows:** Zero `box-shadow` anywhere. Heavy `3px solid #0a0a0a` separates the masthead; `1px solid #0a0a0a` divides day rows and the left date column.
- **Posters carry 90% of the visual weight:** Uncropped `2:3` aspect ratio, sharp corners, zero borders around individual poster cards. Films without artwork render a disciplined typographic Swiss placeholder (year + title + cinema) so the grid never breaks.
- **Cobalt is reserved for signal:** `#0033ff` is used ONLY for Letterboxd scores, day labels (`SUN DEC`), active filter states, and interactive hover fills. Never decorative.
- **Custom flat controls only:** No native `<select>` dropdowns, no rounded pill badges, no gradients, no AI sparkle icons.

## 3. Core Components

1. **Masthead & Filter Rail:** Sticky white bar with `3px` bottom rule. Single Day-Column view only (no mode switch). Era buttons (`ALL`, `OLDER < 2020`, `PRE-2000`, `NEW 2025+`), explicit `Sort by: Rating | Time` toggle, city switcher, custom Cinema filter drawer and optional chain cinemas, search input, and architectural Date Jump Strip underneath.
2. **Day-Column Row (Direction B):** On desktop, a two-column architectural split (`142px` sticky date column on left, poster gallery on right). On mobile (`<= 720px`), posters get full width and each day header becomes a thin sticky top bar (`06 TODAY / SUN` on left, film count on right) that swaps organically as you scroll.
3. **Poster Entry:** Full-bleed `2:3` poster, title + year, inline 3-dot Letterboxd mark + tabular cobalt score, and compact monospace cinema + time line. Entire entry is clickable.
4. **Film Detail Sheet:** The opaque white sheet fills the viewport and scrolls beneath a sticky ruled bar with the screening count, city and Close button. At 900px and wider, the bar and body share a centered 1160px grid. The left column pairs an uncropped poster or typographic fallback with the title, credits, genres and Letterboxd rating, followed by the tagline, synopsis and click-to-play trailer. The right column groups ticket links by date and cinema. Below 900px, screenings follow the film details in one column. The sheet fades briefly and opens and closes instantly with reduced motion.
