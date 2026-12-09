import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { queryKeys } from "../../api/queryKeys";
import { DocumentTitle } from "../../app/DocumentTitle";
import type { AuthProblem } from "../../auth/AuthProblem";
import { AuthProblemNotice } from "../../auth/AuthProblemNotice";
import { addPasskeyWithLink } from "../../auth/addPasskeyWithLink";
import { classifyAuthError } from "../../auth/classifyAuthError";
import { useCompleteSignIn } from "../../auth/useCompleteSignIn";
import { useFormatter } from "../../format/useFormatter";
import { useLinkCheck } from "../../queries/useLinkCheck";
import { Button } from "../../ui/Button";
import { LoadingBlock } from "../../ui/LoadingBlock";
import { Skeleton } from "../../ui/Skeleton";
import "../login/LoginPage.css";

/** Takes the fragment out of the address bar and its history entry, keeping the path and the query. */
function clearFragment() {
  if (window.location.hash !== "")
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
}

/** The token of a link: the address's fragment (`/link#<token>`), which browsers never send to a server. */
function tokenOf(hash: string): string {
  return hash.startsWith("#") ? hash.slice(1) : hash;
}

/**
 * A one-time link (from Settings or the server's `trail passkey-link` command)
 * that adds a passkey for this web address to an existing account. The token is
 * read from the fragment once and taken out of the address bar before any request;
 * it is kept in memory and sent in request bodies only. A fragment pasted into the
 * open page (a change of the fragment, which the address bar does not reload) starts
 * the page again, so the new token is read the same way. While a check or a passkey
 * creation of the token on the page is in flight, a change is ignored: the page keeps
 * that token, and the answer of its check or its creation (which signs in as that
 * account) is never applied to another token.
 */
export function LinkPage() {
  const queryClient = useQueryClient();
  const [arrival, setArrival] = useState(0);
  const busy = useRef(false);
  const setBusy = useCallback((value: boolean) => {
    busy.current = value;
  }, []);
  useEffect(() => {
    const onHashChange = () => {
      if (busy.current) {
        clearFragment();
        return;
      }
      // The check of the earlier token is cached with no token in its key; drop it so the new one is asked.
      queryClient.removeQueries({ queryKey: queryKeys.linkCheck });
      setArrival((count) => count + 1);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [queryClient]);
  return <LinkFlow key={arrival} setBusy={setBusy} />;
}

function LinkFlow({ setBusy }: { setBusy: (value: boolean) => void }) {
  const [token] = useState(() => tokenOf(window.location.hash));
  useLayoutEffect(clearFragment, []);
  const check = useLinkCheck(token);
  const { isFetching: checking } = check;
  useEffect(() => {
    setBusy(checking);
  }, [checking, setBusy]);
  useEffect(() => () => setBusy(false), [setBusy]);
  const format = useFormatter();
  const completeSignIn = useCompleteSignIn("/");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  const [supported] = useState(browserSupportsWebAuthn);

  const create = async () => {
    setProblem(null);
    setWorking(true);
    setBusy(true);
    try {
      const result = await addPasskeyWithLink(token);
      completeSignIn(result.user);
    } catch (error) {
      setProblem(classifyAuthError(error));
      setWorking(false);
      setBusy(false);
    }
  };

  // Without a fragment there is nothing to check, so the notice is all there is.
  const failure: AuthProblem | null =
    token === "" ? { kind: "link_invalid" } : check.isError ? classifyAuthError(check.error) : null;

  return (
    <div className="login">
      <DocumentTitle title="Add a passkey" />
      <header className="login__header">
        <h1 className="login__title" tabIndex={-1} data-page-title>
          Add a passkey
        </h1>
        <p className="muted">
          Passkeys belong to one web address. This one will let you sign in at{" "}
          <strong>{window.location.host}</strong>.
        </p>
      </header>

      {failure !== null ? (
        <>
          <AuthProblemNotice problem={failure} />
          <p>
            <Link to="/login">Go to sign in</Link>
          </p>
        </>
      ) : !check.isSuccess ? (
        <LoadingBlock label="Checking the link">
          <Skeleton height="1.25rem" width="80%" />
          <Skeleton height="2.75rem" />
        </LoadingBlock>
      ) : (
        <>
          {supported ? null : <AuthProblemNotice problem={{ kind: "unsupported" }} />}
          {problem === null ? null : <AuthProblemNotice problem={problem} />}
          <p>
            For the account <strong>{check.data.email}</strong>. Your browser or password manager
            will ask where to keep the new passkey; signing in happens right after.
          </p>
          <Button
            variant="primary"
            wide
            icon="key"
            busy={working}
            disabled={!supported}
            onClick={() => void create()}
          >
            Create passkey and sign in
          </Button>
          <p className="login__status" role="status">
            {working ? "Follow the prompt from your browser or password manager." : ""}
          </p>
          <p className="login__footnote muted">
            The link works once and expires {format.dateTime(check.data.expiresAt)}.
          </p>
        </>
      )}
    </div>
  );
}
