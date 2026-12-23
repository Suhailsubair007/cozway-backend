const Order = require('../../model/order');
const Cart = require('../../model/cart');
const Product = require('../../model/Product');
const Wallet = require('../../model/Wallet');
const Coupon = require('../../model/coupun');
const {
    updateOrderItemIf,
    hasPaidForItem,
    getRefundAmount,
    restockItem,
    refundToWallet,
} = require('../../Helper/orderHelpers');

// req.user is the user's id, or their user document when the access token
// was just refreshed (see middleware/userAuth.js).
const isOrderOwner = (req, order) =>
    String(req.user?._id ?? req.user) === String(order.userId);

// Unlisted products, and products in an unlisted category, can't be ordered.
const findOrderableProduct = async (productId) => {
    const product = await Product.findById(productId).populate(
        'category',
        'is_active',
    );
    if (!product || !product.is_active || !product.category?.is_active) {
        return null;
    }
    return product;
};

const getCheckoutCartItems = async (req, res) => {
    try {
        const { userId } = req.params;

        const cartItems = await Cart.findOne({ userId }).populate({
            path: 'products.productId',
            populate: [
                {
                    path: 'category',
                    select: 'name',
                },
                {
                    path: 'offer',
                    select: 'offer_value',
                },
            ],
        });

        if (!cartItems) {
            return res.status(404).json({ message: 'Cart not found' });
        }

        const filtered = cartItems.products.filter(
            (item) => item.quantity > 0 && item.productId.is_active,
        );

        filtered.forEach((item) => {
            const product = item.productId;
            const sizeData = product.sizes.find((s) => s.size === item.size);

            if (sizeData) {
                if (item.quantity > sizeData.stock) {
                    item.quantity = sizeData.stock;
                } else if (item.quantity === 0 && sizeData.stock > 1) {
                    item.quantity = 1;
                }

                item.totalProductPrice =
                    (item.offerPrice -
                        (item.offerPrice *
                            (item.productId?.offer?.offer_value
                                ? item.productId?.offer?.offer_value
                                : 0)) /
                            100) *
                    item.quantity;
                item.discount =
                    ((item.price - item.offerPrice) / item.price) * 100 +
                    (item.productId?.offer?.offer_value
                        ? item.productId?.offer?.offer_value
                        : 0);
            }
        });

        const totalCartPrice = filtered.reduce((total, item) => {
            return total + item.totalProductPrice;
        }, 0);

        res.status(200).json({
            success: true,
            message: 'CHECKOUT CART ITEMS FETCHED',
            products: filtered,
            totalCartPrice,
        });
    } catch (error) {
        console.error('Error fetching checkout cart items:', error);
        res.status(500).json({ message: 'Server error' });
    }
};

