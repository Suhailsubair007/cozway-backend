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
const { settlePayment } = require('../Helper/paymentHelpers');

// All of them carry the payment (payload.payment.entity); settlePayment()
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

    return { ...ids, result: await settlePayment(payment, entity) };
};

const razorpayWebhook = async (req, res) => {
    if (!env.razorpay.webhookSecret || !razorpay.isConfigured()) {
        console.error(
            'Razorpay webhook received, but RAZORPAY_WEBHOOK_SECRET or the API keys are not set',
        );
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
        console.warn('Razorpay webhook with a missing or invalid signature');
        return res.status(400).json({ received: false });
    }

    let event;
    try {
        event = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return res.status(400).json({ received: false });
    }

    const eventId = req.get('x-razorpay-event-id');
    if (eventId && (await WebhookEvent.exists({ event_id: eventId }))) {
        return res.status(200).json({ received: true, duplicate: true });
    }

    let outcome;
    try {
        outcome = await handleEvent(event);
    } catch (err) {
        console.error(`Razorpay webhook ${event.event} failed:`, err);
        // Razorpay retries it; handling is idempotent.
        return res.status(500).json({ received: false });
    }

    if (eventId) {
        await WebhookEvent.create({
            event_id: eventId,
            event: event.event,
            ...outcome,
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
