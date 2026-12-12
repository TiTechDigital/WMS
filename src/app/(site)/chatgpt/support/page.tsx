import type { Metadata } from "next";
import { Block, PageHead } from "@/components/site/site-shell";
import { CONTACT, SITE_URL } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Support: Stokka for ChatGPT",
  description: "How to get help with the Stokka connector for ChatGPT: contacts, what to include, and common fixes.",
  alternates: { canonical: `${SITE_URL}/chatgpt/support` },
};

const P = ({ children }: { children: React.ReactNode }) => <p className="text-sm leading-relaxed">{children}</p>;
const Li = ({ children }: { children: React.ReactNode }) => <li className="text-sm leading-relaxed">{children}</li>;
const A = ({ href, children }: { href: string; children: React.ReactNode }) => <a className="text-primary-text underline-offset-4 hover:underline" href={href}>{children}</a>;

export default function Page() {
  return (
    <>
      <PageHead eyebrow="ChatGPT" title="Support: Stokka for ChatGPT" lead="Help with the connector that lets you work in your Stokka account from ChatGPT." />
      <Block title="Contact us">
        <ul className="list-disc space-y-2 pl-5">
          <Li>Email: <A href={`mailto:${CONTACT.email}`}>{CONTACT.email}</A></Li>
          <Li>Phone or WhatsApp (Italy, business hours): <A href={CONTACT.phoneHref}>{CONTACT.phone}</A></Li>
        </ul>
        <P>Please include your company name, the email you sign in to Stokka with, roughly when it happened and what you asked ChatGPT. Never send a password, an API key secret or a device enrolment code.</P>
      </Block>
      <Block title="Common fixes">
        <ul className="list-disc space-y-2 pl-5">
          <Li><strong>The sign-in page does not open or the connection fails:</strong> remove the Stokka connector in ChatGPT&rsquo;s app settings, then connect it again.</Li>
          <Li><strong>ChatGPT says it is not allowed to do something:</strong> the connector acts with your Stokka role. Ask your administrator to check your role in Stokka.</Li>
          <Li><strong>A change needs a confirmation code:</strong> if you use two-step sign-in, confirm with the code from your authenticator app.</Li>
          <Li><strong>You want to stop access:</strong> disconnect the connector in ChatGPT, or ask your administrator to switch your Stokka account off. Access ends within an hour at the latest.</Li>
        </ul>
      </Block>
      <Block title="More information">
        <P>See the <A href="/chatgpt/privacy">privacy policy</A> and the <A href="/chatgpt/terms">terms of service</A> for the connector.</P>
      </Block>
    </>
  );
}
