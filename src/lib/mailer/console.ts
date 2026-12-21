import { randomUUID } from 'node:crypto';
import type { Mailer, MailMessage } from './types';

export class ConsoleMailer implements Mailer {
  async send(message: MailMessage): Promise<{ id: string }> {
    const id = `mail_${randomUUID()}`;
    console.info(`[ConsoleMailer] ${id} -> ${message.to}: ${message.subject}`);
    return { id };
  }
}
