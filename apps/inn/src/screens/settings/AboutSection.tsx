import { Section } from "../../ui/layout";

export function AboutSection() {
  return (
    <>
      <Section title="The Lazy Inn">
        <dl className="flex flex-col gap-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Version</dt>
            <dd>{__APP_VERSION__}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Licence</dt>
            <dd>GNU AGPL-3.0 or later, free and open source</dd>
          </div>
        </dl>
        <p className="text-sm text-muted">
          A quiet place for roleplay and stories with AI characters, kept on your own device.
        </p>
      </Section>
      <Section title="For adults">
        <p className="text-sm">The inn is for people aged 18 and over.</p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm">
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
        <p className="text-sm">
          Your stories, characters and settings are saved on this device. There is no account and
          nothing is tracked.
        </p>
        <p className="text-sm">
          What the AI needs to write a reply is sent to the service you chose: the story so far, the
          characters and notes in it, and your persona. Your key is added by the app itself and
          never shown to addons.
        </p>
        <p className="text-sm text-muted">
          Addons can only reach the websites you approved for them. The desktop app contacts GitHub
          to look for updates when you ask it to.
        </p>
      </Section>
    </>
  );
}
