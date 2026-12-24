// POST /api/payments/razorpay/webhook: Razorpay tells the server about
// payments directly, server to server, so an order is marked paid even when
// the customer closes the tab before the Checkout callback reaches us.
//
// Set up in the Razorpay Dashboard (docs/PAYMENTS.md): this URL, the secret
// in RAZORPAY_WEBHOOK_SECRET, and the events below.
//
// Answers 2xx once an event is handled (or isn't ours), so Razorpay stops
// sending it; anything else makes Razorpay retry it for up to 24 hours.
const env = require('../config/env');
const razorpay = require('../services/razorpay');
const Payment = require('../model/Payment');
const WebhookEvent = require('../model/WebhookEvent');
const { settlePaymentDetailed } = require('../Helper/paymentHelpers');
const { logPayment, logSettlement } = require('../utils/paymentLog');

// All of them carry the payment (payload.payment.entity); settlePaymentDetailed()
// acts on its status: authorized (captured here if the account doesn't
// capture automatically), captured, or failed.
const HANDLED_EVENTS = new Set([
    'payment.authorized',
    'payment.captured',
    'payment.failed',
    'order.paid',
]);

const handleEvent = async (event) => {
    if (!HANDLED_EVENTS.has(event.event)) return { result: 'ignored' };

    const entity = event.payload?.payment?.entity;
    if (!entity?.id || !entity.order_id) return { result: 'ignored' };

    const ids = {
        razorpay_order_id: entity.order_id,
        razorpay_payment_id: entity.id,
    };
    // Payment links, the Dashboard and other apps on the same Razorpay
    // account send events too.
    const payment = await Payment.findOne({
        razorpay_order_id: entity.order_id,
    });
    if (!payment) return { ...ids, result: 'not_ours' };

    const { result, newlyPaid } = await settlePaymentDetailed(payment, entity);
    return { ...ids, result, payment, newlyPaid };
};

// One line in the server log for each event (utils/paymentLog.js).
const logOutcome = async (event, { result, payment, newlyPaid }) => {
    const entity = event.payload?.payment?.entity ?? {};
    const via = `webhook ${event.event}`;

    if (result === 'ignored') {
        return logPayment('skipped', {
            via,
            note: 'not an event this server acts on',
        });
    }
    if (result === 'not_ours') {
        return logPayment('skipped', {
            amount: entity.amount,
            currency: entity.currency,
            paymentId: entity.id,
            via,
            note: `not from this store (${entity.order_id})`,
        });
    }
    return logSettlement({ via, payment, entity, result, newlyPaid });
};

const razorpayWebhook = async (req, res) => {
    if (!env.razorpay.webhookSecret || !razorpay.isConfigured()) {
        logPayment('error', {
            via: 'webhook',
            note: 'RAZORPAY_WEBHOOK_SECRET or the API keys are not set; Razorpay will retry',
        });
        // Not 2xx: Razorpay keeps the event and retries once it's set.
        return res.status(503).json({ received: false });
    }

    // The raw bytes (app.js parses this route with express.raw): the
    // signature is over exactly what Razorpay sent.
    const rawBody = req.body;
    const signature = req.get('x-razorpay-signature');
    if (
        !Buffer.isBuffer(rawBody) ||
        !razorpay.isValidWebhookSignature(rawBody, signature)
    ) {
        logPayment('rejected', {
            via: 'webhook',
            note: 'missing or invalid signature (does RAZORPAY_WEBHOOK_SECRET match the Dashboard?)',
        });
        return res.status(400).json({ received: false });
    }

    let event;
    try {
        event = JSON.parse(rawBody.toString('utf8'));
    } catch {
        logPayment('rejected', { via: 'webhook', note: 'body is not JSON' });
        return res.status(400).json({ received: false });
    }

    const eventId = req.get('x-razorpay-event-id');
    if (eventId && (await WebhookEvent.exists({ event_id: eventId }))) {
        logPayment('repeat', {
            paymentId: event.payload?.payment?.entity?.id,
            via: `webhook ${event.event}`,
            note: 'event already received',
        });
        return res.status(200).json({ received: true, duplicate: true });
    }

    let outcome;
    try {
        outcome = await handleEvent(event);
    } catch (err) {
        logPayment('error', {
            paymentId: event.payload?.payment?.entity?.id,
            via: `webhook ${event.event}`,
            note: `${err.message}; Razorpay will retry`,
        });
        console.error(err);
        // Razorpay retries it; handling is idempotent.
        return res.status(500).json({ received: false });
    }

    // Logging must never fail the webhook.
    await logOutcome(event, outcome).catch((err) =>
        console.error('Could not log Razorpay webhook:', err.message),
    );

    if (eventId) {
        await WebhookEvent.create({
            event_id: eventId,
            event: event.event,
            razorpay_order_id: outcome.razorpay_order_id,
            razorpay_payment_id: outcome.razorpay_payment_id,
            result: outcome.result,
        }).catch((err) => {
            // The same event handled twice at once: fine.
            if (err.code !== 11000) {
                console.error('Could not log Razorpay webhook event:', err);
            }
        });
    }
    res.status(200).json({ received: true });
};

module.exports = { razorpayWebhook };
