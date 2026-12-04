import type { Settings } from '../store/settings.js';

export const REPO_URL = 'https://github.com/NehemiahK/shnayim-mikra';

/**
 * Build id, stamped in by Vite. Deploys are continuous, so the version in
 * `package.json` would say nothing useful about which code a reader is
 * actually running — the commit does.
 */
declare const __BUILD__: string;
export const BUILD: string = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';

export interface FeedbackContext {
  /**
   * Slug of the reading they were last in, or `undefined` for someone who has
   * not opened one. Not the current route: the only route this is ever built
   * from is Settings, which is where the link lives and says nothing.
   */
  reading: string | undefined;
  settings: Settings;
  build: string;
  userAgent: string;
  /** Launched from the home screen rather than a browser tab. */
  standalone: boolean;
}

/** A long user agent would blow out the URL; nothing past this identifies a browser. */
const MAX_UA = 180;

/**
 * The settings that change what a reader sees, as one line.
 *
 * Deliberately not the whole settings object: the point is to answer "what was
 * on screen when this went wrong", and theme or font size have never been the
 * answer to that. Everything here is a choice the app offers, not anything
 * about the person making it.
 */
export function describeSettings(s: Settings): string {
  return [
    `read by ${s.structure}`,
    `targum ${s.targum}`,
    `mikra ×${String(s.mikraRepetitions)}`,
    `hebrew ${s.hebrewStyle}`,
    `translation ${s.translation}`,
    `double parsha ${s.doubleParsha}`,
    `calendar ${s.region}`,
    `ui ${s.uiLang}`,
  ].join(' · ');
}

/**
 * The prefilled issue body: a prompt for the reader, then the handful of
 * facts that otherwise take three round trips to establish.
 *
 * Nothing here is collected — it is written into a GitHub form the reader can
 * read, edit and abandon, and posted under their own account if they choose
 * to. That is the whole reason this is a link rather than a form that posts
 * for them: it keeps the app's promise that it sends nothing anywhere, and it
 * needs no server and no token to hold.
 */
export function feedbackBody(ctx: FeedbackContext): string {
  return [
    '<!-- What happened, or what would you like to see? -->',
    '',
    '',
    '---',
    `Last read: ${ctx.reading ?? '—'}`,
    `Reading: ${describeSettings(ctx.settings)}`,
    `Build: ${ctx.build}${ctx.standalone ? ' (installed)' : ''}`,
    `Browser: ${ctx.userAgent.slice(0, MAX_UA)}`,
  ].join('\n');
}

/** A `new issue` link with the body already written. */
export function feedbackUrl(ctx: FeedbackContext): string {
  const params = new URLSearchParams({ body: feedbackBody(ctx) });
  return `${REPO_URL}/issues/new?${params.toString()}`;
}

/** What the running app knows about itself; split out so the builder stays pure. */
export function currentContext(settings: Settings, reading: string | undefined): FeedbackContext {
  return {
    reading,
    settings,
    build: BUILD,
    userAgent: navigator.userAgent,
    standalone: window.matchMedia('(display-mode: standalone)').matches,
  };
}
