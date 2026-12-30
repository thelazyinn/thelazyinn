import type { Inn } from "./inn";

/** Opens a book from the shelf over the room. The words are on the page already; this moves them in. */
export function openShelf(inn: Inn): void {
  const spread = document.querySelector<HTMLDialogElement>("[data-spread]");
  const pages = spread?.querySelector(".pages");
  const index = pages?.querySelector("nav");
  const books = [...document.querySelectorAll<HTMLElement>("[data-feature]")];
  if (!spread || !pages || !index) return;
  for (const book of books) pages.insertBefore(book, index);
  const home = location.pathname;

  const open = (id: string): boolean => {
    const book = books.find((one) => one.dataset.feature === id);
    if (!book) return false;
    for (const one of books) one.hidden = one !== book;
    for (const link of index.querySelectorAll("a")) {
      if (link.hash === `#${id}`) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    if (!spread.open) spread.showModal();
    for (const one of [pages, ...book.querySelectorAll(".leaf")]) one.scrollTop = 0;
    book.querySelector("h3")?.focus({ preventScroll: true });
    // So the address can be shared, and opens at the same book.
    history.replaceState(null, "", `/features#${id}`);
    return true;
  };

  inn.onRead = open;
  spread.querySelector("[data-shut]")?.addEventListener("click", () => spread.close());
  spread.addEventListener("click", (event) => {
    if (event.target === spread) spread.close();
  });
  spread.addEventListener("close", () => {
    inn.shelve();
    history.replaceState(null, "", home);
  });
  document.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (link?.hash && link.origin === location.origin && open(link.hash.slice(1)))
      event.preventDefault();
  });
  const asked = () => open(decodeURIComponent(location.hash.slice(1)));
  addEventListener("hashchange", asked);
  // The browser moves the focus to the top of the page once it has loaded, so ask again then.
  if (asked()) addEventListener("load", () => requestAnimationFrame(asked), { once: true });
}
