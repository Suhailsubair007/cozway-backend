// Razorpay payments for customers: "Pay now" on an unpaid order, adding
// money to the wallet, and checking Checkout's success callback. Placing an
// order with RazorPay starts its payment in orderController.createOrder.
// How payments are confirmed: Helper/paymentHelpers.js.
const crypto = require('crypto');
const Order = require('../../model/order');
const Payment = require('../../model/Payment');
const Wallet = require('../../model/Wallet');
const razorpay = require('../../services/razorpay');
const { isAwaitingOnlinePayment } = require('../../Helper/orderHelpers');
const {
    OPEN_STATUSES,
    toPaise,
    paymentDeadline,
    newPayment,
    checkoutOptions,
    settlePaymentDetailed,
} = require('../../Helper/paymentHelpers');
const { HttpError } = require('../../utils/transaction');
const { logPayment, logSettlement } = require('../../utils/paymentLog');

// Rupees per top-up; the wallet page says the same.
const WALLET_TOPUP_MIN = 1;
const WALLET_TOPUP_MAX = 1000;

const NOT_AVAILABLE =
    'Online payment is not available right now. Please try again later.';

const sendError = (res, error, what) => {
    if (error instanceof HttpError) {
        return res
            .status(error.status)
            .json({ success: false, message: error.message });
    }
    console.error(`${what}:`, error);
    return res.status(500).json({ success: false, message: 'Server error' });
};

// Asks Razorpay for an order; a failure there is a 502 for the customer.
const createRazorpayOrder = async (params) => {
    try {
        return await razorpay.createOrder(params);
    } catch (err) {
        console.error('Razorpay order creation failed:', err.message);
        throw new HttpError(
            502,
            "Couldn't start the payment. Please try again.",
        );
    }
};

// POST /users/payments/razorpay/order/:orderId
// "Pay now" for a RazorPay order that isn't paid yet. Reuses its Razorpay
// order (Razorpay allows any number of attempts until one succeeds) and
// gives the customer a full payment window from now.
const startOrderPayment = async (req, res) => {
    try {
        if (!razorpay.isConfigured()) throw new HttpError(503, NOT_AVAILABLE);

        const order = await Order.findById(req.params.orderId);
        if (!order || req.user !== String(order.userId)) {
            throw new HttpError(404, 'Order not found');
        }
        if (order.payment_status === 'Paid') {
            throw new HttpError(409, 'This order is already paid');
        }
        if (!isAwaitingOnlinePayment(order)) {
            throw new HttpError(409, 'This order has nothing to pay online');
        }
        if (
            !order.order_items.some((item) => item.order_status === 'pending')
        ) {
            throw new HttpError(409, 'This order was cancelled');
        }

        let payment = await Payment.findOne({
            order: order._id,
            purpose: 'order',
        }).sort({ createdAt: -1 });

        if (payment?.status === 'paid') {
            throw new HttpError(409, 'This order is already paid');
        }
        if (payment?.status === 'expired') {
            throw new HttpError(
                409,
                'The time to pay for this order has run out',
            );
        }

        if (payment) {
            // Not cancelled by the expiry job while the customer is paying.
            payment = await Payment.findOneAndUpdate(
                { _id: payment._id, status: { $in: OPEN_STATUSES } },
                { $max: { expires_at: paymentDeadline() } },
                { returnDocument: 'after' },
            );
            if (!payment) {
                throw new HttpError(
                    409,
                    'This order was just updated. Refresh and try again.',
                );
            }
        } else {
            // Placed before payments were started by the server: it has no
            // Razorpay order yet.
            const razorpayOrder = await createRazorpayOrder({
                amount: toPaise(order.total_price_with_discount),
                receipt: order.order_id,
                notes: { purpose: 'order', order_id: order.order_id },
            });
            try {
                payment = await Payment.create(
                    newPayment({
                        user: order.userId,
                        purpose: 'order',
                        order: order._id,
                        razorpayOrder,
                    }),
                );
            } catch (err) {
                // Another "Pay now" for this order got there first.
                if (err.code === 11000) {
                    throw new HttpError(
                        409,
                        'Your payment is already being set up. Please try again.',
                    );
                }
                throw err;
            }
            await Order.updateOne(
                { _id: order._id },
                { $set: { razorpay_order_id: razorpayOrder.id } },
            );
        }

        res.status(200).json({
            success: true,
            payment: await checkoutOptions(payment, {
                description: `Order ${order.order_id}`,
                name: order.shipping_address?.name,
                contact: order.shipping_address?.phone,
            }),
        });
    } catch (error) {
        sendError(res, error, 'Error starting order payment');
    }
};

