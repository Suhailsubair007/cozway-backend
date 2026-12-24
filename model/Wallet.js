const mongoose = require('mongoose');

const walletSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            unique: true,
        },
        balance: {
            type: Number,
            required: true,
            default: 0,
            min: [0, 'Wallet balance cannot be negative'],
        },
        transactions: [
            {
                order_id: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'Order',
                },
                // Money added through Razorpay: the payment that brought it.
                payment_id: {
                    type: String,
                },
                transaction_date: {
                    type: Date,
                    required: true,
                    default: Date.now,
                },
                transaction_type: {
                    type: String,
                    enum: ['debit', 'credit'],
                    required: true,
                },
                transaction_status: {
                    type: String,
                    enum: ['pending', 'completed', 'failed'],
                    required: true,
                },
                // Always positive; transaction_type says which way the money moved.
                amount: {
                    type: Number,
                    required: true,
                    min: [0, 'Transaction amount cannot be negative'],
                },
            },
        ],
    },
    { timestamps: true },
);

const Wallet = mongoose.model('Wallet', walletSchema);

module.exports = Wallet;
