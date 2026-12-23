const crypto = require('crypto');
const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema(
    {
        order_id: {
            type: String,
            unique: true,
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        order_items: [
            {
                product: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'Product',
                    required: true,
                },
                selectedSize: {
                    type: String,
                    required: true,
                },
                quantity: {
                    type: Number,
                    required: true,
                },
                price: {
                    type: Number,
                    required: true,
                },
                totalProductPrice: {
                    type: Number,
                    required: true,
                },
                order_status: {
                    type: String,
                    required: true,
                    enum: [
                        'pending',
                        'shipped',
                        'delivered',
                        'cancelled',
                        'returned',
                    ],
                    default: 'pending',
                },
                return_request: {
                    is_requested: {
                        type: Boolean,
                        default: false,
                    },
                    reason: {
                        type: String,
                    },
                    comment: {
                        type: String,
                    },
                    is_approved: {
                        type: Boolean,
                        default: false,
                    },
                    is_response_send: {
                        type: Boolean,
                        default: false,
                    },
                },
            },
        ],
        total_amount: {
            type: Number,
            required: true,
            min: [0, 'Total amount cannot be negative'],
        },
        // A copy of the address at the time of ordering, so later edits to the saved address don't change it.
        shipping_address: {
            name: String,
            phone: String,
            alternatePhone: String,
            address: String,
            landmark: String,
            city: String,
            district: String,
            state: String,
            pincode: String,
        },
        payment_method: {
            type: String,
            required: true,
            enum: ['Wallet', 'Cash on Delivery', 'RazorPay'],
        },
        payment_status: {
            type: String,
            required: true,
            enum: ['Pending', 'Paid', 'Failed', 'Refunded'],
            default: 'Pending',
        },
        // Code of the coupon applied to this order, if any.
        coupon: {
            type: String,
            default: null,
        },
        total_discount: {
            type: Number,
            default: 0,
        },
        coupon_discount: {
            type: Number,
            default: 0,
        },
        total_price_with_discount: {
            type: Number,
            required: true,
            min: [0, 'Total price cannot be negative'],
        },
        shipping_fee: {
            type: Number,
            required: true,
            default: 0,
            min: [0, 'Shipping fee cannot be negative'],
        },
        placed_at: {
            type: Date,
            default: Date.now,
        },
        delivery_by: {
            type: Date,
            default: function () {
                const currentDate = new Date();
                currentDate.setDate(currentDate.getDate() + 7);
                return currentDate;
            },
        },
    },
    { timestamps: true },
);

// A user's order history, newest first.
orderSchema.index({ userId: 1, placed_at: -1 });
// Admin order list, sales report date ranges and dashboard totals.
orderSchema.index({ placed_at: -1 });

// Order number: COZ + timestamp + 6 random digits, so two orders in the same millisecond don't collide.
orderSchema.pre('save', function () {
    if (!this.order_id) {
        const random = crypto
            .randomInt(0, 1_000_000)
            .toString()
            .padStart(6, '0');
        this.order_id = `COZ${Date.now()}${random}`;
    }
});

const Order = mongoose.model('Order', orderSchema);

module.exports = Order;
