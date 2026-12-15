import { describe, expect, it } from 'vitest';
import { findFeeWording, mentionsMoney } from '../src/lib/money-words.js';

describe('job wording that asks workers for money', () => {
  it('finds fees, deposits and "pay first", each once', () => {
    expect(
      findFeeWording([
        'Registration fee of 500 rupees',
        'Refundable security deposit needed. Registration fee at the gate.',
        'Pay first, then join',
        '₹2,000 for training',
      ]),
    ).toEqual(['registration fee', 'security deposit', 'deposit', 'pay first', '₹2,000 for training']);
  });

  it('allows "no fee" wording and normal pay text', () => {
    expect(
      findFeeWording([
        'No registration fee. Zero deposit.',
        'Salary deposited to your bank on the 1st',
        'Pay: ₹18,000 a month, overtime paid',
        'Free food and stay',
        null,
        undefined,
      ]),
    ).toEqual([]);
  });
});

describe('chat messages about payments', () => {
  it.each([
    'Send ₹500 on GPay to confirm your seat',
    'Pay the registration charges first',
    'My UPI id is hr@okaxis',
    'There is a small fee for the uniform',
    'Transfer the amount today',
  ])('warns about: %s', (text) => {
    expect(mentionsMoney(text)).toBe(true);
  });

  it.each(['The pay is ₹18,000 a month', 'Come for the interview at 10 am', 'Bring your ITI certificate'])(
    'stays quiet for: %s',
    (text) => {
      expect(mentionsMoney(text)).toBe(false);
    },
  );
});
