const Product = require('../../model/Product');
const Category = require('../../model/Category');

// Unlisting a category hides it from the shop, so its products are hidden too.
// Every shop query below adds this filter on the product's category.
const listedCategoryFilter = async () => ({
    $nin: await Category.find({ is_active: false }).distinct('_id'),
});

// Search text is matched literally, so "(" or "*" can't break the query.
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

///controller for fetch the lstest products...
const fetchLatestProduct = async (req, res) => {
    try {
        const products = await Product.find({
            is_active: true,
            category: await listedCategoryFilter(),
        })
            .sort({
                createdAt: -1,
            })
            // The home page cards show the price after the product's offer.
            .populate('offer', 'offer_value');

        res.status(200).json(products);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Server error' });
    }
};

// Products of the listed category with this name, for the homepage sections.
// The name is matched ignoring case (category names are unique ignoring case).
const fetchSectionProducts = async (categoryName) => {
    const category = await Category.findOne({
        name: categoryName,
        is_active: true,
    }).collation({ locale: 'en', strength: 2 });
    if (!category) {
        return [];
    }

    const products = await Product.find({
        category: category._id,
        is_active: true,
    }).populate('offer', 'offer_value');
    // Prices let the home page cards show what the shirt costs:
    // price is the MRP, offerPrice the selling price, offer a % off that.
    return products.map((product) => ({
        name: product.name,
        image: product.images[0],
        id: product._id,
        price: product.price,
        offerPrice: product.offerPrice,
        offer: product.offer ? { offer_value: product.offer.offer_value } : null,
        totalStock: product.totalStock,
    }));
};

const fetchCasualProducts = async (req, res) => {
    try {
        res.status(200).json(await fetchSectionProducts('Casual'));
    } catch (error) {
        console.error('Error fetching casual products:', error);
        res.status(500).json({
            message: 'Server error. Please try again later.',
        });
    }
};

// Fetch active formal category shirts
const fetchFormalShirts = async (req, res) => {
    try {
        res.status(200).json(await fetchSectionProducts('Formal'));
    } catch (error) {
        console.error('Error fetching formal products:', error);
        res.status(500).json({
            message: 'Server error. Please try again later.',
        });
    }
};

// Fetch the active products....
const fetchActiveProduct = async (req, res) => {
    try {
        const products = await Product.find({
            is_active: true,
            category: await listedCategoryFilter(),
        }).populate('category', 'name');
        res.status(200).json(products);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Server error' });
    }
};

//Fetch the products by purticular id...
const fetchProductById = async (req, res) => {
    const { id } = req.params;
    try {
        const product = await Product.findById(id)
            .populate('category')
            .populate('offer');

        // Unlisted products, and products in an unlisted category, aren't in the shop.
        if (!product || !product.is_active || !product.category?.is_active) {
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

//Reatated products recomentation....
const fetchRelatedProducts = async (req, res) => {
    const { id } = req.params;
    try {
        const categoryListed = await Category.exists({
            _id: id,
            is_active: true,
        });
        const products = categoryListed
            ? await Product.find({
                  category: id,
                  is_active: true,
              }).populate('category', 'name')
            : [];
        if (products.length === 0) {
            return res
                .status(404)
                .json({ message: 'No products found for this category' });
        }

        res.status(200).json(products);
    } catch (error) {
        console.error('Error fetching products by category:', error);
        res.status(500).json({
            message: 'Server error. Please try again later.',
        });
    }
};

//The main products searching and filtering controller...
const advancedSearch = async (req, res) => {
    try {
        const {
            searchTerm,
            categories,
            fits,
            sleeves,
            page = 1,
            limit = 10,
            sortBy = 'createdAt',
        } = req.query;

        let query = {
            is_active: true,
            category: await listedCategoryFilter(),
        };

        if (searchTerm) {
            const pattern = escapeRegex(String(searchTerm));
            query.$or = [
                { name: { $regex: pattern, $options: 'i' } },
                { description: { $regex: pattern, $options: 'i' } },
            ];
        }

        if (categories && categories.length > 0) {
            query.category.$in = categories.split(',');
        }

        if (fits && fits.length > 0) {
            query.fit = { $in: fits.split(',') };
        }

        if (sleeves && sleeves.length > 0) {
            query.sleeve = { $in: sleeves.split(',') };
        }

        // Shirt details: comma-separated lists, e.g. colors=Navy,White.
        const detailFilters = {
            color: req.query.colors,
            fabric: req.query.fabrics,
            pattern: req.query.patterns,
            collar: req.query.collars,
        };
        for (const [field, value] of Object.entries(detailFilters)) {
            if (typeof value === 'string' && value.length > 0) {
                query[field] = { $in: value.split(',') };
            }
        }

        let sortOption = {};
        switch (sortBy) {
            case 'price_asc':
                sortOption = { offerPrice: 1 };
                break;
            case 'price_desc':
                sortOption = { offerPrice: -1 };
                break;
            case 'newest':
                sortOption = { createdAt: -1 };
                break;
            case 'a_z':
                sortOption = { name: 1 };
                break;
            case 'z_a':
                sortOption = { name: -1 };
                break;
            default:
                sortOption = { createdAt: -1 };
        }

        const [totalProducts, products] = await Promise.all([
            Product.countDocuments(query),
            Product.find(query)
                .populate('category', 'name')
                .populate('offer')
                .sort(sortOption)
                .skip((page - 1) * limit)
                .limit(Number(limit)),
        ]);

        const totalPages = Math.ceil(totalProducts / limit);

        res.status(200).json({
            products,
            currentPage: Number(page),
            totalPages,
            totalProducts,
        });
    } catch (error) {
        console.error('Error in advanced search:', error);
        res.status(500).json({
            message: 'Server error. Please try again later.',
        });
    }
};

module.exports = {
    fetchLatestProduct,
    fetchActiveProduct,
    fetchProductById,
    fetchRelatedProducts,
    advancedSearch,
    fetchCasualProducts,
    fetchFormalShirts,
};
