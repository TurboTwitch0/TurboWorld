import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { ErrorData } from "hls.js";
import { interruptedLiveRetry, streamDeadline, streamRetry } from "./streamRetry.js";
import { isOnline } from "./useOnline";

type Wait = { url:string; until:number; operator:boolean; auto:boolean };

export function useStreamRetry(url: string, picture: RefObject<HTMLElement | null>, restart: () => void) {
  const session = useRef({ live:false, attempts:0 });
  const [plan, setPlan] = useState<Wait>();
  const wait = plan?.url === url ? plan : undefined;
  const resume = useEffectEvent(restart);
  useEffect(() => {
    session.current = { live:false, attempts:0 };
    setPlan(undefined);
  }, [url]);
  useEffect(() => {
    if (!wait) return;
    let stopped = false;
    let timer: number;
    const element = picture.current;
    let visible = !element || typeof IntersectionObserver === "undefined";
    function check() {
      if (stopped || !wait) return;
      clearTimeout(timer);
      const remaining = Math.max(wait.until, streamDeadline(url)) - performance.now();
      if (remaining > 0) {
        timer = window.setTimeout(check, remaining);
        return;
      }
      if (wait.auto && (document.hidden || !visible || !isOnline())) return;
      stopped = true;
      setPlan(undefined);
      if (wait.auto) {
        session.current.attempts++;
        resume();
      }
    }
    const observer = visible || !wait.auto ? undefined : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      check();
    });
    if (element) observer?.observe(element);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    check();
    return () => {
      stopped = true;
      observer?.disconnect();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [url, wait, picture]);
  return {
    wait,
    cancel() {
      setPlan(previous => previous?.operator ? { ...previous, auto:false } : undefined);
    },
    reset() {
      session.current = { live:false, attempts:0 };
      setPlan(undefined);
    },
    live(stable: boolean) {
      session.current.live = true;
      if (stable) session.current.attempts = 0;
    },
    blocked() {
      const until = streamDeadline(url);
      if (!until) return false;
      setPlan({ url, until, operator:true, auto:true });
      return true;
    },
    playbackInterrupted() {
      const next = interruptedLiveRetry(session.current);
      if (!next) return false;
      setPlan({ ...next, url });
      return true;
    },
    interrupt(error: ErrorData, mayResume: boolean) {
      const next = streamRetry(url, error, session.current);
      if (!next || (!mayResume && !next.operator)) return false;
      setPlan({ ...next, url, auto:next.auto && mayResume });
      return true;
    },
  };
}
