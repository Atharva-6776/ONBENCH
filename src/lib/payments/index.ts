import { FakePaymentProvider } from './fake';
import { RazorpayPaymentProvider } from './razorpay';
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
export { RazorpayPaymentProvider, verifyWebhookSignature } from './razorpay';

export function getPaymentProvider(): PaymentProvider {
  if (process.env.PAYMENT_PROVIDER === 'razorpay') {
    return new RazorpayPaymentProvider();
  }
  return new FakePaymentProvider();
}
