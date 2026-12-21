import { describe, expect, it } from 'vitest';
import { ConsoleMailer, getMailer } from '../src/lib/mailer';

describe('ConsoleMailer', () => {
  it('sends an email and returns a message id', async () => {
    const mailer = getMailer();
    expect(mailer).toBeInstanceOf(ConsoleMailer);
    const res = await mailer.send({
      to: 'client@example.com',
      subject: 'Booking confirmed',
      text: 'Your session is confirmed.',
    });
    expect(res.id).toMatch(/^mail_/);
  });
});
