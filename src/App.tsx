import { useEffect, useState } from "react";
import logo from "./pi.svg";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { errorText, request, SESSION_CHANNEL } from "@/lib/api";
import { ROW } from "@/lib/ui";
import { StudioProvider } from "@/pages/StudioProvider";
import { StudioPage } from "@/pages/StudioPage";
import type { StudioConfig } from "@/types";

/** Bootstraps the session and renders the login screen or the studio shell. */
export function App() {
  const [token, setToken] = useState("");
  const [session, setSession] = useState<StudioConfig | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    const reset = () => {
      live = false;
      setSession(null);
      setToken("");
      setLoading(false);
    };
    const channel = new BroadcastChannel(SESSION_CHANNEL);
    channel.onmessage = reset;
    window.addEventListener("session-ended", reset);
    request<StudioConfig>("bootstrap")
      .then((v) => {
        if (live) setSession(v);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      })
      .finally(() => setLoading(false));
    return () => {
      live = false;
      channel.close();
      window.removeEventListener("session-ended", reset);
    };
  }, []);

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center">
        <img alt="AgentReview Studio" className="size-10" src={logo} />
      </main>
    );
  }

  if (session) {
    return (
      <StudioProvider
        initial={session}
        logout={async () => {
          await request("logout", {});
          setSession(null);
          setToken("");
          const channel = new BroadcastChannel(SESSION_CHANNEL);
          channel.postMessage("logout");
          channel.close();
        }}
      >
        <StudioPage />
      </StudioProvider>
    );
  }

  return (
    <main className="grid min-h-screen place-items-center bg-muted/40">
      <form
        className="w-full max-w-sm p-4"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await request("login", {}, token);
            setToken("");
            setSession(await request<StudioConfig>("bootstrap"));
            setError("");
          } catch (err) {
            setError(errorText(err));
          }
        }}
      >
        <Card>
          <CardHeader>
            <CardTitle className={ROW}>
              <img alt="AgentReview Studio" className="size-9 rounded-lg" src={logo} />
              AgentReview Studio
            </CardTitle>
            <CardDescription>超级管理员登录</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Input
              required
              type="password"
              placeholder="管理员令牌"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            {error && <p role="alert">{error}</p>}
            <Button>登录</Button>
          </CardContent>
        </Card>
      </form>
    </main>
  );
}
