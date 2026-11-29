import { PrismaClient } from '@prisma/client';

export const SEED_CATEGORIES = [
  { id: '60000000-0000-4000-8000-000000000001', slug: 'home-grocery', name: 'Home Grocery', description: 'Staples, grains, pulses, cooking oils, and daily pantry needs', imageUrl: '/assets/categories/home-grocery.png', sortOrder: 1 },
  { id: '60000000-0000-4000-8000-000000000002', slug: 'vegetables', name: 'Vegetables', description: 'Farm-fresh seasonal vegetables, leafy greens, and fruits', imageUrl: '/assets/categories/vegetables.png', sortOrder: 2 },
  { id: '60000000-0000-4000-8000-000000000003', slug: 'dairy-products', name: 'Dairy Products', description: 'Fresh milk, curd, paneer, ghee, butter, and dairy essentials', imageUrl: '/assets/categories/dairy-products.png', sortOrder: 3 },
  { id: '60000000-0000-4000-8000-000000000004', slug: 'pooja-items', name: 'Pooja Items', description: 'Agarbatti, camphor, diyas, kumkum, and festival essentials', imageUrl: '/assets/categories/pooja-items.png', sortOrder: 4 },
  { id: '60000000-0000-4000-8000-000000000005', slug: 'biryani', name: 'Biryani', description: 'Authentic Hyderabadi dum biryanis, kebabs, and accompaniments', imageUrl: '/assets/categories/biryani.png', sortOrder: 5 },
  { id: '60000000-0000-4000-8000-000000000006', slug: 'snacks-and-fast-food', name: 'Snacks and Fast Food', description: 'Burgers, pizzas, samosas, puffs, and evening bites', imageUrl: '/assets/categories/snacks-fastfood.png', sortOrder: 6 },
  { id: '60000000-0000-4000-8000-000000000007', slug: 'soft-drinks', name: 'Soft Drinks', description: 'Chilled sodas, fruit juices, buttermilk, and sparkling beverages', imageUrl: '/assets/categories/soft-drinks.png', sortOrder: 7 },
  { id: '60000000-0000-4000-8000-000000000008', slug: 'tiffins', name: 'Tiffins', description: 'Hot idli, crispy dosa, vada, pesarattu, and South Indian breakfast', imageUrl: '/assets/categories/tiffins.png', sortOrder: 8 },
  { id: '60000000-0000-4000-8000-000000000009', slug: 'fish-and-meat', name: 'Fish and Meat', description: 'Cleaned curry-cut fish, prawns, country chicken, and mutton', imageUrl: '/assets/categories/fish-meat.png', sortOrder: 9 },
  { id: '60000000-0000-4000-8000-000000000010', slug: 'women-and-baby-care', name: 'Women and Baby Care', description: 'Baby diapers, wipes, formula, and feminine hygiene care', imageUrl: '/assets/categories/women-baby-care.png', sortOrder: 10 },
  { id: '60000000-0000-4000-8000-000000000011', slug: 'cakes-and-sweets', name: 'Cakes and Sweets', description: 'Celebration cakes, traditional Telugu mithai, and dry fruit boxes', imageUrl: '/assets/categories/cakes-sweets.png', sortOrder: 11 },
] as const;

interface SeedItemDef {
  sku: string;
  name: string;
  brand: string;
  unitLabel: string;
  categorySlug: string;
  basePricePaise: number;
  mrpPaise: number;
  isPerishable: boolean;
}

