import type { Metadata } from "next";
import { Block, PageHead } from "@/components/site/site-shell";
import { CONTACT, SITE_URL } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Terms of service: Stokka for ChatGPT",
  description: "The terms for using the Stokka connector for ChatGPT.",
  alternates: { canonical: `${SITE_URL}/chatgpt/terms` },
};

const P = ({ children }: { children: React.ReactNode }) => <p className="text-sm leading-relaxed">{children}</p>;
const Li = ({ children }: { children: React.ReactNode }) => <li className="text-sm leading-relaxed">{children}</li>;

export default function Page() {
  return (
    <>
      <PageHead eyebrow="ChatGPT" title="Terms of service: Stokka for ChatGPT" lead="Last updated: 12 December 2026. These terms cover the connector that lets you work in your Stokka account from ChatGPT." />
      <Block title="Who these terms are with">
        <P>The connector is provided by <strong>TiTech Digital</strong> (VAT no. 02829190038, Italy). It works only with an existing Stokka account. Your use of Stokka itself is governed by the agreement between your company and TiTech Digital; if these terms and that agreement differ, the agreement prevails.</P>
      </Block>
      <Block title="Using the connector">
        <ul className="list-disc space-y-2 pl-5">
          <Li>The connector acts as you, with the permissions of your Stokka role. You are responsible for what is done through your connection.</Li>
          <Li>Check what ChatGPT proposes before you confirm actions that change stock, orders or users. ChatGPT can make mistakes.</Li>
          <Li>Do not use the connector to break the law, to access data you are not allowed to see, to bypass your role&rsquo;s limits or to overload the service.</Li>
          <Li>Do not share your conversation if it contains a secret returned once by Stokka, such as a new API key or a device enrolment code.</Li>
        </ul>
      </Block>
      <Block title="ChatGPT and OpenAI">
        <P>ChatGPT is a service of OpenAI. Its use is governed by OpenAI&rsquo;s own terms and privacy policy, not by these terms.</P>
      </Block>
      <Block title="Availability and changes">
        <P>We work to keep the connector available but do not promise uninterrupted service. We may change or withdraw it, and we will give notice where the agreement with your company requires it. You can disconnect at any time in ChatGPT&rsquo;s app settings, and an administrator can end your access by switching your Stokka account off.</P>
      </Block>
      <Block title="Liability">
        <P>Liability is governed by the agreement between your company and TiTech Digital. Nothing in these terms limits liability that cannot be limited by law.</P>
      </Block>
      <Block title="Data and contact">
        <P>How we handle data is described in the <a className="text-primary-text underline-offset-4 hover:underline" href="/chatgpt/privacy">privacy policy</a>. Questions about these terms: <a className="text-primary-text underline-offset-4 hover:underline" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>. Italian law applies, without prejudice to mandatory consumer rights. We will publish changes here and update the date above.</P>
      </Block>
    </>
  );
}
