// Payments run on a fake provider for now: no real money moves. The
// database decides what is allowed; this file only says where the checkout
// page lives. A real provider will add what it needs here later, designed
// against that provider's real API.
export interface PaymentProvider {
  readonly name: string;
  checkoutPath(paymentId: string): string;
}

export const fakePaymentProvider: PaymentProvider = {
  name: 'fake',
  checkoutPath: (paymentId) => `/dashboard/client/checkout/${paymentId}`,
};

export function getPaymentProvider(): PaymentProvider {
  return fakePaymentProvider;
}
