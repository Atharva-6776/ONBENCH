import { ConsoleMailer } from './console';
import type { Mailer } from './types';

export type { Mailer, MailMessage } from './types';
export { ConsoleMailer } from './console';

export function getMailer(): Mailer {
  return new ConsoleMailer();
}
