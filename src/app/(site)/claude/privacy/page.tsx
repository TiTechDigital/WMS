import type { Metadata } from "next";
import { Block, PageHead } from "@/components/site/site-shell";
import { CONTACT, SITE_URL } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Privacy policy: Stokka for Claude",
  description: "What the Stokka connector for Claude processes, why, for how long, who receives it, and your rights.",
  alternates: { canonical: `${SITE_URL}/claude/privacy` },
};

const P = ({ children }: { children: React.ReactNode }) => <p className="text-sm leading-relaxed">{children}</p>;
const Li = ({ children }: { children: React.ReactNode }) => <li className="text-sm leading-relaxed">{children}</li>;

export default function Page() {
  return (
    <>
      <PageHead eyebrow="Claude" title="Privacy policy: Stokka for Claude" lead="Last updated: 11 December 2026. This policy covers the connector that lets you work in your Stokka account from Claude." />
      <Block title="Who we are">
        <div className="space-y-3">
          <P>Stokka WMS is a cloud warehouse management service of <strong>TiTech Digital</strong> (VAT no. 02829190038, Italy). In this policy &ldquo;we&rdquo; means TiTech Digital. Contact for anything about your data: <a className="text-primary-text underline-offset-4 hover:underline" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.</P>
          <P>Your use of Stokka itself is also covered by the agreement between your company and TiTech Digital.</P>
        </div>
      </Block>
      <Block title="Who is responsible for what">
        <ul className="list-disc space-y-2 pl-5">
          <Li><strong>Your company</strong> decides what warehouse data goes into Stokka and who may use it. For that data your company is the controller and TiTech Digital acts as its processor.</Li>
          <Li><strong>TiTech Digital</strong> is the controller of the sign-in and security records described below (who connected, when, and what changes were made).</Li>
          <Li><strong>Anthropic</strong> runs Claude. What Claude does with your conversation, including the data a Stokka tool returns into it, is governed by Anthropic&rsquo;s own terms and privacy policy and by your plan with Anthropic, not by us.</Li>
        </ul>
      </Block>
      <Block title="What the connector does">
        <P>When you connect, you sign in to Stokka and approve the connection on a Stokka page. After that, when you ask Claude something, Claude may call Stokka tools as you, with the permissions of your Stokka role. Claude can only see and change what you could see and change in Stokka. The connector does not move money.</P>
      </Block>
      <Block title="What we process, and for how long">
        <ul className="list-disc space-y-2 pl-5">
          <Li><strong>Your account details</strong> (name, email, role, company): to sign you in and apply your permissions. Kept as long as your account exists.</Li>
          <Li><strong>Connection records</strong> (which app was approved, when, and sign-in tokens): to keep you connected and let you or an administrator end the connection. Approval codes last 2 minutes, access tokens 60 minutes, refresh tokens up to 30 days and are replaced each time they are used. Tokens are stored only as one-way hashes.</Li>
          <Li><strong>What Claude asks Stokka to do, and Stokka&rsquo;s answers:</strong> to do the work you ask for. This passes between Stokka and Claude during the conversation. We do not store the content of reads.</Li>
          <Li><strong>Audit records of changes</strong> made through the connector (who, which action, when, the outcome): for security and traceability, as for any change made in Stokka. These records are append-only and are currently kept for as long as your company&rsquo;s account exists. If we introduce a fixed period we will publish it here.</Li>
          <Li><strong>Technical data</strong> (IP address, request counts): for security and abuse protection and rate limits. Request counters are short-lived. Server logs are kept by our hosting provider for the period its service provides.</Li>
        </ul>
        <P>We do not sell your data, use it for advertising, or use it to train models.</P>
      </Block>
      <Block title="Secrets shown in a conversation">
        <P>Some actions return something sensitive once, for example the secret of a new API key or a device enrolment code. If you do these from Claude, that value appears in your conversation. Store it safely and do not share the conversation. You can do the same actions in Stokka itself instead.</P>
      </Block>
      <Block title="Who receives data">
        <ul className="list-disc space-y-2 pl-5">
          <Li><strong>Anthropic</strong>, through the conversation you have with Claude.</Li>
          <Li><strong>Our infrastructure providers</strong>, which run Stokka on our behalf under agreements with TiTech Digital: web hosting (Vercel), application hosting (Render), a managed PostgreSQL database service, and encrypted backup storage (Cloudflare R2).</Li>
          <Li>No one else, unless the law requires it.</Li>
        </ul>
      </Block>
      <Block title="Security">
        <P>Sign-in uses OAuth 2.0 with PKCE. Access is limited to your role and your company, and a person who uses two-step sign-in must confirm with a code before approving a connection and before sensitive actions. Each change is recorded under your name. An administrator can end all of your connections at once by switching your Stokka account off.</P>
      </Block>
      <Block title="Your choices and rights">
        <ul className="list-disc space-y-2 pl-5">
          <Li><strong>Disconnect</strong> the connector in Claude&rsquo;s connector settings. Access stops within an hour at the latest.</Li>
          <Li>You may ask us for access to, correction of, or deletion of your data, or object to its use, by writing to <a className="text-primary-text underline-offset-4 hover:underline" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>. For warehouse data, ask your company first: it is the controller.</Li>
          <Li>You may complain to a data protection authority; in Italy this is the Garante per la protezione dei dati personali.</Li>
        </ul>
      </Block>
      <Block title="Children and changes">
        <P>Stokka is for business use and is not directed to children. We will publish changes to this policy here and update the date above.</P>
      </Block>
    </>
  );
}
