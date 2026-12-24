// Admin view of Razorpay payments (order payments and wallet top-ups): the
// list, the numbers at the top of the page, whether Razorpay is set up, one
// payment with Razorpay's own record of each attempt, and "Check with
// Razorpay" for a customer who says they paid. Amounts sent from here are in
// rupees; the Payment model keeps paise.
const mongoose = require('mongoose');
const env = require('../../config/env');
const razorpay = require('../../services/razorpay');
const Payment = require('../../model/Payment');
const Order = require('../../model/order');
const User = require('../../model/User');
const WebhookEvent = require('../../model/WebhookEvent');
const {
    OPEN_STATUSES,
    reconcilePayment,
} = require('../../Helper/paymentHelpers');

const STATUSES = ['created', 'failed', 'paid', 'expired'];
const PURPOSES = ['order', 'wallet_topup'];
const DAY_MS = 24 * 60 * 60 * 1000;
const SUMMARY_DAYS = 30;

const toRupees = (paise) => (Number(paise) || 0) / 100;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toAdminPayment = (payment) => ({
    _id: payment._id,
    purpose: payment.purpose,
    status: payment.status,
    amount: toRupees(payment.amount),
    currency: payment.currency,
    razorpay_order_id: payment.razorpay_order_id,
    razorpay_payment_id: payment.razorpay_payment_id,
    method: payment.method,
    failure_reason: payment.failure_reason,
    expires_at: payment.expires_at,
    paid_at: payment.paid_at,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
    user: payment.user ?? null,
    order: payment.order ?? null,
});

// The search box takes a Razorpay order id (order_…), payment id (pay_…),
// our order number (COZ…), or part of a customer's name or email.
const searchFilter = async (query) => {
    const text = String(query || '').trim();
    if (!text) return {};
    if (/^order_/i.test(text)) return { razorpay_order_id: text };
    if (/^pay_/i.test(text)) return { razorpay_payment_id: text };
    if (/^COZ\d+$/i.test(text)) {
        const order = await Order.findOne({ order_id: text.toUpperCase() })
            .select('_id')
            .lean();
        return { order: order?._id ?? null, purpose: 'order' };
    }
    const pattern = new RegExp(escapeRegex(text), 'i');
    const users = await User.find({
        $or: [{ name: pattern }, { email: pattern }],
    })
        .select('_id')
        .limit(200)
        .lean();
    return { user: { $in: users.map((user) => user._id) } };
};

// GET /admin/payments?page&limit&status&purpose&q
const getPayments = async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(
            Math.max(parseInt(req.query.limit) || 10, 1),
            100,
        );

        const filter = await searchFilter(req.query.q);
        if (STATUSES.includes(req.query.status)) {
            filter.status = req.query.status;
        }
        if (PURPOSES.includes(req.query.purpose)) {
            filter.purpose = req.query.purpose;
        }

        const [total, payments] = await Promise.all([
            Payment.countDocuments(filter),
            Payment.find(filter)
                .sort({ createdAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .populate('user', 'name email')
                .populate('order', 'order_id payment_status')
                .lean(),
        ]);

        res.status(200).json({
            payments: payments.map(toAdminPayment),
            total,
            totalPages: Math.max(Math.ceil(total / limit), 1),
        });
    } catch (error) {
        console.error('Error fetching payments:', error);
        res.status(500).json({ message: 'Failed to load payments' });
    }
};

// Test or live keys, without showing the whole key id.
const razorpaySetup = async (req) => {
    const { keyId, webhookSecret, paymentWindowMs } = env.razorpay;
    const mode = !razorpay.isConfigured()
        ? 'off'
        : keyId.startsWith('rzp_live_')
          ? 'live'
          : 'test';
    const [lastWebhook, webhooksLastDay] = await Promise.all([
        WebhookEvent.findOne().sort({ received_at: -1 }).lean(),
        WebhookEvent.countDocuments({
            received_at: { $gte: new Date(Date.now() - DAY_MS) },
        }),
    ]);
    return {
        mode,
        keyId: keyId ? `${keyId.slice(0, 12)}…${keyId.slice(-4)}` : null,
        webhookSecretSet: Boolean(webhookSecret),
        // What to enter in the Razorpay Dashboard. Behind a proxy this needs
        // TRUST_PROXY so the protocol is https.
        webhookUrl: `${req.protocol}://${req.get('host')}/api/payments/razorpay/webhook`,
        lastWebhook: lastWebhook
            ? {
                  event: lastWebhook.event,
                  result: lastWebhook.result,
                  received_at: lastWebhook.received_at,
              }
            : null,
        webhooksLastDay,
        paymentWindowMinutes: Math.round(paymentWindowMs / 60000),
    };
};

