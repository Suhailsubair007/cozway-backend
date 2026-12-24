// Razorpay's REST API (https://razorpay.com/docs/api/) and its signature
// checks. Only this server holds the key secret and the webhook secret: the
// browser gets the key id and a Razorpay order id, never an amount it can
// change or a way to say a payment went through.
const crypto = require('crypto');
const env = require('../config/env');

const API_URL = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 10 * 1000;

class RazorpayError extends Error {
    // status: Razorpay's HTTP status; undefined when it couldn't be reached.
    constructor(message, { status, code } = {}) {
        super(message);
        this.name = 'RazorpayError';
        this.status = status;
        this.code = code;
    }
}

const isConfigured = () =>
    Boolean(env.razorpay.keyId && env.razorpay.keySecret);

const request = async (method, path, body) => {
    if (!isConfigured()) {
        throw new RazorpayError(
            'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not set',
        );
    }
    const credentials = Buffer.from(
        `${env.razorpay.keyId}:${env.razorpay.keySecret}`,
    ).toString('base64');

    let response;
    try {
        response = await fetch(`${API_URL}${path}`, {
            method,
            headers: {
                Authorization: `Basic ${credentials}`,
                ...(body && { 'Content-Type': 'application/json' }),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (err) {
        throw new RazorpayError(`Couldn't reach Razorpay: ${err.message}`);
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new RazorpayError(
            data.error?.description || `Razorpay answered ${response.status}`,
            { status: response.status, code: data.error?.code },
        );
    }
    return data;
};

const id = (value) => encodeURIComponent(String(value));

// amount in paise. receipt: our own reference (at most 40 characters).
// notes: up to 15 short strings, shown in the Razorpay Dashboard.
const createOrder = ({ amount, receipt, notes }) =>
    request('POST', '/orders', { amount, currency: 'INR', receipt, notes });

const fetchPayment = (paymentId) =>
    request('GET', `/payments/${id(paymentId)}`);

// Every attempt to pay a Razorpay order: { items: [payment, ...] }.
const fetchOrderPayments = (orderId) =>
    request('GET', `/orders/${id(orderId)}/payments`);

// Only for accounts that don't capture payments automatically.
const capturePayment = (paymentId, amount, currency) =>
    request('POST', `/payments/${id(paymentId)}/capture`, { amount, currency });

const hmacHex = (secret, data) =>
    crypto.createHmac('sha256', secret).update(data).digest('hex');

// Constant time, so the comparison doesn't leak how much of a guess was right.
const sameSignature = (expected, received) => {
    if (typeof received !== 'string') return false;
    const a = Buffer.from(expected);
    const b = Buffer.from(received);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Checkout hands the browser razorpay_signature =
// HMAC-SHA256(razorpay_order_id + "|" + razorpay_payment_id, key secret).
// Valid means Razorpay issued this payment for this order.
const isValidPaymentSignature = ({ orderId, paymentId, signature }) =>
    isConfigured() &&
    sameSignature(
        hmacHex(env.razorpay.keySecret, `${orderId}|${paymentId}`),
        signature,
    );

// Webhooks carry X-Razorpay-Signature = HMAC-SHA256(raw body, webhook secret).
// rawBody must be the exact bytes received, not re-serialised JSON.
const isValidWebhookSignature = (rawBody, signature) =>
    Boolean(env.razorpay.webhookSecret) &&
    sameSignature(hmacHex(env.razorpay.webhookSecret, rawBody), signature);

module.exports = {
    RazorpayError,
    isConfigured,
    createOrder,
    fetchPayment,
    fetchOrderPayments,
    capturePayment,
    isValidPaymentSignature,
    isValidWebhookSignature,
};