// POST /users/payments/razorpay/wallet  { amount } in whole rupees
// Money reaches the wallet only once Razorpay confirms the payment.
const startWalletTopup = async (req, res) => {
    try {
        if (!razorpay.isConfigured()) throw new HttpError(503, NOT_AVAILABLE);

        const amount = Number(req.body.amount);
        if (
            !Number.isInteger(amount) ||
            amount < WALLET_TOPUP_MIN ||
            amount > WALLET_TOPUP_MAX
        ) {
            throw new HttpError(
                400,
                `Enter a whole amount from ₹${WALLET_TOPUP_MIN} to ₹${WALLET_TOPUP_MAX}`,
            );
        }

        const receipt = `WAL${Date.now()}${crypto.randomInt(0, 1_000_000)}`;
        const razorpayOrder = await createRazorpayOrder({
            amount: toPaise(amount),
            receipt,
            notes: { purpose: 'wallet_topup', user: req.user },
        });
        const payment = await Payment.create(
            newPayment({
                user: req.user,
                purpose: 'wallet_topup',
                razorpayOrder,
            }),
        );

        res.status(200).json({
            success: true,
            payment: await checkoutOptions(payment, {
                description: 'Add money to wallet',
            }),
        });
    } catch (error) {
        sendError(res, error, 'Error starting wallet top-up');
    }
};

// POST /users/payments/razorpay/verify
// { razorpay_order_id, razorpay_payment_id, razorpay_signature } from
// Checkout's success handler. The signature proves Razorpay issued this
// payment for this order; Razorpay's API then says whether the money is
// captured. Answers 200 { status: 'paid' | 'failed' }, or 202
// { status: 'pending' } when Razorpay hasn't settled it yet: the webhook or
// the expiry job's check will finish it, so the customer isn't charged twice
// by paying again.
const verifyPayment = async (req, res) => {
    try {
        const {
            razorpay_order_id: orderId,
            razorpay_payment_id: paymentId,
            razorpay_signature: signature,
        } = req.body;
        if (
            typeof orderId !== 'string' ||
            typeof paymentId !== 'string' ||
            typeof signature !== 'string'
        ) {
            throw new HttpError(400, 'Missing payment details');
        }

        const payment = await Payment.findOne({
            razorpay_order_id: orderId,
            user: req.user,
        });
        if (!payment) throw new HttpError(404, 'Payment not found');

        if (
            !razorpay.isValidPaymentSignature({ orderId, paymentId, signature })
        ) {
            console.warn(`Invalid Razorpay signature for order ${orderId}`);
            throw new HttpError(400, "We couldn't verify this payment");
        }

        let outcome;
        try {
            const entity = await razorpay.fetchPayment(paymentId);
            const settled = await settlePaymentDetailed(payment, entity);
            outcome = settled.result;
            // Logging must never fail the payment.
            await logSettlement({
                via: 'checkout',
                payment,
                entity,
                ...settled,
            }).catch((err) =>
                console.error('Could not log Razorpay payment:', err.message),
            );
        } catch (err) {
            logPayment('error', {
                paymentId,
                via: 'checkout',
                note: `${err.message}; the webhook or the expiry check will finish it`,
            });
            outcome = 'pending';
        }
        const status = ['paid', 'failed'].includes(outcome)
            ? outcome
            : 'pending';

        const body = { success: true, status, purpose: payment.purpose };
        if (payment.purpose === 'order') {
            body.order = await Order.findById(payment.order);
        } else {
            body.wallet = await Wallet.findOne({ user: payment.user });
        }
        res.status(status === 'pending' ? 202 : 200).json(body);
    } catch (error) {
        sendError(res, error, 'Error verifying payment');
    }
};

module.exports = {
    startOrderPayment,
    startWalletTopup,
    verifyPayment,
};