const checkStockAvailability = async (req, res) => {
    try {
        const { order_items } = req.body;

        for (const item of order_items) {
            const product = await findOrderableProduct(item.productId._id);

            if (!product) {
                return res.status(400).json({
                    success: false,
                    message: `The product ${item.productId.name} is no longer available.`,
                });
            }

            const currentProduct = product.sizes.find(
                (s) => s.size === item.size,
            );
            if (!currentProduct || currentProduct.stock < item.quantity) {
                return res.status(400).json({
                    success: false,
                    message: `Currently, the quantity of ${product.name} for size ${item.size} is out of stock!`,
                });
            }
        }

        return res.status(200).json({
            success: true,
            message: 'All items are in stock',
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: 'Error checking stock availability',
            error: error.message,
        });
    }
};
//cerate an order...
const createOrder = async (req, res) => {
    try {
        const {
            userId,
            order_items,
            address,
            payment_method,
            payment_status,
            subtotal,
            total_discount,
            coupon_discount,
            total_price_with_discount,
            shipping_fee,
            coupon,
        } = req.body;

        const discountAmount = (subtotal * total_discount) / 100;
        const calculatedTotal = subtotal - discountAmount + shipping_fee;

        if (total_price_with_discount === 0) {
            return res.status(400).json({
                success: false,
                message: 'Cannot place the order',
            });
        }

        for (const item of order_items) {
            const product = await findOrderableProduct(item.productId._id);

            if (!product) {
                return res.status(400).json({
                    success: false,
                    message: `The product ${item.productId.name} is no longer available.`,
                });
            }

            const currentProduct = product.sizes.find(
                (s) => s.size === item.size,
            );
            if (currentProduct && currentProduct.stock < item.quantity) {
                return res.status(400).json({
                    success: false,
                    message: `Currently, the quantity of ${product.name} for size ${item.size} is out of stock!`,
                });
            }
        }

        if (
            payment_method === 'Cash on Delivery' &&
            total_price_with_discount > 1200
        ) {
            return res.status(400).json({
                sucess: false,
                message: 'COD is not availble for above 1200 Rs',
            });
        }

        // Check if payment method is wallet...
        if (payment_method === 'Wallet') {
            const wallet = await Wallet.findOne({ user: userId });
            if (!wallet || wallet.balance < total_price_with_discount) {
                return res.status(400).json({
                    success: false,
                    message: 'Insufficient wallet balance',
                });
            }
        }

        // Wallet orders are paid from the wallet below; cash on delivery is
        // paid when an item is delivered (see Admin/orderController.js).
        // Only a RazorPay checkout says whether its payment went through.
        const paymentStatus = {
            Wallet: 'Paid',
            'Cash on Delivery': 'Pending',
            RazorPay: payment_status === 'Paid' ? 'Paid' : 'Failed',
        }[payment_method];

        const products = order_items.map((item) => {
            const discountedPrice =
                item.offerPrice -
                (item.offerPrice *
                    (item.productId?.offer?.offer_value
                        ? item.productId.offer.offer_value
                        : 0)) /
                    100;
            return {
                product: item.productId,
                quantity: item.quantity,
                price: discountedPrice,
                selectedSize: item.size,
                discount: item.discount,
                totalProductPrice: (discountedPrice * item.quantity).toFixed(0),
                order_status: 'pending',
                size: item.size,
            };
        });

        const order = await Order.create({
            userId,
            order_items: products,
            total_amount: subtotal,
            shipping_address: address,
            payment_method: payment_method,
            payment_status: paymentStatus,
            total_discount,
            coupon_discount,
            total_price_with_discount,
            shipping_fee,
            coupon,
        });

        // Update product stock
        for (const item of order_items) {
            await Product.findOneAndUpdate(
                {
                    _id: item.productId._id,
                    'sizes.size': item.size,
                },
                {
                    $inc: {
                        'sizes.$.stock': -item.quantity,
                        totalStock: -item.quantity,
                    },
                },
            );
        }

        // Update cart
        await Cart.findOneAndUpdate(
            { userId },
            {
                $pull: {
                    products: {
                        $or: order_items.map((orderItem) => ({
                            productId: orderItem.productId._id,
                            size: orderItem.size,
                        })),
                    },
                },
            },
        );

        const updatedCart = await Cart.findOne({ userId });
        if (updatedCart) {
            const newTotalCartPrice = updatedCart.products.reduce(
                (total, item) => total + item.totalProductPrice,
                0,
            );
            await Cart.findOneAndUpdate(
                { userId },
                { totalCartPrice: newTotalCartPrice },
            );
        }

        if (payment_method === 'Wallet') {
            await Wallet.findOneAndUpdate(
                { user: userId },
                {
                    $inc: { balance: -total_price_with_discount },
                    $push: {
                        transactions: {
                            order_id: order._id,
                            transaction_date: new Date(),
                            transaction_type: 'debit',
                            transaction_status: 'completed',
                            amount: total_price_with_discount,
                        },
                    },
                },
            );
        }

        if (coupon) {
            await Coupon.findOneAndUpdate(
                {
                    code: coupon,
                    'users_applied.user': { $ne: userId },
                },
                {
                    $push: {
                        users_applied: {
                            user: userId,
                            used_count: 1,
                        },
                    },
                },
            );

            await Coupon.findOneAndUpdate(
                {
                    code: coupon,
                    'users_applied.user': userId,
                },
                {
                    $inc: {
                        'users_applied.$.used_count': 1,
                    },
                },
            );
        }
        return res
            .status(201)
            .json({ order, success: true, message: 'Order Placed' });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: 'Failed to place order',
            error: error.message,
        });
    }
};

