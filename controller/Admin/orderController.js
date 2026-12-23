const Order = require('../../model/order');
const Product = require('../../model/Product');
const Wallet = require('../../model/Wallet');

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

// Updates one order item, but only if it still matches `conditions`.
// Returns false when another request changed the item first, so refunds
// and restocking run at most once per change.
const updateOrderItemIf = async (orderId, itemId, conditions, changes) => {
    const result = await Order.updateOne(
        {
            _id: orderId,
            order_items: { $elemMatch: { _id: itemId, ...conditions } },
        },
        { $set: changes },
    );
    return result.modifiedCount === 1;
};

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
const refundToWallet = async (order, amount) => {
    let wallet = await Wallet.findOne({ user: order.userId });
    if (!wallet) {
        wallet = new Wallet({
            user: order.userId,
            balance: 0,
            transactions: [],
        });
    }
    wallet.balance += amount;
    wallet.transactions.push({
        order_id: order._id,
        transaction_date: new Date(),
        transaction_type: 'credit',
        transaction_status: 'completed',
        amount,
    });
    await wallet.save();
};

const isPrepaid = (order) =>
    order.payment_method === 'Wallet' || order.payment_method === 'RazorPay';

// GET --Get all orders for display in the table in admin side....
const getAllOrders = async (req, res) => {
    try {
        const page = parseInt(req.query.page);
        const limit = parseInt(req.query.limit);
        const skip = (page - 1) * limit;
        const totalOrders = await Order.countDocuments({});
        const totalPages = Math.ceil(totalOrders / limit);
        const orders = await Order.find({})
            .populate('userId')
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

        const currentStatus = item.order_status;
        if (
            !(ALLOWED_STATUS_CHANGES[currentStatus] || []).includes(newStatus)
        ) {
            return res.status(400).json({
                error: `Cannot change an item from ${currentStatus} to ${newStatus}`,
            });
        }

        const isPaidCancellation =
            order.payment_status === 'Paid' && newStatus === 'cancelled';

        if (isPaidCancellation && !item.product?.sizes) {
            return res.status(404).json({
                error: 'Associated product not found for stock update',
            });
        }

        const updated = await updateOrderItemIf(
            orderId,
            itemId,
            { order_status: currentStatus },
            { 'order_items.$.order_status': newStatus },
        );
        if (!updated) {
            return res.status(409).json({
                error: 'This item was just updated by someone else. Refresh and try again.',
            });
        }
        item.order_status = newStatus;

        if (isPaidCancellation) {
            await restockItem(item);
            if (isPrepaid(order)) {
                await refundToWallet(order, getRefundAmount(order, item));
            }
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

        res.status(200).json({
            success: true,
            message: 'Order fetched...',
            order,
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

        const newStatus = isApproved ? 'returned' : 'delivered';
        const updated = await updateOrderItemIf(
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
        if (!updated) {
            return res.status(409).json({
                success: false,
                message: 'This return request has already been answered',
            });
        }
        item.order_status = newStatus;
        item.return_request.is_approved = isApproved;
        item.return_request.is_response_send = true;

        if (isApproved) {
            await restockItem(item);
            if (isPrepaid(order)) {
                await refundToWallet(order, getRefundAmount(order, item));
            }
        }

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
