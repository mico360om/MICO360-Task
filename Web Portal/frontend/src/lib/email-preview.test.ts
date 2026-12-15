import { describe, it, expect } from 'vitest';
import { EMAIL_PREVIEW_SANDBOX, emailPreviewDoc } from './email-preview';

// 15 Dec 2026 (live Error log: "The security policy blocked frame-src: https://mico360.com" on /settings): the daily
// email's preview showed the real email in a frame, and its footer link "Visit our website" opened mico360.com
// inside that frame — which the site's security policy rightly refuses. A link in a preview opens in a new tab, as
// it would from the email itself; the preview never shows another site inside the page.
describe('an email shown as a preview', () => {
  it('opens every link in a new tab', () => {
    expect(emailPreviewDoc('<!doctype html><html><head><title>x</title></head><body><a href="https://mico360.com">Visit</a></body></html>')).toBe(
      '<!doctype html><html><head><base target="_blank"><title>x</title></head><body><a href="https://mico360.com">Visit</a></body></html>',
    );
    expect(emailPreviewDoc('<HEAD lang="en"><p>x</p></HEAD>')).toBe('<HEAD lang="en"><base target="_blank"><p>x</p></HEAD>');
  });

  it('an email without a head still gets it, first', () => {
    expect(emailPreviewDoc('<p><a href="https://contoso.example">x</a></p>')).toBe('<base target="_blank"><p><a href="https://contoso.example">x</a></p>');
  });

  it('the frame may open a new tab (outside the frame’s limits), and still runs nothing and reaches nothing of the site', () => {
    expect(EMAIL_PREVIEW_SANDBOX.split(' ').sort()).toEqual(['allow-popups', 'allow-popups-to-escape-sandbox']);
  });
});