//get the order details in the my orders page also pagination applied here...
const getUserOrders = async (req, res) => {
    try {
        const { userId } = req.params;
        const page = parseInt(req.query.page);
        const limit = parseInt(req.query.limit);
        const skip = (page - 1) * limit;

        const totalOrders = await Order.countDocuments({ userId });
        const totalPages = Math.ceil(totalOrders / limit);

        const orders = await Order.find({ userId })
            .populate({
                path: 'order_items.product',
                model: 'Product',
                select: 'name price images category',
                populate: {
                    path: 'category',
                    select: 'name',
                },
            })
            .skip(skip)
            .limit(limit)
            .sort({ placed_at: -1 });

        if (!orders.length) {
            return res.status(404).json({
                success: false,
                message: 'No orders found for this user',
            });
        }

        res.status(200).json({
            success: true,
            message: 'User orders fetched successfully',
            orders,
            currentPage: page,
            totalPages,
            totalOrders,
        });
    } catch (error) {
        console.error('Error fetching user orders:', error);
        res.status(500).json({
            success: false,
            message: 'Server error',
            error,
        });
    }
};

//Detailed display of order......
const getOrderById = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findOne({ _id: orderId }).populate({
            path: 'order_items.product',
            model: 'Product',
            select: 'name price offerPrice images category offer',
            populate: [
                {
                    path: 'offer',
                    select: 'name offer_value',
                },
                {
                    path: 'category',
                    select: 'name',
                },
            ],
        });

        if (!order) {
            return res
                .status(404)
                .json({ success: false, message: 'Order not found' });
        }
        res.status(200).json({
            success: true,
            message: 'Order fetched successfully',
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

const cancelOrder = async (req, res) => {
    try {
        const { orderId, productId } = req.params;
        const order = await Order.findById(orderId);
        if (!order || !isOrderOwner(req, order)) {
            return res.status(404).json({
                success: false,
                message: 'Order not found.',
            });
        }

        const orderItem = order.order_items.find(
            (item) => item._id.toString() === productId,
        );

        if (!orderItem) {
            return res.status(404).json({
                success: false,
                message: 'Product not found in order...',
            });
        }
        if (orderItem.order_status === 'cancelled') {
            return res.status(400).json({
                success: false,
                message: 'Order is already canceled.',
            });
        }
        if (orderItem.order_status !== 'pending') {
            return res.status(400).json({
                success: false,
                message: 'Cannot cancel shipped or delivered products',
            });
        }
        if (order.payment_status === 'Failed') {
            return res.status(400).json({
                success: false,
                message:
                    'Cannot cancel the order because the payment has failed.',
            });
        }

        // Decided before the item changes: see hasPaidForItem.
        const refundAmount = hasPaidForItem(order, orderItem)
            ? getRefundAmount(order, orderItem)
            : 0;

        // Only cancel if nobody (e.g. the admin) changed the item or the
        // payment status meanwhile, so the stock and refund go back once.
        const cancelled = await updateOrderItemIf(
            orderId,
            productId,
            { order_status: 'pending' },
            { 'order_items.$.order_status': 'cancelled' },
            { payment_status: order.payment_status },
        );
        if (!cancelled) {
            return res.status(409).json({
                success: false,
                message:
                    'This product was just updated. Refresh and try again.',
            });
        }

        await restockItem(orderItem);
        if (refundAmount > 0) {
            await refundToWallet(order, refundAmount);
        }

        res.status(200).json({
            success: true,
            message:
                'Order canceled, stock updated, and wallet refunded successfully.',
        });
    } catch (error) {
        console.error('Error canceling order:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to cancel order',
            error: error.message,
        });
    }
};

const returnRequest = async (req, res) => {
    try {
        const { productId, orderId } = req.params;
        const { returnReason, returnComments } = req.body;

        const order = await Order.findOne({ _id: orderId });

        if (!order || !isOrderOwner(req, order)) {
            return res.status(404).json({
                sucess: false,
                message: 'Order not found..',
            });
        }

        const product = order.order_items.find(
            (item) => item._id.toString() === productId,
        );

        if (!product) {
            return res.status(404).json({
                sucess: false,
                message: 'product not found..',
            });
        }

        if (product.return_request.is_requested) {
            return res.status(400).json({
                sucess: false,
                message: 'Return request alredy exist..',
            });
        }

        if (product.order_status !== 'delivered') {
            return res.status(400).json({
                success: false,
                message: 'Only delivered products can be returned.',
            });
        }

        const returnDetails = {
            is_requested: true,
            reason: returnReason,
            comment: returnComments,
            is_approved: false,
            is_response_send: false,
        };
        const requested = await updateOrderItemIf(
            orderId,
            productId,
            {
                order_status: 'delivered',
                'return_request.is_requested': { $ne: true },
            },
            { 'order_items.$.return_request': returnDetails },
        );
        if (!requested) {
            return res.status(409).json({
                success: false,
                message:
                    'This product was just updated. Refresh and try again.',
            });
        }
        product.return_request = returnDetails;

        res.status(200).json({
            success: true,
            message: 'Return request submitted successfully.',
            order,
        });
    } catch (error) {
        console.error('Error requesting return:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to request the return',
            error: error.message,
        });
    }
};

