// This file is also read by the app's build, which needs the exact text to allow it by fingerprint.

import type { JsonValue, Screen } from "@thelazyinn/sdk";
import { frameStretch } from "./frame-size.js";

/**
 * Runs in a frame, and in every worker started below it, before any addon code. In Safari's engine
 * a worker can open `caches`, and all addons would share them, so it is removed. A worker's scope
 * starts fresh, so `Worker` is replaced by one that puts this same script first. It keeps its own
 * copy of everything it uses, because addon code may change the built-in ones later.
 */
export const WORKER_LOCK = `(function lock(){const g=globalThis,def=Object.defineProperty,up=Object.getPrototypeOf,it=Symbol.iterator,quote=JSON.stringify,construct=Reflect.construct;
for(const k of ["caches","SharedWorker"]){for(let o=g;o;o=up(o))delete o[k];if(k in g)def(g,k,{value:undefined,configurable:false,writable:false})}
const Real=g.Worker;if(!Real)return;const U=g.URL,B=g.Blob,Bad=g.DOMException,make=U.createObjectURL.bind(U),drop=U.revokeObjectURL.bind(U),known=new Map,text="("+lock+")();";
const url=(part)=>make(new B({[it]:()=>{let done=false;return{next:()=>done?{done:true,value:undefined}:(done=true,{done:false,value:part})}}},{type:"text/javascript"}));
U.createObjectURL=(b)=>{const u=make(b);if(b instanceof B)known.set(u,b);return u};U.revokeObjectURL=(u)=>{known.delete(u);drop(u)};
function Worker(address,options){if(!new.target)throw new TypeError("Use new to start a Worker");const code=known.get(""+address);if(!code)throw new Bad("A worker starts from a blob: address made here","SecurityError");
const isModule=""+options?.type==="module",own=quote(url(code));return construct(Real,[url(isModule?"import "+quote(url(text))+";import "+own:text+"importScripts("+own+")"),{type:isModule?"module":"classic",name:""+(options?.name??"")}],new.target)}
def(Real.prototype,"constructor",{value:Worker,configurable:false,writable:false});def(Worker,"prototype",{value:Real.prototype,writable:false});def(g,"Worker",{value:Worker,configurable:false,writable:false})})();`;

/**
 * The only script allowed inside an addon's frame.
 * - Wraps requestAnimationFrame so multiple visible frames share at most one callback per screen refresh.
 * - Removes peer connections and WebTransport before any addon code exists, and locks workers.
 * - Takes one private MessagePort and starts either the addon's worker or a `defineFrame` ES module.
 */
