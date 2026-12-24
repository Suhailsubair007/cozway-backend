const Order = require('../../model/order');
const Payment = require('../../model/Payment');
const {
    updateOrderItemIf,
    hasPaidForItem,
    isAwaitingOnlinePayment,
    getRefundAmount,
    restockItem,
    refundToWallet,
} = require('../../Helper/orderHelpers');
const { runInTransaction } = require('../../utils/transaction');

// Which statuses an order item may move to from its current status.
// Delivered, cancelled and returned are final here: a delivered item can
// only become "returned" through the return request flow below.
// Keep in sync with allowedNextStatuses in the frontend's AdminOrderDetail.jsx.
const ALLOWED_STATUS_CHANGES = {
    pending: ['shipped', 'delivered', 'cancelled'],
    shipped: ['delivered', 'cancelled'],
    delivered: [],
    cancelled: [],
    returned: [],
};

// GET --Get all orders for display in the table in admin side....
const getAllOrders = async (req, res) => {
    try {
        // Missing, zero or negative values fall back to page 1 / 10 per page.
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(
            Math.max(parseInt(req.query.limit) || 10, 1),
            100,
        );
        const skip = (page - 1) * limit;
        const totalOrders = await Order.countDocuments({});
        const totalPages = Math.ceil(totalOrders / limit);
        const orders = await Order.find({})
            .populate('userId', 'name email')
            .sort({
                placed_at: -1,
            })
            .skip(skip)
            .limit(limit);
        res.status(200).json({ orders, totalPages });
    } catch (error) {
        console.error('Error fetching orders:', error);
        res.status(500).json({ error: error.message });
    }
};

//PATCH -- update the order status
const updateOrderStatus = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { newStatus, itemId } = req.body;

        const order = await Order.findById(orderId).populate(
            'order_items.product',
        );
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        const item = order.order_items.find(
            (orderItem) => orderItem._id.toString() === itemId,
        );
        if (!item) {
            return res
                .status(404)
                .json({ error: 'Product not found in order' });
        }

        const validStatuses = ['pending', 'shipped', 'delivered', 'cancelled'];
        if (!validStatuses.includes(newStatus)) {
            return res.status(400).json({ error: 'Invalid order status' });
        }

        // The stock was taken when the order was placed, but an unpaid
        // online order mustn't ship. Cancelling frees the stock; if the
        // customer pays later anyway, the payment is applied and the
        // cancelled items are refunded to their wallet (Helper/paymentHelpers.js).
        if (isAwaitingOnlinePayment(order) && newStatus !== 'cancelled') {
            return res.status(400).json({
                error: "This order hasn't been paid for yet, so its items can only be cancelled",
            });
        }

        const currentStatus = item.order_status;
        if (
            !(ALLOWED_STATUS_CHANGES[currentStatus] || []).includes(newStatus)
        ) {
            return res.status(400).json({
                error: `Cannot change an item from ${currentStatus} to ${newStatus}`,
            });
        }

        const isCancellation = newStatus === 'cancelled';
        // Decided before the item changes: see hasPaidForItem.
        const refundAmount =
            isCancellation && hasPaidForItem(order, item)
                ? getRefundAmount(order, item)
                : 0;

        const changes = { 'order_items.$.order_status': newStatus };
        // Cash on delivery is collected when an item is delivered.
        const collectsCash =
            newStatus === 'delivered' &&
            order.payment_method === 'Cash on Delivery' &&
            order.payment_status !== 'Paid';
        if (collectsCash) {
            changes.payment_status = 'Paid';
        }

        // The status, stock and refund change together, or not at all.
        const updated = await runInTransaction(async () => {
            // Also require the payment status we decided the refund on, in
            // case the customer's payment retry changed it in the meantime.
            const changed = await updateOrderItemIf(
                orderId,
                itemId,
                { order_status: currentStatus },
                changes,
                { payment_status: order.payment_status },
            );
            if (!changed) return false;

            if (isCancellation) {
                await restockItem(item);
                if (refundAmount > 0) {
                    await refundToWallet(order, refundAmount);
                }
            }
            return true;
        });
        if (!updated) {
            return res.status(409).json({
                error: 'This item was just updated by someone else. Refresh and try again.',
            });
        }
        item.order_status = newStatus;
        if (collectsCash) {
            order.payment_status = 'Paid';
        }

        res.status(200).json({
            message: 'Order status updated successfully',
            order,
        });
    } catch (error) {
        console.error('Error updating order status:', error);
        res.status(500).json({ error: error.message });
    }
};

