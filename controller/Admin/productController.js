const mongoose = require('mongoose');
const Category = require('../../model/Category');
const Product = require('../../model/Product');
const { refreshProductOffers } = require('../../Helper/offerHelperFunctiions');
const { runInTransaction } = require('../../utils/transaction');
const {
    FITS,
    SLEEVES,
    SIZES,
    COLORS,
    FABRICS,
    PATTERNS,
    COLLARS,
    PRODUCT_LIMITS,
} = require('../../utils/productOptions');

// Returns an error message if the prices are invalid, otherwise null.
// offerPrice is what customers actually pay, so it must be above zero and
// can't be more than the regular price.
const validatePrices = (price, offerPrice) => {
    if (!(Number(price) > 0)) {
        return 'Price must be a positive number.';
    }
    if (!(Number(offerPrice) > 0)) {
        return 'Offer price must be a positive number.';
    }
    if (Number(offerPrice) > Number(price)) {
        return 'Offer price cannot be more than the regular price.';
    }
    return null;
};

// Search text is matched literally, so "(" or "*" can't break the query.
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const IMAGE_URL = /^https:\/\/\S+$/;

// The shirt details picked from fixed lists, with the label used in errors.
const CHOICES = [
    ['fit', 'fit', FITS],
    ['sleeve', 'sleeve type', SLEEVES],
    ['color', 'colour', COLORS],
    ['fabric', 'fabric', FABRICS],
    ['pattern', 'pattern', PATTERNS],
    ['collar', 'collar', COLLARS],
];

// Checks a product sent by the admin form (add and edit send every field).
// Returns { error } with the first problem, or { data } ready to save.
const parseProductInput = (body = {}) => {
    const {
        name,
        description,
        price,
        offerPrice,
        category,
        care,
        sizes,
        images,
    } = body;

    if (!isText(name)) {
        return { error: 'Product name is required.' };
    }
    if (name.trim().length > PRODUCT_LIMITS.nameMax) {
        return {
            error: `Product name must be ${PRODUCT_LIMITS.nameMax} characters or fewer.`,
        };
    }
    if (!isText(description)) {
        return { error: 'Description is required.' };
    }
    if (description.trim().length > PRODUCT_LIMITS.descriptionMax) {
        return {
            error: `Description must be ${PRODUCT_LIMITS.descriptionMax} characters or fewer.`,
        };
    }

    const priceError = validatePrices(price, offerPrice);
    if (priceError) {
        return { error: priceError };
    }

    if (!mongoose.isValidObjectId(category)) {
        return { error: 'Choose a category.' };
    }

    const choices = {};
    for (const [field, label, allowed] of CHOICES) {
        if (!allowed.includes(body[field])) {
            return { error: `Choose a ${label}.` };
        }
        choices[field] = body[field];
    }

    if (care != null && typeof care !== 'string') {
        return { error: 'Care instructions must be text.' };
    }
    const cleanCare = (care ?? '').trim();
    if (cleanCare.length > PRODUCT_LIMITS.careMax) {
        return {
            error: `Care instructions must be ${PRODUCT_LIMITS.careMax} characters or fewer.`,
        };
    }

    if (!Array.isArray(sizes) || sizes.length === 0) {
        return { error: 'Add stock for at least one size.' };
    }
    const cleanSizes = [];
    for (const entry of sizes) {
        const size = entry?.size;
        const stock = Number(entry?.stock);
        if (!SIZES.includes(size)) {
            return { error: `Size must be one of ${SIZES.join(', ')}.` };
        }
        if (cleanSizes.some((item) => item.size === size)) {
            return { error: `Size ${size} is listed twice.` };
        }
        if (!Number.isInteger(stock) || stock < 0) {
            return {
                error: `Stock for size ${size} must be a whole number, 0 or more.`,
            };
        }
        cleanSizes.push({ size, stock });
    }
    cleanSizes.sort((a, b) => SIZES.indexOf(a.size) - SIZES.indexOf(b.size));

    const { imagesMin, imagesMax } = PRODUCT_LIMITS;
    if (
        !Array.isArray(images) ||
        images.length < imagesMin ||
        images.length > imagesMax
    ) {
        return { error: `Add ${imagesMin} to ${imagesMax} images.` };
    }
    if (
        !images.every((url) => typeof url === 'string' && IMAGE_URL.test(url))
    ) {
        return { error: 'Every image must be an uploaded image link.' };
    }

    return {
        data: {
            name: name.trim(),
            description: description.trim(),
            price: Number(price),
            offerPrice: Number(offerPrice),
            category,
            ...choices,
            care: cleanCare,
            sizes: cleanSizes,
            totalStock: cleanSizes.reduce(
                (total, item) => total + item.stock,
                0,
            ),
            images,
        },
    };
};