export const FRAME_SCRIPT = `{const real=requestAnimationFrame.bind(window);let q=new Map,cur=null,id=0,last=-1,asked=false;const ask=()=>{if(!asked){asked=true;real(run)}};const run=(t)=>{asked=false;if(t===last){ask();return}last=t;cur=q;q=new Map;for(const [k,f] of cur){if(!cur.has(k))continue;try{f(t)}catch(e){reportError(e)}}cur=null};window.requestAnimationFrame=(f)=>{q.set(++id,f);ask();return id};window.cancelAnimationFrame=(n)=>{q.delete(n);cur?.delete(n)}}
for(const k of Object.getOwnPropertyNames(window))if(/RTC|WebTransport/i.test(k)){delete window[k];if(k in window)Object.defineProperty(window,k,{value:undefined,configurable:false,writable:false})}
${WORKER_LOCK}
addEventListener("message",function boot(e){
if(e.source!==parent||!e.ports[0])return;removeEventListener("message",boot);
const port=e.ports[0],d=e.data,blob=(t)=>URL.createObjectURL(new Blob([t],{type:"text/javascript"}));
if(d.mode==="worker"){const w=new Worker(blob(d.start.replace("__MAIN__",blob(d.code))));w.onerror=(x)=>parent.postMessage({failed:String(x.message||"The addon couldn't start")},"*");w.postMessage(d.init,[port]);return}
addEventListener("error",(x)=>parent.postMessage({failed:String(x?.message||x?.error?.message||"The frame crashed")},"*"));
addEventListener("unhandledrejection",(x)=>parent.postMessage({failed:String(x?.reason?.message||x?.reason||"The frame crashed")},"*"));
const told=()=>parent.postMessage({width:innerWidth},"*");addEventListener("resize",told);told();
const s=document.createElement("style");s.textContent=d.css||"";document.head.append(s);
const urls=Object.fromEntries(Object.entries(d.assets||{}).map(([k,b])=>[k,URL.createObjectURL(b)]));
const msgOn=new Set,evOn=new Map,wait=new Map;let seq=0;
let curData=d.data??null,curTheme=d.theme||{},curScreen=d.screen||{size:"desktop",width:window.innerWidth,height:window.innerHeight,touch:false};
const paint=()=>{document.documentElement.style.colorScheme=curTheme.mode==="light"?"light":"dark"};paint();
const send=(m)=>port.postMessage(JSON.stringify(m));
const fail=(c,m,det)=>Object.assign(new Error(m),{name:"InnSdkError",code:c,details:det});
const rpc=(m,...a)=>new Promise((resolve,reject)=>{const id=++seq;wait.set(id,{resolve,reject});send({t:"call",id,m,a})});
port.onmessage=(m)=>{const g=JSON.parse(m.data);
if(g.t==="reply"){const w=wait.get(g.id);wait.delete(g.id);if(g.e)w?.reject(fail(g.e.code,g.e.message,g.e.details));else w?.resolve(g.r)}
else if(g.t==="msg"){for(const f of msgOn)f(g.d)}
else if(g.t==="event"){if(g.name==="screen.changed")curScreen={size:g.d.size,width:g.d.width,height:g.d.height,touch:g.d.touch};for(const f of evOn.get(g.name)||[])f(g.d)}
else if(g.t==="theme"){curTheme=g.d||{};paint()}
else if(g.t==="data"){curData=g.d??null}
else if(g.t==="ping"){send({t:"pong",id:g.id})}};
const chat={current:()=>rpc("chat.current"),send:(x)=>rpc("chat.send",x),reply:(o)=>rpc("chat.reply",o),regenerate:(id,o)=>rpc("chat.regenerate",id,o),continue:(id)=>rpc("chat.continue",id),stop:()=>rpc("chat.stop"),undo:()=>rpc("chat.undo"),writeAsMe:()=>rpc("chat.writeAsMe"),skipAddons:()=>rpc("chat.skipAddons"),page:(o)=>rpc("chat.page",o),message:(id)=>rpc("chat.message",id),versions:(id)=>rpc("chat.versions",id),add:(x)=>rpc("chat.add",x),edit:(id,t)=>rpc("chat.edit",id,t),delete:(id)=>rpc("chat.delete",id),chooseVersion:(id,i)=>rpc("chat.chooseVersion",id,i),restore:(id)=>rpc("chat.restore",id),composer:{get:()=>rpc("chat.composer.get"),set:(x)=>rpc("chat.composer.set",x),insert:(t)=>rpc("chat.composer.insert",t),focus:()=>rpc("chat.composer.focus")},cast:{add:(id)=>rpc("chat.cast.add",id),remove:(id)=>rpc("chat.cast.remove",id),replace:(p,c)=>rpc("chat.cast.replace",p,c),reorder:(ids)=>rpc("chat.cast.reorder",ids),update:(id,c)=>rpc("chat.cast.update",id,c),setPersona:(id)=>rpc("chat.cast.setPersona",id)},options:{get:()=>rpc("chat.options.get"),set:(c)=>rpc("chat.options.set",c),models:()=>rpc("chat.options.models")},notes:{list:()=>rpc("chat.notes.list"),save:(n)=>rpc("chat.notes.save",n),delete:(id)=>rpc("chat.notes.delete",id)},memory:{measure:()=>rpc("chat.memory.measure"),setStart:(id)=>rpc("chat.memory.setStart",id)},lastPrompt:()=>rpc("chat.lastPrompt"),scrollTo:(id)=>rpc("chat.scrollTo",id),openDrawer:(tab)=>rpc("chat.openDrawer",tab)};
const picCache=new Map;
const frameApi=Object.freeze({get data(){return curData},get theme(){return curTheme},get screen(){return curScreen},asset:(p)=>urls[p],picture:async(pic)=>{const h=pic&&typeof pic.hash==="string"?pic.hash:"";if(h&&picCache.has(h))return picCache.get(h);const r=await rpc("frame.picture",pic);const raw=Uint8Array.from(atob(r.data),c=>c.charCodeAt(0));const u=URL.createObjectURL(new Blob([raw],{type:r.mimeType}));if(h)picCache.set(h,u);return u},answer:(v)=>send({t:"answer",v}),close:()=>send({t:"close"}),post:(v)=>send({t:"msg",d:v}),onMessage:(f)=>{msgOn.add(f);return()=>msgOn.delete(f)},chat,on:(n,f)=>{const set=evOn.get(n)||new Set;evOn.set(n,set);set.add(f);return()=>set.delete(f)},spot:(id,area)=>send({t:"spot",id,area})});
import(blob(d.code)).then((mod)=>{if(typeof mod?.default!=="function")throw new Error("Frame has no default export from defineFrame()");return mod.default(frameApi)}).catch((x)=>parent.postMessage({failed:String(x?.message||x||"The frame couldn't start")},"*"));
});
parent.postMessage({ready:1},"*");`;

