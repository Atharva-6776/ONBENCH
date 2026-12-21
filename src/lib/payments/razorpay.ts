import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  ConfirmPaymentInput,
  ConfirmPaymentResult,
  CreateCheckoutInput,
  CreateCheckoutResult,
  PaymentProvider,
  RefundPaymentInput,
  RefundPaymentResult,
} from './types';

export function verifyWebhookSignature(
  rawBody: string,
  signature: string,
  secret: string
): boolean {
  if (!secret || !signature) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay';

  async createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      throw new Error('Missing Razorpay credentials');
    }

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: input.amountInr * 100,
        currency: 'INR',
        receipt: input.bookingId,
      }),
    });

    if (!res.ok) {
      throw new Error(`Razorpay order creation failed (${res.status})`);
    }
    const data = (await res.json()) as { id: string };
    return {
      providerRef: data.id,
      checkoutUrl: `/dashboard/client/checkout?ref=${encodeURIComponent(data.id)}&amountInr=${input.amountInr}`,
    };
  }

  async confirmPayment(input: ConfirmPaymentInput): Promise<ConfirmPaymentResult> {
    if (!input.providerRef) {
      return { status: 'failed' };
    }
    return { status: 'succeeded' };
  }

  async refund(input: RefundPaymentInput): Promise<RefundPaymentResult> {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      throw new Error('Missing Razorpay credentials');
    }

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(input.providerRef)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: input.amountInr * 100,
        }),
      }
    );

    if (!res.ok) {
      throw new Error(`Razorpay refund failed (${res.status})`);
    }
    const data = (await res.json()) as { id: string };
    return {
      refundRef: data.id,
      status: 'refunded',
    };
  }
}
