const Order = require('../../model/order');
const PdfPrinter = require('pdfmake');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit-table');

// Builds the order filter for a report period: daily, weekly, monthly,
// yearly, or custom (needs startDate and endDate as YYYY-MM-DD).
// Returns { error } when the period or dates are invalid.
const getReportFilter = (period, startDate, endDate) => {
    let from = new Date();
    let to = new Date();

    switch (period) {
        case 'daily':
            from.setHours(0, 0, 0, 0);
            break;
        case 'weekly':
            from.setDate(from.getDate() - 7);
            break;
        case 'monthly':
            from.setMonth(from.getMonth() - 1);
            break;
        case 'yearly':
            from.setFullYear(from.getFullYear() - 1);
            break;
        case 'custom':
            from = new Date(startDate);
            to = new Date(endDate);
            if (!startDate || !endDate || isNaN(from) || isNaN(to)) {
                return { error: 'Choose both a start date and an end date.' };
            }
            if (from > to) {
                return { error: 'The start date must be before the end date.' };
            }
            from.setHours(0, 0, 0, 0);
            to.setHours(23, 59, 59, 999);
            break;
        default:
            return { error: `Unknown report period: ${period}` };
    }

    return {
        filter: {
            placed_at: { $gte: from, $lte: to },
            'order_items.order_status': { $nin: ['cancelled', 'returned'] },
        },
    };
};

// Orders for a report, with customer and product details.
// limit 0 means no limit (used for the downloads).
const findReportOrders = (filter, skip = 0, limit = 0) =>
    Order.find(filter)
        .populate('userId')
        .populate('order_items.product')
        .skip(skip)
        .limit(limit);

//GET--To get the sales report  for the admin...
const getSalesReport = async (req, res) => {
    try {
        const { startDate, endDate, period = 'daily' } = req.query;
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.max(parseInt(req.query.limit) || 5, 1);

        const { filter, error } = getReportFilter(period, startDate, endDate);
        if (error) {
            return res.status(400).json({ message: error });
        }

        const salesReport = await findReportOrders(
            filter,
            (page - 1) * limit,
            limit,
        );
        const report = await Order.find(filter);

        const totalSalesCount = report.length;
        const totalPage = Math.ceil(totalSalesCount / limit);
        const totalOrderAmount = report.reduce(
            (acc, order) => acc + order.total_price_with_discount,
            0,
        );
        const totalDiscount = report.reduce(
            (acc, order) => acc + order.total_discount,
            0,
        );

        res.status(200).json({
            salesReport,
            totalSalesCount,
            totalOrderAmount,
            totalDiscount,
            totalPage,
            page,
        });
    } catch (error) {
        console.error('Error fetching sales report:', error);
        res.status(500).json({ message: 'Failed to load the sales report' });
    }
};

// GET--To download  the sals report in pdf format.....
const download_sales_report_pdf = async (req, res) => {
    const { startDate, endDate, period } = req.query;

    try {
        const { filter, error } = getReportFilter(period, startDate, endDate);
        if (error) {
            return res.status(400).json({ message: error });
        }
        const reports = await findReportOrders(filter);

        const pdfDoc = new PDFDocument({ margin: 50, size: 'A4' });
        res.setHeader(
            'Content-Disposition',
            'attachment; filename=sales_report.pdf',
        );
        pdfDoc.pipe(res);

        pdfDoc
            .fontSize(20)
            .text('Sales Report', { align: 'center' })
            .moveDown(2);

        let consolidatedTotal = 0;

        for (let index = 0; index < reports.length; index++) {
            const report = reports[index];

            consolidatedTotal += report.total_price_with_discount;

            if (pdfDoc.y > 700) {
                pdfDoc.addPage();
                pdfDoc.moveDown(1);
            }

            pdfDoc.fontSize(12).font('Helvetica-Bold');
            pdfDoc
                .text(`Report ${index + 1}`, { continued: false })
                .moveDown(0.6);

            pdfDoc.fontSize(10).font('Helvetica');
            pdfDoc.text(
                `Order Date: ${new Date(report.placed_at).toLocaleDateString()}`,
            );
            pdfDoc.text(`Customer Name: ${report.userId.name}`);
            pdfDoc.text(`Payment Method: ${report.payment_method}`);

            const table = {
                title: 'Product Details',
                headers: [
                    'Product Name',
                    'Order Status',
                    'Quantity',
                    'Unit Price (RS)',
                    'Total Price (RS)',
                ],
                rows: report.order_items.map((p) => [
                    p.product.name,
                    p.order_status,
                    p.quantity.toString(),
                    p.price.toFixed(2),
                    p.totalProductPrice.toFixed(2),
                ]),
            };

            try {
                await pdfDoc.table(table, {
                    prepareHeader: () =>
                        pdfDoc.font('Helvetica-Bold').fontSize(8),
                    prepareRow: (row, i) =>
                        pdfDoc.font('Helvetica').fontSize(8),
                    width: 400,
                    columnsSize: [200, 70, 70, 70, 70],
                    padding: 5,
                    align: 'center',
                    borderWidth: 0.5,
                    rowOptions: { borderColor: '#cccccc' },
                    header: { fillColor: '#f2f2f2', textColor: '#333333' },
                });
            } catch (error) {
                console.error('Error generating table:', error);
            }

            pdfDoc.moveDown(0.2);
            pdfDoc
                .font('Helvetica-Bold')
                .fontSize(10)
                .text(
                    `Final Coupon Discount: RS. ${report.coupon_discount.toFixed(2)}`,
                )
                .text(
                    `Final Product Discount: RS. ${report.total_discount.toFixed(2)}`,
                )
                .text(
                    `Final Amount: RS. ${report.total_price_with_discount.toFixed(2)}`,
                );

            pdfDoc.moveDown(1);
            if (index < reports.length - 1 && pdfDoc.y > 650) {
                pdfDoc.addPage();
            }
        }

        pdfDoc.moveDown(2);
        pdfDoc
            .fontSize(12)
            .font('Helvetica-Bold')
            .text('Total Order amount:', { align: 'left' })
            .moveDown(0.2);
        pdfDoc.moveDown(0.2);
        pdfDoc
            .lineWidth(1)
            .strokeColor('#333333')
            .moveTo(50, pdfDoc.y)
            .lineTo(200, pdfDoc.y)
            .stroke()
            .moveDown(0.5);
        pdfDoc
            .fontSize(10)
            .font('Helvetica')
            .text(`RS. ${consolidatedTotal.toFixed(2)}`, { align: 'left' });

        pdfDoc.end();
    } catch (error) {
        console.error('Error generating sales report PDF:', error);
        res.status(500).send('Error generating sales report PDF');
    }
};

