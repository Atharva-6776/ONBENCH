import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatIst } from '../../../../../domain/availability';
import { formatInr } from '../../../../../domain/booking';
import { isUuid } from '../../../../../domain/engineerProfile';
import { paymentStatusLabel } from '../../../../../domain/payment';
import { requireRole } from '../../../../../lib/auth';
import { createClient } from '../../../../../lib/supabase/server';
import FakeCheckoutForm from './FakeCheckoutForm';

interface PaymentRow {
  payment_id: string;
  amount_inr: number;
  status: string;
  headline: string;
  start_at: string;
  end_at: string;
  payment_due_at: string | null;
}

export default async function CheckoutPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('client');
  const { id } = await params;
  if (!isUuid(id)) {
    notFound();
  }

  // The database function returns the payment only to the client it belongs to.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('my_payment', {
    p_payment_id: id,
  });
  if (error) {
    return (
      <main>
        <p role="alert">{error.message}</p>
      </main>
    );
  }
  const payment = ((data ?? []) as PaymentRow[])[0];
  if (!payment) {
    notFound();
  }

  return (
    <main>
      <h1>Checkout</h1>
      <p>
        <strong>{payment.headline}</strong>
        <br />
        {formatIst(payment.start_at)} to {formatIst(payment.end_at)}
      </p>
      <p>Amount: {formatInr(payment.amount_inr)}</p>
      <p>Status: {paymentStatusLabel(payment.status)}</p>
      {payment.status === 'pending' ? (
        <>
          <p>This is a test payment. No real money moves, and no card is used.</p>
          {payment.payment_due_at ? <p>Pay before {formatIst(payment.payment_due_at)}.</p> : null}
          <FakeCheckoutForm
            paymentId={payment.payment_id}
            amountLabel={formatInr(payment.amount_inr)}
          />
        </>
      ) : null}
      <p>
        <Link href="/dashboard/client/bookings">Back to My bookings</Link>
      </p>
    </main>
  );
}
