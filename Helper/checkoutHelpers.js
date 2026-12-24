// Prices and stock for checkout. Prices come from the products as they are
// now, never from the browser or from the prices the cart stored when an
// item was added. The checkout page (getCheckoutCartItems) and placing the
// order (createOrder) both use these, so they show and charge the same.
const mongoose = require('mongoose');
const Product = require('../model/Product');
const Cart = require('../model/cart');
// Registered for populate('category') and populate('offer').
require('../model/Category');
require('../model/Offer');
const { HttpError } = require('../utils/transaction');
const { roundMoney } = require('./salesRules');

const SHIPPING_FEE = 0;
// Cash on delivery only for orders up to this many rupees.
const COD_LIMIT = 1200;
const MAX_LINES = 50;

// One unit's price: the product's offer price less its offer's percentage.
// The storefront shows the same (finalPrice in shop/productDisplay.js).
const unitPriceOf = (product) => {
    const base = Number(product.offerPrice) || 0;
    const percent = Number(product.offer?.offer_value) || 0;
    return roundMoney(base - (base * percent) / 100);
};

const lineTotalOf = (product, quantity) =>
    roundMoney(unitPriceOf(product) * quantity);

const findOrderableProduct = (productId) =>
    Product.findById(productId)
        .populate('category', 'is_active')
        .populate('offer', 'offer_value');

// Unlisted products, and products in an unlisted category, can't be ordered.
const isOrderable = (product) =>
    Boolean(product?.is_active && product.category?.is_active);

// Prices what the customer asked for: items = [{ productId, size, quantity }].
// Returns { lines, subtotal, productSavings }; each line is
// { product, size, quantity, unitPrice, total }.
// Throws HttpError when an item can't be bought as asked.
const priceItems = async (items) => {
    if (!Array.isArray(items) || items.length === 0) {
        throw new HttpError(400, 'Your cart is empty');
    }
    if (items.length > MAX_LINES) {
        throw new HttpError(400, 'Too many items in one order');
    }

    const seen = new Set();
    const lines = [];
    for (const item of items) {
        const productId = String(item?.productId ?? '');
        const size = typeof item?.size === 'string' ? item.size : '';
        const quantity = Number(item?.quantity);
        const key = `${productId}:${size}`;
        if (
            !mongoose.isValidObjectId(productId) ||
            !size ||
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            seen.has(key)
        ) {
            throw new HttpError(400, 'Your order has an invalid item');
        }
        seen.add(key);

        const product = await findOrderableProduct(productId);
        if (!isOrderable(product)) {
            throw new HttpError(
                400,
                `${product?.name ?? 'A product in your cart'} is no longer available.`,
            );
        }
        const sizeData = product.sizes.find((s) => s.size === size);
        if (!sizeData || sizeData.stock < quantity) {
            throw new HttpError(
                409,
                `Currently, the quantity of ${product.name} for size ${size} is out of stock!`,
            );
        }

        lines.push({
            product,
            size,
            quantity,
            unitPrice: unitPriceOf(product),
            listPrice: Number(product.price) || 0,
            total: lineTotalOf(product, quantity),
        });
    }

    const subtotal = roundMoney(lines.reduce((sum, l) => sum + l.total, 0));
    const productSavings = roundMoney(
        lines.reduce(
            (sum, l) =>
                sum + Math.max(0, l.listPrice - l.unitPrice) * l.quantity,
            0,
        ),
    );
    return { lines, subtotal, productSavings };
};

// Takes each line's quantity from its size's stock, only while enough is
// left. Call inside the order's transaction: a sold-out size rolls it back.
const takeStock = async (lines) => {
    for (const line of lines) {
        const taken = await Product.updateOne(
            {
                _id: line.product._id,
                sizes: {
                    $elemMatch: {
                        size: line.size,
                        stock: { $gte: line.quantity },
                    },
                },
            },
            {
                $inc: {
                    'sizes.$.stock': -line.quantity,
                    totalStock: -line.quantity,
                },
            },
        );
        if (taken.modifiedCount !== 1) {
            throw new HttpError(
                409,
                `Currently, the quantity of ${line.product.name} for size ${line.size} is out of stock!`,
            );
        }
    }
};

// Removes the ordered lines from the customer's cart and updates its total.
const removeFromCart = async (userId, lines) => {
    const cart = await Cart.findOneAndUpdate(
        { userId },
        {
            $pull: {
                products: {
                    $or: lines.map((line) => ({
                        productId: line.product._id,
                        size: line.size,
                    })),
                },
            },
        },
        { returnDocument: 'after' },
    );
    if (cart) {
        const totalCartPrice = cart.products.reduce(
            (total, item) => total + item.totalProductPrice,
            0,
        );
        await Cart.updateOne({ userId }, { totalCartPrice });
    }
};

module.exports = {
    SHIPPING_FEE,
    COD_LIMIT,
    unitPriceOf,
    lineTotalOf,
    isOrderable,
    findOrderableProduct,
    priceItems,
    takeStock,
    removeFromCart,
};
