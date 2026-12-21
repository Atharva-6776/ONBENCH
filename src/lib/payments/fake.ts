import { randomUUID } from 'node:crypto';
import type {
  ConfirmPaymentResult,
  CreateCheckoutInput,
  CreateCheckoutResult,
  PaymentProvider,
  RefundPaymentResult,
} from './types';

export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';

  async createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const providerRef = `fake_pay_${randomUUID()}`;
    const params = new URLSearchParams({
      ref: providerRef,
      bookingId: input.bookingId,
      amountInr: String(input.amountInr),
      returnUrl: input.returnUrl,
      cancelUrl: input.cancelUrl,
    });
    return {
      providerRef,
      checkoutUrl: `/dashboard/client/checkout?${params.toString()}`,
    };
  }

  async confirmPayment(): Promise<ConfirmPaymentResult> {
    return { status: 'succeeded' };
  }

  async refund(): Promise<RefundPaymentResult> {
    return {
      refundRef: `fake_ref_${randomUUID()}`,
      status: 'refunded',
    };
  }
}
