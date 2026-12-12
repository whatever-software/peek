# peek

See a link the way an iPhone's Messages
draws it: the preview card, light and
dark.

Give it an address; it reads the page as
an unfurler does, with no script run,
and draws the card four ways.

## Install

Node 22 or newer. Not on npm: install
from GitHub, then fetch WebKit for
Playwright once.

```sh
npm install -g \
  whatever-software/peek#v0.1.0
npx playwright install webkit
```

Or from a clone:

```sh
npm install
npx playwright install webkit
node peek.mjs <url>
```

## Use it

```sh
peek https://example.com/ shots
```

Into `shots/` (default
`./preview-shots`), each 393 points
wide at 3× (1179 pixels):

- `large-light.png`, `large-dark.png`:
  the picture on top, then the title
  and the domain.
- `small-light.png`, `small-dark.png`:
  the title and the domain beside the
  icon.

The large card is drawn when the page
has an `og:image` at least 600 wide;
otherwise both are the small card.

The `peek` on npm is another program:
in a project that has this one as a
dependency, run `npx --no peek`, which
never installs from npm.

A local page works too
(`http://localhost:8080/`): run your
site so its `og:` addresses are the
local ones.

## What it reads

- The title: `og:title`, then
  `twitter:title`, then `<title>`.
- The domain: from `og:url`, else the
  page's own address, `www.` dropped.
- The picture: `og:image`, then
  `twitter:image`.
- The icon, in the order Messages looks:
  `apple-touch-icon`,
  `apple-touch-icon-precomposed`,
  `rel=icon` (the largest `sizes` of
  each), then `/apple-touch-icon.png`,
  then `/favicon.ico`.

## What it says

What it found, then what is off:

- no `og:title`, `og:description`,
  `og:image:alt` or `twitter:card`;
- no `og:image`, one that is not an
  absolute address, or http on an https
  page;
- a picture under 600 wide, not near
  1.91:1, or not the size
  `og:image:width`/`height` say;
- no icon that answers, or one under
  120 wide.

It exits 1 when the page cannot be read,
2 on a bad command line, and 0
otherwise: a warning is for you to read.

## Safety

Nothing of the page is trusted. Its
words are escaped into the card. Its
pictures go in only as `data:` URLs and
only when they are images. The card's
own page has a policy that runs no
script and loads nothing. The page, the
picture and the icon are each read with
a 15-second timeout and a size cap
(2 MiB of HTML, 8 MiB a picture).

## What it does not do

- Run the page's script: a card a script
  writes is not seen, as Messages would
  not see it.
- Draw other apps' cards, or a received
  bubble: a sent one, in Messages, alone.
- Use Apple's fonts unless the machine
  has them: on another system the card
  is drawn in its system font.

## Tests

```sh
npm test
```

They serve their pages on 127.0.0.1;
nothing reaches the network.

## Versions

Semantic versioning. While it is v0.x,
the command and its output may change
between minor versions; see
`CHANGELOG.md`.

## License

MIT. See `LICENSE`.