// Mongoose validation failures are the admin's input, not a server fault.
const sendSaveError = (res, error, fallback) => {
    if (error.name === 'ValidationError') {
        const first = Object.values(error.errors)[0];
        return res.status(400).json({ message: first?.message || fallback });
    }
    console.error(error);
    return res.status(500).json({
        message: 'Server error. Please try again later.',
    });
};

//POST---To add a product and save to the database.....
const addProduct = async (req, res) => {
    try {
        const { error, data } = parseProductInput(req.body);
        if (error) {
            return res.status(400).json({ message: error });
        }
        if (data.totalStock === 0) {
            return res
                .status(400)
                .json({ message: 'Add stock for at least one size.' });
        }

        if (!(await Category.exists({ _id: data.category }))) {
            return res.status(400).json({ message: 'Category not found.' });
        }

        // The product is saved with its offer, or not at all.
        const savedProduct = await runInTransaction(async () => {
            const product = await new Product(data).save();
            // Attach the category's offer, if it has one that hasn't ended.
            await refreshProductOffers({ _id: product._id });
            return product;
        });
        res.status(201).json({
            message: 'Product added successfully!',
            product: await Product.findById(savedProduct._id),
        });
    } catch (error) {
        sendSaveError(res, error, 'Check the product details and try again.');
    }
};

//GET--Get the products to display in the admin side....
const getProduct = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        const totalProducts = await Product.countDocuments({});
        const totalPages = Math.ceil(totalProducts / limit);

        const products = await Product.find({})
            .populate('category', 'name')
            .skip(skip)
            .limit(limit)
            .sort({ createdAt: -1 });

        const formattedProducts = products.map((product) => ({
            ...product.toObject(),
            category: product.category ? product.category.name : null,
        }));

        res.status(200).json({
            products: formattedProducts,
            currentPage: page,
            totalPages,
            totalProducts,
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Server error' });
    }
};

//PATCH--Update the product status for admion toogle......
const updateProductStatus = async (req, res) => {
    try {
        const { id } = req.params;

        const { is_active } = req.body;
        const updateStatus = await Product.findByIdAndUpdate(
            id,
            { is_active },
            { returnDocument: 'after' },
        );

        if (!updateStatus) {
            return res.status(404).json({ message: 'Product not found' });
        }

        res.status(200).json(updateStatus);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Error updating product status' });
    }
};

//PUT -- Update the product (the edit form sends every field)....
const updateProduct = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ message: 'Product not found.' });
        }

        const existingProduct = await Product.findById(id);
        if (!existingProduct) {
            return res.status(404).json({ message: 'Product not found.' });
        }

        const { error, data } = parseProductInput(req.body);
        if (error) {
            return res.status(400).json({ message: error });
        }

        if (!(await Category.exists({ _id: data.category }))) {
            return res.status(400).json({ message: 'Category not found.' });
        }

        const categoryChanged =
            String(data.category) !== String(existingProduct.category);
        existingProduct.set(data);

        // The changes and the product's new offer are saved together.
        const updatedProduct = await runInTransaction(async () => {
            const saved = await existingProduct.save();
            // A product moved to another category loses the old category's
            // offer and gets the new one's, unless its own offer is bigger.
            if (!categoryChanged) return saved;
            await refreshProductOffers({ _id: saved._id });
            return Product.findById(saved._id);
        });

        res.status(200).json({
            message: 'Product updated successfully!',
            product: updatedProduct,
        });
    } catch (error) {
        sendSaveError(res, error, 'Check the product details and try again.');
    }
};

//GET---To get the purticular products details....
const fetchProductById = async (req, res) => {
    const { id } = req.params;
    try {
        const product = await Product.findById(id).populate('category');

        if (!product) {
            return res.status(404).json({ message: 'Product not found' });
        }

        res.status(200).json(product);
    } catch (error) {
        console.error('Error fetching category:', error);
        res.status(500).json({
            message: 'Server error. Please try again later.',
        });
    }
};

//GET -- To get the product in the offer search box --(debounce search...)
const get_product_offer = async (req, res) => {
    try {
        const { searchTerm } = req.query;
        const products = await Product.find(
            {
                name: {
                    $regex: escapeRegex(String(searchTerm ?? '')),
                    $options: 'i',
                },
                is_active: true,
            },
            { name: true },
        );

        res.status(200).json({ success: true, products });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false });
    }
};

module.exports = {
    addProduct,
    getProduct,
    updateProductStatus,
    updateProduct,
    fetchProductById,
    get_product_offer,
};
