const mongoose = require('mongoose');

const cartSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            unique: true,
        },
        products: [
            {
                productId: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'Product',
                    required: true,
                },
                size: {
                    type: String,
                    required: true,
                },
                stock: {
                    type: Number,
                    default: 1,
                },
                price: {
                    type: Number,
                    required: true,
                    min: 0,
                },
                offerPrice: {
                    type: Number,
                    min: 0,
                },
                // Percentage off the list price.
                discount: {
                    type: Number,
                    default: function () {
                        if (!this.price || this.offerPrice == null) return 0;
                        return (
                            ((this.price - this.offerPrice) / this.price) * 100
                        );
                    },
                },
                // Can drop to 0 when the size runs out of stock.
                quantity: {
                    type: Number,
                    required: true,
                    min: [0, 'Quantity cannot be negative'],
                },
                totalProductPrice: {
                    type: Number,
                    required: true,
                    default: function () {
                        return (this.offerPrice ?? this.price) * this.quantity;
                    },
                },
            },
        ],
        totalCartPrice: {
            type: Number,
            required: true,
            default: 0,
        },
    },
    {
        timestamps: true,
    },
);

// Item totals include offer discounts that the controllers work out, so only the cart total is derived here.
// This runs on save() only: code that changes products with findOneAndUpdate must update totalCartPrice itself.
cartSchema.pre('save', function () {
    this.totalCartPrice = this.products.reduce(
        (acc, item) => acc + (item.totalProductPrice || 0),
        0,
    );
});

const Cart = mongoose.model('Cart', cartSchema);

module.exports = Cart;
