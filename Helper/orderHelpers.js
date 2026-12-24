// Shared by the admin and customer order controllers, so cancellations,
// returns and refunds follow the same rules on both sides.
const Order = require('../model/order');
const Product = require('../model/Product');
const Wallet = require('../model/Wallet');

// Updates one order item, but only if it still matches `conditions` and the
// order still matches `orderConditions`.
// Returns false when another request changed them first, so refunds and
// restocking run at most once per change.
const updateOrderItemIf = async (
    orderId,
    itemId,
    conditions,
    changes,
    orderConditions = {},
) => {
    const result = await Order.updateOne(
        {
            _id: orderId,
            ...orderConditions,
            order_items: { $elemMatch: { _id: itemId, ...conditions } },
        },
        { $set: changes },
    );
    return result.modifiedCount === 1;
};

// Whether the customer has already paid for this item, so cancelling or
// returning it must refund them. Call it before changing the item's status.
// - Wallet: the wallet is charged when the order is placed. Older wallet
//   orders were saved as Pending, so payment_status isn't checked.
// - RazorPay: only once the payment went through.
// - Cash on delivery: the cash for an item is collected when it's delivered,
//   so only delivered items are paid for. The order is marked Paid when its
//   first item is delivered, but its undelivered items still aren't paid.
const hasPaidForItem = (order, item) => {
    switch (order.payment_method) {
        case 'Wallet':
            return true;
        case 'RazorPay':
            return order.payment_status === 'Paid';
        case 'Cash on Delivery':
            return item.order_status === 'delivered';
        default:
            return false;
    }
};

// A RazorPay order whose payment hasn't arrived (Pending) or whose last
// attempt failed (Failed). It holds its stock but mustn't ship and isn't a
// sale; the customer can still pay until jobs/paymentExpiryJob.js cancels it.
const isAwaitingOnlinePayment = (order) =>
    order.payment_method === 'RazorPay' &&
    ['Pending', 'Failed'].includes(order.payment_status);

// The item's price minus its share of the order's coupon discount.
const getRefundAmount = (order, item) => {
    let refundAmount = item.totalProductPrice;
    if (order.coupon_discount > 0) {
        const totalOrderValue = order.order_items.reduce(
            (sum, orderItem) => sum + orderItem.totalProductPrice,
            0,
        );
        const itemProportion = item.totalProductPrice / totalOrderValue;
        refundAmount -= order.coupon_discount * itemProportion;
    }
    return refundAmount;
};

// Puts the item's quantity back into stock for its size.
// item.product may be a populated product or just its id.
const restockItem = async (item) => {
    const productId = item.product?._id ?? item.product;
    if (!productId) return;
    await Product.updateOne(
        { _id: productId, 'sizes.size': item.selectedSize },
        { $inc: { 'sizes.$.stock': item.quantity, totalStock: item.quantity } },
    );
};

// Credits the order's customer, creating their wallet if needed.
// A single update, so two refunds at the same time can't overwrite each other.
const refundToWallet = async (order, amount) => {
    await Wallet.updateOne(
        { user: order.userId },
        {
            $inc: { balance: amount },
            $push: {
                transactions: {
                    order_id: order._id,
                    transaction_date: new Date(),
                    transaction_type: 'credit',
                    transaction_status: 'completed',
                    amount,
                },
            },
        },
        { upsert: true },
    );
};

module.exports = {
    updateOrderItemIf,
    hasPaidForItem,
    isAwaitingOnlinePayment,
    getRefundAmount,
    restockItem,
    refundToWallet,
};
