# Shnayim Mikra

A fast, mobile-first web app for reading the weekly parsha **shnayim mikra v'echad targum** — each verse twice in Hebrew, once in Targum — with Rashi and an English translation a tap away.

Works offline, installs to a phone's home screen, keeps your progress on your device (or, if you like, in step across several), and costs nothing to host.

## What makes it fast

**Reading needs no backend and makes no API calls** (bar one page-view beacon; see [Privacy](#privacy)). The only server code is for [sync](#sync-between-devices), which is off unless a reader turns it on. The Torah does not change, so the entire corpus — Hebrew, Targum Onkelos, Rashi, and an English translation — is fetched from [Sefaria](https://www.sefaria.org) at build time, sliced by parsha and aliyah, and committed as static JSON.

That decision buys a lot:

- Opening a parsha is a single static file fetch (~26 KB gzipped), served from a CDN edge.
- Rashi is a separate chunk, downloaded only when a reader actually expands it.
- No rate limits, no CORS, no outage to inherit, no server to pay for.
- Offline works by default — there is nothing dynamic to be offline *from*.
- Which parsha falls on which Shabbat is computed from the Hebrew calendar by a small module (`src/lib/torah-cycle.ts`, no library, so it never runs out of years). The tests check it against hebcal for every Shabbat from 1950 to 2150, in Israel and the diaspora.

The whole app is 78 KB of JavaScript, gzipped.

## Privacy

The reading itself is private. Progress — which verses you have read, in which
parsha — lives in `localStorage` and is not uploaded unless the reader turns on
[sync](#sync-between-devices), which encrypts it first. There are no accounts.

The one request made without asking is for page counts, through **Cloudflare Web Analytics**: a
`defer`red beacon that records a page view and nothing about the reader. It
sets no cookies and writes nothing to the browser (the script contains no
reference to `document.cookie` or `localStorage`), and it reports page views —
not which verses are read or how far anyone has got, which the app never sends
anywhere.

It is injected at build time, and only when `CF_BEACON_TOKEN` is set — which
happens in the deploy job alone, so pull-request builds, local builds and
`vite dev` carry no beacon at all. `public/_headers` then pins it down with a
`Content-Security-Policy` that allows scripts from this origin and
`static.cloudflareinsights.com` and nowhere else.

## Progress and the yearly cycle

Progress belongs to one yearly cycle. Once Simchat Torah has passed, every
parsha starts fresh; last year's marks stay stored but are no longer shown. A
parsha already on the "upcoming" list counts towards the cycle it is coming up
in, so reading ahead on Bereshit during Sukkot is not lost.

Each step stores when it was last marked or unmarked, not just whether it is
done, so that two copies of a reader's progress can be combined correctly
(`src/lib/progress-record.ts`): the later change to each step wins, and clearing
something on one device is not undone by another.

## Sync between devices

Optional, in Settings, with no account. Turning it on makes a random 130-bit code
to scan or type on another device. From it each device derives
(`src/lib/sync-crypto.ts`) an id to find the data, and keys to name and encrypt
it. The code itself is never sent, so the server cannot read what it stores. It
can see that a bucket exists, how many readings it holds, and when it is used.
Losing the code and every connected device loses the synced copy.

The local copy stays the one the app uses; `src/store/sync.ts` exchanges changes
in the background on opening, on leaving, and after a pause in marking. The
server (`functions/api/sync.ts`, a Cloudflare Pages Function on D1) never merges.
It only refuses a write based on a version that is out of date, and the device
then fetches, merges and tries again. Settings are not synced.

`npm run preview:sync` serves the built app with a local copy of the API.

## Texts

| Role | Edition | License |
| --- | --- | --- |
| Torah (Hebrew) | Tanach with Ta'amei Hamikra | Public Domain |
| Torah (English) | Metsudah Chumash, Metsudah Publications, 2009 | CC-BY |
| Targum Onkelos | Onkelos, vocalized | Public Domain |
| Targum Onkelos (English) | Metsudah Chumash 2009 [with Onkelos translation] | **CC-BY-NC** |
| Rashi (Hebrew + English) | Rashi Chumash, Metsudah Publications, 2009 | CC-BY |

Hebrew Torah and Onkelos stay on public-domain editions deliberately — there is
no meaningful "translation quality" difference for the Hebrew verse text or the
Aramaic Targum the way there is for English prose, so there is nothing to gain
by trading away commercial flexibility for them. Metsudah's Torah English and
Rashi read more like contemporary prose than the alternatives (1917 JPS,
1929 Rosenbaum-Silbermann) and are **CC-BY** — reuse just needs attribution,
which costs nothing here since the pipeline already renders it. Their sibling
editions bundled "[with Onkelos translation]" are **CC-BY-NC** instead and are
deliberately avoided: a noncommercial restriction would permanently rule out
a donation button or paid tier without renegotiating, for a project that
otherwise has no reason to accept that limit.

**The Targum's English is the one non-commercial text here**, and the only
edition covering all five books — the CC0 alternative exists for just two. It
earns its place because it is not simply the Torah translation again: it bolds
where Onkelos *departs* from the literal Hebrew ("darkness [was spread] over
the surface"), which is exactly what makes the Aramaic legible to someone
reading it. Those bold runs are preserved as structured data rather than
flattened, since they are the entire point. The tradeoff is real though:
including it means the bundled texts, taken together, can no longer be used
commercially. Dropping this one edition would return the whole corpus to
public-domain/CC-BY.

The pipeline **discovers** editions by preference rather than hardcoding
titles — Sefaria titles the same edition differently between books, and a
same-titled edition sometimes has a worse-licensed variant (an exact-title
match, not a substring, is what keeps the CC-BY Metsudah Chumash from being
confused with its CC-BY-NC "[with Onkelos translation]" sibling). Whatever it
resolves to is recorded in `src/data/attribution.json`, which the About page
renders directly, so attribution can't drift from reality.

Rashi's Hebrew and English are fetched from the *same* edition deliberately:
an English translation's comment segmentation is written against its own
Hebrew edition, and pairing two different publishers' editions risks the
per-comment `he[i]`/`en[i]` correspondence silently drifting apart.

Only one Hebrew field is stored per verse. Vowels-only and letters-only display are derived at render time by stripping Unicode ranges, which is exactly what those marks are.

## Customization

Everything below is a setting, persisted locally:

- **Third reading** — Onkelos (standard), Rashi in its place (per the Rema), or both.
- **Reading structure** — verse by verse, or whole-aliyah blocks.
- **Hebrew readings** — two by custom, adjustable.
- **Hebrew text** — with cantillation, vowels only, or letters only.
- **Translation** — off, inline under every verse, or expand-only.
- **Text size**, **side-by-side Targum**, **light/dark/system**, **auto-scroll**.
- **Schedule** — Diaspora or Israel (they diverge for part of the year after Pesach).
- **Interface language** — English or Hebrew, with a fully mirrored RTL layout.

Rashi is always available on expand regardless of which text counts as the third reading.

## Development

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Typecheck and build to `dist/` |
| `npm test` | Unit, component and corpus tests |
| `npm run test:e2e` | Playwright, on mobile and desktop viewports |
| `npm run lint` | ESLint |
| `npm run size` | Enforce the performance budget |
| `npm run data:build` | Re-fetch the corpus from Sefaria |
| `npm run fonts:build` | Re-fetch the self-hosted Noto Serif Hebrew (Ezra SIL, the default reading font, is the unmodified SIL web build in `public/fonts/`, OFL 1.1) |

Node 22 (see `.nvmrc`) — run `nvm use` if your shell defaults to an older version. TypeScript runs with `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`.

### Testing

Roughly 270 unit and component tests plus 44 end-to-end tests.

The corpus tests are the important ones. They re-validate every committed file against its Zod schema and assert the things that would actually harm a reader: that Hebrew and Onkelos verse counts match, that aliyot tile each parsha with no gaps or overlaps, that no verse is missing any of its three texts, that the books are contiguous end to end, and that every Rashi comment lands on a real verse. `npm run data:build` fails loudly rather than shipping a corpus that violates any of them.

Zod is a dev dependency only. `src/lib/types.ts` holds runtime-free types for the app; `src/lib/schema.ts` holds the matching schemas for the pipeline and tests, with compile-time checks that the two cannot drift.

WebKit is opt-in locally (`PW_WEBKIT=1`) because its prebuilt binary segfaults on some macOS/arm64 hosts; CI runs it on Linux, so iOS Safari is covered there.

## Deploying

The build is fully static — any static host works, free. See **[DEPLOY.md](DEPLOY.md)**
for the exact steps.

Pushing to `main` deploys automatically once CI passes — see
[DEPLOY.md](DEPLOY.md) for the two secrets that enables. To publish by hand:

```bash
nvm use && npm run deploy
```

That builds and publishes to Cloudflare Pages. `public/_headers` and
`public/_redirects` handle caching and the SPA fallback, and nothing hardcodes a
domain, so attaching a custom one later needs no code change.

## A note on V'Zot HaBerachah

It is read on Simchat Torah, a festival, so it never falls on a regular Shabbat and never appears in the weekly schedule. It is still browsable and readable from the parsha list, since people do read it beforehand. The calendar tests assert both halves of this. In the weeks between Haazinu and Bereshit the home page offers it as the reading to prepare.

## License

The application code is MIT licensed — see [LICENSE](LICENSE).

The Torah, Targum Onkelos, Rashi and English translation are not covered by
that license and are not owned by this project. They are public domain or
CC-BY editions sourced from [Sefaria](https://www.sefaria.org) — see the
table above, `src/data/attribution.json`, or the app's About page for exactly
which edition and license applies to each.
