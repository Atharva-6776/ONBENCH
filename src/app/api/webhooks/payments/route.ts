import { NextResponse } from 'next/server';
import { verifyWebhookSignature } from '../../../../lib/payments/razorpay';
import { createAdminClient } from '../../../../lib/supabase/admin';

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET ?? '';
  const signature = request.headers.get('x-razorpay-signature') ?? '';
  const rawBody = await request.text();

  if (!verifyWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const payload = JSON.parse(rawBody) as {
    event?: string;
    payload?: {
      payment?: { entity?: { order_id?: string } };
    };
  };

  if (payload.event === 'payment.captured') {
    const orderId = payload.payload?.payment?.entity?.order_id;
    if (orderId) {
      const admin = createAdminClient();
      const { error } = await admin.rpc('confirm_payment', {
        p_provider_ref: orderId,
      });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    }
  }

  return NextResponse.json({ ok: true });
}
