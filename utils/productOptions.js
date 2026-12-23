// Allowed values for a shirt's details. The admin product form and the shop
// filters use the same lists (cozway-frontend/src/utils/productOptions.js), so
// change both together.

const FITS = ['Slim Fit', 'Regular Fit', 'Loose Fit'];
const SLEEVES = ['Full Sleeve', 'Half Sleeve', 'Elbow Sleeve'];
const SIZES = ['S', 'M', 'L', 'XL', 'XXL'];

const COLORS = [
    'White',
    'Off-White',
    'Black',
    'Charcoal',
    'Grey',
    'Navy',
    'Blue',
    'Sky Blue',
    'Olive',
    'Green',
    'Sage',
    'Beige',
    'Brown',
    'Maroon',
    'Pink',
    'Lavender',
    'Terracotta',
    'Yellow',
    'Multicolour',
];

const FABRICS = [
    'Cotton',
    'Oxford',
    'Poplin',
    'Twill',
    'Linen',
    'Cotton Linen',
    'Denim',
    'Chambray',
    'Corduroy',
    'Flannel',
    'Satin',
    'Viscose',
];

const PATTERNS = ['Solid', 'Striped', 'Checked', 'Printed', 'Textured'];

const COLLARS = [
    'Classic',
    'Spread',
    'Cutaway',
    'Button-Down',
    'Mandarin',
    'Cuban',
];

const PRODUCT_LIMITS = {
    nameMax: 100,
    descriptionMax: 500,
    careMax: 200,
    imagesMin: 3,
    imagesMax: 5,
};

const CATEGORY_LIMITS = {
    nameMax: 50,
    descriptionMax: 300,
};

module.exports = {
    FITS,
    SLEEVES,
    SIZES,
    COLORS,
    FABRICS,
    PATTERNS,
    COLLARS,
    PRODUCT_LIMITS,
    CATEGORY_LIMITS,
};
