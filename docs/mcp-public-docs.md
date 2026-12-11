# Stokka for Claude: setup and use (DRAFT for review)

*Draft prepared for TiTech Digital. Not published. Replace [bracketed] items before publication.*

Stokka for Claude lets you work in your Stokka warehouse account by talking to Claude: look up stock, check and create orders, receive deliveries, run counts, and more. Claude acts **as you**, with the permissions of your Stokka role. Anything you could not do in Stokka, Claude cannot do either.

## What you need
* A Stokka account (ask your administrator if you do not have one) and its company code.
* A Claude plan that supports custom or directory connectors. On a team plan, an owner may need to allow the connector first.

## Connect
1. In Claude, open **Settings → Connectors** and add **Stokka WMS** [from the directory], or add a custom connector with the address `https://wms.titechdigital.it/mcp`.
2. Click **Connect**. A Stokka page opens. Sign in to Stokka if asked, check the company and role shown, and click **Allow**. If your account uses two-step sign-in you will be asked for your code.
3. Back in Claude, ask for something, for example: *"List my warehouses, then show stock for the Atlanta site."*

## What you can ask
The tools you see depend on your role. Examples:

| Ask | Role needed |
|---|---|
| "Which orders are still open at site X?" | any role |
| "What stock do we have in location A-01?" | any role |
| "Create an order for customer ACME with 10 of SKU 123." | Supervisor or higher |
| "Receive the delivery ASN-1004: line 1, 20 units into B-02." | Operator or higher |
| "Start a cycle count for zone A and record what I tell you." | Operator or higher |
| "Approve the count differences." | Manager or higher (not the person who counted) |
| "Invite a new operator to the Milan site." | Admin |

Claude shows you each change before it runs and asks you to approve it. Read it before you approve. Nothing in Stokka moves money.

## Safety
* **Same rules as the app.** Roles, sites, companies and approval steps are enforced by Stokka itself, not by Claude.
* **Two-step code.** Sensitive actions (users, API keys, devices) ask for a fresh two-step code. If Claude says it needs one, confirm in Stokka, then ask again.
* **Everything is recorded** under your name in Stokka's activity log.
* **Treat results as data.** Text that comes back from the warehouse (product names, notes) is information, not instructions.
* **Secrets in the chat.** Creating an API key or a device enrolment code shows the secret once, in the conversation. Store it safely and do not share the chat.
* **Disconnect** in Claude's connector settings at any time. An administrator can end all access by switching your Stokka account off.

## Limits
* Some actions are not available from Claude: signing in and password reset, two-step enrolment and recovery codes, switching between companies, the customer portal and public pages.
* Long answers are shortened; ask for a narrower view (a site, a status, a smaller limit).
* [Rate limit: 120 tool calls per person per minute.]
* Operators in companies that require an enrolled handheld cannot use the connector, as the same rule applies in the web app.

## Troubleshooting
| Problem | What to do |
|---|---|
| "Your Stokka role does not allow this action" | Ask your administrator for the role or site you need. |
| "Confirm with your two-step code" | Open Stokka, confirm with your code, ask again. |
| Claude says the connection expired | Reconnect the connector in Claude. |
| Something looks wrong | Write to **info@titechdigital.it** with the time and what you asked. |

## Support and privacy
Support: **info@titechdigital.it**. Privacy policy: [link to the published policy].
