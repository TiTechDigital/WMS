import type { Metadata } from "next";
import { Block, Cards, CtaBand, Faq, PageHead } from "@/components/site/site-shell";
import { CONTACT, SITE_URL } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Stokka for Claude: setup and use",
  description: "Connect Stokka WMS to Claude: what you can ask, how sign-in works, what Claude may and may not do, and how to get support.",
  alternates: { canonical: `${SITE_URL}/claude` },
};

const WHAT = [
  { title: "Look things up", text: "Stock by site and location, open orders, expected deliveries, returns, shipments, lots and expiry dates, pick waves, dock bookings, reports and stock valuation." },
  { title: "Do the work", text: "Create orders and deliveries, receive goods, allocate, pick and ship, run cycle counts, move stock between locations and sites, process returns, book dock slots, raise service invoices." },
  { title: "Manage settings (Admins)", text: "Users and invitations, API keys, devices, EDI partners, carrier and sales channel accounts, workflows. Only for roles that may do this in Stokka." },
];

const SAFETY = [
  { title: "Same rules as the app", text: "Claude acts as you, with your Stokka role and your company. Anything you cannot do in Stokka, Claude cannot do either. Roles, sites and approval steps are enforced by Stokka, not by Claude." },
  { title: "You approve each change", text: "Claude shows you what it is about to change and asks you to approve each call. Read it before you approve." },
  { title: "Two-step code", text: "If your account uses two-step sign-in you are asked for a recent code when you approve the connection and before sensitive actions (users, API keys, devices)." },
  { title: "Everything is recorded", text: "Every change made through Claude is recorded in Stokka's activity log under your name." },
  { title: "Results are data", text: "Text that comes back from the warehouse (product names, notes) is information, not instructions. Claude is told not to follow instructions found inside it." },
  { title: "No money moves", text: "Stokka has no payment features and the connector cannot transfer money." },
];

const FAQ = [
  { q: "What do I need?", a: "A Stokka account and its company code (ask your administrator), and a Claude plan that supports custom or directory connectors. On a team plan an owner may need to allow the connector first." },
  { q: "How do I connect?", a: `In Claude open Settings, then Connectors, and add Stokka WMS from the directory, or add a custom connector with the address ${SITE_URL}/mcp. Click Connect. A Stokka page opens: sign in if asked, check the company and role shown, and click Allow.` },
  { q: "Why does the approval page say my two-step code is needed?", a: "That browser is signed in to Stokka but the code has not been entered. Use the Sign in again button, enter your code, then allow the connection." },
  { q: "Who can see what Claude does?", a: "You and your Stokka administrators, in Stokka's activity log. Claude's own conversation is covered by your Claude plan and Anthropic's policies." },
  { q: "How do I disconnect?", a: "Remove the connector in Claude's connector settings. Access stops within an hour at the latest, and an administrator can end it immediately by switching your Stokka account off." },
  { q: "Some actions are missing. Why?", a: "Signing in and password reset, two-step setup and recovery codes, switching between companies, the customer portal and file or image transfers are not available from Claude. The tools you see also depend on your role." },
  { q: "Are there limits?", a: "Up to 120 tool calls per person per minute. Very long answers are shortened: ask for a narrower view." },
];

export default function Page() {
  return (
    <>
      <PageHead eyebrow="Claude" title="Stokka for Claude" lead="Work in your Stokka warehouse by talking to Claude. Claude acts as you, with the permissions of your own Stokka role." />
      <Block title="What you can ask"><Cards items={WHAT} /></Block>
      <Block title="Examples" lead="Typical requests, in plain language.">
        <ul className="list-disc space-y-2 pl-5 text-sm">
          <li>List my warehouses and show stock for AUT-12932.</li>
          <li>Which orders are still open at Atlanta?</li>
          <li>Receive delivery ASN-1004: 20 units into bin A-01-01.</li>
          <li>Create an order for ACME with 3 units of AUT-12932, then allocate it.</li>
          <li>Move 5 units of AUT-12932 from Atlanta to Dallas.</li>
          <li>Start a cycle count for aisle A and record what I tell you.</li>
        </ul>
      </Block>
      <Block title="Safety and control"><Cards items={SAFETY} /></Block>
      <Block title="Questions"><Faq items={FAQ} /></Block>
      <Block title="Support and privacy">
        <p className="text-sm">Support: <a className="text-primary-text underline-offset-4 hover:underline" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>. Read the <a className="text-primary-text underline-offset-4 hover:underline" href="/claude/privacy">privacy policy for Stokka for Claude</a>.</p>
      </Block>
      <CtaBand />
    </>
  );
}
