import type { Email } from './email.service.js';

/**
 * The 6-digit code emails. The code is in the subject too, so it shows in the phone's
 * notification without opening the email. Simple tables and inline styles, because many email
 * apps ignore <style> blocks; no images, because many email apps block them.
 */
export type CodePurpose = 'verify_email' | 'reset_password';

const COPY: Record<CodePurpose, { subject: (code: string) => string; title: string; intro: string; after?: string }> = {
  verify_email: {
    subject: (code) => `${code} is your IndustriaLink code`,
    title: 'Confirm your email',
    intro: 'Enter this code in IndustriaLink to confirm your email address.',
  },
  reset_password: {
    subject: (code) => `${code} is your IndustriaLink password reset code`,
    title: 'Reset your password',
    intro: 'Enter this code in IndustriaLink to choose a new password.',
    after: "Didn't ask for this? You can ignore this email. Your password stays the same.",
  },
};

const BRAND = '#2454E6';
const INK = '#14213D';
const MUTED = '#5B6478';

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export function codeEmail({ to, name, code, purpose, minutes, forWorker = true }: {
  to: string;
  name: string;
  code: string;
  purpose: CodePurpose;
  minutes: number;
  /** Workers also get the "we never ask for money" line. */
  forWorker?: boolean;
}): Email {
  const copy = COPY[purpose];
  const firstName = name.trim().split(/\s+/)[0] || 'there';
  const safety = forWorker
    ? 'Never share this code with anyone. IndustriaLink staff will never ask for it, and we never ask workers for money.'
    : 'Never share this code with anyone. IndustriaLink staff will never ask for it.';
  const footer = forWorker
    ? 'IndustriaLink · Jobs for industrial workers. You got this email because this address was used on IndustriaLink.'
    : 'IndustriaLink · Hiring for industrial jobs. You got this email because this address was used on IndustriaLink.';

  const text = [
    `Hi ${firstName},`,
    '',
    copy.intro,
    '',
    `Your code: ${code}`,
    `It works for ${minutes} minutes.`,
    '',
    ...(copy.after ? [copy.after, ''] : []),
    safety,
    '',
    '— IndustriaLink',
    '',
    footer,
  ].join('\n');

  const p = (content: string, style = '') =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:${INK};${style}">${content}</p>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(copy.title)}</title>
</head>
<body style="margin:0;padding:0;background:#F3F5F9;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(`${copy.intro} It works for ${minutes} minutes.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F5F9;">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
    <tr><td style="padding:0 4px 16px;font-size:20px;font-weight:700;color:${BRAND};letter-spacing:-0.2px;">IndustriaLink</td></tr>
    <tr><td style="background:#FFFFFF;border:1px solid #E3E7EF;border-radius:12px;padding:28px 24px;">
      <h1 style="margin:0 0 16px;font-size:22px;line-height:28px;font-weight:700;color:${INK};">${escapeHtml(copy.title)}</h1>
      ${p(`Hi ${escapeHtml(firstName)},`)}
      ${p(escapeHtml(copy.intro))}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 16px;">
        <tr><td align="center" style="background:#EBF0FE;border-radius:10px;padding:18px 8px;">
          <div style="font-family:'SFMono-Regular',Menlo,Consolas,'Courier New',monospace;font-size:34px;line-height:40px;font-weight:700;letter-spacing:10px;color:${INK};padding-left:10px;">${code}</div>
        </td></tr>
      </table>
      ${p(`This code works for <strong>${minutes} minutes</strong>.`, `color:${MUTED};font-size:14px;`)}
      ${copy.after ? p(escapeHtml(copy.after), `color:${MUTED};font-size:14px;`) : ''}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="border-top:1px solid #E3E7EF;padding-top:16px;font-size:13px;line-height:19px;color:${MUTED};">
          🔒 ${escapeHtml(safety)}
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:16px 4px 0;font-size:12px;line-height:18px;color:#8A93A6;">${escapeHtml(footer)}</td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;

  return { to, subject: copy.subject(code), html, text };
}
