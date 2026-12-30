import { startTour } from "../../lib/tour";
import { BrandLockup } from "../../ui/brand";
import { Button } from "../../ui/controls";
import { Section } from "../../ui/layout";
import { UpdateCheck } from "./UpdateCheck";
import { WhatsNewButton } from "./WhatsNew";

export function AboutSection() {
  return (
    <>
      <Section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BrandLockup iconSize={28} wordmarkClass="h-4.5" />
          <span className="rounded-part border border-hairline bg-surface px-2.5 py-0.5 font-mono text-xs text-muted tabular-nums">
            v{__APP_VERSION__}
          </span>
        </div>
        <p className="text-sm text-muted">
          Stories you write together with AI characters, kept on your own device. An AI writes their
          replies, so they are made up, and they can be wrong about real things.
        </p>
        <dl className="flex flex-col gap-1.5 border-t border-hairline pt-3 text-label">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Licence</dt>
            <dd className="text-text">GNU AGPL-3.0 or later (open source)</dd>
          </div>
        </dl>
        <div className="flex flex-col items-start gap-3 border-t border-hairline pt-3">
          <UpdateCheck />
          <WhatsNewButton />
          <Button size="sm" onClick={startTour}>
            Take the tour
          </Button>
        </div>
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
        <p className="text-label leading-relaxed text-muted">
          Addons can only reach the websites you approved for them. The app contacts GitHub to look
          for updates only when you ask it to.
        </p>
      </Section>
    </>
  );
}
