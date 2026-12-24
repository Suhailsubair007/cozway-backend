// Razorpay payments, from asking Razorpay for an order to applying the money.
// The browser is never believed about money: the server sets the amount, and
// a payment counts only once Razorpay itself says it is captured.
//
// A payment can be confirmed three ways, and all three end in settlePayment():
//   1. Checkout's success callback: POST /api/users/payments/razorpay/verify
//      checks Razorpay's signature, then fetches the payment from Razorpay.
//   2. Razorpay's webhook: POST /api/payments/razorpay/webhook, signed with
//      the webhook secret. Arrives even if the customer closed the tab.
//   3. jobs/paymentExpiryJob.js asks Razorpay before expiring a payment, in
//      case 1 and 2 never arrived.
// settlePayment() is idempotent, so any of them can run any number of times,
// in any order, at the same time.
const env = require('../config/env');
const razorpay = require('../services/razorpay');
const Payment = require('../model/Payment');
const Order = require('../model/order');
const User = require('../model/User');
const Wallet = require('../model/Wallet');
const { runInTransaction } = require('../utils/transaction');
const {
    getRefundAmount,
    restockItem,
    refundToWallet,
} = require('./orderHelpers');
const { releaseCouponUse } = require('./couponHelpers');

// Payments the customer can still pay.
const OPEN_STATUSES = ['created', 'failed'];

const toPaise = (rupees) => Math.round(rupees * 100);

const paymentDeadline = () =>
    new Date(Date.now() + env.razorpay.paymentWindowMs);

// The Payment to save for a Razorpay order, inside the same transaction as
// what it pays for. Create the Razorpay order (a network call) before it.
const newPayment = ({ user, purpose, order = null, razorpayOrder }) => ({
    user,
    purpose,
    order,
    amount: razorpayOrder.amount,
    currency: razorpayOrder.currency,
    razorpay_order_id: razorpayOrder.id,
    expires_at: paymentDeadline(),
});

// What the browser needs to open Razorpay Checkout. Public values only: the
// amount is shown, but Razorpay takes it from the order, not from here.
const checkoutOptions = async (
    payment,
    { description, name, contact } = {},
) => {
    const user = await User.findById(payment.user)
        .select('name email phone')
        .lean();
    return {
        key: env.razorpay.keyId,
        order_id: payment.razorpay_order_id,
        amount: payment.amount,
        currency: payment.currency,
        name: env.storeName,
        description,
        prefill: {
            name: name || user?.name || '',
            email: user?.email || '',
            contact: contact || user?.phone || '',
        },
        expires_at: payment.expires_at,
    };
};

// The order is paid. Items cancelled while it was unpaid (by the customer,
// the admin or the expiry job) weren't refunded then, because nothing had
// been paid; the full amount has now arrived, so they go to the wallet.
const markOrderPaid = async (orderId, razorpayPayment) => {
    const order = await Order.findOneAndUpdate(
        { _id: orderId, payment_status: { $in: ['Pending', 'Failed'] } },
        {
            $set: {
                payment_status: 'Paid',
                razorpay_payment_id: razorpayPayment.id,
                paid_at: new Date(),
            },
        },
        { returnDocument: 'after' },
    );
    if (!order) {
        console.error(
            `Razorpay payment ${razorpayPayment.id} arrived for order ${orderId}, which isn't waiting for a payment. Check it in the Razorpay Dashboard.`,
        );
        return;
    }

    const cancelled = order.order_items.filter(
        (item) => item.order_status === 'cancelled',
    );
    if (cancelled.length === 0) return;
    const refund =
        cancelled.length === order.order_items.length
            ? order.total_price_with_discount // nothing will ship
            : cancelled.reduce(
                  (sum, item) => sum + getRefundAmount(order, item),
                  0,
              );
    if (refund > 0) {
        await refundToWallet(order, refund);
    }
};

const creditWalletTopup = (payment, razorpayPayment) => {
    const amount = payment.amount / 100;
    return Wallet.updateOne(
        { user: payment.user },
        {
            $inc: { balance: amount },
            $push: {
                transactions: {
                    transaction_date: new Date(),
                    transaction_type: 'credit',
                    transaction_status: 'completed',
                    amount,
                    payment_id: razorpayPayment.id,
                },
            },
        },
        { upsert: true },
    );
};

// Marks the Payment paid and applies it (order paid, or wallet credited) in
// one transaction. Only the first call for a Payment changes anything.
const applyCapturedPayment = async (payment, razorpayPayment) => {
    const applied = await runInTransaction(async () => {
        const marked = await Payment.updateOne(
            { _id: payment._id, status: { $ne: 'paid' } },
            {
                $set: {
                    status: 'paid',
                    razorpay_payment_id: razorpayPayment.id,
                    method: razorpayPayment.method ?? null,
                    failure_reason: null,
                    paid_at: new Date(),
                },
            },
        );
        if (marked.modifiedCount !== 1) return false;

        if (payment.purpose === 'order') {
            await markOrderPaid(payment.order, razorpayPayment);
        } else {
            await creditWalletTopup(payment, razorpayPayment);
        }
        return true;
    });

    if (!applied) {
        // Razorpay lets one order be paid once, but a slow UPI or bank
        // payment can still land twice. Only the first one was applied.
        const current = await Payment.findById(payment._id)
            .select('razorpay_payment_id')
            .lean();
        if (
            current?.razorpay_payment_id &&
            current.razorpay_payment_id !== razorpayPayment.id
        ) {
            console.warn(
                `Razorpay order ${payment.razorpay_order_id} was paid twice: ` +
                    `${current.razorpay_payment_id} was applied, ${razorpayPayment.id} was not. ` +
                    `Refund ${razorpayPayment.id} from the Razorpay Dashboard.`,
            );
        }
    }
    return applied;
};

