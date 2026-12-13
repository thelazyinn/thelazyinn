import { BrandLockup } from "../../ui/brand";
import { Section } from "../../ui/layout";

export function AboutSection() {
  return (
    <>
      <Section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BrandLockup iconSize={28} wordmarkClass="h-4.5" />
          <span className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 font-mono text-xs text-muted tabular-nums">
            v{__APP_VERSION__}
          </span>
        </div>
        <p className="text-[13.5px] leading-relaxed text-muted">
          A warm, local-first sanctuary for roleplay and living stories with AI characters — kept
          privately on your own device.
        </p>
        <dl className="flex flex-col gap-1.5 border-t border-hairline pt-3 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Licence</dt>
            <dd className="text-text">GNU AGPL-3.0 or later (open source)</dd>
          </div>
        </dl>
      </Section>
      <Section title="For adults">
        <p className="text-sm">The inn is for people aged 18 and over.</p>
        <ul className="list-disc space-y-1.5 pl-5 text-[13.5px] text-muted">
          <li>The characters and addons we list in Discover are hand-picked and not explicit.</li>
          <li>Sexual content involving minors is never allowed, anywhere in the inn.</li>
          <li>
            Your own stories and anything you import from a file or a link are private and your own
            responsibility.
          </li>
          <li>
            If you see a listed character or addon that breaks these rules, report it on the
            project's page on GitHub.
          </li>
        </ul>
      </Section>
      <Section title="What leaves this device">
        <p className="text-[13.5px] leading-relaxed">
          Your stories, characters and settings are saved on this device. There is no account and
          nothing is tracked.
        </p>
        <p className="text-[13.5px] leading-relaxed">
          What the AI needs to write a reply is sent to the service you chose: the story so far, the
          characters and notes in it, and your persona. Your key is added by the app itself and
          never shown to addons.
        </p>
        <p className="text-[13px] leading-relaxed text-muted">
          Addons can only reach the websites you approved for them. The desktop app contacts GitHub
          to look for updates when you ask it to.
        </p>
      </Section>
    </>
  );
}