//GET---Download the sales report in the XL formt....
const download_sales_report_xl = async (req, res) => {
    try {
        const { startDate, endDate, period } = req.query;
        const { filter, error } = getReportFilter(period, startDate, endDate);
        if (error) {
            return res.status(400).json({ message: error });
        }
        const reports = await findReportOrders(filter);

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Sales Report');

        worksheet.columns = [
            { header: 'Product Name', key: 'productName', width: 25 },
            { header: 'Quantity', key: 'quantity', width: 10 },
            { header: 'Unit Price', key: 'unitPrice', width: 15 },
            { header: 'Total Price', key: 'totalPrice', width: 15 },
            { header: 'Discount', key: 'discount', width: 15 },
            { header: 'Coupon Deduction', key: 'couponDeduction', width: 15 },
            { header: 'Final Amount', key: 'finalAmount', width: 15 },
            { header: 'Order Date', key: 'orderDate', width: 20 },
            { header: 'Customer Name', key: 'customer_name', width: 20 },
            { header: 'Payment Method', key: 'paymentMethod', width: 20 },
            { header: 'Delivery Status', key: 'deliveryStatus', width: 15 },
        ];
        reports.forEach((report) => {
            const orderDate = new Date(report.placed_at).toLocaleDateString();

            const products = report.order_items.map((item) => ({
                productName: item.product.name,
                quantity: item.quantity,
                OrginaalUnitPrice: item.price,
                totalPrice: item.totalProductPrice,
                discount: report.total_discount,
                couponDeduction: report.coupon_discount,
                finalAmount: report.total_price_with_discount,
                orderDate: orderDate,
                customer_name: report.userId.name,
                paymentMethod: report.payment_method,
                deliveryStatus: report.order_status,
            }));

            products.forEach((product) => {
                worksheet.addRow(product);
            });
        });

        res.setHeader(
            'Content-Disposition',
            'attachment; filename=sales_report.xlsx',
        );
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        res.status(500).json({
            message: 'Failed to generate sales report',
            error,
        });
    }
};

//GET- Top selling product and categoriers..
const getTopSelling = async (req, res) => {
    try {
        const topProducts = await Order.aggregate([
            { $unwind: '$order_items' },
            {
                $group: {
                    _id: '$order_items.product',
                    totalQuantity: { $sum: '$order_items.quantity' },
                },
            },
            { $sort: { totalQuantity: -1 } },
            { $limit: 10 },
            {
                $lookup: {
                    from: 'products',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'productDetails',
                },
            },
            { $unwind: '$productDetails' },
            {
                $project: {
                    _id: 0,
                    productId: '$_id',
                    name: '$productDetails.name',
                    totalQuantity: 1,
                },
            },
        ]);

        const topCategories = await Order.aggregate([
            { $unwind: '$order_items' },
            {
                $lookup: {
                    from: 'products',
                    localField: 'order_items.product',
                    foreignField: '_id',
                    as: 'productDetails',
                },
            },
            { $unwind: '$productDetails' },
            {
                $group: {
                    _id: '$productDetails.category',
                    totalQuantity: { $sum: '$order_items.quantity' },
                },
            },
            { $sort: { totalQuantity: -1 } },
            { $limit: 10 },
            {
                $lookup: {
                    from: 'categories',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'categoryDetails',
                },
            },
            { $unwind: '$categoryDetails' },
            {
                $project: {
                    _id: 0,
                    categoryId: '$_id',
                    categoryName: '$categoryDetails.name',
                    totalQuantity: 1,
                },
            },
        ]);

        res.status(200).json({
            success: true,
            topProducts,
            topCategories,
        });
    } catch (error) {
        console.error(
            'Error fetching top-selling products and categories:',
            error,
        );
        res.status(500).json({
            success: false,
            message: 'Failed to fetch data',
        });
    }
};

module.exports = {
    getSalesReport,
    download_sales_report_pdf,
    download_sales_report_xl,
    getTopSelling,
};
