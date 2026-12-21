import Link from 'next/link';
import { formatInr } from '../../../../domain/booking';
import { requireRole } from '../../../../lib/auth';
import FakeCheckoutForm from './FakeCheckoutForm';

export default async function FakeCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{
    ref?: string;
    bookingId?: string;
    amountInr?: string;
    cancelUrl?: string;
  }>;
}) {
  await requireRole('client');
  const params = await searchParams;
  const ref = params.ref ?? '';
  const amountInr = Number(params.amountInr ?? '0');
  const cancelUrl = params.cancelUrl ?? '/dashboard/client/bookings';

  if (!ref || !Number.isFinite(amountInr) || amountInr <= 0) {
    return (
      <main>
        <h1>Invalid checkout</h1>
        <p>Missing or invalid payment details.</p>
        <Link href="/dashboard/client/bookings">Back to My bookings</Link>
      </main>
    );
  }

  return (
    <main>
      <h1>Fake Checkout</h1>
      <p>Amount to pay: {formatInr(amountInr)}</p>
      <p>Reference: {ref}</p>
      <FakeCheckoutForm providerRef={ref} />
      <p>
        <Link href={cancelUrl}>Cancel and return to My bookings</Link>
      </p>
    </main>
  );
}