// GET /admin/payments/summary
const getPaymentSummary = async (req, res) => {
    try {
        const now = new Date();
        const since = new Date(now.getTime() - SUMMARY_DAYS * DAY_MS);

        const [collected, methods, waiting, expired, setup] = await Promise.all(
            [
                Payment.aggregate([
                    { $match: { status: 'paid', paid_at: { $gte: since } } },
                    {
                        $group: {
                            _id: '$purpose',
                            amount: { $sum: '$amount' },
                            count: { $sum: 1 },
                        },
                    },
                ]),
                Payment.aggregate([
                    { $match: { status: 'paid', paid_at: { $gte: since } } },
                    {
                        $group: {
                            _id: { $ifNull: ['$method', 'unknown'] },
                            amount: { $sum: '$amount' },
                            count: { $sum: 1 },
                        },
                    },
                    { $sort: { count: -1 } },
                ]),
                Payment.aggregate([
                    {
                        $match: {
                            status: { $in: OPEN_STATUSES },
                            expires_at: { $gt: now },
                        },
                    },
                    {
                        $group: {
                            _id: null,
                            amount: { $sum: '$amount' },
                            count: { $sum: 1 },
                        },
                    },
                ]),
                Payment.countDocuments({
                    status: 'expired',
                    updatedAt: { $gte: since },
                }),
                razorpaySetup(req),
            ],
        );

        const byPurpose = (purpose) => {
            const row = collected.find((r) => r._id === purpose);
            return { amount: toRupees(row?.amount), count: row?.count ?? 0 };
        };
        const orders = byPurpose('order');
        const topups = byPurpose('wallet_topup');

        res.status(200).json({
            days: SUMMARY_DAYS,
            collected: {
                amount: orders.amount + topups.amount,
                count: orders.count + topups.count,
                orders,
                walletTopups: topups,
            },
            waiting: {
                amount: toRupees(waiting[0]?.amount),
                count: waiting[0]?.count ?? 0,
            },
            expired: { count: expired },
            methods: methods.map((m) => ({
                method: m._id,
                amount: toRupees(m.amount),
                count: m.count,
            })),
            setup,
        });
    } catch (error) {
        console.error('Error fetching payment summary:', error);
        res.status(500).json({ message: 'Failed to load the payment summary' });
    }
};

// Razorpay's record of one attempt, in the shape the admin page shows.
const toAttempt = (p) => ({
    id: p.id,
    status: p.status,
    method: p.method,
    amount: toRupees(p.amount),
    created_at: p.created_at ? new Date(p.created_at * 1000) : null,
    captured: Boolean(p.captured),
    // Where it came from: a UPI id, a bank, a wallet app.
    via: p.vpa || p.bank || p.wallet || null,
    fee: p.fee == null ? null : toRupees(p.fee),
    amount_refunded: toRupees(p.amount_refunded),
    refund_status: p.refund_status ?? null,
    error_description: p.error_description ?? null,
    error_reason: p.error_reason ?? null,
});

const findPayment = (paymentId) =>
    mongoose.isValidObjectId(paymentId)
        ? Payment.findById(paymentId)
              .populate('user', 'name email phone')
              .populate(
                  'order',
                  'order_id payment_status total_price_with_discount placed_at order_items.order_status',
              )
              .lean()
        : null;

// GET /admin/payments/:paymentId
// The payment, Razorpay's live record of every attempt (when Razorpay can be
// reached), and the webhooks received for it.
const getPaymentById = async (req, res) => {
    try {
        const payment = await findPayment(req.params.paymentId);
        if (!payment) {
            return res.status(404).json({ message: 'Payment not found' });
        }

        let attempts = null;
        let attemptsError = null;
        try {
            const { items = [] } = await razorpay.fetchOrderPayments(
                payment.razorpay_order_id,
            );
            attempts = items.map(toAttempt);
        } catch (err) {
            attemptsError = `Couldn't load attempts from Razorpay: ${err.message}`;
        }

        const webhooks = await WebhookEvent.find({
            razorpay_order_id: payment.razorpay_order_id,
        })
            .sort({ received_at: -1 })
            .limit(50)
            .lean();

        res.status(200).json({
            payment: toAdminPayment(payment),
            attempts,
            attemptsError,
            webhooks,
            mode: env.razorpay.keyId.startsWith('rzp_live_') ? 'live' : 'test',
        });
    } catch (error) {
        console.error('Error fetching payment:', error);
        res.status(500).json({ message: 'Failed to load the payment' });
    }
};

const SYNC_MESSAGES = {
    none: 'Razorpay has no successful payment for this order. Nothing changed.',
    paid: 'Razorpay confirms a captured payment. It is applied.',
    already: 'This payment was already applied. Nothing changed.',
    mismatch:
        "Razorpay's amount doesn't match this payment, so it wasn't applied. Check it in the Razorpay Dashboard.",
    authorized:
        "The payment is authorized but couldn't be captured yet. Try again in a few minutes.",
};

// POST /admin/payments/:paymentId/sync
// Asks Razorpay now and applies a captured payment, exactly as the webhook
// would. Safe to repeat: a payment is only ever applied once.
const syncPayment = async (req, res) => {
    try {
        if (!razorpay.isConfigured()) {
            return res
                .status(503)
                .json({ message: 'Razorpay keys are not set on the server' });
        }
        const payment = mongoose.isValidObjectId(req.params.paymentId)
            ? await Payment.findById(req.params.paymentId)
            : null;
        if (!payment) {
            return res.status(404).json({ message: 'Payment not found' });
        }

        const wasPaid = payment.status === 'paid';
        let outcome;
        try {
            outcome = (await reconcilePayment(payment)) ?? 'none';
        } catch (err) {
            return res.status(502).json({
                message: `Couldn't reach Razorpay: ${err.message}`,
            });
        }
        if (outcome === 'paid' && wasPaid) outcome = 'already';

        const updated = await findPayment(payment._id);
        res.status(200).json({
            outcome,
            message:
                SYNC_MESSAGES[outcome] ??
                `Razorpay reports this payment as ${outcome}.`,
            payment: toAdminPayment(updated),
        });
    } catch (error) {
        console.error('Error checking payment with Razorpay:', error);
        res.status(500).json({ message: 'Failed to check the payment' });
    }
};

module.exports = {
    getPayments,
    getPaymentSummary,
    getPaymentById,
    syncPayment,
};