const FRAME_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; frame-src 'none'; form-action 'none'; base-uri 'none'";

export type FrameBoot =
  | { mode: "worker"; code: string; start: string; init: unknown }
  | {
      mode: "frame";
      code: string;
      css: string;
      data: JsonValue;
      theme: Record<string, string>;
      screen: Screen;
      assets: Record<string, Blob>;
    };
export type FrameOptions = { allowWasm?: boolean };
export type Frame = { element: HTMLIFrameElement; port: MessagePort; remove(): void };

async function policy(allowWasm = false): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(FRAME_SCRIPT));
  const text = btoa(String.fromCharCode(...new Uint8Array(hash)));
  const wasm = allowWasm ? " 'wasm-unsafe-eval'" : "";
  return FRAME_POLICY.replace("'unsafe-inline' blob:", `'sha256-${text}' blob:${wasm}`);
}

/**
 * Puts a closed-off frame in `parent` and starts an addon worker or `defineFrame` module in it.
 * A `defineFrame` module fills `parent`, which needs a size of its own and must hide what overflows.
 */
export async function openFrame(
  parent: HTMLElement,
  boot: FrameBoot,
  onFailed: (reason: string) => void,
  options: FrameOptions = {},
): Promise<Frame> {
  const element = document.createElement("iframe");
  element.setAttribute("sandbox", "allow-scripts");
  // Without this the frame starts white, because it doesn't match the page around it.
  const scheme = boot.mode === "frame" && boot.theme.mode === "light" ? "light" : "dark";
  element.srcdoc = `<!doctype html><html style="color-scheme:${scheme}"><head><meta http-equiv="Content-Security-Policy" content="${await policy(Boolean(options.allowWasm))}"></head><body><script>${FRAME_SCRIPT}</script></body></html>`;
  let stretch = 1;
  let settling: ReturnType<typeof setTimeout> | undefined;
  const fill = () => {
    element.style.width = `${stretch * 100}%`;
    element.style.height = `${stretch * 100}%`;
  };
  if (boot.mode === "frame") {
    element.style.display = "block";
    element.style.border = "0";
    fill();
  }
  const { port1, port2 } = new MessageChannel();
  const remove = () => {
    clearTimeout(settling);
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
    } else if (event.data?.width !== undefined && boot.mode === "frame") {
      const seen: unknown = event.data.width;
      clearTimeout(settling);
      // While its place is still changing size, the two widths belong to different moments.
      settling = setTimeout(() => {
        stretch = frameStretch({ given: element.clientWidth, seen, now: stretch });
        fill();
      }, 150);
    } else if (typeof event.data?.failed === "string") {
      onFailed(event.data.failed.slice(0, 500));
    }
  };
  addEventListener("message", listen);
  parent.append(element);
  await ready;
  return { element, port: port1, remove };
}