// A payment attempt failed. The customer can try again (Checkout offers it,
// and "Pay now" on the order), so nothing is cancelled here.
const recordFailedAttempt = (payment, razorpayPayment) =>
    runInTransaction(async () => {
        const changed = await Payment.updateOne(
            { _id: payment._id, status: { $in: OPEN_STATUSES } },
            {
                $set: {
                    status: 'failed',
                    method: razorpayPayment.method ?? null,
                    failure_reason:
                        razorpayPayment.error_description || 'Payment failed',
                },
            },
        );
        if (changed.modifiedCount === 1 && payment.purpose === 'order') {
            await Order.updateOne(
                { _id: payment.order, payment_status: 'Pending' },
                { $set: { payment_status: 'Failed' } },
            );
        }
    });

// Captures an authorized payment, for accounts without automatic capture.
const capture = async (payment, razorpayPayment) => {
    try {
        return await razorpay.capturePayment(
            razorpayPayment.id,
            payment.amount,
            payment.currency,
        );
    } catch (err) {
        // Already captured (automatic capture, or the webhook and the
        // callback racing): read where it stands now.
        if (err.status === 400)
            return razorpay.fetchPayment(razorpayPayment.id);
        throw err;
    }
};

// Brings a Payment in line with a payment Razorpay reports for its order
// (fetched from the API, or in a verified webhook). result is 'paid',
// 'failed', 'mismatch', or Razorpay's status when there is nothing to do yet.
// newlyPaid says whether this call is the one that recorded the payment as
// paid (false when an earlier call already had): Razorpay sends several
// events for one payment, and the webhook's log tells them apart.
const settlePaymentDetailed = async (payment, razorpayPayment) => {
    if (razorpayPayment.order_id !== payment.razorpay_order_id) {
        throw new Error(
            `Razorpay payment ${razorpayPayment.id} is not for order ${payment.razorpay_order_id}`,
        );
    }
    if (
        razorpayPayment.amount !== payment.amount ||
        razorpayPayment.currency !== payment.currency
    ) {
        console.error(
            `Razorpay payment ${razorpayPayment.id} is ${razorpayPayment.amount} ${razorpayPayment.currency}, ` +
                `but order ${payment.razorpay_order_id} is ${payment.amount} ${payment.currency}. Not applied.`,
        );
        return { result: 'mismatch', newlyPaid: false };
    }

    let current = razorpayPayment;
    if (current.status === 'authorized') {
        current = await capture(payment, current);
    }
    if (current.status === 'captured') {
        const applied = await applyCapturedPayment(payment, current);
        return { result: 'paid', newlyPaid: applied };
    }
    if (current.status === 'failed') {
        await recordFailedAttempt(payment, current);
        return { result: 'failed', newlyPaid: false };
    }
    return { result: current.status, newlyPaid: false };
};

// settlePaymentDetailed() without newlyPaid: just the result.
const settlePayment = async (payment, razorpayPayment) =>
    (await settlePaymentDetailed(payment, razorpayPayment)).result;

// Asks Razorpay whether any attempt to pay this Payment's order went through,
// and applies it. Returns settlePayment()'s result, or null if none did.
const reconcilePayment = async (payment) => {
    const { items = [] } = await razorpay.fetchOrderPayments(
        payment.razorpay_order_id,
    );
    const paid =
        items.find((p) => p.status === 'captured') ??
        items.find((p) => p.status === 'authorized');
    return paid ? settlePayment(payment, paid) : null;
};

// Gives up on an unpaid Payment. For an order, its remaining items are
// cancelled, their stock goes back and the coupon use is returned. If the
// money still arrives later, settlePayment() applies it and refunds the
// cancelled items to the wallet.
const expirePayment = (payment) =>
    runInTransaction(async () => {
        const closed = await Payment.updateOne(
            { _id: payment._id, status: { $in: OPEN_STATUSES } },
            { $set: { status: 'expired' } },
        );
        if (closed.modifiedCount !== 1 || payment.purpose !== 'order') return;

        const order = await Order.findOne({
            _id: payment.order,
            payment_method: 'RazorPay',
            payment_status: { $in: ['Pending', 'Failed'] },
        });
        if (!order) return;

        const pending = order.order_items.filter(
            (item) => item.order_status === 'pending',
        );
        await Order.updateOne(
            { _id: order._id },
            {
                $set: {
                    payment_status: 'Failed',
                    'order_items.$[item].order_status': 'cancelled',
                },
            },
            { arrayFilters: [{ 'item.order_status': 'pending' }] },
        );
        for (const item of pending) {
            await restockItem(item);
        }
        if (order.coupon) {
            await releaseCouponUse(order.coupon, order.userId);
        }
    });

module.exports = {
    OPEN_STATUSES,
    toPaise,
    paymentDeadline,
    newPayment,
    checkoutOptions,
    settlePayment,
    settlePaymentDetailed,
    reconcilePayment,
    expirePayment,
};
