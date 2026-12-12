# Changelog

## v0.1.0

The first release.

- `peek <url> [out-dir]`: reads a page's `og:` and
  `twitter:` tags and its icon the way an unfurler does
  (no script run) and draws the card Messages on an
  iPhone draws for the pasted link: large and small,
  light and dark, four PNGs at 393 points, 3×.
- Prints what it found and what is off; exits 1 when the
  page cannot be read.