//GET--- get he purticular order by ID
const getOrderById = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({ _id: orderId }).populate({
            path: 'order_items.product',
            model: 'Product',
            select: 'name price images category',
            populate: {
                path: 'category',
                select: 'name',
            },
        });

        if (!order) {
            return res
                .status(404)
                .json({ success: false, message: 'Order not found' });
        }

        // RazorPay orders: the payment record, for the Payments page link.
        const payment = await Payment.findOne({ order: order._id })
            .select(
                'status method razorpay_order_id razorpay_payment_id paid_at expires_at failure_reason',
            )
            .lean();

        res.status(200).json({
            success: true,
            message: 'Order fetched...',
            order,
            payment,
        });
    } catch (error) {
        console.error('Error fetching order:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message,
        });
    }
};

//POST - Return request responce contoller..
const responseToReturnRequest = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { itemId, isApproved } = req.body;

        if (typeof isApproved !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'isApproved must be true or false',
            });
        }

        const order = await Order.findById(orderId);
        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found',
            });
        }

        const item = order.order_items.find(
            (orderItem) => orderItem._id.toString() === itemId,
        );
        if (!item) {
            return res.status(404).json({
                success: false,
                message: 'Order item not found',
            });
        }

        if (!item.return_request.is_requested) {
            return res.status(400).json({
                success: false,
                message: 'No return request for this item',
            });
        }
        if (item.return_request.is_response_send) {
            return res.status(409).json({
                success: false,
                message: 'This return request has already been answered',
            });
        }
        if (item.order_status !== 'delivered') {
            return res.status(400).json({
                success: false,
                message: `Only delivered items can be returned. This item is ${item.order_status}.`,
            });
        }

        // Decided before the item changes: see hasPaidForItem.
        const refundAmount =
            isApproved && hasPaidForItem(order, item)
                ? getRefundAmount(order, item)
                : 0;

        const newStatus = isApproved ? 'returned' : 'delivered';
        // The answer, stock and refund change together, or not at all.
        const updated = await runInTransaction(async () => {
            const changed = await updateOrderItemIf(
                orderId,
                itemId,
                {
                    order_status: 'delivered',
                    'return_request.is_requested': true,
                    'return_request.is_response_send': { $ne: true },
                },
                {
                    'order_items.$.order_status': newStatus,
                    'order_items.$.return_request.is_approved': isApproved,
                    'order_items.$.return_request.is_response_send': true,
                },
            );
            if (!changed) return false;

            if (isApproved) {
                await restockItem(item);
                if (refundAmount > 0) {
                    await refundToWallet(order, refundAmount);
                }
            }
            return true;
        });
        if (!updated) {
            return res.status(409).json({
                success: false,
                message: 'This return request has already been answered',
            });
        }
        item.order_status = newStatus;
        item.return_request.is_approved = isApproved;
        item.return_request.is_response_send = true;

        res.status(200).json({
            success: true,
            message: `Return request ${isApproved ? 'approved' : 'rejected'}`,
            order: order,
        });
    } catch (error) {
        console.error('Error processing return request:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
            error: error.message,
        });
    }
};

module.exports = {
    getAllOrders,
    updateOrderStatus,
    getOrderById,
    responseToReturnRequest,
};
