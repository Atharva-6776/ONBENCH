export interface CreateCheckoutInput {
  bookingId: string;
  amountInr: number;
  returnUrl: string;
  cancelUrl: string;
}

export interface CreateCheckoutResult {
  providerRef: string;
  checkoutUrl: string;
}

export interface ConfirmPaymentInput {
  providerRef: string;
}

export interface ConfirmPaymentResult {
  status: 'succeeded' | 'failed';
  paidAmountInr?: number;
}

export interface RefundPaymentInput {
  providerRef: string;
  amountInr: number;
  reason?: string;
}

export interface RefundPaymentResult {
  refundRef: string;
  status: 'refunded';
}

export interface PaymentProvider {
  readonly name: string;
  createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  confirmPayment(input: ConfirmPaymentInput): Promise<ConfirmPaymentResult>;
  refund(input: RefundPaymentInput): Promise<RefundPaymentResult>;
}