const CATALOG_PRODUCTS: SeedItemDef[] = [
  // Home Grocery (20 canonical items: 15 at FreshMart, 15 at Daily Basket -> 10 overlapping)
  { sku: 'GRO-001', name: 'Aashirvaad Shudh Chakki Atta', brand: 'Aashirvaad', unitLabel: '5 kg', categorySlug: 'home-grocery', basePricePaise: 27500, mrpPaise: 31000, isPerishable: false },
  { sku: 'GRO-002', name: 'India Gate Classic Basmati Rice', brand: 'India Gate', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePrice: 14500, basePricePaise: 14500, mrpPaise: 17000, isPerishable: false } as unknown as SeedItemDef,
  { sku: 'GRO-003', name: 'Tata Sampann Toor Dal', brand: 'Tata Sampann', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePaise: 17200, mrpPaise: 19500, isPerishable: false },
  { sku: 'GRO-004', name: 'Freedom Refined Sunflower Oil', brand: 'Freedom', unitLabel: '1 L', categorySlug: 'home-grocery', basePricePaise: 13800, mrpPaise: 15500, isPerishable: false },
  { sku: 'GRO-005', name: 'Tata Salt Iodized Vacuum Evaporated', brand: 'Tata', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePaise: 2600, mrpPaise: 2800, isPerishable: false },
  { sku: 'GRO-006', name: 'Harvest Gold White Bread', brand: 'Harvest Gold', unitLabel: '400 g', categorySlug: 'home-grocery', basePricePaise: 4500, mrpPaise: 4800, isPerishable: true },
  { sku: 'GRO-007', name: 'Farm Fresh Brown Eggs Pack', brand: 'Zippit Farms', unitLabel: '6 pcs', categorySlug: 'home-grocery', basePricePaise: 5400, mrpPaise: 6000, isPerishable: true },
  { sku: 'GRO-008', name: 'Red Label Natural Care Tea', brand: 'Brooke Bond', unitLabel: '250 g', categorySlug: 'home-grocery', basePricePaise: 14200, mrpPaise: 15500, isPerishable: false },
  { sku: 'GRO-009', name: 'Bru Instant Coffee Pouch', brand: 'Bru', unitLabel: '100 g', categorySlug: 'home-grocery', basePricePaise: 18500, mrpPaise: 20500, isPerishable: false },
  { sku: 'GRO-010', name: 'Maggi 2-Minute Masala Noodles', brand: 'Maggi', unitLabel: '420 g (6-pack)', categorySlug: 'home-grocery', basePricePaise: 8400, mrpPaise: 9000, isPerishable: false },
  { sku: 'GRO-011', name: 'Surf Excel Easy Wash Detergent', brand: 'Surf Excel', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePaise: 13200, mrpPaise: 14800, isPerishable: false },
  { sku: 'GRO-012', name: 'Vim Dishwash Gel Lemon', brand: 'Vim', unitLabel: '500 ml', categorySlug: 'home-grocery', basePricePaise: 10900, mrpPaise: 12000, isPerishable: false },
  { sku: 'GRO-013', name: 'Everest Turmeric Powder', brand: 'Everest', unitLabel: '200 g', categorySlug: 'home-grocery', basePricePaise: 6200, mrpPaise: 6800, isPerishable: false },
  { sku: 'GRO-014', name: 'Fortune Chana Besan', brand: 'Fortune', unitLabel: '500 g', categorySlug: 'home-grocery', basePricePaise: 6800, mrpPaise: 7500, isPerishable: false },
  { sku: 'GRO-015', name: 'MTR Idli Rava', brand: 'MTR', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePaise: 7400, mrpPaise: 8200, isPerishable: false },
  { sku: 'GRO-016', name: 'Sona Masoori Raw Rice', brand: 'Lal Qilla', unitLabel: '5 kg', categorySlug: 'home-grocery', basePricePaise: 32500, mrpPaise: 36000, isPerishable: false },
  { sku: 'GRO-017', name: 'Tata Sampann Moong Dal', brand: 'Tata Sampann', unitLabel: '500 g', categorySlug: 'home-grocery', basePricePaise: 8900, mrpPaise: 9800, isPerishable: false },
  { sku: 'GRO-018', name: 'Parry Pure White Sugar', brand: 'EID Parry', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePaise: 4900, mrpPaise: 5400, isPerishable: false },
  { sku: 'GRO-019', name: 'Colgate Strong Teeth Toothpaste', brand: 'Colgate', unitLabel: '200 g', categorySlug: 'home-grocery', basePricePaise: 11200, mrpPaise: 12500, isPerishable: false },
  { sku: 'GRO-020', name: 'Quaker Rolled Oats', brand: 'Quaker', unitLabel: '1 kg', categorySlug: 'home-grocery', basePricePaise: 17900, mrpPaise: 19900, isPerishable: false },

  // Dairy Products (12 canonical items: 10 at FreshMart, 10 at Daily Basket -> 8 overlapping)
  { sku: 'DAI-001', name: 'Dodla Toned Milk', brand: 'Dodla', unitLabel: '500 ml', categorySlug: 'dairy-products', basePricePaise: 2800, mrpPaise: 3000, isPerishable: true },
  { sku: 'DAI-002', name: 'Hatsun Cow Milk', brand: 'Hatsun', unitLabel: '500 ml', categorySlug: 'dairy-products', basePricePaise: 3100, mrpPaise: 3200, isPerishable: true },
  { sku: 'DAI-003', name: 'Arokya Full Cream Milk', brand: 'Arokya', unitLabel: '500 ml', categorySlug: 'dairy-products', basePricePaise: 3300, mrpPaise: 3500, isPerishable: true },
  { sku: 'DAI-004', name: 'Sangam Dairy Milk', brand: 'Sangam', unitLabel: '500 ml', categorySlug: 'dairy-products', basePricePaise: 2900, mrpPaise: 3100, isPerishable: true },
  { sku: 'DAI-005', name: 'Dodla Tasty Curd', brand: 'Dodla', unitLabel: '400 g', categorySlug: 'dairy-products', basePricePaise: 3800, mrpPaise: 4000, isPerishable: true },
  { sku: 'DAI-006', name: 'Hatsun Fresh Curd', brand: 'Hatsun', unitLabel: '400 g', categorySlug: 'dairy-products', basePricePaise: 4200, mrpPaise: 4500, isPerishable: true },
  { sku: 'DAI-007', name: 'GRB Pure Cow Ghee', brand: 'GRB', unitLabel: '200 ml', categorySlug: 'dairy-products', basePricePaise: 16500, mrpPaise: 18000, isPerishable: false },
  { sku: 'DAI-008', name: 'Amul Malai Paneer', brand: 'Amul', unitLabel: '200 g', categorySlug: 'dairy-products', basePricePaise: 8900, mrpPaise: 9500, isPerishable: true },
  { sku: 'DAI-009', name: 'Amul Pasteurised Butter', brand: 'Amul', unitLabel: '100 g', categorySlug: 'dairy-products', basePricePaise: 5600, mrpPaise: 5800, isPerishable: true },
  { sku: 'DAI-010', name: 'Heritage Doodh Peda Pack', brand: 'Heritage', unitLabel: '250 g', categorySlug: 'dairy-products', basePricePaise: 12000, mrpPaise: 13500, isPerishable: true },
  { sku: 'DAI-011', name: 'Arokya Thick Curd Pouch', brand: 'Arokya', unitLabel: '500 g', categorySlug: 'dairy-products', basePricePaise: 4400, mrpPaise: 4800, isPerishable: true },
  { sku: 'DAI-012', name: 'Amul Cheese Slices', brand: 'Amul', unitLabel: '200 g', categorySlug: 'dairy-products', basePricePaise: 13500, mrpPaise: 14500, isPerishable: true },

  // Women and Baby Care (10 canonical items: 8 at FreshMart, 7 at Daily Basket -> 5 overlapping)
  { sku: 'WBC-001', name: 'Pampers Active Baby Diapers M', brand: 'Pampers', unitLabel: '42 pcs', categorySlug: 'women-and-baby-care', basePricePaise: 59900, mrpPaise: 69900, isPerishable: false },
  { sku: 'WBC-002', name: 'Johnson Baby Soft Wipes', brand: 'Johnsons', unitLabel: '72 wipes', categorySlug: 'women-and-baby-care', basePricePaise: 16900, mrpPaise: 19000, isPerishable: false },
  { sku: 'WBC-003', name: 'Whisper Ultra Clean XL+', brand: 'Whisper', unitLabel: '30 pads', categorySlug: 'women-and-baby-care', basePricePaise: 31500, mrpPaise: 34900, isPerishable: false },
  { sku: 'WBC-004', name: 'Cerelac Wheat Apple Cereal', brand: 'Nestle', unitLabel: '300 g', categorySlug: 'women-and-baby-care', basePricePaise: 27500, mrpPaise: 29500, isPerishable: false },
  { sku: 'WBC-005', name: 'Himalaya Gentle Baby Wash', brand: 'Himalaya', unitLabel: '400 ml', categorySlug: 'women-and-baby-care', basePricePaise: 24500, mrpPaise: 28000, isPerishable: false },
  { sku: 'WBC-006', name: 'Sebamed Baby Lotion', brand: 'Sebamed', unitLabel: '200 ml', categorySlug: 'women-and-baby-care', basePricePaise: 54000, mrpPaise: 61000, isPerishable: false },
  { sku: 'WBC-007', name: 'Stayfree Secure Cottony XL', brand: 'Stayfree', unitLabel: '24 pads', categorySlug: 'women-and-baby-care', basePricePaise: 18500, mrpPaise: 21000, isPerishable: false },
  { sku: 'WBC-008', name: 'MamyPoko Pants Extra Absorb L', brand: 'MamyPoko', unitLabel: '38 pcs', categorySlug: 'women-and-baby-care', basePricePaise: 54900, mrpPaise: 62000, isPerishable: false },
  { sku: 'WBC-009', name: 'Johnson Baby Powder Classic', brand: 'Johnsons', unitLabel: '200 g', categorySlug: 'women-and-baby-care', basePricePaise: 15500, mrpPaise: 17500, isPerishable: false },
  { sku: 'WBC-010', name: 'Nivea Soft Light Moisturiser', brand: 'Nivea', unitLabel: '200 ml', categorySlug: 'women-and-baby-care', basePricePaise: 29500, mrpPaise: 34000, isPerishable: false },

  // Pooja Items (7 at FreshMart)
  { sku: 'POO-001', name: 'Cycle Pure Three-in-One Agarbatti', brand: 'Cycle', unitLabel: '100 sticks', categorySlug: 'pooja-items', basePricePaise: 5500, mrpPaise: 6000, isPerishable: false },
  { sku: 'POO-002', name: 'Mangaldeep Camphor Tablets', brand: 'Mangaldeep', unitLabel: '100 g', categorySlug: 'pooja-items', basePricePaise: 11500, mrpPaise: 13000, isPerishable: false },
  { sku: 'POO-003', name: 'Pure Sesame Pooja Til Oil', brand: 'Deepam', unitLabel: '500 ml', categorySlug: 'pooja-items', basePricePaise: 16500, mrpPaise: 18500, isPerishable: false },
  { sku: 'POO-004', name: 'Pasupu Kumkum Pooja Combo', brand: 'Sri Sai', unitLabel: '100 g', categorySlug: 'pooja-items', basePricePaise: 4500, mrpPaise: 5500, isPerishable: false },
  { sku: 'POO-005', name: 'Handcrafted Terracotta Diyas', brand: 'Artisan', unitLabel: '12 pcs', categorySlug: 'pooja-items', basePricePaise: 6000, mrpPaise: 7500, isPerishable: false },
  { sku: 'POO-006', name: 'Cotton Pooja Wicks Long Pack', brand: 'Deepam', unitLabel: '150 wicks', categorySlug: 'pooja-items', basePricePaise: 3000, mrpPaise: 3500, isPerishable: false },
  { sku: 'POO-007', name: 'Bhimasena Karpooram & Sambrani Cups', brand: 'Cycle', unitLabel: '12 cups', categorySlug: 'pooja-items', basePricePaise: 8500, mrpPaise: 9500, isPerishable: false },

  // Soft Drinks (8 at Daily Basket)
  { sku: 'DRK-001', name: 'Coca-Cola Original Can', brand: 'Coca-Cola', unitLabel: '300 ml', categorySlug: 'soft-drinks', basePricePaise: 4000, mrpPaise: 4000, isPerishable: false },
  { sku: 'DRK-002', name: 'Thums Up Strong Bottle', brand: 'Thums Up', unitLabel: '750 ml', categorySlug: 'soft-drinks', basePricePaise: 4500, mrpPaise: 4800, isPerishable: false },
  { sku: 'DRK-003', name: 'Sprite Lemon-Lime Pet', brand: 'Sprite', unitLabel: '750 ml', categorySlug: 'soft-drinks', basePricePaise: 4500, mrpPaise: 4800, isPerishable: false },
  { sku: 'DRK-004', name: 'Paper Boat Aamras Mango Drink', brand: 'Paper Boat', unitLabel: '250 ml', categorySlug: 'soft-drinks', basePricePaise: 3500, mrpPaise: 4000, isPerishable: false },
  { sku: 'DRK-005', name: 'Real Mixed Fruit Juice', brand: 'Real', unitLabel: '1 L', categorySlug: 'soft-drinks', basePricePaise: 11500, mrpPaise: 13000, isPerishable: false },
  { sku: 'DRK-006', name: 'Amul Masti Spiced Buttermilk', brand: 'Amul', unitLabel: '200 ml', categorySlug: 'soft-drinks', basePricePaise: 1800, mrpPaise: 2000, isPerishable: true },
  { sku: 'DRK-007', name: 'Red Bull Energy Drink', brand: 'Red Bull', unitLabel: '250 ml', categorySlug: 'soft-drinks', basePricePaise: 12500, mrpPaise: 12500, isPerishable: false },
  { sku: 'DRK-008', name: 'Kinley Club Soda Bottle', brand: 'Kinley', unitLabel: '750 ml', categorySlug: 'soft-drinks', basePricePaise: 2200, mrpPaise: 2500, isPerishable: false },

  // Vegetables & Fruits (25 at Green Harvest)
  ...([
    ['VEG-001', 'Fresh Desi Tomatoes', '500 g', 2400, 3000],
    ['VEG-002', 'Kurnool Red Onions', '1 kg', 4200, 4800],
    ['VEG-003', 'Agra Potatoes', '1 kg', 3600, 4200],
    ['VEG-004', 'Tender Green Okra (Bhindi)', '500 g', 3400, 4000],
    ['VEG-005', 'Fresh Coriander Bunch', '100 g', 1500, 2000],
    ['VEG-006', 'Curry Leaves & Mint Combo', '100 g', 1800, 2200],
    ['VEG-007', 'Ooty Carrots', '500 g', 3800, 4500],
    ['VEG-008', 'French Green Beans', '250 g', 2800, 3500],
    ['VEG-009', 'Green Capsicum', '500 g', 4200, 4800],
    ['VEG-010', 'Fresh Cauliflower', '1 pc', 4500, 5200],
    ['VEG-011', 'Palak (Spinach) Leaves', '250 g', 2000, 2500],
    ['VEG-012', 'Gongura (Sorrel) Leaves', '250 g', 2500, 3000],
    ['VEG-013', 'Bottle Gourd (Sorakaya)', '1 pc', 3500, 4000],
    ['VEG-014', 'Ridge Gourd (Beerakaya)', '500 g', 3800, 4500],
    ['VEG-015', 'Fresh Ginger Root', '200 g', 3600, 4200],
    ['VEG-016', 'Dry Garlic Bulbs', '250 g', 5800, 6500],
    ['VEG-017', 'Green Chillies Guntur', '200 g', 2200, 2800],
    ['VEG-018', 'Kagzi Fresh Lemons', '6 pcs', 3000, 3600],
    ['VEG-019', 'Yelakki Bananas', '500 g', 4800, 5500],
    ['VEG-020', 'Shimla Royal Gala Apples', '4 pcs', 14900, 17000],
    ['VEG-021', 'Bhagwa Pomegranates', '500 g', 11000, 12500],
    ['VEG-022', 'Nagpur Sweet Oranges', '1 kg', 9500, 11000],
    ['VEG-023', 'Kiran Striped Watermelon', '1 pc (~2.5kg)', 8500, 10000],
    ['VEG-024', 'Drumsticks (Moringa)', '250 g', 3200, 3800],
    ['VEG-025', 'Purple Brinjal Small', '500 g', 3400, 4000],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Green Harvest Fresh', unitLabel, categorySlug: 'vegetables', basePricePaise, mrpPaise, isPerishable: true,
  })),

  // Royal Kitchen: Biryani (12) + Tiffins (10) + Snacks (8) = 30
  ...([
    ['BIR-001', 'Hyderabadi Chicken Dum Biryani', 'Regular (600 g)', 26900, 29900],
    ['BIR-002', 'Hyderabadi Mutton Dum Biryani', 'Regular (600 g)', 34900, 38900],
    ['BIR-003', 'Special Boneless Chicken 65 Biryani', '700 g', 31900, 34900],
    ['BIR-004', 'Royal Zafrani Veg Dum Biryani', '600 g', 21900, 24900],
    ['BIR-005', 'Paneer Tikka Dum Biryani', '600 g', 24900, 27900],
    ['BIR-006', 'Nizami Egg Roast Biryani', '600 g', 22900, 25900],
    ['BIR-007', 'Kaju Mushroom Fry Biryani', '600 g', 25900, 28900],
    ['BIR-008', 'Chicken Family Pack Biryani', 'Serves 4', 79900, 89900],
    ['BIR-009', 'Mutton Family Pack Biryani', 'Serves 4', 99900, 109900],
    ['BIR-010', 'Chicken Haleem (Seasonal Special)', '400 g', 27900, 30000],
    ['BIR-011', 'Mirchi Ka Salan & Onion Raita Add-on', '250 ml', 4900, 6000],
    ['BIR-012', 'Double Ka Meetha Royal Bowl', '200 g', 11900, 13500],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Royal Kitchen', unitLabel, categorySlug: 'biryani', basePricePaise, mrpPaise, isPerishable: true,
  })),
  ...([
    ['TIF-001', 'Ghee Karam Idli (4 pcs)', '4 pcs + chutneys', 7500, 8500],
    ['TIF-002', 'Crispy Masala Dosa', '1 pc + sambar', 9500, 11000],
    ['TIF-003', 'MLA Pesarattu Upma Dosa', '1 pc', 10500, 12000],
    ['TIF-004', 'Medu Vada Plate (3 pcs)', '3 pcs', 8000, 9000],
    ['TIF-005', 'Mysore Bonda (4 pcs)', '4 pcs', 7500, 8500],
    ['TIF-006', 'Poori Bhaji Combo (3 pcs)', '3 pooris', 9000, 10000],
    ['TIF-007', 'Onion Rava Dosa', '1 pc', 11000, 12500],
    ['TIF-008', 'Sambar Button Idli Bowl', '8 mini idlis', 8500, 9500],
    ['TIF-009', 'Ghee Pongal Plate', '300 g', 8500, 9500],
    ['TIF-010', 'Filter Kaapi Brass Flask', '250 ml', 6500, 7500],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Royal Kitchen Tiffins', unitLabel, categorySlug: 'tiffins', basePricePaise, mrpPaise, isPerishable: true,
  })),
  ...([
    ['SNK-001', 'Crispy Chicken Burger', '1 pc', 14900, 16900],
    ['SNK-002', 'Veg Cheese Grill Burger', '1 pc', 11900, 13900],
    ['SNK-003', 'Farmhouse Thin Crust Pizza', 'Medium 9 inch', 28900, 32900],
    ['SNK-004', 'Chicken Tikka Masala Pizza', 'Medium 9 inch', 33900, 37900],
    ['SNK-005', 'Peri Peri French Fries', '180 g', 9900, 11500],
    ['SNK-006', 'Paneer Kathi Roll', '1 roll', 13900, 15500],
    ['SNK-007', 'Chicken 65 Starter Box', '250 g', 21900, 24900],
    ['SNK-008', 'Veg Schezwan Hakka Noodles', '450 g', 16900, 18900],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Royal Kitchen Express', unitLabel, categorySlug: 'snacks-and-fast-food', basePricePaise, mrpPaise, isPerishable: true,
  })),

  // Fresh Cuts: Fish & Meat (15)
  ...([
    ['FSH-001', 'Fresh Rohu Fish Curry Cut', '500 g', 19900, 23000],
    ['FSH-002', 'Korameenu (Murrel) Boneless Cubes', '500 g', 44900, 49000],
    ['FSH-003', 'Cleaned White Tiger Prawns', '250 g', 27900, 31000],
    ['FSH-004', 'Apollo Fish Boneless Fillets', '500 g', 38900, 42000],
    ['FSH-005', 'Vanjaram (Seer Fish) Steaks', '500 g', 54900, 59900],
    ['MET-001', 'Skinless Chicken Curry Cut', '500 g', 15500, 17500],
    ['MET-002', 'Boneless Chicken Breast Fillet', '500 g', 19500, 22000],
    ['MET-003', 'Chicken Drumsticks (Tangdi)', '500 g', 18500, 21000],
    ['MET-004', 'Chicken Lollipop Frenched', '10 pcs (500 g)', 21000, 24000],
    ['MET-005', 'Tender Goat Mutton Curry Cut', '500 g', 46900, 51000],
    ['MET-006', 'Mutton Kheema (Minced)', '500 g', 48900, 53000],
    ['MET-007', 'Mutton Biryani Cut Pieces', '500 g', 47900, 52000],
    ['MET-008', 'Country Chicken (Natu Kodi) Cut', '500 g', 29500, 33000],
    ['MET-009', 'Chicken Wings Spicy Marinade Ready', '500 g', 17500, 19900],
    ['MET-010', 'Mutton Payaa Soup Bones', '500 g', 34900, 38000],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Fresh Cuts', unitLabel, categorySlug: 'fish-and-meat', basePricePaise, mrpPaise, isPerishable: true,
  })),

  // Sweet Cravings: Cakes & Sweets (12) + Snacks (8) = 20
  ...([
    ['CAK-001', 'Belgian Dark Chocolate Truffle Cake', '500 g', 54900, 59900],
    ['CAK-002', 'Red Velvet Cream Cheese Cake', '500 g', 59900, 64900],
    ['CAK-003', 'Pineapple Fresh Cream Pastry (2 pcs)', '2 pcs', 15900, 18000],
    ['CAK-004', 'Assorted Glazed Donut Box', '4 pcs', 24900, 28000],
    ['CAK-005', 'Kaju Katli Silver Leaf Box', '250 g', 31900, 35000],
    ['CAK-006', 'Atreyapuram Bellam Pootharekulu', '10 pcs', 22900, 26000],
    ['CAK-007', 'Ghee Motichoor Laddu Box', '500 g', 27900, 31000],
    ['CAK-008', 'Mysore Pak Pure Ghee', '250 g', 19900, 22500],
    ['CAK-009', 'Badam Halwa Warm Jar', '250 g', 25900, 28500],
    ['CAK-010', 'Kakinada Kaja Traditional Pack', '500 g', 21900, 24500],
    ['CAK-011', 'Choco Lava Molten Cup (2 pcs)', '2 pcs', 16900, 19000],
    ['CAK-012', 'Rasmalai Saffron Tub', '4 pcs', 19900, 22000],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Sweet Cravings', unitLabel, categorySlug: 'cakes-and-sweets', basePricePaise, mrpPaise, isPerishable: true,
  })),
  ...([
    ['SCS-001', 'Punjabi Aloo Samosa (4 pcs)', '4 pcs', 8900, 10000],
    ['SCS-002', 'Bakery Crispy Egg Puff (2 pcs)', '2 pcs', 7500, 8500],
    ['SCS-003', 'Hyderabad Osmania Biscuits Tin', '400 g', 16500, 18500],
    ['SCS-004', 'Spicy Kara Boondi Mixture', '250 g', 9500, 11000],
    ['SCS-005', 'Chekkalu Rice Crackers Pack', '250 g', 10500, 12000],
    ['SCS-006', 'Paneer Puff Bakery Special (2 pcs)', '2 pcs', 8500, 9500],
    ['SCS-007', 'Garlic Butter Croissant', '2 pcs', 13900, 15500],
    ['SCS-008', 'Masala Peanuts Roasted Pack', '200 g', 7900, 9000],
  ] as const).map(([sku, name, unitLabel, basePricePaise, mrpPaise]) => ({
    sku, name, brand: 'Sweet Cravings Bakery', unitLabel, categorySlug: 'snacks-and-fast-food', basePricePaise, mrpPaise, isPerishable: true,
  })),
];

