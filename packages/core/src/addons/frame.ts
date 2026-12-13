// This file is also read by the app's build, which needs the exact text to allow it by fingerprint.

/**
 * The only script allowed inside an addon's frame. It removes peer connections before any addon
 * code exists, takes one private port, and starts the addon: in a worker, or here for a panel.
 * The worker is a classic one because browsers refuse module workers inside a closed-off frame.
 */
export const FRAME_SCRIPT = `for(const k of Object.getOwnPropertyNames(window))if(/RTC|WebTransport/i.test(k)){delete window[k];if(k in window)Object.defineProperty(window,k,{value:undefined,configurable:false,writable:false})}
addEventListener("message",function boot(e){
if(e.source!==parent||!e.ports[0])return;removeEventListener("message",boot);
const port=e.ports[0],d=e.data,blob=(t)=>URL.createObjectURL(new Blob([t],{type:"text/javascript"}));
if(d.mode==="worker"){const w=new Worker(blob(d.start.replace("__MAIN__",blob(d.code))));w.onerror=(x)=>parent.postMessage({failed:String(x.message||"The addon couldn't start")},"*");w.postMessage(d.init,[port])}
else{const s=document.createElement("style");s.textContent=d.css;document.head.append(s);const urls=Object.fromEntries(Object.entries(d.assets).map(([k,b])=>[k,URL.createObjectURL(b)]));const on=new Set;port.onmessage=(m)=>{for(const f of on)f(JSON.parse(m.data))};
window.inn=Object.freeze({theme:d.theme,asset:(p)=>urls[p],post:(v)=>port.postMessage(JSON.stringify(v)),onMessage:(f)=>{on.add(f);return()=>on.delete(f)}});const j=document.createElement("script");j.type="module";j.src=blob(d.code);const bad=(x)=>parent.postMessage({failed:String(x.message||"The panel couldn't start")},"*");addEventListener("error",bad);j.onload=()=>removeEventListener("error",bad);j.onerror=bad;document.body.append(j)}
});
parent.postMessage({ready:1},"*");`;

const FRAME_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; frame-src 'none'; form-action 'none'; base-uri 'none'";

export type FrameBoot =
  | { mode: "worker"; code: string; start: string; init: unknown }
  | {
      mode: "panel";
      code: string;
      css: string;
      theme: Record<string, string>;
      assets: Record<string, Blob>;
    };
export type Frame = { element: HTMLIFrameElement; port: MessagePort; remove(): void };

async function policy(): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(FRAME_SCRIPT));
  const text = btoa(String.fromCharCode(...new Uint8Array(hash)));
  return FRAME_POLICY.replace("'unsafe-inline' blob:", `'sha256-${text}' blob:`);
}

/** Puts a closed-off frame in `parent` and starts an addon in it. */
export async function openFrame(
  parent: HTMLElement,
  boot: FrameBoot,
  onFailed: (reason: string) => void,
): Promise<Frame> {
  const element = document.createElement("iframe");
  element.setAttribute("sandbox", "allow-scripts");
  element.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${await policy()}"></head><body><script>${FRAME_SCRIPT}</script></body></html>`;
  const { port1, port2 } = new MessageChannel();
  const remove = () => {
    removeEventListener("message", listen);
    element.remove();
    port1.close();
  };
  let started: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const listen = (event: MessageEvent) => {
    if (event.source !== element.contentWindow || typeof event.data !== "object") return;
    if (event.data?.ready) {
      element.contentWindow?.postMessage(boot, "*", [port2]);
      started();
    } else if (typeof event.data?.failed === "string") {
      onFailed(event.data.failed.slice(0, 500));
    }
  };
  addEventListener("message", listen);
  parent.append(element);
  await ready;
  return { element, port: port1, remove };
}
