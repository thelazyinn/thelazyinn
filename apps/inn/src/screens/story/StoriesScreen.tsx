import { useEffect, useState } from "react";
import { useIsWide } from "../../lib/engine";
import { BrandLockup } from "../../ui/brand";
import { EmptyState } from "../../ui/layout";
import { SidePanel } from "../../ui/motion";
import { FirstStory, useHasNoStory } from "./FirstStory";
import { StoryList } from "./StoryList";
import { StoryView } from "./StoryView";

/** The story list and the open story: side by side on wide windows, one at a time on phones. */
export function StoriesScreen({
  storyId,
  isNew = false,
  isTalking,
}: {
  storyId: string | undefined;
  /** Opens the sheet for a new story. */
  isNew?: boolean;
  isTalking: boolean;
}) {
  const isWide = useIsWide();
  const hasNoStory = useHasNoStory();
  const [isListOpen, setListOpen] = useState(true);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setListOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const view = storyId && (
    <StoryView
      key={storyId}
      chatId={storyId}
      isTalking={isTalking}
      isListOpen={isListOpen}
      onToggleList={() => setListOpen((open) => !open)}
    />
  );
  if (!isWide) return storyId ? view : <StoryList startsNew={isNew} />;
  return (
    <div className="flex h-full min-h-0 bg-bg">
      <SidePanel isOpen={isListOpen || !storyId} side="left">
        <aside
          aria-label="Your stories"
          className="h-full w-[18.5rem] shrink-0 border-r border-hairline bg-sidebar"
        >
          <StoryList activeId={storyId} startsNew={isNew} />
        </aside>
      </SidePanel>
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Story">
        {view || (
          <>
            <div className="inn-drag h-13 shrink-0" aria-hidden />
            <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto py-6 before:my-auto after:my-auto">
              <BrandLockup iconSize={44} wordmarkClass="h-7.5" className="shrink-0 gap-3" />
              {hasNoStory ? (
                <FirstStory />
              ) : (
                <EmptyState
                  drawing="hearth"
                  title="The hearth is quiet"
                  text="Pick a story from the list, or start a new one with someone from your library."
                />
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
