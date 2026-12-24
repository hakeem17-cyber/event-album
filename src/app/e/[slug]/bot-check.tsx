"use client";

import { useEffect, useRef, useState } from "react";

type Turnstile = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** Cloudflare's "are you a person" box. It hands back a one-time token the database checks. */
export function BotCheck({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let widget: string | undefined;
    if (!document.getElementById("turnstile-script")) {
      const script = document.createElement("script");
      script.id = "turnstile-script";
      script.src = SCRIPT;
      script.async = true;
      script.onerror = () => {
        script.remove();
        setFailed(true);
      };
      document.head.appendChild(script);
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (window.turnstile && box.current) {
        window.clearInterval(timer);
        setFailed(false);
        widget = window.turnstile.render(box.current, {
          sitekey: siteKey,
          theme: "light",
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(""),
          "error-callback": () => onToken(""),
        });
      } else if (Date.now() - started > 15000) {
        window.clearInterval(timer);
        setFailed(true);
      }
    }, 200);
    return () => {
      window.clearInterval(timer);
      if (widget) window.turnstile?.remove(widget);
      onToken("");
    };
  }, [siteKey, onToken]);

  return (
    <div>
      <div ref={box} />
      {failed ? <p className="notice" role="alert">The check could not load. Check your signal and reload the page.</p> : null}
    </div>
  );
}
