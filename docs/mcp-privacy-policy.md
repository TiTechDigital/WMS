# Stokka for Claude: privacy policy (DRAFT for review)

*Draft prepared for TiTech Digital. Not published. Items in [square brackets] must be confirmed by TiTech Digital, and the final text should be read by a lawyer before publication.*

**Last updated:** [date of publication]

## Who we are
Stokka WMS is a cloud warehouse management service of **TiTech Digital** (VAT no. 02829190038, Italy). In this policy, "we" means TiTech Digital. Contact for anything about your data: **info@titechdigital.it**.

This policy covers **Stokka for Claude**, the connector that lets you work in your Stokka account from Claude. Your use of Stokka itself is also covered by the Stokka privacy information and by the agreement between your company and TiTech Digital.

## Who is responsible for what
* **Your company** decides what warehouse data goes into Stokka and who may use it. For that data, your company is the controller and TiTech Digital acts as its processor.
* **TiTech Digital** is the controller of the sign-in and security records described below (who connected, when, and what changes were made).
* **Anthropic** runs Claude. What Claude does with your conversation, including the data a Stokka tool returns into it, is governed by Anthropic's own terms and privacy policy and by your plan with Anthropic, not by us.

## What the connector does
When you connect, you sign in to Stokka and approve the connection on a Stokka page. After that, when you ask Claude something, Claude may call Stokka tools **as you**, with the permissions of your Stokka role. Claude can only see and change what you could see and change in Stokka. Nothing moves money; Stokka has no payment features.

## What we process
| Data | Why | How long |
|---|---|---|
| Your account details (name, email, role, company) | To sign you in and apply your permissions | As long as your account exists |
| Connection records: which app was approved, when, and sign-in tokens | To keep you connected and to let you or an administrator end the connection | Approval codes: 2 minutes. Access tokens: 60 minutes. Refresh tokens: up to 30 days, replaced each time they are used. Tokens are stored only as one-way hashes. |
| What Claude asks Stokka to do, and Stokka's answers | To do the work you ask for | Passes between Stokka and Claude during the conversation. **We do not store the content of reads.** |
| Audit records of changes made through the connector (who, which action, when, outcome) | Security and traceability, as for any change made in Stokka | [retention period to be confirmed by TiTech Digital] |
| Technical data (IP address, request counts) | Security and abuse protection, rate limits | [retention period to be confirmed] |

We do not sell your data, use it for advertising, or use it to train models.

## Secrets shown in a conversation
Some actions return something sensitive once, for example the secret of a new API key or a device enrolment code. If you do these from Claude, that value appears in your conversation. Store it safely and do not share the conversation. You can do the same actions in Stokka itself instead.

## Who receives data
* **Anthropic**, through the conversation you have with Claude.
* **Our infrastructure providers** (hosting and database) that run Stokka, under agreements with TiTech Digital. [list of providers and their locations to be confirmed]
* No one else, unless the law requires it.

## Security
Sign-in uses OAuth 2.0 with PKCE. Access is limited to your role and your company, and a person with two-step sign-in must confirm with a code before approving a connection and before sensitive actions. Each change is recorded under your name. You can be disconnected at once: an administrator can switch your Stokka account off, which ends every connection.

## Your choices and rights
* **Disconnect** the connector in Claude's connector settings. Access stops within an hour at the latest; an administrator can end it immediately by switching the account off.
* You may ask us for access to, correction of, or deletion of your data, or object to its use, by writing to **info@titechdigital.it**. For warehouse data, ask your company first: it is the controller.
* You may complain to a data protection authority, in Italy the Garante per la protezione dei dati personali.

## Children
Stokka is for business use and is not directed to children.

## Changes
We will publish changes here and update the date above.
