# Figma Design Inspection & ZIPPIT Rebrand Mapping

Primary Customer UI Reference inspected directly via Figma MCP: **NAA DELIVERY APP** (`fileKey: S1HxRpQQWLmPnMrfEPlxi8`, node `0:1`). The original Figma file was left unmodified.

## Inspected Frames -> Responsive ZIPPIT Implementation
| Inspected Figma Frame | Node ID | ZIPPIT Adaptation (`frontend/customer-app`) |
|---|---|---|
| `Home` | `36:9` | Responsive `#6325DB` header (`User` menu button, ZIPPIT mark, Hyderabad neighborhood picker, notification/cart badges), search input, store filter strip, and responsive 2–6 col grid over all 11 DB categories + promo card. |
| `DAIRY PRODUCTS` | `106:325` | `1px solid #E5E7EB` product cards with unit label, INR `₹` pricing, live stock badges (`In Stock` / `Low Stock` / `Out of Stock`), compare-stores modal, and inline `- qty +` counters. |
| `Cart` | `36:11` | Right slide-over drawer with horizontal item rows, circular trash/`-`/`+` buttons, and sticky checkout total bar. |
| `Checkout` / `Place Order` | `36:15` / `36:13` | Saved address selector, `UPI_SIM` / `CARD_SIM` / `COD_SIM` payment pills, transparent subtotal + delivery + platform fee breakdown, two-stage store confirmation flow. |
| `Order succes` | `36:17` | Green `#15803D` check confirmation with `#D5FA38` status pill (`#171717` text) and payment/store status actions. |
| `MENU SLIDE` / `Address` | `40:279` / `209:5306` | Left account drawer with customer auth, 2x2 quick action tiles (`My Orders`, `Notifications`, `Help & Support`, `My Addresses`), inline Hyderabad address creator, About & Terms links. |
| `my orders` / `feedback 1` / `feedback done` | `209:5762` / `219:4770` | `My Orders` live status view + 1–5 star rating modal (`POST /api/v1/support/feedback`). |

## Visual Token & Asset Migration
- **Rebrand:** Converted `NAA DELIVERY` orange palette (`#FF9500`) to finalized ZIPPIT palette (`#6325DB` primary, `#5B21B6` hover, `#D5FA38` accent with `#171717` dark text only, `#F8F8FA` background, `#FFFFFF` cards).
- **Extracted Assets:** Downloaded 11 category images + promotional banner (`promo-banner.png`) + `zippit-bike.svg` into `frontend/customer-app/public/assets/`. Converted all prices from `$`/`Rp.` to INR (`₹`).
- **Missing Screens Created:** Expanded `customer-app` cleanly to desktop breakpoints and created `admin-dashboard`, `delivery-partner`, and `store-partner` using the unified visual tokens.
