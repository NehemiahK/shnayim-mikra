import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../store/settings.js';
import { REPO_URL, describeSettings, feedbackBody, feedbackUrl, type FeedbackContext } from './feedback.js';

const ctx = (over: Partial<FeedbackContext> = {}): FeedbackContext => ({
  reading: 'vayeshev',
  settings: DEFAULT_SETTINGS,
  build: 'a1b2c3d',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605.1.15',
  standalone: false,
  ...over,
});

describe('describeSettings', () => {
  it('reports the choices that change what is on screen', () => {
    const line = describeSettings(DEFAULT_SETTINGS);
    expect(line).toContain('read by verse');
    expect(line).toContain('targum onkelos');
    expect(line).toContain('mikra ×2');
  });

  it('follows the reader’s actual settings', () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      structure: 'aliyah',
      targum: 'both',
      mikraRepetitions: 3,
      uiLang: 'he',
    };
    const line = describeSettings(settings);
    expect(line).toContain('read by aliyah');
    expect(line).toContain('targum both');
    expect(line).toContain('mikra ×3');
    expect(line).toContain('ui he');
  });

  it('leaves out what has never explained a bug', () => {
    // Font size and theme are noise in a report; keeping them out is the point
    // of a hand-written line rather than a dump of the settings object.
    const line = describeSettings({ ...DEFAULT_SETTINGS, fontScale: 1.4, theme: 'dark' });
    expect(line).not.toContain('1.4');
    expect(line).not.toContain('dark');
  });
});

describe('feedbackBody', () => {
  it('opens with a prompt and ends with the facts', () => {
    const body = feedbackBody(ctx());
    expect(body.startsWith('<!--')).toBe(true);
    expect(body).toContain('Last read: vayeshev');
    expect(body).toContain('Build: a1b2c3d');
    expect(body).toContain('Safari/605.1.15');
  });

  it('says so plainly when they have not opened a reading yet', () => {
    expect(feedbackBody(ctx({ reading: undefined }))).toContain('Last read: —');
  });

  it('notes an installed app, since its bugs differ from a tab’s', () => {
    expect(feedbackBody(ctx({ standalone: true }))).toContain('Build: a1b2c3d (installed)');
    expect(feedbackBody(ctx())).not.toContain('(installed)');
  });

  it('truncates an absurd user agent rather than blowing out the URL', () => {
    const body = feedbackBody(ctx({ userAgent: 'x'.repeat(5000) }));
    expect(body.length).toBeLessThan(900);
  });

  it('carries nothing about the reader beyond the browser they are using', () => {
    const body = feedbackBody(ctx());
    // Progress is the one genuinely personal thing the app holds, and it is
    // not in the report — neither as step ids nor as a tally.
    expect(body).not.toMatch(/mikra1|onkelos\b.*done|progress/i);
  });
});

describe('feedbackUrl', () => {
  it('points at a new issue on this repo', () => {
    expect(feedbackUrl(ctx()).startsWith(`${REPO_URL}/issues/new?`)).toBe(true);
  });

  it('round-trips the body through the query string', () => {
    const url = new URL(feedbackUrl(ctx()));
    expect(url.searchParams.get('body')).toBe(feedbackBody(ctx()));
  });

  it('leaves the title for the reader to write', () => {
    expect(new URL(feedbackUrl(ctx())).searchParams.has('title')).toBe(false);
  });

  it('stays well inside what a browser will follow', () => {
    expect(feedbackUrl(ctx({ userAgent: 'y'.repeat(5000) })).length).toBeLessThan(2000);
  });
});
