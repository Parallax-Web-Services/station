// Optional on-device classifier bridge. Public builds use the app's own rules.
import { useEffect, useState } from 'react';

const requests = new Map();
let worker, nextId = 0, retryAfter = 0;

function failed(instance) {
  if (instance !== worker) return;
  worker?.terminate();
  worker = undefined;
  // A broken package must not trigger a full reload for every keystroke.
  retryAfter = Date.now() + 30000;
  for (const resolve of requests.values()) resolve({status:'unavailable'});
  requests.clear();
}

function start() {
  if (!worker) {
    const url = new URL('/parallax-router/worker.js', document.baseURI);
    const instance = new Worker(url, {type:'module', name:'parallax-router'});
    worker = instance;
    instance.onerror = instance.onmessageerror = () => failed(instance);
    instance.onmessage = ({data}) => {
      if (instance !== worker) return;
      if (data?.status !== 'ok') return failed(instance);
      requests.get(data.id)?.(data);
      requests.delete(data.id);
    };
  }
  return worker;
}

// Pass an empty string whenever policy has already resolved the request.
export function useParallaxRouter(draft) {
  const input = globalThis.document?.querySelector('meta[name="parallax-router"]') ? draft : '';
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!input) {
      setResult(null);
      return;
    }
    if (Date.now() < retryAfter) {
      setResult({input,prediction:{status:'unavailable'}});
      return;
    }
    const id = ++nextId;
    let timeout, instance;
    const delay = setTimeout(() => {
      if (Date.now() < retryAfter) {
        setResult({input,prediction:{status:'unavailable'}});
        return;
      }
      requests.set(id, prediction => {
        clearTimeout(timeout);
        setResult({input, prediction});
      });
      try {
        instance = start();
        timeout = setTimeout(() => failed(instance), 6000);
        instance.postMessage({id, text:input});
      } catch { failed(instance); }
    }, 150);
    return () => {
      clearTimeout(delay);
      clearTimeout(timeout);
      if (requests.delete(id) && instance === worker) instance?.postMessage({id,cancel:true});
    };
  }, [input]);
  if (!input) return {status:'skipped'};
  return result?.input === input ? result.prediction : {status:'pending'};
}
