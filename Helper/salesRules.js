// Which orders and order items count as sales, and how much each item is worth.
// The admin dashboard, its sales chart, the top-selling lists and the sales
// report (page, PDF and Excel) all use these, so their numbers agree.
//
// - Orders whose payment failed are not sales, nor RazorPay orders whose
//   payment hasn't arrived yet (Pending). Cash on delivery orders are, while
//   Pending, as they are paid on delivery.
// - Cancelled and returned items are not sales; the rest of the order still is.
// - An item's sales amount is its totalProductPrice minus its share of the
//   order's coupon discount. The coupon is split by item price, the same way
//   refunds are worked out (getRefundAmount).
// - An item's discount is its share of the order's total_discount, split the same way.
//
// countedItems() works on loaded orders; countedItemStages() does the same
// in an aggregation. Keep the two in step.

const EXCLUDED_ITEM_STATUSES = ['cancelled', 'returned'];
const EXCLUDED_PAYMENT_STATUSES = ['Failed'];

const isUnpaidOnlineOrder = (order) =>
    order.payment_method === 'RazorPay' && order.payment_status === 'Pending';

// Orders with at least one counted item.
const COUNTED_ORDER_FILTER = {
    $nor: [
        { payment_status: { $in: EXCLUDED_PAYMENT_STATUSES } },
        { payment_method: 'RazorPay', payment_status: 'Pending' },
    ],
    order_items: {
        $elemMatch: { order_status: { $nin: EXCLUDED_ITEM_STATUSES } },
    },
};

const isCountedItem = (item) =>
    !EXCLUDED_ITEM_STATUSES.includes(item.order_status);

const isCountedOrder = (order) =>
    !EXCLUDED_PAYMENT_STATUSES.includes(order.payment_status) &&
    !isUnpaidOnlineOrder(order);

// One item's share of an order-level amount, split by item price.
const itemShare = (amount, itemPrice, itemsTotal) =>
    amount && itemsTotal > 0 ? (amount * itemPrice) / itemsTotal : 0;

// The order's counted items, each with its sales figures:
// { item, amount, coupon, discount }. Empty if the payment failed.
const countedItems = (order) => {
    if (!isCountedOrder(order)) return [];
    const itemsTotal = order.order_items.reduce(
        (sum, item) => sum + item.totalProductPrice,
        0,
    );
    return order.order_items.filter(isCountedItem).map((item) => {
        const coupon = itemShare(
            order.coupon_discount,
            item.totalProductPrice,
            itemsTotal,
        );
        return {
            item,
            coupon,
            discount: itemShare(
                order.total_discount,
                item.totalProductPrice,
                itemsTotal,
            ),
            amount: item.totalProductPrice - coupon,
        };
    });
};

// Aggregation version of itemShare for an order field such as '$coupon_discount'.
const itemShareExpr = (amountField) => ({
    $cond: [
        { $gt: ['$items_total', 0] },
        {
            $divide: [
                {
                    $multiply: [
                        { $ifNull: [amountField, 0] },
                        '$order_items.totalProductPrice',
                    ],
                },
                '$items_total',
            ],
        },
        0,
    ],
});

// Aggregation stages that give one document per counted item: the order's
// fields, with order_items set to that item, plus item_amount, item_coupon
// and item_discount. `match` narrows the orders first (e.g. a date range).
const countedItemStages = (match = {}) => [
    { $match: { $and: [match, COUNTED_ORDER_FILTER] } },
    { $addFields: { items_total: { $sum: '$order_items.totalProductPrice' } } },
    { $unwind: '$order_items' },
    {
        $match: {
            'order_items.order_status': { $nin: EXCLUDED_ITEM_STATUSES },
        },
    },
    {
        $addFields: {
            item_coupon: itemShareExpr('$coupon_discount'),
            item_discount: itemShareExpr('$total_discount'),
        },
    },
    {
        $addFields: {
            item_amount: {
                $subtract: ['$order_items.totalProductPrice', '$item_coupon'],
            },
        },
    },
];

// Rounds money to paise, for totals sent to the admin.
const roundMoney = (value) => Math.round((value || 0) * 100) / 100;

module.exports = {
    EXCLUDED_ITEM_STATUSES,
    EXCLUDED_PAYMENT_STATUSES,
    COUNTED_ORDER_FILTER,
    countedItems,
    countedItemStages,
    roundMoney,
};
