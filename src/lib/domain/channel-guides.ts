/** Short "where do I get the keys" steps shown in the connect dialog, one list per channel. Each line is translated where it is shown. */
export const CHANNEL_GUIDES: Record<string, { title: string; steps: string[]; note?: string }> = {
  shopify: {
    title: "How to get the Shopify keys",
    steps: [
      "Open dev.shopify.com (the Dev Dashboard) and create an app.",
      "Give the app these access scopes: read_orders, read_inventory, write_inventory, read_locations.",
      "In the app, open API access and ask for Protected customer data access: name, address, phone and email.",
      "Release a version of the app and install it on your shop.",
      "Copy the app's client ID and client secret from its Settings page and paste them here, with your shop address (your-store.myshopify.com).",
      "In Shopify, give each product the same SKU you use in Stokka.",
    ],
    note: "Only paid orders that are not yet shipped come in. Orders without a delivery address still come in; add the address in Shipping.",
  },
  woocommerce: {
    title: "How to get the WooCommerce keys",
    steps: [
      "Your shop must be on https and reachable from the internet.",
      "In WordPress go to Settings → Permalinks and choose Post name, then save.",
      "Go to WooCommerce → Settings → Advanced → REST API → Add key.",
      "Choose a user, set Permissions to Read/Write and generate the key.",
      "Copy the consumer key and the consumer secret now: the secret is not shown again.",
      "Paste them here with your shop address, and give each product the same SKU you use in Stokka.",
    ],
    note: "Orders with the status Processing come in. Stock is sent for products that have Manage stock switched on.",
  },
  ebay: {
    title: "How to get the eBay keys",
    steps: [
      "Join the free eBay Developers Program at developer.ebay.com. eBay approves new accounts by hand, which can take a day.",
      "Open Application Keys and create a keyset (Sandbox to try, Production for real).",
      "Copy the App ID and the Cert ID.",
      "Under User Tokens, add a redirect URL (a RuName) and sign in as the seller to give the app the permissions sell.fulfillment and sell.inventory.",
      "Copy the refresh token you get and paste all three here.",
      "Turn on Test mode here only while you use the Sandbox keys.",
    ],
    note: "The refresh token lasts about 18 months. When it stops working, repeat step 4.",
  },
  amazon: {
    title: "How to get the Amazon keys",
    steps: [
      "You need an Amazon seller account (Seller Central).",
      "In Seller Central go to Apps and services → Develop Apps and fill in the developer profile. Amazon approves it, which can take days.",
      "Add a new app client of type SP API with the roles for orders and inventory.",
      "Copy the LWA client ID and the LWA client secret.",
      "Open the arrow beside Edit app and choose Authorize. Copy the refresh token it shows.",
      "Paste them here with your seller ID, your marketplace ID (Italy is A11IL2PNWYXI5) and the region (eu for Europe).",
    ],
    note: "Amazon only gives customers' delivery addresses to apps with an extra permission. Without it, orders still come in, without an address.",
  },
};