// Called by the customer's browser after a retried RazorPay payment for an
// order whose first payment failed went through.
const failedPaymet = async (req, res) => {
    try {
        const { orderId, status } = req.body;

        // The only change allowed here is Failed -> Paid.
        if (status !== 'Paid') {
            return res.status(400).json({
                success: false,
                message: 'Invalid payment status',
            });
        }

        const existing = await Order.findById(orderId);
        // routes/userRoute.js doesn't run verifyUser for this route, so
        // req.user may be missing; when it's there, the order must be theirs.
        if (!existing || (req.user && !isOrderOwner(req, existing))) {
            return res.status(404).json({
                success: false,
                message: 'Order not found',
            });
        }
        // Atomic, so the refund below runs once even if this is called twice.
        const order = await Order.findOneAndUpdate(
            { _id: orderId, payment_status: 'Failed' },
            { $set: { payment_status: 'Paid' } },
            { returnDocument: 'after' },
        );
        if (!order) {
            const latest = await Order.findById(orderId);
            if (latest?.payment_status === 'Paid') {
                return res.status(200).json({
                    success: true,
                    message: 'Order is already paid',
                    order: latest,
                });
            }
            return res.status(400).json({
                success: false,
                message: 'This order has no failed payment to retry',
            });
        }

        // The admin may have cancelled items while the payment had failed.
        // Nothing was refunded then, but the customer has just paid the full
        // order amount, so credit those items back to their wallet.
        const cancelledItems = order.order_items.filter(
            (item) => item.order_status === 'cancelled',
        );
        if (cancelledItems.length > 0) {
            const refundAmount =
                cancelledItems.length === order.order_items.length
                    ? order.total_price_with_discount // nothing will ship
                    : cancelledItems.reduce(
                          (sum, item) => sum + getRefundAmount(order, item),
                          0,
                      );
            if (refundAmount > 0) {
                await refundToWallet(order, refundAmount);
            }
        }

        res.status(200).json({
            success: true,
            message: 'Order payment updated',
            order,
        });
    } catch (error) {
        console.error('Error updating payment status:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to update the payment status',
            error: error.message,
        });
    }
};

module.exports = {
    createOrder,
    getCheckoutCartItems,
    getUserOrders,
    getOrderById,
    cancelOrder,
    returnRequest,
    failedPaymet,
    checkStockAvailability,
};
