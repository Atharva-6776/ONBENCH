import { FakePaymentProvider } from './fake';
import type { PaymentProvider } from './types';

export type {
  ConfirmPaymentInput,
  ConfirmPaymentResult,
  CreateCheckoutInput,
  CreateCheckoutResult,
  PaymentProvider,
  RefundPaymentInput,
  RefundPaymentResult,
} from './types';
export { FakePaymentProvider } from './fake';

export function getPaymentProvider(): PaymentProvider {
  return new FakePaymentProvider();
}
