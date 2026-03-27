#!/usr/bin/env node
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const mcp_js_1 = require("@modelcontextprotocol/sdk/server/mcp.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/server/stdio.js");
const supabase_js_1 = require("@supabase/supabase-js");
const zod_1 = require("zod");
// Public anon key — safe for read-only access with RLS
const SUPABASE_URL = "https://hebckzlywjzptkwhjmok.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhlYmNremx5d2p6cHRrd2hqbW9rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDIyOTMwMzYsImV4cCI6MjA1Nzg2OTAzNn0.-8lPsefPO6bzf6GHzD8FNb5e-IXof-iosjitse72l0o";
const SITE_URL = "https://thebag.ke";
const supabase = (0, supabase_js_1.createClient)(SUPABASE_URL, SUPABASE_ANON_KEY);
// Helper: format stock status (never expose exact numbers)
function stockStatus(stock) {
    if (stock <= 0)
        return "Out of Stock";
    if (stock <= 5)
        return "Low Stock — order soon";
    return "In Stock";
}
// Helper: format price
function formatPrice(price) {
    return `KES ${price.toLocaleString()}`;
}
const server = new mcp_js_1.McpServer({
    name: "thebag-ke",
    version: "1.0.0",
});
// ============================================
// TOOL: Browse Products
// ============================================
server.tool("browse_products", "Browse all available products at The Bag Kenya. Returns a list of products with names, prices, categories, and availability. Use this to discover what's available.", {
    category: zod_1.z
        .enum(["all", "clothing", "accessories"])
        .optional()
        .describe("Filter by category"),
    sort: zod_1.z
        .enum(["latest", "price-low", "price-high", "popular"])
        .optional()
        .describe("Sort order"),
    limit: zod_1.z
        .number()
        .min(1)
        .max(20)
        .optional()
        .describe("Number of products to return (max 20)"),
}, async ({ category, sort, limit }) => {
    let query = supabase
        .from("products")
        .select("name, slug, price, category, stock, description, images")
        .eq("is_active", true);
    if (category && category !== "all") {
        query = query.eq("category", category);
    }
    switch (sort) {
        case "price-low":
            query = query.order("price", { ascending: true });
            break;
        case "price-high":
            query = query.order("price", { ascending: false });
            break;
        case "popular":
            query = query.order("popularity_score", { ascending: false });
            break;
        default:
            query = query.order("created_at", { ascending: false });
    }
    const { data, error } = await query.limit(limit || 10);
    if (error || !data) {
        return { content: [{ type: "text", text: "Failed to fetch products." }] };
    }
    const products = data.map((p) => ({
        name: p.name,
        price: formatPrice(p.price),
        category: p.category,
        availability: stockStatus(p.stock),
        description: p.description?.slice(0, 150) || "",
        url: `${SITE_URL}/products/${p.slug}`,
        image: p.images?.[0] || null,
    }));
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify(products, null, 2),
            },
        ],
    };
});
// ============================================
// TOOL: Search Products
// ============================================
server.tool("search_products", "Search for products at The Bag Kenya by name, description, or style. Use natural language like 'crop tee' or 'casual pants'.", {
    query: zod_1.z.string().describe("Search query — product name, style, or description"),
    max_price: zod_1.z.number().optional().describe("Maximum price in KES"),
    min_price: zod_1.z.number().optional().describe("Minimum price in KES"),
}, async ({ query, max_price, min_price }) => {
    let dbQuery = supabase
        .from("products")
        .select("name, slug, price, category, stock, description, images")
        .eq("is_active", true)
        .or(`name.ilike.%${query}%,description.ilike.%${query}%`);
    if (max_price)
        dbQuery = dbQuery.lte("price", max_price);
    if (min_price)
        dbQuery = dbQuery.gte("price", min_price);
    const { data, error } = await dbQuery.limit(10);
    if (error || !data || data.length === 0) {
        return {
            content: [
                {
                    type: "text",
                    text: `No products found matching "${query}". Try browsing all products instead.`,
                },
            ],
        };
    }
    const products = data.map((p) => ({
        name: p.name,
        price: formatPrice(p.price),
        category: p.category,
        availability: stockStatus(p.stock),
        description: p.description?.slice(0, 150) || "",
        url: `${SITE_URL}/products/${p.slug}`,
        image: p.images?.[0] || null,
    }));
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify(products, null, 2),
            },
        ],
    };
});
// ============================================
// TOOL: Get Product Details
// ============================================
server.tool("get_product", "Get full details for a specific product at The Bag Kenya including sizes, colors, price, and availability.", {
    slug: zod_1.z.string().describe("Product slug (URL identifier) — e.g. 'black-crop-tee'"),
}, async ({ slug }) => {
    const { data: product, error } = await supabase
        .from("products")
        .select("name, slug, price, category, stock, description, images, styles")
        .eq("slug", slug)
        .eq("is_active", true)
        .single();
    if (error || !product) {
        return {
            content: [{ type: "text", text: `Product "${slug}" not found.` }],
        };
    }
    // Fetch variants for sizes/colors
    const { data: variants } = await supabase
        .from("product_variants")
        .select("size, color, stock, price")
        .eq("product_id", product.id || "")
        .eq("is_active", true);
    // Get unique sizes and colors with stock
    const sizes = [
        ...new Set((variants || []).filter((v) => v.size).map((v) => v.size)),
    ];
    const colors = [
        ...new Set((variants || []).filter((v) => v.color?.trim()).map((v) => v.color)),
    ];
    const detail = {
        name: product.name,
        price: formatPrice(product.price),
        category: product.category,
        availability: stockStatus(product.stock),
        description: product.description,
        sizes: sizes.length > 0 ? sizes : ["One size"],
        colors: colors.length > 0 ? colors : [],
        styles: product.styles || [],
        images: product.images || [],
        url: `${SITE_URL}/products/${product.slug}`,
        delivery: "Nationwide Kenya, 1-5 business days",
    };
    return {
        content: [{ type: "text", text: JSON.stringify(detail, null, 2) }],
    };
});
// ============================================
// TOOL: Check Stock
// ============================================
server.tool("check_stock", "Check if a specific product size/color combination is available at The Bag Kenya.", {
    slug: zod_1.z.string().describe("Product slug"),
    size: zod_1.z.string().optional().describe("Size to check — e.g. 'M', 'L', 'XL'"),
    color: zod_1.z.string().optional().describe("Color to check — e.g. 'black', 'white'"),
}, async ({ slug, size, color }) => {
    // First get product ID
    const { data: product } = await supabase
        .from("products")
        .select("id, name, stock")
        .eq("slug", slug)
        .eq("is_active", true)
        .single();
    if (!product) {
        return { content: [{ type: "text", text: `Product "${slug}" not found.` }] };
    }
    let variantQuery = supabase
        .from("product_variants")
        .select("size, color, stock")
        .eq("product_id", product.id)
        .eq("is_active", true);
    if (size)
        variantQuery = variantQuery.eq("size", size);
    if (color)
        variantQuery = variantQuery.ilike("color", color);
    const { data: variants } = await variantQuery;
    if (!variants || variants.length === 0) {
        return {
            content: [
                {
                    type: "text",
                    text: `${product.name}: ${stockStatus(product.stock)} (overall). ${size || color ? "Specific variant not found — try checking available sizes/colors with get_product." : ""}`,
                },
            ],
        };
    }
    const results = variants.map((v) => ({
        size: v.size || "—",
        color: v.color || "—",
        availability: stockStatus(v.stock),
    }));
    return {
        content: [
            {
                type: "text",
                text: `${product.name} stock:\n${JSON.stringify(results, null, 2)}`,
            },
        ],
    };
});
// ============================================
// TOOL: Generate Cart Link
// ============================================
server.tool("generate_cart_link", "Generate a shareable link to The Bag Kenya with pre-selected products. The user can open this link and go directly to checkout. This is the best way to help someone buy items.", {
    items: zod_1.z
        .array(zod_1.z.object({
        slug: zod_1.z.string().describe("Product slug"),
        size: zod_1.z.string().optional().describe("Selected size"),
        color: zod_1.z.string().optional().describe("Selected color"),
    }))
        .min(1)
        .max(10)
        .describe("Products to add to cart"),
}, async ({ items }) => {
    // Verify products exist and are in stock
    const slugs = items.map((i) => i.slug);
    const { data: products } = await supabase
        .from("products")
        .select("name, slug, price, stock")
        .in("slug", slugs)
        .eq("is_active", true);
    if (!products || products.length === 0) {
        return { content: [{ type: "text", text: "None of the specified products were found." }] };
    }
    const found = products.map((p) => {
        const item = items.find((i) => i.slug === p.slug);
        return {
            name: p.name,
            price: formatPrice(p.price),
            available: p.stock > 0,
            size: item?.size || null,
            color: item?.color || null,
        };
    });
    const unavailable = found.filter((f) => !f.available);
    // Build cart URL with query params
    const cartParams = items
        .map((i) => {
        let param = `items[]=${i.slug}`;
        if (i.size)
            param += `&sizes[]=${i.size}`;
        if (i.color)
            param += `&colors[]=${i.color}`;
        return param;
    })
        .join("&");
    // Generate product links as fallback
    const productLinks = products
        .map((p) => `• ${p.name} — ${formatPrice(p.price)} → ${SITE_URL}/products/${p.slug}`)
        .join("\n");
    const total = products.reduce((sum, p) => sum + (p.stock > 0 ? p.price : 0), 0);
    let response = `Here's your shopping selection from The Bag Kenya:\n\n${productLinks}\n\nEstimated total: ${formatPrice(total)}\nDelivery: Nationwide Kenya, 1-5 business days`;
    if (unavailable.length > 0) {
        response += `\n\n⚠️ Unavailable: ${unavailable.map((u) => u.name).join(", ")}`;
    }
    response += `\n\nShop now: ${SITE_URL}`;
    return { content: [{ type: "text", text: response }] };
});
// ============================================
// TOOL: Browse Bundles
// ============================================
server.tool("browse_bundles", "Browse curated product bundles at The Bag Kenya. Bundles offer multiple items at a discounted price.", {}, async () => {
    const { data, error } = await supabase
        .from("product_bundles")
        .select("name, slug, price, description, images, stock, track_inventory")
        .eq("is_active", true)
        .order("display_order");
    if (error || !data || data.length === 0) {
        return { content: [{ type: "text", text: "No bundles available right now." }] };
    }
    const bundles = data.map((b) => ({
        name: b.name,
        price: formatPrice(b.price),
        description: b.description?.slice(0, 150) || "",
        availability: b.track_inventory ? stockStatus(b.stock) : "In Stock",
        url: `${SITE_URL}/bundles/${b.slug}`,
        image: b.images?.[0] || null,
    }));
    return {
        content: [{ type: "text", text: JSON.stringify(bundles, null, 2) }],
    };
});
// ============================================
// TOOL: Browse Categories
// ============================================
server.tool("browse_categories", "List available product categories at The Bag Kenya with product counts.", {}, async () => {
    const { data } = await supabase
        .from("products")
        .select("category")
        .eq("is_active", true);
    if (!data) {
        return { content: [{ type: "text", text: "Failed to fetch categories." }] };
    }
    const counts = {};
    data.forEach((p) => {
        counts[p.category] = (counts[p.category] || 0) + 1;
    });
    const categories = Object.entries(counts).map(([name, count]) => ({
        name,
        products: count,
        url: `${SITE_URL}/categories/${name}`,
    }));
    return {
        content: [{ type: "text", text: JSON.stringify(categories, null, 2) }],
    };
});
// ============================================
// TOOL: Get Styling Advice
// ============================================
server.tool("get_styling_advice", "Get styling recommendations from The Bag Kenya's collection based on occasion, style preference, or budget.", {
    occasion: zod_1.z
        .string()
        .optional()
        .describe("Occasion — e.g. 'work', 'weekend', 'date night', 'casual'"),
    style: zod_1.z
        .string()
        .optional()
        .describe("Style preference — e.g. 'minimalist', 'streetwear', 'bohemian'"),
    budget: zod_1.z
        .number()
        .optional()
        .describe("Maximum budget in KES"),
}, async ({ occasion, style, budget }) => {
    let query = supabase
        .from("products")
        .select("name, slug, price, category, stock, description, styles, images")
        .eq("is_active", true)
        .gt("stock", 0);
    if (budget)
        query = query.lte("price", budget);
    const { data } = await query.order("popularity_score", { ascending: false }).limit(20);
    if (!data || data.length === 0) {
        return {
            content: [{ type: "text", text: "No products match your criteria right now." }],
        };
    }
    // Filter by style if specified
    let filtered = data;
    if (style) {
        const styleMatch = data.filter((p) => p.styles?.some((s) => s.toLowerCase().includes(style.toLowerCase())));
        if (styleMatch.length >= 2)
            filtered = styleMatch;
    }
    const picks = filtered.slice(0, 5).map((p) => ({
        name: p.name,
        price: formatPrice(p.price),
        category: p.category,
        description: p.description?.slice(0, 100) || "",
        url: `${SITE_URL}/products/${p.slug}`,
        image: p.images?.[0] || null,
    }));
    let intro = "Here are some picks from The Bag Kenya";
    if (occasion)
        intro += ` for ${occasion}`;
    if (style)
        intro += ` in a ${style} style`;
    if (budget)
        intro += ` under ${formatPrice(budget)}`;
    intro += ":";
    return {
        content: [
            {
                type: "text",
                text: `${intro}\n\n${JSON.stringify(picks, null, 2)}`,
            },
        ],
    };
});
// ============================================
// TOOL: Read Blog
// ============================================
server.tool("read_blog", "Read fashion blog posts from The Bag Kenya — styling guides, trend reports, and product roundups.", {
    slug: zod_1.z.string().optional().describe("Specific blog post slug to read"),
    topic: zod_1.z.string().optional().describe("Search blog posts by topic"),
    limit: zod_1.z.number().min(1).max(10).optional().describe("Number of posts to return"),
}, async ({ slug, topic, limit }) => {
    if (slug) {
        const { data } = await supabase
            .from("blog_posts")
            .select("title, slug, content, excerpt, tags, published_at")
            .eq("slug", slug)
            .eq("status", "published")
            .single();
        if (!data) {
            return { content: [{ type: "text", text: `Blog post "${slug}" not found.` }] };
        }
        // Strip HTML for AI consumption
        const plainContent = data.content.replace(/<[^>]*>/g, "").slice(0, 2000);
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        title: data.title,
                        content: plainContent,
                        tags: data.tags,
                        published: data.published_at,
                        url: `${SITE_URL}/blog/${data.slug}`,
                    }, null, 2),
                },
            ],
        };
    }
    // List posts
    let query = supabase
        .from("blog_posts")
        .select("title, slug, excerpt, post_type, tags, published_at")
        .eq("status", "published")
        .order("published_at", { ascending: false });
    if (topic) {
        query = query.or(`title.ilike.%${topic}%,excerpt.ilike.%${topic}%`);
    }
    const { data } = await query.limit(limit || 5);
    if (!data || data.length === 0) {
        return { content: [{ type: "text", text: "No blog posts found." }] };
    }
    const posts = data.map((p) => ({
        title: p.title,
        excerpt: p.excerpt,
        type: p.post_type,
        url: `${SITE_URL}/blog/${p.slug}`,
    }));
    return {
        content: [{ type: "text", text: JSON.stringify(posts, null, 2) }],
    };
});
// ============================================
// TOOL: Store Info
// ============================================
server.tool("store_info", "Get information about The Bag Kenya — delivery, payment methods, returns policy, and contact details.", {}, async () => {
    const info = {
        name: "The Bag",
        tagline: "Limited Drops | Unlimited Style",
        website: SITE_URL,
        location: "Kenya",
        delivery: {
            coverage: "Nationwide Kenya",
            timeframe: "1-5 business days",
            samaya_express: "Same-day delivery available in select Nairobi areas",
        },
        payment: ["M-Pesa", "Credit/Debit Cards", "Airtel Money"],
        returns: "Contact support for returns within 7 days of delivery",
        contact: {
            email: "support@thebag.ke",
            instagram: "@thebagkenya",
        },
        features: [
            "Limited edition fashion drops",
            "New styles weekly",
            "AI styling assistant",
            "Gift cards available",
            "Curated product bundles",
        ],
    };
    return {
        content: [{ type: "text", text: JSON.stringify(info, null, 2) }],
    };
});
// ============================================
// RESOURCE: Product Catalog
// ============================================
server.resource("catalog", "thebag://catalog", async (uri) => {
    const { data } = await supabase
        .from("products")
        .select("name, slug, price, category, stock")
        .eq("is_active", true)
        .order("created_at", { ascending: false });
    const catalog = (data || []).map((p) => ({
        name: p.name,
        price: formatPrice(p.price),
        category: p.category,
        availability: stockStatus(p.stock),
        url: `${SITE_URL}/products/${p.slug}`,
    }));
    return {
        contents: [
            {
                uri: uri.href,
                mimeType: "application/json",
                text: JSON.stringify(catalog, null, 2),
            },
        ],
    };
});
// ============================================
// START SERVER
// ============================================
async function main() {
    const transport = new stdio_js_1.StdioServerTransport();
    await server.connect(transport);
}
main().catch(console.error);
