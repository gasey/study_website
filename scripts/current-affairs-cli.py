#!/usr/bin/env python3
"""SSH-friendly client for Finna's guarded dated-current-affairs API."""
import argparse
import getpass
import hashlib
import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never forward credentials or authenticated requests to a redirect target."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Client:
    def __init__(self, origin: str):
        parsed = urllib.parse.urlsplit(origin)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
            raise ValueError("FINNA_ORIGIN must be the site's HTTPS origin, e.g. https://finna.example")
        self.origin = origin.rstrip("/")
        self.cookies = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPCookieProcessor(self.cookies))

    def request(self, path: str, payload=None, csrf=False):
        headers = {"Accept": "application/json"}
        data = None
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=False).encode()
            headers["Content-Type"] = "application/json"
            headers["Origin"] = self.origin
        if csrf:
            token = next((c.value for c in self.cookies if c.name == "ism_session"), None)
            if not token:
                raise RuntimeError("No authenticated session cookie")
            headers["X-Review-CSRF"] = hashlib.sha256(("bank-review:" + token).encode()).hexdigest()
        req = urllib.request.Request(self.origin + path, data=data, headers=headers, method="POST" if data is not None else "GET")
        try:
            with self.opener.open(req, timeout=30) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as exc:
            try:
                detail = json.loads(exc.read()).get("detail", str(exc))
            except Exception:
                detail = str(exc)
            raise RuntimeError(f"HTTP {exc.code}: {detail}") from None

    def login(self):
        if not sys.stdin.isatty() or not sys.stderr.isatty():
            raise RuntimeError("Sign in from an interactive SSH terminal; credentials must not be piped or echoed")
        email = os.environ.get("FINNA_EMAIL") or input("Finna email: ").strip()
        password = getpass.getpass("Finna password: ")
        code = getpass.getpass("Authenticator/recovery code (leave blank if not enabled): ").strip()
        body = {"email": email, "password": password}
        if code:
            body["code"] = code
        self.request("/api/auth/login", body)

    def snapshot(self, qid, appearance):
        return self.request("/api/review/questions/" + urllib.parse.quote(qid, safe="") + "?" + urllib.parse.urlencode({"appearance_id": appearance}))

    def check_sources(self, proposal):
        links = proposal.get("links")
        if not isinstance(links, list) or not links:
            raise ValueError("Proposal needs inspected question links")
        for link in links:
            snapshot = self.snapshot(link["canonical_id"], link["appearance_id"])
            if not snapshot.get("baseline_token") or snapshot["baseline_token"] != link.get("source_version"):
                raise RuntimeError(f"Source changed for {link['appearance_id']}; inspect again and prepare a new proposal. No submission was sent.")
        return {"sources_current": True, "links": len(links), "note": "Source freshness only; publication still requires server validation and owner review."}

    def logout(self):
        if any(c.name == "ism_session" for c in self.cookies):
            self.request("/api/auth/logout", {})


def load_json(path):
    with open(path, encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise ValueError("JSON input must be an object")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default=os.environ.get("FINNA_ORIGIN"), help="Finna HTTPS site origin (or FINNA_ORIGIN)")
    sub = parser.add_subparsers(dest="command", required=True)
    queue = sub.add_parser("queue", help="show proposals visible to this account")
    queue.add_argument("--before", type=int, help="next_cursor from the previous page")
    sources = sub.add_parser("sources", help="search source appearances within this account's permissions")
    sources.add_argument("query")
    inspect = sub.add_parser("inspect", help="read an exact source snapshot and its current version token")
    inspect.add_argument("canonical_id")
    inspect.add_argument("appearance_id")
    check = sub.add_parser("check", help="read-only source-freshness check for a proposal")
    check.add_argument("payload")
    submit = sub.add_parser("submit", help="submit an immutable proposal JSON file")
    submit.add_argument("payload")
    decide = sub.add_parser("decide", help="request an owner decision using a JSON file")
    decide.add_argument("revision_id", type=int)
    decide.add_argument("payload", help="JSON with expected_version, action and reason")
    args = parser.parse_args()
    if not args.origin:
        parser.error("provide --origin or FINNA_ORIGIN")
    client = None
    try:
        payload = load_json(args.payload) if hasattr(args, "payload") else None
        client = Client(args.origin)
        client.login()
        if args.command == "queue":
            suffix = "?" + urllib.parse.urlencode({"before": args.before}) if args.before else ""
            result = client.request("/api/current-affairs/manage" + suffix)
        elif args.command == "sources":
            result = client.request("/api/current-affairs/sources?" + urllib.parse.urlencode({"q": args.query}))
        elif args.command == "inspect":
            result = client.snapshot(args.canonical_id, args.appearance_id)
        elif args.command == "check":
            result = client.check_sources(payload)
        elif args.command == "submit":
            client.check_sources(payload)
            result = client.request("/api/current-affairs/proposals", payload, csrf=True)
        else:
            result = client.request(f"/api/current-affairs/revisions/{args.revision_id}/decision", payload, csrf=True)
        print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, EOFError) as exc:
        print(f"current-affairs-cli: {exc}", file=sys.stderr)
        return 1
    finally:
        if client is not None:
            try:
                client.logout()
            except (OSError, ValueError, RuntimeError):
                print("Warning: session revocation could not be confirmed; use Account security to revoke this session.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
