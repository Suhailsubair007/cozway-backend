// Unpaid Razorpay payments whose time is up (PAYMENT_WINDOW). Each one is
// checked with Razorpay first: if it was paid after all (the callback and
// the webhook never arrived), it is applied. Otherwise it expires, and an
// order's items are cancelled so their stock goes back on sale.
// Safe to run on several servers at once.
const Payment = require('../model/Payment');
const razorpay = require('../services/razorpay');
const {
    OPEN_STATUSES,
    reconcilePayment,
    expirePayment,
} = require('../Helper/paymentHelpers');

const CHECK_EVERY_MS = 60 * 1000;
const BATCH_SIZE = 25;

async function expireUnpaidPayments(now = new Date()) {
    if (!razorpay.isConfigured()) return 0;

    const due = await Payment.find({
        status: { $in: OPEN_STATUSES },
        expires_at: { $lte: now },
    })
        .sort({ expires_at: 1 })
        .limit(BATCH_SIZE);

    let expired = 0;
    for (const payment of due) {
        try {
            const outcome = await reconcilePayment(payment);
            if (outcome === 'paid') {
                console.log(
                    `Payment for Razorpay order ${payment.razorpay_order_id} found on Razorpay and applied`,
                );
                continue;
            }
            // Authorized but not captured yet, or doesn't match: look again
            // next time rather than cancel something that may be paid.
            if (outcome !== null && outcome !== 'failed') continue;

            await expirePayment(payment);
            expired += 1;
        } catch (err) {
            // Razorpay unreachable: never expire what we couldn't check.
            console.error(
                `Couldn't check Razorpay order ${payment.razorpay_order_id}; will retry:`,
                err.message,
            );
        }
    }
    if (expired > 0) {
        console.log(`Expired ${expired} unpaid Razorpay payment(s)`);
    }
    return expired;
}

let running = false;

async function runSafely() {
    if (running) return;
    running = true;
    try {
        await expireUnpaidPayments();
    } catch (err) {
        console.error('Payment expiry job failed:', err);
    } finally {
        running = false;
    }
}

// Call once the database is connected.
function startPaymentExpiryJob() {
    const timer = setInterval(runSafely, CHECK_EVERY_MS);
    timer.unref();
    return runSafely();
}

module.exports = { startPaymentExpiryJob, expireUnpaidPayments };
