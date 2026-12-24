const mongoose = require('mongoose');

// One Razorpay order: what the customer is paying for and whether the money
// arrived. The server creates it, with the amount it worked out, before
// Checkout opens. Only the server marks it paid, after Razorpay confirms the
// payment (see Helper/paymentHelpers.js).
const paymentSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
        // order: pays for an order placed with RazorPay.
        // wallet_topup: adds money to the customer's wallet.
        purpose: {
            type: String,
            enum: ['order', 'wallet_topup'],
            required: true,
        },
        order: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Order',
            default: null,
        },
        // In paise, as Razorpay counts it.
        amount: {
            type: Number,
            required: true,
            min: [100, 'Razorpay payments are at least ₹1'],
            validate: {
                validator: Number.isInteger,
                message: 'Amount must be a whole number of paise',
            },
        },
        currency: {
            type: String,
            default: 'INR',
        },
        razorpay_order_id: {
            type: String,
            required: true,
            unique: true,
        },
        // The payment that paid it.
        razorpay_payment_id: {
            type: String,
            default: null,
        },
        // created: waiting for the customer.
        // failed: their last attempt failed; they can try again.
        // paid: money received, and the order or wallet updated.
        // expired: not paid in time; an order's items were cancelled.
        status: {
            type: String,
            enum: ['created', 'failed', 'paid', 'expired'],
            default: 'created',
        },
        // upi, card, netbanking, wallet... from Razorpay.
        method: {
            type: String,
            default: null,
        },
        failure_reason: {
            type: String,
            default: null,
        },
        // After this, jobs/paymentExpiryJob.js asks Razorpay one last time,
        // then expires the payment. Moved on when the customer tries again.
        expires_at: {
            type: Date,
            required: true,
        },
        paid_at: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true },
);

// The expiry job: open payments whose time is up.
paymentSchema.index({ status: 1, expires_at: 1 });
// One Razorpay order per shop order, so an order can't be paid twice.
paymentSchema.index(
    { order: 1 },
    { unique: true, partialFilterExpression: { purpose: 'order' } },
);

const Payment = mongoose.model('Payment', paymentSchema);

module.exports = Payment;
