const mongoose = require('mongoose');

const KEEP_FOR_SECONDS = 90 * 24 * 60 * 60;

// Razorpay webhooks already handled, by their X-Razorpay-Event-Id. Razorpay
// can deliver an event more than once. Handling is idempotent anyway; this
// skips repeats and is a log for support. Kept 90 days.
const webhookEventSchema = new mongoose.Schema({
    event_id: {
        type: String,
        required: true,
        unique: true,
    },
    // e.g. payment.captured
    event: String,
    razorpay_order_id: String,
    razorpay_payment_id: String,
    // What it did: paid, failed, pending, ignored...
    result: String,
    received_at: {
        type: Date,
        default: Date.now,
        expires: KEEP_FOR_SECONDS,
    },
});

const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);

module.exports = WebhookEvent;
