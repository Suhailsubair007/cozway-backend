const mongoose = require('mongoose');

const productSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
        },
        description: {
            type: String,
            required: true,
        },
        price: {
            type: Number,
            required: true,
            min: [0, 'Price cannot be negative'],
        },
        offerPrice: {
            type: Number,
            required: true,
            min: [0, 'Offer price cannot be negative'],
        },
        offer: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Offer',
            default: null,
        },
        category: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Category',
            required: true,
        },
        fit: {
            type: String,
            enum: ['Slim Fit', 'Regular Fit', 'Loose Fit'],
            required: true,
        },
        sleeve: {
            type: String,
            enum: ['Full Sleeve', 'Half Sleeve', 'Elbow Sleeve'],
            required: true,
        },
        sizes: [
            {
                size: { type: String, required: true },
                stock: {
                    type: Number,
                    required: true,
                    min: [0, 'Stock cannot be negative'],
                },
            },
        ],
        totalStock: {
            type: Number,
            required: true,
            min: [0, 'Stock cannot be negative'],
        },
        images: [
            {
                type: String,
                required: true,
            },
        ],
        is_active: {
            type: Boolean,
            default: true,
        },
    },
    { timestamps: true },
);

// Shop listing: active products, newest first.
productSchema.index({ is_active: 1, createdAt: -1 });
// Category pages and category offers.
productSchema.index({ category: 1, is_active: 1 });

module.exports = mongoose.model('Product', productSchema);
