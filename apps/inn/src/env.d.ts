/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
/** False hides the sync screens. */
declare const __SYNC__: boolean;
/** The relay new sync codes point at, or "". */
declare const __RELAY__: string;
/** Where the daily report goes when a person agreed to it, or "" for a build without it. */
declare const __COUNT__: string;
/** Base address of the website holding the Google Drive sign-in helper. */
declare const __SITE__: string;

interface Window {
  /** Saves what sync still has to save. */
  lazyinnSaveNow?: () => Promise<void>;
  /** Whether an editor holds changes that were not saved. */
  lazyinnHasDrafts?: () => boolean;
}
