const User = require('../../model/User');
const Order = require('../../model/order');
const { countedItemStages, roundMoney } = require('../../Helper/salesRules');
const { endAllSessions } = require('../../utils/authSessions');
const { runInTransaction } = require('../../utils/transaction');

//GET ---Get the data of the users in the admin side....
const getCoutomers = async (req, res) => {
    try {
        // Never send password hashes or Google account ids to the browser.
        const users = await User.find({}).select('-password -googleId');
        if (users) {
            res.status(200).json({
                users,
            });
        }
    } catch (error) {
        console.error('error', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};

//PATCH---to change the active ststus of the user by the admin....
const updateCoustomerStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { is_blocked } = req.body;
        if (typeof is_blocked !== 'boolean') {
            return res
                .status(400)
                .json({ message: 'is_blocked must be true or false' });
        }

        // Blocking and signing the customer out everywhere go together.
        const updateStats = await runInTransaction(async () => {
            const user = await User.findByIdAndUpdate(
                id,
                { is_blocked },
                { returnDocument: 'after' },
            ).select('-password -googleId');
            if (user && is_blocked) await endAllSessions('user', user._id);
            return user;
        });
        if (!updateStats) {
            return res.status(404).json({ message: 'Product not found..' });
        }

        res.status(200).json(updateStats);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error updating category status' });
    }
};

// Sales and customers per month ('%Y-%m') or year ('%Y'), from counted items.
const salesByPeriod = async (format, key) => {
    const rows = await Order.aggregate([
        ...countedItemStages(),
        {
            $group: {
                _id: { $dateToString: { format, date: '$placed_at' } },
                sales: { $sum: '$item_amount' },
                customers: { $addToSet: '$userId' },
            },
        },
        { $sort: { _id: 1 } },
    ]);
    return rows.map((row) => ({
        [key]: row._id,
        sales: roundMoney(row.sales),
        customers: row.customers.length,
    }));
};

// GET--Totals and sales chart data for the admin dashboard.
// Revenue and the chart count sales by the rules in Helper/salesRules.js.
const getOrderStatistics = async (req, res) => {
    try {
        const [
            totalOrders,
            totalUsers,
            totalPendingOrders,
            revenue,
            monthlySalesData,
            yearlySalesData,
        ] = await Promise.all([
            Order.countDocuments(),
            User.countDocuments(),
            // Orders with at least one item still waiting to be shipped.
            Order.countDocuments({ 'order_items.order_status': 'pending' }),
            Order.aggregate([
                ...countedItemStages(),
                {
                    $group: {
                        _id: null,
                        totalRevenue: { $sum: '$item_amount' },
                    },
                },
            ]),
            salesByPeriod('%Y-%m', 'month'),
            salesByPeriod('%Y', 'year'),
        ]);

        res.status(200).json({
            totalOrders,
            totalUsers,
            totalPendingOrders,
            totalOrderRevenue: roundMoney(revenue[0]?.totalRevenue),
            monthlySalesData,
            yearlySalesData,
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to fetch order statistics' });
    }
};

module.exports = {
    getCoutomers,
    updateCoustomerStatus,
    getOrderStatistics,
};