const FRESH_FRUIT_SKUS = new Set(['VEG-019', 'VEG-020', 'VEG-021', 'VEG-022', 'VEG-023']);

const FRESH_FRUITS_CATEGORY = {
  id: '60000000-0000-4000-8000-000000000012',
  name: 'Fresh Fruits',
  slug: 'fresh-fruits',
  description: 'Handpicked orchard and tropical fruits delivered fresh',
  imageUrl: '/assets/categories/fresh-fruits.svg',
  sortOrder: 3,
};

export function buildSeedListings() {
  const categories = [
    ...SEED_CATEGORIES.map((c) => ({
      ...c,
      sortOrder: c.sortOrder >= 3 ? c.sortOrder + 1 : c.sortOrder,
    })),
    FRESH_FRUITS_CATEGORY,
  ].sort((a, b) => a.sortOrder - b.sortOrder);

  // Normalize item 2 typo safety + separate Fresh Fruits category + unique per-SKU asset mapping
  const products = CATALOG_PRODUCTS.map((p, idx) => ({
    ...p,
    categorySlug: FRESH_FRUIT_SKUS.has(p.sku) ? 'fresh-fruits' : p.categorySlug,
    imageUrl: `/assets/skus/${p.sku}.svg`,
    id: `70000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
    basePricePaise: p.basePricePaise,
  }));
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const pick = (skus: string[]) => skus.map((sku) => bySku.get(sku)!);

  const freshMartProducts = pick([
    'GRO-001','GRO-002','GRO-003','GRO-004','GRO-005','GRO-006','GRO-007','GRO-008','GRO-009','GRO-010','GRO-011','GRO-012','GRO-013','GRO-014','GRO-015',
    'DAI-001','DAI-002','DAI-003','DAI-004','DAI-005','DAI-006','DAI-007','DAI-008','DAI-009','DAI-010',
    'WBC-001','WBC-002','WBC-003','WBC-004','WBC-005','WBC-006','WBC-007','WBC-008',
    'POO-001','POO-002','POO-003','POO-004','POO-005','POO-006','POO-007',
  ]); // 40

  const dailyBasketProducts = pick([
    'GRO-001','GRO-002','GRO-003','GRO-004','GRO-005','GRO-006','GRO-007','GRO-008','GRO-009','GRO-010','GRO-016','GRO-017','GRO-018','GRO-019','GRO-020',
    'DAI-001','DAI-002','DAI-003','DAI-005','DAI-006','DAI-007','DAI-008','DAI-009','DAI-011','DAI-012',
    'DRK-001','DRK-002','DRK-003','DRK-004','DRK-005','DRK-006','DRK-007','DRK-008',
    'WBC-001','WBC-002','WBC-003','WBC-004','WBC-005','WBC-009','WBC-010',
  ]); // 40

  const greenHarvestProducts = products.filter((p) => p.categorySlug === 'vegetables' || p.categorySlug === 'fresh-fruits'); // 25
  const royalKitchenProducts = products.filter((p) => ['biryani', 'tiffins'].includes(p.categorySlug) || p.sku.startsWith('SNK-')); // 30
  const freshCutsProducts = products.filter((p) => p.categorySlug === 'fish-and-meat'); // 15
  const sweetCravingsProducts = products.filter((p) => p.categorySlug === 'cakes-and-sweets' || p.sku.startsWith('SCS-')); // 20

  const storeBatches = [
    { storeId: '50000000-0000-4000-8000-000000000001', ownerUserId: '20000000-0000-4000-8000-000000000001', storeName: 'FreshMart Supermarket', items: freshMartProducts, priceDeltaPaise: 0 },
    { storeId: '50000000-0000-4000-8000-000000000002', ownerUserId: '20000000-0000-4000-8000-000000000002', storeName: 'Daily Basket', items: dailyBasketProducts, priceDeltaPaise: 300 },
    { storeId: '50000000-0000-4000-8000-000000000003', ownerUserId: '20000000-0000-4000-8000-000000000003', storeName: 'Green Harvest', items: greenHarvestProducts, priceDeltaPaise: 0 },
    { storeId: '50000000-0000-4000-8000-000000000004', ownerUserId: '20000000-0000-4000-8000-000000000004', storeName: 'Royal Kitchen', items: royalKitchenProducts, priceDeltaPaise: 0 },
    { storeId: '50000000-0000-4000-8000-000000000005', ownerUserId: '20000000-0000-4000-8000-000000000005', storeName: 'Fresh Cuts', items: freshCutsProducts, priceDeltaPaise: 0 },
    { storeId: '50000000-0000-4000-8000-000000000006', ownerUserId: '20000000-0000-4000-8000-000000000006', storeName: 'Sweet Cravings', items: sweetCravingsProducts, priceDeltaPaise: 0 },
  ];

  const listings: Array<{
    id: string;
    storeId: string;
    ownerUserId: string;
    storeName: string;
    productId: string;
    sku: string;
    name: string;
    pricePaise: number;
    mrpPaise: number;
  }> = [];

  let counter = 1;
  for (const batch of storeBatches) {
    for (const prod of batch.items) {
      const id = `80000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
      counter += 1;
      const pricePaise = Math.min(prod.basePricePaise + batch.priceDeltaPaise, prod.mrpPaise);
      listings.push({
        id,
        storeId: batch.storeId,
        ownerUserId: batch.ownerUserId,
        storeName: batch.storeName,
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        pricePaise,
        mrpPaise: prod.mrpPaise,
      });
    }
  }

  return { categories, products, listings };
}

export async function seedCatalogDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed catalog');
  }
  const { categories, products, listings } = buildSeedListings();
  const catIdBySlug = new Map(categories.map((c) => [c.slug, c.id]));

  for (const c of categories) {
    await prisma.category.upsert({
      where: { id: c.id },
      update: { name: c.name, slug: c.slug, description: c.description, imageUrl: c.imageUrl, sortOrder: c.sortOrder },
      create: { ...c },
    });
  }

  for (const p of products) {
    const categoryId = catIdBySlug.get(p.categorySlug)!;
    const imageUrl = p.imageUrl ?? `/assets/skus/${p.sku}.svg`;
    await prisma.product.upsert({
      where: { id: p.id },
      update: { name: p.name, brand: p.brand, unitLabel: p.unitLabel, imageUrl, isPerishable: p.isPerishable, categoryId },
      create: {
        id: p.id,
        categoryId,
        sku: p.sku,
        name: p.name,
        brand: p.brand,
        description: `${p.name} (${p.unitLabel}) sourced fresh for Hyderabad delivery`,
        unitLabel: p.unitLabel,
        imageUrl,
        isPerishable: p.isPerishable,
      },
    });
  }

  for (const l of listings) {
    await prisma.storeListing.upsert({
      where: { storeId_productId: { storeId: l.storeId, productId: l.productId } },
      update: { pricePaise: l.pricePaise, mrpPaise: l.mrpPaise, storeName: l.storeName },
      create: {
        id: l.id,
        storeId: l.storeId,
        ownerUserId: l.ownerUserId,
        productId: l.productId,
        storeName: l.storeName,
        pricePaise: l.pricePaise,
        mrpPaise: l.mrpPaise,
      },
    });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedCatalogDatabase(prisma)
    .then(() => process.stdout.write('Catalog seed complete: 12 categories and 170 store listings.\n'))
    .finally(() => prisma.$disconnect());
}
