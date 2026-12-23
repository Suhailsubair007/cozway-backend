const mongoose = require('mongoose');
const {
    FITS,
    SLEEVES,
    COLORS,
    FABRICS,
    PATTERNS,
    COLLARS,
    PRODUCT_LIMITS,
} = require('../utils/productOptions');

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
            enum: FITS,
            required: true,
        },
        sleeve: {
            type: String,
            enum: SLEEVES,
            required: true,
        },
        // Shirt details. The admin API requires them for new products; the
        // schema doesn't, so products saved before they existed still load
        // and save (stock updates on orders) until an admin edits them.
        color: {
            type: String,
            enum: COLORS,
        },
        fabric: {
            type: String,
            enum: FABRICS,
        },
        pattern: {
            type: String,
            enum: PATTERNS,
        },
        collar: {
            type: String,
            enum: COLLARS,
        },
        care: {
            type: String,
            trim: true,
            maxlength: PRODUCT_LIMITS.careMax,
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
